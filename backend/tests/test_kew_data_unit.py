"""Unit tests for WCVP synonym querying, sorting, and Kew data helpers (ENRICHMENT-011)."""

from __future__ import annotations

import json
import sqlite3
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import uuid7

import pytest
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity, BotanicalIdentityName
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.geographic_places.model import GeographicPlace
from florabase.native_range_enrichment import kew_data
from florabase.native_range_enrichment.crosswalk import GEOGRAPHY_SOURCE
from florabase.native_range_enrichment.kew_data import (
    is_infraspecific_name,
    sort_kew_synonyms,
)
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.schemas import KewSynonymResponse
from florabase.native_range_enrichment.service import EnrichmentNotFoundError
from florabase.native_range_enrichment.source import (
    DEFAULT_VERSION,
    SCHEMA,
    SourceMetadata,
    SourceUnavailableError,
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


class FakeDatabase:
    """Answers the few session calls of ``kew_data``; PostgreSQL tests cover the queries."""

    def __init__(self, *objects: object, rows: list[list[object]] | None = None) -> None:
        self.objects = {type(item): item for item in objects}
        self.rows = rows or []
        self.added: list[BotanicalIdentityName] = []
        self.deleted = 0

    def get(self, model: type, _key: object, **_options: object) -> object | None:
        return self.objects.get(model)

    def scalars(self, _statement: object) -> list[object]:
        return self.rows.pop(0)

    def execute(self, _statement: object) -> None:
        self.deleted += 1

    def add(self, row: BotanicalIdentityName) -> None:
        self.added.append(row)

    def begin_nested(self) -> Any:
        return nullcontext()

    def session(self) -> Session:
        return cast(Session, self)


def _tomato_source(tmp_path: Path) -> WcvpSource:
    def row(code: str, area: str, introduced: str = "1") -> dict[str, str]:
        return {
            "plant_locality_id": code,
            "area_code_l3": code,
            "area": area,
            "region": "",
            "continent": "",
            "introduced": introduced,
            "extinct": "0",
            "location_doubtful": "0",
        }

    return _build_wcvp_sqlite(
        tmp_path / "tomato.sqlite",
        taxa_rows=[
            ("100", "Solanum lycopersicum", "L.", "Species", "Accepted", "100"),
            ("101", "Lycopersicon esculentum", "Mill.", "Species", "Synonym", "100"),
            ("102", "Amatula flava", "", "Species", "Synonym", "100"),
            ("103", "Solanum  Lycopersicum", "auct.", "Species", "Synonym", "100"),
            ("104", "Amatula " + "x" * 260, "Medik.", "Species", "Synonym", "100"),
        ],
        dist_rows=[
            ("d1", "100", row("PER", "Peru", introduced="0")),
            ("d2", "100", row("AUT", "Austria")),
            ("d3", "100", row("CNY", "Canary Is.")),
            ("d4", "100", row("KOR", "Korea")),
        ],
    )


def _linked(source: WcvpSource) -> tuple[BotanicalIdentity, WcvpLink]:
    identity = BotanicalIdentity(
        id=uuid7(), scientific_name="Solanum lycopersicum", cultivar_name=None
    )
    link = WcvpLink(
        identity_id=identity.id,
        external_id="100",
        identity_snapshot={"scientific_name": "Solanum lycopersicum", "cultivar_name": None},
        taxon=source.taxon("100").model_dump(mode="json"),
        source=source.metadata().model_dump(mode="json"),
    )
    return identity, link


def test_sync_stores_synonyms_and_introduced_countries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = _tomato_source(tmp_path)
    identity, link = _linked(source)
    stored: list[dict[str, Any]] = []
    monkeypatch.setattr(
        kew_data, "set_introduced_ranges", lambda _db, _id, payload: stored.append(payload)
    )
    database = FakeDatabase(identity, link)

    assert kew_data.sync_wcvp_kew_data(database.session(), identity.id, source)

    # The accepted name itself and a name too long for its column are left out.
    assert {(row.scientific_name, row.authorship) for row in database.added} == {
        ("Lycopersicon esculentum", "Mill."),
        ("Amatula flava", None),
    }
    assert database.deleted == 1
    assert {row.accepted_source_taxon_id for row in database.added} == {"100"}
    assert stored[0]["countries"] == [
        {"code": "AT", "coverage": "whole", "areas": []},
        {"code": "ES", "coverage": "part", "areas": ["Canary Is."]},
    ]
    assert stored[0]["unplaced"] == [{"code": "KOR", "name": "Korea"}]

    preloaded = FakeDatabase(identity, link)
    assert kew_data.sync_wcvp_kew_data(
        preloaded.session(), identity.id, source, preloaded_synonyms={"100": []}
    )
    assert preloaded.added == []


def test_sync_writes_nothing_for_a_stale_or_different_link(tmp_path: Path) -> None:
    source = _tomato_source(tmp_path)
    identity, link = _linked(source)

    def refused(*objects: object) -> bool:
        database = FakeDatabase(*objects)
        result = kew_data.sync_wcvp_kew_data(database.session(), identity.id, source)
        assert database.added == []
        assert database.deleted == 0
        return not result

    assert refused(identity)
    original = dict(link.source)
    link.source = {**original, "retrieved_at": "2020-01-01T00:00:00+00:00"}
    assert kew_data.link_matches_source(link, source)
    link.source = {**original, "version": "15"}
    assert refused(identity, link)
    link.source = cast(Any, None)
    assert refused(identity, link)
    link.source = original
    link.taxon = {**link.taxon, "name": "Solanum other"}
    assert refused(identity, link)
    identity.scientific_name = "Solanum pimpinellifolium"
    assert refused(identity, link)
    missing = WcvpSource(tmp_path / "missing.sqlite", DEFAULT_VERSION)
    assert not kew_data.link_matches_source(link, missing)


def test_preload_reads_only_links_of_the_installed_release(tmp_path: Path) -> None:
    source = _tomato_source(tmp_path)
    identity, link = _linked(source)
    _, old = _linked(source)
    old.source = {**old.source, "version": "15"}

    def preload(rows: list[object], used: WcvpSource = source) -> dict[str, Any]:
        database = FakeDatabase(rows=[rows])
        return kew_data.preload_synonyms_for_identities(database.session(), [identity.id], used)

    assert "Amatula flava" in {item.name for item in preload([link, old])["100"]}
    assert preload([old]) == {}
    assert preload([link], WcvpSource(tmp_path / "missing.sqlite", DEFAULT_VERSION)) == {}
    assert kew_data.preload_synonyms_for_identities(FakeDatabase().session(), [], source) == {}

    def unreadable(_ids: object) -> None:
        raise SourceUnavailableError("gone")

    broken = SimpleNamespace(metadata=source.metadata, synonyms_by_accepted_ids=unreadable)
    assert preload([link], cast(WcvpSource, broken)) == {}


def test_read_guard_refuses_disabled_excluded_and_broken_links(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    identity, link = _linked(_tomato_source(tmp_path))
    disabled: set[str] = set()
    monkeypatch.setattr(kew_data, "disabled_keys", lambda _db: disabled)

    def active(*objects: object) -> bool:
        return kew_data.is_active_wcvp_link_for_identity(
            FakeDatabase(*objects).session(), identity, link
        )

    assert active()
    state = EnrichmentSourceState(identity_id=identity.id, source_key="wcvp", excluded=True)
    assert not active(state)
    state.excluded = False
    assert active(state)
    disabled.add("wcvp")
    assert not active()
    disabled.clear()
    link.source = {**link.source, "version": ""}
    assert not active()
    link.source = cast(Any, "16")
    assert not active()


def test_sql_guards_compile_with_the_same_conditions() -> None:
    clause = str(
        kew_data.active_wcvp_synonym_sql_clause().compile(
            dialect=postgresql.dialect()  # type: ignore[no-untyped-call]
        )
    )
    for part in ("disabled_enrichment_sources", "identity_snapshot", "excluded", "regexp_replace"):
        assert part in clause


def test_kew_data_leaves_out_owned_names_and_places_introduced_countries(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    identity, link = _linked(_tomato_source(tmp_path))
    monkeypatch.setattr(kew_data, "disabled_keys", lambda _db: set())
    source_name, source_version, code_type = GEOGRAPHY_SOURCE

    def place(name: str, code: str | None, parent: GeographicPlace | None) -> GeographicPlace:
        return GeographicPlace(
            id=uuid7(),
            name=name,
            parent_id=parent.id if parent else None,
            source_name=source_name,
            source_version=source_version,
            source_code_type=code_type,
            source_code=code,
        )

    def named(name: str) -> BotanicalIdentityName:
        return BotanicalIdentityName(scientific_name=name, authorship="Mill.")

    europe = place("Europe", None, None)
    spain, austria = place("Spain", "ES", europe), place("Austria", "AT", europe)
    ranges: dict[str, Any] = {
        "external_id": "100",
        "source_version": link.source["version"],
        "countries": [
            {"code": "ES", "coverage": "part", "areas": ["Canary Is.", 3]},
            {"code": "AT", "coverage": "whole", "areas": None},
            {"code": "XX", "coverage": "whole", "areas": []},
            "broken",
        ],
        "unplaced": [{"code": "KOR", "name": "Korea"}, {"code": "BAD"}],
    }
    monkeypatch.setattr(kew_data, "introduced_ranges", lambda _db, _id: ranges)

    database = FakeDatabase(
        identity,
        link,
        rows=[
            [named("Solanum humboldtii")],
            [
                named("Solanum humboldtii"),
                named("Lycopersicon esculentum"),
                named("Lycopersicon  esculentum"),
                named("Amatula flava"),
            ],
            [spain, austria],
            [europe],
        ],
    )
    data = kew_data.get_kew_data(database.session(), identity.id)
    assert data.available
    assert data.taxon_name == "Solanum lycopersicum"
    assert [item.name for item in data.synonyms] == ["Amatula flava", "Lycopersicon esculentum"]
    assert [
        (item.source_code, item.coverage, item.source_areas) for item in data.introduced_countries
    ] == [("AT", "whole", []), ("ES", "part", ["Canary Is."])]
    assert [item.code for item in data.unplaced_introduced_areas] == ["KOR"]

    ranges["external_id"] = "another"
    other = kew_data.get_kew_data(
        FakeDatabase(identity, link, rows=[[], []]).session(), identity.id
    )
    assert other.available
    assert other.introduced_countries == []


def test_kew_data_is_unavailable_without_a_usable_link(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    identity, link = _linked(_tomato_source(tmp_path))
    monkeypatch.setattr(kew_data, "disabled_keys", lambda _db: set())
    with pytest.raises(EnrichmentNotFoundError):
        kew_data.get_kew_data(FakeDatabase().session(), identity.id)
    assert not kew_data.get_kew_data(FakeDatabase(identity).session(), identity.id).available
    link.source = {"version": "16"}
    assert not kew_data.get_kew_data(FakeDatabase(identity, link).session(), identity.id).available
