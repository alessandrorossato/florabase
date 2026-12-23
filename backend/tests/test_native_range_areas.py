"""Areas across several countries that the owner places by hand or leaves as they are."""

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from fastapi import HTTPException
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Session

from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.state import SourceResult, accepted_areas, record_state
from florabase.geographic_places.model import GeographicPlace
from florabase.native_range_enrichment import api, service
from florabase.native_range_enrichment.crosswalk import GEOGRAPHY_SOURCE
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.schemas import RangeAreaWrite
from florabase.native_range_enrichment.source import SourceUnavailableError, WcvpSource

NAMES = {"GQ": "Equatorial Guinea", "ST": "São Tomé & Príncipe", "UA": "Ukraine", "MD": "Moldova"}


def area(code: str, name: str) -> dict[str, str]:
    return {
        "plant_locality_id": code or name,
        "area_code_l3": code,
        "area": name,
        "introduced": "0",
        "extinct": "0",
        "location_doubtful": "0",
    }


GULF = area("GGI", "Gulf of Guinea Is.")
UKRAINE = area("UKR", "Ukraine")
CRIMEA = area("KRY", "Krym")


class Database:
    """One identity: its link, its recorded countries and its stored WCVP outcome."""

    def __init__(self) -> None:
        self.identity_id = uuid7()
        self.identity: object | None = SimpleNamespace(id=self.identity_id)
        self.link: WcvpLink | None = WcvpLink(
            identity_id=self.identity_id, external_id="100", source={}
        )
        self.state: EnrichmentSourceState | None = EnrichmentSourceState(
            identity_id=self.identity_id, source_key="wcvp", status="linked"
        )
        name, version, code_type = GEOGRAPHY_SOURCE
        self.places = {
            code: GeographicPlace(
                id=uuid7(),
                name=label,
                source_name=name,
                source_version=version,
                source_code_type=code_type,
                source_code=code,
            )
            for code, label in NAMES.items()
        }
        self.recorded: list[str] = []

    @property
    def session(self) -> Session:
        return cast(Session, self)

    def get(self, model: object, _key: object, **_kwargs: object) -> object | None:
        return {WcvpLink: self.link, EnrichmentSourceState: self.state}[cast(Any, model)]

    def scalar(self, _statement: object) -> object | None:
        return self.identity

    def scalars(self, statement: Any) -> list[object]:
        wanted = statement.column_descriptions[0]["name"]
        if wanted == "GeographicPlace":
            return list(self.places.values())
        return [
            getattr(self.places[code], "id" if "id" in wanted else wanted) for code in self.recorded
        ]

    def execute(self, statement: Any) -> None:
        values = statement.compile(dialect=cast(Any, postgresql).dialect()).params
        if self.state is None:
            self.state = EnrichmentSourceState(identity_id=self.identity_id, source_key="wcvp")
        for name in ("status", "reason_code", "reason", "details"):
            if name in values:
                setattr(self.state, name, values[name])

    def flush(self) -> None:
        pass


class Source:
    def __init__(self, *rows: dict[str, str]) -> None:
        self.rows = list(rows)
        self.available = True

    def distribution(self, _external_id: str) -> list[dict[str, str]]:
        if not self.available:
            raise SourceUnavailableError("missing")
        return self.rows


def wcvp(source: Source) -> WcvpSource:
    return cast(WcvpSource, source)


def accept(database: Database, source: Source, key: str, accepted: bool = True) -> None:
    service.accept_area(database.session, database.identity_id, wcvp(source), key, accepted)


def gap(database: Database, source: Source) -> tuple[str, str | None] | None:
    return service.range_gap(database.session, database.identity_id, wcvp(source))


def on_purpose(database: Database, source: Source) -> bool:
    return service.empty_on_purpose(database.session, database.identity_id, wcvp(source))


def test_areas_list_the_countries_to_add_and_those_recorded() -> None:
    database, source = Database(), Source(UKRAINE, GULF, CRIMEA)
    database.recorded = ["UA"]
    database.places["ST"].retired_at = datetime(2026, 12, 1, tzinfo=UTC)

    gulf, ukraine = service.range_areas(database.session, database.identity_id, wcvp(source))

    assert (gulf.key, gulf.name, gulf.recorded, gulf.accepted) == (
        "GGI",
        "Gulf of Guinea Is.",
        [],
        False,
    )
    # A retired place cannot be added.
    assert [(item.place_id, item.name) for item in gulf.countries] == [
        (database.places["GQ"].id, "Equatorial Guinea")
    ]
    assert [item.name for item in ukraine.countries] == ["Moldova"]
    assert ukraine.recorded == ["Ukraine"]

    database.link = None
    assert service.range_areas(database.session, database.identity_id, wcvp(source)) == []


def test_leaving_an_area_closes_only_that_one_and_can_be_undone() -> None:
    database, source = Database(), Source(UKRAINE, GULF)
    accept(database, source, "GGI")
    assert gap(database, source) == ("native_range_unplaced", "Ukraine")
    # The stored outcome follows, and the recorded range does not change.
    assert database.state is not None
    assert (database.state.reason_code, database.state.reason) == (
        "native_range_unplaced",
        "Ukraine",
    )
    assert database.recorded == []

    accept(database, source, "UKR")
    assert gap(database, source) is None
    assert database.state.reason_code is None
    areas = service.range_areas(database.session, database.identity_id, wcvp(source))
    assert [item.accepted for item in areas] == [True, True]

    accept(database, source, "GGI", False)
    assert gap(database, source) == ("native_range_unplaced", "Gulf of Guinea Is.")
    accept(database, source, "UKR", False)
    assert accepted_areas(database.session, database.identity_id) == {}
    assert database.state.details is None


def test_a_decision_holds_only_while_what_it_relied_on_is_the_same() -> None:
    database, source = Database(), Source(UKRAINE, GULF)
    accept(database, source, "UKR")
    accept(database, source, "GGI")
    # A new release names Ukraine through another area.
    source.rows.append(CRIMEA)
    assert gap(database, source) == ("native_range_unplaced", "Ukraine")
    # The next decision drops the one that no longer holds.
    accept(database, source, "GGI")
    assert set(accepted_areas(database.session, database.identity_id)) == {"GGI"}

    assert database.link is not None
    database.link.external_id = "101"
    assert gap(database, source) == ("native_range_unplaced", "Gulf of Guinea Is., Ukraine")


def test_only_an_open_area_of_a_known_linked_identity_can_be_left() -> None:
    database, source = Database(), Source(GULF)
    database.recorded = ["ST"]
    with pytest.raises(service.EnrichmentNotFoundError):
        accept(database, source, "GGI")
    database.link = None
    with pytest.raises(service.EnrichmentNotFoundError):
        accept(database, source, "GGI")
    database.identity = None
    with pytest.raises(service.EnrichmentNotFoundError):
        accept(database, source, "GGI")
    assert accepted_areas(database.session, database.identity_id) == {}


def test_a_new_outcome_keeps_the_decisions() -> None:
    database, source = Database(), Source(GULF)
    accept(database, source, "GGI")
    before = accepted_areas(database.session, database.identity_id)
    assert before
    result = SourceResult("linked", details={"release": "16"})
    record_state(database.session, database.identity_id, "wcvp", result)
    assert database.state is not None
    assert database.state.details == {"release": "16", "accepted_areas": before}
    assert gap(database, source) is None
    # Decisions about WCVP areas never move to another source.
    record_state(database.session, database.identity_id, "gbif", result)
    assert database.state.details == {"release": "16"}


def test_an_empty_range_is_on_purpose_only_when_nothing_can_be_placed() -> None:
    database, source = Database(), Source(GULF)
    assert not on_purpose(database, source)
    accept(database, source, "GGI")
    assert on_purpose(database, source)
    source.rows.append(CRIMEA)
    assert not on_purpose(database, source)
    database.link = None
    assert not on_purpose(database, source)


def test_the_stored_reason_is_updated_only_for_a_linked_readable_source() -> None:
    database, source = Database(), Source(GULF)
    state = database.state
    assert state is not None

    def sync() -> tuple[str | None, str | None]:
        state.reason_code, state.reason = "before", "Before"
        service.sync_range_state(database.session, database.identity_id, wcvp(source))
        return state.reason_code, state.reason

    assert sync() == ("native_range_unplaced", "Gulf of Guinea Is.")
    source.available = False
    assert sync() == ("before", "Before")
    source.available, state.status = True, "failed"
    assert sync() == ("before", "Before")
    database.state = None
    service.sync_range_state(database.session, database.identity_id, wcvp(source))
    assert database.state is None


def test_area_operations_report_a_missing_index_and_a_closed_area(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(api, "identity", MagicMock())
    database, source = Database(), Source(GULF)
    owner = cast(Any, SimpleNamespace(owner=True))
    leave = RangeAreaWrite(key="GGI", accepted=True)

    def listed() -> list[Any]:
        return cast(
            list[Any], api.list_areas(database.identity_id, database.session, owner, wcvp(source))
        )

    def write(payload: RangeAreaWrite, actor: Any = owner) -> list[Any]:
        return cast(
            list[Any],
            api.accept_area(database.identity_id, payload, database.session, actor, wcvp(source)),
        )

    assert [item.accepted for item in listed()] == [False]
    with pytest.raises(HTTPException) as forbidden:
        write(leave, cast(Any, SimpleNamespace(owner=False)))
    assert forbidden.value.status_code == 403
    assert [item.accepted for item in listed()] == [False]
    assert [item.accepted for item in write(leave)] == [True]

    with pytest.raises(HTTPException) as closed:
        write(RangeAreaWrite(key="UKR", accepted=True))
    assert closed.value.status_code == 404
    source.available = False
    for call in (listed, lambda: write(leave)):
        with pytest.raises(HTTPException) as unavailable:
            call()
        assert unavailable.value.status_code == 503
