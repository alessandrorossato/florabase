"""PostgreSQL integration tests for automatic enrichment sources (ENRICHMENT-005)."""

from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import Connection, select
from sqlalchemy.orm import Session

from florabase.botanical_identities import api as identities_api
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.main import app
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.snapshot import NAMES_FIELDS
from florabase.native_range_enrichment.snapshot import build_index as build_wcvp_index
from florabase.native_range_enrichment.source import DEFAULT_VERSION, SourceMetadata, WcvpSource
from florabase.taxonomy import api as taxonomy_api
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.service import _stored_wfo_reasons
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource

from .test_supplier_api import ORIGIN, request
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration

FAMILY = "wfo-4000003001"
GENUS = "wfo-4000003002"
SP_PLAIN = "wfo-0000003001"
SP_PICK = "wfo-0000003002"
SP_PICK_SYNONYM = "wfo-0000003003"
SP_TWIN_A = "wfo-0000003004"
SP_TWIN_B = "wfo-0000003005"


def _sources(tmp_path: Path) -> tuple[WfoSource, WcvpSource]:
    taxa = [
        (ROOT, "Plantae", "", "kingdom", CODE),
        (FAMILY, "Sapindaceae", "Juss.", "family", ROOT),
        (GENUS, "Acer", "L.", "genus", FAMILY),
        (SP_PLAIN, "Acer autoplain", "L.", "species", GENUS),
        (SP_PICK, "Acer autopick", "L.", "species", GENUS),
        (SP_TWIN_A, "Acer autotwin", "L.", "species", GENUS),
        (SP_TWIN_B, "Acer autotwin", "Mill.", "species", GENUS),
    ]
    names = [
        {"ID": ident, "scientificName": name, "authorship": author, "rank": rank}
        for ident, name, author, rank, _parent in taxa
    ] + [
        {
            "ID": SP_PICK_SYNONYM,
            "scientificName": "Acer autopick",
            "authorship": "Mill.",
            "rank": "species",
        }
    ]
    concepts = [
        {"ID": ident, "nameID": ident, "parentID": parent}
        for ident, _name, _author, _rank, parent in taxa
    ]
    synonyms = [
        {"ID": SP_PICK_SYNONYM + "-2026-06", "nameID": SP_PICK_SYNONYM, "taxonID": SP_PLAIN}
    ]
    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(
        wfo_path, names, concepts, synonyms, WfoMetadata(retrieved_at="2026-10-09T14:48:29Z")
    )
    wcvp_rows = [
        dict.fromkeys(NAMES_FIELDS, "")
        | {
            "plant_name_id": "3001",
            "taxon_rank": "Species",
            "taxon_status": "Accepted",
            "taxon_name": "Acer autoplain",
            "taxon_authors": "L.",
            "accepted_plant_name_id": "3001",
            "powo_id": "powo-3001",
            "reviewed": "Y",
        }
    ]
    # One accepted record and a later homonym that Kew points elsewhere.
    wcvp_rows += [
        wcvp_rows[0]
        | {
            "plant_name_id": ident,
            "taxon_name": "Acer autopick",
            "taxon_authors": author,
            "taxon_status": status,
            "accepted_plant_name_id": accepted,
        }
        for ident, author, status, accepted in (
            ("3002", "L.", "Accepted", "3002"),
            ("3003", "Mill.", "Illegitimate", "3001"),
        )
    ]
    wcvp_path = tmp_path / "wcvp_v16.sqlite"
    build_wcvp_index(
        wcvp_path,
        wcvp_rows,
        [],
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T14:48:29Z"),
    )
    return WfoSource(wfo_path), WcvpSource(wcvp_path, DEFAULT_VERSION, require_seal=False)


@pytest.fixture
def headers(
    authenticated_browser: tuple[str, str], tmp_path: Path
) -> Iterator[tuple[dict[str, str], dict[str, str]]]:
    wfo, wcvp = _sources(tmp_path)
    overrides = {
        identities_api.wfo_source_dependency: lambda: wfo,
        identities_api.wcvp_v16_source_dependency: lambda: wcvp,
        taxonomy_api.source_dependency: lambda: wfo,
    }
    app.dependency_overrides.update(overrides)
    cookie, csrf = authenticated_browser
    try:
        yield (
            {"cookie": cookie, "origin": ORIGIN},
            {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf},
        )
    finally:
        for dependency in overrides:
            app.dependency_overrides.pop(dependency, None)


def _create(write: dict[str, str], name: str, cultivar: str | None = None) -> str:
    status, _, body = request(
        "POST",
        "/api/v1/botanical-identities",
        body={"scientific_name": name, "cultivar_name": cultivar},
        headers=write,
    )
    assert status == 201, body
    return str(body["id"])


def _states(read: dict[str, str], identity_id: str) -> dict[str, Any]:
    status, _, body = request(
        "GET", f"/api/v1/botanical-identities/{identity_id}/enrichment-sources", headers=read
    )
    assert status == 200, body
    return {item["key"]: item for item in body["sources"]} | {"_body": body}


def test_create_runs_local_sources_and_applies_safe_rules(
    database_connection: Connection, headers: tuple[dict[str, str], dict[str, str]]
) -> None:
    read, write = headers

    plain = _create(write, "Acer autoplain")
    states = _states(read, plain)
    assert states["wfo"]["status"] == "linked"
    assert states["wcvp"]["status"] == "linked"
    assert states["_body"]["species_level"] is False

    # Cultivar: linked to its exact accepted species; values are species-level.
    cultivar = _create(write, "Acer autoplain", "Red")
    states = _states(read, cultivar)
    assert states["wfo"]["status"] == "linked"
    assert states["_body"]["species_level"] is True

    # Homonyms with one accepted name: the accepted one is chosen.
    pick = _create(write, "Acer autopick")
    assert _states(read, pick)["wfo"]["status"] == "linked"
    # The same in WCVP, also for a cultivar.
    pick_cultivar = _create(write, "Acer autopick", "Lemon Drop")
    for identity_id in (pick, pick_cultivar):
        assert _states(read, identity_id)["wcvp"]["status"] == "linked"

    # Two accepted homonyms stay for review with a plain reason; WCVP waits for WFO.
    twin = _create(write, "Acer autotwin")
    states = _states(read, twin)
    assert states["wfo"]["status"] == "needs_review"
    assert states["wfo"]["reason_code"] == "homonym_ambiguity"
    assert states["wcvp"]["status"] == "not_found"

    missing = _create(write, "Acer nowhere")
    assert _states(read, missing)["wfo"]["status"] == "not_found"

    with Session(bind=database_connection) as session:
        links = {
            str(link.identity_id): link.external_id for link in session.scalars(select(WfoLink))
        }
        assert links[plain] == SP_PLAIN
        assert links[cultivar] == SP_PLAIN
        assert links[pick] == SP_PICK
        assert twin not in links
        assert session.get(WcvpLink, plain) is not None
        for identity_id in (pick, pick_cultivar):
            wcvp_link = session.get(WcvpLink, UUID(identity_id))
            assert wcvp_link is not None
            assert wcvp_link.external_id == "3002"

        # Needs review in Taxonomy shows the stored plain reason.
        reasons = _stored_wfo_reasons(session, [UUID(twin), UUID(plain)])
        assert "homonyms" in reasons[UUID(twin)]
        assert UUID(plain) not in reasons


def test_exclusion_and_switches_are_respected(
    database_connection: Connection, headers: tuple[dict[str, str], dict[str, str]]
) -> None:
    read, write = headers

    status, _, sources = request("GET", "/api/v1/enrichment-sources", headers=read)
    assert status == 200
    assert [item["key"] for item in sources] == [
        "wfo",
        "wcvp",
        "gbif",
        "wikidata",
        "wikipedia",
        "commons",
    ]
    assert all(
        item["enabled"] and item["availability"] == "ready"
        for item in sources
        if item["kind"] == "local"
    )
    assert all(
        item["enabled"] and item["availability"] == "online_disabled"
        for item in sources
        if item["kind"] == "online"
    )

    status, _, sources = request(
        "PUT", "/api/v1/enrichment-sources/wcvp", body={"enabled": False}, headers=write
    )
    assert status == 200
    assert {item["key"]: item["enabled"] for item in sources} == {
        "wfo": True,
        "wcvp": False,
        "gbif": True,
        "wikidata": True,
        "wikipedia": True,
        "commons": True,
    }
    status, _, _ = request(
        "PUT", "/api/v1/enrichment-sources/nope", body={"enabled": False}, headers=write
    )
    assert status == 404

    identity = _create(write, "Acer autoplain")
    states = _states(read, identity)
    assert states["wfo"]["status"] == "linked"
    assert states["wcvp"]["status"] is None
    assert states["wcvp"]["enabled"] is False

    status, _, _ = request(
        "PUT", "/api/v1/enrichment-sources/wcvp", body={"enabled": True}, headers=write
    )
    assert status == 200

    # The owner excludes WCVP on this record: refresh and recheck both leave it alone.
    status, _, body = request(
        "PUT",
        f"/api/v1/botanical-identities/{identity}/enrichment-sources/wcvp",
        body={"excluded": True},
        headers=write,
    )
    assert status == 200
    assert next(i for i in body["sources"] if i["key"] == "wcvp")["excluded"] is True
    status, _, body = request(
        "POST",
        f"/api/v1/botanical-identities/{identity}/enrichment-sources/refresh",
        headers=write,
    )
    assert status == 200
    assert next(i for i in body["sources"] if i["key"] == "wcvp")["status"] is None
    status, _, preview = request(
        "POST",
        "/api/v1/taxonomy/recheck/preview",
        body={"scope": "all", "identity_ids": [identity]},
        headers=read,
    )
    assert status == 200
    assert preview["actions"] == []
    with Session(bind=database_connection) as session:
        assert session.get(WcvpLink, identity) is None

    # Including it again lets the next refresh link WCVP.
    request(
        "PUT",
        f"/api/v1/botanical-identities/{identity}/enrichment-sources/wcvp",
        body={"excluded": False},
        headers=write,
    )
    status, _, body = request(
        "POST",
        f"/api/v1/botanical-identities/{identity}/enrichment-sources/refresh",
        headers=write,
    )
    assert next(i for i in body["sources"] if i["key"] == "wcvp")["status"] == "linked"

    missing = "00000000-0000-7000-8000-000000000000"
    status, _, _ = request(
        "GET", f"/api/v1/botanical-identities/{missing}/enrichment-sources", headers=read
    )
    assert status == 404
    with Session(bind=database_connection) as session:
        assert session.scalars(select(EnrichmentSourceState)).first() is not None
