"""Unit tests for taxon pages, articles, orphan retention, API errors and round (TAXONOMY-007)."""

from __future__ import annotations

from concurrent.futures import Future
from contextlib import nullcontext
from datetime import UTC, datetime, timedelta
from typing import Any, cast
from unittest.mock import MagicMock
from uuid import uuid7

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
)
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.core.config import Settings, get_settings
from florabase.db.session import get_database_session
from florabase.enrichment_sources import article_round, online_client, service
from florabase.enrichment_sources.article_round import (
    IDLE_SECONDS,
    PAUSE_SECONDS,
    ArticleRound,
    DueTaxon,
)
from florabase.enrichment_sources.online_client import (
    OnlineHttpClient,
    OnlineRateLimitedError,
    OnlineSourceUnavailableError,
)
from florabase.main import app
from florabase.species_articles import lineage, taxa
from florabase.species_articles.fetch import ArticleNotUsableError, FetchedArticle
from florabase.species_articles.model import SpeciesArticle, TaxonArticle, TaxonSummary
from florabase.species_articles.parser import ArticleSection
from florabase.species_articles.taxa import (
    ORPHAN_RETENTION,
    TaxonArticleError,
    TaxonFetchOutcome,
    TaxonNotFoundError,
    _unique_languages,
    _wikipedia_status,
    fetch_taxon_articles,
    get_taxon_detail,
    prune_unused_taxon_articles,
    put_taxon_article,
    record_taxon_rate_limit,
    taxon_rate_limited_recently,
)
from florabase.taxonomy import api as taxonomy_api
from florabase.taxonomy.service import OwnerTaxaHierarchy
from florabase.taxonomy.source import (
    SourcePreparingError,
    SourceUnavailableError,
    WfoMetadata,
    WfoTaxon,
)

ORDER_ID = "wfo-9000000511"
FAMILY_ID = "wfo-7000000561"
SIBLING_FAMILY_ID = "wfo-7000000157"
GENUS_ID = "wfo-4000035743"


def _round(database: Any = None, wfo: Any = None) -> ArticleRound:
    return ArticleRound(
        lambda: nullcontext(database or MagicMock()),
        lambda: (wfo or MagicMock(), MagicMock()),
    )


def _sample_hierarchy() -> OwnerTaxaHierarchy:
    meta = WfoMetadata(retrieved_at="2026-10-09T14:48:29Z")
    order = WfoTaxon(
        source_taxon_id=ORDER_ID,
        parent_source_taxon_id="wfo-4100001250",
        scientific_name="Solanales",
        authorship="",
        rank="order",
        taxonomic_status="accepted",
        accepted_source_taxon_id=None,
    )
    family = WfoTaxon(
        source_taxon_id=FAMILY_ID,
        parent_source_taxon_id=ORDER_ID,
        scientific_name="Solanaceae",
        authorship="Juss.",
        rank="family",
        taxonomic_status="accepted",
        accepted_source_taxon_id=None,
    )
    sibling = WfoTaxon(
        source_taxon_id=SIBLING_FAMILY_ID,
        parent_source_taxon_id=ORDER_ID,
        scientific_name="Convolvulaceae",
        authorship="Juss.",
        rank="family",
        taxonomic_status="accepted",
        accepted_source_taxon_id=None,
    )
    genus = WfoTaxon(
        source_taxon_id=GENUS_ID,
        parent_source_taxon_id=FAMILY_ID,
        scientific_name="Solanum",
        authorship="L.",
        rank="genus",
        taxonomic_status="accepted",
        accepted_source_taxon_id=None,
    )
    tomato = BotanicalIdentity(
        id=uuid7(),
        scientific_name="Solanum lycopersicum",
        cultivar_name="San Marzano",
        common_name="Tomato",
    )
    wild = BotanicalIdentity(
        id=uuid7(),
        scientific_name="Solanum nigrum",
        cultivar_name=None,
        common_name=None,
    )
    sweet_potato = BotanicalIdentity(
        id=uuid7(),
        scientific_name="Ipomoea batatas",
        cultivar_name=None,
        common_name="Sweet potato",
    )
    return OwnerTaxaHierarchy(
        metadata=meta,
        taxa={
            ORDER_ID: order,
            FAMILY_ID: family,
            SIBLING_FAMILY_ID: sibling,
            GENUS_ID: genus,
        },
        paths={
            ORDER_ID: [order],
            FAMILY_ID: [order, family],
            SIBLING_FAMILY_ID: [order, sibling],
            GENUS_ID: [order, family, genus],
        },
        children={
            ORDER_ID: [SIBLING_FAMILY_ID, FAMILY_ID],
            FAMILY_ID: [GENUS_ID],
        },
        parent={FAMILY_ID: ORDER_ID, SIBLING_FAMILY_ID: ORDER_ID, GENUS_ID: FAMILY_ID},
        identities_by_taxon={
            ORDER_ID: [sweet_potato, tomato, wild],
            FAMILY_ID: [wild, tomato],
            SIBLING_FAMILY_ID: [sweet_potato],
            GENUS_ID: [wild, tomato],
        },
        direct_identities_by_taxon={GENUS_ID: [wild, tomato]},
        represented_taxa=frozenset({ORDER_ID, FAMILY_ID, GENUS_ID}),
        all_linked_taxa=frozenset({ORDER_ID, FAMILY_ID, SIBLING_FAMILY_ID, GENUS_ID}),
    )


def _sample_article(language: str = "en", title: str = "Solanaceae") -> SpeciesArticle:
    now = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)
    return SpeciesArticle(
        id=uuid7(),
        language=language,
        page_id=27491,
        title=title,
        revision_id=500,
        revision_at=now,
        retrieved_at=now,
        source_url=f"https://{language}.wikipedia.org/wiki/{title}",
        licence_label="CC BY-SA 4.0",
        licence_url="https://creativecommons.org/licenses/by-sa/4.0/",
        lead="Solanaceae is a family.",
        sections=[{"heading": "Uses", "level": 2, "text": "Food crops."}],
    )


def _sample_fetched(language: str = "en", title: str = "Solanaceae") -> FetchedArticle:
    now = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)
    return FetchedArticle(
        language=language,
        page_id=27491,
        title=title,
        revision_id=500,
        revision_at=now,
        source_url=f"https://{language}.wikipedia.org/wiki/{title}",
        lead="Solanaceae is a family.",
        sections=[ArticleSection("Uses", 2, "Food crops.")],
    )


def test_get_taxon_detail_rejects_malformed_and_missing_wfo_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    source = MagicMock()
    with pytest.raises(TaxonNotFoundError):
        get_taxon_detail(MagicMock(), source, "not-a-wfo-id")
    source.metadata.assert_not_called()

    monkeypatch.setattr(taxa, "owner_taxa_hierarchy", lambda _db, _src: _sample_hierarchy())
    with pytest.raises(TaxonNotFoundError):
        get_taxon_detail(MagicMock(), source, "wfo-9999999999")


def test_get_taxon_detail_assembles_hierarchy_articles_and_summaries(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    hierarchy = _sample_hierarchy()
    en_article = _sample_article("en", "Solanaceae")
    it_article = _sample_article("it", "Solanaceae")
    now = datetime(2026, 12, 20, 10, 0, tzinfo=UTC)
    en_link = TaxonArticle(
        wfo_id=FAMILY_ID,
        language="en",
        article_id=en_article.id,
        scientific_name="Solanaceae",
        retrieved_at=now,
        checked_at=now,
    )
    it_link = TaxonArticle(
        wfo_id=FAMILY_ID,
        language="it",
        article_id=it_article.id,
        scientific_name="Solanaceae",
        retrieved_at=now,
        checked_at=now,
    )
    summary = TaxonSummary(
        wfo_id=FAMILY_ID,
        language="en",
        scientific_name="Solanaceae",
        title="Solanaceae",
        text="Nightshade family.",
        revision_id=10,
        source_url="https://en.wikipedia.org/wiki/Solanaceae",
        retrieved_at=now,
    )

    database = MagicMock()
    database.execute.return_value.all.return_value = [(it_link, it_article), (en_link, en_article)]
    database.scalars.return_value = [summary]

    monkeypatch.setattr(taxa, "owner_taxa_hierarchy", lambda _db, _src: hierarchy)
    monkeypatch.setattr(taxa, "online_enrichment_languages", lambda _db: ["en", "it", "en"])
    monkeypatch.setattr(taxa, "online_enrichment_enabled", lambda _db: True)
    monkeypatch.setattr(taxa, "disabled_keys", lambda _db: set())

    result = get_taxon_detail(database, MagicMock(), FAMILY_ID)
    assert result.wfo_id == FAMILY_ID
    assert result.in_collection_tree is True
    assert [p.wfo_id for p in result.path] == [ORDER_ID, FAMILY_ID]
    assert [c.wfo_id for c in result.children] == [GENUS_ID]
    # Common-name identity is prioritized in child preview.
    assert result.children[0].identities[0].common_name == "Tomato"
    assert [s.wfo_id for s in result.siblings] == [SIBLING_FAMILY_ID]
    assert result.article is not None
    assert result.article.language == "en"
    assert [a.language for a in result.other_articles] == ["it"]
    assert result.asked_languages == ["en", "it"]
    assert result.summaries[0].text == "Nightshade family."
    assert result.wikipedia_status == "ready"
    assert _unique_languages(["en", "it", "en"]) == ["en", "it"]


def test_wikipedia_status_variants(monkeypatch: pytest.MonkeyPatch) -> None:
    db = MagicMock()
    monkeypatch.setattr(taxa, "online_enrichment_enabled", lambda _db: False)
    monkeypatch.setattr(taxa, "disabled_keys", lambda _db: set())
    assert _wikipedia_status(db) == "online_disabled"

    monkeypatch.setattr(taxa, "online_enrichment_enabled", lambda _db: True)
    monkeypatch.setattr(taxa, "disabled_keys", lambda _db: {"wikipedia"})
    assert _wikipedia_status(db) == "source_disabled"

    monkeypatch.setattr(taxa, "disabled_keys", lambda _db: set())
    assert _wikipedia_status(db) == "ready"


def test_fetch_taxon_articles_branches(monkeypatch: pytest.MonkeyPatch) -> None:
    db = MagicMock()
    client = cast(OnlineHttpClient, MagicMock())

    # Empty languages or bad wfo_id short-circuit cleanly.
    assert fetch_taxon_articles(
        db, client, "bad", "X", ["en"], host_interval_seconds=0.0, max_age=None
    ).answered
    assert fetch_taxon_articles(
        db, client, FAMILY_ID, "X", [], host_interval_seconds=0.0, max_age=None
    ).answered

    # Fresh existing row skips fetch when max_age is set.
    now = datetime.now(UTC)
    db.scalars.return_value = [
        TaxonArticle(
            wfo_id=FAMILY_ID,
            language="en",
            article_id=uuid7(),
            scientific_name="Solanaceae",
            retrieved_at=now,
            checked_at=now,
        )
    ]
    out = fetch_taxon_articles(
        db,
        client,
        FAMILY_ID,
        "Solanaceae",
        ["en"],
        host_interval_seconds=0.0,
        max_age=timedelta(days=90),
    )
    assert out.answered is True

    # Wikidata rate limit / unavailable errors.
    db.scalars.return_value = []
    monkeypatch.setattr(
        lineage,
        "titles_by_taxon",
        lambda *_a, **_k: (_ for _ in ()).throw(OnlineRateLimitedError("60")),
    )
    rl = fetch_taxon_articles(
        db, client, FAMILY_ID, "Solanaceae", ["en"], host_interval_seconds=0.0, max_age=None
    )
    assert rl.rate_limited is True
    assert rl.answered is False

    failed_records: list[str] = []
    monkeypatch.setattr(
        taxa,
        "_record_taxon_failure",
        lambda *_a, **_k: failed_records.append(str(_a[4])),
    )
    monkeypatch.setattr(
        lineage,
        "titles_by_taxon",
        lambda *_a, **_k: (_ for _ in ()).throw(
            OnlineSourceUnavailableError("connection_error", "offline")
        ),
    )
    unavail = fetch_taxon_articles(
        db, client, FAMILY_ID, "Solanaceae", ["en"], host_interval_seconds=0.0, max_age=None
    )
    assert unavail.answered is False
    assert unavail.unavailable_error is not None
    assert failed_records == ["connection_error"]

    # No title when an article was already saved: records failure without removing article.
    saved_row = TaxonArticle(
        wfo_id=FAMILY_ID,
        language="en",
        article_id=uuid7(),
        scientific_name="Solanaceae",
        retrieved_at=now - timedelta(days=100),
        checked_at=now - timedelta(days=100),
    )
    db.scalars.return_value = [saved_row]
    monkeypatch.setattr(lineage, "titles_by_taxon", lambda *_a, **_k: {})
    failed_records.clear()
    auto_no_title = fetch_taxon_articles(
        db,
        client,
        FAMILY_ID,
        "Solanaceae",
        ["en"],
        host_interval_seconds=0.0,
        max_age=timedelta(days=90),
        manual=False,
    )
    assert auto_no_title.answered is False
    assert failed_records == ["article_not_found"]

    manual_no_title = fetch_taxon_articles(
        db,
        client,
        FAMILY_ID,
        "Solanaceae",
        ["en"],
        host_interval_seconds=0.0,
        max_age=None,
        manual=True,
    )
    assert manual_no_title.unusable_error is not None

    # Reuse existing fresh article when max_age is set.
    db.scalars.return_value = []
    monkeypatch.setattr(
        lineage, "titles_by_taxon", lambda *_a, **_k: {FAMILY_ID: {"en": "Solanaceae"}}
    )
    monkeypatch.setattr(taxa, "_reuse_taxon_article", lambda *_a, **_k: True)
    reused = fetch_taxon_articles(
        db,
        client,
        FAMILY_ID,
        "Solanaceae",
        ["en"],
        host_interval_seconds=0.0,
        max_age=timedelta(days=90),
    )
    assert reused.saved_any is True
    assert reused.answered is True

    # Wikipedia fetch: rate_limited, unavailable, unusable (new vs saved), and success.
    monkeypatch.setattr(taxa, "_reuse_taxon_article", lambda *_a, **_k: False)
    monkeypatch.setattr(
        taxa,
        "fetch_article",
        lambda *_a, **_k: (_ for _ in ()).throw(OnlineRateLimitedError("30")),
    )
    assert (
        fetch_taxon_articles(
            db, client, FAMILY_ID, "Solanaceae", ["en"], host_interval_seconds=0.0, max_age=None
        ).rate_limited
        is True
    )

    monkeypatch.setattr(
        taxa,
        "fetch_article",
        lambda *_a, **_k: (_ for _ in ()).throw(
            OnlineSourceUnavailableError("upstream_unavailable", "503")
        ),
    )
    assert (
        fetch_taxon_articles(
            db, client, FAMILY_ID, "Solanaceae", ["en"], host_interval_seconds=0.0, max_age=None
        ).unavailable_error
        is not None
    )

    recorded_null: list[str] = []
    monkeypatch.setattr(taxa, "lock_articles", lambda _db: None)
    monkeypatch.setattr(
        taxa, "_save_taxon_link", lambda *_a, **_k: recorded_null.append("saved_null")
    )
    monkeypatch.setattr(
        taxa,
        "fetch_article",
        lambda *_a, **_k: (_ for _ in ()).throw(
            ArticleNotUsableError("disambiguation_page", "ambig")
        ),
    )
    disambig_new = fetch_taxon_articles(
        db, client, FAMILY_ID, "Solanaceae", ["en"], host_interval_seconds=0.0, max_age=None
    )
    assert disambig_new.recorded_any is True
    assert recorded_null == ["saved_null"]

    monkeypatch.setattr(
        taxa,
        "fetch_article",
        lambda *_a, **_k: (_ for _ in ()).throw(ArticleNotUsableError("invalid_response", "bad")),
    )
    invalid = fetch_taxon_articles(
        db, client, FAMILY_ID, "Solanaceae", ["en"], host_interval_seconds=0.0, max_age=None
    )
    assert invalid.unusable_error is not None
    assert invalid.recorded_any is False

    saved_calls: list[str] = []
    monkeypatch.setattr(taxa, "fetch_article", lambda *_a, **_k: _sample_fetched())
    monkeypatch.setattr(taxa, "save_taxon_article", lambda *_a, **_k: saved_calls.append("saved"))
    ok = fetch_taxon_articles(
        db, client, FAMILY_ID, "Solanaceae", ["en"], host_interval_seconds=0.0, max_age=None
    )
    assert ok.saved_any is True
    assert ok.answered is True
    assert saved_calls == ["saved"]


def test_put_taxon_article_errors_and_success(monkeypatch: pytest.MonkeyPatch) -> None:
    db = MagicMock()
    source = MagicMock()
    client = cast(OnlineHttpClient, MagicMock())
    monkeypatch.setattr(taxa, "owner_taxa_hierarchy", lambda _db, _src: _sample_hierarchy())

    with pytest.raises(TaxonNotFoundError):
        put_taxon_article(db, source, client, "bad", None, host_interval_seconds=0.0)
    with pytest.raises(TaxonNotFoundError):
        put_taxon_article(db, source, client, "wfo-9999999999", None, host_interval_seconds=0.0)

    monkeypatch.setattr(taxa, "online_enrichment_enabled", lambda _db: False)
    monkeypatch.setattr(taxa, "disabled_keys", lambda _db: set())
    with pytest.raises(TaxonArticleError) as exc1:
        put_taxon_article(db, source, client, FAMILY_ID, None, host_interval_seconds=0.0)
    assert exc1.value.code == "online_disabled"
    assert "Online enrichment" in exc1.value.message

    monkeypatch.setattr(taxa, "online_enrichment_enabled", lambda _db: True)
    monkeypatch.setattr(taxa, "disabled_keys", lambda _db: {"wikipedia"})
    with pytest.raises(TaxonArticleError) as exc2:
        put_taxon_article(db, source, client, FAMILY_ID, None, host_interval_seconds=0.0)
    assert exc2.value.code == "online_disabled"
    assert "Wikipedia is turned off" in exc2.value.message

    monkeypatch.setattr(taxa, "disabled_keys", lambda _db: {"wikidata"})
    with pytest.raises(TaxonArticleError) as exc2b:
        put_taxon_article(db, source, client, FAMILY_ID, None, host_interval_seconds=0.0)
    assert exc2b.value.code == "online_disabled"
    assert "Wikidata is turned off" in exc2b.value.message

    monkeypatch.setattr(taxa, "disabled_keys", lambda _db: {"wikipedia", "wikidata"})
    with pytest.raises(TaxonArticleError) as exc2c:
        put_taxon_article(db, source, client, FAMILY_ID, None, host_interval_seconds=0.0)
    assert exc2c.value.code == "online_disabled"
    assert "Wikipedia and Wikidata are turned off" in exc2c.value.message

    monkeypatch.setattr(taxa, "disabled_keys", lambda _db: set())
    monkeypatch.setattr(taxa, "online_enrichment_languages", lambda _db: ["en"])
    with pytest.raises(TaxonArticleError) as exc3:
        put_taxon_article(db, source, client, FAMILY_ID, "de", host_interval_seconds=0.0)
    assert exc3.value.code == "article_language_not_configured"

    monkeypatch.setattr(
        taxa,
        "fetch_taxon_articles",
        lambda *_a, **_k: TaxonFetchOutcome(
            answered=False,
            rate_limited=True,
            unavailable_error=OnlineRateLimitedError("60"),
        ),
    )
    with pytest.raises(OnlineRateLimitedError):
        put_taxon_article(db, source, client, FAMILY_ID, "en", host_interval_seconds=0.0)

    monkeypatch.setattr(
        taxa,
        "fetch_taxon_articles",
        lambda *_a, **_k: TaxonFetchOutcome(
            answered=False,
            unavailable_error=OnlineSourceUnavailableError("upstream_unavailable", "down"),
        ),
    )
    with pytest.raises(OnlineSourceUnavailableError):
        put_taxon_article(db, source, client, FAMILY_ID, None, host_interval_seconds=0.0)

    monkeypatch.setattr(
        taxa,
        "fetch_taxon_articles",
        lambda *_a, **_k: TaxonFetchOutcome(
            answered=False,
            unusable_error=ArticleNotUsableError("disambiguation_page", "ambig"),
        ),
    )
    with pytest.raises(ArticleNotUsableError):
        put_taxon_article(db, source, client, FAMILY_ID, None, host_interval_seconds=0.0)

    sentinel = MagicMock()
    monkeypatch.setattr(
        taxa,
        "fetch_taxon_articles",
        lambda *_a, **_k: TaxonFetchOutcome(answered=True, saved_any=True, recorded_any=True),
    )
    monkeypatch.setattr(taxa, "get_taxon_detail", lambda _db, _src, _id: sentinel)
    assert (
        put_taxon_article(db, source, client, FAMILY_ID, "en", host_interval_seconds=0.0)
        is sentinel
    )


def test_prune_and_rate_limit_metadata_helpers(monkeypatch: pytest.MonkeyPatch) -> None:
    now = datetime.now(UTC)
    db = MagicMock()
    db.scalar.return_value = None
    assert prune_unused_taxon_articles(db, MagicMock(), now=now) == 0

    db.scalar.return_value = FAMILY_ID
    db.scalars.return_value.all.return_value = [FAMILY_ID]
    monkeypatch.setattr(taxa, "owner_taxa_hierarchy", lambda _db, _src: _sample_hierarchy())
    deleted_unread: list[str] = []
    monkeypatch.setattr(taxa, "lock_articles", lambda _db: None)
    monkeypatch.setattr(taxa, "_delete_unread", lambda _db: deleted_unread.append("yes"))
    assert prune_unused_taxon_articles(db, MagicMock(), now=now) == 1
    assert deleted_unread == ["yes"]

    # Empty active set branch.
    empty_h = OwnerTaxaHierarchy(
        metadata=WfoMetadata(retrieved_at="2026-10-09T14:48:29Z"),
        taxa={},
        paths={},
        children={},
        parent={},
        identities_by_taxon={},
        direct_identities_by_taxon={},
        represented_taxa=frozenset(),
        all_linked_taxa=frozenset(),
    )
    db.scalars.return_value.all.return_value = []
    monkeypatch.setattr(taxa, "owner_taxa_hierarchy", lambda _db, _src: empty_h)
    assert prune_unused_taxon_articles(db, MagicMock(), now=now) == 0

    # Rate limit metadata helpers.
    record_taxon_rate_limit(db, now=now)
    db.scalar.return_value = None
    assert taxon_rate_limited_recently(db, now=now, pause=timedelta(days=1)) is False
    db.scalar.return_value = "not-a-timestamp"
    assert taxon_rate_limited_recently(db, now=now, pause=timedelta(days=1)) is False
    db.scalar.return_value = (now - timedelta(hours=2)).replace(tzinfo=None).isoformat()
    assert taxon_rate_limited_recently(db, now=now, pause=timedelta(days=1)) is True
    db.scalar.return_value = (now - timedelta(hours=30)).isoformat()
    assert taxon_rate_limited_recently(db, now=now, pause=timedelta(days=1)) is False
    assert timedelta(days=7) == ORPHAN_RETENTION


def test_taxa_api_routes_error_mappings(monkeypatch: pytest.MonkeyPatch) -> None:
    actor = AuthenticatedActor(
        user_id=uuid7(),
        login_name="owner",
        display_name="Owner",
        owner=True,
        session=MagicMock(),
        transport="cookie",
    )
    previous = dict(app.dependency_overrides)
    app.dependency_overrides[require_authenticated_actor] = lambda: actor
    app.dependency_overrides[require_csrf] = lambda: actor
    app.dependency_overrides[get_database_session] = lambda: MagicMock()
    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: MagicMock()
    app.dependency_overrides[service.online_transport_dependency] = lambda: None
    app.dependency_overrides[service.request_delay_dependency] = lambda: 0.0
    try:
        client = TestClient(app)

        monkeypatch.setattr(
            "florabase.species_articles.api.get_taxon_detail",
            lambda *_a: (_ for _ in ()).throw(TaxonNotFoundError("not here")),
        )
        r404 = client.get(f"/api/v1/taxa/{FAMILY_ID}")
        assert r404.status_code == 404
        assert r404.json()["detail"]["code"] == "taxon_not_found"

        monkeypatch.setattr(
            "florabase.species_articles.api.get_taxon_detail",
            lambda *_a: (_ for _ in ()).throw(SourcePreparingError("preparing")),
        )
        r503p = client.get(f"/api/v1/taxa/{FAMILY_ID}")
        assert r503p.status_code == 503
        assert r503p.json()["detail"]["code"] == "taxonomy_preparing"

        monkeypatch.setattr(
            "florabase.species_articles.api.get_taxon_detail",
            lambda *_a: (_ for _ in ()).throw(SourceUnavailableError("missing")),
        )
        r503u = client.get(f"/api/v1/taxa/{FAMILY_ID}")
        assert r503u.status_code == 503
        assert r503u.json()["detail"]["code"] == "taxonomy_unavailable"

        for error, expected_status, expected_code in (
            (TaxonNotFoundError("gone"), 404, "taxon_not_found"),
            (SourcePreparingError("prep"), 503, "taxonomy_preparing"),
            (TaxonArticleError("online_disabled", "off"), 409, "online_disabled"),
            (ArticleNotUsableError("disambiguation_page", "ambig"), 409, "disambiguation_page"),
            (
                OnlineSourceUnavailableError("upstream_unavailable", "503"),
                503,
                "upstream_unavailable",
            ),
        ):
            monkeypatch.setattr(
                "florabase.species_articles.api.put_taxon_article",
                lambda *_a, _err=error, **_k: (_ for _ in ()).throw(_err),
            )
            resp = client.put(f"/api/v1/taxa/{FAMILY_ID}/article", json={})
            assert resp.status_code == expected_status
            assert resp.json()["detail"]["code"] == expected_code
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)


def test_round_fetches_due_taxon_only_after_species_are_done(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    done: Future[bool] = Future()
    done.set_result(True)
    due_taxon = DueTaxon(FAMILY_ID, "Solanaceae")
    pruned: list[str] = []

    def fake_prune(*_args: Any, **_kwargs: Any) -> int:
        pruned.append("ran")
        return 0

    monkeypatch.setattr(article_round, "cooldown_seconds", lambda: 0.0)
    monkeypatch.setattr(article_round, "next_due", lambda *_, **__: None)
    monkeypatch.setattr(article_round, "prune_unused_taxon_articles", fake_prune)
    monkeypatch.setattr(article_round, "next_due_taxon", lambda *_, **__: due_taxon)
    submit = MagicMock(return_value=done)
    monkeypatch.setattr(service, "submit_taxon_article_background", submit)

    assert _round().step() == PAUSE_SECONDS
    assert pruned == ["ran"]
    assert submit.call_args.args == (FAMILY_ID, "Solanaceae")


def test_round_returns_idle_when_taxon_lookup_fails_or_none_due(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    failed: Future[bool] = Future()
    failed.set_result(False)
    due_taxon = DueTaxon(FAMILY_ID, "Solanaceae")

    monkeypatch.setattr(article_round, "cooldown_seconds", lambda: 0.0)
    monkeypatch.setattr(article_round, "next_due", lambda *_, **__: None)
    monkeypatch.setattr(
        article_round,
        "prune_unused_taxon_articles",
        lambda *_, **__: (_ for _ in ()).throw(SourceUnavailableError("missing")),
    )
    monkeypatch.setattr(article_round, "next_due_taxon", lambda *_, **__: due_taxon)
    monkeypatch.setattr(service, "submit_taxon_article_background", MagicMock(return_value=failed))

    assert _round().step() == IDLE_SECONDS

    monkeypatch.setattr(article_round, "next_due_taxon", lambda *_, **__: None)
    assert _round().step() == IDLE_SECONDS


def test_run_serialized_taxon_job_and_deduplication(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    service.shutdown_online_worker()
    assert service.submit_taxon_article_background(FAMILY_ID, "Solanaceae") is None
    service.allow_automatic_lookups()

    # Disabled wikipedia returns False cleanly.
    db = MagicMock()
    monkeypatch.setattr(service, "online_enrichment_enabled", lambda _db: False)
    job_off = service.submit_taxon_article_background(
        FAMILY_ID,
        "Solanaceae",
        session_factory=lambda: nullcontext(db),
        settings=get_settings(),
        request_delay_seconds=0.0,
    )
    assert job_off is not None
    assert job_off.result(5) is False

    # Rate-limited past MAX_RATE_LIMIT_WAIT_SECONDS records taxon rate limit.
    recorded: list[str] = []
    monkeypatch.setattr(service, "online_enrichment_enabled", lambda _db: True)
    monkeypatch.setattr(service, "disabled_keys", lambda _db: set())
    monkeypatch.setattr(service, "online_enrichment_languages", lambda _db: ["en"])
    monkeypatch.setattr(
        service,
        "fetch_taxon_articles",
        lambda *_a, **_k: TaxonFetchOutcome(answered=False, rate_limited=True),
    )
    monkeypatch.setattr(service, "cooldown_seconds", lambda: 1200.0)
    monkeypatch.setattr(
        service, "record_taxon_rate_limit", lambda *_a, **_k: recorded.append("recorded")
    )
    job_rl = service.submit_taxon_article_background(
        FAMILY_ID,
        "Solanaceae",
        session_factory=lambda: nullcontext(db),
        settings=get_settings(),
        request_delay_seconds=0.0,
    )
    assert job_rl is not None
    assert job_rl.result(5) is False
    assert recorded == ["recorded"]

    # Normal success.
    monkeypatch.setattr(
        service,
        "fetch_taxon_articles",
        lambda *_a, **_k: TaxonFetchOutcome(answered=True, saved_any=True),
    )
    job_ok = service.submit_taxon_article_background(
        FAMILY_ID,
        "Solanaceae",
        session_factory=lambda: nullcontext(db),
        settings=get_settings(),
        request_delay_seconds=0.0,
    )
    assert job_ok is not None
    assert job_ok.result(5) is True


def test_next_due_taxon_ordering_and_unavailable_wfo(monkeypatch: pytest.MonkeyPatch) -> None:
    now = datetime.now(UTC)
    db = cast(Session, MagicMock())
    monkeypatch.setattr(article_round, "online_enrichment_enabled", lambda _db: True)
    monkeypatch.setattr(article_round, "disabled_keys", lambda _db: set())
    monkeypatch.setattr(article_round, "_daily_budget_used", lambda _db, *, now: 0)
    monkeypatch.setattr(article_round, "_rate_limited_recently", lambda _db, *, now: False)
    monkeypatch.setattr(
        article_round,
        "owner_taxa_hierarchy",
        lambda _db, _src: (_ for _ in ()).throw(SourceUnavailableError("missing")),
    )
    assert article_round.next_due_taxon(db, MagicMock(), now=now) is None

    # Returns missing taxon before stale taxon, and skips fresh taxa.
    monkeypatch.setattr(
        article_round, "owner_taxa_hierarchy", lambda _db, _src: _sample_hierarchy()
    )
    monkeypatch.setattr(article_round, "online_enrichment_languages", lambda _db: ["en"])
    cast(MagicMock, db).execute.return_value = [
        (ORDER_ID, "en", now - timedelta(days=10), now - timedelta(days=10), None),
        (FAMILY_ID, "en", now - timedelta(days=100), now - timedelta(days=100), None),
        (SIBLING_FAMILY_ID, "en", now - timedelta(days=5), now - timedelta(days=5), None),
    ]
    due = article_round.next_due_taxon(db, MagicMock(), now=now)
    assert due == DueTaxon(GENUS_ID, "Solanum")

    cast(MagicMock, db).execute.return_value = [
        (ORDER_ID, "en", now - timedelta(days=10), now - timedelta(days=10), None),
        (FAMILY_ID, "en", now - timedelta(days=100), now - timedelta(days=100), None),
        (SIBLING_FAMILY_ID, "en", now - timedelta(days=5), now - timedelta(days=5), None),
        (GENUS_ID, "en", now - timedelta(days=5), now - timedelta(days=5), None),
    ]
    assert article_round.next_due_taxon(db, MagicMock(), now=now) == DueTaxon(
        FAMILY_ID, "Solanaceae"
    )
    online_client.reset_host_limits()
    assert isinstance(get_settings(), Settings)
    assert httpx.Response(200).status_code == 200
