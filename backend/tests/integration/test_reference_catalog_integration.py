"""PostgreSQL integration tests for CATALOG-001 browse, bulk add, and needs_enrichment_review."""

import asyncio
from pathlib import Path
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from sqlalchemy import Connection, select
from sqlalchemy.orm import Session

from florabase.auth.demo_readonly import DEMO_MARKER_FILENAME
from florabase.auth.service import bootstrap_owner
from florabase.botanical_identities.api import _enrichment_review_identity_ids
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import BotanicalIdentityCreate
from florabase.botanical_identities.service import create_botanical_identity
from florabase.core.config import CookieMode, Environment, Settings, get_settings
from florabase.db.session import get_database_session
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.main import app, create_app
from florabase.native_range_enrichment import service as enrichment_service
from florabase.native_range_enrichment.model import (
    NativeRangeApplication,
    NativeRangeProposal,
    WcvpLink,
)
from florabase.native_range_enrichment.service import EnrichmentConflictError
from florabase.native_range_enrichment.snapshot import (
    DISTRIBUTION_FIELDS,
    NAMES_FIELDS,
)
from florabase.native_range_enrichment.snapshot import (
    build_index as build_wcvp_index,
)
from florabase.native_range_enrichment.source import (
    DEFAULT_VERSION,
    SourceMetadata,
    WcvpSource,
)
from florabase.reference_catalog import api as catalog_api
from florabase.reference_catalog import browse, bulk, cache
from florabase.reference_catalog.schemas import BulkCatalogAddRequest
from florabase.taxonomy import service as taxonomy_service
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import TaxonomyLinkWrite
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CHECKSUM as WFO_CHECKSUM
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource

from .test_supplier_api import ORIGIN, override_database
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration

WFO_META = WfoMetadata(retrieved_at="2026-10-09T14:48:29Z")

FAM_FAGACEAE = "wfo-4000001001"
GEN_QUERCUS = "wfo-4000001002"
SP_AUTO_MAPPED = "wfo-0000001001"  # WCVP exact accepted + mappable BOL native range
SYN_AUTO_MAPPED = "wfo-0000001002"  # WFO synonym -> SP_AUTO_MAPPED
SP_AUTO_UNMAPPED = "wfo-0000001003"  # WCVP exact accepted + 0 mappable ADD places (only CZE split)
SP_WCVP_AMBIGUOUS = "wfo-0000001004"  # Two WCVP homonyms -> ambiguous -> needs_review
SP_WCVP_SYNONYM = "wfo-0000001005"  # WCVP synonym -> ineligible -> needs_review
SP_WCVP_NOMATCH = "wfo-0000001006"  # Absent from WCVP -> no_match -> needs_review
SP_EXISTING_CONFLICT = "wfo-0000001007"  # Pre-existing unlinked identity -> conflict
UNPLACED_TAXON = "wfo-0000001008"  # Unplaced WFO name -> pre-flight failed


def _build_sources(tmp_path: Path) -> tuple[WfoSource, WcvpSource]:
    names = [
        {"ID": ident, "scientificName": name, "authorship": author, "rank": rank}
        for ident, name, author, rank in [
            (ROOT, "Plantae", "", "kingdom"),
            (FAM_FAGACEAE, "Fagaceae", "Dumort.", "family"),
            (GEN_QUERCUS, "Quercus", "L.", "genus"),
            (SP_AUTO_MAPPED, "Quercus catalmapped", "L.", "species"),
            (SYN_AUTO_MAPPED, "Quercus catalold", "Ehrh.", "species"),
            (SP_AUTO_UNMAPPED, "Quercus catalunmapped", "L.", "species"),
            (SP_WCVP_AMBIGUOUS, "Quercus catalambig", "L.", "species"),
            (SP_WCVP_SYNONYM, "Quercus catalsyn", "L.", "species"),
            (SP_WCVP_NOMATCH, "Quercus catalnomatch", "L.", "species"),
            (SP_EXISTING_CONFLICT, "Quercus catalconflict", "L.", "species"),
            (UNPLACED_TAXON, "Quercus catalunplaced", "Anon.", "species"),
        ]
    ]
    concepts = [
        {"ID": ident, "nameID": ident, "parentID": parent}
        for ident, parent in [
            (ROOT, CODE),
            (FAM_FAGACEAE, ROOT),
            (GEN_QUERCUS, FAM_FAGACEAE),
            (SP_AUTO_MAPPED, GEN_QUERCUS),
            (SP_AUTO_UNMAPPED, GEN_QUERCUS),
            (SP_WCVP_AMBIGUOUS, GEN_QUERCUS),
            (SP_WCVP_SYNONYM, GEN_QUERCUS),
            (SP_WCVP_NOMATCH, GEN_QUERCUS),
            (SP_EXISTING_CONFLICT, GEN_QUERCUS),
        ]
    ]
    synonyms = [
        {
            "ID": SYN_AUTO_MAPPED + "-2026-06",
            "nameID": SYN_AUTO_MAPPED,
            "taxonID": SP_AUTO_MAPPED,
        }
    ]
    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(wfo_path, names, concepts, synonyms, WFO_META)

    def _wcvp_row(
        pid: str,
        name: str,
        *,
        status: str = "Accepted",
        accepted: str | None = None,
        rank: str = "Species",
    ) -> dict[str, str]:
        return dict.fromkeys(NAMES_FIELDS, "") | {
            "plant_name_id": pid,
            "taxon_name": name,
            "taxon_authors": "L.",
            "taxon_rank": rank,
            "taxon_status": status,
            "accepted_plant_name_id": accepted or pid,
        }

    def _dist(lid: str, pid: str, code: str) -> dict[str, str]:
        return dict.fromkeys(DISTRIBUTION_FIELDS, "") | {
            "plant_locality_id": lid,
            "plant_name_id": pid,
            "area_code_l3": code,
            "area": code,
            "introduced": "0",
            "extinct": "0",
            "location_doubtful": "0",
        }

    wcvp_path = tmp_path / "wcvp.sqlite"
    build_wcvp_index(
        wcvp_path,
        [
            _wcvp_row("1001", "Quercus catalmapped"),
            _wcvp_row("1003", "Quercus catalunmapped"),
            _wcvp_row("1004", "Quercus catalambig"),
            _wcvp_row("1005", "Quercus catalambig"),
            _wcvp_row("1006", "Quercus catalsyn", status="Synonym", accepted="1001"),
            _wcvp_row("1007", "Quercus catalconflict"),
        ],
        [
            _dist("d1", "1001", "BOL"),
            _dist("d2", "1003", "CZE"),  # unsupported_split -> 0 ADD choices
        ],
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T00:00:00Z"),
    )
    return WfoSource(wfo_path), WcvpSource(wcvp_path)


def test_bulk_catalog_add_outcomes_enrichment_and_needs_review_lifecycle(
    database_connection: Connection, tmp_path: Path
) -> None:
    cache.clear_family_genera_cache()
    wfo_src, wcvp_src = _build_sources(tmp_path)

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        existing = create_botanical_identity(
            db, BotanicalIdentityCreate(scientific_name="Quercus catalconflict")
        )
        existing_id = existing.id
        db.commit()

        response = bulk.bulk_add_from_catalog(
            db,
            BulkCatalogAddRequest(
                wfo_ids=[
                    SYN_AUTO_MAPPED,  # resolves to SP_AUTO_MAPPED -> created + WCVP + BO range
                    SP_AUTO_MAPPED,  # in-batch dedupe -> already_in_collection
                    SP_AUTO_UNMAPPED,  # auto_eligible but 0 ADD places -> skip apply()
                    SP_WCVP_AMBIGUOUS,  # ambiguous -> needs_review
                    SP_WCVP_SYNONYM,  # ineligible -> needs_review
                    SP_WCVP_NOMATCH,  # no_match -> needs_review
                    SP_EXISTING_CONFLICT,  # collides with existing -> conflict
                    UNPLACED_TAXON,  # pre-flight failed
                    "wfo-9999999999",  # pre-flight not found
                ],
                apply_native_range=True,
            ),
            wfo_src,
            wcvp_src,
        )

        assert response.summary.requested == 9
        assert response.summary.created == 2
        assert response.summary.needs_review == 3
        assert response.summary.already_in_collection == 1
        assert response.summary.conflict == 1
        assert response.summary.failed == 2
        assert response.wcvp_available is True

        by_req = {entry.requested_wfo_id: entry for entry in response.results}

        # 1. Synonym resolved -> accepted + WFO(catalog_selection) + WCVP + applied native range
        mapped = by_req[SYN_AUTO_MAPPED]
        assert mapped.status == "created"
        assert mapped.resolved_wfo_id == SP_AUTO_MAPPED
        assert mapped.wfo_status == "linked"
        assert mapped.wcvp_status == "linked"
        assert mapped.native_range_status == "applied"
        assert mapped.applied_place_count == 1
        assert mapped.identity_id is not None

        # 2. In-batch dedupe of accepted taxon already created via synonym
        deduped = by_req[SP_AUTO_MAPPED]
        assert deduped.status == "already_in_collection"
        assert deduped.identity_id == mapped.identity_id

        # 3. 0 ADD places -> proposal created, apply() skipped (no NativeRangeApplication row)
        unmapped = by_req[SP_AUTO_UNMAPPED]
        assert unmapped.status == "created"
        assert unmapped.wcvp_status == "linked"
        assert unmapped.native_range_status == "no_mappable_ranges"
        assert unmapped.applied_place_count == 0
        assert unmapped.identity_id is not None

        # 4. Ambiguous / synonym / no_match -> created with WFO only, needs_review
        for tid, expected_outcome, stored in (
            (SP_WCVP_AMBIGUOUS, "ambiguous", "wcvp_homonym_ambiguity"),
            (SP_WCVP_SYNONYM, "ineligible", "cross_source_accepted_name_conflict"),
            (SP_WCVP_NOMATCH, "no_match", "wcvp_no_match"),
        ):
            entry = by_req[tid]
            assert entry.status == "needs_review"
            assert entry.wfo_status == "linked"
            assert entry.wcvp_status == "needs_review"
            assert entry.wcvp_classifier_outcome == expected_outcome
            assert entry.native_range_status == "not_applicable"
            assert entry.identity_id is not None
            source_state = db.get(EnrichmentSourceState, (entry.identity_id, "wcvp"))
            assert source_state is not None
            assert source_state.reason_code == stored

        # 5. Pre-existing unlinked identity -> conflict with updated_at
        conflict = by_req[SP_EXISTING_CONFLICT]
        assert conflict.status == "conflict"
        assert conflict.existing_identity_id == existing_id
        assert conflict.existing_identity_updated_at is not None

        # 6. Pre-flight invalid rows
        assert by_req[UNPLACED_TAXON].error_code == "wfo_taxon_unplaced"
        assert by_req["wfo-9999999999"].error_code == "wfo_taxon_not_found"

        # Verify persisted DB rows & needs_enrichment_review derivation
        mapped_ident = db.get(BotanicalIdentity, mapped.identity_id)
        assert mapped_ident is not None
        assert mapped_ident.cultivar_name is None
        wfo_link = db.get(WfoLink, mapped.identity_id)
        assert wfo_link is not None
        assert wfo_link.evidence["method"] == "catalog_selection"
        assert db.get(WcvpLink, mapped.identity_id) is not None
        assert len(enrichment_service.current_ids(db, mapped.identity_id)) == 1

        # Unmapped identity: has WCVP + proposal, zero NativeRangeApplication rows
        apps = list(
            db.scalars(
                select(NativeRangeApplication).where(
                    NativeRangeApplication.identity_id == unmapped.identity_id
                )
            )
        )
        assert apps == []

        # needs_enrichment_review is True ONLY for catalog_selection rows without WcvpLink
        ambig_id = by_req[SP_WCVP_AMBIGUOUS].identity_id
        assert ambig_id is not None
        review_ids = _enrichment_review_identity_ids(
            db, [mapped.identity_id, unmapped.identity_id, ambig_id, existing_id]
        )
        assert review_ids == {ambig_id}

        # Browse search reports in_collection_identity_id accurately
        page = browse.search_wfo(db, wfo_src, wcvp_src, q="Quercus catal")
        page_by_id = {row.id: row for row in page.items}
        assert page_by_id[SP_AUTO_MAPPED].in_collection_identity_id == mapped.identity_id
        assert page_by_id[SYN_AUTO_MAPPED].in_collection_identity_id == mapped.identity_id
        assert page_by_id[SP_EXISTING_CONFLICT].in_collection_identity_id is None

        # Confirming a WCVP link manually clears needs_enrichment_review
        enrichment_service.confirm_link(
            db, ambig_id, "1004", wcvp_src.metadata().checksum, wcvp_src
        )
        db.flush()
        assert _enrichment_review_identity_ids(db, [ambig_id]) == set()


def test_bulk_apply_savepoint_and_per_entry_commit_and_wcvp_unavailable(
    database_connection: Connection, tmp_path: Path
) -> None:
    cache.clear_family_genera_cache()
    wfo_src, wcvp_src = _build_sources(tmp_path)
    missing_wcvp = WcvpSource(tmp_path / "missing-wcvp.sqlite")

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        # 1. Inner savepoint around apply() preserves identity + WFO + WCVP + proposal on conflict
        with patch.object(
            enrichment_service,
            "apply",
            side_effect=EnrichmentConflictError("Simulated withdrawn mapping"),
        ):
            resp = bulk.bulk_add_from_catalog(
                db,
                BulkCatalogAddRequest(wfo_ids=[SP_AUTO_MAPPED], apply_native_range=True),
                wfo_src,
                wcvp_src,
            )
        entry = resp.results[0]
        assert entry.status == "created"
        assert entry.wfo_status == "linked"
        assert entry.wcvp_status == "linked"
        assert entry.native_range_status == "failed"
        assert entry.identity_id is not None

        assert db.get(BotanicalIdentity, entry.identity_id) is not None
        assert db.get(WfoLink, entry.identity_id) is not None
        assert db.get(WcvpLink, entry.identity_id) is not None
        proposals = list(
            db.scalars(
                select(NativeRangeProposal).where(
                    NativeRangeProposal.identity_id == entry.identity_id
                )
            )
        )
        assert len(proposals) == 1

        # 2. Per-entry commit isolation: unexpected error on entry 2 does NOT roll back entry 1
        call_count = 0
        real_confirm = taxonomy_service.confirm

        def flaky_confirm(*args: Any, **kwargs: Any) -> Any:
            nonlocal call_count
            call_count += 1
            if call_count == 2:
                raise RuntimeError("Simulated mid-batch failure")
            return real_confirm(*args, **kwargs)

        with patch.object(taxonomy_service, "confirm", side_effect=flaky_confirm):
            iso_resp = bulk.bulk_add_from_catalog(
                db,
                BulkCatalogAddRequest(
                    wfo_ids=[SP_AUTO_UNMAPPED, SP_WCVP_NOMATCH, SP_WCVP_AMBIGUOUS],
                    apply_native_range=False,
                ),
                wfo_src,
                wcvp_src,
            )

        assert [r.status for r in iso_resp.results] == ["created", "failed", "needs_review"]
        assert iso_resp.results[0].native_range_status == "skipped_by_option"

        # Entry 1 survived entry 2's rollback because entry 1 committed immediately!
        assert db.get(BotanicalIdentity, iso_resp.results[0].identity_id) is not None
        assert db.get(BotanicalIdentity, iso_resp.results[2].identity_id) is not None

        # 3. WCVP unavailable -> status='created', wcvp_status='unavailable', DB still flags review
        no_wcvp_resp = bulk.bulk_add_from_catalog(
            db,
            BulkCatalogAddRequest(wfo_ids=[SP_WCVP_SYNONYM], apply_native_range=True),
            wfo_src,
            missing_wcvp,
        )
        no_wcvp_entry = no_wcvp_resp.results[0]
        assert no_wcvp_resp.wcvp_available is False
        assert no_wcvp_entry.status == "created"
        assert no_wcvp_entry.wcvp_status == "unavailable"
        assert no_wcvp_entry.identity_id is not None
        assert _enrichment_review_identity_ids(db, [no_wcvp_entry.identity_id]) == {
            no_wcvp_entry.identity_id
        }


def test_manual_wfo_confirm_omits_method_and_never_flags_enrichment_review(
    database_connection: Connection, tmp_path: Path
) -> None:
    wfo_src, _ = _build_sources(tmp_path)
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        ident = create_botanical_identity(
            db, BotanicalIdentityCreate(scientific_name="Quercus manualis")
        )
        taxonomy_service.confirm(
            db,
            ident.id,
            TaxonomyLinkWrite(
                source_taxon_id=SP_AUTO_MAPPED,
                checksum=WFO_CHECKSUM,
                expected_version=None,
                identity_updated_at=ident.updated_at,
            ),
            wfo_src,
        )
        link = db.get(WfoLink, ident.id)
        assert link is not None
        assert "method" not in link.evidence
        assert _enrichment_review_identity_ids(db, [ident.id]) == set()


def test_catalog_http_end_to_end_with_authenticated_owner(
    authenticated_browser: tuple[str, str],
    tmp_path: Path,
) -> None:
    cookie, csrf_token = authenticated_browser
    cache.clear_family_genera_cache()
    wfo_src, wcvp_src = _build_sources(tmp_path)

    app.dependency_overrides[catalog_api.wfo_source_dependency] = lambda: wfo_src
    app.dependency_overrides[catalog_api.wcvp_v16_source_dependency] = lambda: wcvp_src

    async def _run() -> None:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=ORIGIN
        ) as client:
            search = await client.get(
                "/api/v1/reference-catalog/wfo/search",
                params={"q": "Quercus catal"},
                headers={"cookie": cookie},
            )
            assert search.status_code == 200

            post_resp = await client.post(
                "/api/v1/botanical-identities/from-catalog",
                headers={"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf_token},
                json={"wfo_ids": [SP_AUTO_MAPPED, SP_WCVP_NOMATCH], "apply_native_range": True},
            )
            assert post_resp.status_code == 200
            data = post_resp.json()
            assert data["summary"]["created"] == 1
            assert data["summary"]["needs_review"] == 1
            mapped_id = data["results"][0]["identity_id"]
            review_id = data["results"][1]["identity_id"]

            # List and detail endpoints both expose needs_enrichment_review.
            listed = await client.get("/api/v1/botanical-identities", headers={"cookie": cookie})
            assert listed.status_code == 200
            by_id = {row["id"]: row for row in listed.json()}
            assert by_id[mapped_id]["needs_enrichment_review"] is False
            assert by_id[review_id]["needs_enrichment_review"] is True

            detail = await client.get(
                f"/api/v1/botanical-identities/{review_id}", headers={"cookie": cookie}
            )
            assert detail.status_code == 200
            assert detail.json()["needs_enrichment_review"] is True

    try:
        asyncio.run(_run())
    finally:
        app.dependency_overrides.pop(catalog_api.wfo_source_dependency, None)
        app.dependency_overrides.pop(catalog_api.wcvp_v16_source_dependency, None)


def test_catalog_demo_readonly_allows_browse_and_blocks_bulk_add(
    database_connection: Connection, tmp_path: Path
) -> None:
    cache.clear_family_genera_cache()
    wfo_src, wcvp_src = _build_sources(tmp_path)
    marker_root = tmp_path / "attachments"
    marker_root.mkdir()
    (marker_root / DEMO_MARKER_FILENAME).write_text("demo\n", encoding="utf-8")

    demo_settings = Settings.model_validate(
        {
            "environment": Environment.TEST,
            "database_url": "postgresql+psycopg://unused",
            "canonical_origin": ORIGIN,
            "cookie_mode": CookieMode.SECURE,
            "demo_readonly": True,
            "attachment_storage_root": str(marker_root),
        }
    )

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as setup_db:
        bootstrap_owner(setup_db, "demo-owner", "correct horse battery staple", "Demo Owner")
        setup_db.commit()

    def _db_override() -> Any:
        yield from override_database(database_connection)

    with patch("florabase.main.get_settings", return_value=demo_settings):
        demo_app = create_app()

    demo_app.dependency_overrides[get_settings] = lambda: demo_settings
    demo_app.dependency_overrides[get_database_session] = _db_override
    demo_app.dependency_overrides[catalog_api.wfo_source_dependency] = lambda: wfo_src
    demo_app.dependency_overrides[catalog_api.wcvp_v16_source_dependency] = lambda: wcvp_src

    async def _run() -> None:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=demo_app), base_url=ORIGIN
        ) as client:
            search = await client.get(
                "/api/v1/reference-catalog/wfo/search", params={"q": "Quercus"}
            )
            assert search.status_code == 200
            assert len(search.json()["items"]) > 0

            blocked = await client.post(
                "/api/v1/botanical-identities/from-catalog",
                headers={"origin": ORIGIN},
                json={"wfo_ids": [SP_AUTO_MAPPED]},
            )
            assert blocked.status_code == 403
            assert blocked.json()["detail"]["code"] == "demo_read_only"

    asyncio.run(_run())
