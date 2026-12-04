"""Request identifier correlation and unhandled-error ASGI middleware.

``RequestIdMiddleware`` runs outermost so every HTTP response (including CORS
preflights, native-app CORS, demo read-only refusals, and auth safeguards)
carries ``X-Request-ID`` and every log record emitted during the request can
read the active identifier from ``request_id_var``.

``UnhandledErrorMiddleware`` runs inside CORS/request-id middleware and outside
``AuthSafetyMiddleware`` and Starlette's ``ExceptionMiddleware``:

* For normal (not-yet-started) responses, any unhandled ``Exception`` (other
  than ``ClientDisconnect``) is logged once at ``ERROR`` with ``request_id``,
  ``method``, ``route`` template (or path without query string),
  ``exception_type``, and traceback — never headers, cookies, query strings, or
  request body — and turned into a ``500`` JSON response containing
  ``request_id``. Returning without re-raising prevents Starlette's
  ``ServerErrorMiddleware`` and Uvicorn from emitting a duplicate ``ERROR`` log
  and lets outer CORS and ``RequestIdMiddleware`` wrap the 500 response.
* If ``http.response.start`` was already sent before the failure (for example,
  mid-stream), the single structured ``ERROR`` entry is logged and the
  exception is re-raised because HTTP status and headers can no longer be
  rewritten (Uvicorn will then log its own stream-abort error).
"""

from __future__ import annotations

import logging
import re
from contextvars import ContextVar
from uuid import uuid7

from pydantic import BaseModel
from starlette.datastructures import Headers, MutableHeaders
from starlette.requests import ClientDisconnect
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger(__name__)

REQUEST_ID_HEADER = "X-Request-ID"
REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{8,64}$")

request_id_var: ContextVar[str | None] = ContextVar("florabase_request_id", default=None)


class InternalErrorResponse(BaseModel):
    detail: str
    request_id: str


def get_request_id() -> str | None:
    """Return the active request identifier for the current async context, if any."""
    return request_id_var.get()


def normalize_request_id(raw: str | None) -> str:
    """Reuse an incoming identifier matching the strict allowlist; otherwise generate a UUIDv7."""
    if raw is not None:
        candidate = raw.strip()
        if REQUEST_ID_PATTERN.fullmatch(candidate):
            return candidate
    return str(uuid7())


def _extract_route_label(scope: Scope) -> str:
    route = scope.get("route")
    route_path = getattr(route, "path", None)
    if isinstance(route_path, str) and route_path:
        return route_path
    return str(scope.get("path", ""))


class RequestIdMiddleware:
    """Bind a validated or generated request identifier to context and echo ``X-Request-ID``."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        incoming = Headers(scope=scope).get("x-request-id")
        request_id = normalize_request_id(incoming)
        token = request_id_var.set(request_id)
        state = scope.setdefault("state", {})
        if isinstance(state, dict):
            state["request_id"] = request_id

        async def send_with_request_id(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers[REQUEST_ID_HEADER] = request_id
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        finally:
            request_id_var.reset(token)


class UnhandledErrorMiddleware:
    """Log one structured ERROR record and return a 500 JSON body with ``request_id``."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        response_started = False

        async def send_tracking(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, receive, send_tracking)
        except ClientDisconnect:
            return
        except Exception as exc:
            request_id = get_request_id() or normalize_request_id(None)
            method = str(scope.get("method", "UNKNOWN"))
            route = _extract_route_label(scope)
            exception_type = type(exc).__name__
            logger.error(
                "Unhandled error on %s %s (%s)",
                method,
                route,
                exception_type,
                exc_info=(type(exc), exc, exc.__traceback__),
                extra={
                    "request_id": request_id,
                    "method": method,
                    "route": route,
                    "exception_type": exception_type,
                },
            )
            if response_started:
                raise
            response = JSONResponse(
                {"detail": "Internal server error", "request_id": request_id},
                status_code=500,
            )
            await response(scope, receive, send)
