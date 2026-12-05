"""PostgreSQL integration tests for BOTANY-003 local WCVP enrichment and field provenance."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID, uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, inspect, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from alembic import command
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.reconciliation import merge_duplicate_identity
from florabase.botanical_identities.schemas import (
    BotanicalIdentityCreate,
    DuplicateIdentityMergeWrite,
)
from florabase.botanical_identities.service import (
    BotanicalIdentityReferencedError,
    create_botanical_identity,
    delete_botanical_identity,
)
from florabase.botanical_profiles.model import (
    BotanicalProfile,
    BotanicalProfileFieldApplication,
    BotanicalProfileFieldAttribution,
)
from florabase.botanical_profiles.service import hash_profile_text
from florabase.core.config import Settings, get_settings
from florabase.data_export.registry import TABLES
from florabase.data_export.service import export_columns
from florabase.main import app
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.service import confirm_link, identity_snapshot
from florabase.native_range_enrichment.snapshot import (
    DISTRIBUTION_FIELDS,
    NAMES_FIELDS,
)
from florabase.native_range_enrichment.snapshot import (
    build_index as build_wcvp_index,
)
from florabase.native_range_enrichment.source import (
    RELEASES,
    SourceMetadata,
    WcvpSource,
    WcvpVersion,
)
from florabase.reference_catalog import bulk as catalog_bulk
from florabase.reference_catalog.schemas import BulkCatalogAddRequest
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource

from .test_botanical_profile_api import authenticated_browser as authenticated_browser
from .test_botanical_profile_api import identity_id as identity_id
from .test_botanical_profile_api import request

pytestmark = pytest.mark.integration

TEST_TS = "2026-12-05T10:00:00+00:00"
ORIGIN = "https://florabase.example"


def _wcvp_row(
    external_id: str,
    name: str,
    *,
    status: str = "Accepted",
    accepted_id: str | None = None,
    powo_id: str = "",
    geographic_area: str = "",
    lifeform_description: str = "",
    climate_description: str = "",
) -> dict[str, str]:
    return dict.fromkeys(NAMES_FIELDS, "") | {
        "plant_name_id": external_id,
        "taxon_name": name,
        "taxon_authors": "Thunb.",
        "taxon_rank": "Species",
        "taxon_status": status,
        "accepted_plant_name_id": accepted_id if accepted_id is not None else external_id,
        "powo_id": powo_id,
        "reviewed": "N",
        "geographic_area": geographic_area,
        "lifeform_description": lifeform_description,
        "climate_description": climate_description,
    }


def _wcvp_dist(plant_name_id: str, code: str = "BOL", locality_id: str = "1") -> dict[str, str]:
    return dict.fromkeys(DISTRIBUTION_FIELDS, "") | {
        "plant_locality_id": locality_id,
        "plant_name_id": plant_name_id,
        "area_code_l3": code,
        "area": "Bolivia",
        "introduced": "0",
        "extinct": "0",
        "location_doubtful": "0",
    }


def _build_fixture_wcvp(tmp_path: Path, version: WcvpVersion = "16") -> Path:
    path = tmp_path / f"wcvp-v{version}.sqlite"
    build_wcvp_index(
        path,
        [
            _wcvp_row(
                "2616153",
                "Acer palmatum",
                powo_id="927504-1",
                geographic_area="SW. Korea, C. & S. Japan",
                lifeform_description="tree",
                climate_description="temperate",
            ),
            _wcvp_row(
                "9990001",
                "Acer polymorphum",
                status="Synonym",
                accepted_id="2616153",
                powo_id="9990001-1",
            ),
            _wcvp_row(
                "2640812",
                "Annona cherimola",
                powo_id="927235-1",
                geographic_area="",
                lifeform_description="shrub or tree",
                climate_description="wet tropical",
            ),
            _wcvp_row(
                "298116",
                "Aloe vera",
                powo_id="529950-1",
                geographic_area="N. Oman (Hajar Mts.)",
                lifeform_description="succulent subshrub",
                climate_description="desert or dry shrubland",
            ),
        ],
        [_wcvp_dist("2616153", "BOL", "1"), _wcvp_dist("298116", "OMA", "2")],
        SourceMetadata.for_release(version, TEST_TS),
    )
    return path


def _settings_with_wcvp(
    base: Settings,
    *,
    v16_path: Path | None = None,
    v15_path: Path | None = None,
) -> Settings:
    return base.model_copy(
        update={
            "wcvp_v16_snapshot_path": v16_path,
            "wcvp_v16_require_seal": False,
            "wcvp_snapshot_path": v15_path,
        }
    )


def test_wcvp_enrichment_preview_apply_replace_stale_and_attribution_lifecycle(
    authenticated_browser: tuple[str, str],
    identity_id: UUID,
    tmp_path: Path,
    database_connection: Connection,
) -> None:
    cookie, csrf = authenticated_browser
    headers = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}
    v16_path = _build_fixture_wcvp(tmp_path, "16")
    wcvp_src = WcvpSource(v16_path, "16")
    previous_settings = app.dependency_overrides.get(get_settings)
    base_settings = previous_settings() if previous_settings is not None else get_settings()
    custom_settings = _settings_with_wcvp(base_settings, v16_path=v16_path)

    app.dependency_overrides[get_settings] = lambda: custom_settings
    try:
        profile_path = f"/api/v1/botanical-identities/{identity_id}/profile"
        enrichment_path = f"{profile_path}/enrichment/wcvp"
        apply_path = f"{profile_path}/enrichment/apply"

        # Unlinked identity -> linked=False, no traits or proposal.
        code, _, body = request("GET", enrichment_path, headers={"cookie": cookie})
        assert code == 200
        assert body["available"] is True
        assert body["linked"] is False
        assert body["traits"] is None
        assert body["origin_distribution"] is None

        # Confirm WCVP v16 link for Acer palmatum (2616153).
        with Session(database_connection) as db:
            confirm_link(db, identity_id, "2616153", RELEASES["16"].checksum, wcvp_src)
            db.commit()

        # Preview returns display-only traits + apply proposal for empty origin_distribution.
        code, _, preview = request("GET", enrichment_path, headers={"cookie": cookie})
        assert code == 200
        assert preview["linked"] is True
        assert preview["link_stale"] is False
        assert preview["traits"] == {
            "lifeform_description": "tree",
            "climate_description": "temperate",
        }
        assert preview["source"]["licence_label"] == "CC BY 3.0"
        assert preview["source"]["source_url"] == (
            "https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:927504-1"
        )
        od = preview["origin_distribution"]
        assert od["status"] == "available"
        assert od["action_required"] == "apply"
        assert od["current_value"] is None
        assert od["current_value_hash"] is None
        assert od["proposed_value"] == "SW. Korea, C. & S. Japan"

        # Wrong action ("replace" on empty) rejected with 409.
        bad_code, _, _ = request(
            "POST",
            apply_path,
            headers=headers,
            body={
                "field": "origin_distribution",
                "provider": "wcvp",
                "action": "replace",
                "expected_current_hash": None,
                "expected_link_version": preview["link_version"],
                "expected_source_record_id": "2616153",
                "expected_source_checksum": RELEASES["16"].checksum,
            },
        )
        assert bad_code == 409

        # Apply succeeds on empty field.
        code, _, applied = request(
            "POST",
            apply_path,
            headers=headers,
            body={
                "field": "origin_distribution",
                "provider": "wcvp",
                "action": "apply",
                "expected_current_hash": None,
                "expected_link_version": preview["link_version"],
                "expected_source_record_id": "2616153",
                "expected_source_checksum": RELEASES["16"].checksum,
            },
        )
        assert code == 200
        assert applied["profile"]["origin_distribution"] == "SW. Korea, C. & S. Japan"
        attr = applied["profile"]["attributions"]["origin_distribution"]
        assert attr["provider"] == "wcvp"
        assert attr["source_version"] == "16"
        assert attr["licence_label"] == "CC BY 3.0"
        assert attr["modified"] is False
        first_app_id = applied["application"]["id"]
        assert applied["application"]["action"] == "apply"
        assert applied["application"]["previous_value_hash"] is None

        # Re-preview now shows status="unchanged" (no duplicate row).
        code, _, unchanged = request("GET", enrichment_path, headers={"cookie": cookie})
        assert code == 200
        assert unchanged["origin_distribution"]["status"] == "unchanged"
        assert unchanged["origin_distribution"]["action_required"] is None

        # Manual edit keeps attribution and sets modified=True.
        code, _, edited = request(
            "PUT",
            profile_path,
            headers=headers,
            body={
                "description": "Deciduous tree.",
                "origin_distribution": "SW. Korea, C. & S. Japan (hardy in Zone 6)",
            },
        )
        assert code == 200
        assert edited["attributions"]["origin_distribution"]["modified"] is True
        assert edited["attributions"]["origin_distribution"]["application_id"] == first_app_id

        # Reverting back to the exact original text clears modified back to False (R7).
        code, _, reverted = request(
            "PUT",
            profile_path,
            headers=headers,
            body={
                "description": "Deciduous tree.",
                "origin_distribution": "SW. Korea, C. & S. Japan",
            },
        )
        assert code == 200
        assert reverted["attributions"]["origin_distribution"]["modified"] is False

        # Verbatim clear_attribution_fields is refused with 422 (D3).
        code, _, err = request(
            "PUT",
            profile_path,
            headers=headers,
            body={
                "description": "Deciduous tree.",
                "origin_distribution": "SW. Korea, C. & S. Japan",
                "clear_attribution_fields": ["origin_distribution"],
            },
        )
        assert code == 422
        assert err["detail"]["code"] == "profile_attribution_verbatim_clear"

        # "Replace with my own text" with genuinely different wording removes attribution.
        code, _, replaced_own = request(
            "PUT",
            profile_path,
            headers=headers,
            body={
                "description": "Deciduous tree.",
                "origin_distribution": "East Asian temperate woodland notes.",
                "clear_attribution_fields": ["origin_distribution"],
            },
        )
        assert code == 200
        assert "origin_distribution" not in replaced_own["attributions"]

        # Preview on populated field now requires Replace; stale hash is rejected with 409.
        code, _, preview2 = request("GET", enrichment_path, headers={"cookie": cookie})
        assert code == 200
        assert preview2["origin_distribution"]["action_required"] == "replace"
        expected_hash = hash_profile_text("East Asian temperate woodland notes.")
        assert preview2["origin_distribution"]["current_value_hash"] == expected_hash

        stale_code, _, _ = request(
            "POST",
            apply_path,
            headers=headers,
            body={
                "field": "origin_distribution",
                "provider": "wcvp",
                "action": "replace",
                "expected_current_hash": "0" * 64,
                "expected_link_version": preview2["link_version"],
                "expected_source_record_id": "2616153",
                "expected_source_checksum": RELEASES["16"].checksum,
            },
        )
        assert stale_code == 409

        # Explicit Replace succeeds and inserts second immutable application with previous hash.
        code, _, replaced_wcvp = request(
            "POST",
            apply_path,
            headers=headers,
            body={
                "field": "origin_distribution",
                "provider": "wcvp",
                "action": "replace",
                "expected_current_hash": expected_hash,
                "expected_link_version": preview2["link_version"],
                "expected_source_record_id": "2616153",
                "expected_source_checksum": RELEASES["16"].checksum,
            },
        )
        assert code == 200
        assert replaced_wcvp["application"]["action"] == "replace"
        assert replaced_wcvp["application"]["previous_value_hash"] == expected_hash
        assert replaced_wcvp["profile"]["attributions"]["origin_distribution"]["modified"] is False

        # Clearing origin_distribution removes attribution row while preserving immutable history.
        code, _, cleared_field = request(
            "PUT",
            profile_path,
            headers=headers,
            body={"description": "Deciduous tree.", "origin_distribution": None},
        )
        assert code == 200
        assert "origin_distribution" not in cleared_field["attributions"]

        # DB immutability trigger rejects UPDATE and DELETE on applications.
        with Session(database_connection, join_transaction_mode="create_savepoint") as db:
            apps = list(
                db.scalars(
                    select(BotanicalProfileFieldApplication).where(
                        BotanicalProfileFieldApplication.botanical_identity_id == identity_id
                    )
                )
            )
            assert len(apps) == 2
            app_id = apps[0].id

            with (
                pytest.raises(DBAPIError, match="Profile field provenance is immutable"),
                db.begin_nested(),
            ):
                db.execute(
                    text(
                        "UPDATE botanical_profile_field_applications "
                        "SET licence_label = 'Tampered' WHERE id = :id"
                    ),
                    {"id": app_id},
                )

            with (
                pytest.raises(DBAPIError, match="Profile field provenance is immutable"),
                db.begin_nested(),
            ):
                db.execute(
                    text("DELETE FROM botanical_profile_field_applications WHERE id = :id"),
                    {"id": app_id},
                )

            # Deleting an identity with profile field application history is blocked (R6).
            identity = db.get(BotanicalIdentity, identity_id)
            assert identity is not None
            with pytest.raises(BotanicalIdentityReferencedError):
                delete_botanical_identity(db, identity)
    finally:
        if previous_settings is not None:
            app.dependency_overrides[get_settings] = previous_settings
        else:
            app.dependency_overrides.pop(get_settings, None)


def test_synonym_resolution_empty_source_value_v15_and_merge_attribution(
    authenticated_browser: tuple[str, str],
    tmp_path: Path,
    database_connection: Connection,
) -> None:
    cookie, csrf = authenticated_browser
    headers = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}
    v16_path = _build_fixture_wcvp(tmp_path, "16")
    v15_path = _build_fixture_wcvp(tmp_path, "15")
    previous_settings = app.dependency_overrides.get(get_settings)
    base_settings = previous_settings() if previous_settings is not None else get_settings()
    custom_settings = _settings_with_wcvp(base_settings, v16_path=v16_path, v15_path=v15_path)

    with Session(database_connection) as db:
        syn_ident = create_botanical_identity(
            db, BotanicalIdentityCreate(scientific_name="Acer polymorphum")
        )
        empty_ident = create_botanical_identity(
            db, BotanicalIdentityCreate(scientific_name="Annona cherimola")
        )
        v15_ident = create_botanical_identity(
            db, BotanicalIdentityCreate(scientific_name="Aloe vera")
        )
        surv_ident = create_botanical_identity(
            db, BotanicalIdentityCreate(scientific_name="Acer palmatum")
        )

        # Insert a synonym WcvpLink directly to exercise synonym -> accepted resolution.
        meta16 = SourceMetadata.for_release("16", TEST_TS)
        db.add(
            WcvpLink(
                identity_id=syn_ident.id,
                version=uuid7(),
                external_id="9990001",
                taxon={
                    "external_id": "9990001",
                    "name": "Acer polymorphum",
                    "authorship": "Thunb.",
                    "rank": "Species",
                    "status": "Synonym",
                    "accepted_id": "2616153",
                    "accepted_name": "Acer palmatum",
                    "powo_id": "9990001-1",
                    "reviewed": "N",
                },
                source=meta16.model_dump(mode="json"),
                identity_snapshot=identity_snapshot(syn_ident),
                confirmed_at=datetime.now(UTC),
            )
        )
        confirm_link(
            db, empty_ident.id, "2640812", RELEASES["16"].checksum, WcvpSource(v16_path, "16")
        )
        confirm_link(
            db, v15_ident.id, "298116", RELEASES["15"].checksum, WcvpSource(v15_path, "15")
        )
        db.commit()
        syn_id, empty_id, v15_id, surv_id = (
            syn_ident.id,
            empty_ident.id,
            v15_ident.id,
            surv_ident.id,
        )

    app.dependency_overrides[get_settings] = lambda: custom_settings
    try:
        # Synonym link resolves to accepted taxon 2616153's geographic_area and traits.
        code, _, syn_prev = request(
            "GET",
            f"/api/v1/botanical-identities/{syn_id}/profile/enrichment/wcvp",
            headers={"cookie": cookie},
        )
        assert code == 200
        assert syn_prev["resolved_taxon"]["resolved_via_synonym"] is True
        assert syn_prev["resolved_taxon"]["external_id"] == "2616153"
        assert syn_prev["origin_distribution"]["proposed_value"] == "SW. Korea, C. & S. Japan"
        assert syn_prev["traits"] == {
            "lifeform_description": "tree",
            "climate_description": "temperate",
        }

        # Apply synonym proposal on syn_id, then merge syn_id (duplicate) -> surv_id (survivor).
        code, _, syn_applied = request(
            "POST",
            f"/api/v1/botanical-identities/{syn_id}/profile/enrichment/apply",
            headers=headers,
            body={
                "field": "origin_distribution",
                "provider": "wcvp",
                "action": "apply",
                "expected_current_hash": None,
                "expected_link_version": syn_prev["link_version"],
                "expected_source_record_id": "2616153",
                "expected_source_checksum": RELEASES["16"].checksum,
            },
        )
        assert code == 200
        syn_app_id = UUID(syn_applied["application"]["id"])

        with Session(database_connection) as db:
            dup = db.get(BotanicalIdentity, syn_id)
            surv = db.get(BotanicalIdentity, surv_id)
            assert dup is not None
            assert surv is not None
            merge_duplicate_identity(
                db,
                dup.id,
                DuplicateIdentityMergeWrite(
                    survivor_identity_id=surv.id,
                    duplicate_updated_at=dup.updated_at,
                    survivor_updated_at=surv.updated_at,
                ),
                actor_user_id=None,
            )
            db.commit()
            surv_attr = db.get(BotanicalProfileFieldAttribution, (surv_id, "origin_distribution"))
            assert surv_attr is not None
            assert surv_attr.application_id == syn_app_id
            assert surv_attr.modified is False

        # Empty geographic_area -> status="not_available" (not "absent"), traits still shown.
        code, _, empty_prev = request(
            "GET",
            f"/api/v1/botanical-identities/{empty_id}/profile/enrichment/wcvp",
            headers={"cookie": cookie},
        )
        assert code == 200
        assert empty_prev["origin_distribution"]["status"] == "not_available"
        assert empty_prev["origin_distribution"]["proposed_value"] is None
        assert empty_prev["traits"]["lifeform_description"] == "shrub or tree"

        # v15 link uses v15 snapshot (R1).
        code, _, v15_prev = request(
            "GET",
            f"/api/v1/botanical-identities/{v15_id}/profile/enrichment/wcvp",
            headers={"cookie": cookie},
        )
        assert code == 200
        assert v15_prev["source"]["version"] == "15"
        assert v15_prev["origin_distribution"]["proposed_value"] == "N. Oman (Hajar Mts.)"
    finally:
        if previous_settings is not None:
            app.dependency_overrides[get_settings] = previous_settings
        else:
            app.dependency_overrides.pop(get_settings, None)


def test_catalogue_from_catalog_autofills_origin_distribution_only_when_empty(
    tmp_path: Path,
    database_connection: Connection,
) -> None:
    wfo_path = tmp_path / "wfo.sqlite"
    wfo_names = [
        {
            "ID": ROOT,
            "scientificName": "Plantae",
            "authorship": "",
            "rank": "kingdom",
            "code": "ICN",
        },
        {
            "ID": "wfo-0000000100",
            "scientificName": "Sapindaceae",
            "authorship": "",
            "rank": "family",
            "code": "ICN",
        },
        {
            "ID": "wfo-0000000200",
            "scientificName": "Acer",
            "authorship": "",
            "rank": "genus",
            "code": "ICN",
        },
        {
            "ID": "wfo-0000514777",
            "scientificName": "Acer palmatum",
            "authorship": "Thunb.",
            "rank": "species",
            "genus": "Acer",
            "specificEpithet": "palmatum",
            "code": "ICN",
        },
        {
            "ID": "wfo-0000000101",
            "scientificName": "Annonaceae",
            "authorship": "",
            "rank": "family",
            "code": "ICN",
        },
        {
            "ID": "wfo-0000000201",
            "scientificName": "Annona",
            "authorship": "",
            "rank": "genus",
            "code": "ICN",
        },
        {
            "ID": "wfo-0000537707",
            "scientificName": "Annona cherimola",
            "authorship": "Mill.",
            "rank": "species",
            "genus": "Annona",
            "specificEpithet": "cherimola",
            "code": "ICN",
        },
        {
            "ID": "wfo-0000000102",
            "scientificName": "Asphodelaceae",
            "authorship": "",
            "rank": "family",
            "code": "ICN",
        },
        {
            "ID": "wfo-0000000202",
            "scientificName": "Aloe",
            "authorship": "",
            "rank": "genus",
            "code": "ICN",
        },
        {
            "ID": "wfo-0000756903",
            "scientificName": "Aloe vera",
            "authorship": "(L.) Burm.f.",
            "rank": "species",
            "genus": "Aloe",
            "specificEpithet": "vera",
            "code": "ICN",
        },
    ]
    wfo_concepts = [
        {"ID": ROOT, "nameID": ROOT, "parentID": CODE},
        {"ID": "wfo-0000000100", "nameID": "wfo-0000000100", "parentID": ROOT},
        {"ID": "wfo-0000000200", "nameID": "wfo-0000000200", "parentID": "wfo-0000000100"},
        {"ID": "wfo-0000514777", "nameID": "wfo-0000514777", "parentID": "wfo-0000000200"},
        {"ID": "wfo-0000000101", "nameID": "wfo-0000000101", "parentID": ROOT},
        {"ID": "wfo-0000000201", "nameID": "wfo-0000000201", "parentID": "wfo-0000000101"},
        {"ID": "wfo-0000537707", "nameID": "wfo-0000537707", "parentID": "wfo-0000000201"},
        {"ID": "wfo-0000000102", "nameID": "wfo-0000000102", "parentID": ROOT},
        {"ID": "wfo-0000000202", "nameID": "wfo-0000000202", "parentID": "wfo-0000000102"},
        {"ID": "wfo-0000756903", "nameID": "wfo-0000756903", "parentID": "wfo-0000000202"},
    ]
    build_wfo_index(wfo_path, wfo_names, wfo_concepts, [], WfoMetadata(retrieved_at=TEST_TS))
    v16_path = _build_fixture_wcvp(tmp_path, "16")

    wfo_src = WfoSource(wfo_path)
    wcvp_src = WcvpSource(v16_path, "16")

    with Session(database_connection) as db:
        resp = catalog_bulk.bulk_add_from_catalog(
            db,
            BulkCatalogAddRequest(
                wfo_ids=["wfo-0000514777", "wfo-0000537707"],
                apply_native_range=True,
            ),
            wfo_src,
            wcvp_src,
            actor_user_id=None,
        )
        assert resp.results[0].status == "created"
        assert resp.results[0].origin_distribution_status == "applied"
        acer_id = resp.results[0].identity_id
        assert acer_id is not None
        acer_profile = db.get(BotanicalProfile, acer_id)
        assert acer_profile is not None
        assert acer_profile.origin_distribution == "SW. Korea, C. & S. Japan"
        acer_attr = db.get(BotanicalProfileFieldAttribution, (acer_id, "origin_distribution"))
        assert acer_attr is not None
        assert acer_attr.modified is False

        # Empty geographic_area -> not_available and NO unnecessary profile/application row.
        assert resp.results[1].status == "created"
        assert resp.results[1].origin_distribution_status == "not_available"
        annona_id = resp.results[1].identity_id
        assert annona_id is not None
        assert db.get(BotanicalProfile, annona_id) is None
        assert (
            db.scalar(
                select(BotanicalProfileFieldApplication).where(
                    BotanicalProfileFieldApplication.botanical_identity_id == annona_id
                )
            )
            is None
        )

        # With apply_native_range=False, both native range and origin_distribution are skipped.
        resp_off = catalog_bulk.bulk_add_from_catalog(
            db,
            BulkCatalogAddRequest(wfo_ids=["wfo-0000756903"], apply_native_range=False),
            wfo_src,
            wcvp_src,
            actor_user_id=None,
        )
        assert resp_off.results[0].native_range_status == "skipped_by_option"
        assert resp_off.results[0].origin_distribution_status == "skipped_by_option"


def test_export_registry_headers_for_profile_provenance_tables() -> None:
    by_name = {entry.table: entry for entry in TABLES}
    app_headers = [
        c.header for c in export_columns(by_name["botanical_profile_field_applications"])
    ]
    assert "botanical_identity_label" in app_headers
    assert "applied_by_display_name" in app_headers
    assert "applied_by_user_id" not in app_headers
    assert "licence_label" in app_headers
    assert "attribution_text" in app_headers

    attr_headers = [
        c.header for c in export_columns(by_name["botanical_profile_field_attributions"])
    ]
    assert attr_headers == [
        "botanical_identity_id",
        "field",
        "application_id",
        "modified",
        "updated_at",
    ]


def test_migration_0055_downgrade_refuses_populated_and_roundtrips_when_empty(
    database_engine: Engine,
    tmp_path: Path,
) -> None:
    config = Config("alembic.ini")
    v16_path = _build_fixture_wcvp(tmp_path, "16")
    wcvp_src = WcvpSource(v16_path, "16")

    # Populate one application row and verify downgrade refuses data loss.
    with Session(database_engine) as db:
        ident = create_botanical_identity(
            db, BotanicalIdentityCreate(scientific_name="Migration guard species")
        )
        confirm_link(db, ident.id, "2616153", RELEASES["16"].checksum, wcvp_src)
        from florabase.botanical_profiles.enrichment import (
            apply_wcvp_origin_distribution_if_empty,
        )

        status = apply_wcvp_origin_distribution_if_empty(db, ident.id, wcvp_src, actor_user_id=None)
        assert status == "applied"
        db.commit()

    try:
        with pytest.raises(RuntimeError, match="Profile field provenance exists"):
            command.downgrade(config, "20261129_0054")

        # Disable immutability trigger only for test cleanup, then test empty downgrade cycle.
        with database_engine.begin() as conn:
            conn.execute(
                text(
                    "ALTER TABLE botanical_profile_field_applications "
                    "DISABLE TRIGGER immutable_botanical_profile_field_application"
                )
            )
            conn.execute(text("DELETE FROM botanical_profile_field_attributions"))
            conn.execute(text("DELETE FROM botanical_profile_field_applications"))
            conn.execute(
                text(
                    "ALTER TABLE botanical_profile_field_applications "
                    "ENABLE TRIGGER immutable_botanical_profile_field_application"
                )
            )
            conn.execute(text("DELETE FROM botanical_profiles"))
            conn.execute(text("DELETE FROM wcvp_links"))
            conn.execute(text("DELETE FROM botanical_identity_names"))
            conn.execute(text("DELETE FROM botanical_identities"))

        command.downgrade(config, "20261129_0054")
        inspector = inspect(database_engine)
        assert not inspector.has_table("botanical_profile_field_applications")
        assert not inspector.has_table("botanical_profile_field_attributions")

        command.upgrade(config, "head")
        inspector = inspect(database_engine)
        assert inspector.has_table("botanical_profile_field_applications")
        assert inspector.has_table("botanical_profile_field_attributions")
    finally:
        command.upgrade(config, "head")
