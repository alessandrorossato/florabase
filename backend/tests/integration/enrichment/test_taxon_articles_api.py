"""Order, family and genus reading pages and articles against PostgreSQL (TAXONOMY-007)."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock
from uuid import uuid7

import httpx
import pytest
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from sqlalchemy import Connection, Engine, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from florabase.db.base import Base
from florabase.enrichment_sources import online_client
from florabase.species_articles.model import IdentityArticle, SpeciesArticle, TaxonArticle
from florabase.species_articles.service import delete_unread_articles
from florabase.species_articles.taxa import ORPHAN_RETENTION, prune_unused_taxon_articles
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource

from .. import test_online_enrichment_sources as online
from ..test_supplier_api import ORIGIN
from ..test_supplier_api import authenticated_browser as authenticated_browser
from .test_species_articles_api import _Browser

pytestmark = pytest.mark.integration

request = online.request

# Synthetic WFO hierarchy covering order, family, subfamily, tribe, genus, species, and
# a family without an order (Sapindaceae -> Acer -> Acer palmatum).
ORDER_SOLANALES = "wfo-9000000511"
FAMILY_SOLANACEAE = "wfo-7000000561"
FAMILY_CONVOLVULACEAE = "wfo-7000000157"
SUBFAMILY_SOLANOIDEAE = "wfo-8000000101"
TRIBE_SOLANEAE = "wfo-8000000102"
GENUS_SOLANUM = "wfo-4000035743"
GENUS_CAPSICUM = "wfo-4000006608"
GENUS_IPOMOEA = "wfo-4000019306"
SP_LYCOPERSICUM = "wfo-0001031214"
SP_MELONGENA = "wfo-0001029354"
SP_ANNUUM = "wfo-0001025610"
SP_BATATAS = "wfo-0001297009"
FAMILY_SAPINDACEAE = online.FAMILY
GENUS_ACER = online.GENUS
SP_PALMATUM = online.SP_PALMATUM


def _build_rich_wfo(tmp_path: Path) -> WfoSource:
    taxa = [
        (ROOT, "Plantae", "", "kingdom", CODE),
        (ORDER_SOLANALES, "Solanales", "Juss. ex Bercht. & J.Presl", "order", ROOT),
        (FAMILY_SOLANACEAE, "Solanaceae", "Juss.", "family", ORDER_SOLANALES),
        (FAMILY_CONVOLVULACEAE, "Convolvulaceae", "Juss.", "family", ORDER_SOLANALES),
        (SUBFAMILY_SOLANOIDEAE, "Solanoideae", "Burnett", "subfamily", FAMILY_SOLANACEAE),
        (TRIBE_SOLANEAE, "Solaneae", "Dumort.", "tribe", SUBFAMILY_SOLANOIDEAE),
        (GENUS_SOLANUM, "Solanum", "L.", "genus", TRIBE_SOLANEAE),
        (GENUS_CAPSICUM, "Capsicum", "L.", "genus", SUBFAMILY_SOLANOIDEAE),
        (GENUS_IPOMOEA, "Ipomoea", "L.", "genus", FAMILY_CONVOLVULACEAE),
        (SP_LYCOPERSICUM, "Solanum lycopersicum", "L.", "species", GENUS_SOLANUM),
        (SP_MELONGENA, "Solanum melongena", "L.", "species", GENUS_SOLANUM),
        (SP_ANNUUM, "Capsicum annuum", "L.", "species", GENUS_CAPSICUM),
        (SP_BATATAS, "Ipomoea batatas", "(L.) Lam.", "species", GENUS_IPOMOEA),
        # Family without an order: directly under kingdom Plantae.
        (FAMILY_SAPINDACEAE, "Sapindaceae", "Juss.", "family", ROOT),
        (GENUS_ACER, "Acer", "L.", "genus", FAMILY_SAPINDACEAE),
        (SP_PALMATUM, "Acer palmatum", "Thunb.", "species", GENUS_ACER),
    ]
    names = [
        {"ID": ident, "scientificName": name, "authorship": author, "rank": rank}
        for ident, name, author, rank, _parent in taxa
    ]
    concepts = [
        {"ID": ident, "nameID": ident, "parentID": parent}
        for ident, _name, _author, _rank, parent in taxa
    ]
    wfo_path = tmp_path / "rich_wfo.sqlite"
    build_wfo_index(wfo_path, names, concepts, [], WfoMetadata(retrieved_at="2026-10-09T14:48:29Z"))
    return WfoSource(wfo_path)


class _TaxonWikipedia:
    """Fake Wikidata + Wikipedia transport for taxon article tests."""

    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        # wfo_id -> list of (qid, {lang: title})
        self.wikidata_items: dict[str, list[tuple[str, dict[str, str]]]] = {
            FAMILY_SOLANACEAE: [("Q134172", {"en": "Solanaceae", "it": "Solanaceae"})],
            GENUS_SOLANUM: [("Q146583", {"en": "Solanum"})],
            ORDER_SOLANALES: [("Q21735", {"en": "Solanales"})],
        }
        # (lang, title) -> (page_id, extract, disambiguation)
        self.pages: dict[tuple[str, str], tuple[int, str, bool]] = {
            (
                "en",
                "Solanaceae",
            ): (
                27491,
                "Solanaceae is a family of flowering plants.\n\n"
                "== Description ==\nFlowers have five petals.\n\n"
                "== Uses ==\nIncludes tomato and pepper.",
                False,
            ),
            (
                "it",
                "Solanaceae",
            ): (
                88123,
                "Le Solanacee sono una famiglia di piante.\n\n"
                "== Descrizione ==\nFiori a cinque petali.",
                False,
            ),
            (
                "en",
                "Solanum",
            ): (
                27492,
                "Solanum is a large genus of flowering plants.",
                False,
            ),
        }
        self.wikidata_failure: httpx.Response | None = None
        self.wikipedia_failure: httpx.Response | None = None
        self.title_failures: dict[tuple[str, str], httpx.Response] = {}

    def transport(self) -> httpx.MockTransport:
        def handler(req: httpx.Request) -> httpx.Response:
            self.calls.append(req)
            params = req.url.params
            if req.url.host == "www.wikidata.org":
                if self.wikidata_failure is not None:
                    return self.wikidata_failure
                if params.get("action") == "query" and params.get("list") == "search":
                    srsearch = params.get("srsearch", "")
                    hits = []
                    for wfo_id, entries in self.wikidata_items.items():
                        if f"P7715={wfo_id}" in srsearch:
                            for qid, _ in entries:
                                hits.append({"title": qid})
                    return httpx.Response(200, json={"query": {"search": hits}})
                if params.get("action") == "wbgetentities":
                    ids = set(params.get("ids", "").split("|"))
                    entities: dict[str, Any] = {}
                    for wfo_id, entries in self.wikidata_items.items():
                        for qid, sitelinks in entries:
                            if qid in ids:
                                entities[qid] = {
                                    "claims": {
                                        "P7715": [
                                            {
                                                "mainsnak": {
                                                    "datavalue": {"value": wfo_id, "type": "string"}
                                                }
                                            }
                                        ]
                                    },
                                    "sitelinks": {
                                        f"{lang}wiki": {"title": title}
                                        for lang, title in sitelinks.items()
                                    },
                                }
                    return httpx.Response(200, json={"entities": entities})
            if req.url.host.endswith(".wikipedia.org") and req.url.path == "/w/api.php":
                if self.wikipedia_failure is not None:
                    return self.wikipedia_failure
                lang = req.url.host.split(".")[0]
                title = params["titles"]
                if (lang, title) in self.title_failures:
                    return self.title_failures[lang, title]
                found = self.pages.get((lang, title))
                if found is None:
                    return httpx.Response(
                        200, json={"query": {"pages": [{"title": title, "missing": True}]}}
                    )
                page_id, extract, is_disambig = found
                page: dict[str, Any] = {
                    "pageid": page_id,
                    "title": title,
                    "revisions": [{"revid": 500, "timestamp": "2026-12-20T10:00:00Z"}],
                    "extract": extract,
                }
                if is_disambig:
                    page["pageprops"] = {"disambiguation": ""}
                return httpx.Response(200, json={"query": {"pages": [page]}})
            return httpx.Response(404)

        return httpx.MockTransport(handler)


@contextmanager
def _taxa_env(
    connection: Connection,
    wfo_source: WfoSource,
    wiki: _TaxonWikipedia,
) -> Iterator[None]:
    from florabase.db.session import get_database_session
    from florabase.enrichment_sources import service as enrichment_service
    from florabase.main import app
    from florabase.taxonomy import api as taxonomy_api

    def db_override() -> Iterator[Session]:
        with Session(bind=connection, join_transaction_mode="create_savepoint") as session:
            yield session
            session.commit()

    @contextmanager
    def bg_session() -> Iterator[Session]:
        with Session(bind=connection, join_transaction_mode="create_savepoint") as session:
            yield session
            session.commit()

    previous = dict(app.dependency_overrides)
    app.dependency_overrides[get_database_session] = db_override
    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: wfo_source
    app.dependency_overrides[enrichment_service.online_transport_dependency] = wiki.transport
    app.dependency_overrides[enrichment_service.background_session_factory_dependency] = lambda: (
        bg_session
    )
    app.dependency_overrides[enrichment_service.request_delay_dependency] = lambda: 0.0
    online_client.reset_host_limits()
    try:
        yield
    finally:
        online_client.reset_host_limits()
        app.dependency_overrides.clear()
        app.dependency_overrides.update(previous)


def _create_identity(
    browser: _Browser,
    scientific_name: str,
    *,
    cultivar: str | None = None,
    common_name: str | None = None,
) -> str:
    body: dict[str, Any] = {"scientific_name": scientific_name}
    if cultivar is not None:
        body["cultivar_name"] = cultivar
    if common_name is not None:
        body["common_name"] = common_name
    return str(browser.call("POST", "/botanical-identities", body, 201)["id"])


def _confirm_wfo(browser: _Browser, identity_id: str, wfo_source: WfoSource, taxon_id: str) -> None:
    identity = browser.call("GET", f"/botanical-identities/{identity_id}")
    meta = wfo_source.metadata()
    browser.call(
        "PUT",
        f"/botanical-identities/{identity_id}/taxonomy/link",
        {
            "source_taxon_id": taxon_id,
            "checksum": meta.checksum,
            "expected_version": None,
            "identity_updated_at": identity["updated_at"],
        },
        200,
    )


def _add_plant(browser: _Browser, identity_id: str) -> None:
    browser.call(
        "POST",
        "/plants",
        {"botanical_identity_id": identity_id, "label": f"Plant-{identity_id[:6]}"},
        201,
    )


@pytest.fixture
def browser(authenticated_browser: tuple[str, str]) -> _Browser:
    return _Browser(authenticated_browser)


def test_delete_unread_keeps_articles_referenced_by_taxon_articles(
    database_connection: Connection,
) -> None:
    """Data-safety regression: _delete_unread must keep articles pointed to by taxon_articles."""
    now = datetime.now(UTC)
    taxon_only_id = uuid7()
    orphan_id = uuid7()
    shared_id = uuid7()
    identity_id = uuid7()

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        db.execute(
            text(
                "INSERT INTO botanical_identities (id, scientific_name, created_at, updated_at) "
                "VALUES (:id, 'Solanum lycopersicum', :now, :now)"
            ),
            {"id": identity_id, "now": now},
        )
        for art_id, page_id, title in (
            (taxon_only_id, 1001, "Solanaceae"),
            (orphan_id, 1002, "Unused article"),
            (shared_id, 1003, "Ginkgo"),
        ):
            db.add(
                SpeciesArticle(
                    id=art_id,
                    language="en",
                    page_id=page_id,
                    title=title,
                    revision_id=1,
                    revision_at=now,
                    retrieved_at=now,
                    source_url=f"https://en.wikipedia.org/wiki/{title.replace(' ', '_')}",
                    licence_label="CC BY-SA 4.0",
                    licence_url="https://creativecommons.org/licenses/by-sa/4.0/",
                    lead=f"{title} lead.",
                    sections=[],
                )
            )
        db.flush()
        db.add(
            TaxonArticle(
                wfo_id=FAMILY_SOLANACEAE,
                language="en",
                article_id=taxon_only_id,
                scientific_name="Solanaceae",
                retrieved_at=now,
                checked_at=now,
            )
        )
        db.add(
            TaxonArticle(
                wfo_id=GENUS_SOLANUM,
                language="en",
                article_id=shared_id,
                scientific_name="Solanum",
                retrieved_at=now,
                checked_at=now,
            )
        )
        db.add(
            IdentityArticle(
                botanical_identity_id=identity_id,
                language="en",
                article_id=shared_id,
                scientific_name="Solanum lycopersicum",
                wikidata_item="Q1",
            )
        )
        db.flush()

        delete_unread_articles(db)
        remaining = set(db.scalars(select(SpeciesArticle.id)))
        assert remaining == {taxon_only_id, shared_id}
        assert orphan_id not in remaining

        # Removing the identity's link still keeps the shared article for the taxon.
        db.execute(
            text("DELETE FROM identity_articles WHERE botanical_identity_id = :id"),
            {"id": identity_id},
        )
        delete_unread_articles(db)
        assert set(db.scalars(select(SpeciesArticle.id))) == {taxon_only_id, shared_id}


def test_hierarchy_scope_subfamily_tribe_family_without_order_and_in_collection_tree(
    database_connection: Connection, browser: _Browser, tmp_path: Path
) -> None:
    wfo = _build_rich_wfo(tmp_path)
    wiki = _TaxonWikipedia()

    with _taxa_env(database_connection, wfo, wiki):
        tomato = _create_identity(
            browser, "Solanum lycopersicum", cultivar="San Marzano", common_name="Tomato"
        )
        eggplant = _create_identity(browser, "Solanum melongena", common_name="Eggplant")
        pepper = _create_identity(browser, "Capsicum annuum", common_name="Pepper")
        sweet_potato = _create_identity(browser, "Ipomoea batatas", common_name="Sweet potato")
        maple = _create_identity(browser, "Acer palmatum", common_name="Japanese maple")

        _confirm_wfo(browser, tomato, wfo, SP_LYCOPERSICUM)
        _confirm_wfo(browser, eggplant, wfo, SP_MELONGENA)
        _confirm_wfo(browser, pepper, wfo, SP_ANNUUM)
        _confirm_wfo(browser, sweet_potato, wfo, SP_BATATAS)
        _confirm_wfo(browser, maple, wfo, SP_PALMATUM)

        # Only tomato has a plant record; Convolvulaceae/Ipomoea are reference-only.
        _add_plant(browser, tomato)

        # Family page (Solanaceae): includes Solanum & Capsicum across subfamily/tribe!
        family = browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}")
        assert family["wfo_id"] == FAMILY_SOLANACEAE
        assert family["scientific_name"] == "Solanaceae"
        assert family["rank"] == "family"
        assert [item["wfo_id"] for item in family["path"]] == [ORDER_SOLANALES, FAMILY_SOLANACEAE]
        assert family["in_collection_tree"] is True
        assert family["identity_count"] == 3
        assert [child["wfo_id"] for child in family["children"]] == [GENUS_CAPSICUM, GENUS_SOLANUM]
        assert family["children"][0]["identities"][0]["common_name"] == "Pepper"
        assert [item["common_name"] for item in family["children"][1]["identities"]] == [
            "Tomato",
            "Eggplant",
        ]
        assert [sib["wfo_id"] for sib in family["siblings"]] == [FAMILY_CONVOLVULACEAE]
        assert family["siblings"][0]["identities"][0]["common_name"] == "Sweet potato"
        assert family["identities"] == []
        assert family["article"] is None
        assert family["asked_languages"] == []
        assert family["wikipedia_status"] == "online_disabled"

        # Reference-only family opens, with in_collection_tree=False!
        convolv = browser.call("GET", f"/taxa/{FAMILY_CONVOLVULACEAE}")
        assert convolv["in_collection_tree"] is False
        assert [child["wfo_id"] for child in convolv["children"]] == [GENUS_IPOMOEA]

        # Order page: lists both families, no siblings.
        order = browser.call("GET", f"/taxa/{ORDER_SOLANALES}")
        assert [item["wfo_id"] for item in order["path"]] == [ORDER_SOLANALES]
        assert [child["wfo_id"] for child in order["children"]] == [
            FAMILY_CONVOLVULACEAE,
            FAMILY_SOLANACEAE,
        ]
        assert order["siblings"] == []

        # Genus page: lists owner's identities and sibling genus Capsicum.
        genus = browser.call("GET", f"/taxa/{GENUS_SOLANUM}")
        assert [item["wfo_id"] for item in genus["path"]] == [
            ORDER_SOLANALES,
            FAMILY_SOLANACEAE,
            GENUS_SOLANUM,
        ]
        assert genus["children"] == []
        assert [item["id"] for item in genus["identities"]] == [tomato, eggplant]
        assert [sib["wfo_id"] for sib in genus["siblings"]] == [GENUS_CAPSICUM]

        # Family without an order opens with a shorter path and no siblings.
        sapindaceae = browser.call("GET", f"/taxa/{FAMILY_SAPINDACEAE}")
        assert [item["wfo_id"] for item in sapindaceae["path"]] == [FAMILY_SAPINDACEAE]
        assert sapindaceae["siblings"] == []
        assert [child["wfo_id"] for child in sapindaceae["children"]] == [GENUS_ACER]

        # Disallowed ranks (species, subfamily, tribe, kingdom) and unknown/malformed ids -> 404.
        for bad in (
            SP_LYCOPERSICUM,
            SUBFAMILY_SOLANOIDEAE,
            TRIBE_SOLANEAE,
            ROOT,
            "wfo-9999999999",
            "not-a-wfo-id",
        ):
            payload = browser.call("GET", f"/taxa/{bad}", expect=404)
            assert payload["detail"]["code"] == "taxon_not_found"

        # Renaming the sole identity makes its WFO link stale -> its family/genus disappear!
        stored = browser.call("GET", f"/botanical-identities/{sweet_potato}")
        browser.call(
            "PUT",
            f"/botanical-identities/{sweet_potato}",
            {
                "scientific_name": "Ipomoea purpurea",
                "cultivar_name": stored["cultivar_name"],
                "authorship": stored["authorship"],
            },
            200,
        )
        assert (
            browser.call("GET", f"/taxa/{FAMILY_CONVOLVULACEAE}", expect=404)["detail"]["code"]
            == "taxon_not_found"
        )
        # Merged identity does not count either.
        database_connection.execute(
            text(
                "UPDATE botanical_identities SET merged_into_id = :target, merged_at = now() "
                "WHERE id = :id"
            ),
            {"target": tomato, "id": maple},
        )
        assert (
            browser.call("GET", f"/taxa/{FAMILY_SAPINDACEAE}", expect=404)["detail"]["code"]
            == "taxon_not_found"
        )
        # Reading pages never makes external requests.
        assert wiki.calls == []


def test_wfo_missing_and_preparing_return_503_codes(
    database_connection: Connection,
    browser: _Browser,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    wiki = _TaxonWikipedia()
    missing_source = WfoSource(tmp_path / "missing.sqlite", managed=True)

    with _taxa_env(database_connection, missing_source, wiki):
        monkeypatch.setattr("florabase.taxonomy.source.is_index_preparing", lambda _k: False)
        resp = browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}", expect=503)
        assert resp["detail"]["code"] == "taxonomy_unavailable"

        monkeypatch.setattr("florabase.taxonomy.source.is_index_preparing", lambda _k: True)
        resp = browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}", expect=503)
        assert resp["detail"]["code"] == "taxonomy_preparing"


def test_put_taxon_article_fetch_languages_errors_and_data_safety(
    database_connection: Connection, browser: _Browser, tmp_path: Path
) -> None:
    wfo = _build_rich_wfo(tmp_path)
    wiki = _TaxonWikipedia()

    with _taxa_env(database_connection, wfo, wiki):
        tomato = _create_identity(browser, "Solanum lycopersicum", common_name="Tomato")
        _confirm_wfo(browser, tomato, wfo, SP_LYCOPERSICUM)

        # Online enrichment switched off -> 409 online_disabled, zero HTTP requests.
        off = browser.call("PUT", f"/taxa/{FAMILY_SOLANACEAE}/article", {}, expect=409)
        assert off["detail"]["code"] == "online_disabled"
        assert wiki.calls == []

        # Enable online enrichment with en + it, then disable wikipedia specifically.
        browser.call(
            "PUT",
            "/enrichment-sources/online",
            {"enabled": True, "languages": ["en", "it"]},
            200,
        )
        browser.call("PUT", "/enrichment-sources/wikipedia", {"enabled": False}, 200)
        assert browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}")["wikipedia_status"] == (
            "source_disabled"
        )
        disabled = browser.call("PUT", f"/taxa/{FAMILY_SOLANACEAE}/article", {}, expect=409)
        assert disabled["detail"]["code"] == "online_disabled"
        assert wiki.calls == []

        # Unconfigured language -> 409 article_language_not_configured.
        browser.call("PUT", "/enrichment-sources/wikipedia", {"enabled": True}, 200)
        bad_lang = browser.call(
            "PUT", f"/taxa/{FAMILY_SOLANACEAE}/article", {"language": "de"}, expect=409
        )
        assert bad_lang["detail"]["code"] == "article_language_not_configured"

        # Fetch full articles in en + it via P7715!
        fetched = browser.call("PUT", f"/taxa/{FAMILY_SOLANACEAE}/article", {}, 200)
        assert fetched["article"]["language"] == "en"
        assert fetched["article"]["title"] == "Solanaceae"
        assert "chosen" not in fetched["article"]
        assert fetched["article"]["licence_label"] == "CC BY-SA 4.0"
        assert [g["key"] for g in fetched["article"]["groups"]] == ["uses", "description"]
        assert [a["language"] for a in fetched["other_articles"]] == ["it"]
        assert fetched["asked_languages"] == ["en", "it"]

        # Removing 'it' from configured languages hides 'it' from the taxon response.
        browser.call("PUT", "/enrichment-sources/online", {"languages": ["en"]}, 200)
        en_only = browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}")
        assert en_only["other_articles"] == []
        assert en_only["languages"] == ["en"]

        # Upstream 503 failure never removes the saved article!
        wiki.wikipedia_failure = httpx.Response(503)
        err503 = browser.call("PUT", f"/taxa/{FAMILY_SOLANACEAE}/article", {}, expect=503)
        assert err503["detail"]["code"] == "upstream_unavailable"
        assert browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}")["article"]["title"] == "Solanaceae"

        # Disambiguation on a refresh never removes the saved article -> 409.
        wiki.wikipedia_failure = None
        wiki.pages["en", "Solanaceae"] = (27491, "Solanaceae may refer to:", True)
        err409 = browser.call("PUT", f"/taxa/{FAMILY_SOLANACEAE}/article", {}, expect=409)
        assert err409["detail"]["code"] == "disambiguation_page"
        assert browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}")["article"]["title"] == "Solanaceae"

        # Two Wikidata items for one WFO id -> treated as no article, recorded with article_id=NULL.
        wiki.wikidata_items[ORDER_SOLANALES] = [
            ("Q21735", {"en": "Solanales"}),
            ("Q999999", {"en": "Solanales duplicate"}),
        ]
        order = browser.call("PUT", f"/taxa/{ORDER_SOLANALES}/article", {}, 200)
        assert order["article"] is None
        assert order["asked_languages"] == ["en"]

        # Existing taxon_summaries are exposed as fallback introductions in configured languages.
        database_connection.execute(
            text(
                "INSERT INTO taxon_summaries "
                "(wfo_id, language, scientific_name, title, text, "
                "revision_id, source_url, retrieved_at) "
                "VALUES (:wfo, 'en', 'Solanales', 'Solanales', 'Solanales is an order.', 1, "
                "'https://en.wikipedia.org/wiki/Solanales', now())"
            ),
            {"wfo": ORDER_SOLANALES},
        )
        order_with_summary = browser.call("GET", f"/taxa/{ORDER_SOLANALES}")
        assert len(order_with_summary["summaries"]) == 1
        assert order_with_summary["summaries"][0]["text"] == "Solanales is an order."


def test_put_taxon_article_requires_owner_csrf_and_is_refused_in_demo(
    database_connection: Connection,
    browser: _Browser,
    tmp_path: Path,
) -> None:
    wfo = _build_rich_wfo(tmp_path)
    wiki = _TaxonWikipedia()
    with _taxa_env(database_connection, wfo, wiki):
        # Unauthenticated -> 401.
        status_unauth, _, _ = request("PUT", f"/api/v1/taxa/{FAMILY_SOLANACEAE}/article", body={})
        assert status_unauth == 401
        # Missing CSRF -> 403.
        status_csrf, _, _ = request(
            "PUT",
            f"/api/v1/taxa/{FAMILY_SOLANACEAE}/article",
            body={},
            headers=browser._read,
        )
        assert status_csrf == 403

    # Demo read-only middleware refuses PUT with 403 demo_read_only.
    from florabase.auth.demo_readonly import DemoReadOnlyMiddleware
    from florabase.main import create_app

    demo_app = create_app()
    demo_app.add_middleware(DemoReadOnlyMiddleware)
    transport = httpx.ASGITransport(app=demo_app)
    import asyncio

    async def _call_demo() -> httpx.Response:
        async with httpx.AsyncClient(transport=transport, base_url=ORIGIN) as client:
            return await client.put(f"/api/v1/taxa/{FAMILY_SOLANACEAE}/article", json={})

    resp = asyncio.run(_call_demo())
    assert resp.status_code == 403
    assert resp.json()["detail"]["code"] == "demo_read_only"


def test_orphan_taxon_article_grace_period_and_cleanup(
    database_connection: Connection, browser: _Browser, tmp_path: Path
) -> None:
    wfo = _build_rich_wfo(tmp_path)
    wiki = _TaxonWikipedia()

    with _taxa_env(database_connection, wfo, wiki):
        tomato = _create_identity(browser, "Solanum lycopersicum", common_name="Tomato")
        _confirm_wfo(browser, tomato, wfo, SP_LYCOPERSICUM)
        browser.call("PUT", "/enrichment-sources/online", {"enabled": True}, 200)
        browser.call("PUT", f"/taxa/{FAMILY_SOLANACEAE}/article", {}, 200)
        calls_after_fetch = len(wiki.calls)

        # Unlink the sole identity: page immediately returns 404.
        from uuid import UUID

        from florabase.taxonomy import service as taxonomy_service

        link_row = database_connection.execute(
            text("SELECT version FROM wfo_links WHERE identity_id = :id"), {"id": tomato}
        ).scalar_one()
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
            taxonomy_service.unlink(db, UUID(tomato), link_row)
            db.commit()
        assert (
            browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}", expect=404)["detail"]["code"]
            == "taxon_not_found"
        )

        # First prune marks orphaned_since without deleting the saved article.
        t0 = datetime.now(UTC)
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
            assert prune_unused_taxon_articles(db, wfo, now=t0) == 0
            db.commit()
        assert (
            database_connection.scalar(
                text("SELECT count(*) FROM taxon_articles WHERE wfo_id = :wfo"),
                {"wfo": FAMILY_SOLANACEAE},
            )
            == 1
        )

        # Re-linking within the grace period restores the saved article with zero HTTP calls.
        browser.call("PUT", "/enrichment-sources/online", {"enabled": False}, 200)
        _confirm_wfo(browser, tomato, wfo, SP_LYCOPERSICUM)
        restored = browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}")
        assert restored["article"]["title"] == "Solanaceae"
        assert len(wiki.calls) == calls_after_fetch

        # Prune clears orphaned_since now that the taxon is active again.
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
            assert prune_unused_taxon_articles(db, wfo, now=t0 + timedelta(days=1)) == 0
            db.commit()
        assert (
            database_connection.scalar(
                text("SELECT orphaned_since FROM taxon_articles WHERE wfo_id = :wfo"),
                {"wfo": FAMILY_SOLANACEAE},
            )
            is None
        )

        # Unlink again and let ORPHAN_RETENTION elapse: both taxon_articles and species_articles go.
        link_row2 = database_connection.execute(
            text("SELECT version FROM wfo_links WHERE identity_id = :id"), {"id": tomato}
        ).scalar_one()
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
            taxonomy_service.unlink(db, UUID(tomato), link_row2)
            db.commit()
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
            assert prune_unused_taxon_articles(db, wfo, now=t0) == 0
            db.commit()
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
            assert (
                prune_unused_taxon_articles(
                    db, wfo, now=t0 + ORPHAN_RETENTION + timedelta(minutes=1)
                )
                == 1
            )
            db.commit()
        assert database_connection.scalar(text("SELECT count(*) FROM taxon_articles")) == 0
        assert database_connection.scalar(text("SELECT count(*) FROM species_articles")) == 0


def test_migration_0069_up_down_constraints_and_metadata_alignment(
    database_engine: Engine,
) -> None:
    alembic_cfg = Config("alembic.ini")
    now = datetime.now(UTC)
    art_id = uuid7()

    with database_engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO species_articles "
                "(id, language, page_id, title, revision_id, revision_at, retrieved_at, "
                "source_url, licence_label, licence_url, lead, sections) "
                "VALUES (:id, 'en', 99001, 'Solanaceae', 1, :now, :now, "
                "'https://en.wikipedia.org/wiki/Solanaceae', 'CC BY-SA 4.0', "
                "'https://creativecommons.org/licenses/by-sa/4.0/', 'Lead.', '[]'::jsonb)"
            ),
            {"id": art_id, "now": now},
        )
        connection.execute(
            text(
                "INSERT INTO taxon_articles "
                "(wfo_id, language, article_id, scientific_name, retrieved_at, checked_at) "
                "VALUES (:wfo, 'en', :art, 'Solanaceae', :now, :now)"
            ),
            {"wfo": FAMILY_SOLANACEAE, "art": art_id, "now": now},
        )

    # Downgrade removes taxon_articles and cleans up taxon-only species_articles.
    command.downgrade(alembic_cfg, "20261227_0069-1")
    with database_engine.connect() as connection:
        assert "taxon_articles" not in inspect(connection).get_table_names()
        assert (
            connection.scalar(
                text("SELECT count(*) FROM species_articles WHERE id = :id"), {"id": art_id}
            )
            == 0
        )

    # Upgrade restores table, index, constraints, and aligns cleanly with SQLAlchemy metadata.
    command.upgrade(alembic_cfg, "head")
    with database_engine.connect() as connection:
        assert "taxon_articles" in inspect(connection).get_table_names()
        indexes = {idx["name"] for idx in inspect(connection).get_indexes("taxon_articles")}
        assert "ix_taxon_articles_article_id" in indexes

        def belongs_to_taxon_articles(
            obj: Any, name: str | None, type_: str, reflected: bool, compare_to: Any
        ) -> bool:
            if type_ == "table":
                return name == "taxon_articles"
            return getattr(getattr(obj, "table", None), "name", None) == "taxon_articles"

        context = MigrationContext.configure(
            connection, opts={"include_object": belongs_to_taxon_articles}
        )
        assert compare_metadata(context, Base.metadata) == []

    # Check constraints reject bad wfo_id, language, blank name, and invalid attempt states.
    for bad_wfo, bad_lang, bad_name, bad_ret, bad_err in (
        ("bad-id", "en", "Solanaceae", now, None),
        (FAMILY_SOLANACEAE, "EN", "Solanaceae", now, None),
        (FAMILY_SOLANACEAE, "en", "   ", now, None),
        (FAMILY_SOLANACEAE, "en", "Solanaceae", None, None),
        (FAMILY_SOLANACEAE, "en", "Solanaceae", None, "   "),
    ):
        with pytest.raises(IntegrityError), database_engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO taxon_articles "
                    "(wfo_id, language, scientific_name, retrieved_at, checked_at, last_error) "
                    "VALUES (:wfo, :lang, :name, :ret, :now, :err)"
                ),
                {
                    "wfo": bad_wfo,
                    "lang": bad_lang,
                    "name": bad_name,
                    "ret": bad_ret,
                    "now": now,
                    "err": bad_err,
                },
            )


def test_failing_taxon_does_not_block_others_and_counts_against_budget(
    database_connection: Connection,
    browser: _Browser,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A failing taxon waits 7d, counts in budget, and isolates languages."""
    from functools import partial

    from florabase.enrichment_sources import article_round, service
    from florabase.enrichment_sources.article_round import (
        IDLE_SECONDS,
        PAUSE_SECONDS,
        ArticleRound,
        next_due_taxon,
    )

    wfo = _build_rich_wfo(tmp_path)
    wiki = _TaxonWikipedia()
    wiki.pages["en", "Solanales"] = (27490, "Solanales is an order of plants.", False)

    @contextmanager
    def bg_session() -> Iterator[Session]:
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
            yield session
            session.commit()

    monkeypatch.setattr(
        service,
        "submit_taxon_article_background",
        partial(
            service.submit_taxon_article_background,
            online_transport=wiki.transport(),
            request_delay_seconds=0.0,
        ),
    )
    # No species due in this test so ArticleRound exercises taxa directly.
    monkeypatch.setattr(article_round, "next_due", lambda *_a, **_k: None)
    service.allow_automatic_lookups()

    with _taxa_env(database_connection, wfo, wiki):
        tomato = _create_identity(browser, "Solanum lycopersicum", common_name="Tomato")
        _confirm_wfo(browser, tomato, wfo, SP_LYCOPERSICUM)
        browser.call(
            "PUT", "/enrichment-sources/online", {"enabled": True, "languages": ["en"]}, 200
        )

        step = ArticleRound(bg_session, lambda: (wfo, MagicMock())).step

        # Case 1: First lookup fails for Solanaceae only (alphabetically first among the 3 taxa).
        wiki.title_failures["en", "Solanaceae"] = httpx.Response(400)
        assert step() == IDLE_SECONDS

        # Failed first lookup is NOT "no article": asked_languages stays empty.
        solanaceae = browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}")
        assert solanaceae["article"] is None
        assert solanaceae["asked_languages"] == []

        # Failed attempt counts towards the 50/24h budget!
        monkeypatch.setattr(article_round, "SPECIES_PER_DAY", 1)
        with Session(bind=database_connection) as db:
            assert next_due_taxon(db, wfo, now=datetime.now(UTC)) is None
        monkeypatch.setattr(article_round, "SPECIES_PER_DAY", 50)

        # Next rounds move on to Solanales and Solanum instead of getting stuck on Solanaceae!
        assert step() == PAUSE_SECONDS
        assert step() == PAUSE_SECONDS
        assert step() == IDLE_SECONDS
        assert browser.call("GET", f"/taxa/{ORDER_SOLANALES}")["article"]["title"] == "Solanales"
        assert browser.call("GET", f"/taxa/{GENUS_SOLANUM}")["article"]["title"] == "Solanum"

        # Owner's button still works during the 7-day retry window and clears the failure.
        wiki.title_failures.clear()
        manual_ok = browser.call("PUT", f"/taxa/{FAMILY_SOLANACEAE}/article", {}, 200)
        assert manual_ok["article"]["title"] == "Solanaceae"
        assert manual_ok["asked_languages"] == ["en"]
        assert (
            database_connection.scalar(
                text(
                    "SELECT last_error FROM taxon_articles WHERE wfo_id = :wfo AND language = 'en'"
                ),
                {"wfo": FAMILY_SOLANACEAE},
            )
            is None
        )

        # Case 2: Saved article renewal fails after 90 days; article & retrieved_at stay intact,
        # and the round moves on to another 90-day-old taxon (Solanum).
        old_stamp = datetime.now(UTC) - timedelta(days=95)
        database_connection.execute(
            text(
                "UPDATE taxon_articles SET retrieved_at = :old, checked_at = :old "
                "WHERE wfo_id IN (:fam, :gen)"
            ),
            {"old": old_stamp, "fam": FAMILY_SOLANACEAE, "gen": GENUS_SOLANUM},
        )
        database_connection.execute(
            text("UPDATE species_articles SET retrieved_at = :old"), {"old": old_stamp}
        )
        wiki.pages["en", "Solanaceae"] = (27491, "Solanaceae may refer to:", True)
        assert step() == IDLE_SECONDS

        # Solanaceae kept its saved article and original retrieved_at.
        kept_ret, kept_err = database_connection.execute(
            text(
                "SELECT retrieved_at, last_error FROM taxon_articles "
                "WHERE wfo_id = :wfo AND language = 'en'"
            ),
            {"wfo": FAMILY_SOLANACEAE},
        ).one()
        assert abs((kept_ret - old_stamp).total_seconds()) < 1
        assert kept_err == "disambiguation_page"
        assert browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}")["article"]["title"] == "Solanaceae"

        # Next step refreshes Solanum instead of looping on Solanaceae.
        assert step() == PAUSE_SECONDS
        assert step() == IDLE_SECONDS

        # Multi-language: with ["en", "it"], failing "it" does not hold back or repeat "en".
        browser.call(
            "PUT",
            "/enrichment-sources/online",
            {"enabled": True, "languages": ["en", "it"]},
            200,
        )
        database_connection.execute(text("DELETE FROM taxon_articles"))
        wiki.pages["en", "Solanaceae"] = (
            27491,
            "Solanaceae is a family.\n\n== Uses ==\nCrops.",
            False,
        )
        wiki.title_failures["it", "Solanaceae"] = httpx.Response(503)
        assert step() == IDLE_SECONDS

        partial_fam = browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}")
        assert partial_fam["article"]["language"] == "en"
        assert partial_fam["asked_languages"] == ["en"]

        # After 8 days, ONLY "it" is retried (not "en").
        eight_days_ago = datetime.now(UTC) - timedelta(days=8)
        database_connection.execute(
            text(
                "UPDATE taxon_articles SET checked_at = :old "
                "WHERE wfo_id = :wfo AND language = 'it'"
            ),
            {"old": eight_days_ago, "wfo": FAMILY_SOLANACEAE},
        )
        # Mark other taxa freshly checked so Solanaceae is picked next.
        for wfo_id, name in ((ORDER_SOLANALES, "Solanales"), (GENUS_SOLANUM, "Solanum")):
            for lang in ("en", "it"):
                database_connection.execute(
                    text(
                        "INSERT INTO taxon_articles "
                        "(wfo_id, language, scientific_name, retrieved_at, checked_at) "
                        "VALUES (:wfo, :lang, :name, now(), now()) "
                        "ON CONFLICT (wfo_id, language) DO UPDATE SET checked_at = now()"
                    ),
                    {"wfo": wfo_id, "lang": lang, "name": name},
                )
        wiki.title_failures.clear()
        calls_before = len(wiki.calls)
        assert step() == PAUSE_SECONDS
        wiki_hosts = [
            req.url.host
            for req in wiki.calls[calls_before:]
            if req.url.host.endswith("wikipedia.org")
        ]
        assert wiki_hosts == ["it.wikipedia.org"]
        assert browser.call("GET", f"/taxa/{FAMILY_SOLANACEAE}")["asked_languages"] == ["en", "it"]
