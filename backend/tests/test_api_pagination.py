"""Unit coverage for opt-in cursor pagination (API-001)."""

import base64
from dataclasses import dataclass
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException, Response
from starlette.requests import Request

from florabase.api.pagination import NEXT_CURSOR_HEADER, _decode, _encode, paginate


@dataclass(frozen=True)
class Row:
    id: UUID


def request(query: str = "") -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "scheme": "http",
            "server": ("testserver", 80),
            "path": "/api/v1/plants",
            "query_string": query.encode(),
            "headers": [],
        }
    )


ROWS = [Row(uuid4()) for _ in range(5)]


def test_without_limit_or_cursor_the_whole_list_is_returned_without_headers() -> None:
    response = Response()
    assert paginate(ROWS, request(), response, None, None) == ROWS
    assert NEXT_CURSOR_HEADER not in response.headers


def test_pages_follow_the_cursor_to_the_last_page() -> None:
    response = Response()
    first = paginate(ROWS, request("limit=2"), response, 2, None)
    assert first == ROWS[:2]
    cursor = response.headers[NEXT_CURSOR_HEADER]
    assert response.headers["Link"].startswith("</api/v1/plants?")
    assert 'rel="next"' in response.headers["Link"]

    response = Response()
    second = paginate(ROWS, request(), response, 2, cursor)
    assert second == ROWS[2:4]

    response = Response()
    last = paginate(ROWS, request(), response, 2, response_cursor(ROWS[3], 3))
    assert last == ROWS[4:]
    assert NEXT_CURSOR_HEADER not in response.headers


def test_rows_without_an_id_name_theirs_so_only_the_page_is_built() -> None:
    wrapped = [(row, "projection") for row in ROWS]
    response = Response()
    first = paginate(
        wrapped, request("limit=2"), response, 2, None, identify=lambda item: item[0].id
    )
    assert first == wrapped[:2]
    assert _decode(response.headers[NEXT_CURSOR_HEADER])[0] in {row.id for row in ROWS}


def response_cursor(row: Row, position: int) -> str:
    return _encode(row.id, position)


def test_a_deleted_anchor_resumes_at_its_old_position() -> None:
    response = Response()
    page = paginate(ROWS, request(), response, None, _encode(uuid4(), 1))
    assert page == ROWS[1:]
    assert paginate(ROWS, request(), Response(), 2, _encode(uuid4(), 99)) == []


def test_cursor_round_trip_and_invalid_cursors() -> None:
    anchor = uuid4()
    assert _decode(_encode(anchor, 7)) == (anchor, 7)
    nested = base64.urlsafe_b64encode(b"[" * 5000 + b"]" * 5000).decode()
    for bad in (
        "!!!",
        base64.urlsafe_b64encode(b"not json").decode(),
        base64.urlsafe_b64encode(b'{"a":1,"p":0}').decode(),
        base64.urlsafe_b64encode(b'{"a":"' + str(anchor).encode() + b'","p":-1}').decode(),
        base64.urlsafe_b64encode(b'{"a":"' + str(anchor).encode() + b'","p":true}').decode(),
        base64.urlsafe_b64encode(b"\xff\xfe").decode(),
        nested,
    ):
        with pytest.raises(HTTPException) as caught:
            _decode(bad)
        assert caught.value.status_code == 400
