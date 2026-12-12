"""Arguments for calling paginated list endpoints directly in unit tests (whole list)."""

from typing import Any

from fastapi import Response

# Unpaginated calls (no limit, no cursor) never read the request or set headers.
WHOLE_LIST: dict[str, Any] = {"request": None, "response": Response()}
