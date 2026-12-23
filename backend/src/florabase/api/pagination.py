"""Cursor pagination for stable list operations (API-001, ADR 0021).

The body stays the JSON array it always was, so installed apps and scripts keep working. A client
that passes ``limit`` (or a ``cursor``) gets one page in the list's documented order; when more
rows follow, ``X-Next-Cursor`` and ``Link: <...>; rel="next"`` carry the cursor for the next page.
Without ``limit`` or ``cursor`` the whole list is returned, as before.
"""

import base64
import binascii
import json
from collections.abc import Callable, Sequence
from operator import attrgetter
from typing import Annotated, Any
from uuid import UUID

from fastapi import HTTPException, Query, Request, Response, status

DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 200
NEXT_CURSOR_HEADER = "X-Next-Cursor"

PageLimit = Annotated[
    int | None,
    Query(
        ge=1,
        le=MAX_PAGE_SIZE,
        description="Page size. Omit both limit and cursor to receive the whole list.",
    ),
]
PageCursor = Annotated[
    str | None,
    Query(
        min_length=1,
        max_length=256,
        description="Opaque value from the previous page's X-Next-Cursor header.",
    ),
]


PAGINATED_LIST: dict[int | str, dict[str, Any]] = {
    200: {
        "headers": {
            NEXT_CURSOR_HEADER: {
                "description": "Cursor for the next page; absent on the last page.",
                "schema": {"type": "string"},
            },
            "Link": {
                "description": 'RFC 8288 link to the next page (rel="next").',
                "schema": {"type": "string"},
            },
        }
    }
}


def _encode(anchor: UUID, position: int) -> str:
    raw = json.dumps({"a": str(anchor), "p": position}, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def _decode(cursor: str) -> tuple[UUID, int]:
    try:
        data: Any = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
        anchor, position = UUID(data["a"]), data["p"]
        if type(position) is not int or position < 0:
            raise ValueError
    except (
        binascii.Error,
        ValueError,
        TypeError,
        KeyError,
        AttributeError,
        RecursionError,
        UnicodeDecodeError,
    ):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid cursor") from None
    return anchor, position


def paginate[T](
    items: Sequence[T],
    request: Request,
    response: Response,
    limit: int | None,
    cursor: str | None,
    *,
    identify: Callable[[T], UUID] = attrgetter("id"),
) -> list[T]:
    """Return one page of ``items`` (already in the list's order) and set the next-page headers.

    Page the rows and build responses for that page only: the responses are most of the cost.

    shortcut: every row is still read and sliced in memory; push keyset predicates
    into SQL if a collection outgrows ~10k rows. The cursor is opaque, so that stays compatible.
    """
    if limit is None and cursor is None:
        return list(items)
    size = limit or DEFAULT_PAGE_SIZE
    start = 0
    if cursor is not None:
        anchor, position = _decode(cursor)
        # Resume after the anchor row; if it was deleted meanwhile, resume at its old position.
        index = next((i for i, item in enumerate(items) if identify(item) == anchor), None)
        start = index + 1 if index is not None else min(position, len(items))
    page = list(items[start : start + size])
    if page and start + size < len(items):
        next_cursor = _encode(identify(page[-1]), start + len(page) - 1)
        query = request.url.include_query_params(cursor=next_cursor, limit=size).query
        response.headers[NEXT_CURSOR_HEADER] = next_cursor
        response.headers["Link"] = f'<{request.url.path}?{query}>; rel="next"'
    return page
