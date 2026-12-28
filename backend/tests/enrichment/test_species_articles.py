"""Reading Wikipedia articles for the About tab: parsing, grouping, fetching (ENRICHMENT-009)."""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from email.utils import format_datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock
from uuid import uuid7

import httpx
import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.core.config import CookieMode, Environment, Settings
from florabase.enrichment_sources import online_client, online_sources, service
from florabase.enrichment_sources.online_client import (
    OnlineHttpClient,
    OnlineRateLimitedError,
    OnlineSourceUnavailableError,
    parse_retry_after,
    run_async,
)
from florabase.enrichment_sources.online_sources import wikidata_gbif_statement
from florabase.enrichment_sources.registry import RunContext
from florabase.enrichment_sources.state import SourceResult
from florabase.species_articles import api
from florabase.species_articles.choice import ArticleChoiceError, parse_reference
from florabase.species_articles.fetch import (
    ArticleNotUsableError,
    FetchedArticle,
    fetch_article,
    parse_article,
)
from florabase.species_articles.lineage import fetch_openings, opening_sentences
from florabase.species_articles.model import IdentityArticle, IdentityNotes, SpeciesArticle
from florabase.species_articles.parser import (
    ArticleSection,
    clean_text,
    group_for_heading,
    group_sections,
    is_dropped_heading,
    parse_extract,
)
from florabase.species_articles.schemas import IdentityAboutResponse, IdentityNotesPut
from florabase.species_articles.service import (
    ALWAYS_ASK,
    RECENT,
    ArticleReader,
    IdentityNotFoundError,
    NotesChangedError,
    NotesTooLongError,
    ReadArticle,
    get_identity_about,
    merge_identity_about,
    put_identity_notes,
    reuse_article,
    save_article,
)
from florabase.taxonomy.source import WfoTaxon

FIXTURES = Path(__file__).parents[1] / "fixtures" / "wikipedia"

IDENTITY_ID = uuid7()
NOW = datetime(2026, 12, 24, tzinfo=UTC)


def _fixture(name: str) -> dict[str, Any]:
    payload: dict[str, Any] = json.loads((FIXTURES / f"{name}.json").read_text("utf-8"))
    return payload


def _client(handler: Callable[[httpx.Request], httpx.Response]) -> OnlineHttpClient:
    settings = Settings.model_validate(
        {
            "environment": Environment.TEST,
            "database_url": "postgresql+psycopg://unused",
            "canonical_origin": "https://flora.example",
            "cookie_mode": CookieMode.SECURE,
        }
    )
    return OnlineHttpClient(
        settings, transport=httpx.MockTransport(handler), min_request_interval_seconds=0.0
    )


def _groups(name: str, language: str = "en") -> dict[str, list[str | None]]:
    article = parse_article(language, _fixture(name))
    return {
        group.key: [section.heading for section in group.sections]
        for group in group_sections(article.sections)
    }


def test_a_rich_article_reads_in_a_fixed_order_with_its_own_subheadings() -> None:
    groups = _groups("arbutus-unedo-en")
    assert list(groups) == [
        "history",
        "uses",
        "description",
        "cultivation",
        "distribution",
        "taxonomy",
    ]
    # The group's title stands for a heading that says the same.
    assert groups["description"] == [None]
    assert "Culinary uses" in groups["uses"]
    assert "Ancient history" in groups["history"]
    # References, links and "See also" are never shown.
    shown = {heading for headings in groups.values() for heading in headings}
    assert shown.isdisjoint({"References", "External links", "See also"})


def test_an_italian_article_keeps_unknown_headings_under_more() -> None:
    article = parse_article("it", _fixture("ficus-carica-it"))
    groups = {group.key: group for group in group_sections(article.sections)}
    more = {section.heading for section in groups["more"].sections}
    assert {"Fico secco", "Fichi con marchio"} <= more
    assert "Proprietà medicinali" in {s.heading for s in groups["uses"].sections}
    assert groups["uses"].health_caution is True
    assert groups["history"].health_caution is False
    shown = {s.heading for group in groups.values() for s in group.sections}
    assert shown.isdisjoint({"Note", "Bibliografia", "Voci correlate", "Altri progetti"})


def test_articles_with_little_or_only_an_introduction() -> None:
    assert _groups("olea-europaea-en") == {"taxonomy": [None]}
    article = parse_article("en", _fixture("fritillaria-involucrata-en"))
    assert article.lead.startswith("Fritillaria involucrata")
    assert group_sections(article.sections) == []


@pytest.mark.parametrize(
    ("heading", "expected"),
    [
        ("Cultivation and uses", "cultivation"),
        ("Uses and cultivation", "uses"),
        ("Usi e coltivazione", "uses"),
        ("Toxicity", "features"),
        ("Tossicità", "features"),
        ("Riferimenti nella cultura", "history"),
        ("Distribuzione e habitat", "distribution"),
        ("Avversità", "cultivation"),
        ("Etymology", "history"),
        ("Discovery by Europeans", "history"),
        ("Sinonimi", "taxonomy"),
        ("Morfologia", "description"),
        ("Fico secco", "more"),
    ],
)
def test_the_first_known_word_of_a_heading_decides_its_group(heading: str, expected: str) -> None:
    assert group_for_heading(heading) == expected


@pytest.mark.parametrize(
    ("heading", "dropped"),
    [
        ("References", True),
        ("Notes and references", True),
        ("Further reading", True),
        ("Galleria d'immagini", True),
        ("Altri progetti Wikispecies contiene informazioni", True),
        ("Riferimenti", True),
        ("Riferimenti nella cultura", False),
        ("Uses", False),
    ],
)
def test_headings_without_text_to_read_are_dropped(heading: str, dropped: bool) -> None:
    assert is_dropped_heading(heading) is dropped


def test_text_is_plain_and_markup_stays_text() -> None:
    lead, sections = parse_extract(
        "A  plant[1] of <b>Sicily</b>.\x00\n\n\n== <script>alert(1)</script> ==\n"
        "First\u00a0line.\n\nSecond [citation needed] line.\n"
    )
    assert lead == "A plant of <b>Sicily</b>."
    assert sections == [ArticleSection("<script>alert(1)</script>", 2, "First line.\nSecond line.")]


def test_dropping_a_heading_drops_what_is_below_it_and_empty_headings_go() -> None:
    sections = [
        ArticleSection("References", 2, ""),
        ArticleSection("Uses", 3, "Hidden with its parent."),
        ArticleSection("History", 2, ""),
        ArticleSection("Uses", 2, ""),
        ArticleSection("Food", 3, "Jam."),
        ArticleSection("Desserts", 4, "Cake."),
        ArticleSection("Dyes", 3, ""),
        ArticleSection("Avversità", 2, "Afidi."),
    ]
    uses, cultivation = group_sections(sections)
    assert [(s.heading, s.depth, s.text) for s in uses.sections] == [
        ("Food", 1, "Jam."),
        ("Desserts", 2, "Cake."),
    ]
    # A single heading that says something else than the group's title is kept.
    assert [s.heading for s in cultivation.sections] == ["Avversità"]


def test_food_or_poison_in_any_group_asks_for_the_caution_line() -> None:
    groups = group_sections(
        [
            ArticleSection("Toxicity", 2, "Poisonous to dogs."),
            ArticleSection("Taxonomy", 2, "One of four."),
        ]
    )
    assert [(g.key, g.health_caution) for g in groups] == [("features", True), ("taxonomy", False)]


def test_fetch_asks_for_one_full_plain_text_article() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=_fixture("arbutus-unedo-en"))

    article = fetch_article(_client(handler), "en", "Arbutus unedo", host_interval_seconds=0.0)
    assert len(seen) == 1
    assert seen[0].url.host == "en.wikipedia.org"
    assert seen[0].url.params["titles"] == "Arbutus unedo"
    assert seen[0].url.params["explaintext"] == "1"
    assert article.title == "Arbutus unedo"
    assert article.source_url == "https://en.wikipedia.org/wiki/Arbutus_unedo"
    assert article.revision_at == datetime(2026, 12, 22, 13, 21, 50, tzinfo=UTC)


@pytest.mark.parametrize(
    ("name", "code"),
    [("missing-en", "article_not_found"), ("disambiguation-en", "disambiguation_page")],
)
def test_pages_that_are_not_articles(name: str, code: str) -> None:
    with pytest.raises(ArticleNotUsableError) as error:
        parse_article("en", _fixture(name))
    assert error.value.code == code


def _page(**changes: object) -> dict[str, object]:
    page: dict[str, object] = {
        "pageid": 1,
        "title": "Acer",
        "extract": "A tree.",
        "revisions": [{"revid": 2, "timestamp": "2026-12-22T13:21:50"}],
    }
    return {"query": {"pages": [page | changes]}}


@pytest.mark.parametrize(
    "payload",
    [
        None,
        {},
        {"query": {"pages": []}},
        _page(title=" "),
        _page(extract=None),
        _page(pageid=0),
        _page(pageid=True),
        _page(revisions=None),
        _page(revisions=[{"revid": 2, "timestamp": "yesterday"}]),
        _page(revisions=[{"revid": 2, "timestamp": None}]),
    ],
)
def test_unexpected_answers_are_refused(payload: dict[str, object] | None) -> None:
    with pytest.raises(ArticleNotUsableError) as error:
        parse_article("en", payload)
    assert error.value.code == "invalid_response"


def test_an_article_without_text_is_refused_and_a_naive_date_is_utc() -> None:
    with pytest.raises(ArticleNotUsableError) as error:
        parse_article("en", _page(extract="\n== Gallery ==\n"))
    assert error.value.code == "empty_summary"
    assert parse_article("en", _page()).revision_at.tzinfo is UTC


def test_an_oversize_article_is_refused() -> None:
    client = _client(lambda _r: httpx.Response(200, content=b"x" * 1_000_001))
    with pytest.raises(OnlineSourceUnavailableError) as error:
        fetch_article(client, "en", "Acer", host_interval_seconds=0.0)
    assert error.value.code == "response_too_large"


def test_requests_to_wikipedia_are_spaced_and_cooldowns_are_shared(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    waits: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        waits.append(seconds)

    monkeypatch.setattr("florabase.enrichment_sources.online_client.asyncio.sleep", fake_sleep)
    first = _client(lambda _r: httpx.Response(200, json=_fixture("arbutus-unedo-en")))
    fetch_article(first, "en", "Arbutus unedo", host_interval_seconds=2.0)
    assert waits == []
    # Another client, as for the next identity, still waits for the same host.
    limited = _client(lambda _r: httpx.Response(429, headers={"Retry-After": "30"}))
    with pytest.raises(OnlineRateLimitedError):
        fetch_article(limited, "en", "Arbutus unedo", host_interval_seconds=2.0)
    assert len(waits) == 1
    assert 1.5 < waits[0] <= 2.0
    with pytest.raises(OnlineRateLimitedError):
        fetch_article(first, "en", "Arbutus unedo", host_interval_seconds=2.0)
    # Every language is the same service; another service is free.
    with pytest.raises(OnlineRateLimitedError):
        fetch_article(first, "it", "Arbutus unedo", host_interval_seconds=2.0)
    run_async(first.get_json("https://www.wikidata.org/w/api.php"))
    assert len(waits) == 1


def test_two_languages_of_wikipedia_are_never_asked_together(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    waits: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        waits.append(seconds)

    monkeypatch.setattr("florabase.enrichment_sources.online_client.asyncio.sleep", fake_sleep)
    client = _client(lambda _r: httpx.Response(200, json=_fixture("arbutus-unedo-en")))
    client._min_interval = 0.2
    run_async(client.get_json("https://en.wikipedia.org/w/api.php"))
    fetch_article(client, "it", "Arbutus unedo", host_interval_seconds=0.0)
    assert 1.5 < waits[0] <= 2.0


def test_a_busy_service_that_says_when_to_come_back_is_left_alone() -> None:
    client = _client(lambda _r: httpx.Response(503, headers={"Retry-After": "40"}))
    with pytest.raises(OnlineSourceUnavailableError) as error:
        fetch_article(client, "en", "Acer", host_interval_seconds=0.0)
    assert error.value.code == "upstream_unavailable"
    assert 39 <= online_client.cooldown_seconds() <= 40


def test_retry_after_forms() -> None:
    assert parse_retry_after(None) == online_client.DEFAULT_COOLDOWN_SECONDS
    assert parse_retry_after("soon") == online_client.DEFAULT_COOLDOWN_SECONDS
    assert parse_retry_after(" 120 ") == 120
    later = format_datetime(datetime.now(UTC) + timedelta(seconds=90), usegmt=True)
    assert 85 <= parse_retry_after(later) <= 90
    assert parse_retry_after("Wed, 21 Oct 2015 07:28:00 -0000") == 0


def _run_job(monkeypatch: pytest.MonkeyPatch, answers: list[dict[str, SourceResult]]) -> list[Any]:
    asked: list[Any] = []
    since: set[datetime] = set()

    def fake_run(*_a: Any, **kwargs: Any) -> dict[str, SourceResult]:
        asked.append(kwargs["only_keys"])
        since.add(kwargs["asked_at"])
        return answers.pop(0)

    monkeypatch.setattr(service, "run_online_sources_background", fake_run)
    monkeypatch.setattr(service, "MAX_RATE_LIMIT_WAIT_SECONDS", 900.0)
    service._run_serialized_online_job(
        MagicMock(), IDENTITY_ID, None, MagicMock(), MagicMock(), scheduled_keys=("wikipedia",)
    )
    # What an earlier run saved stays new enough for the next ones.
    assert len(since) == 1
    return asked


def test_the_queue_waits_for_a_rate_limit_and_asks_only_for_what_is_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    waited: list[float] = []

    def wait(seconds: float) -> bool:
        waited.append(seconds)
        return False

    monkeypatch.setattr(service, "_ONLINE_STOP", SimpleNamespace(wait=wait))
    monkeypatch.setattr(service, "cooldown_seconds", lambda: 30.0)
    limited = SourceResult("unavailable", "rate_limited")
    linked = SourceResult("linked")

    asked = _run_job(
        monkeypatch,
        [{"gbif": limited, "wikidata": linked, "wikipedia": limited}, {"wikipedia": linked}],
    )
    assert asked == [None, ("wikipedia",)]
    assert waited == [30.0]

    # Wikipedia and Commons start from the Wikidata item, so they are asked again with it.
    asked = _run_job(monkeypatch, [{"wikidata": limited}, {"wikidata": linked}])
    assert set(asked[1]) == {"wikidata", "wikipedia", "commons"}

    # It gives up after a few tries, and at once when the wait is too long or the app stops.
    assert len(_run_job(monkeypatch, [{"wikipedia": limited}] * 4)) == 4
    monkeypatch.setattr(service, "cooldown_seconds", lambda: 901.0)
    assert len(_run_job(monkeypatch, [{"wikipedia": limited}])) == 1
    monkeypatch.setattr(service, "cooldown_seconds", lambda: 30.0)
    monkeypatch.setattr(service, "_ONLINE_STOP", SimpleNamespace(wait=lambda _s: True))
    assert len(_run_job(monkeypatch, [{"wikipedia": limited}])) == 1


@pytest.mark.parametrize("moment", ["queued", "running", "waiting"])
def test_a_request_for_a_busy_identity_joins_its_job(
    monkeypatch: pytest.MonkeyPatch, moment: str
) -> None:
    limited = {"wikipedia": SourceResult("unavailable", "rate_limited")}
    answers = [limited if moment == "waiting" else {}, {}]
    runs: list[tuple[Any, Any]] = []
    asked_at: list[datetime] = []
    worker = MagicMock()

    def press() -> None:
        # The owner presses "Get the article", which starts from Wikidata.
        future = service.submit_online_sources_background(
            IDENTITY_ID,
            None,
            MagicMock(),
            MagicMock(),
            scheduled_keys=("wikidata", "wikipedia"),
            article_max_age=ALWAYS_ASK,
        )
        assert future is None

    def fake_run(*_a: Any, **kwargs: Any) -> dict[str, SourceResult]:
        runs.append((kwargs["only_keys"], kwargs["article_max_age"]))
        asked_at.append(kwargs["asked_at"])
        if moment == "running" and len(runs) == 1:
            press()
        return answers.pop(0)

    def wait(_seconds: float) -> bool:
        press()
        return False

    monkeypatch.setattr(service, "run_online_sources_background", fake_run)
    monkeypatch.setattr(service, "cooldown_seconds", lambda: 30.0)
    monkeypatch.setattr(service, "_ONLINE_STOP", SimpleNamespace(wait=wait))
    monkeypatch.setattr(service, "MAX_RATE_LIMIT_WAIT_SECONDS", 900.0)
    monkeypatch.setattr(service, "_ONLINE_WORKER", worker)
    monkeypatch.setattr(service, "_PENDING_ONLINE_IDS", {IDENTITY_ID})
    if moment == "queued":
        press()
    service._run_serialized_online_job(worker, IDENTITY_ID, None, MagicMock(), MagicMock())
    if moment == "queued":
        assert runs == [(None, ALWAYS_ASK)]
    else:
        assert runs == [(None, None), (("wikidata", "wikipedia"), ALWAYS_ASK)]
        # What the first run saved is older than this request.
        assert asked_at[1] > asked_at[0]
    assert service._ASKED_MEANWHILE == {}
    assert not service._PENDING_ONLINE_IDS


@pytest.mark.parametrize(
    ("answers", "described", "read", "reason"),
    [
        (
            ["article_not_found", "rate_limited"],
            "",
            {"it": ReadArticle("Acero", False)},
            "rate_limited",
        ),
        (["article_not_found", None], "", {"it": ReadArticle("Acero", False)}, "article_not_found"),
        (
            ["rate_limited", "article_not_found"],
            "",
            {"it": ReadArticle("Acero", False)},
            "rate_limited",
        ),
        ([None], "disambiguation_page", {"it": ReadArticle("Acero", False)}, "disambiguation_page"),
        ([None, None], "", {"it": ReadArticle("Acero", False)}, None),
        # First-time extra language failures do not hide that the first article is linked,
        # except rate_limited which must be reported so the job retries.
        ([None, "article_not_found"], "", {}, None),
        ([None, "response_too_large"], "", {}, None),
        ([None, "disambiguation_page"], "", {}, None),
        ([None, "upstream_unavailable"], "", {}, None),
        ([None, "rate_limited"], "", {}, "rate_limited"),
        # An already-saved or picked second language reports its failure as before.
        ([None, "article_not_found"], "", {"it": ReadArticle("Acero", False)}, "article_not_found"),
        ([None, "article_not_found"], "", {"it": ReadArticle("Acero", True)}, "article_not_found"),
    ],
)
def test_the_most_useful_failure_is_reported(
    monkeypatch: pytest.MonkeyPatch,
    answers: list[str | None],
    described: str,
    read: dict[str, ReadArticle],
    reason: str | None,
) -> None:
    def result(code: str | None) -> SourceResult:
        if code is None:
            return SourceResult("linked")
        if code in {"rate_limited", "upstream_unavailable", "response_too_large"}:
            return SourceResult("unavailable", code)
        return SourceResult("not_found", code)

    source = online_sources.WikipediaOnlineSource()
    saved = iter(answers)
    monkeypatch.setattr(source, "_describe", lambda *_a: result(described or None), raising=False)
    monkeypatch.setattr(source, "_save_article", lambda *_a: result(next(saved)), raising=False)
    item = {"qid": "Q1", "sitelinks": {"en": "Acer", "it": "Acero"}}
    monkeypatch.setattr(online_sources, "current_wikidata_item", lambda *_a: item)
    monkeypatch.setattr(online_sources, "online_enrichment_languages", lambda *_a: ["en", "it"])
    monkeypatch.setattr("florabase.species_articles.service.articles_read", lambda *_a: read)
    context = RunContext(MagicMock(), None, MagicMock(), MagicMock())
    identity = BotanicalIdentity(id=IDENTITY_ID, scientific_name="Acer")
    assert source._save_articles(context, identity).reason_code == reason
    assert list(saved) == []


def test_the_age_of_an_article_counts_from_when_it_was_asked_for() -> None:
    def oldest(age: timedelta | None, asked: datetime | None) -> timedelta | None:
        context = RunContext(
            MagicMock(), None, MagicMock(), MagicMock(), article_max_age=age, asked_at=asked
        )
        return context.articles_not_older_than()

    asked_at = datetime.now(UTC) - timedelta(minutes=3)
    assert oldest(None, asked_at) is None
    assert oldest(ALWAYS_ASK, None) == ALWAYS_ASK
    since = oldest(ALWAYS_ASK, asked_at)
    assert since is not None
    assert timedelta(minutes=3) <= since < timedelta(minutes=4)


def test_a_request_without_an_age_does_not_ask_wikipedia_again() -> None:
    assert service._strictest(None, None) is None
    assert service._strictest(None, RECENT) == RECENT
    assert service._strictest(RECENT, ALWAYS_ASK) == ALWAYS_ASK


@pytest.mark.parametrize(
    ("payload", "code"),
    [
        ({"error": {"code": "cirrussearch-too-busy-error"}}, "upstream_unavailable"),
        ({"error": {"code": "ratelimited"}}, "rate_limited"),
    ],
)
def test_an_error_inside_a_normal_answer_is_not_an_empty_result(
    payload: dict[str, object], code: str
) -> None:
    client = _client(lambda _request: httpx.Response(200, json=payload))
    with pytest.raises(OnlineSourceUnavailableError) as error:
        run_async(client.get_json("https://www.wikidata.org/w/api.php"))
    assert error.value.code == code
    assert (online_client.cooldown_seconds() > 0) == (code == "rate_limited")
    online_client.reset_host_limits()
    missing = {"error": {"code": "no-such-entity"}}
    client = _client(lambda _request: httpx.Response(200, json=missing))
    assert run_async(client.get_json("https://www.wikidata.org/w/api.php")) == missing


def test_wikidata_knows_both_kinds_of_gbif_key() -> None:
    assert wikidata_gbif_statement("3189863") == ("P846", "3189863")
    assert wikidata_gbif_statement("G6RG") == ("P10585", "G6RG")


@pytest.mark.parametrize(
    "heading",
    [
        "Cultivation and uses",
        "History and uses",
        "Ethnobotany",
        "Fruit and uses",
        "Safety",
        "Coltivazione e usi",
        "Etnobotanica",
        "Tradizioni e usi",
        "Side effects",
    ],
)
def test_uses_named_in_another_group_ask_for_the_caution_line(heading: str) -> None:
    (group,) = group_sections([ArticleSection(heading, 2, "Text.")])
    assert group.health_caution


def _article(language: str = "en", **changes: Any) -> SpeciesArticle:
    values: dict[str, Any] = {
        "id": uuid7(),
        "language": language,
        "page_id": 7,
        "title": "Acer palmatum",
        "revision_id": 8,
        "revision_at": NOW,
        "retrieved_at": NOW,
        "source_url": f"https://{language}.wikipedia.org/wiki/Acer_palmatum",
        "licence_label": "CC BY-SA 4.0",
        "licence_url": "https://creativecommons.org/licenses/by-sa/4.0/",
        "lead": "A maple.",
        "sections": [{"heading": "Uses", "level": 2, "text": "Gardens."}],
    }
    return SpeciesArticle(**(values | changes))


def _database(
    *,
    cultivar: str | None = None,
    merged: bool = False,
    notes: dict[Any, IdentityNotes] | None = None,
    articles: list[SpeciesArticle] | None = None,
) -> MagicMock:
    database = MagicMock()
    identity = SimpleNamespace(
        id=IDENTITY_ID,
        scientific_name="Acer palmatum",
        cultivar_name=cultivar,
        merged_into_id=uuid7() if merged else None,
    )
    database.get_one.return_value = identity

    def get(model: type[Any], key: Any, **_options: Any) -> Any:
        if model is IdentityNotes:
            return (notes or {}).get(key)
        if model.__name__ == "ApplicationSettings":
            return SimpleNamespace(online_enrichment_languages=["it", "en"])
        return identity if model is BotanicalIdentity else None

    database.get.side_effect = get
    database.execute.return_value = _read(*((article, "Q1") for article in articles or []))

    def scalars(statement: Any) -> list[Any]:
        return list((notes or {}).values()) if "identity_notes" in str(statement) else []

    database.scalars.side_effect = scalars
    return database


def _read(*articles: tuple[SpeciesArticle, str | None]) -> list[tuple[Any, ...]]:
    return [(article, IDENTITY_ID, "Acer palmatum", item) for article, item in articles]


def test_about_prefers_the_first_configured_language_and_names_the_species_article() -> None:
    about = get_identity_about(
        _database(cultivar="Osakazuki", articles=[_article("en"), _article("it")]), IDENTITY_ID
    )
    assert about.article is not None
    assert about.article.language == "it"
    assert [article.language for article in about.other_articles] == ["en"]
    assert about.species_level is True
    assert [group.key for group in about.article.groups] == ["uses"]
    assert about.notes is None

    only_french = get_identity_about(_database(articles=[_article("fr")]), IDENTITY_ID)
    assert only_french.article is not None
    assert only_french.article.language == "fr"

    # A removed language's automatic article is hidden when another article remains to show,
    # while a picked article in a removed language is always returned.
    with_removed_auto = get_identity_about(
        _database(articles=[_article("it"), _article("fr")]), IDENTITY_ID
    )
    assert with_removed_auto.article is not None
    assert with_removed_auto.article.language == "it"
    assert with_removed_auto.other_articles == []

    db_with_picked = _database()
    db_with_picked.execute.return_value = _read((_article("it"), "Q1"), (_article("fr"), None))
    with_removed_picked = get_identity_about(db_with_picked, IDENTITY_ID)
    assert with_removed_picked.article is not None
    assert with_removed_picked.article.language == "fr"
    assert [a.language for a in with_removed_picked.other_articles] == ["it"]

    assert get_identity_about(_database(), IDENTITY_ID).article is None

    nobody = MagicMock()
    nobody.get.return_value = None
    with pytest.raises(IdentityNotFoundError):
        get_identity_about(nobody, IDENTITY_ID)


def _put(database: Any, text: str | None, expected: datetime | None) -> IdentityAboutResponse:
    return put_identity_notes(database, IDENTITY_ID, text, expected_updated_at=expected)


def test_notes_are_written_changed_and_cleared() -> None:
    database = _database()
    _put(database, "From my grandmother's garden.", None)
    added = database.add.call_args.args[0]
    assert added.text == "From my grandmother's garden."

    stored = IdentityNotes(botanical_identity_id=IDENTITY_ID, text="Old", updated_at=NOW)
    database = _database(notes={IDENTITY_ID: stored})
    about = _put(database, "Old", None)
    assert about.notes is not None
    assert about.notes.updated_at == NOW
    # Someone else changed the notes after they were read: nothing is overwritten.
    with pytest.raises(NotesChangedError):
        _put(database, "New", NOW - timedelta(minutes=1))
    assert stored.text == "Old"
    _put(database, "New", NOW)
    assert stored.text == "New"
    assert stored.updated_at > NOW
    _put(database, None, stored.updated_at)
    database.delete.assert_called_once_with(stored)

    with pytest.raises(IdentityNotFoundError):
        _put(_database(merged=True), "x", None)
    with pytest.raises(NotesChangedError):
        _put(_database(), "x", NOW)


def test_notes_input() -> None:
    assert IdentityNotesPut(text="  a\r\nb ", expected_updated_at=None).text == "a\nb"
    assert IdentityNotesPut(text="   ", expected_updated_at=None).text is None
    for bad in ("x" * 20_001, "a\x07b", 3):
        with pytest.raises(ValidationError):
            IdentityNotesPut.model_validate({"text": bad, "expected_updated_at": None})


def test_saving_and_reusing_an_article_links_it() -> None:
    reader = ArticleReader(IDENTITY_ID, "Acer palmatum", "Q1")
    database = MagicMock()
    fetched = FetchedArticle(
        "en", 7, "Acer", 8, NOW, "https://en.wikipedia.org/wiki/Acer", "A maple.", []
    )
    save_article(database, reader, fetched, retrieved_at=NOW)
    # The lock, links of another item, the link, then the removal of articles nobody reads.
    assert database.execute.call_count == 4

    database = MagicMock()
    assert reuse_article(database, reader, "en", "Acer", max_age=ALWAYS_ASK) is None
    database.scalar.assert_not_called()
    database.scalar.return_value = None
    assert reuse_article(database, reader, "en", "Acer", max_age=RECENT) is None
    saved = _article()
    database.scalar.return_value = saved
    assert reuse_article(database, reader, "en", "Acer palmatum", max_age=None) is saved


def _merge(source: str | None, survivor: str | None) -> tuple[dict[str, object], str | None]:
    source_id, survivor_id = uuid7(), uuid7()
    notes = {
        key: IdentityNotes(botanical_identity_id=key, text=text, updated_at=NOW)
        for key, text in ((source_id, source), (survivor_id, survivor))
        if text is not None
    }
    database = _database(notes=notes)
    links = [
        IdentityArticle(
            botanical_identity_id=source_id,
            language=lang,
            article_id=uuid7(),
            scientific_name="Acer palmatum",
            wikidata_item="Q1",
        )
        for lang in ("en", "it")
    ]
    database.execute.return_value = [("en", "Q1")]
    database.scalars.side_effect = [links]
    outcome = merge_identity_about(database, source_id, survivor_id)
    added = [
        call.args[0]
        for call in database.add.call_args_list
        if isinstance(call.args[0], IdentityNotes)
    ]
    kept = notes.get(survivor_id) or (added[0] if added else None)
    return outcome, kept.text if kept is not None else None


def test_a_merge_keeps_both_notes_and_the_missing_language() -> None:
    assert _merge(None, "Mine") == (
        {"identity_notes": "none", "identity_articles_moved": 1},
        "Mine",
    )
    assert _merge("Theirs", None)[1] == "Theirs"
    assert _merge("Same", "Same") == (
        {"identity_notes": "same", "identity_articles_moved": 1},
        "Same",
    )
    assert _merge("Theirs", "Mine")[1] == "Mine\n\nTheirs"
    with pytest.raises(NotesTooLongError):
        _merge("a" * 10_000, "b" * 10_000)


def test_api_maps_a_missing_identity_and_needs_the_owner() -> None:
    owner: Any = SimpleNamespace(role="owner")
    nobody = MagicMock()
    nobody.get.return_value = None
    with pytest.raises(HTTPException) as read_error:
        api.read(IDENTITY_ID, owner, nobody)
    assert read_error.value.status_code == 404
    assert api.read(IDENTITY_ID, owner, _database()).article is None


@pytest.mark.parametrize(
    ("text", "opening"),
    [
        (
            "Salvia ( or ) is a genus. It has many species. It is large.",
            "Salvia is a genus. It has many species.",
        ),
        (
            "Iris Tourn. ex L., 1753 è un genere. Il nome viene dal greco.",
            "Iris Tourn. ex L., 1753 è un genere. Il nome viene dal greco.",
        ),
        (
            "The fig (Ficus L. Moraceae) grows. The common F. Carica too. More.",
            "The fig (Ficus L. Moraceae) grows. The common F. Carica too.",
        ),
        ("First one. Word " + "word " * 200 + "end.", "First one."),
        ("No full stop", "No full stop"),
        (
            "The Rosales (, from Latin rosa) are an order.",
            "The Rosales (from Latin rosa) are an order.",
        ),
    ],
)
def test_the_opening_of_a_taxon_is_one_or_two_whole_sentences(text: str, opening: str) -> None:
    assert opening_sentences(text) == opening


def test_an_endless_first_sentence_is_cut_at_a_word() -> None:
    cut = opening_sentences("word " * 200)
    assert len(cut) <= 420
    assert cut.endswith("word…")


def _taxon(wfo_id: str, name: str, rank: str) -> WfoTaxon:
    return WfoTaxon(
        source_taxon_id=wfo_id,
        parent_source_taxon_id=None,
        scientific_name=name,
        authorship="",
        rank=rank,
        taxonomic_status="accepted",
        accepted_source_taxon_id=None,
    )


ORDER = _taxon("wfo-9000000193", "Ericales", "order")
FAMILY = _taxon("wfo-7000000218", "Ericaceae", "family")
GENUS = _taxon("wfo-4000002870", "Arbutus", "genus")


def _item(wfo_id: str, **titles: str) -> dict[str, Any]:
    statement = {"mainsnak": {"datavalue": {"value": wfo_id, "type": "string"}}}
    return {
        "claims": {"P7715": [statement]},
        "sitelinks": {f"{lang}wiki": {"title": title} for lang, title in titles.items()},
    }


def test_all_taxa_are_asked_together_and_a_missing_article_is_remembered() -> None:
    calls: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        params = request.url.params
        if params["action"] == "wbgetentities":
            entities = {
                "Q1": _item("wfo-9000000193", it="Ericales"),
                "Q2": _item("wfo-7000000218", it="Ericacee", en="Ericaceae"),
                # Two items claim the genus, so neither is trusted.
                "Q3": _item("wfo-4000002870", it="Arbutus"),
                "Q4": _item("wfo-4000002870", it="Iris (botanica)"),
            }
            return httpx.Response(200, json={"entities": entities})
        if params.get("list") == "search":
            assert params["srsearch"] == (
                "haswbstatement:P7715=wfo-9000000193|P7715=wfo-7000000218|P7715=wfo-4000002870"
            )
            hits = [{"title": f"Q{number}"} for number in range(1, 5)]
            return httpx.Response(200, json={"query": {"search": hits}})
        if request.url.host == "en.wikipedia.org":
            page = {"title": "Ericaceae", "pageprops": {"disambiguation": ""}, "extract": "X."}
            return httpx.Response(200, json={"query": {"pages": [page]}})
        payload = _fixture("openings-it")
        payload["query"]["redirects"] = [{"from": "Ericacee", "to": "Ericaceae"}]
        return httpx.Response(200, json=payload)

    openings = fetch_openings(_client(answer), [ORDER, FAMILY, GENUS], ["it", "en"])
    assert len(calls) == 4
    found = {(item.wfo_id, item.language): item.title for item in openings}
    assert found == {
        ("wfo-9000000193", "it"): "Ericales",
        ("wfo-7000000218", "it"): "Ericaceae",
        ("wfo-4000002870", "it"): None,
        ("wfo-9000000193", "en"): None,
        ("wfo-7000000218", "en"): None,
        ("wfo-4000002870", "en"): None,
    }
    family = openings[1]
    assert family.text == (
        "Le Ericacee (Ericaceae Juss., 1789) sono una famiglia di piante appartenente"
        " all'ordine Ericales."
    )
    assert family.source_url == "https://it.wikipedia.org/wiki/Ericaceae"


def test_taxa_nobody_describes_take_one_request() -> None:
    calls: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(200, json={"query": {"search": []}})

    openings = fetch_openings(_client(answer), [GENUS], ["it"])
    assert [(item.title, item.text) for item in openings] == [(None, None)]
    assert len(calls) == 1
    assert fetch_openings(_client(answer), [], ["it"]) == []


@pytest.mark.parametrize(
    ("typed", "expected"),
    [
        (" Olive ", ("it", "Olive")),
        ("Iris (plant)", ("it", "Iris (plant)")),
        ("https://en.wikipedia.org/wiki/Olive_(tree)#Uses", ("en", "Olive (tree)")),
        ("en.wikipedia.org/wiki/Olive", ("en", "Olive")),
        ("https://en.m.wikipedia.org/wiki/F%C3%AAte?action=raw", ("en", "Fête")),
    ],
)
def test_a_title_or_an_address_names_an_article(typed: str, expected: tuple[str, str]) -> None:
    assert parse_reference(typed, "it") == expected


@pytest.mark.parametrize(
    ("typed", "code"),
    [
        ("Olive|Maple", "article_title_invalid"),
        ("  ", "article_title_invalid"),
        ("x" * 256, "article_title_invalid"),
        ("https://example.org/wiki/Olive", "article_address_invalid"),
        ("https://en.wikipedia.org.example.org/wiki/Olive", "article_address_invalid"),
        ("https://en.wikipedia.org/w/index.php?title=Olive", "article_address_invalid"),
        ("https://en.wikipedia.org/wiki/Olive%7CMaple", "article_title_invalid"),
    ],
)
def test_other_text_is_refused_before_any_request(typed: str, code: str) -> None:
    with pytest.raises(ArticleChoiceError) as error:
        parse_reference(typed, "it")
    assert error.value.code == code


def test_fr_de_es_real_headings_fixture() -> None:
    data = _fixture("headings-fr-de-es")
    for language, buckets in data.items():
        for bucket, headings in buckets.items():
            for heading in headings:
                if bucket == "drop":
                    assert is_dropped_heading(heading, language=language), (language, heading)
                elif bucket == "caution":
                    (group,) = group_sections(
                        [ArticleSection(heading, 2, "Text.")], language=language
                    )
                    assert group.health_caution, (language, heading, group.key)
                else:
                    assert not is_dropped_heading(heading, language=language), (language, heading)
                    assert group_for_heading(heading, language=language) == bucket, (
                        language,
                        heading,
                    )


@pytest.mark.parametrize(
    ("language", "heading", "expected_group", "dropped"),
    [
        # French context and non-matches
        ("fr", "Culture", "cultivation", False),
        ("fr", "Conditions de culture", "cultivation", False),
        ("fr", "Culture d'intérieur", "cultivation", False),
        ("fr", "Dans la culture", "history", False),
        ("fr", "Culture populaire", "history", False),
        ("fr", "Culture et traditions", "history", False),
        ("fr", "Taraxacum officinale Weber ex F.H.Wigg.", "more", False),
        ("fr", "Divers", "more", False),
        ("fr", "Réglementation", "more", False),
        # German context and non-matches
        ("de", "Literatur", "more", True),
        ("de", "In der Literatur", "history", False),
        ("de", "Fingerhut in der Literatur", "history", False),
        ("de", "Kultur und Verwendung", "cultivation", False),
        ("de", "Kulturgeschichte", "history", False),
        ("de", "Kulturelle Bedeutung", "history", False),
        ("de", "Taraxacum officinale Weber ex F.H.Wigg.", "more", False),
        ("de", "Rechtslage", "more", False),
        # Spanish context and non-matches
        ("es", "Referencias", "more", True),
        ("es", "Referencias bíblicas", "history", False),
        ("es", "Cultivo", "cultivation", False),
        ("es", "Cultura", "history", False),
        ("es", "Especie invasora", "features", False),
        ("es", "Taraxacum officinale Weber ex F.H.Wigg.", "more", False),
        ("es", "Observaciones", "more", False),
    ],
)
def test_context_sensitive_and_non_matching_headings_for_fr_de_es(
    language: str, heading: str, expected_group: str, dropped: bool
) -> None:
    assert is_dropped_heading(heading, language=language) is dropped
    if not dropped:
        assert group_for_heading(heading, language=language) == expected_group


def test_same_heading_depends_on_article_language() -> None:
    assert group_for_heading("Culture", language="fr") == "cultivation"
    assert group_for_heading("Culture", language="en") == "history"
    assert is_dropped_heading("Literatur", language="de") is True
    for other in ("en", "it", "fr", "es"):
        assert is_dropped_heading("Literatur", language=other) is False


def test_accent_case_and_apostrophe_normalization_keeps_original_heading() -> None:
    assert group_for_heading("Etymologie", language="fr") == "history"
    assert group_for_heading("Étymologie", language="fr") == "history"
    assert group_for_heading("Genomica", language="es") == "features"
    assert group_for_heading("Genómica", language="es") == "features"
    assert group_for_heading("Utilisation par l\u2019homme", language="fr") == "uses"
    assert group_for_heading("Utilisation par l'homme", language="fr") == "uses"

    (group,) = group_sections(
        [ArticleSection("Étymologie", 2, "Du grec.")],
        language="fr",
    )
    assert group.key == "history"
    assert group.sections[0].heading == "Étymologie"


def test_language_outside_the_five_keeps_shared_grouping_and_checks_all_caution_words() -> None:
    assert group_for_heading("History", language="pt") == "history"
    assert group_for_heading("Cultura", language="pt") == "history"
    assert is_dropped_heading("References", language="pt") is True
    assert is_dropped_heading("Literatur", language="pt") is False

    # Health caution for languages outside the five checks all five languages' words.
    for heading in ("Toxicity", "Contre-indications", "Giftigkeit", "Contraindicaciones"):
        (group,) = group_sections([ArticleSection(heading, 2, "Text.")], language="pt")
        assert group.health_caution is True, heading
    (plain_group,) = group_sections([ArticleSection("Taxonomía", 2, "Text.")], language="pt")
    assert plain_group.health_caution is False


@pytest.mark.parametrize(
    ("language", "main_heading", "sub_heading", "safe_heading"),
    [
        ("fr", "Toxicité", "Contre-indications", "Répartition"),
        ("de", "Giftigkeit", "Nebenwirkungen", "Beschreibung"),
        ("es", "Intoxicación", "Tratamiento", "Taxonomía"),
    ],
)
def test_health_caution_on_main_and_subsections_for_fr_de_es(
    language: str, main_heading: str, sub_heading: str, safe_heading: str
) -> None:
    (main_group,) = group_sections([ArticleSection(main_heading, 2, "Text.")], language=language)
    assert main_group.health_caution is True

    (sub_group,) = group_sections(
        [
            ArticleSection(safe_heading, 2, "Intro."),
            ArticleSection(sub_heading, 3, "Detail."),
        ],
        language=language,
    )
    assert sub_group.health_caution is True

    (safe_group,) = group_sections([ArticleSection(safe_heading, 2, "Text.")], language=language)
    assert safe_group.health_caution is False


@pytest.mark.parametrize(
    ("language", "heading", "caution"),
    [
        ("fr", "Doses toxiques", True),
        ("fr", "Effets psychotropes", True),
        ("fr", "Symptômes observés", True),
        ("fr", "Apports nutritifs", True),
        ("fr", "Risque d'allergie", True),
        ("fr", "Effets sur les arbres", False),
        ("fr", "Espèce envahissante", False),
        ("fr", "Principales maladies", False),
        ("de", "Wirkungen auf die Schleimhäute", True),
        ("de", "Nachgesagte Wirkung", True),
        ("de", "Behandlung leichter und moderater Depression", True),
        ("de", "Speisekartoffeln", True),
        ("de", "Auswirkungen der globalen Erwärmung", False),
        ("de", "Behandlung durch die Forstwirtschaft", False),
        ("es", "Interacciones", True),
        ("es", "Efectos en animales", True),
        ("es", "Potencial carcinogénico", True),
        ("es", "Requerimientos edafoclimáticos", False),
    ],
)
def test_health_words_of_other_real_headings(language: str, heading: str, caution: bool) -> None:
    (group,) = group_sections(
        [ArticleSection("Zzz", 2, "Intro."), ArticleSection(heading, 3, "Detail.")],
        language=language,
    )
    assert group.health_caution is caution


@pytest.mark.parametrize(
    ("language", "heading", "expected"),
    [
        ("fr", "Plantations de thé", "cultivation"),
        ("fr", "Plante toxique", "features"),
        ("de", "Zitronen in Kunst und Kultur", "history"),
        ("de", "Forstwirtschaftliche Schädlinge", "cultivation"),
        ("de", "Zierpflanze", "uses"),
        ("de", "Botanische Formen und Kultivare", "cultivation"),
        ("es", "Parásitos", "cultivation"),
        ("es", "Componentes principales", "features"),
    ],
)
def test_groups_of_other_real_headings(language: str, heading: str, expected: str) -> None:
    assert group_for_heading(heading, language=language) == expected


def test_plain_headings_hide_only_true_equivalents_for_fr_de_es() -> None:
    for language, heading, expected_key in (
        ("fr", "Description", "description"),
        ("fr", "Utilisation", "uses"),
        ("fr", "Culture", "cultivation"),
        ("de", "Beschreibung", "description"),
        ("de", "Verwendung", "uses"),
        ("de", "Nutzung", "uses"),
        ("de", "Verbreitung", "distribution"),
        ("es", "Descripción", "description"),
        ("es", "Usos", "uses"),
        ("es", "Cultivo", "cultivation"),
        ("es", "Taxonomía", "taxonomy"),
    ):
        (group,) = group_sections([ArticleSection(heading, 2, "Text.")], language=language)
        assert group.key == expected_key
        assert group.sections[0].heading is None, (language, heading)

    for language, heading in (("de", "Giftigkeit"), ("es", "Importancia económica")):
        (group,) = group_sections([ArticleSection(heading, 2, "Text.")], language=language)
        assert group.sections[0].heading == heading


def test_editorial_marks_are_cleaned_on_parse_and_on_read_while_other_brackets_stay() -> None:
    phonetic_it = "[kor\u02c8bettsolo]"
    phonetic_fr = "[a.\u0261av]"
    raw_lead = (
        "Plante [réf. nécessaire] et [référence\u00a0nécessaire] "
        "[références souhaitées] [citation nécessaire] [Selon\u00a0qui\u00a0?] "
        f"[cita requerida] [¿quién?] […] {phonetic_it}."
    )
    raw_body = f"Texte [réf.\u00a0nécessaire] [Selon qui ?] et {phonetic_fr}."
    lead, sections = parse_extract(f"{raw_lead}\n\n== Description ==\n{raw_body}\n")
    assert lead == f"Plante et […] {phonetic_it}."
    assert sections == [ArticleSection("Description", 2, f"Texte et {phonetic_fr}.")]

    # Already-saved articles carrying editorial marks are also cleaned on read.
    saved = _article(
        "fr",
        lead=raw_lead,
        sections=[{"heading": "Description", "level": 2, "text": raw_body}],
    )
    about = get_identity_about(_database(articles=[saved]), IDENTITY_ID)
    assert about.article is not None
    assert about.article.introduction == f"Plante et […] {phonetic_it}."
    assert about.article.groups[0].sections[0].text == f"Texte et {phonetic_fr}."


def test_shortened_real_fr_de_es_articles_group_in_order_and_drop_links() -> None:
    fr = parse_article("fr", _fixture("trachycarpus-fortunei-fr"))
    fr_groups = group_sections(fr.sections, language="fr")
    assert [group.key for group in fr_groups] == [
        "uses",
        "features",
        "description",
        "cultivation",
        "distribution",
        "taxonomy",
    ]
    fr_shown = {section.heading for group in fr_groups for section in group.sections}
    assert fr_shown.isdisjoint(
        {"Annexes", "Références taxinomiques", "Liens externes", "Références"}
    )
    fr_by_key = {group.key: group for group in fr_groups}
    assert fr_by_key["uses"].health_caution is True
    assert fr_by_key["description"].health_caution is True
    assert fr_by_key["features"].health_caution is False

    de = parse_article("de", _fixture("weissbeerige-mistel-de"))
    de_groups = group_sections(de.sections, language="de")
    assert [group.key for group in de_groups] == [
        "history",
        "uses",
        "features",
        "description",
        "distribution",
        "taxonomy",
    ]
    de_shown = {section.heading for group in de_groups for section in group.sections}
    assert de_shown.isdisjoint({"Literatur", "Weblinks", "Einzelnachweise"})
    de_by_key = {group.key: group for group in de_groups}
    assert de_by_key["uses"].health_caution is True
    assert de_by_key["features"].health_caution is True
    assert de_by_key["history"].health_caution is False

    es = parse_article("es", _fixture("agave-americana-es"))
    es_groups = group_sections(es.sections, language="es")
    assert [group.key for group in es_groups] == [
        "history",
        "uses",
        "features",
        "description",
        "taxonomy",
    ]
    es_shown = {section.heading for group in es_groups for section in group.sections}
    assert es_shown.isdisjoint({"Véase también", "Referencias", "Bibliografía", "Enlaces externos"})
    es_by_key = {group.key: group for group in es_groups}
    assert es_by_key["uses"].health_caution is True
    assert es_by_key["features"].health_caution is True
    assert es_by_key["history"].health_caution is False


def test_introduction_drops_what_a_lost_pronunciation_leaves() -> None:
    lead, sections = parse_extract(
        "Solanaceae (), or the nightshades, is a family.\n"
        "Caryophyllales ( KARR-ee-oh) is an order (of plants).\n\n"
        "== Name ==\nSalvia ( or ) is a genus."
    )
    assert lead == (
        "Solanaceae, or the nightshades, is a family.\n"
        "Caryophyllales (KARR-ee-oh) is an order (of plants)."
    )
    assert sections[0].text == "Salvia is a genus."
    # Articles saved before this rule are cleaned when they are read.
    assert clean_text("Solanaceae (), a family.") == "Solanaceae, a family."
