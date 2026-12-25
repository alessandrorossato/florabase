"""PostgreSQL integration tests for ENRICHMENT-008."""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import pytest
from sqlalchemy import Connection, select
from sqlalchemy.orm import Session

from florabase.botanical_identities import api as identities_api
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_profiles.model import BotanicalProfileFieldApplication
from florabase.enrichment_sources import api as enrichment_api
from florabase.enrichment_sources import service as enrichment_service
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.state import SourceResult, record_state
from florabase.main import app
from florabase.native_range_enrichment import service as range_service
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.snapshot import NAMES_FIELDS
from florabase.native_range_enrichment.snapshot import build_index as build_wcvp_index
from florabase.native_range_enrichment.source import DEFAULT_VERSION, SourceMetadata, WcvpSource
from florabase.taxonomy import api as taxonomy_api
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource

from .test_supplier_api import ORIGIN, request
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration

FAMILY = "wfo-4000008001"
GENUS = "wfo-4000008002"
SP_OKRA = "wfo-0000008001"
SP_PICK = "wfo-0000008002"
HOMONYM_A = "wfo-0000008003"
HOMONYM_B = "wfo-0000008004"


def _build_sources(tmp_path: Path) -> tuple[WfoSource, WcvpSource]:
    taxa = [
        (ROOT, "Plantae", "", "kingdom", CODE),
        (FAMILY, "Malvaceae", "Juss.", "family", ROOT),
        (GENUS, "Abelmoschus", "Medik.", "genus", FAMILY),
        (SP_OKRA, "Abelmoschus esculentus", "L.", "species", GENUS),
        (SP_PICK, "Abelmoschus moschatus", "Medik.", "species", GENUS),
        (HOMONYM_A, "Abelmoschus dubius", "Medik.", "species", GENUS),
        (HOMONYM_B, "Abelmoschus dubius", "Moench", "species", GENUS),
    ]
    names = [
        {"ID": ident, "scientificName": name, "authorship": author, "rank": rank}
        for ident, name, author, rank, _parent in taxa
    ]
    concepts = [
        {"ID": ident, "nameID": ident, "parentID": parent}
        for ident, _name, _author, _rank, parent in taxa
    ]
    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(wfo_path, names, concepts, [], WfoMetadata(retrieved_at="2026-12-20T00:00:00Z"))
    wcvp_rows = [
        dict.fromkeys(NAMES_FIELDS, "")
        | {
            "plant_name_id": "8001",
            "taxon_rank": "Species",
            "taxon_status": "Accepted",
            "taxon_name": "Abelmoschus esculentus",
            "taxon_authors": "L.",
            "accepted_plant_name_id": "8001",
            "powo_id": "powo-8001",
            "geographic_area": "Tropical Asia",
            "reviewed": "Y",
        },
        dict.fromkeys(NAMES_FIELDS, "")
        | {
            "plant_name_id": "8002",
            "taxon_rank": "Species",
            "taxon_status": "Accepted",
            "taxon_name": "Abelmoschus moschatus",
            "taxon_authors": "Medik.",
            "accepted_plant_name_id": "8002",
            "powo_id": "powo-8002",
            "geographic_area": "Tropical Asia",
            "reviewed": "Y",
        },
    ]
    wcvp_path = tmp_path / "wcvp_v16.sqlite"
    build_wcvp_index(
        wcvp_path,
        wcvp_rows,
        [],
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-12-20T00:00:00Z"),
    )
    return WfoSource(wfo_path), WcvpSource(wcvp_path, DEFAULT_VERSION, require_seal=False)


def _mock_gbif_transport() -> httpx.MockTransport:
    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.host == "api.gbif.org" and req.url.path == "/v2/species/match":
            query = req.url.params.get("scientificName", "")
            if "Abelmoschus esculentus" in query:
                return httpx.Response(
                    200,
                    content=json.dumps(
                        {
                            "usage": {
                                "key": "3152707",
                                "name": "Abelmoschus esculentus (L.) Moench",
                                "canonicalName": "Abelmoschus esculentus",
                                "rank": "SPECIES",
                                "status": "ACCEPTED",
                            },
                            "classification": [{"rank": "KINGDOM", "name": "Plantae"}],
                            "diagnostics": {"matchType": "EXACT", "confidence": 99},
                        }
                    ).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                )
            if "Abelmoschus moschatus" in query:
                return httpx.Response(
                    200,
                    content=json.dumps(
                        {
                            "usage": {
                                "key": "3152708",
                                "name": "Abelmoschus moschatus Medik.",
                                "canonicalName": "Abelmoschus moschatus",
                                "rank": "SPECIES",
                                "status": "ACCEPTED",
                            },
                            "classification": [{"rank": "KINGDOM", "name": "Plantae"}],
                            "diagnostics": {"matchType": "EXACT", "confidence": 99},
                        }
                    ).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                )
        if req.url.host == "api.gbif.org" and req.url.path == "/v1/occurrence/search":
            return httpx.Response(
                200,
                content=json.dumps({"count": 42}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
        if req.url.host == "www.wikidata.org":
            return httpx.Response(
                200,
                content=json.dumps({"query": {"search": []}}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
        return httpx.Response(404)

    return httpx.MockTransport(handler)


@pytest.fixture
def enrichment_env(
    tmp_path: Path, database_connection: Connection
) -> Iterator[
    tuple[WfoSource, WcvpSource, enrichment_service.SessionFactory, httpx.AsyncBaseTransport]
]:
    wfo, wcvp = _build_sources(tmp_path)
    transport = _mock_gbif_transport()

    @contextmanager
    def bg_session() -> Iterator[Session]:
        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
            try:
                yield session
                session.commit()
            except Exception:
                session.rollback()
                raise

    overrides: dict[Callable[..., Any], Callable[..., Any]] = {
        identities_api.wfo_source_dependency: lambda: wfo,
        identities_api.wcvp_v16_source_dependency: lambda: wcvp,
        taxonomy_api.source_dependency: lambda: wfo,
        taxonomy_api.wcvp_source_dependency: lambda: wcvp,
        enrichment_api.online_transport_dependency: lambda: transport,
        enrichment_api.background_session_factory_dependency: lambda: bg_session,
        enrichment_api.request_delay_dependency: lambda: 0.0,
    }
    previous = {k: app.dependency_overrides.get(k) for k in overrides}
    app.dependency_overrides.update(overrides)
    try:
        yield wfo, wcvp, bg_session, transport
    finally:
        enrichment_service.wait_for_online_worker_idle()
        for k, prev in previous.items():
            if prev is None:
                app.dependency_overrides.pop(k, None)
            else:
                app.dependency_overrides[k] = prev


def _auth_headers(authenticated_browser: tuple[str, str]) -> tuple[dict[str, str], dict[str, str]]:
    cookie, csrf = authenticated_browser
    read = {"cookie": cookie, "origin": ORIGIN}
    write = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}
    return read, write


def test_abelmoschus_end_to_end_diagnose_split_save_and_link_without_recreation(
    authenticated_browser: tuple[str, str],
    enrichment_env: tuple[
        WfoSource, WcvpSource, enrichment_service.SessionFactory, httpx.AsyncBaseTransport
    ],
    database_connection: Connection,
) -> None:
    """User case: 'Abelmoschus esculentus L. \\'Okra Burgundy\\'' links after in-place split."""
    read, write = _auth_headers(authenticated_browser)
    _wfo, _wcvp, _bg, _transport = enrichment_env

    status, _, _ = request(
        "PUT", "/api/v1/enrichment-sources/online", body={"enabled": True}, headers=write
    )
    assert status == 200

    # 1. Create the legacy-formatted identity
    status, _, created = request(
        "POST",
        "/api/v1/botanical-identities",
        body={"scientific_name": "Abelmoschus esculentus L. 'Okra Burgundy'"},
        headers=write,
    )
    assert status == 201, created
    identity_id = str(created["id"])
    enrichment_service.wait_for_online_worker_idle()

    status, _, before = request(
        "GET", f"/api/v1/botanical-identities/{identity_id}/enrichment-sources", headers=read
    )
    assert status == 200
    before_by_key = {item["key"]: item for item in before["sources"]}
    assert before_by_key["wfo"]["status"] != "linked"
    assert before_by_key["wcvp"]["reason_code"] == "taxonomy_link_missing"
    assert before_by_key["gbif"]["reason_code"] == "name_mismatch"

    # 2. Owner requests diagnostics and receives the deterministic name split suggestion
    status, _, diag = request(
        "GET",
        f"/api/v1/botanical-identities/{identity_id}/enrichment-sources/diagnostics",
        headers=read,
    )
    assert status == 200
    suggestion = diag["name_diagnosis"]["suggestion"]
    assert suggestion == {
        "scientific_name": "Abelmoschus esculentus",
        "authorship": "L.",
        "cultivar_name": "Okra Burgundy",
    }
    diag_by_key = {item["key"]: item for item in diag["sources"]}
    assert diag_by_key["wfo"]["matcher_input"] == "Abelmoschus esculentus"
    assert any(
        c["scientific_name"] == "Abelmoschus esculentus"
        for c in diag_by_key["wfo"]["top_candidates"]
    )

    # 3. Save suggested split via PUT (no re-creation) -> Q3 re-runs local + schedules online
    status, _, updated = request(
        "PUT",
        f"/api/v1/botanical-identities/{identity_id}",
        body={
            "scientific_name": suggestion["scientific_name"],
            "authorship": suggestion["authorship"],
            "cultivar_name": suggestion["cultivar_name"],
        },
        headers=write,
    )
    assert status == 200, updated
    enrichment_service.wait_for_online_worker_idle()

    status, _, after = request(
        "GET", f"/api/v1/botanical-identities/{identity_id}/enrichment-sources", headers=read
    )
    assert status == 200
    after_by_key = {item["key"]: item for item in after["sources"]}
    assert after_by_key["wfo"]["status"] == "linked"
    assert after_by_key["wcvp"]["status"] == "linked"
    assert after_by_key["gbif"]["status"] == "linked"

    # 4. Q4: Non-name edit (common_name -> bumps updated_at) keeps WcvpLink non-stale
    status, _, _ = request(
        "PUT",
        f"/api/v1/botanical-identities/{identity_id}",
        body={
            "scientific_name": "Abelmoschus esculentus",
            "cultivar_name": "Okra Burgundy",
            "common_name": "Burgundy Okra",
        },
        headers=write,
    )
    assert status == 200
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        wcvp_link = session.get(WcvpLink, UUID(identity_id))
        ident = session.get(BotanicalIdentity, UUID(identity_id))
        assert wcvp_link is not None
        assert ident is not None
        assert range_service.link_response(wcvp_link, ident).stale is False


def test_retry_endpoint_and_manual_wfo_confirm_cascade(
    authenticated_browser: tuple[str, str],
    enrichment_env: tuple[
        WfoSource, WcvpSource, enrichment_service.SessionFactory, httpx.AsyncBaseTransport
    ],
    database_connection: Connection,
) -> None:
    """Q1: WFO retry and manual WFO confirm cascade WCVP + online; disabled/excluded -> 409."""
    read, write = _auth_headers(authenticated_browser)
    wfo, _wcvp, _bg, _transport = enrichment_env

    request("PUT", "/api/v1/enrichment-sources/online", body={"enabled": True}, headers=write)

    status, _, created = request(
        "POST",
        "/api/v1/botanical-identities",
        body={"scientific_name": "Abelmoschus moschatus"},
        headers=write,
    )
    assert status == 201
    identity_id = str(created["id"])
    enrichment_service.wait_for_online_worker_idle()

    # Exclude wfo -> retry must return 409
    status, _, _ = request(
        "PUT",
        f"/api/v1/botanical-identities/{identity_id}/enrichment-sources/wfo",
        body={"excluded": True},
        headers=write,
    )
    assert status == 200
    status, _, blocked = request(
        "POST",
        f"/api/v1/botanical-identities/{identity_id}/enrichment-sources/wfo/retry",
        headers=write,
    )
    assert status == 409
    assert blocked["detail"]["code"] == "enrichment_source_excluded"

    # Un-exclude wfo, clear links, and verify retry cascades to WCVP + online
    request(
        "PUT",
        f"/api/v1/botanical-identities/{identity_id}/enrichment-sources/wfo",
        body={"excluded": False},
        headers=write,
    )
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        for model in (WcvpLink, WfoLink):
            row = session.get(model, UUID(identity_id))
            if row is not None:
                session.delete(row)
        record_state(session, UUID(identity_id), "wfo", SourceResult("unavailable", "preparing"))
        record_state(
            session, UUID(identity_id), "wcvp", SourceResult("not_found", "taxonomy_link_missing")
        )
        session.commit()

    status, _, retried = request(
        "POST",
        f"/api/v1/botanical-identities/{identity_id}/enrichment-sources/wfo/retry",
        headers=write,
    )
    assert status == 200
    enrichment_service.wait_for_online_worker_idle()
    by_key = {item["key"]: item for item in retried["sources"]}
    assert by_key["wfo"]["status"] == "linked"
    assert by_key["wcvp"]["status"] == "linked"

    # Manual WFO confirmation also cascades WCVP
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        for model in (WcvpLink, WfoLink):
            row = session.get(model, UUID(identity_id))
            if row is not None:
                session.delete(row)
        record_state(
            session, UUID(identity_id), "wcvp", SourceResult("not_found", "taxonomy_link_missing")
        )
        session.commit()

    status, _, ident_body = request(
        "GET", f"/api/v1/botanical-identities/{identity_id}", headers=read
    )
    assert status == 200
    status, _, _ = request(
        "PUT",
        f"/api/v1/botanical-identities/{identity_id}/taxonomy/link",
        body={
            "source_taxon_id": SP_PICK,
            "checksum": wfo.metadata().checksum,
            "expected_version": None,
            "identity_updated_at": ident_body["updated_at"],
        },
        headers=write,
    )
    assert status == 200
    enrichment_service.wait_for_online_worker_idle()
    status, _, after_confirm = request(
        "GET", f"/api/v1/botanical-identities/{identity_id}/enrichment-sources", headers=read
    )
    assert status == 200
    confirm_by_key = {item["key"]: item for item in after_confirm["sources"]}
    assert confirm_by_key["wfo"]["status"] == "linked"
    assert confirm_by_key["wcvp"]["status"] == "linked"


def test_dataset_ready_auto_rerun_uses_system_actor_with_null_audit_user(
    authenticated_browser: tuple[str, str],
    enrichment_env: tuple[
        WfoSource, WcvpSource, enrichment_service.SessionFactory, httpx.AsyncBaseTransport
    ],
    database_connection: Connection,
) -> None:
    """Q2: dataset-ready re-run uses actor=None (user_id=None), cascades online, skips excluded."""
    _read, write = _auth_headers(authenticated_browser)
    wfo, wcvp, bg_session, transport = enrichment_env

    # Disable wfo and wcvp during create so no profile application is written yet
    request("PUT", "/api/v1/enrichment-sources/wfo", body={"enabled": False}, headers=write)
    request("PUT", "/api/v1/enrichment-sources/wcvp", body={"enabled": False}, headers=write)

    _, _, c1 = request(
        "POST",
        "/api/v1/botanical-identities",
        body={"scientific_name": "Abelmoschus esculentus"},
        headers=write,
    )
    _, _, c2 = request(
        "POST",
        "/api/v1/botanical-identities",
        body={"scientific_name": "Abelmoschus moschatus"},
        headers=write,
    )
    id1 = UUID(str(c1["id"]))
    id2 = UUID(str(c2["id"]))

    # Re-enable wfo, wcvp, and online enrichment, then seed unavailable rows; exclude id2
    request("PUT", "/api/v1/enrichment-sources/wfo", body={"enabled": True}, headers=write)
    request("PUT", "/api/v1/enrichment-sources/wcvp", body={"enabled": True}, headers=write)
    request("PUT", "/api/v1/enrichment-sources/online", body={"enabled": True}, headers=write)

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        for ident_id in (id1, id2):
            record_state(session, ident_id, "wfo", SourceResult("unavailable", "preparing"))
            record_state(session, ident_id, "wcvp", SourceResult("unavailable", "dataset_missing"))
        state2 = session.get(EnrichmentSourceState, (id2, "wfo"))
        assert state2 is not None
        state2.excluded = True
        session.commit()

    processed = enrichment_service.rerun_unavailable_for_dataset(
        "wfo",
        bg_session,
        wfo,
        wcvp,
        online_transport=transport,
        request_delay_seconds=0.0,
    )
    assert processed == 1
    enrichment_service.wait_for_online_worker_idle()

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        s1_wfo = session.get(EnrichmentSourceState, (id1, "wfo"))
        s1_wcvp = session.get(EnrichmentSourceState, (id1, "wcvp"))
        s1_gbif = session.get(EnrichmentSourceState, (id1, "gbif"))
        s2_wfo = session.get(EnrichmentSourceState, (id2, "wfo"))
        assert s1_wfo is not None
        assert s1_wfo.status == "linked"
        assert s1_wcvp is not None
        assert s1_wcvp.status == "linked"
        assert s1_gbif is not None
        assert s1_gbif.status == "linked"
        assert s2_wfo is not None
        assert s2_wfo.status == "unavailable"
        # Verify BotanicalProfileFieldApplication was written with NULL applied_by_user_id (Q2)
        apps = list(
            session.scalars(
                select(BotanicalProfileFieldApplication).where(
                    BotanicalProfileFieldApplication.botanical_identity_id == id1
                )
            )
        )
        assert len(apps) == 1
        assert apps[0].applied_by_user_id is None


def test_the_name_picked_for_a_new_species_is_linked_after_it_is_saved(
    authenticated_browser: tuple[str, str],
    enrichment_env: tuple[
        WfoSource, WcvpSource, enrichment_service.SessionFactory, httpx.AsyncBaseTransport
    ],
) -> None:
    """The requests of Record, Add species: save, read the link, confirm the name picked."""
    read, write = _auth_headers(authenticated_browser)
    wfo = enrichment_env[0]

    def create(name: str) -> tuple[dict[str, Any], dict[str, Any]]:
        status, _, created = request(
            "POST", "/api/v1/botanical-identities", body={"scientific_name": name}, headers=write
        )
        assert status == 201, created
        status, _, taxonomy = request(
            "GET", f"/api/v1/botanical-identities/{created['id']}/taxonomy", headers=read
        )
        assert status == 200
        assert taxonomy["source"]["checksum"] == wfo.metadata().checksum
        return created, taxonomy

    def confirm(created: dict[str, Any], taxon: str, version: str | None) -> int:
        status, _, _ = request(
            "PUT",
            f"/api/v1/botanical-identities/{created['id']}/taxonomy/link",
            body={
                "source_taxon_id": taxon,
                "checksum": wfo.metadata().checksum,
                "expected_version": version,
                "identity_updated_at": created["updated_at"],
            },
            headers=write,
        )
        return status

    # A certain match is linked while the species is saved, so a first link is refused.
    created, taxonomy = create("Abelmoschus esculentus")
    link = taxonomy["link"]
    assert link["evidence"]["taxon"]["source_taxon_id"] == SP_OKRA
    assert confirm(created, SP_OKRA, None) == 409
    # The name picked wins over the one found.
    assert confirm(created, SP_PICK, link["version"]) == 200

    # Two names spelled alike: nothing is linked until the owner's pick is sent. Recheck cannot
    # decide either and asks for a review.
    created, taxonomy = create("Abelmoschus dubius")
    assert taxonomy["link"] is None
    status, _, preview = request(
        "POST",
        "/api/v1/taxonomy/recheck/preview",
        body={"identity_ids": [created["id"]]},
        headers=write,
    )
    assert status == 200, preview
    assert preview["actions"] == []
    assert {hint["external_id"] for hint in preview["review_items"][0]["candidates"]} == {
        HOMONYM_A,
        HOMONYM_B,
    }
    assert confirm(created, HOMONYM_B, None) == 200
