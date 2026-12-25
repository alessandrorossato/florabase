"""PostgreSQL integration tests for TAXONOMY-004 bulk taxonomy recheck."""

import asyncio
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast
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
from florabase.botanical_profiles.model import BotanicalProfile, BotanicalProfileNativeRange
from florabase.core.config import CookieMode, Environment, Settings, get_settings
from florabase.db.session import get_database_session
from florabase.geographic_places.model import GeographicPlace
from florabase.main import app, create_app
from florabase.native_range_enrichment import service as enrichment_service
from florabase.native_range_enrichment.model import WcvpLink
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
from florabase.plants.model import DirectOriginKind, Plant, PlantLifecycle
from florabase.taxonomy import api as taxonomy_api
from florabase.taxonomy import service as taxonomy_service
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import TaxonomyLinkWrite
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CHECKSUM as WFO_CHECKSUM
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource

from .test_supplier_api import ORIGIN, override_database, request
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration

WFO_META = WfoMetadata(retrieved_at="2026-10-09T14:48:29Z")

FAM_FAGACEAE = "wfo-4000002001"
GEN_QUERCUS = "wfo-4000002002"
SP_OK = "wfo-0000002001"
SP_REFRESH_STALE = "wfo-0000002002"
SP_LINK_EXACT = "wfo-0000002003"
SP_WCVP_EMPTY_RANGE = "wfo-0000002004"
SP_WCVP_NONEMPTY_RANGE = "wfo-0000002005"
SP_SYNONYM = "wfo-0000002006"
SP_HOMONYM_A = "wfo-0000002007"
SP_HOMONYM_B = "wfo-0000002008"
SP_GOLDEN = "wfo-0000002009"


def _build_sources(tmp_path: Path) -> tuple[WfoSource, WcvpSource]:
    names = [
        {"ID": ident, "scientificName": name, "authorship": author, "rank": rank}
        for ident, name, author, rank in [
            (ROOT, "Plantae", "", "kingdom"),
            (FAM_FAGACEAE, "Fagaceae", "Dumort.", "family"),
            (GEN_QUERCUS, "Quercus", "L.", "genus"),
            (SP_OK, "Quercus recheckok", "L.", "species"),
            (SP_REFRESH_STALE, "Quercus recheckrefresh", "L.", "species"),
            (SP_LINK_EXACT, "Quercus rechecklink", "L.", "species"),
            (SP_WCVP_EMPTY_RANGE, "Quercus recheckwcvpempty", "L.", "species"),
            (SP_WCVP_NONEMPTY_RANGE, "Quercus recheckwcvpkeep", "L.", "species"),
            (SP_SYNONYM, "Quercus rechecksyn", "Ehrh.", "species"),
            (SP_HOMONYM_A, "Quercus recheckhomonym", "L.", "species"),
            (SP_HOMONYM_B, "Quercus recheckhomonym", "Mill.", "species"),
            (SP_GOLDEN, "Golden recheck", "Golden", "species"),
        ]
    ]
    concepts = [
        {"ID": ident, "nameID": ident, "parentID": parent}
        for ident, parent in [
            (ROOT, CODE),
            (FAM_FAGACEAE, ROOT),
            (GEN_QUERCUS, FAM_FAGACEAE),
            (SP_OK, GEN_QUERCUS),
            (SP_REFRESH_STALE, GEN_QUERCUS),
            (SP_LINK_EXACT, GEN_QUERCUS),
            (SP_WCVP_EMPTY_RANGE, GEN_QUERCUS),
            (SP_WCVP_NONEMPTY_RANGE, GEN_QUERCUS),
            (SP_HOMONYM_A, GEN_QUERCUS),
            (SP_HOMONYM_B, GEN_QUERCUS),
            (SP_GOLDEN, GEN_QUERCUS),
        ]
    ]
    synonyms = [
        {
            "ID": SP_SYNONYM + "-2026-06",
            "nameID": SP_SYNONYM,
            "taxonID": SP_OK,
        }
    ]
    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(wfo_path, names, concepts, synonyms, WFO_META)

    def _wcvp_row(pid: str, name: str, *, author: str = "L.") -> dict[str, str]:
        return dict.fromkeys(NAMES_FIELDS, "") | {
            "plant_name_id": pid,
            "taxon_rank": "Species",
            "taxon_status": "Accepted",
            "taxon_name": name,
            "taxon_authors": author,
            "accepted_plant_name_id": pid,
            "powo_id": f"powo-{pid}",
            "reviewed": "Y",
        }

    def _dist(lid: str, pid: str, code: str, area: str) -> dict[str, str]:
        return dict.fromkeys(DISTRIBUTION_FIELDS, "") | {
            "plant_locality_id": lid,
            "plant_name_id": pid,
            "continent_code_l1": "8",
            "continent": "Southern America",
            "region_code_l2": "83",
            "region": "Western South America",
            "area_code_l3": code,
            "area": area,
            "introduced": "0",
            "extinct": "0",
            "location_doubtful": "0",
        }

    wcvp_rows = [
        _wcvp_row("2001", "Quercus recheckok"),
        _wcvp_row("2002", "Quercus recheckrefresh"),
        _wcvp_row("2003", "Quercus rechecklink"),
        _wcvp_row("2004", "Quercus recheckwcvpempty"),
        _wcvp_row("2005", "Quercus recheckwcvpkeep"),
        _wcvp_row("2009", "Golden recheck", author="Golden"),
    ]
    wcvp_dists = [
        _dist("loc-2004", "2004", "BOL", "Bolivia"),
        _dist("loc-2005", "2005", "BOL", "Bolivia"),
    ]
    wcvp_path = tmp_path / "wcvp_v16.sqlite"
    build_wcvp_index(
        wcvp_path,
        wcvp_rows,
        wcvp_dists,
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T14:48:29Z"),
    )
    return WfoSource(wfo_path), WcvpSource(wcvp_path, DEFAULT_VERSION, require_seal=False)


def _add_plant(session: Session, identity: BotanicalIdentity) -> None:
    session.add(
        Plant(
            botanical_identity_id=identity.id,
            label=f"Plant {identity.scientific_name}",
            direct_origin_kind=DirectOriginKind.OTHER,
            lifecycle=PlantLifecycle.ACTIVE,
        )
    )
    session.flush()


def test_recheck_all_outcomes_apply_and_never_invariants(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    tmp_path: Path,
) -> None:
    wfo_src, wcvp_src = _build_sources(tmp_path)
    cookie, csrf = authenticated_browser
    read_headers = {"cookie": cookie, "origin": ORIGIN}
    write_headers = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}

    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: wfo_src
    app.dependency_overrides[taxonomy_api.wcvp_source_dependency] = lambda: wcvp_src
    try:
        # Baseline totals before seeding so scope assertions are independent of shared DB rows.
        base_rep_status, _, base_rep = request(
            "POST",
            "/api/v1/taxonomy/recheck/preview",
            body={"scope": "represented"},
            headers=read_headers,
        )
        assert base_rep_status == 200
        base_all_status, _, base_all = request(
            "POST",
            "/api/v1/taxonomy/recheck/preview",
            body={"scope": "all"},
            headers=read_headers,
        )
        assert base_all_status == 200

        with Session(
            bind=database_connection,
            join_transaction_mode="create_savepoint",
            expire_on_commit=False,
        ) as session:
            # 1. ok (linked WFO + WCVP)
            id_ok = create_botanical_identity(
                session, BotanicalIdentityCreate(scientific_name="Quercus recheckok")
            )
            _add_plant(session, id_ok)
            taxonomy_service.confirm(
                session,
                id_ok.id,
                TaxonomyLinkWrite(
                    source_taxon_id=SP_OK,
                    checksum=WFO_CHECKSUM,
                    expected_version=None,
                    identity_updated_at=id_ok.updated_at,
                ),
                wfo_src,
                method="manual_confirm",
            )
            enrichment_service.confirm_link(
                session, id_ok.id, "2001", wcvp_src.metadata().checksum, wcvp_src
            )

            # 2. refresh (other-release catalog_selection link; preserves the method - Q2). The
            # common-name edit alone no longer outdates it (TAXONOMY-005).
            id_refresh = create_botanical_identity(
                session,
                BotanicalIdentityCreate(
                    scientific_name="Quercus recheckrefresh", common_name="Original common"
                ),
            )
            _add_plant(session, id_refresh)
            taxonomy_service.confirm(
                session,
                id_refresh.id,
                TaxonomyLinkWrite(
                    source_taxon_id=SP_REFRESH_STALE,
                    checksum=WFO_CHECKSUM,
                    expected_version=None,
                    identity_updated_at=id_refresh.updated_at,
                ),
                wfo_src,
                method="catalog_selection",
            )
            id_refresh.common_name = "Updated common"
            id_refresh.updated_at = id_refresh.updated_at + timedelta(seconds=5)
            refresh_link = session.get(WfoLink, id_refresh.id)
            assert refresh_link is not None
            other_release = {**refresh_link.evidence}
            other_release["source"] = {
                **cast(dict[str, object], other_release["source"]),
                "checksum": "0" * 64,
            }
            refresh_link.evidence = other_release
            session.flush()

            # 3. link (unlinked exact accepted match; will trigger WCVP follow-up count - Q3)
            id_link = create_botanical_identity(
                session, BotanicalIdentityCreate(scientific_name="Quercus rechecklink")
            )
            _add_plant(session, id_link)

            # 4. wcvp (WFO catalog_selection linked, no WCVP, empty native range -> applies range)
            id_wcvp_empty = create_botanical_identity(
                session, BotanicalIdentityCreate(scientific_name="Quercus recheckwcvpempty")
            )
            _add_plant(session, id_wcvp_empty)
            taxonomy_service.confirm(
                session,
                id_wcvp_empty.id,
                TaxonomyLinkWrite(
                    source_taxon_id=SP_WCVP_EMPTY_RANGE,
                    checksum=WFO_CHECKSUM,
                    expected_version=None,
                    identity_updated_at=id_wcvp_empty.updated_at,
                ),
                wfo_src,
                method="catalog_selection",
            )

            # 5. wcvp with EXISTING native range (R4: never overwrite non-empty native ranges)
            id_wcvp_keep = create_botanical_identity(
                session, BotanicalIdentityCreate(scientific_name="Quercus recheckwcvpkeep")
            )
            _add_plant(session, id_wcvp_keep)
            taxonomy_service.confirm(
                session,
                id_wcvp_keep.id,
                TaxonomyLinkWrite(
                    source_taxon_id=SP_WCVP_NONEMPTY_RANGE,
                    checksum=WFO_CHECKSUM,
                    expected_version=None,
                    identity_updated_at=id_wcvp_keep.updated_at,
                ),
                wfo_src,
                method="catalog_selection",
            )
            italy = session.scalar(
                select(GeographicPlace).where(GeographicPlace.source_code == "IT").limit(1)
            )
            assert italy is not None
            session.add(BotanicalProfile(botanical_identity_id=id_wcvp_keep.id))
            session.flush()
            session.add(
                BotanicalProfileNativeRange(
                    botanical_profile_id=id_wcvp_keep.id, geographic_place_id=italy.id
                )
            )
            session.flush()

            # 6. review: synonym, homonym, cultivar, no-match, synthetic Golden
            id_syn = create_botanical_identity(
                session, BotanicalIdentityCreate(scientific_name="Quercus rechecksyn")
            )
            _add_plant(session, id_syn)
            id_hom = create_botanical_identity(
                session, BotanicalIdentityCreate(scientific_name="Quercus recheckhomonym")
            )
            _add_plant(session, id_hom)
            id_cult = create_botanical_identity(
                session,
                BotanicalIdentityCreate(
                    scientific_name="Quercus rechecklink", cultivar_name="Fastigiata"
                ),
            )
            _add_plant(session, id_cult)
            id_nomatch = create_botanical_identity(
                session, BotanicalIdentityCreate(scientific_name="Quercus totallymissing")
            )
            _add_plant(session, id_nomatch)
            id_golden = create_botanical_identity(
                session, BotanicalIdentityCreate(scientific_name="Golden recheck")
            )
            _add_plant(session, id_golden)

            # 7. Unrepresented identity (only visible under scope="all", not "represented" - Q1)
            id_unrep = create_botanical_identity(
                session, BotanicalIdentityCreate(scientific_name="Quercus unrepnomatch")
            )
            session.commit()

            assert id_wcvp_empty.id in _enrichment_review_identity_ids(session, [id_wcvp_empty.id])

        rep_ids = [
            str(item.id)
            for item in (
                id_ok,
                id_refresh,
                id_link,
                id_wcvp_empty,
                id_wcvp_keep,
                id_syn,
                id_hom,
                id_cult,
                id_nomatch,
                id_golden,
            )
        ]

        # Scope delta checks: represented (+10, excludes id_unrep) vs all (+11, includes id_unrep).
        status_rep_full, _, body_rep_full = request(
            "POST",
            "/api/v1/taxonomy/recheck/preview",
            body={"scope": "represented"},
            headers=read_headers,
        )
        assert status_rep_full == 200
        assert body_rep_full["counts"]["total"] - base_rep["counts"]["total"] == 10
        assert str(id_unrep.id) not in {
            item["identity_id"] for item in body_rep_full["review_items"]
        }

        status_all, _, body_all = request(
            "POST",
            "/api/v1/taxonomy/recheck/preview",
            body={"scope": "all"},
            headers=read_headers,
        )
        assert status_all == 200
        assert body_all["counts"]["total"] - base_all["counts"]["total"] == 11
        assert str(id_unrep.id) in {item["identity_id"] for item in body_all["review_items"]}

        # Scoped preview for our 10 represented identities (isolated from any foreign DB rows).
        status_rep, _, body = request(
            "POST",
            "/api/v1/taxonomy/recheck/preview",
            body={"scope": "represented", "identity_ids": rep_ids},
            headers=read_headers,
        )
        assert status_rep == 200
        assert body["source_available"] is True
        assert body["wcvp_available"] is True
        assert body["counts"] == {
            "total": 10,
            "ok": 1,
            "refresh": 1,
            "link": 2,
            "wcvp": 2,
            "review": 4,
            "excluded": 0,
        }
        review_by_id = {item["identity_id"]: item for item in body["review_items"]}
        assert str(id_syn.id) in review_by_id
        assert "synonym" in review_by_id[str(id_syn.id)]["reason_sentence"].lower()
        assert str(id_hom.id) in review_by_id
        assert "homonym" in review_by_id[str(id_hom.id)]["reason_sentence"].lower()
        assert len(review_by_id[str(id_hom.id)]["candidates"]) == 2
        # ENRICHMENT-005: a cultivar links to its exact accepted species.
        assert str(id_cult.id) not in review_by_id
        assert str(id_nomatch.id) in review_by_id
        assert str(id_golden.id) in review_by_id
        assert str(id_unrep.id) not in review_by_id

        # Tampered actions rejected with 409 (R3)
        tampered_actions = list(body["actions"])
        tampered_actions[0] = {**tampered_actions[0], "target_wfo_id": "wfo-0000009999"}
        bad_status, _, _ = request(
            "POST",
            "/api/v1/taxonomy/recheck/apply",
            body={
                "confirmation_token": body["confirmation_token"],
                "outcomes": ["refresh", "link", "wcvp"],
                "actions": tampered_actions,
                "identity_ids": rep_ids,
            },
            headers=write_headers,
        )
        assert bad_status == 409

        # Apply only our own seeded identities
        app_status, _, app_body = request(
            "POST",
            "/api/v1/taxonomy/recheck/apply",
            body={
                "confirmation_token": body["confirmation_token"],
                "outcomes": ["refresh", "link", "wcvp"],
                "actions": body["actions"],
                "identity_ids": rep_ids,
            },
            headers=write_headers,
        )
        assert app_status == 200
        assert app_body["applied"] == 5
        assert app_body["skipped_changed"] == 0
        assert app_body["failed"] == 0
        # Q3: newly linked id_link is WCVP auto-eligible!
        assert app_body["wcvp_follow_up_count"] == 2

        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as verify:
            # Q2: refresh preserved method="catalog_selection" and added last_recheck
            refreshed_link = verify.get(WfoLink, id_refresh.id)
            assert refreshed_link is not None
            assert refreshed_link.evidence["method"] == "catalog_selection"
            last_recheck = refreshed_link.evidence["last_recheck"]
            assert isinstance(last_recheck, dict)
            assert last_recheck["method"] == "bulk_recheck"
            assert last_recheck["wfo_version"] == "2026-06"
            assert id_refresh.id in _enrichment_review_identity_ids(verify, [id_refresh.id])

            # New link used method="bulk_recheck"
            new_link = verify.get(WfoLink, id_link.id)
            assert new_link is not None
            assert new_link.evidence["method"] == "bulk_recheck"
            assert "last_recheck" not in new_link.evidence

            # WCVP linked and CATALOG badge cleared
            assert verify.get(WcvpLink, id_wcvp_empty.id) is not None
            assert id_wcvp_empty.id not in _enrichment_review_identity_ids(
                verify, [id_wcvp_empty.id]
            )
            assert len(enrichment_service.current_ids(verify, id_wcvp_empty.id)) == 1

            # R4: Never overwrite non-empty native ranges
            assert verify.get(WcvpLink, id_wcvp_keep.id) is not None
            assert enrichment_service.current_ids(verify, id_wcvp_keep.id) == [italy.id]

            # R4: Never change scientific/cultivar/common names, never merge, never delete links
            fresh_refresh = verify.get(BotanicalIdentity, id_refresh.id)
            assert fresh_refresh is not None
            assert fresh_refresh.scientific_name == "Quercus recheckrefresh"
            assert fresh_refresh.common_name == "Updated common"
            assert fresh_refresh.merged_into_id is None
            fresh_cult = verify.get(BotanicalIdentity, id_cult.id)
            assert fresh_cult is not None
            assert fresh_cult.cultivar_name == "Fastigiata"
            cultivar_link = verify.get(WfoLink, id_cult.id)
            assert cultivar_link is not None
            assert cultivar_link.external_id == SP_LINK_EXACT
            assert verify.get(WfoLink, id_ok.id) is not None
            # R1: Synthetic golden was never linked
            assert verify.get(WfoLink, id_golden.id) is None
    finally:
        app.dependency_overrides.pop(taxonomy_api.source_dependency, None)
        app.dependency_overrides.pop(taxonomy_api.wcvp_source_dependency, None)


def test_recheck_apply_stale_between_preview_and_apply_commits_others(
    database_connection: Connection,
    authenticated_browser: tuple[str, str],
    tmp_path: Path,
) -> None:
    wfo_src, wcvp_src = _build_sources(tmp_path)
    cookie, csrf = authenticated_browser
    read_headers = {"cookie": cookie, "origin": ORIGIN}
    write_headers = {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}

    with Session(
        bind=database_connection, join_transaction_mode="create_savepoint", expire_on_commit=False
    ) as session:
        id_changed = create_botanical_identity(
            session, BotanicalIdentityCreate(scientific_name="Quercus rechecklink")
        )
        _add_plant(session, id_changed)
        id_clean = create_botanical_identity(
            session, BotanicalIdentityCreate(scientific_name="Quercus recheckok")
        )
        _add_plant(session, id_clean)
        session.commit()

    own_ids = [str(id_changed.id), str(id_clean.id)]

    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: wfo_src
    app.dependency_overrides[taxonomy_api.wcvp_source_dependency] = lambda: wcvp_src
    try:
        prev_status, _, prev = request(
            "POST",
            "/api/v1/taxonomy/recheck/preview",
            body={"scope": "represented", "identity_ids": own_ids},
            headers=read_headers,
        )
        assert prev_status == 200
        assert prev["counts"]["link"] == 2

        # Modify one identity between preview and apply
        with Session(
            bind=database_connection,
            join_transaction_mode="create_savepoint",
            expire_on_commit=False,
        ) as session:
            row = session.get(BotanicalIdentity, id_changed.id)
            assert row is not None
            row.common_name = "Edited concurrently"
            row.updated_at = datetime.now(UTC) + timedelta(seconds=30)
            session.commit()

        res_status, _, body = request(
            "POST",
            "/api/v1/taxonomy/recheck/apply",
            body={
                "confirmation_token": prev["confirmation_token"],
                "outcomes": ["link"],
                "actions": prev["actions"],
                "identity_ids": own_ids,
            },
            headers=write_headers,
        )
        assert res_status == 200
        assert body["applied"] == 1
        assert body["skipped_changed"] == 1
        assert body["failed"] == 0

        with Session(bind=database_connection, join_transaction_mode="create_savepoint") as verify:
            assert verify.get(WfoLink, id_changed.id) is None
            assert verify.get(WfoLink, id_clean.id) is not None
    finally:
        app.dependency_overrides.pop(taxonomy_api.source_dependency, None)
        app.dependency_overrides.pop(taxonomy_api.wcvp_source_dependency, None)


def test_recheck_refused_in_demo_readonly(
    database_connection: Connection,
    tmp_path: Path,
) -> None:
    marker_root = tmp_path / "attachments"
    marker_root.mkdir()
    (marker_root / DEMO_MARKER_FILENAME).write_text("demo", encoding="utf-8")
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

    def _override_db() -> Any:
        yield from override_database(database_connection)

    with patch("florabase.main.get_settings", return_value=demo_settings):
        demo_app = create_app()

    demo_app.dependency_overrides[get_database_session] = _override_db
    demo_app.dependency_overrides[get_settings] = lambda: demo_settings

    async def _run() -> None:
        transport = httpx.ASGITransport(app=demo_app)
        async with httpx.AsyncClient(transport=transport, base_url=ORIGIN) as ac:
            resp = await ac.post(
                "/api/v1/taxonomy/recheck/apply",
                json={"confirmation_token": "1.a.b", "outcomes": ["link"], "actions": []},
                headers={"Origin": ORIGIN},
            )
            assert resp.status_code == 403
            assert resp.json()["detail"]["code"] == "demo_read_only"

    asyncio.run(_run())
