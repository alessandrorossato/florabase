"""Unit tests for WCVP synonym querying, sorting, and Kew data helpers (ENRICHMENT-011)."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from florabase.native_range_enrichment.kew_data import (
    is_infraspecific_name,
    sort_kew_synonyms,
)
from florabase.native_range_enrichment.schemas import KewSynonymResponse
from florabase.native_range_enrichment.source import (
    DEFAULT_VERSION,
    SCHEMA,
    SourceMetadata,
    WcvpSource,
)


def _build_wcvp_sqlite(
    path: Path,
    taxa_rows: list[tuple[str, str, str, str, str, str]],
    dist_rows: list[tuple[str, str, dict[str, str]]] | None = None,
    version: str = DEFAULT_VERSION,
) -> WcvpSource:
    conn = sqlite3.connect(path)
    try:
        for _obj_type, _name, _tbl, sql in sorted(SCHEMA, key=lambda x: (x[0] != "table", x[1])):
            if sql is not None:
                conn.execute(sql)
        meta = SourceMetadata.for_release(
            "15" if version == "15" else "16", "2026-06-04T00:00:00+00:00"
        )
        conn.execute("INSERT INTO metadata VALUES (?)", (meta.model_dump_json(),))
        for ext_id, name, auth, rank, status, acc_id in taxa_rows:
            conn.execute(
                "INSERT INTO taxa VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (ext_id, name, auth, rank, status, acc_id, "", "1", name.casefold(), "", "", ""),
            )
        for loc_id, ext_id, payload in dist_rows or []:
            conn.execute(
                "INSERT INTO distributions VALUES (?,?,?)",
                (loc_id, ext_id, json.dumps(payload)),
            )
        conn.commit()
    finally:
        conn.close()
    return WcvpSource(path, "15" if version == "15" else "16")


def test_sort_kew_synonyms_puts_species_before_infraspecific() -> None:
    items = [
        KewSynonymResponse(name="Lycopersicon cerasiforme var. cognitum", authorship="Mazk."),
        KewSynonymResponse(name="Amatula rubra", authorship="Medik."),
        KewSynonymResponse(name="Lycopersicon esculentum f. pyriforme", authorship="C.H.Mull."),
        KewSynonymResponse(name="Lycopersicon esculentum", authorship="Mill."),
        KewSynonymResponse(name="Amatula flava", authorship="Medik."),
        KewSynonymResponse(
            name="Lycopersicon esculentum provar. amplipinnatum", authorship="C.O.Lehm."
        ),
        KewSynonymResponse(name="Lycopersicon esculentum subsp. galeni", authorship="Luckwill"),
        KewSynonymResponse(name="Solanum lycopersicum convar. fruticosum", authorship="C.O.Lehm."),
        KewSynonymResponse(name="Lycopersicon lycopersicum", authorship="(L.) H.Karst."),
        KewSynonymResponse(name="Solanum humboldtii", authorship="Willd."),
        KewSynonymResponse(name="Solanum spurium", authorship="J.F.Gmel."),
    ]
    ordered = sort_kew_synonyms(items)
    names = [item.name for item in ordered]
    assert names[:5] == [
        "Amatula flava",
        "Amatula rubra",
        "Lycopersicon esculentum",
        "Lycopersicon lycopersicum",
        "Solanum humboldtii",
    ]
    assert all(not is_infraspecific_name(name) for name in names[:6])
    assert all(is_infraspecific_name(name) for name in names[6:])
    assert names[6:] == [
        "Lycopersicon cerasiforme var. cognitum",
        "Lycopersicon esculentum f. pyriforme",
        "Lycopersicon esculentum provar. amplipinnatum",
        "Lycopersicon esculentum subsp. galeni",
        "Solanum lycopersicum convar. fruticosum",
    ]


def test_synonyms_by_accepted_ids_only_returns_status_synonym(tmp_path: Path) -> None:
    source = _build_wcvp_sqlite(
        tmp_path / "wcvp.sqlite",
        taxa_rows=[
            ("100", "Solanum lycopersicum", "L.", "Species", "Accepted", "100"),
            ("101", "Lycopersicon esculentum", "Mill.", "Species", "Synonym", "100"),
            ("102", "Amatula flava", "Medik.", "Species", "Synonym", "100"),
            ("103", "Lycopersicon esculentum", "auct.", "Species", "Synonym", "100"),  # dup name
            ("104", "Paeonia officinalis", "Thunb.", "Species", "Misapplied", "100"),
            ("105", "Lycopersicon pyriforme", "Dunal", "Species", "Illegitimate", "100"),
            ("106", "Lycopersicon esculentum subsp. typicum", "", "Subspecies", "Invalid", "100"),
            ("107", "Solanum lycopersicon", "L.", "Species", "Orthographic", "100"),
            ("108", "Solanum unplaced", "X.", "Species", "Unplaced", ""),
            ("200", "Clitoria ternatea", "L.", "Species", "Accepted", "200"),
            ("201", "Clitoria albiflora", "Mattei", "Species", "Synonym", "200"),
        ],
    )
    batch = source.synonyms_by_accepted_ids(["100", "200", "999"])
    assert [s.name for s in batch["100"]] == ["Amatula flava", "Lycopersicon esculentum"]
    assert batch["100"][1].authorship == "Mill."
    assert [s.name for s in batch["200"]] == ["Clitoria albiflora"]
    assert batch["999"] == []
    assert [s.name for s in source.synonyms_for_accepted("100")] == [
        "Amatula flava",
        "Lycopersicon esculentum",
    ]
