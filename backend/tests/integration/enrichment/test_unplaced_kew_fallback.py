"""PostgreSQL integration tests for ENRICHMENT-013 (Kew fallback for unplaced WFO names)."""

from __future__ import annotations

import asyncio
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast
from uuid import UUID

import httpx
import pytest
from sqlalchemy import Connection, select
from sqlalchemy.orm import Session

from florabase.botanical_identities import api as identities_api
from florabase.botanical_profiles.model import BotanicalProfile, BotanicalProfileNativeRange
from florabase.enrichment_sources.state import (
    WFO_UNPLACED_KEW_USED_REASON,
    WFO_UNPLACED_NO_LINK_REASON,
    SourceResult,
    record_state,
)
from florabase.external_botany.model import ExternalTaxonLink
from florabase.geographic_places.model import GeographicPlace
from florabase.main import app
from florabase.native_range_enrichment import service as range_service
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.snapshot import DISTRIBUTION_FIELDS, NAMES_FIELDS
from florabase.native_range_enrichment.snapshot import build_index as build_wcvp_index
from florabase.native_range_enrichment.source import DEFAULT_VERSION, SourceMetadata, WcvpSource
from florabase.taxonomy import api as taxonomy_api
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource

from ..test_supplier_api import ORIGIN
from ..test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration


class _Browser:
    def __init__(self, cookie: str) -> None:
        self.cookie = cookie

    def send(
        self,
        method: str,
        path: str,
        *,
        headers: dict[str, str] | None = None,
        json: dict[str, object] | None = None,
    ) -> httpx.Response:
        async def send_request() -> httpx.Response:
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url=ORIGIN
            ) as client:
                return await client.request(
                    method, path, headers={"cookie": self.cookie, **(headers or {})}, json=json
                )

        return asyncio.run(send_request())

    def get(self, path: str) -> httpx.Response:
        return self.send("GET", path)


def request(
    browser: _Browser,
    method: str,
    path: str,
    *,
    headers: dict[str, str],
    json: dict[str, object] | None = None,
) -> httpx.Response:
    return browser.send(method, path, headers=headers, json=json)


FAMILY = "wfo-4000009001"
GENUS = "wfo-4000009002"
UNPLACED_OK = "wfo-0000009001"
UNPLACED_SYN = "wfo-0000009002"
UNPLACED_HOM = "wfo-0000009003"
UNPLACED_MANUAL = "wfo-0000009004"


def _build_sources(
    tmp_path: Path, *, place_unplaced_ok: bool = False
) -> tuple[WfoSource, WcvpSource]:
    names = [
        {"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"},
        {"ID": FAMILY, "scientificName": "Polygonaceae", "authorship": "Juss.", "rank": "family"},
        {"ID": GENUS, "scientificName": "Persicaria", "authorship": "Mill.", "rank": "genus"},
        {
            "ID": UNPLACED_OK,
            "scientificName": "Persicaria odorata",
            "authorship": "(Lour.) Soják",
            "rank": "species",
        },
        {
            "ID": UNPLACED_SYN,
            "scientificName": "Persicaria synsyn",
            "authorship": "A.",
            "rank": "species",
        },
        {
            "ID": UNPLACED_HOM,
            "scientificName": "Persicaria homhom",
            "authorship": "A.",
            "rank": "species",
        },
        {
            "ID": UNPLACED_MANUAL,
            "scientificName": "Persicaria nomatchwfo",
            "authorship": "A.",
            "rank": "species",
        },
    ]
    concepts = [
        {"ID": ROOT, "nameID": ROOT, "parentID": CODE},
        {"ID": FAMILY, "nameID": FAMILY, "parentID": ROOT},
        {"ID": GENUS, "nameID": GENUS, "parentID": FAMILY},
    ]
    if place_unplaced_ok:
        concepts.append({"ID": UNPLACED_OK, "nameID": UNPLACED_OK, "parentID": GENUS})
    wfo_path = tmp_path / ("wfo_placed.sqlite" if place_unplaced_ok else "wfo_unplaced.sqlite")
    build_wfo_index(
        wfo_path,
        names,
        concepts,
        [],
        WfoMetadata(retrieved_at="2026-10-09T14:48:29Z"),
    )

    base = dict.fromkeys(NAMES_FIELDS, "") | {
        "taxon_rank": "Species",
        "taxon_status": "Accepted",
        "reviewed": "Y",
    }
    wcvp_rows = [
        base
        | {
            "plant_name_id": "9001",
            "taxon_name": "Persicaria odorata",
            "taxon_authors": "(Lour.) Soják",
            "accepted_plant_name_id": "9001",
            "powo_id": "powo-9001",
            "geographic_area": "Vietnam",
        },
        base
        | {
            "plant_name_id": "9002",
            "taxon_name": "Persicaria synsyn",
            "taxon_authors": "A.",
            "taxon_status": "Synonym",
            "accepted_plant_name_id": "9001",
            "powo_id": "powo-9002",
        },
        base
        | {
            "plant_name_id": "9003",
            "taxon_name": "Persicaria homhom",
            "taxon_authors": "A.",
            "accepted_plant_name_id": "9003",
            "powo_id": "powo-9003",
        },
        base
        | {
            "plant_name_id": "9004",
            "taxon_name": "Persicaria homhom",
            "taxon_authors": "B.",
            "accepted_plant_name_id": "9004",
            "powo_id": "powo-9004",
        },
        base
        | {
            "plant_name_id": "9005",
            "taxon_name": "Manual Kew",
            "taxon_authors": "L.",
            "accepted_plant_name_id": "9005",
            "powo_id": "powo-9005",
            "geographic_area": "Vietnam",
        },
    ]
    dist_base = dict.fromkeys(DISTRIBUTION_FIELDS, "") | {
        "introduced": "0",
        "extinct": "0",
        "location_doubtful": "0",
        "area_code_l3": "VIE",
        "area": "Vietnam",
    }
    dist_rows = [
        dist_base | {"plant_locality_id": "1", "plant_name_id": "9001"},
        dist_base | {"plant_locality_id": "2", "plant_name_id": "9005"},
    ]
    wcvp_path = tmp_path / "wcvp_v16.sqlite"
    build_wcvp_index(
        wcvp_path,
        wcvp_rows,
        dist_rows,
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T00:00:00Z"),
    )
    return WfoSource(wfo_path), WcvpSource(wcvp_path)


@pytest.fixture
def unplaced_sources(tmp_path: Path) -> Iterator[tuple[WfoSource, WcvpSource, Path]]:
    wfo, wcvp = _build_sources(tmp_path)
    app.dependency_overrides[identities_api.wfo_source_dependency] = lambda: wfo
    app.dependency_overrides[identities_api.wcvp_v16_source_dependency] = lambda: wcvp
    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: wfo
    app.dependency_overrides[taxonomy_api.wcvp_source_dependency] = lambda: wcvp
    try:
        yield wfo, wcvp, tmp_path
    finally:
        for dep in (
            identities_api.wfo_source_dependency,
            identities_api.wcvp_v16_source_dependency,
            taxonomy_api.source_dependency,
            taxonomy_api.wcvp_source_dependency,
        ):
            app.dependency_overrides.pop(dep, None)


def _create_identity(
    client: Any, csrf: str, scientific_name: str, cultivar_name: str | None = None
) -> dict[str, Any]:
    body: dict[str, Any] = {"scientific_name": scientific_name}
    if cultivar_name is not None:
        body["cultivar_name"] = cultivar_name
    resp = request(
        client,
        "POST",
        "/api/v1/botanical-identities",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
        json=body,
    )
    assert resp.status_code == 201, resp.text
    return cast(dict[str, Any], resp.json())


def _sources_by_key(client: Any, identity_id: str) -> dict[str, dict[str, Any]]:
    resp = client.get(f"/api/v1/botanical-identities/{identity_id}/enrichment-sources")
    assert resp.status_code == 200, resp.text
    return {item["key"]: item for item in resp.json()["sources"]}


def test_unplaced_wfo_falls_back_to_kew_across_all_paths_and_later_wfo_placement(
    authenticated_browser: tuple[Any, str],
    database_connection: Connection,
    unplaced_sources: tuple[WfoSource, WcvpSource, Path],
) -> None:
    cookie, csrf = authenticated_browser
    client = _Browser(cookie)
    _wfo, _wcvp, tmp_path = unplaced_sources

    # 1) Create identity: unplaced WFO + Kew accepted -> Kew linked, native range & origin filled.
    plain = _create_identity(client, csrf, "Persicaria odorata")
    plain_id = plain["id"]
    assert plain["needs_enrichment_review"] is False

    states = _sources_by_key(client, plain_id)
    assert states["wfo"]["status"] == "not_found"
    assert states["wfo"]["reason_code"] == "wfo_status_unplaced"
    assert states["wfo"]["reason"] == WFO_UNPLACED_KEW_USED_REASON
    assert states["wcvp"]["status"] == "linked"

    # Needs review list must NOT contain the unplaced WFO item.
    review_resp = client.get("/api/v1/enrichment/review")
    assert review_resp.status_code == 200
    assert [i for i in review_resp.json() if i["identity_id"] == plain_id] == []

    # Enrichment identities list also computes dynamic WFO reason.
    list_resp = client.get("/api/v1/enrichment/identities?q=Persicaria%20odorata")
    assert list_resp.status_code == 200
    row = next(r for r in list_resp.json() if r["id"] == plain_id)
    assert row["sources"]["wfo"]["status"] == "not_found"
    assert row["sources"]["wfo"]["reason"] == WFO_UNPLACED_KEW_USED_REASON
    assert row["sources"]["wcvp"]["status"] == "linked"

    with Session(database_connection) as session:
        assert session.get(WfoLink, UUID(plain_id)) is None
        wcvp_link = session.get(WcvpLink, UUID(plain_id))
        assert wcvp_link is not None
        assert wcvp_link.external_id == "9001"
        ranges = list(
            session.scalars(
                select(BotanicalProfileNativeRange.geographic_place_id).where(
                    BotanicalProfileNativeRange.botanical_profile_id == UUID(plain_id)
                )
            )
        )
        assert len(ranges) == 1
        profile = session.get(BotanicalProfile, UUID(plain_id))
        assert profile is not None
        assert profile.origin_distribution == "Vietnam"

    # Second run (Refresh all sources) changes nothing.
    refresh_resp = request(
        client,
        "POST",
        f"/api/v1/botanical-identities/{plain_id}/enrichment-sources/refresh",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
    )
    assert refresh_resp.status_code == 200
    refreshed = {item["key"]: item for item in refresh_resp.json()["sources"]}
    assert refreshed["wfo"]["status"] == "not_found"
    assert refreshed["wcvp"]["status"] == "linked"

    # Recheck all sees the already-linked Kew identity as ok (not review, not double-counted).
    recheck_prev = request(
        client,
        "POST",
        "/api/v1/taxonomy/recheck/preview",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
        json={"scope": "all", "identity_ids": [plain_id]},
    )
    assert recheck_prev.status_code == 200
    prev_data = recheck_prev.json()
    assert prev_data["counts"]["total"] == 1
    assert prev_data["counts"]["ok"] == 1
    assert prev_data["counts"]["review"] == 0
    assert prev_data["actions"] == []

    # 2) Cultivar of unplaced WFO species -> links Kew species 9001.
    cultivar = _create_identity(client, csrf, "Persicaria odorata", "Red")
    cv_states = _sources_by_key(client, cultivar["id"])
    assert cv_states["wfo"]["status"] == "not_found"
    assert cv_states["wfo"]["reason_code"] == "wfo_status_unplaced"
    assert cv_states["wcvp"]["status"] == "linked"

    # 3) Kew synonyms and homonyms retain the same reason on create and Recheck all.
    syn = _create_identity(client, csrf, "Persicaria synsyn")
    hom = _create_identity(client, csrf, "Persicaria homhom")
    syn_states = _sources_by_key(client, syn["id"])
    hom_states = _sources_by_key(client, hom["id"])
    assert syn_states["wfo"]["status"] == "not_found"
    assert syn_states["wfo"]["reason"] == WFO_UNPLACED_NO_LINK_REASON
    assert syn_states["wcvp"]["status"] == "needs_review"
    assert syn_states["wcvp"]["reason_code"] == "wcvp_synonym_ineligible"
    # Retrying Kew alone must retire the old WFO task even when Kew cannot link.
    with Session(database_connection) as session:
        record_state(
            session, UUID(syn["id"]), "wfo", SourceResult("needs_review", "wfo_status_unplaced")
        )
        session.commit()
    retried = client.send(
        "POST",
        f"/api/v1/botanical-identities/{syn['id']}/enrichment-sources/wcvp/retry",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
    )
    assert retried.status_code == 200
    after = _sources_by_key(client, syn["id"])
    assert after["wfo"]["status"] == "not_found"
    assert after["wfo"]["reason_code"] == "wfo_status_unplaced"
    assert after["wcvp"]["reason_code"] == "wcvp_synonym_ineligible"
    assert not any(
        row["identity_id"] == syn["id"] and row["source_key"] == "wfo"
        for row in client.get("/api/v1/enrichment/review").json()
    )
    assert hom_states["wcvp"]["status"] == "needs_review"
    assert hom_states["wcvp"]["reason_code"] == "wcvp_homonym_ambiguity"

    recheck_rev = request(
        client,
        "POST",
        "/api/v1/taxonomy/recheck/preview",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
        json={"scope": "all", "identity_ids": [syn["id"], hom["id"]]},
    )
    assert recheck_rev.status_code == 200
    rev_map = {
        item["identity_id"]: item["reason_code"] for item in recheck_rev.json()["review_items"]
    }
    assert rev_map == {
        syn["id"]: "wcvp_synonym_ineligible",
        hom["id"]: "wcvp_homonym_ambiguity",
    }

    # 4) Later WFO placement links WFO and keeps Kew and the range.
    placed_wfo, _ = _build_sources(tmp_path, place_unplaced_ok=True)
    app.dependency_overrides[identities_api.wfo_source_dependency] = lambda: placed_wfo
    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: placed_wfo

    later_refresh = request(
        client,
        "POST",
        f"/api/v1/botanical-identities/{plain_id}/enrichment-sources/refresh",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
    )
    assert later_refresh.status_code == 200
    later_states = {item["key"]: item for item in later_refresh.json()["sources"]}
    assert later_states["wfo"]["status"] == "linked"
    assert later_states["wcvp"]["status"] == "linked"
    with Session(database_connection) as session:
        wfo_link = session.get(WfoLink, UUID(plain_id))
        wcvp_link = session.get(WcvpLink, UUID(plain_id))
        assert wfo_link is not None
        assert wfo_link.external_id == UNPLACED_OK
        assert wcvp_link is not None
        assert wcvp_link.external_id == "9001"
        ranges_after = list(
            session.scalars(
                select(BotanicalProfileNativeRange.geographic_place_id).where(
                    BotanicalProfileNativeRange.botanical_profile_id == UUID(plain_id)
                )
            )
        )
        assert len(ranges_after) == 1


def test_unplaced_wfo_respects_gbif_conflict_exclusions_manual_kew_and_owner_range(
    authenticated_browser: tuple[Any, str],
    database_connection: Connection,
    unplaced_sources: tuple[WfoSource, WcvpSource, Path],
) -> None:
    cookie, csrf = authenticated_browser
    client = _Browser(cookie)
    _wfo, wcvp, _tmp_path = unplaced_sources

    # 1) Disable WCVP -> create identity -> Kew is not used, WFO says nothing to link.
    disable_wcvp = request(
        client,
        "PUT",
        "/api/v1/enrichment-sources/wcvp",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
        json={"enabled": False},
    )
    assert disable_wcvp.status_code == 200

    ident = _create_identity(client, csrf, "Persicaria odorata")
    ident_id = ident["id"]
    states = _sources_by_key(client, ident_id)
    assert states["wfo"]["status"] == "not_found"
    assert states["wfo"]["reason"] == WFO_UNPLACED_NO_LINK_REASON
    assert states["wcvp"]["status"] is None

    # Owner records their own native range (Italy) before enabling WCVP.
    with Session(database_connection) as session:
        italy = session.scalar(select(GeographicPlace).where(GeographicPlace.source_code == "IT"))
        assert italy is not None
        session.add(BotanicalProfile(botanical_identity_id=UUID(ident_id)))
        session.flush()
        session.add(
            BotanicalProfileNativeRange(
                botanical_profile_id=UUID(ident_id), geographic_place_id=italy.id
            )
        )
        session.commit()
        italy_id = italy.id

    # Re-enable WCVP and test Retry on wcvp -> links Kew, preserves owner's native range!
    enable_wcvp = request(
        client,
        "PUT",
        "/api/v1/enrichment-sources/wcvp",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
        json={"enabled": True},
    )
    assert enable_wcvp.status_code == 200

    retry_wcvp = request(
        client,
        "POST",
        f"/api/v1/botanical-identities/{ident_id}/enrichment-sources/wcvp/retry",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
    )
    assert retry_wcvp.status_code == 200
    after_retry = {item["key"]: item for item in retry_wcvp.json()["sources"]}
    assert after_retry["wcvp"]["status"] == "linked"
    assert after_retry["wfo"]["reason"] == WFO_UNPLACED_KEW_USED_REASON

    with Session(database_connection) as session:
        recorded = list(
            session.scalars(
                select(BotanicalProfileNativeRange.geographic_place_id).where(
                    BotanicalProfileNativeRange.botanical_profile_id == UUID(ident_id)
                )
            )
        )
        assert recorded == [italy_id]

    # 2) GBIF conflict stops automatic Kew link on Retry and Recheck all.
    conflict_ident = _create_identity(client, csrf, "Persicaria odorata", "Conflict")
    cid = UUID(conflict_ident["id"])
    with Session(database_connection) as session:
        # Remove the WcvpLink created on POST and insert a conflicting GBIF link.
        existing = session.get(WcvpLink, cid)
        if existing is not None:
            session.delete(existing)
        session.add(
            ExternalTaxonLink(
                botanical_identity_id=cid,
                provider="gbif",
                external_id="999999",
                scientific_name="Other genus",
                accepted_name="Other genus",
                taxonomic_status="ACCEPTED",
                identity_scientific_name="Persicaria odorata",
                last_refreshed_at=datetime.now(UTC),
                last_refresh_attempt_at=datetime.now(UTC),
            )
        )
        session.commit()

    retry_conflict = request(
        client,
        "POST",
        f"/api/v1/botanical-identities/{cid}/enrichment-sources/wcvp/retry",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
    )
    assert retry_conflict.status_code == 200
    c_states = {item["key"]: item for item in retry_conflict.json()["sources"]}
    assert c_states["wcvp"]["status"] == "needs_review"
    assert c_states["wcvp"]["reason_code"] == "existing_gbif_conflict"

    # 3) Manual Kew link without WFO is valid and never answers taxonomy_link_missing.
    manual_ident = _create_identity(client, csrf, "Manual Kew")
    mid = UUID(manual_ident["id"])
    m_before = _sources_by_key(client, str(mid))
    assert m_before["wfo"]["status"] == "not_found"
    assert m_before["wfo"]["reason_code"] == "no_match_found"
    assert m_before["wcvp"]["reason_code"] == "taxonomy_link_missing"

    with Session(database_connection) as session:
        range_service.confirm_link(session, mid, "9005", wcvp.metadata().checksum, wcvp)
        session.commit()

    retry_manual = request(
        client,
        "POST",
        f"/api/v1/botanical-identities/{mid}/enrichment-sources/wcvp/retry",
        headers={"Origin": ORIGIN, "X-CSRF-Token": csrf},
    )
    assert retry_manual.status_code == 200
    m_after = {item["key"]: item for item in retry_manual.json()["sources"]}
    assert m_after["wcvp"]["status"] == "linked"
    with Session(database_connection) as session:
        assert session.get(WfoLink, mid) is None
        m_ranges = list(
            session.scalars(
                select(BotanicalProfileNativeRange.geographic_place_id).where(
                    BotanicalProfileNativeRange.botanical_profile_id == mid
                )
            )
        )
        assert len(m_ranges) == 1


def test_apply_unplaced_preview_replaces_legacy_review_and_honours_switches(
    authenticated_browser: tuple[Any, str],
    database_connection: Connection,
    unplaced_sources: tuple[WfoSource, WcvpSource, Path],
) -> None:
    cookie, csrf = authenticated_browser
    client = _Browser(cookie)
    headers = {"Origin": ORIGIN, "X-CSRF-Token": csrf}
    switch = "/api/v1/enrichment-sources/wcvp"
    assert client.send("PUT", switch, headers=headers, json={"enabled": False}).status_code == 200
    ident = _create_identity(client, csrf, "Persicaria odorata")["id"]
    with Session(database_connection) as session:
        record_state(
            session, UUID(ident), "wfo", SourceResult("needs_review", "wfo_status_unplaced")
        )
        record_state(
            session, UUID(ident), "wcvp", SourceResult("not_found", "taxonomy_link_missing")
        )
        session.commit()
    assert client.send("PUT", switch, headers=headers, json={"enabled": True}).status_code == 200

    def preview() -> dict[str, Any]:
        response = client.send(
            "POST",
            "/api/v1/taxonomy/recheck/preview",
            headers=headers,
            json={"scope": "all", "identity_ids": [ident]},
        )
        assert response.status_code == 200
        return cast(dict[str, Any], response.json())

    data = preview()
    assert data["counts"]["wcvp"] == 1
    payload = {
        "confirmation_token": data["confirmation_token"],
        "actions": data["actions"],
        "outcomes": ["wcvp"],
    }
    apply_path = "/api/v1/taxonomy/recheck/apply"
    assert client.send("PUT", switch, headers=headers, json={"enabled": False}).status_code == 200
    refused = client.send("POST", apply_path, headers=headers, json=payload)
    assert refused.status_code == 200
    assert refused.json()["skipped_changed"] == 1
    with Session(database_connection) as session:
        assert session.get(WcvpLink, UUID(ident)) is None
    assert client.send("PUT", switch, headers=headers, json={"enabled": True}).status_code == 200
    # A GBIF lookup can finish after preview without changing the identity timestamp.
    with Session(database_connection) as session:
        gbif = ExternalTaxonLink(
            botanical_identity_id=UUID(ident),
            provider="gbif",
            external_id="98991",
            scientific_name="Other genus",
            accepted_name="Other genus",
            taxonomic_status="ACCEPTED",
            identity_scientific_name="Persicaria odorata",
            last_refreshed_at=datetime.now(UTC),
            last_refresh_attempt_at=datetime.now(UTC),
        )
        session.add(gbif)
        session.commit()
        changed = client.send("POST", apply_path, headers=headers, json=payload)
        assert changed.status_code == 200
        assert changed.json()["skipped_changed"] == 1
        assert session.get(WcvpLink, UUID(ident)) is None
        session.delete(gbif)
        session.commit()

    applied = client.send("POST", apply_path, headers=headers, json=payload)
    assert applied.status_code == 200
    assert applied.json()["applied"] == 1
    states = _sources_by_key(client, ident)
    assert states["wfo"]["status"] == "not_found"
    assert states["wfo"]["reason_code"] == "wfo_status_unplaced"
    assert states["wfo"]["reason"] == WFO_UNPLACED_KEW_USED_REASON
    assert states["wcvp"]["status"] == "linked"
    assert states["wcvp"]["reason_code"] != "taxonomy_link_missing"
    assert all(
        row["identity_id"] != ident for row in client.get("/api/v1/enrichment/review").json()
    )
    rows = client.get("/api/v1/enrichment/identities?q=Persicaria%20odorata").json()
    row = next(item for item in rows if item["id"] == ident)
    assert row["sources"]["wfo"]["status"] == "not_found"
    assert row["sources"]["wcvp"]["status"] == "linked"
    assert preview()["actions"] == []
