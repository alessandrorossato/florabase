"""API contract tests for reference_catalog routes (sync handlers, errors, auth, validation)."""

import inspect
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock, patch
from uuid import uuid7

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from test_reference_catalog_browse import (
    FAM_FAGACEAE,
    GEN_QUERCUS,
    META,
    SP_QUERCUS_ALBA,
    SP_QUERCUS_ROBUR,
    SYN_QUERCUS_OLD,
    UNPLACED_QUERCUS,
    _fixture_wfo_data,
)

from florabase.auth.dependencies import (
    require_authenticated_actor,
    require_csrf,
)
from florabase.botanical_identities.service import BotanicalIdentityConflictError
from florabase.botanical_profiles.enrichment import ProfileEnrichmentConflictError
from florabase.db.session import get_database_session
from florabase.main import app
from florabase.native_range_enrichment import kew_data
from florabase.native_range_enrichment import service as enrichment_service
from florabase.native_range_enrichment.service import EnrichmentConflictError
from florabase.native_range_enrichment.snapshot import (
    NAMES_FIELDS as WCVP_NAMES_FIELDS,
)
from florabase.native_range_enrichment.snapshot import (
    build_index as build_wcvp_index,
)
from florabase.native_range_enrichment.source import (
    DEFAULT_VERSION,
    SourceMetadata,
    WcvpSource,
)
from florabase.native_range_enrichment.source import (
    SourcePreparingError as WcvpSourcePreparingError,
)
from florabase.native_range_enrichment.source import (
    SourceUnavailableError as WcvpSourceUnavailableError,
)
from florabase.reference_catalog import api as catalog_api
from florabase.reference_catalog import bulk, cache
from florabase.reference_catalog.schemas import BulkCatalogAddRequest
from florabase.taxonomy import service as taxonomy_service
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import (
    SourcePreparingError,
    SourceUnavailableError,
    WfoSource,
)


def _actor(*, owner: bool = True) -> Any:
    return SimpleNamespace(owner=owner, user_id=None, login_name="owner", display_name="Owner")


def test_catalog_endpoints_are_plain_sync_def_handlers() -> None:
    """Ruling 4: sync def endpoints run on FastAPI's threadpool without blocking the event loop."""
    for fn in (
        catalog_api.search_wfo_catalog,
        catalog_api.list_wfo_families,
        catalog_api.list_wfo_family_genera,
        catalog_api.list_wfo_genus_taxa,
        catalog_api.add_from_catalog,
    ):
        assert not inspect.iscoroutinefunction(fn)


def test_catalog_api_routes_errors_and_validation(tmp_path: Path) -> None:
    cache.clear_family_genera_cache()
    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(wfo_path, *_fixture_wfo_data(), META)
    wfo_src = WfoSource(wfo_path)
    wcvp_src = WcvpSource(tmp_path / "missing-wcvp.sqlite")
    db = MagicMock(spec=Session)
    db.execute.return_value.all.return_value = []

    app.dependency_overrides[require_authenticated_actor] = lambda: _actor(owner=True)
    app.dependency_overrides[require_csrf] = lambda: _actor(owner=True)
    app.dependency_overrides[get_database_session] = lambda: db
    app.dependency_overrides[catalog_api.wfo_source_dependency] = lambda: wfo_src
    app.dependency_overrides[catalog_api.wcvp_v16_source_dependency] = lambda: wcvp_src

    try:
        with TestClient(app) as client:
            # Search
            resp = client.get("/api/v1/reference-catalog/wfo/search", params={"q": "Quercus"})
            assert resp.status_code == 200
            body = resp.json()
            assert body["source"]["version"] == "2026-06"
            assert body["wcvp_available"] is False
            assert body["wcvp_preparing"] is False
            assert any(row["id"] == SP_QUERCUS_ROBUR for row in body["items"])

            # Invalid cursor -> 400
            bad_cur = client.get(
                "/api/v1/reference-catalog/wfo/search",
                params={"q": "Quercus", "cursor": "!!!bad!!!"},
            )
            assert bad_cur.status_code == 400
            assert bad_cur.json()["detail"]["code"] == "invalid_cursor"

            # Short query -> 422
            assert (
                client.get("/api/v1/reference-catalog/wfo/search", params={"q": "a"}).status_code
                == 422
            )

            # Families -> Genera -> Taxa
            fams = client.get("/api/v1/reference-catalog/wfo/families")
            assert fams.status_code == 200
            assert any(row["id"] == FAM_FAGACEAE for row in fams.json()["items"])

            genera = client.get(f"/api/v1/reference-catalog/wfo/families/{FAM_FAGACEAE}/genera")
            assert genera.status_code == 200
            assert any(row["id"] == GEN_QUERCUS for row in genera.json()["items"])

            missing_fam = client.get("/api/v1/reference-catalog/wfo/families/wfo-9999999999/genera")
            assert missing_fam.status_code == 404
            assert missing_fam.json()["detail"]["code"] == "catalog_taxon_not_found"

            taxa = client.get(f"/api/v1/reference-catalog/wfo/genera/{GEN_QUERCUS}/taxa")
            assert taxa.status_code == 200
            assert any(row["id"] == SP_QUERCUS_ROBUR for row in taxa.json()["items"])

            missing_gen = client.get("/api/v1/reference-catalog/wfo/genera/wfo-9999999999/taxa")
            assert missing_gen.status_code == 404

            # Bulk add validation (empty / over 200 / bad pattern)
            assert (
                client.post(
                    "/api/v1/botanical-identities/from-catalog", json={"wfo_ids": []}
                ).status_code
                == 422
            )
            assert (
                client.post(
                    "/api/v1/botanical-identities/from-catalog",
                    json={"wfo_ids": ["not-a-wfo-id"]},
                ).status_code
                == 422
            )
            assert (
                client.post(
                    "/api/v1/botanical-identities/from-catalog",
                    json={"wfo_ids": [SP_QUERCUS_ROBUR] * 201},
                ).status_code
                == 422
            )

            # Non-owner rejected on POST
            app.dependency_overrides[require_csrf] = lambda: _actor(owner=False)
            forbidden = client.post(
                "/api/v1/botanical-identities/from-catalog",
                json={"wfo_ids": [SP_QUERCUS_ROBUR]},
            )
            assert forbidden.status_code == 403

            # WFO preparing -> 503 taxonomy_preparing
            app.dependency_overrides[require_csrf] = lambda: _actor(owner=True)
            preparing_wfo = MagicMock(spec=WfoSource)
            preparing_wfo.connect.side_effect = SourcePreparingError("Preparing...")
            preparing_wfo.metadata.side_effect = SourcePreparingError("Preparing...")
            app.dependency_overrides[catalog_api.wfo_source_dependency] = lambda: preparing_wfo
            prep_resp = client.get("/api/v1/reference-catalog/wfo/search", params={"q": "Quercus"})
            assert prep_resp.status_code == 503
            assert prep_resp.json()["detail"]["code"] == "taxonomy_preparing"

            prep_post = client.post(
                "/api/v1/botanical-identities/from-catalog",
                json={"wfo_ids": [SP_QUERCUS_ROBUR]},
            )
            assert prep_post.status_code == 503
            assert prep_post.json()["detail"]["code"] == "taxonomy_preparing"

            # WFO unavailable -> 503 taxonomy_unavailable
            missing_wfo = MagicMock(spec=WfoSource)
            missing_wfo.connect.side_effect = SourceUnavailableError("Missing...")
            missing_wfo.metadata.side_effect = SourceUnavailableError("Missing...")
            app.dependency_overrides[catalog_api.wfo_source_dependency] = lambda: missing_wfo
            unavail_resp = client.get("/api/v1/reference-catalog/wfo/families")
            assert unavail_resp.status_code == 503
            assert unavail_resp.json()["detail"]["code"] == "taxonomy_unavailable"
    finally:
        app.dependency_overrides.clear()
        cast(Any, cache.clear_family_genera_cache)()


@pytest.fixture(autouse=True)
def _all_sources_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("florabase.reference_catalog.bulk.disabled_keys", lambda _db: set())


def _mock_unit_db() -> MagicMock:
    db = MagicMock(spec=Session)
    db.begin_nested.return_value.__enter__.return_value = None
    db.begin_nested.return_value.__exit__.return_value = False
    return db


def test_bulk_add_unit_paths_for_enrichment_conflicts_and_rollbacks(tmp_path: Path) -> None:
    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(wfo_path, *_fixture_wfo_data(), META)
    wfo_src = WfoSource(wfo_path)

    wcvp_path = tmp_path / "wcvp.sqlite"
    build_wcvp_index(
        wcvp_path,
        [
            dict.fromkeys(WCVP_NAMES_FIELDS, "")
            | {
                "plant_name_id": "100",
                "taxon_name": "Quercus robur",
                "taxon_authors": "L.",
                "taxon_rank": "Species",
                "taxon_status": "Accepted",
                "accepted_plant_name_id": "100",
            },
        ],
        [],
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T00:00:00Z"),
    )
    wcvp_src = WcvpSource(wcvp_path)

    now = datetime.now(UTC)
    existing_conflict_id = uuid7()
    already_linked_id = uuid7()
    created_robur_id = uuid7()
    created_alba_id = uuid7()
    place_id = uuid7()
    proposal_id = uuid7()

    db = _mock_unit_db()
    # Scalar calls correspond to Step B WfoLink lookup for each valid entry.
    db.scalar.side_effect = [None, already_linked_id, None]
    db.get.return_value = SimpleNamespace(id=existing_conflict_id, updated_at=now)

    created_robur = SimpleNamespace(id=created_robur_id, updated_at=now)
    created_alba = SimpleNamespace(id=created_alba_id, updated_at=now)

    def _create(_db: Session, payload: Any) -> Any:
        if payload.scientific_name == "Quercus robur":
            return created_robur
        return created_alba

    proposal = SimpleNamespace(
        id=proposal_id,
        choices=[SimpleNamespace(place_id=place_id, change="ADD")],
    )
    application = SimpleNamespace(added=[place_id])

    with (
        patch.object(bulk, "create_botanical_identity", side_effect=_create),
        patch.object(taxonomy_service, "confirm"),
        patch.object(enrichment_service, "confirm_link"),
        patch.object(kew_data, "sync_wcvp_kew_data"),
        patch.object(enrichment_service, "range_gap", return_value=None),
        patch.object(enrichment_service, "propose", return_value=proposal),
        patch.object(enrichment_service, "current_ids", return_value=[]),
        patch.object(enrichment_service, "apply", return_value=application),
        patch.object(bulk, "apply_wcvp_origin_distribution_if_empty", return_value="applied"),
    ):
        resp = bulk.bulk_add_from_catalog(
            db,
            BulkCatalogAddRequest(
                wfo_ids=[
                    SYN_QUERCUS_OLD,
                    SP_QUERCUS_ROBUR,
                    SP_QUERCUS_ALBA,
                    UNPLACED_QUERCUS,
                    "wfo-9999999999",
                ],
                apply_native_range=True,
            ),
            wfo_src,
            wcvp_src,
        )

    assert resp.summary.created == 1
    assert resp.summary.already_in_collection == 1
    assert resp.summary.needs_review == 1
    assert resp.summary.failed == 2
    assert resp.results[0].native_range_status == "applied"
    assert resp.results[0].origin_distribution_status == "applied"
    assert resp.results[0].applied_place_count == 1
    assert resp.results[2].wcvp_classifier_outcome == "no_match"

    # Conflict + apply EnrichmentConflictError + skipped_by_option + no_mappable_ranges
    db2 = _mock_unit_db()
    db2.scalar.return_value = None
    db2.get.return_value = SimpleNamespace(id=existing_conflict_id, updated_at=now)
    with (
        patch.object(
            bulk,
            "create_botanical_identity",
            side_effect=[
                BotanicalIdentityConflictError(existing_conflict_id),
                created_robur,
                created_robur,
                created_robur,
                RuntimeError("boom"),
            ],
        ),
        patch.object(taxonomy_service, "confirm"),
        patch.object(enrichment_service, "confirm_link"),
        patch.object(kew_data, "sync_wcvp_kew_data"),
        patch.object(enrichment_service, "range_gap", return_value=None),
        patch.object(
            enrichment_service,
            "propose",
            side_effect=[
                proposal,
                SimpleNamespace(id=proposal_id, choices=[]),
                proposal,
            ],
        ),
        patch.object(enrichment_service, "current_ids", side_effect=[[], [], [place_id]]),
        patch.object(
            enrichment_service,
            "apply",
            side_effect=EnrichmentConflictError("withdrawn"),
        ),
        patch.object(
            bulk,
            "apply_wcvp_origin_distribution_if_empty",
            side_effect=[
                "not_available",
                "skipped_non_empty",
                ProfileEnrichmentConflictError("origin stale"),
            ],
        ),
        patch.object(bulk.logger, "exception") as mock_log_exception,
    ):
        resp2 = bulk.bulk_add_from_catalog(
            db2,
            BulkCatalogAddRequest(
                wfo_ids=[SP_QUERCUS_ROBUR] * 5,
                apply_native_range=True,
            ),
            wfo_src,
            wcvp_src,
        )

    assert [r.status for r in resp2.results] == [
        "conflict",
        "created",
        "created",
        "created",
        "failed",
    ]
    assert resp2.results[0].existing_identity_id == existing_conflict_id
    assert resp2.results[1].native_range_status == "failed"
    assert resp2.results[1].origin_distribution_status == "not_available"
    assert resp2.results[2].native_range_status == "no_mappable_ranges"
    assert resp2.results[2].origin_distribution_status == "skipped_non_empty"
    assert resp2.results[3].native_range_status == "skipped_non_empty"
    assert resp2.results[3].origin_distribution_status == "failed"
    origin_log_calls = [
        call for call in mock_log_exception.call_args_list if "origin_distribution" in call.args[0]
    ]
    assert len(origin_log_calls) == 1
    assert origin_log_calls[0].args[1] == created_robur.id
    assert "Quercus" not in str(origin_log_calls[0])

    # Unexpected non-domain error in origin_distribution fill is NOT swallowed silently.
    db_bug = _mock_unit_db()
    db_bug.scalar.return_value = None
    with (
        patch.object(bulk, "create_botanical_identity", return_value=created_robur),
        patch.object(taxonomy_service, "confirm"),
        patch.object(enrichment_service, "confirm_link"),
        patch.object(kew_data, "sync_wcvp_kew_data"),
        patch.object(enrichment_service, "range_gap", return_value=None),
        patch.object(enrichment_service, "propose", return_value=proposal),
        patch.object(enrichment_service, "current_ids", return_value=[place_id]),
        patch.object(
            bulk,
            "apply_wcvp_origin_distribution_if_empty",
            side_effect=RuntimeError("unexpected bug"),
        ),
    ):
        bug_resp = bulk.bulk_add_from_catalog(
            db_bug,
            BulkCatalogAddRequest(wfo_ids=[SP_QUERCUS_ROBUR], apply_native_range=True),
            wfo_src,
            wcvp_src,
        )
    assert bug_resp.results[0].status == "failed"
    assert bug_resp.results[0].error_code == "catalog_add_failed"

    # WCVP switched off in Settings is not the same as WCVP missing.
    for disabled, outcome in (({"wcvp"}, "source_disabled"), (set(), "source_unavailable")):
        missing_wcvp = MagicMock(spec=WcvpSource)
        missing_wcvp.metadata.side_effect = WcvpSourceUnavailableError("Missing")
        db_off = _mock_unit_db()
        db_off.scalar.return_value = None
        with (
            patch.object(bulk, "disabled_keys", return_value=disabled),
            patch.object(bulk, "create_botanical_identity", return_value=created_robur),
            patch.object(taxonomy_service, "confirm"),
        ):
            off_resp = bulk.bulk_add_from_catalog(
                db_off,
                BulkCatalogAddRequest(wfo_ids=[SP_QUERCUS_ROBUR], apply_native_range=False),
                wfo_src,
                missing_wcvp,
            )
        assert off_resp.results[0].status == "created"
        assert off_resp.results[0].wcvp_classifier_outcome == outcome
        assert off_resp.results[0].wcvp_reason_codes == [outcome]

    # WCVP preparing & apply_native_range=False paths
    preparing_wcvp = MagicMock(spec=WcvpSource)
    preparing_wcvp.metadata.side_effect = WcvpSourcePreparingError("Preparing")
    db3 = _mock_unit_db()
    db3.scalar.return_value = None
    with (
        patch.object(bulk, "create_botanical_identity", return_value=created_robur),
        patch.object(taxonomy_service, "confirm"),
    ):
        prep_resp = bulk.bulk_add_from_catalog(
            db3,
            BulkCatalogAddRequest(wfo_ids=[SP_QUERCUS_ROBUR], apply_native_range=False),
            wfo_src,
            preparing_wcvp,
        )
    assert prep_resp.wcvp_available is False
    assert prep_resp.results[0].status == "created"
    assert prep_resp.results[0].wcvp_status == "preparing"
