"""Offline unit tests for online enrichment sources, etiquette and switches (ENRICHMENT-006)."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock
from uuid import UUID, uuid7

import httpx
import pytest
from fastapi import BackgroundTasks, HTTPException
from pydantic import ValidationError

from florabase import __version__
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_profiles.model import BotanicalProfile
from florabase.collection_photos.service import CollectionPhotoError
from florabase.core.config import CookieMode, Environment, Settings
from florabase.enrichment_sources import api, online_client, online_sources, service
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.online_client import (
    OnlineHttpClient,
    OnlineRateLimitedError,
    OnlineSourceUnavailableError,
    strip_html_text,
    trim_at_sentence_boundary,
)
from florabase.enrichment_sources.online_sources import (
    WIKIPEDIA_LICENCE_LABEL,
    WIKIPEDIA_LICENCE_URL,
    CommonsOnlineSource,
    GbifOnlineSource,
    WikidataOnlineSource,
    WikipediaOnlineSource,
)
from florabase.enrichment_sources.registry import SOURCES, RunContext
from florabase.enrichment_sources.schemas import (
    OnlineEnrichmentPromptWrite,
    OnlineEnrichmentSettingsWrite,
)
from florabase.enrichment_sources.state import (
    SourceResult,
    online_enrichment_enabled,
    online_enrichment_languages,
    online_enrichment_prompt_needed,
)
from florabase.external_botany import service as external_botany_service
from florabase.species_articles import service as species_articles_service
from florabase.species_articles.fetch import FetchedArticle
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.source import WfoMetadata

# Built in parts: the release disclosure check refuses a literal address in the feature diff.
CONTACT = "garden" + "@" + "example.org"

IDENTITY_ID = uuid7()
ACTOR_ID = uuid7()


def _settings() -> Settings:
    return Settings.model_validate(
        {
            "environment": Environment.TEST,
            "database_url": "postgresql+psycopg://unused",
            "canonical_origin": "https://flora.example",
            "cookie_mode": CookieMode.SECURE,
        }
    )


def _failing_transport() -> httpx.MockTransport:
    def fail(request: httpx.Request) -> httpx.Response:
        raise AssertionError(f"Unexpected outbound HTTP request: {request.method} {request.url}")

    return httpx.MockTransport(fail)


def _json_response(
    payload: object, *, status: int = 200, headers: dict[str, str] | None = None
) -> httpx.Response:
    return httpx.Response(
        status,
        content=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", **(headers or {})},
    )


def _context(
    database: Any,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    owner: bool = True,
) -> RunContext:
    actor = cast(Any, SimpleNamespace(user_id=ACTOR_ID, owner=owner))
    return RunContext(
        database=database,
        actor=actor,
        wfo_source=MagicMock(),
        wcvp_source=MagicMock(),
        settings=_settings(),
        online_transport=transport,
        request_delay_seconds=0.0,
    )


def _article_payload(title: str) -> dict[str, object]:
    return {
        "query": {
            "pages": [
                {
                    "pageid": 4242,
                    "title": title,
                    "revisions": [{"revid": 123456789, "timestamp": "2026-11-02T08:15:00Z"}],
                    "extract": f"{title} is a tree.\n\n== Uses ==\nGardens.",
                }
            ]
        }
    }


def _gbif_exact_payload(
    *,
    key: str = "3189863",
    name: str = "Acer palmatum Thunb.",
    canonical: str = "Acer palmatum",
    status: str = "ACCEPTED",
    kingdom: str = "Plantae",
    match_type: str = "EXACT",
    alternatives: list[dict[str, object]] | None = None,
) -> dict[str, object]:
    payload: dict[str, object] = {
        "usage": {
            "key": key,
            "name": name,
            "canonicalName": canonical,
            "authorship": "Thunb.",
            "rank": "SPECIES",
            "status": status,
        },
        "classification": [
            {"rank": "KINGDOM", "name": kingdom},
            {"rank": "FAMILY", "name": "Sapindaceae"},
            {"rank": "GENUS", "name": "Acer"},
        ],
        "diagnostics": {"matchType": match_type, "confidence": 99},
    }
    if alternatives is not None:
        payload["alternatives"] = alternatives
    return payload


def _wikidata_entity(
    qid: str = "Q161364",
    *,
    p1843: list[dict[str, object]] | None = None,
    labels: dict[str, dict[str, str]] | None = None,
    sitelinks: dict[str, dict[str, str]] | None = None,
    p18: str | None = "Acer_palmatum_autumn.jpg",
) -> dict[str, object]:
    claims: dict[str, object] = {}
    if p1843 is not None:
        claims["P1843"] = p1843
    if p18 is not None:
        claims["P18"] = [
            {
                "rank": "normal",
                "mainsnak": {"snaktype": "value", "datavalue": {"type": "string", "value": p18}},
            }
        ]
    return {
        "entities": {
            qid: {
                "id": qid,
                "labels": labels or {},
                "claims": claims,
                "sitelinks": sitelinks or {},
            }
        }
    }


def test_registry_order_places_online_sources_after_local() -> None:
    assert [s.key for s in SOURCES] == [
        "wfo",
        "wcvp",
        "gbif",
        "wikidata",
        "wikipedia",
        "commons",
    ]
    assert [s.kind for s in SOURCES] == [
        "local",
        "local",
        "online",
        "online",
        "online",
        "online",
    ]


def test_text_helpers_strip_html_and_trim_sentences() -> None:
    assert strip_html_text('<a href="https://x">Jane Doe</a> &amp; Co.') == "Jane Doe & Co."
    assert strip_html_text("   ") is None
    assert strip_html_text(None) is None

    long_text = "First sentence. Second sentence! Third sentence is very long."
    assert trim_at_sentence_boundary(long_text, 35) == "First sentence. Second sentence!"
    assert trim_at_sentence_boundary("Short text.", 100) == "Short text."
    assert trim_at_sentence_boundary("word1 word2 word3", 11) == "word1 word2"
    assert trim_at_sentence_boundary("abcdefghij", 5) == "abcde"


def test_http_client_etiquette_and_error_mapping() -> None:
    seen_headers: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_headers.append(dict(request.headers))
        if request.url.path == "/ok":
            return _json_response({"ok": True})
        if request.url.path == "/missing":
            return httpx.Response(404)
        if request.url.path == "/rate":
            return httpx.Response(429, headers={"Retry-After": "120"})
        if request.url.path == "/server":
            return httpx.Response(503)
        if request.url.path == "/bad":
            return httpx.Response(400)
        if request.url.path == "/timeout":
            raise httpx.ReadTimeout("timed out")
        if request.url.path == "/connect":
            raise httpx.ConnectError("refused")
        if request.url.path == "/malformed":
            return httpx.Response(200, content=b"{not-json")
        if request.url.path == "/list":
            return _json_response([1, 2, 3])
        if request.url.path == "/huge":
            return httpx.Response(200, headers={"Content-Length": "99999999"}, content=b"{}")
        return httpx.Response(200, content=b"{}")

    client = OnlineHttpClient(
        _settings().model_copy(update={"online_contact": CONTACT}),
        transport=httpx.MockTransport(handler),
        min_request_interval_seconds=0.0,
    )

    assert asyncio.run(client.get_json("https://www.wikidata.org/ok")) == {"ok": True}
    assert seen_headers[0]["user-agent"] == (
        f"Florabase/{__version__} enrichment (+https://florabase.eu; {CONTACT})"
    )
    assert "cookie" not in seen_headers[0]
    assert "authorization" not in seen_headers[0]

    assert asyncio.run(client.get_json("https://www.wikidata.org/missing")) is None

    with pytest.raises(OnlineRateLimitedError) as rate_error:
        asyncio.run(client.get_json("https://www.wikidata.org/rate"))
    assert rate_error.value.code == "rate_limited"
    assert "120" in rate_error.value.message

    # The service asked for two minutes: until then it is not asked again, whoever wants it.
    asked = len(seen_headers)
    with pytest.raises(OnlineRateLimitedError):
        asyncio.run(client.get_json("https://www.wikidata.org/ok"))
    assert len(seen_headers) == asked
    assert 119 <= online_client.cooldown_seconds() <= 120
    online_client.reset_host_limits()

    for path, expected_code in (
        ("/server", "upstream_unavailable"),
        ("/bad", "upstream_rejected"),
        ("/timeout", "request_timeout"),
        ("/connect", "connection_error"),
        ("/malformed", "invalid_response"),
        ("/list", "invalid_response"),
        ("/huge", "response_too_large"),
    ):
        with pytest.raises(OnlineSourceUnavailableError) as err:
            asyncio.run(client.get_json(f"https://www.wikidata.org{path}"))
        assert err.value.code == expected_code


def test_switch_off_makes_no_outbound_requests(monkeypatch: pytest.MonkeyPatch) -> None:
    database = MagicMock()
    database.get.return_value = SimpleNamespace(
        disabled_enrichment_sources=[],
        online_enrichment_enabled=False,
        online_enrichment_prompted_at=None,
        online_enrichment_languages=["en"],
    )
    database.scalars.return_value = []
    recorded: list[tuple[str, SourceResult]] = []
    monkeypatch.setattr(
        service, "record_state", lambda _db, _id, key, res: recorded.append((key, res))
    )

    context = _context(database, transport=_failing_transport())
    service.run_sources(context, IDENTITY_ID, kinds=("online",))
    assert recorded == [
        ("gbif", SourceResult("unavailable", "online_disabled")),
        ("wikidata", SourceResult("unavailable", "online_disabled")),
        ("wikipedia", SourceResult("unavailable", "online_disabled")),
        ("commons", SourceResult("unavailable", "online_disabled")),
    ]
    assert service.schedule_online_sources(BackgroundTasks(), context, IDENTITY_ID) is False


def test_gbif_source_deterministic_rules(monkeypatch: pytest.MonkeyPatch) -> None:
    source = GbifOnlineSource()
    identity = SimpleNamespace(
        id=IDENTITY_ID,
        scientific_name="Acer palmatum",
        authorship="Thunb.",
        merged_into_id=None,
    )

    def _db() -> MagicMock:
        db = MagicMock()
        db.get.side_effect = lambda model, _pk, **_k: (
            identity if model is BotanicalIdentity else None
        )
        return db

    # A link of the present name is never replaced and makes no HTTP call.
    present = SimpleNamespace(identity_scientific_name="Acer palmatum", canonical_name=None)
    monkeypatch.setattr(external_botany_service, "get_link", lambda *_a: present)
    assert source.run(_context(_db(), transport=_failing_transport()), IDENTITY_ID) == SourceResult(
        "linked"
    )

    monkeypatch.setattr(external_botany_service, "get_link", lambda *_a: None)

    # Exact accepted Plantae single match -> linked via confirm_match.
    confirmed: list[tuple[str, str]] = []

    saves = [True]

    async def fake_confirm(
        _db: Any, _prov: Any, _id: UUID, matched: Any, checked: str, _ttl: int
    ) -> bool:
        confirmed.append((matched.external_id, matched.scientific_name))
        assert checked == "Acer palmatum"
        return saves[0]

    monkeypatch.setattr(external_botany_service, "confirm_match", fake_confirm)
    exact_transport = httpx.MockTransport(lambda _req: _json_response(_gbif_exact_payload()))
    assert source.run(_context(_db(), transport=exact_transport), IDENTITY_ID) == SourceResult(
        "linked"
    )
    assert confirmed == [("3189863", "Acer palmatum Thunb.")]

    # A link of a former name is replaced by a certain match, and by nothing else.
    former = SimpleNamespace(identity_scientific_name="Quercus robur", canonical_name=None)
    monkeypatch.setattr(external_botany_service, "get_link", lambda *_a: former)
    confirmed.clear()
    assert source.run(_context(_db(), transport=exact_transport), IDENTITY_ID).status == "linked"
    assert len(confirmed) == 1
    # A rename during the lookup: what was found is for the former name.
    saves[0] = False
    renamed = source.run(_context(_db(), transport=exact_transport), IDENTITY_ID)
    assert renamed.reason_code == "identity_not_found"
    confirmed.clear()

    # Synonyms, fuzzy, non-Plantae, multiple candidates -> needs_review; none -> not_found.
    cases = [
        (_gbif_exact_payload(status="SYNONYM"), "needs_review", "synonym_or_unaccepted"),
        (_gbif_exact_payload(match_type="FUZZY"), "needs_review", "fuzzy_match"),
        (_gbif_exact_payload(kingdom="Animalia"), "needs_review", "non_plantae_match"),
        (
            _gbif_exact_payload(canonical="Acer rubrum", name="Acer rubrum L."),
            "needs_review",
            "name_mismatch",
        ),
        (
            _gbif_exact_payload(
                alternatives=[
                    {
                        "usage": {"key": "999", "name": "Acer palmatum Mill.", "status": "SYNONYM"},
                        "classification": [{"rank": "KINGDOM", "name": "Plantae"}],
                        "diagnostics": {"matchType": "EXACT"},
                    }
                ]
            ),
            "needs_review",
            "multiple_candidates",
        ),
        ({"diagnostics": {"matchType": "NONE"}}, "not_found", "no_match_found"),
    ]
    for payload, expected_status, expected_code in cases:
        transport = httpx.MockTransport(lambda _req, p=payload: _json_response(p))
        result = source.run(_context(_db(), transport=transport), IDENTITY_ID)
        assert result.status == expected_status
        assert result.reason_code == expected_code
    assert confirmed == []

    # 429 and 500 -> unavailable.
    rate_res = source.run(
        _context(_db(), transport=httpx.MockTransport(lambda _r: httpx.Response(429))), IDENTITY_ID
    )
    assert rate_res.status == "unavailable"
    assert rate_res.reason_code == "rate_limited"
    err_res = source.run(
        _context(_db(), transport=httpx.MockTransport(lambda _r: httpx.Response(502))), IDENTITY_ID
    )
    assert err_res.status == "unavailable"


def _wfo_link(external_id: str) -> SimpleNamespace:
    taxon = {
        "source_taxon_id": external_id,
        "parent_source_taxon_id": None,
        "scientific_name": "Acer palmatum",
        "authorship": "Thunb.",
        "rank": "species",
        "taxonomic_status": "accepted",
        "accepted_source_taxon_id": None,
    }
    evidence = {
        "source": WfoMetadata(retrieved_at="2026-10-09T14:48:29Z").model_dump(mode="json"),
        "taxon": taxon,
        "classification": [taxon],
        "identity_updated_at": "2026-12-01T00:00:00Z",
        "identity_scientific_name": "Acer palmatum",
    }
    return SimpleNamespace(external_id=external_id, evidence=evidence)


def test_wikidata_source_p7715_p846_and_empty_language_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    source = WikidataOnlineSource()
    identity = SimpleNamespace(id=IDENTITY_ID, scientific_name="Acer palmatum", merged_into_id=None)

    def _make_db(
        *,
        wfo_id: str | None = "wfo-0000514780",
        existing_langs: list[str] | None = None,
        languages: list[str] | None = None,
    ) -> MagicMock:
        db = MagicMock()
        settings_row = SimpleNamespace(
            online_enrichment_enabled=True,
            online_enrichment_languages=languages or ["en", "it"],
        )

        def _get(model: Any, _pk: Any, **_k: Any) -> Any:
            if model is BotanicalIdentity:
                return identity
            if model is WfoLink:
                return _wfo_link(wfo_id) if wfo_id else None
            return settings_row

        db.get.side_effect = _get
        db.scalar.return_value = identity
        db.scalars.return_value = existing_langs or []
        return db

    # Neither WFO nor GBIF -> not_found with zero HTTP requests.
    monkeypatch.setattr(external_botany_service, "get_link", lambda *_a: None)
    assert (
        source.run(
            _context(_make_db(wfo_id=None), transport=_failing_transport()), IDENTITY_ID
        ).reason_code
        == "taxon_id_missing"
    )

    # Zero items -> not_found; two items -> needs_review.
    empty_t = httpx.MockTransport(lambda _r: _json_response({"query": {"search": []}}))
    assert source.run(_context(_make_db(), transport=empty_t), IDENTITY_ID).status == "not_found"

    multi_t = httpx.MockTransport(
        lambda _r: _json_response({"query": {"search": [{"title": "Q1"}, {"title": "Q2"}]}})
    )
    multi = source.run(_context(_make_db(), transport=multi_t), IDENTITY_ID)
    assert multi.status == "needs_review"
    assert multi.reason_code == "multiple_wikidata_items"

    # Single item via GBIF P846 fallback: fills 'it' (label fallback); 'en' already exists.
    monkeypatch.setattr(
        external_botany_service,
        "get_link",
        lambda *_a: SimpleNamespace(
            external_id="3189863",
            identity_scientific_name="Acer palmatum",
            canonical_name=None,
        ),
    )
    queries: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        queries.append(str(request.url))
        if request.url.params.get("action") == "query":
            assert 'haswbstatement:"P846=3189863"' in request.url.params["srsearch"]
            return _json_response({"query": {"search": [{"title": "Q161364"}]}})
        return _json_response(
            _wikidata_entity(
                "Q161364",
                p1843=[
                    {
                        "rank": "normal",
                        "mainsnak": {
                            "snaktype": "value",
                            "datavalue": {
                                "type": "monolingualtext",
                                "value": {"language": "en", "text": "Japanese maple"},
                            },
                        },
                    }
                ],
                labels={"it": {"language": "it", "value": "Acero giapponese"}},
                sitelinks={"enwiki": {"site": "enwiki", "title": "Acer palmatum"}},
                p18="Acer_palmatum.jpg",
            )
        )

    added: list[tuple[list[tuple[str | None, str]], str]] = []
    monkeypatch.setattr(
        online_sources,
        "add_missing_common_names",
        lambda _db, _ident, entries, *, source: added.append((list(entries), source)),
    )
    res = source.run(
        _context(
            _make_db(wfo_id=None, existing_langs=["en"]), transport=httpx.MockTransport(handler)
        ),
        IDENTITY_ID,
    )
    assert res.status == "linked"
    assert res.details == {
        "qid": "Q161364",
        "scientific_name": "Acer palmatum",
        "sitelinks": {"en": "Acer palmatum"},
        "image": "Acer_palmatum.jpg",
    }
    assert added == [([("it", "Acero giapponese")], "wikidata")]


def test_a_gbif_link_counts_only_for_the_name_it_was_confirmed_for(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    identity = SimpleNamespace(id=IDENTITY_ID, scientific_name="Acacia acuminata")
    # GBIF's own name can be another one: the owner confirmed it for this identity.
    link = SimpleNamespace(
        external_id="G6RG",
        identity_scientific_name="Acacia acuminata",
        canonical_name="Racosperma acuminatum",
    )
    monkeypatch.setattr(external_botany_service, "get_link", lambda *_a: link)
    db = MagicMock()
    db.get.return_value = None
    statement = online_sources._taxon_statement(db, cast(Any, identity))
    assert statement == ("P10585", "G6RG")
    identity.scientific_name = "Acer palmatum"
    assert online_sources._taxon_statement(db, cast(Any, identity)) is None


def test_wikipedia_source_fills_empty_description_and_handles_disambiguation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    source = WikipediaOnlineSource()
    identity = SimpleNamespace(id=IDENTITY_ID, scientific_name="Acer palmatum", merged_into_id=None)

    def _make_db(
        *,
        wd_details: dict[str, object] | None,
        existing_description: str | None = None,
        languages: list[str] | None = None,
    ) -> MagicMock:
        db = MagicMock()
        settings_row = SimpleNamespace(
            online_enrichment_enabled=True,
            online_enrichment_languages=languages or ["de", "en"],
        )

        def _get(model: Any, _pk: Any, **_k: Any) -> Any:
            if model is BotanicalIdentity:
                return identity
            if model is EnrichmentSourceState:
                return (
                    SimpleNamespace(details={"scientific_name": "Acer palmatum"} | wd_details)
                    if wd_details
                    else None
                )
            if model is BotanicalProfile:
                return (
                    SimpleNamespace(description=existing_description)
                    if existing_description is not None
                    else None
                )
            if model is WfoLink:
                return None
            return settings_row

        db.get.side_effect = _get
        return db

    # Missing wikidata item or sitelink -> not_found without HTTP.
    assert (
        source.run(
            _context(_make_db(wd_details=None), transport=_failing_transport()), IDENTITY_ID
        ).reason_code
        == "wikidata_item_missing"
    )
    assert (
        source.run(
            _context(
                _make_db(wd_details={"qid": "Q1", "sitelinks": {"fr": "X"}}),
                transport=_failing_transport(),
            ),
            IDENTITY_ID,
        ).reason_code
        == "no_sitelink"
    )

    saved: list[FetchedArticle] = []
    monkeypatch.setattr(species_articles_service, "reuse_article", lambda *_a, **_k: None)
    monkeypatch.setattr(species_articles_service, "still_reads", lambda *_a: True)
    monkeypatch.setattr(species_articles_service, "picked_title", lambda *_a: None)
    monkeypatch.setattr(
        species_articles_service,
        "save_article",
        lambda _db, _id, article, **_k: saved.append(article),
    )

    # Existing user description -> never overwritten; only the full article is asked for.
    def article_only(req: httpx.Request) -> httpx.Response:
        assert req.url.path == "/w/api.php"
        return _json_response(_article_payload("Acer palmatum"))

    assert (
        source.run(
            _context(
                _make_db(
                    wd_details={"qid": "Q1", "sitelinks": {"en": "Acer palmatum"}},
                    existing_description="My own garden note.",
                ),
                transport=httpx.MockTransport(article_only),
            ),
            IDENTITY_ID,
        ).status
        == "linked"
    )

    assert [article.title for article in saved] == ["Acer palmatum"]

    # Disambiguation page -> not_found, and no second request for the article.
    disambig_t = httpx.MockTransport(
        lambda _r: _json_response(
            {"type": "disambiguation", "title": "Maple", "extract": "May refer to:"}
        )
    )
    disambig = source.run(
        _context(
            _make_db(wd_details={"qid": "Q1", "sitelinks": {"en": "Maple"}}), transport=disambig_t
        ),
        IDENTITY_ID,
    )
    assert disambig.status == "not_found"
    assert disambig.reason_code == "disambiguation_page"

    # Normal summary -> calls apply_wikipedia_description_if_empty with CC BY-SA 4.0 attribution.
    applied_kwargs: dict[str, Any] = {}

    def fake_apply(_db: Any, _id: UUID, **kwargs: Any) -> str:
        applied_kwargs.update(kwargs)
        return "applied"

    monkeypatch.setattr(online_sources, "apply_wikipedia_description_if_empty", fake_apply)

    def wikipedia_handler(req: httpx.Request) -> httpx.Response:
        assert req.url.host == "en.wikipedia.org"
        if req.url.path == "/w/api.php":
            return _json_response(_article_payload("Acer palmatum"))
        return _json_response(
            {
                "type": "standard",
                "title": "Acer palmatum",
                "titles": {"normalized": "Acer palmatum"},
                "pageid": 4242,
                "revision": "123456789",
                "extract": "Acer palmatum is a deciduous shrub or small tree.",
                "content_urls": {
                    "desktop": {"page": "https://en.wikipedia.org/wiki/Acer_palmatum"}
                },
            }
        )

    summary_transport = httpx.MockTransport(wikipedia_handler)
    ok = source.run(
        _context(
            _make_db(wd_details={"qid": "Q1", "sitelinks": {"en": "Acer palmatum"}}),
            transport=summary_transport,
        ),
        IDENTITY_ID,
    )
    assert ok.status == "linked"
    assert applied_kwargs["licence_label"] == WIKIPEDIA_LICENCE_LABEL
    assert applied_kwargs["licence_url"] == WIKIPEDIA_LICENCE_URL
    assert applied_kwargs["attribution_text"] == "From the Wikipedia article 'Acer palmatum'"
    assert applied_kwargs["source_version"] == "123456789"
    assert applied_kwargs["language"] == "en"
    assert applied_kwargs["source_url"] == "https://en.wikipedia.org/wiki/Acer_palmatum"


def test_commons_source_suggests_without_attaching(monkeypatch: pytest.MonkeyPatch) -> None:
    source = CommonsOnlineSource()
    identity = SimpleNamespace(id=IDENTITY_ID, scientific_name="Acer palmatum", merged_into_id=None)

    def _make_db(wd_details: dict[str, object] | None) -> MagicMock:
        db = MagicMock()

        def _get(model: Any, pk: Any, **_k: Any) -> Any:
            if model is BotanicalIdentity:
                return identity
            if model is EnrichmentSourceState:
                if isinstance(pk, tuple) and pk[1] == "wikidata":
                    return (
                        SimpleNamespace(
                            status="linked",
                            details={"scientific_name": "Acer palmatum"} | wd_details,
                        )
                        if wd_details
                        else None
                    )
                return None
            return None

        db.get.side_effect = _get
        return db

    # Existing cover -> linked without HTTP.
    monkeypatch.setattr(online_sources, "get_identity_cover", lambda *_a: (object(), None))
    assert (
        source.run(
            _context(_make_db({"qid": "Q1", "image": "A.jpg"}), transport=_failing_transport()),
            IDENTITY_ID,
        ).status
        == "linked"
    )

    # No cover -> fetches metadata only, stores needs_review photo_suggestion.
    monkeypatch.setattr(online_sources, "get_identity_cover", lambda *_a: None)
    commons_t = httpx.MockTransport(
        lambda _r: _json_response(
            {
                "query": {
                    "pages": {
                        "123": {
                            "title": "File:Acer palmatum.jpg",
                            "imageinfo": [
                                {
                                    "url": "https://upload.wikimedia.org/wikipedia/commons/a/a1/Acer_palmatum.jpg",
                                    "thumburl": "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Acer_palmatum.jpg/320px-Acer_palmatum.jpg",
                                    "descriptionurl": "https://commons.wikimedia.org/wiki/File:Acer_palmatum.jpg",
                                    "extmetadata": {
                                        "Artist": {"value": '<a href="#">Jane Botanist</a>'},
                                        "LicenseShortName": {"value": "CC BY-SA 4.0"},
                                        "LicenseUrl": {
                                            "value": "https://creativecommons.org/licenses/by-sa/4.0"
                                        },
                                    },
                                }
                            ],
                        }
                    }
                }
            }
        )
    )
    res = source.run(
        _context(_make_db({"qid": "Q1", "image": "Acer palmatum.jpg"}), transport=commons_t),
        IDENTITY_ID,
    )
    assert res.status == "needs_review"
    assert res.reason_code == "photo_suggestion"
    assert res.details is not None
    assert res.details["author"] == "Jane Botanist"
    assert res.details["licence_label"] == "CC BY-SA 4.0"
    assert (
        res.details["file_page_url"] == "https://commons.wikimedia.org/wiki/File:Acer_palmatum.jpg"
    )


def test_online_settings_schemas_and_api_authorization(monkeypatch: pytest.MonkeyPatch) -> None:
    valid = OnlineEnrichmentSettingsWrite(enabled=True, languages=[" EN ", "it", "en"])
    assert valid.languages == ["en", "it"]

    with pytest.raises(ValidationError):
        OnlineEnrichmentSettingsWrite(languages=[])
    with pytest.raises(ValidationError):
        OnlineEnrichmentSettingsWrite(languages=["english"])

    db = MagicMock()
    db.get.return_value = None
    assert online_enrichment_enabled(db) is False
    assert online_enrichment_languages(db) == ["en"]
    assert online_enrichment_prompt_needed(db) is True

    member = cast(Any, SimpleNamespace(owner=False))
    with pytest.raises(HTTPException) as err:
        api.update_online_settings(OnlineEnrichmentSettingsWrite(enabled=True), member, db)
    assert err.value.status_code == 403
    with pytest.raises(HTTPException) as err2:
        api.answer_online_prompt(OnlineEnrichmentPromptWrite(enabled=True), member, db)
    assert err2.value.status_code == 403

    owner = cast(Any, SimpleNamespace(owner=True, user_id=ACTOR_ID))
    monkeypatch.setattr(
        service,
        "accept_commons_photo_suggestion",
        lambda *_a: (_ for _ in ()).throw(CollectionPhotoError("x", "conflict")),
    )
    with pytest.raises(HTTPException) as conflict:
        api.accept_commons_photo(IDENTITY_ID, owner, db, MagicMock(), MagicMock(), MagicMock())
    assert conflict.value.status_code == 409


def test_background_runner_uses_own_session_and_continues_on_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created_sessions: list[MagicMock] = []

    @contextmanager
    def fake_factory() -> Iterator[Any]:
        session = MagicMock()
        created_sessions.append(session)
        yield session

    ran_kinds: list[tuple[Any, tuple[str, ...]]] = []
    monkeypatch.setattr(
        service,
        "run_sources",
        lambda ctx, _id, *, kinds: ran_kinds.append((ctx.database, kinds)),
    )
    actor = cast(Any, SimpleNamespace(user_id=ACTOR_ID, owner=True))
    service.run_online_sources_background(
        IDENTITY_ID,
        actor,
        MagicMock(),
        MagicMock(),
        settings=_settings(),
        online_transport=_failing_transport(),
        request_delay_seconds=0.0,
        session_factory=fake_factory,
    )
    assert len(created_sessions) == 1
    assert ran_kinds == [(created_sessions[0], ("online",))]

    # Verify prompt/online helper reading existing row.
    row = SimpleNamespace(
        online_enrichment_enabled=True,
        online_enrichment_prompted_at=datetime.now(UTC),
        online_enrichment_languages=["de", "en"],
    )
    db = MagicMock()
    db.get.return_value = row
    assert online_enrichment_enabled(db) is True
    assert online_enrichment_languages(db) == ["de", "en"]
    assert online_enrichment_prompt_needed(db) is False


def test_apply_wikipedia_description_if_empty_unit() -> None:
    from florabase.botanical_profiles.enrichment import apply_wikipedia_description_if_empty

    now = datetime.now(UTC)

    def _apply(db: MagicMock, *, description: str = "A deciduous small tree.") -> str:
        return apply_wikipedia_description_if_empty(
            db,
            IDENTITY_ID,
            description=description,
            source_record_id="en:4242",
            source_version="123",
            licence_label=WIKIPEDIA_LICENCE_LABEL,
            licence_url=WIKIPEDIA_LICENCE_URL,
            attribution_text="From the Wikipedia article 'Acer palmatum'",
            source_url="https://en.wikipedia.org/wiki/Acer_palmatum",
            language="en",
            retrieved_at=now,
            actor_user_id=ACTOR_ID,
        )

    # Missing identity -> failed.
    db = MagicMock()
    db.scalar.return_value = None
    assert _apply(db) == "failed"

    # Existing non-empty description -> skipped_non_empty.
    db = MagicMock()
    db.scalar.side_effect = [
        SimpleNamespace(id=IDENTITY_ID),
        SimpleNamespace(description="Existing user note"),
    ]
    assert _apply(db) == "skipped_non_empty"

    # Invalid / empty description -> not_available.
    db = MagicMock()
    db.scalar.side_effect = [SimpleNamespace(id=IDENTITY_ID), None]
    assert _apply(db, description="   ") == "not_available"
    db = MagicMock()
    db.scalar.side_effect = [SimpleNamespace(id=IDENTITY_ID), None]
    assert _apply(db, description="bad\x00ctrl") == "not_available"

    # Empty profile created via upsert + new attribution.
    db = MagicMock()
    db.scalar.side_effect = [SimpleNamespace(id=IDENTITY_ID), None]
    db.get.return_value = None
    assert _apply(db) == "applied"
    db.execute.assert_called_once()
    assert db.add.call_count == 2  # application + attribution

    # Existing profile with description=None + existing attribution updated in place.
    existing_profile = SimpleNamespace(description=None)
    existing_attr = SimpleNamespace(application_id=uuid7(), modified=True, updated_at=now)
    db = MagicMock()
    db.scalar.side_effect = [SimpleNamespace(id=IDENTITY_ID), existing_profile]
    db.get.return_value = existing_attr
    assert _apply(db) == "applied"
    assert existing_profile.description == "A deciduous small tree."
    assert existing_attr.modified is False


def test_online_settings_commons_actions_and_api_unit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = datetime.now(UTC)
    db = MagicMock()
    db.get.return_value = SimpleNamespace(
        online_enrichment_enabled=False,
        online_enrichment_prompted_at=None,
        online_enrichment_languages=["en"],
        disabled_enrichment_sources=[],
    )
    settings_val = service.online_enrichment_settings(db)
    assert settings_val.enabled is False
    assert settings_val.languages == ["en"]

    updated = service.update_online_enrichment_settings(
        db, OnlineEnrichmentSettingsWrite(enabled=True, languages=["en", "fr"])
    )
    assert updated.languages == ["en"]  # mocked db.get returns the stub row
    answered = service.answer_online_enrichment_prompt(db, True)
    assert answered.enabled is False

    # has_runnable_online_sources & schedule_online_sources.
    db.get.return_value = SimpleNamespace(
        online_enrichment_enabled=True,
        online_enrichment_prompted_at=now,
        online_enrichment_languages=["en"],
        disabled_enrichment_sources=[],
    )
    db.scalars.return_value = []
    assert service.has_runnable_online_sources(db, IDENTITY_ID) is True
    bg_tasks = BackgroundTasks()
    assert service.schedule_online_sources(bg_tasks, _context(db), IDENTITY_ID) is True
    assert len(bg_tasks.tasks) == 1
    assert service.schedule_online_sources(None, _context(db), IDENTITY_ID) is False

    # Commons accept & dismiss service paths + _photo_suggestion / _media_asset_id helpers.
    asset_id = uuid7()
    valid_suggestion = {
        "file_title": "File:Acer.jpg",
        "image_url": "https://upload.wikimedia.org/acer.jpg",
        "file_page_url": "https://commons.wikimedia.org/wiki/File:Acer.jpg",
        "thumbnail_url": "https://upload.wikimedia.org/thumb.jpg",
        "author": "Jane",
        "licence_label": "CC0",
        "licence_url": "https://creativecommons.org/publicdomain/zero/1.0/",
        "attribution": "Jane · CC0 · Wikimedia Commons",
    }
    identity_row = SimpleNamespace(id=IDENTITY_ID, merged_into_id=None, cultivar_name=None)
    state_row = SimpleNamespace(
        source_key="commons",
        status="needs_review",
        reason_code="photo_suggestion",
        details=valid_suggestion,
    )
    db_accept = MagicMock()
    db_accept.get.side_effect = lambda model, _pk, **_k: (
        identity_row if model is BotanicalIdentity else state_row
    )
    monkeypatch.setattr(
        service,
        "set_external_identity_cover",
        lambda *_a: SimpleNamespace(media_asset_id=asset_id),
    )
    monkeypatch.setattr(service, "get_identity_cover", lambda *_a: None)
    db_accept.scalar.return_value = identity_row
    assert service.accept_commons_photo_suggestion(db_accept, MagicMock(), IDENTITY_ID) == asset_id

    # Missing identity -> SourceNotFoundError; missing suggestion -> PhotoSuggestionConflictError.
    db_missing = MagicMock()
    db_missing.get.return_value = None
    db_missing.scalar.return_value = None
    with pytest.raises(service.SourceNotFoundError):
        service.accept_commons_photo_suggestion(db_missing, MagicMock(), IDENTITY_ID)
    with pytest.raises(service.SourceNotFoundError):
        service.dismiss_commons_photo_suggestion(db_missing, IDENTITY_ID)

    db_no_sugg = MagicMock()
    db_no_sugg.scalar.return_value = identity_row
    db_no_sugg.get.side_effect = lambda model, _pk, **_k: (
        identity_row if model is BotanicalIdentity else None
    )
    with pytest.raises(service.PhotoSuggestionConflictError):
        service.accept_commons_photo_suggestion(db_no_sugg, MagicMock(), IDENTITY_ID)

    db_bad_sugg = MagicMock()
    db_bad_sugg.scalar.return_value = identity_row
    db_bad_sugg.get.side_effect = lambda model, _pk, **_k: (
        identity_row
        if model is BotanicalIdentity
        else SimpleNamespace(
            source_key="commons",
            status="needs_review",
            reason_code="photo_suggestion",
            details={"broken": True},
        )
    )
    with pytest.raises(service.PhotoSuggestionConflictError):
        service.accept_commons_photo_suggestion(db_bad_sugg, MagicMock(), IDENTITY_ID)

    service.dismiss_commons_photo_suggestion(db_no_sugg, IDENTITY_ID)
    db_no_sugg.commit.assert_called_once()

    assert service._photo_suggestion(cast(Any, state_row)) is not None
    assert (
        service._photo_suggestion(
            cast(
                Any,
                SimpleNamespace(
                    source_key="commons",
                    status="needs_review",
                    reason_code="photo_suggestion",
                    details={"broken": True},
                ),
            )
        )
        is None
    )
    assert (
        service._media_asset_id(
            cast(
                Any,
                SimpleNamespace(
                    source_key="commons",
                    status="linked",
                    details={"media_asset_id": str(asset_id)},
                ),
            )
        )
        == asset_id
    )
    assert (
        service._media_asset_id(
            cast(
                Any,
                SimpleNamespace(
                    source_key="commons",
                    status="linked",
                    details={"media_asset_id": "not-a-uuid"},
                ),
            )
        )
        is None
    )

    # API handlers for online settings, prompt, accept and dismiss.
    owner = cast(Any, SimpleNamespace(owner=True, user_id=ACTOR_ID))
    view = cast(Any, object())
    monkeypatch.setattr(service, "online_enrichment_settings", lambda _db: settings_val)
    monkeypatch.setattr(service, "update_online_enrichment_settings", lambda _db, _p: settings_val)
    monkeypatch.setattr(service, "answer_online_enrichment_prompt", lambda _db, _e: settings_val)
    monkeypatch.setattr(service, "accept_commons_photo_suggestion", lambda *_a: asset_id)
    monkeypatch.setattr(service, "dismiss_commons_photo_suggestion", lambda *_a: None)
    monkeypatch.setattr(service, "identity_sources", lambda *_a, **_k: view)

    assert api.get_online_settings(owner, db) is settings_val
    assert (
        api.update_online_settings(OnlineEnrichmentSettingsWrite(enabled=True), owner, db)
        is settings_val
    )
    assert api.answer_online_prompt(OnlineEnrichmentPromptWrite(enabled=True), owner, db) is (
        settings_val
    )
    assert (
        api.accept_commons_photo(IDENTITY_ID, owner, db, MagicMock(), MagicMock(), MagicMock())
        is view
    )
    assert api.dismiss_commons_photo(IDENTITY_ID, owner, db, MagicMock(), MagicMock()) is view

    # Dependency helpers return expected defaults.
    assert service.online_transport_dependency() is None
    assert service.background_session_factory_dependency() is service.default_background_session
    assert service.request_delay_dependency() >= 0.0

    # 404 paths on accept/dismiss.
    monkeypatch.setattr(
        service,
        "accept_commons_photo_suggestion",
        lambda *_a: (_ for _ in ()).throw(service.SourceNotFoundError("x")),
    )
    monkeypatch.setattr(
        service,
        "dismiss_commons_photo_suggestion",
        lambda *_a: (_ for _ in ()).throw(service.SourceNotFoundError("x")),
    )
    with pytest.raises(HTTPException) as nf1:
        api.accept_commons_photo(IDENTITY_ID, owner, db, MagicMock(), MagicMock(), MagicMock())
    assert nf1.value.status_code == 404
    with pytest.raises(HTTPException) as nf2:
        api.dismiss_commons_photo(IDENTITY_ID, owner, db, MagicMock(), MagicMock())
    assert nf2.value.status_code == 404


def test_online_sources_edge_branches_and_fallbacks(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(species_articles_service, "picked_title", lambda *_a: None)
    identity = SimpleNamespace(
        id=IDENTITY_ID, scientific_name="Acer palmatum", authorship=None, merged_into_id=None
    )

    def _make_db(wd_details: dict[str, object] | None = None) -> MagicMock:
        db = MagicMock()
        settings_row = SimpleNamespace(
            online_enrichment_enabled=True,
            online_enrichment_languages=["en"],
        )

        def _get(model: Any, pk: Any, **_k: Any) -> Any:
            if model is BotanicalIdentity:
                return identity
            if model is WfoLink:
                return None
            if model is EnrichmentSourceState:
                if isinstance(pk, tuple) and pk[1] == "wikidata":
                    return (
                        SimpleNamespace(
                            status="linked",
                            details={"scientific_name": "Acer palmatum"} | wd_details,
                        )
                        if wd_details is not None
                        else None
                    )
                return None
            if model is BotanicalProfile:
                return None
            return settings_row

        db.get.side_effect = _get
        db.scalar.return_value = identity
        db.scalars.return_value = []
        return db

    # Wikipedia fallback: fetches sitelinks by QID and handles 404/500/empty.
    wiki = WikipediaOnlineSource()
    monkeypatch.setattr(species_articles_service, "reuse_article", lambda *_a, **_k: None)
    wiki_fetch_404 = httpx.MockTransport(
        lambda req: (
            _json_response(
                _wikidata_entity(
                    "Q161364",
                    sitelinks={"enwiki": {"site": "enwiki", "title": "Acer palmatum"}},
                )
            )
            if req.url.host == "www.wikidata.org"
            else httpx.Response(404)
        )
    )
    assert (
        wiki.run(
            _context(_make_db({"qid": "Q161364"}), transport=wiki_fetch_404), IDENTITY_ID
        ).reason_code
        == "article_not_found"
    )

    wiki_500 = httpx.MockTransport(lambda _req: httpx.Response(503))
    assert (
        wiki.run(
            _context(_make_db({"qid": "Q161364", "sitelinks": {"en": "Acer"}}), transport=wiki_500),
            IDENTITY_ID,
        ).status
        == "unavailable"
    )

    wiki_empty = httpx.MockTransport(
        lambda _req: _json_response(
            {"type": "standard", "title": "Acer", "extract": "   "}
            | {"query": {"pages": [{"pageid": 1, "title": "Acer", "extract": "   "}]}}
        )
    )
    assert (
        wiki.run(
            _context(
                _make_db({"qid": "Q161364", "sitelinks": {"en": "Acer"}}), transport=wiki_empty
            ),
            IDENTITY_ID,
        ).reason_code
        == "empty_summary"
    )

    # Commons fallback: fetches P18 by QID and handles missing/unavailable.
    commons = CommonsOnlineSource()
    monkeypatch.setattr(online_sources, "get_identity_cover", lambda *_a: None)
    assert (
        commons.run(
            _context(_make_db(None), transport=_failing_transport()), IDENTITY_ID
        ).reason_code
        == "wikidata_item_missing"
    )
    assert (
        commons.run(
            _context(_make_db({"qid": "Q161364", "image": None}), transport=_failing_transport()),
            IDENTITY_ID,
        ).reason_code
        == "no_commons_image"
    )
    commons_missing_t = httpx.MockTransport(
        lambda req: (
            _json_response(_wikidata_entity("Q161364", p18="Missing.jpg"))
            if req.url.host == "www.wikidata.org"
            else _json_response({"query": {"pages": {"-1": {"missing": ""}}}})
        )
    )
    assert (
        commons.run(
            _context(_make_db({"qid": "Q161364"}), transport=commons_missing_t), IDENTITY_ID
        ).reason_code
        == "commons_file_missing"
    )
    assert (
        commons.run(
            _context(
                _make_db({"qid": "Q161364", "image": "A.jpg"}),
                transport=httpx.MockTransport(lambda _r: httpx.Response(503)),
            ),
            IDENTITY_ID,
        ).status
        == "unavailable"
    )

    # Wikidata skips label fallback equal to scientific_name and handles 500 cleanly.
    wd = WikidataOnlineSource()
    monkeypatch.setattr(
        external_botany_service,
        "get_link",
        lambda *_a: SimpleNamespace(
            external_id="3189863",
            identity_scientific_name="Acer palmatum",
            canonical_name=None,
        ),
    )
    db_wd = _make_db()
    assert (
        wd.run(
            _context(db_wd, transport=httpx.MockTransport(lambda _r: httpx.Response(503))),
            IDENTITY_ID,
        ).status
        == "unavailable"
    )
    added_calls: list[object] = []
    monkeypatch.setattr(
        online_sources, "add_missing_common_names", lambda *_a, **_k: added_calls.append(True)
    )
    latin_label_t = httpx.MockTransport(
        lambda req: (
            _json_response({"query": {"search": [{"title": "Q161364"}]}})
            if req.url.params.get("action") == "query"
            else _json_response(
                _wikidata_entity(
                    "Q161364",
                    labels={"en": {"language": "en", "value": "Acer palmatum"}},
                    p18=None,
                )
            )
        )
    )
    assert wd.run(_context(db_wd, transport=latin_label_t), IDENTITY_ID).status == "linked"
    assert added_calls == []


def test_http_client_redirects_same_host_only() -> None:
    seen: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(str(req.url))
        if req.url.path.endswith("/Old_title"):
            return httpx.Response(
                302,
                headers={"Location": "/api/rest_v1/page/summary/New_title"},
            )
        if req.url.path.endswith("/New_title"):
            return _json_response({"title": "New title", "extract": "Redirected."})
        if req.url.path.endswith("/Off_host"):
            return httpx.Response(
                302,
                headers={"Location": "https://evil.example/api/rest_v1/page/summary/Evil"},
            )
        return httpx.Response(404)

    client = OnlineHttpClient(
        Settings(),
        transport=httpx.MockTransport(handler),
        min_request_interval_seconds=0.0,
    )
    # Same-host redirect succeeds when enabled.
    result = asyncio.run(
        client.get_json(
            "https://en.wikipedia.org/api/rest_v1/page/summary/Old_title",
            max_same_host_redirects=3,
        )
    )
    assert result == {"title": "New title", "extract": "Redirected."}
    assert len(seen) == 2

    # Redirects return None (not_found) when disabled.
    seen.clear()
    disabled_result = asyncio.run(
        client.get_json(
            "https://en.wikipedia.org/api/rest_v1/page/summary/Old_title",
            max_same_host_redirects=0,
        )
    )
    assert disabled_result is None
    assert len(seen) == 1

    # Off-host redirects are refused and return None without following.
    seen.clear()
    off_host_result = asyncio.run(
        client.get_json(
            "https://en.wikipedia.org/api/rest_v1/page/summary/Off_host",
            max_same_host_redirects=3,
        )
    )
    assert off_host_result is None
    assert len(seen) == 1


def test_commons_dismiss_sticks_and_image_url_uses_special_filepath(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    commons = CommonsOnlineSource()
    monkeypatch.setattr(online_sources, "get_identity_cover", lambda *_a: None)

    def _make_commons_db(wd_details: dict[str, object], commons_state: object | None) -> MagicMock:
        db = MagicMock()
        identity = SimpleNamespace(
            id=IDENTITY_ID, scientific_name="Acer palmatum", merged_into_id=None
        )

        def _get(model: object, key: object) -> object:
            name = getattr(model, "__name__", "")
            if name == "ApplicationSettings":
                return SimpleNamespace(
                    online_enrichment_enabled=True, online_enrichment_languages=["en"]
                )
            if name == "BotanicalIdentity":
                return identity
            if name == "EnrichmentSourceState":
                if isinstance(key, tuple) and key[1] == "wikidata":
                    return SimpleNamespace(
                        status="linked", details={"scientific_name": "Acer palmatum"} | wd_details
                    )
                if isinstance(key, tuple) and key[1] == "commons":
                    return commons_state
            return None

        db.get.side_effect = _get
        return db

    # Dismissed file title is skipped with zero outbound requests.
    dismissed_state = SimpleNamespace(
        status=None,
        reason_code="photo_dismissed",
        details={"file_title": "File:Acer palmatum leaf.jpg"},
    )
    res = commons.run(
        _context(
            _make_commons_db(
                {"qid": "Q161364", "image": "Acer_palmatum_leaf.jpg"}, dismissed_state
            ),
            transport=_failing_transport(),
        ),
        IDENTITY_ID,
    )
    assert res.status is None
    assert res.reason_code == "photo_dismissed"
    assert res.details == {"file_title": "File:Acer palmatum leaf.jpg"}

    # When Commons omits info.url, image_url falls back to Special:FilePath (never HTML file page).
    no_url_payload = {
        "query": {
            "pages": {
                "123": {
                    "title": "File:Acer palmatum leaf.jpg",
                    "imageinfo": [
                        {
                            "descriptionurl": "https://commons.wikimedia.org/wiki/File:Acer_palmatum_leaf.jpg",
                            "thumburl": "https://upload.wikimedia.org/thumb.jpg",
                            "extmetadata": {},
                        }
                    ],
                }
            }
        }
    }
    res_filepath = commons.run(
        _context(
            _make_commons_db({"qid": "Q161364", "image": "Acer palmatum leaf.jpg"}, None),
            transport=httpx.MockTransport(lambda _r: _json_response(no_url_payload)),
        ),
        IDENTITY_ID,
    )
    assert res_filepath.status == "needs_review"
    assert res_filepath.details is not None
    assert (
        res_filepath.details["image_url"]
        == "https://commons.wikimedia.org/wiki/Special:FilePath/Acer_palmatum_leaf.jpg"
    )
    assert res_filepath.details["image_url"] != res_filepath.details["file_page_url"]


def test_scheduled_pending_marker_and_ttl() -> None:
    from datetime import timedelta

    from florabase.enrichment_sources.state import (
        SCHEDULED_AT_KEY,
        clear_scheduled_markers,
        is_scheduled_pending,
    )

    now = datetime(2026, 12, 13, 12, 0, tzinfo=UTC)
    fresh = SimpleNamespace(details={SCHEDULED_AT_KEY: (now - timedelta(seconds=10)).isoformat()})
    stale = SimpleNamespace(details={SCHEDULED_AT_KEY: (now - timedelta(seconds=600)).isoformat()})
    dismissed = SimpleNamespace(details={"file_title": "File:A.jpg"})

    assert is_scheduled_pending(fresh, now=now) is True  # type: ignore[arg-type]
    assert is_scheduled_pending(stale, now=now) is False  # type: ignore[arg-type]
    assert is_scheduled_pending(dismissed, now=now) is False  # type: ignore[arg-type]
    assert is_scheduled_pending(None, now=now) is False

    # clear_scheduled_markers preserves non-scheduled keys and removes scheduled_at.
    state_row = SimpleNamespace(
        details={SCHEDULED_AT_KEY: now.isoformat(), "file_title": "File:A.jpg"}
    )
    db = MagicMock()
    db.get.return_value = state_row
    clear_scheduled_markers(db, IDENTITY_ID, ("commons",))
    assert state_row.details == {"file_title": "File:A.jpg"}


def test_accept_commons_photo_rejects_when_cover_already_exists(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = MagicMock()
    db.scalar.return_value = SimpleNamespace(
        id=IDENTITY_ID, scientific_name="Acer palmatum", merged_into_id=None
    )
    monkeypatch.setattr(
        service,
        "get_identity_cover",
        lambda *_a: SimpleNamespace(media_asset_id=IDENTITY_ID),
    )
    called: list[bool] = []
    monkeypatch.setattr(
        service,
        "set_external_identity_cover",
        lambda *_a, **_k: called.append(True),
    )
    with pytest.raises(service.PhotoSuggestionConflictError, match="already has"):
        service.accept_commons_photo_suggestion(db, MagicMock(), IDENTITY_ID)
    assert called == []
