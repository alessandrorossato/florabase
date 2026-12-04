"""Unit tests for browsable local WFO catalogue queries, cursors, cache, and bounded scans."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from unittest.mock import MagicMock
from uuid import uuid7

import pytest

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
from florabase.reference_catalog import browse, cache, cursors
from florabase.reference_catalog.browse import CatalogNotFoundError
from florabase.reference_catalog.cursors import InvalidCursorError
from florabase.taxonomy.snapshot import build_index as build_wfo_index
from florabase.taxonomy.source import (
    CODE,
    ROOT,
    SourcePreparingError,
    SourceUnavailableError,
    WfoMetadata,
    WfoSource,
)

META = WfoMetadata(retrieved_at="2026-10-09T14:48:29Z")

FAM_FAGACEAE = "wfo-4000000101"
FAM_ASTERACEAE = "wfo-4000000102"
FAM_GESNERIACEAE = "wfo-4000000103"

GEN_QUERCUS = "wfo-4000000201"
GEN_HOMONYM_A = "wfo-4000000202"
GEN_HOMONYM_B = "wfo-4000000203"
GEN_HYBRID = "wfo-4000000204"
GEN_FAGUS = "wfo-4000000205"

SP_QUERCUS_ROBUR = "wfo-0000000301"
SP_QUERCUS_ALBA = "wfo-0000000302"
VAR_QUERCUS_ROBUR = "wfo-0000000303"
SYN_QUERCUS_OLD = "wfo-0000000304"
UNPLACED_QUERCUS = "wfo-0000000305"

SP_HOMONYM_A = "wfo-0000000401"
SYN_HOMONYM_A = "wfo-0000000402"
SP_HOMONYM_B = "wfo-0000000403"
SP_HYBRID = "wfo-0000000501"


@pytest.fixture(autouse=True)
def _reset_cache() -> None:
    cache.clear_family_genera_cache()


def _fixture_wfo_data() -> tuple[list[dict[str, str]], list[dict[str, str]], list[dict[str, str]]]:
    names = [
        {"ID": ident, "scientificName": name, "authorship": author, "rank": rank}
        for ident, name, author, rank in [
            (ROOT, "Plantae", "", "kingdom"),
            (FAM_ASTERACEAE, "Asteraceae", "Bercht. & J.Presl", "family"),
            (FAM_FAGACEAE, "Fagaceae", "Dumort.", "family"),
            (FAM_GESNERIACEAE, "Gesneriaceae", "Rich. & Juss.", "family"),
            (GEN_FAGUS, "Fagus", "L.", "genus"),
            (GEN_QUERCUS, "Quercus", "L.", "genus"),
            (GEN_HOMONYM_A, "Homonymia", "Alpha", "genus"),
            (GEN_HOMONYM_B, "Homonymia", "Beta", "genus"),
            (GEN_HYBRID, "\u00d7 Achicodonia", "H.E.Moore", "genus"),
            (SP_QUERCUS_ALBA, "Quercus alba", "L.", "species"),
            (SP_QUERCUS_ROBUR, "Quercus robur", "L.", "species"),
            (VAR_QUERCUS_ROBUR, "Quercus robur var. fastigiata", "Spach", "variety"),
            (SYN_QUERCUS_OLD, "Quercus pedunculata", "Ehrh.", "species"),
            (UNPLACED_QUERCUS, "Quercus incerta", "Anon.", "species"),
            (SP_HOMONYM_A, "Homonymia alpha", "Alpha", "species"),
            (SYN_HOMONYM_A, "Homonymia oldalpha", "Alpha", "species"),
            (SP_HOMONYM_B, "Homonymia beta", "Beta", "species"),
            (SP_HYBRID, "\u00d7 Achicodonia eucodonioides", "(Van Houtte) Hans Wiehler", "species"),
        ]
    ]
    concepts = [
        {"ID": ident, "nameID": ident, "parentID": parent}
        for ident, parent in [
            (ROOT, CODE),
            (FAM_ASTERACEAE, ROOT),
            (FAM_FAGACEAE, ROOT),
            (FAM_GESNERIACEAE, ROOT),
            (GEN_FAGUS, FAM_FAGACEAE),
            (GEN_QUERCUS, FAM_FAGACEAE),
            (GEN_HOMONYM_A, FAM_FAGACEAE),
            (GEN_HOMONYM_B, FAM_ASTERACEAE),
            (GEN_HYBRID, FAM_GESNERIACEAE),
            (SP_QUERCUS_ALBA, GEN_QUERCUS),
            (SP_QUERCUS_ROBUR, GEN_QUERCUS),
            (VAR_QUERCUS_ROBUR, SP_QUERCUS_ROBUR),
            (SP_HOMONYM_A, GEN_HOMONYM_A),
            (SP_HOMONYM_B, GEN_HOMONYM_B),
            (SP_HYBRID, GEN_HYBRID),
        ]
    ]
    synonyms = [
        {
            "ID": SYN_QUERCUS_OLD + "-2026-06",
            "nameID": SYN_QUERCUS_OLD,
            "taxonID": SP_QUERCUS_ROBUR,
        },
        {"ID": SYN_HOMONYM_A + "-2026-06", "nameID": SYN_HOMONYM_A, "taxonID": SP_HOMONYM_A},
    ]
    return names, concepts, synonyms


@pytest.fixture
def wfo_source(tmp_path: Path) -> WfoSource:
    destination = tmp_path / "wfo.sqlite"
    build_wfo_index(destination, *_fixture_wfo_data(), META)
    return WfoSource(destination)


@pytest.fixture
def wcvp_source(tmp_path: Path) -> WcvpSource:
    destination = tmp_path / "wcvp.sqlite"
    taxon = dict.fromkeys(WCVP_NAMES_FIELDS, "") | {
        "plant_name_id": "100",
        "taxon_name": "Quercus robur",
        "taxon_authors": "L.",
        "taxon_rank": "Species",
        "taxon_status": "Accepted",
        "accepted_plant_name_id": "100",
    }
    build_wcvp_index(
        destination,
        [taxon],
        [],
        SourceMetadata.for_release(DEFAULT_VERSION, "2026-10-09T00:00:00Z"),
    )
    return WcvpSource(destination)


def _mock_db(membership: list[tuple[str, object]] | None = None) -> MagicMock:
    db = MagicMock()
    db.execute.return_value.all.return_value = membership or []
    return db


def test_cursor_round_trip_and_invalid_cursor_errors() -> None:
    token = cursors.encode_keyset_cursor("quercus robur", "L.", SP_QUERCUS_ROBUR)
    assert cursors.decode_keyset_cursor(token) == ("quercus robur", "L.", SP_QUERCUS_ROBUR)

    idx_token = cursors.encode_index_cursor(42)
    assert cursors.decode_index_cursor(idx_token) == 42

    for bad in ("", "not-base64!!!", "e30", "W10", "x" * 1025):
        with pytest.raises(InvalidCursorError):
            cursors.decode_keyset_cursor(bad)
        with pytest.raises(InvalidCursorError):
            cursors.decode_index_cursor(bad)

    with pytest.raises(InvalidCursorError):
        cursors.decode_keyset_cursor(idx_token)
    with pytest.raises(InvalidCursorError):
        cursors.decode_index_cursor(token)
    with pytest.raises(InvalidCursorError):
        cursors.decode_index_cursor(cursors._encode_payload({"o": -1}))
    with pytest.raises(InvalidCursorError):
        cursors.decode_index_cursor(cursors._encode_payload({"o": True}))


def test_family_genera_cache_builds_sorts_dedupes_and_shares_concurrent_cold_build(
    wfo_source: WfoSource, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = 0
    original_build = cache._build_cache
    barrier = Barrier(2)

    def counted_build(*args: object, **kwargs: object) -> cache.FamilyGeneraCache:
        nonlocal calls
        calls += 1
        return original_build(*args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(cache, "_build_cache", counted_build)

    def worker() -> cache.FamilyGeneraCache:
        barrier.wait()
        return cache.get_family_genera_cache(wfo_source)

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = list(pool.map(lambda _: worker(), range(2)))

    assert calls == 1
    assert first is second
    assert [f.scientific_name for f in first.families] == [
        "Asteraceae",
        "Fagaceae",
        "Gesneriaceae",
    ]
    assert [g.scientific_name for g in first.genera_by_family[FAM_FAGACEAE]] == [
        "Fagus",
        "Homonymia",
        "Quercus",
    ]
    assert first.homonym_genus_search_names == frozenset({"homonymia"})


def test_search_pagination_filters_fast_path_and_membership(
    wfo_source: WfoSource, wcvp_source: WcvpSource
) -> None:
    linked_id = uuid7()
    db = _mock_db([(SP_QUERCUS_ROBUR, linked_id)])

    page1 = browse.search_wfo(db, wfo_source, wcvp_source, q="Quercus", limit=2)
    assert page1.partial is False
    assert page1.wcvp_available is True
    assert page1.wcvp_preparing is False
    assert page1.next_cursor is not None
    assert len(page1.items) == 2

    page2 = browse.search_wfo(
        db, wfo_source, wcvp_source, q="Quercus", cursor=page1.next_cursor, limit=2
    )
    page3 = browse.search_wfo(
        db, wfo_source, wcvp_source, q="Quercus", cursor=page2.next_cursor, limit=2
    )
    assert page3.next_cursor is None

    all_items = [*page1.items, *page2.items, *page3.items]
    by_id = {row.id: row for row in all_items}
    assert set(by_id) == {
        GEN_QUERCUS,
        SP_QUERCUS_ALBA,
        UNPLACED_QUERCUS,
        SYN_QUERCUS_OLD,
        SP_QUERCUS_ROBUR,
        VAR_QUERCUS_ROBUR,
    }
    assert by_id[SP_QUERCUS_ROBUR].in_collection_identity_id == linked_id
    assert by_id[SYN_QUERCUS_OLD].accepted_id == SP_QUERCUS_ROBUR
    assert by_id[SYN_QUERCUS_OLD].accepted_name == "Quercus robur"
    assert by_id[SYN_QUERCUS_OLD].in_collection_identity_id == linked_id
    assert by_id[SYN_QUERCUS_OLD].selectable is True
    assert by_id[UNPLACED_QUERCUS].selectable is False
    assert by_id[UNPLACED_QUERCUS].unselectable_reason == "unplaced_no_accepted_target"

    # Filtered search (accepted species only)
    species_only = browse.search_wfo(
        db, wfo_source, wcvp_source, q="Quercus", rank="species", include_synonyms=False
    )
    assert [row.id for row in species_only.items] == [SP_QUERCUS_ALBA, SP_QUERCUS_ROBUR]

    # Family fast path
    fam_page = browse.search_wfo(
        db, wfo_source, wcvp_source, q="Fa", rank="family", include_synonyms=False
    )
    assert [row.id for row in fam_page.items] == [FAM_FAGACEAE]

    # Cursor from an earlier prefix is rejected cleanly.
    earlier_cursor = cursors.encode_keyset_cursor("asteraceae", "", FAM_ASTERACEAE)
    with pytest.raises(InvalidCursorError):
        browse.search_wfo(db, wfo_source, wcvp_source, q="Quercus", cursor=earlier_cursor)


def test_bounded_filtered_scan_cap_returns_partial_and_resumes_without_gaps(
    tmp_path: Path, wcvp_source: WcvpSource
) -> None:
    """Ruling 2: broad filtered scans stop at scan_cap, set partial=True, and resume cleanly."""
    names = [
        {"ID": ROOT, "scientificName": "Plantae", "authorship": "", "rank": "kingdom"},
        {"ID": FAM_FAGACEAE, "scientificName": "Fagaceae", "authorship": "", "rank": "family"},
        {"ID": GEN_QUERCUS, "scientificName": "Quercus", "authorship": "", "rank": "genus"},
    ]
    concepts = [
        {"ID": ROOT, "nameID": ROOT, "parentID": CODE},
        {"ID": FAM_FAGACEAE, "nameID": FAM_FAGACEAE, "parentID": ROOT},
        {"ID": GEN_QUERCUS, "nameID": GEN_QUERCUS, "parentID": FAM_FAGACEAE},
    ]
    expected_form_ids: list[str] = []
    for idx in range(1, 61):
        tid = f"wfo-{idx:010d}"
        is_form = idx in {5, 45, 58}
        names.append(
            {
                "ID": tid,
                "scientificName": f"Alpha sp{idx:03d}",
                "authorship": "L.",
                "rank": "form" if is_form else "species",
            }
        )
        concepts.append({"ID": tid, "nameID": tid, "parentID": GEN_QUERCUS})
        if is_form:
            expected_form_ids.append(tid)

    destination = tmp_path / "bounded.sqlite"
    build_wfo_index(destination, names, concepts, [], META)
    source = WfoSource(destination)
    db = _mock_db()

    collected: list[str] = []
    partial_flags: list[bool] = []
    cursor: str | None = None
    pages = 0
    while True:
        pages += 1
        page = browse.search_wfo(
            db,
            source,
            wcvp_source,
            q="Alpha",
            rank="form",
            include_synonyms=False,
            cursor=cursor,
            limit=10,
            scan_cap=20,
        )
        collected.extend(row.id for row in page.items)
        partial_flags.append(page.partial)
        cursor = page.next_cursor
        if cursor is None:
            break
        assert pages < 10

    assert collected == expected_form_ids
    assert partial_flags[0] is True
    assert partial_flags[1] is True
    assert partial_flags[-1] is False


def test_families_genera_hybrid_and_homonym_genus_isolation(
    wfo_source: WfoSource, wcvp_source: WcvpSource
) -> None:
    db = _mock_db()

    fam_p1 = browse.list_families(db, wfo_source, wcvp_source, limit=2)
    assert [row.id for row in fam_p1.items] == [FAM_ASTERACEAE, FAM_FAGACEAE]
    assert fam_p1.next_cursor is not None
    fam_p2 = browse.list_families(db, wfo_source, wcvp_source, cursor=fam_p1.next_cursor, limit=2)
    assert [row.id for row in fam_p2.items] == [FAM_GESNERIACEAE]
    assert fam_p2.next_cursor is None

    genera = browse.list_family_genera(db, wfo_source, wcvp_source, family_id=FAM_FAGACEAE)
    assert [row.id for row in genera.items] == [GEN_FAGUS, GEN_HOMONYM_A, GEN_QUERCUS]

    with pytest.raises(CatalogNotFoundError):
        browse.list_family_genera(db, wfo_source, wcvp_source, family_id="wfo-9999999999")

    # Hybrid genus children use [name + ' ', name + '!') range cleanly.
    hybrid_children = browse.list_genus_taxa(db, wfo_source, wcvp_source, genus_id=GEN_HYBRID)
    assert [row.id for row in hybrid_children.items] == [SP_HYBRID]

    # Homonym genera isolate descendants by ancestor chain.
    hom_a = browse.list_genus_taxa(db, wfo_source, wcvp_source, genus_id=GEN_HOMONYM_A)
    assert {row.id for row in hom_a.items} == {SP_HOMONYM_A, SYN_HOMONYM_A}

    hom_b = browse.list_genus_taxa(db, wfo_source, wcvp_source, genus_id=GEN_HOMONYM_B)
    assert [row.id for row in hom_b.items] == [SP_HOMONYM_B]

    # Non-genus or missing IDs return CatalogNotFoundError.
    with pytest.raises(CatalogNotFoundError):
        browse.list_genus_taxa(db, wfo_source, wcvp_source, genus_id=FAM_FAGACEAE)
    with pytest.raises(CatalogNotFoundError):
        browse.list_genus_taxa(db, wfo_source, wcvp_source, genus_id="wfo-9999999999")


def test_wcvp_probe_and_wfo_unavailable_errors(tmp_path: Path) -> None:
    missing_wcvp = WcvpSource(tmp_path / "missing-wcvp.sqlite")
    assert browse.probe_wcvp_status(missing_wcvp) == (False, False)

    preparing_wcvp = MagicMock(spec=WcvpSource)
    preparing_wcvp.metadata.side_effect = WcvpSourcePreparingError("Preparing")
    assert browse.probe_wcvp_status(preparing_wcvp) == (False, True)

    missing_wfo = WfoSource(tmp_path / "missing-wfo.sqlite")
    with pytest.raises(SourceUnavailableError):
        browse.search_wfo(_mock_db(), missing_wfo, missing_wcvp, q="Quercus")

    preparing_wfo = MagicMock(spec=WfoSource)
    preparing_wfo.connect.side_effect = SourcePreparingError("Preparing WFO")
    with pytest.raises(SourcePreparingError):
        browse.search_wfo(_mock_db(), preparing_wfo, missing_wcvp, q="Quercus")
