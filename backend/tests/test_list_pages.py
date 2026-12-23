"""Unit coverage for list endpoints that build responses for the requested page only."""

from types import ModuleType, SimpleNamespace
from typing import Any, cast
from unittest.mock import MagicMock
from uuid import UUID, uuid7

import pytest
from fastapi import Response
from sqlalchemy.dialects import postgresql
from starlette.requests import Request

from florabase.api.pagination import NEXT_CURSOR_HEADER
from florabase.events import api as events
from florabase.plants import api as plants
from florabase.seed_lots import api as seed_lots
from florabase.sowings import api as sowings
from florabase.sowings import service as sowing_service

OWNER = cast(Any, SimpleNamespace(owner=True, user_id=None))


def list_request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "scheme": "http",
            "server": ("testserver", 80),
            "path": "/api/v1/records",
            "query_string": b"",
            "headers": [],
        }
    )


@pytest.mark.parametrize(
    ("api", "endpoint", "read", "build", "record"),
    [
        (seed_lots, "list_all", "list_seed_lots", "responses", "seed_lot"),
        (sowings, "list_all", "list_sowings", "responses", "sowing"),
        (plants, "list_all_plants", "list_plants", "plant_responses", "plant"),
        (
            plants,
            "list_all_plant_groups",
            "list_plant_groups",
            "plant_group_responses",
            "plant_group",
        ),
        (events, "list_all_events_endpoint", "list_all_events", "event_responses", "event"),
    ],
)
def test_a_limited_list_builds_only_the_requested_page(
    monkeypatch: pytest.MonkeyPatch,
    api: ModuleType,
    endpoint: str,
    read: str,
    build: str,
    record: str,
) -> None:
    ids = [uuid7() for _ in range(5)]
    rows = [SimpleNamespace(**{record: SimpleNamespace(id=item)}) for item in ids]
    built: list[list[UUID]] = []

    def responses(_database: object, page: list[Any]) -> list[UUID]:
        built.append([getattr(row, record).id for row in page])
        return built[-1]

    monkeypatch.setattr(api, read, lambda _database, **_filters: rows)
    monkeypatch.setattr(api, build, responses)

    def page(limit: int | None, cursor: str | None) -> tuple[list[UUID], str | None]:
        response = Response()
        items = getattr(api, endpoint)(
            OWNER,
            MagicMock(),
            request=list_request(),
            response=response,
            limit=limit,
            cursor=cursor,
        )
        return items, response.headers.get(NEXT_CURSOR_HEADER)

    first, cursor = page(2, None)
    second, cursor = page(2, cursor)
    last, end = page(2, cursor)
    assert (first, second, last, end) == (ids[:2], ids[2:4], ids[4:], None)
    assert built == [ids[:2], ids[2:4], ids[4:]]
    assert page(None, None) == (ids, None)


def test_the_sowings_endpoint_hands_the_seed_lot_to_the_query(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    asked: list[object] = []

    def read(_database: object, *, seed_lot_id: UUID | None) -> list[Any]:
        asked.append(seed_lot_id)
        return []

    monkeypatch.setattr(sowings, "list_sowings", read)
    monkeypatch.setattr(sowings, "responses", lambda _database, page: page)
    seed_lot_id = uuid7()
    for value in (seed_lot_id, None):
        assert (
            sowings.list_all(OWNER, MagicMock(), list_request(), Response(), seed_lot_id=value)
            == []
        )
    assert asked == [seed_lot_id, None]


def test_the_seed_lot_filter_is_part_of_the_sql_only_when_asked() -> None:
    database = MagicMock()
    database.execute.return_value.__iter__.side_effect = lambda: iter([])
    seed_lot_id = uuid7()

    def where(**filters: UUID) -> tuple[str, list[object]]:
        assert sowing_service.list_sowings(database, **filters) == []
        compiled = database.execute.call_args.args[0].compile(dialect=postgresql.dialect())  # type: ignore[no-untyped-call]
        return str(compiled), list(compiled.params.values())

    filtered, values = where(seed_lot_id=seed_lot_id)
    assert "WHERE sowings.seed_lot_id = " in filtered
    assert seed_lot_id in values
    assert "sowings.seed_lot_id = %" not in where()[0]
