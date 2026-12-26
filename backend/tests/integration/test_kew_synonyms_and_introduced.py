"""PostgreSQL integration tests for Kew WCVP synonyms & introduced countries (ENRICHMENT-011)."""

from __future__ import annotations

import asyncio
import csv
import io
import json
import sqlite3
import zipfile
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import pytest
from sqlalchemy import Connection, delete, select
from sqlalchemy.orm import Session

from florabase.botanical_identities import api as identities_api
from florabase.botanical_identities.model import BotanicalIdentity, BotanicalIdentityName
from florabase.botanical_identities.reconciliation import merge_duplicate_identity
from florabase.botanical_identities.schemas import (
    BotanicalIdentityCreate,
    DuplicateIdentityMergeWrite,
    OperatorSynonymCreate,
)
from florabase.botanical_identities.service import (
    add_operator_synonym,
    create_botanical_identity,
    delete_botanical_identity,
    list_identity_synonyms,
    search_kew_synonym_matches,
)
from florabase.botanical_profiles.model import BotanicalProfileNativeRange
from florabase.data_export.service import ExportOptions, stream_export
from florabase.enrichment_sources.registry import RunContext
from florabase.enrichment_sources.service import (
    list_enrichment_identities,
    run_bulk_enrichment,
    run_sources,
    set_excluded,
    set_source_enabled,
)
from florabase.enrichment_sources.state import (
    INTRODUCED_RANGES_KEY,
    SourceResult,
    clear_scheduled_markers,
    introduced_ranges,
    mark_sources_scheduled,
    record_state,
    set_accepted_areas,
)
from florabase.import_export.service import export_csv
from florabase.main import app
from florabase.native_range_enrichment import api as range_api
from florabase.native_range_enrichment import kew_data
from florabase.native_range_enrichment import service as range_service
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.source import (
    DEFAULT_VERSION,
    RELEASES,
    SCHEMA,
    SourceMetadata,
    WcvpSource,
    WcvpVersion,
)
from florabase.reference_catalog.bulk import bulk_add_from_catalog
from florabase.reference_catalog.schemas import BulkCatalogAddRequest
from florabase.search.service import SearchFilters
from florabase.search.service import search as search_records
from florabase.taxonomy import api as taxonomy_api
from florabase.taxonomy import recheck as taxonomy_recheck
from florabase.taxonomy.schemas import TaxonomyRecheckPreviewRequest
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import CODE, ROOT, WfoMetadata, WfoSource

from .test_supplier_api import ORIGIN, request
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration

FAMILY = "wfo-4000009001"
GENUS_SOL = "wfo-4000009002"
GENUS_BRA = "wfo-4000009003"
WFO_TOMATO = "wfo-0000009001"
WFO_CABBAGE = "wfo-0000009002"


def _dist(
    loc_id: str,
    area_code: str,
    area: str,
    *,
    introduced: str = "0",
    extinct: str = "0",
    doubtful: str = "0",
) -> dict[str, str]:
    return {
        "plant_locality_id": loc_id,
        "area_code_l3": area_code,
        "area": area,
        "region": "",
        "continent": "",
        "introduced": introduced,
        "extinct": extinct,
        "location_doubtful": doubtful,
    }


def _build_wcvp_sqlite(
    path: Path,
    *,
    version: WcvpVersion = DEFAULT_VERSION,
    taxa_rows: list[tuple[str, str, str, str, str, str]],
    dist_rows: list[tuple[str, str, dict[str, str]]],
) -> WcvpSource:
    conn = sqlite3.connect(path)
    try:
        for _obj_type, _name, _tbl, sql in sorted(SCHEMA, key=lambda x: (x[0] != "table", x[1])):
            if sql is not None:
                conn.execute(sql)
        meta = SourceMetadata.for_release(version, "2026-06-04T00:00:00+00:00")
        conn.execute("INSERT INTO metadata VALUES (?)", (meta.model_dump_json(),))
        for ext_id, name, auth, rank, status, acc_id in taxa_rows:
            conn.execute(
                "INSERT INTO taxa VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (ext_id, name, auth, rank, status, acc_id, "", "1", name.casefold(), "", "", ""),
            )
        for loc_id, ext_id, payload in dist_rows:
            conn.execute(
                "INSERT INTO distributions VALUES (?,?,?)",
                (loc_id, ext_id, json.dumps({"plant_name_id": ext_id, **payload})),
            )
        conn.commit()
    finally:
        conn.close()
    return WcvpSource(path, version)


def _build_sources(tmp_path: Path) -> tuple[WfoSource, WcvpSource]:
    taxa = [
        (ROOT, "Plantae", "", "kingdom", CODE),
        (FAMILY, "Solanaceae", "Juss.", "family", ROOT),
        (GENUS_SOL, "Solanum", "L.", "genus", FAMILY),
        (GENUS_BRA, "Brassica", "L.", "genus", FAMILY),
        (WFO_TOMATO, "Solanum lycopersicum", "L.", "species", GENUS_SOL),
        (WFO_CABBAGE, "Brassica oleracea", "L.", "species", GENUS_BRA),
    ]
    names = [
        {"ID": ident, "scientificName": name, "authorship": auth, "rank": rank}
        for ident, name, auth, rank, _p in taxa
    ]
    concepts = [
        {"ID": ident, "nameID": ident, "parentID": parent}
        for ident, _name, _auth, _rank, parent in taxa
    ]
    wfo_path = tmp_path / "wfo.sqlite"
    build_wfo_index(wfo_path, names, concepts, [], WfoMetadata(retrieved_at="2026-10-09T14:48:29Z"))
    wcvp = _build_wcvp_sqlite(
        tmp_path / "wcvp_v16.sqlite",
        version="16",
        taxa_rows=[
            ("2932342", "Solanum lycopersicum", "L.", "Species", "Accepted", "2932342"),
            ("1001", "Amatula flava", "Medik.", "Species", "Synonym", "2932342"),
            ("1002", "Amatula rubra", "Medik.", "Species", "Synonym", "2932342"),
            ("1003", "Lycopersicon esculentum", "Mill.", "Species", "Synonym", "2932342"),
            ("1004", "Lycopersicon lycopersicum", "(L.) H.Karst.", "Species", "Synonym", "2932342"),
            ("1005", "Solanum humboldtii", "Willd.", "Species", "Synonym", "2932342"),
            (
                "1006",
                "Lycopersicon cerasiforme var. cognitum",
                "Mazk.",
                "Variety",
                "Synonym",
                "2932342",
            ),
            ("1007", "Paeonia misapplied", "Thunb.", "Species", "Misapplied", "2932342"),
            ("1008", "Lycopersicon pyriforme", "Dunal", "Species", "Illegitimate", "2932342"),
            ("1009", "Lycopersicon invalidum", "X.", "Species", "Invalid", "2932342"),
            ("1010", "Solanum lycopersicon", "L.", "Species", "Orthographic", "2932342"),
            ("2682457", "Brassica oleracea", "L.", "Species", "Accepted", "2682457"),
            ("2001", "Brassica capitata", "DC.", "Species", "Synonym", "2682457"),
            ("2002", "Brassica alboglabra", "L.H.Bailey", "Species", "Synonym", "2682457"),
            ("2003", "Brassica campestris var. sotetsuna", "X.", "Variety", "Synonym", "2682457"),
        ],
        dist_rows=[
            # Tomato: native in Peru; introduced in Austria (whole), Canary Is. (part of ES),
            # Korea (unplaced split); extinct & doubtful rows must never appear.
            ("d1", "2932342", _dist("d1", "PER", "Peru", introduced="0")),
            ("d2", "2932342", _dist("d2", "AUT", "Austria", introduced="1")),
            ("d3", "2932342", _dist("d3", "CNY", "Canary Is.", introduced="1")),
            ("d4", "2932342", _dist("d4", "KOR", "Korea", introduced="1")),
            ("d5", "2932342", _dist("d5", "ITA", "Italy", introduced="1", extinct="1")),
            ("d6", "2932342", _dist("d6", "FRA", "France", introduced="1", doubtful="1")),
            # Cabbage: native in Spain (SPA) AND introduced in Canary Is. (CNY -> ES part!)
            ("d10", "2682457", _dist("d10", "SPA", "Spain", introduced="0")),
            ("d11", "2682457", _dist("d11", "CNY", "Canary Is.", introduced="1")),
            ("d12", "2682457", _dist("d12", "KOR", "Korea", introduced="1")),
        ],
    )
    return WfoSource(wfo_path), wcvp


@pytest.fixture
def wired_sources(tmp_path: Path) -> Iterator[tuple[WfoSource, WcvpSource]]:
    wfo, wcvp = _build_sources(tmp_path)
    app.dependency_overrides[identities_api.wfo_source_dependency] = lambda: wfo
    app.dependency_overrides[identities_api.wcvp_v16_source_dependency] = lambda: wcvp
    app.dependency_overrides[range_api.source_dependency] = lambda: wcvp
    app.dependency_overrides[taxonomy_api.source_dependency] = lambda: wfo
    app.dependency_overrides[taxonomy_api.wcvp_source_dependency] = lambda: wcvp
    try:
        yield wfo, wcvp
    finally:
        for dep in (
            identities_api.wfo_source_dependency,
            identities_api.wcvp_v16_source_dependency,
            range_api.source_dependency,
            taxonomy_api.source_dependency,
            taxonomy_api.wcvp_source_dependency,
        ):
            app.dependency_overrides.pop(dep, None)


def _headers(authenticated_browser: tuple[str, str]) -> dict[str, str]:
    cookie, csrf = authenticated_browser
    return {"cookie": cookie, "origin": ORIGIN, "x-csrf-token": csrf}


def _get_query(url: str, *, cookie: str) -> tuple[int, Any]:
    async def _run() -> tuple[int, Any]:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=ORIGIN
        ) as client:
            resp = await client.get(url, headers={"cookie": cookie})
            return resp.status_code, resp.json()

    return asyncio.run(_run())


def test_python_and_sql_read_guard_parity(database_connection: Connection) -> None:
    """Python and SQL read guards must agree on every normalization & staleness edge case."""
    meta = SourceMetadata.for_release("16", "2026-06-04T00:00:00+00:00").model_dump(mode="json")
    now = datetime.now(UTC)

    cases: list[tuple[str, str, str | None, dict[str, Any], dict[str, Any], bool, bool, bool]] = [
        # (label, sci, cv, snapshot, source, excluded, expected_link, expected_syn)
        (
            "exact",
            "Solanum lycopersicum",
            None,
            {"scientific_name": "Solanum lycopersicum", "cultivar_name": None},
            meta,
            False,
            True,
            True,
        ),
        (
            "case_and_double_spaces",
            "Solanum aethiopicum",
            None,
            {"scientific_name": "  SOLANUM   aethiopicum ", "cultivar_name": ""},
            meta,
            False,
            True,
            True,
        ),
        (
            "cultivar_null_vs_spaces",
            "Solanum betaceum",
            None,
            {"scientific_name": "Solanum betaceum", "cultivar_name": "   "},
            meta,
            False,
            True,
            True,
        ),
        (
            "cultivar_match",
            "Solanum lycopersicum",
            "San Marzano",
            {"scientific_name": "Solanum lycopersicum", "cultivar_name": "san  marzano"},
            meta,
            False,
            True,
            True,
        ),
        (
            "cultivar_mismatch",
            "Solanum lycopersicum",
            "Roma",
            {"scientific_name": "Solanum lycopersicum", "cultivar_name": "San Marzano"},
            meta,
            False,
            False,
            False,
        ),
        (
            "hybrid_sign_match",
            "Rosa \u00d7 canina",
            None,
            {"scientific_name": "rosa \u00d7 canina", "cultivar_name": None},
            meta,
            False,
            True,
            True,
        ),
        (
            "hybrid_sign_mismatch_x_vs_times",
            "Rosa \u00d7 alba",
            None,
            {"scientific_name": "Rosa x alba", "cultivar_name": None},
            meta,
            False,
            False,
            False,
        ),
        (
            "malformed_snapshot_missing_sci",
            "Solanum nigrum",
            None,
            {"cultivar_name": None},
            meta,
            False,
            False,
            False,
        ),
        (
            "malformed_snapshot_numeric_cv",
            "Solanum tuberosum",
            None,
            {"scientific_name": "Solanum tuberosum", "cultivar_name": 42},
            meta,
            False,
            False,
            False,
        ),
        (
            "excluded_wcvp",
            "Solanum melongena",
            None,
            {"scientific_name": "Solanum melongena", "cultivar_name": None},
            meta,
            True,
            False,
            False,
        ),
        (
            "other_release_version",
            "Solanum dulcamara",
            None,
            {"scientific_name": "Solanum dulcamara", "cultivar_name": None},
            {**meta, "version": "15"},
            False,
            True,
            False,  # link active, but synonym row stored under version "16" does not match "15"
        ),
    ]

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        for idx, (label, sci, cv, snapshot, src, excluded, exp_link, exp_syn) in enumerate(cases):
            ident = create_botanical_identity(
                session,
                BotanicalIdentityCreate(scientific_name=sci, cultivar_name=cv),
            )
            link = WcvpLink(
                identity_id=ident.id,
                external_id=f"ext-{idx}",
                taxon={"external_id": f"ext-{idx}", "name": sci},
                source=src,
                identity_snapshot=snapshot,
            )
            session.add(link)
            if excluded:
                set_excluded(session, ident.id, "wcvp", True)
            syn = BotanicalIdentityName(
                botanical_identity_id=ident.id,
                scientific_name=f"Syn {label}",
                cultivar_name=None,
                common_name=None,
                authorship="L.",
                status_kind="source_synonym",
                source_provider="wcvp",
                source_version="16",
                source_taxon_id=f"syn-{idx}",
                accepted_source_taxon_id=f"ext-{idx}",
                origin_identity_id=None,
                effective_from=now,
                superseded_at=now,
                created_at=now,
            )
            session.add(syn)
            session.flush()

            py_link = kew_data.is_active_wcvp_link_for_identity(session, ident, link)
            sql_link = bool(
                session.scalar(
                    select(BotanicalIdentity.id)
                    .join(WcvpLink, WcvpLink.identity_id == BotanicalIdentity.id)
                    .where(
                        BotanicalIdentity.id == ident.id,
                        kew_data.active_wcvp_link_sql_clause(),
                    )
                )
            )
            assert py_link is exp_link, f"{label}: python link={py_link}, expected {exp_link}"
            assert sql_link is exp_link, f"{label}: sql link={sql_link}, expected {exp_link}"

            sql_syn = bool(
                session.scalar(
                    select(BotanicalIdentityName.id)
                    .join(
                        BotanicalIdentity,
                        BotanicalIdentity.id == BotanicalIdentityName.botanical_identity_id,
                    )
                    .where(
                        BotanicalIdentityName.id == syn.id,
                        kew_data.active_wcvp_synonym_sql_clause(),
                    )
                )
            )
            assert sql_syn is exp_syn, f"{label}: sql syn={sql_syn}, expected {exp_syn}"

        # Globally disabled WCVP: both Python and SQL return False for the exact-match case
        set_source_enabled(session, "wcvp", False)
        session.flush()
        first_ident = session.scalar(
            select(BotanicalIdentity).where(
                BotanicalIdentity.scientific_name == "Solanum lycopersicum",
                BotanicalIdentity.cultivar_name.is_(None),
            )
        )
        assert first_ident is not None
        first_link = session.get(WcvpLink, first_ident.id)
        assert kew_data.is_active_wcvp_link_for_identity(session, first_ident, first_link) is False
        assert (
            session.scalar(
                select(BotanicalIdentity.id)
                .join(WcvpLink, WcvpLink.identity_id == BotanicalIdentity.id)
                .where(
                    BotanicalIdentity.id == first_ident.id,
                    kew_data.active_wcvp_link_sql_clause(),
                )
            )
            is None
        )
        session.rollback()


def test_full_kew_lifecycle_search_owner_wins_merge_export(
    authenticated_browser: tuple[str, str],
    wired_sources: tuple[WfoSource, WcvpSource],
    database_connection: Connection,
    tmp_path: Path,
) -> None:
    wfo, wcvp = wired_sources
    headers = _headers(authenticated_browser)
    cookie, _ = authenticated_browser

    # 1. Create tomato: automatic local enrichment links WFO + WCVP and writes Kew data.
    code, _, created = request(
        "POST",
        "/api/v1/botanical-identities",
        headers=headers,
        body={"scientific_name": "Solanum lycopersicum"},
    )
    assert code == 201
    tomato_id = created["id"]

    # Directory list response has no source_synonym rows and stays identical after refresh
    code1, _, list_before = request(
        "GET", "/api/v1/botanical-identities", headers={"cookie": cookie}
    )
    assert code1 == 200
    tomato_row = next(r for r in list_before if r["id"] == tomato_id)
    assert tomato_row["synonyms"] == []

    # Refresh replaces the set atomically; unfiltered list stays byte-for-byte identical
    code_ref, _, _ = request(
        "POST",
        f"/api/v1/botanical-identities/{tomato_id}/enrichment-sources/refresh",
        headers=headers,
    )
    assert code_ref == 200
    code2, _, list_after = request(
        "GET", "/api/v1/botanical-identities", headers={"cookie": cookie}
    )
    assert code2 == 200
    assert json.dumps(list_before, sort_keys=True) == json.dumps(list_after, sort_keys=True)

    # 2. Check GET /kew-data: species first, misapplied/illegitimate/invalid/orthographic absent,
    #    introduced countries + unplaced areas present, extinct & doubtful absent.
    code_kew, _, kew = request(
        "GET",
        f"/api/v1/botanical-identities/{tomato_id}/native-range-enrichment/kew-data",
        headers={"cookie": cookie},
    )
    assert code_kew == 200
    assert kew["available"] is True
    assert kew["taxon_name"] == "Solanum lycopersicum"
    syn_names = [s["name"] for s in kew["synonyms"]]
    assert syn_names[:5] == [
        "Amatula flava",
        "Amatula rubra",
        "Lycopersicon esculentum",
        "Lycopersicon lycopersicum",
        "Solanum humboldtii",
    ]
    assert syn_names[5:] == ["Lycopersicon cerasiforme var. cognitum"]
    for forbidden in (
        "Paeonia misapplied",
        "Lycopersicon pyriforme",
        "Lycopersicon invalidum",
        "Solanum lycopersicon",
    ):
        assert forbidden not in syn_names

    intro_codes = {c["source_code"]: c for c in kew["introduced_countries"]}
    assert set(intro_codes) == {"AT", "ES"}
    assert intro_codes["AT"]["coverage"] == "whole"
    assert intro_codes["ES"]["coverage"] == "part"
    assert intro_codes["ES"]["source_areas"] == ["Canary Is."]
    assert "IT" not in intro_codes  # extinct excluded
    assert "FR" not in intro_codes  # doubtful excluded
    assert kew["unplaced_introduced_areas"] == [{"code": "KOR", "name": "Korea"}]

    # Introduced countries were NEVER written into botanical_profile_native_ranges
    code_nr, _, nr = request(
        "GET",
        f"/api/v1/botanical-identities/{tomato_id}/profile/native-ranges",
        headers={"cookie": cookie},
    )
    assert code_nr == 200
    nr_names = [item["geographic_place_name"] for item in nr]
    _, _, src_states = request(
        "GET",
        f"/api/v1/botanical-identities/{tomato_id}/enrichment-sources",
        headers={"cookie": cookie},
    )
    assert "Peru" in nr_names, f"nr={nr}, states={src_states}"
    assert "Austria" not in nr_names
    assert "Spain" not in nr_names

    # GET /synonyms and GET /reconciliation exclude source_synonym
    _, _, syn_api = request(
        "GET", f"/api/v1/botanical-identities/{tomato_id}/synonyms", headers={"cookie": cookie}
    )
    assert syn_api == []
    _, _, recon_api = request(
        "GET",
        f"/api/v1/botanical-identities/{tomato_id}/reconciliation",
        headers={"cookie": cookie},
    )
    assert all(item["status_kind"] != "source_synonym" for item in recon_api["former_names"])

    # 3. Search hits by Kew synonym (directory kew-synonym-matches, global search, enrichment page)
    code_m, matches = _get_query(
        "/api/v1/botanical-identities/kew-synonym-matches?q=Lycopersicon%20esculentum",
        cookie=cookie,
    )
    assert code_m == 200
    assert matches == [{"identity_id": tomato_id, "matched_name": "Lycopersicon esculentum"}]

    # Escaping % and _
    code_esc, esc_matches = _get_query(
        "/api/v1/botanical-identities/kew-synonym-matches?q=%25%25",
        cookie=cookie,
    )
    assert code_esc == 200
    assert esc_matches == []

    # 4. Owner's synonym wins (order A: Kew exists first, then add identical owner synonym)
    code_add, _, _ = request(
        "POST",
        f"/api/v1/botanical-identities/{tomato_id}/synonyms",
        headers=headers,
        body={"scientific_name": "Lycopersicon esculentum"},
    )
    assert code_add == 201
    # Must not appear twice: hidden from kew-data, present in /synonyms, survives refresh
    _, _, kew_after_owner = request(
        "GET",
        f"/api/v1/botanical-identities/{tomato_id}/native-range-enrichment/kew-data",
        headers={"cookie": cookie},
    )
    assert "Lycopersicon esculentum" not in [s["name"] for s in kew_after_owner["synonyms"]]
    request(
        "POST",
        f"/api/v1/botanical-identities/{tomato_id}/enrichment-sources/refresh",
        headers=headers,
    )
    _, _, syn_after_ref = request(
        "GET", f"/api/v1/botanical-identities/{tomato_id}/synonyms", headers={"cookie": cookie}
    )
    assert [s["scientific_name"] for s in syn_after_ref] == ["Lycopersicon esculentum"]

    # CSV export includes ONLY owner's synonym
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        csv_text = export_csv(session, "botanical-identities")
        rows = list(csv.DictReader(io.StringIO(csv_text)))
        t_csv = next(r for r in rows if r["scientific_name"] == "Solanum lycopersicum")
        assert t_csv["synonyms"] == "Lycopersicon esculentum"

        # Full data export excludes source_synonym rows and strips introduced_ranges
        set_accepted_areas(session, UUID(tomato_id), {"KOR": {"external_id": "2932342"}})
        mark_sources_scheduled(session, UUID(tomato_id), ("wcvp",))
        clear_scheduled_markers(session, UUID(tomato_id), ("wcvp",))
        session.flush()
        # Scheduled markers did NOT lose introduced_ranges
        assert introduced_ranges(session, UUID(tomato_id)) is not None

        zip_bytes = b"".join(stream_export(session, ExportOptions(include_files=False)))
        with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
            readme = zf.read("README.txt").decode("utf-8")
            assert "source synonyms" in readme
            names_csv = list(
                csv.DictReader(
                    io.StringIO(zf.read("botanical_identity_names.csv").decode("utf-8-sig"))
                )
            )
            assert all(r["status_kind"] != "source_synonym" for r in names_csv)
            states_csv = list(
                csv.DictReader(
                    io.StringIO(zf.read("enrichment_source_states.csv").decode("utf-8-sig"))
                )
            )
            wcvp_state_row = next(
                r for r in states_csv if r["identity_id"] == tomato_id and r["source_key"] == "wcvp"
            )
            assert INTRODUCED_RANGES_KEY not in wcvp_state_row["details"]
            assert "accepted_areas" in wcvp_state_row["details"]

        # Global search: owner synonym wins context over Kew synonym; Kew synonym matches when alone
        res_owner = search_records(session, "Lycopersicon", SearchFilters())
        owner_hits = [hit for group in res_owner.groups for hit in group.items]
        hit_owner = next(r for r in owner_hits if str(r.id) == tomato_id)
        assert "Synonym Lycopersicon esculentum" in (hit_owner.context or "")
        res_kew_only = search_records(session, "Amatula flava", SearchFilters())
        kew_hits = [hit for group in res_kew_only.groups for hit in group.items]
        hit_kew = next(r for r in kew_hits if str(r.id) == tomato_id)
        assert "Synonym Amatula flava" in (hit_kew.context or "")

        # Enrichment page search finds by Kew synonym
        enr = list_enrichment_identities(session, q="Amatula flava")
        assert any(str(row.id) == tomato_id for row in enr)

        # 5. Country both native and introduced (Brassica oleracea: ES native + Canary Is. intro)
        cabbage = create_botanical_identity(
            session, BotanicalIdentityCreate(scientific_name="Brassica oleracea")
        )
        # Order B: add owner synonym BEFORE refresh
        add_operator_synonym(
            session, cabbage.id, OperatorSynonymCreate(scientific_name="Brassica capitata")
        )
        session.commit()
        ctx = RunContext(database=session, actor=None, wfo_source=wfo, wcvp_source=wcvp)
        run_sources(ctx, cabbage.id, kinds=("local",))
        cabbage_kew = kew_data.get_kew_data(session, cabbage.id)
        assert "Brassica capitata" not in [s.name for s in cabbage_kew.synonyms]
        assert "Brassica alboglabra" in [s.name for s in cabbage_kew.synonyms]
        assert [s.scientific_name for s in list_identity_synonyms(session, cabbage.id)] == [
            "Brassica capitata"
        ]
        # ES appears in native ranges AND in introduced countries with area name "Canary Is."
        es_intro = next(c for c in cabbage_kew.introduced_countries if c.source_code == "ES")
        assert es_intro.coverage == "part"
        assert es_intro.source_areas == ["Canary Is."]
        native_count = session.scalars(
            select(BotanicalProfileNativeRange).where(
                BotanicalProfileNativeRange.botanical_profile_id == cabbage.id
            )
        ).all()
        assert len(native_count) == 1

        # 6. Identity named with a Kew synonym: never lists its own name as synonym
        syn_named = create_botanical_identity(
            session, BotanicalIdentityCreate(scientific_name="Lycopersicon esculentum")
        )
        range_service.confirm_link(session, syn_named.id, "2932342", RELEASES["16"].checksum, wcvp)
        kew_data.sync_wcvp_kew_data(session, syn_named.id, wcvp)
        syn_named_kew = kew_data.get_kew_data(session, syn_named.id)
        assert syn_named_kew.taxon_name == "Solanum lycopersicum"
        assert "Lycopersicon esculentum" not in [s.name for s in syn_named_kew.synonyms]
        assert "Amatula flava" in [s.name for s in syn_named_kew.synonyms]

        # 7. Merge: duplicate's Kew rows not copied as merged_duplicate,
        #    and survivor's Kew synonym does NOT suppress duplicate's own name as merged_duplicate
        tomato_obj = session.get(BotanicalIdentity, UUID(tomato_id))
        assert tomato_obj is not None
        merge_duplicate_identity(
            session,
            syn_named.id,
            DuplicateIdentityMergeWrite(
                survivor_identity_id=UUID(tomato_id),
                survivor_updated_at=tomato_obj.updated_at,
                duplicate_updated_at=syn_named.updated_at,
            ),
        )
        merged_rows = list(
            session.scalars(
                select(BotanicalIdentityName).where(
                    BotanicalIdentityName.botanical_identity_id == UUID(tomato_id),
                    BotanicalIdentityName.status_kind == "merged_duplicate",
                )
            )
        )
        merged_names = [r.scientific_name for r in merged_rows]
        assert "Amatula flava" not in merged_names
        assert "Amatula rubra" not in merged_names

        # 8. Link changed via PUT /link replaces synonyms & introduced countries
        range_service.confirm_link(session, cabbage.id, "2932342", RELEASES["16"].checksum, wcvp)
        kew_data.sync_wcvp_kew_data(session, cabbage.id, wcvp)
        changed_kew = kew_data.get_kew_data(session, cabbage.id)
        assert changed_kew.taxon_name == "Solanum lycopersicum"
        assert "Brassica alboglabra" not in [s.name for s in changed_kew.synonyms]
        assert "Amatula flava" in [s.name for s in changed_kew.synonyms]

        # 9. Link from another release (v15) is left completely untouched by v16 sync
        v15_meta = SourceMetadata.for_release("15", "2026-01-06T00:00:00+00:00").model_dump(
            mode="json"
        )
        cabbage_link = session.get(WcvpLink, cabbage.id)
        assert cabbage_link is not None
        cabbage_link.source = v15_meta
        session.flush()
        assert kew_data.sync_wcvp_kew_data(session, cabbage.id, wcvp) is False

        # 9b. The same release installed again (new download time) still counts as the same.
        reinstalled = SourceMetadata.for_release("16", "2026-01-01T00:00:00+00:00")
        cabbage_link.source = reinstalled.model_dump(mode="json")
        session.flush()
        assert kew_data.preload_synonyms_for_identities(session, [cabbage.id], wcvp)
        assert kew_data.sync_wcvp_kew_data(session, cabbage.id, wcvp) is True

        # 10. WCVP missing/unavailable: record_state preserves introduced_ranges
        cabbage_meta = SourceMetadata.for_release("16", "2026-06-04T00:00:00+00:00")
        cabbage_link.source = cabbage_meta.model_dump(mode="json")
        record_state(session, cabbage.id, "wcvp", SourceResult("unavailable", "dataset_missing"))
        session.flush()
        assert kew_data.get_kew_data(session, cabbage.id).available is True
        assert len(kew_data.get_kew_data(session, cabbage.id).introduced_countries) == 2

        # 11. Link removed hides Kew data immediately
        session.execute(delete(WcvpLink).where(WcvpLink.identity_id == cabbage.id))
        session.flush()
        assert kew_data.get_kew_data(session, cabbage.id).available is False
        assert search_kew_synonym_matches(session, "Amatula flava") != []  # tomato still has it

        # 12. Taxonomy recheck & bulk catalog add populate Kew data with one-scan preload
        recheck_ident = create_botanical_identity(
            session,
            BotanicalIdentityCreate(scientific_name="Solanum lycopersicum", cultivar_name="Roma"),
        )
        session.commit()
        preview = taxonomy_recheck.preview_recheck(
            session,
            TaxonomyRecheckPreviewRequest(identity_ids=[recheck_ident.id]),
            wfo,
            wcvp,
            None,
        )
        taxonomy_recheck.apply_recheck_actions(session, preview.actions, ["link"], wfo, wcvp)
        preview2 = taxonomy_recheck.preview_recheck(
            session,
            TaxonomyRecheckPreviewRequest(identity_ids=[recheck_ident.id]),
            wfo,
            wcvp,
            None,
        )
        taxonomy_recheck.apply_recheck_actions(session, preview2.actions, ["wcvp"], wfo, wcvp)
        recheck_kew = kew_data.get_kew_data(session, recheck_ident.id)
        assert recheck_kew.available is True
        assert "Lycopersicon esculentum" in [s.name for s in recheck_kew.synonyms]
        assert len(recheck_kew.introduced_countries) == 2

        # Bulk refresh preloads synonyms in one scan
        bulk_resp = run_bulk_enrichment(
            RunContext(database=session, actor=None, wfo_source=wfo, wcvp_source=wcvp),
            [UUID(tomato_id), recheck_ident.id],
        )
        assert bulk_resp.requested == 2

        # Bulk catalog add populates Kew data immediately
        delete_botanical_identity(session, cabbage)
        session.commit()
        cat_resp = bulk_add_from_catalog(
            session,
            BulkCatalogAddRequest(wfo_ids=[WFO_CABBAGE], apply_native_range=False),
            wfo,
            wcvp,
        )
        assert cat_resp.results[0].wcvp_status == "linked"
        cat_id = cat_resp.results[0].identity_id
        assert cat_id is not None
        cat_kew = kew_data.get_kew_data(session, cat_id)
        assert cat_kew.available is True
        assert "Brassica capitata" in [s.name for s in cat_kew.synonyms]
        assert any(c.source_code == "ES" for c in cat_kew.introduced_countries)
