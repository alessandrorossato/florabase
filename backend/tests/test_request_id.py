from __future__ import annotations

import asyncio
import io
import json
import logging
from collections.abc import AsyncIterator
from unittest.mock import patch
from uuid import UUID

import pytest
from fastapi import FastAPI, Response
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from starlette.requests import ClientDisconnect
from starlette.types import Message, Receive, Scope, Send

from florabase.core.config import CookieMode, Environment, LogFormat, Settings
from florabase.core.logging import (
    AuthAccessFilter,
    HealthProbeAccessFilter,
    JsonFormatter,
    RequestIdLogFilter,
    configure_logging,
)
from florabase.core.request_id import (
    REQUEST_ID_HEADER,
    RequestIdMiddleware,
    UnhandledErrorMiddleware,
    get_request_id,
    normalize_request_id,
)
from florabase.main import create_app


def _test_settings(
    *,
    log_format: LogFormat = LogFormat.JSON,
    cors_origins: list[str] | None = None,
    demo_readonly: bool = False,
) -> Settings:
    return Settings.model_validate(
        {
            "environment": Environment.TEST,
            "database_url": "postgresql+psycopg://test:test@db/test",
            "cors_origins": cors_origins if cors_origins is not None else ["http://localhost:5173"],
            "cookie_mode": CookieMode.SECURE,
            "log_format": log_format,
            "demo_readonly": demo_readonly,
        }
    )


def _configure_captured_logging(
    log_format: LogFormat,
) -> tuple[io.StringIO, list[logging.Handler], int, dict[str, tuple[list[logging.Handler], bool]]]:
    root = logging.getLogger()
    orig_handlers = root.handlers.copy()
    orig_level = root.level
    uvicorn_state: dict[str, tuple[list[logging.Handler], bool]] = {}
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logger = logging.getLogger(name)
        uvicorn_state[name] = (logger.handlers.copy(), logger.propagate)

    configure_logging(_test_settings(log_format=log_format))
    stream = io.StringIO()
    handler = root.handlers[0]
    assert isinstance(handler, logging.StreamHandler)
    handler.setStream(stream)
    return stream, orig_handlers, orig_level, uvicorn_state


def _restore_logging(
    orig_handlers: list[logging.Handler],
    orig_level: int,
    uvicorn_state: dict[str, tuple[list[logging.Handler], bool]],
) -> None:
    root = logging.getLogger()
    root.handlers = orig_handlers
    root.setLevel(orig_level)
    for name, (handlers, propagate) in uvicorn_state.items():
        logger = logging.getLogger(name)
        logger.handlers = handlers
        logger.propagate = propagate


def test_normalize_request_id_accepts_valid_and_replaces_invalid() -> None:
    valid = "proxy_req-2026.12.04-abc123"
    assert normalize_request_id(valid) == valid
    assert normalize_request_id("  " + valid + "  ") == valid
    assert normalize_request_id("a" * 8) == "a" * 8
    assert normalize_request_id("z" * 64) == "z" * 64

    for invalid in (
        None,
        "",
        "short7",
        "a" * 65,
        "has space 1234",
        "bad/slash/1234",
        "bad\r\ninject123",
        "bad$dollar123",
        "non-ascii-é12345",
    ):
        generated = normalize_request_id(invalid)
        assert generated != invalid
        parsed = UUID(generated)
        assert parsed.version == 7


def test_every_response_path_carries_x_request_id() -> None:
    with patch("florabase.main.get_settings", return_value=_test_settings(demo_readonly=True)):
        demo_app = create_app()
    client = TestClient(demo_app, base_url="https://florabase.example")

    # 2xx health
    ok_res = client.get("/api/v1/health")
    assert ok_res.status_code == 200
    assert UUID(ok_res.headers[REQUEST_ID_HEADER]).version == 7

    # Echoes valid incoming X-Request-ID
    echoed = client.get("/api/v1/health", headers={REQUEST_ID_HEADER: "upstream-req-12345"})
    assert echoed.headers[REQUEST_ID_HEADER] == "upstream-req-12345"

    # 4xx keeps existing JSON body unchanged while carrying X-Request-ID header
    not_found = client.get("/api/v1/does-not-exist")
    assert not_found.status_code == 404
    assert REQUEST_ID_HEADER in not_found.headers
    assert not_found.json() == {"detail": "Not Found"}

    # DemoReadOnlyMiddleware 403 carries X-Request-ID
    demo_refusal = client.post("/api/v1/plants", json={})
    assert demo_refusal.status_code == 403
    assert REQUEST_ID_HEADER in demo_refusal.headers

    # Standard CORSMiddleware preflight and actual request carry and expose X-Request-ID
    cors_preflight = client.options(
        "/api/v1/health",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "X-Request-ID",
        },
    )
    assert cors_preflight.status_code == 200
    assert REQUEST_ID_HEADER in cors_preflight.headers

    cors_actual = client.get("/api/v1/health", headers={"Origin": "http://localhost:5173"})
    assert cors_actual.status_code == 200
    assert REQUEST_ID_HEADER in cors_actual.headers
    assert "X-Request-ID" in cors_actual.headers["access-control-expose-headers"]

    # NativeAppCorsMiddleware preflight and actual request carry and expose X-Request-ID
    native_preflight = client.options(
        "/api/v1/health",
        headers={
            "Origin": "capacitor://localhost",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "X-Request-ID",
        },
    )
    assert native_preflight.status_code == 200
    assert REQUEST_ID_HEADER in native_preflight.headers

    native_actual = client.get("/api/v1/health", headers={"Origin": "capacitor://localhost"})
    assert native_actual.status_code == 200
    assert REQUEST_ID_HEADER in native_actual.headers
    assert "X-Request-ID" in native_actual.headers["access-control-expose-headers"]

    # AuthSafetyMiddleware 400 (query params rejected) carries X-Request-ID
    with patch("florabase.main.get_settings", return_value=_test_settings(demo_readonly=False)):
        std_app = create_app()
    std_client = TestClient(std_app, base_url="https://florabase.example")
    auth_400 = std_client.post("/api/v1/auth/login?foo=bar", json={})
    assert auth_400.status_code == 400
    assert REQUEST_ID_HEADER in auth_400.headers
    assert auth_400.json() == {"detail": "Query parameters are not accepted"}


def test_unhandled_error_logs_once_with_route_template_and_returns_request_id(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with patch("florabase.main.get_settings", return_value=_test_settings()):
        test_app = create_app()

    @test_app.get("/api/v1/test-boom/{item_id}")
    def boom(item_id: str) -> dict[str, str]:
        raise RuntimeError(f"boom for {item_id}")

    client = TestClient(test_app, raise_server_exceptions=False)
    with caplog.at_level(logging.ERROR):
        response = client.get(
            "/api/v1/test-boom/01900000-0000-7000-8000-000000000001?secret=ignored",
            headers={REQUEST_ID_HEADER: "trace-unhandled-001", "Origin": "http://localhost:5173"},
        )

    assert response.status_code == 500
    assert response.headers[REQUEST_ID_HEADER] == "trace-unhandled-001"
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    assert response.json() == {
        "detail": "Internal server error",
        "request_id": "trace-unhandled-001",
    }

    error_records = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert len(error_records) == 1
    record = error_records[0]
    assert getattr(record, "request_id", None) == "trace-unhandled-001"
    assert getattr(record, "method", None) == "GET"
    assert getattr(record, "route", None) == "/api/v1/test-boom/{item_id}"
    assert getattr(record, "exception_type", None) == "RuntimeError"
    assert record.exc_info is not None


@pytest.mark.parametrize("log_format", [LogFormat.JSON, LogFormat.TEXT])
def test_unhandled_error_redacts_credentials_and_secrets_in_both_formats(
    log_format: LogFormat,
) -> None:
    stream, orig_handlers, orig_level, uvicorn_state = _configure_captured_logging(log_format)
    httpx_logger = logging.getLogger("httpx")
    orig_httpx_level = httpx_logger.level
    httpx_logger.setLevel(logging.WARNING)
    try:
        with patch("florabase.main.get_settings", return_value=_test_settings()):
            test_app = create_app()

        @test_app.post("/api/v1/test-redact/{record_id}")
        def fail_route(record_id: str, response: Response) -> dict[str, str]:
            response.set_cookie(
                "__Host-florabase-session", "secret-set-cookie-canary", httponly=True
            )
            raise ValueError("unexpected processing error")

        client = TestClient(test_app, raise_server_exceptions=False)
        res = client.post(
            "/api/v1/test-redact/item-42?token=secret-query-canary",
            headers={
                REQUEST_ID_HEADER: "redact-check-12345",
                "Cookie": "__Host-florabase-session=secret-cookie-canary",
                "Authorization": "Bearer secret-bearer-canary",
                "X-CSRF-Token": "secret-csrf-canary",
            },
            json={"password": "secret-password-canary"},
        )

        assert res.status_code == 500
        assert res.headers[REQUEST_ID_HEADER] == "redact-check-12345"
        assert res.json() == {
            "detail": "Internal server error",
            "request_id": "redact-check-12345",
        }

        output = stream.getvalue()
        for secret in (
            "secret-cookie-canary",
            "secret-bearer-canary",
            "secret-csrf-canary",
            "secret-query-canary",
            "secret-password-canary",
            "secret-set-cookie-canary",
        ):
            assert secret not in output

        lines = [line for line in output.splitlines() if line.strip()]
        if log_format is LogFormat.JSON:
            error_entries = [json.loads(line) for line in lines if '"ERROR"' in line]
            assert len(error_entries) == 1
            entry = error_entries[0]
            assert entry["request_id"] == "redact-check-12345"
            assert entry["method"] == "POST"
            assert entry["route"] == "/api/v1/test-redact/{record_id}"
            assert entry["exception_type"] == "ValueError"
            assert "ValueError: unexpected processing error" in entry["exception"]
        else:
            assert "request_id=redact-check-12345" in output
            assert "POST /api/v1/test-redact/{record_id}" in output
            assert "ValueError: unexpected processing error" in output
    finally:
        httpx_logger.setLevel(orig_httpx_level)
        _restore_logging(orig_handlers, orig_level, uvicorn_state)


def test_unhandled_error_after_response_started_logs_once_and_reraises(
    caplog: pytest.LogCaptureFixture,
) -> None:
    app = FastAPI()
    app.add_middleware(UnhandledErrorMiddleware)
    app.add_middleware(RequestIdMiddleware)

    @app.get("/stream-boom")
    def stream_boom() -> StreamingResponse:
        async def chunks() -> AsyncIterator[bytes]:
            yield b"first-chunk"
            raise RuntimeError("mid-stream failure")

        return StreamingResponse(chunks(), media_type="text/plain")

    client = TestClient(app, raise_server_exceptions=True)
    with caplog.at_level(logging.ERROR), pytest.raises(RuntimeError, match="mid-stream failure"):
        client.get("/stream-boom", headers={REQUEST_ID_HEADER: "stream-err-12345"})

    error_records = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert len(error_records) == 1
    assert getattr(error_records[0], "request_id", None) == "stream-err-12345"


def test_client_disconnect_is_not_logged_as_unhandled_error(
    caplog: pytest.LogCaptureFixture,
) -> None:
    async def disconnecting_app(scope: Scope, receive: Receive, send: Send) -> None:
        raise ClientDisconnect()

    wrapped = RequestIdMiddleware(UnhandledErrorMiddleware(disconnecting_app))
    scope: Scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/v1/plants",
        "headers": [],
        "state": {},
    }

    async def receive() -> Message:
        return {"type": "http.disconnect"}

    async def send(message: Message) -> None:
        pass

    with caplog.at_level(logging.ERROR):
        asyncio.run(wrapped(scope, receive, send))

    assert [r for r in caplog.records if r.levelno >= logging.ERROR] == []


def test_concurrent_requests_isolate_request_id_and_reset_outside_request() -> None:
    stream, orig_handlers, orig_level, uvicorn_state = _configure_captured_logging(LogFormat.JSON)
    try:
        app_logger = logging.getLogger("florabase.test.concurrent")
        entered_a = asyncio.Event()
        entered_b = asyncio.Event()

        async def inner(scope: Scope, receive: Receive, send: Send) -> None:
            path = scope["path"]
            if path == "/a":
                entered_a.set()
                await entered_b.wait()
                app_logger.info("from-a")
            else:
                entered_b.set()
                await entered_a.wait()
                app_logger.info("from-b")
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"ok"})

        middleware = RequestIdMiddleware(inner)

        async def run_one(path: str, rid: str) -> None:
            scope: Scope = {
                "type": "http",
                "method": "GET",
                "path": path,
                "headers": [(b"x-request-id", rid.encode("ascii"))],
                "state": {},
            }

            async def receive() -> Message:
                return {"type": "http.request", "body": b"", "more_body": False}

            async def send(message: Message) -> None:
                pass

            await middleware(scope, receive, send)

        async def run_both() -> None:
            await asyncio.gather(
                run_one("/a", "concurrent-req-aaaa"),
                run_one("/b", "concurrent-req-bbbb"),
            )

        asyncio.run(run_both())
        assert get_request_id() is None

        app_logger.info("outside-request")
        entries = [json.loads(line) for line in stream.getvalue().splitlines() if line.strip()]
        by_msg = {entry["message"]: entry for entry in entries}
        assert by_msg["from-a"]["request_id"] == "concurrent-req-aaaa"
        assert by_msg["from-b"]["request_id"] == "concurrent-req-bbbb"
        assert "request_id" not in by_msg["outside-request"]
    finally:
        _restore_logging(orig_handlers, orig_level, uvicorn_state)

    # Also verify text format outside a request emits request_id=-
    stream_text, orig_handlers, orig_level, uvicorn_state = _configure_captured_logging(
        LogFormat.TEXT
    )
    try:
        logging.getLogger("florabase.test.outside").info("outside-text")
        assert "request_id=- outside-text" in stream_text.getvalue()
    finally:
        _restore_logging(orig_handlers, orig_level, uvicorn_state)


@pytest.mark.parametrize("log_format", [LogFormat.JSON, LogFormat.TEXT])
def test_uvicorn_access_logs_once_with_request_id_and_preserves_filters(
    log_format: LogFormat,
) -> None:
    # Simulate Uvicorn's pre-lifespan logger configuration before configure_logging() runs.
    uvicorn_root = logging.getLogger("uvicorn")
    uvicorn_error = logging.getLogger("uvicorn.error")
    uvicorn_access = logging.getLogger("uvicorn.access")
    orig_filters = uvicorn_access.filters.copy()

    dummy_handler = logging.NullHandler()
    uvicorn_root.handlers = [dummy_handler]
    uvicorn_root.propagate = False
    uvicorn_error.handlers = []
    uvicorn_error.propagate = True
    uvicorn_access.handlers = [dummy_handler]
    uvicorn_access.propagate = False

    stream, orig_handlers, orig_level, uvicorn_state = _configure_captured_logging(log_format)
    try:
        assert uvicorn_root.handlers == []
        assert uvicorn_root.propagate is True
        assert uvicorn_access.handlers == []
        assert uvicorn_access.propagate is True
        assert any(isinstance(f, AuthAccessFilter) for f in uvicorn_access.filters)
        assert any(isinstance(f, HealthProbeAccessFilter) for f in uvicorn_access.filters)

        async def inner(scope: Scope, receive: Receive, send: Send) -> None:
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"ok"})

        middleware = RequestIdMiddleware(inner)

        async def simulate_uvicorn_request(path: str, client_addr: str, rid: str) -> None:
            scope: Scope = {
                "type": "http",
                "method": "GET",
                "path": path.partition("?")[0],
                "headers": [(b"x-request-id", rid.encode("ascii"))],
                "state": {},
            }

            async def receive() -> Message:
                return {"type": "http.request", "body": b"", "more_body": False}

            async def uvicorn_send(message: Message) -> None:
                if message["type"] == "http.response.start":
                    # Uvicorn logs access records synchronously inside send(http.response.start).
                    uvicorn_access.info(
                        '%s - "%s %s HTTP/%s" %d',
                        client_addr,
                        "GET",
                        path,
                        "1.1",
                        message["status"],
                    )

            await middleware(scope, receive, uvicorn_send)

        # Normal API request: exactly one access log line carrying request_id.
        asyncio.run(
            simulate_uvicorn_request("/api/v1/plants", "203.0.113.5:43210", "access-req-12345")
        )
        # Auth path with query string: query stripped by AuthAccessFilter.
        asyncio.run(
            simulate_uvicorn_request(
                "/api/v1/auth/session?secret=access-canary",
                "203.0.113.5:43210",
                "access-auth-12345",
            )
        )
        # Loopback health probe: dropped by HealthProbeAccessFilter.
        asyncio.run(
            simulate_uvicorn_request("/api/v1/health", "127.0.0.1:43210", "access-probe-12345")
        )

        lines = [line for line in stream.getvalue().splitlines() if line.strip()]
        assert len(lines) == 2
        assert "access-canary" not in stream.getvalue()
        assert "access-probe-12345" not in stream.getvalue()
        if log_format is LogFormat.JSON:
            first, second = json.loads(lines[0]), json.loads(lines[1])
            assert first["logger"] == "uvicorn.access"
            assert first["request_id"] == "access-req-12345"
            assert second["request_id"] == "access-auth-12345"
        else:
            assert "request_id=access-req-12345" in lines[0]
            assert "request_id=access-auth-12345" in lines[1]
    finally:
        _restore_logging(orig_handlers, orig_level, uvicorn_state)
        uvicorn_access.filters = orig_filters


def test_json_formatter_includes_request_id_filter_is_safe_on_raw_records() -> None:
    record = logging.LogRecord("florabase.raw", logging.INFO, __file__, 1, "hello", (), None)
    assert RequestIdLogFilter().filter(record)
    assert getattr(record, "request_id", None) == "-"
    payload = json.loads(JsonFormatter().format(record))
    assert "request_id" not in payload


def test_non_http_asgi_scope_passes_through_both_middlewares() -> None:
    seen: list[str] = []

    async def inner(scope: Scope, receive: Receive, send: Send) -> None:
        seen.append(str(scope["type"]))

    wrapped = RequestIdMiddleware(UnhandledErrorMiddleware(inner))

    async def receive() -> Message:
        return {"type": "lifespan.startup"}

    async def send(message: Message) -> None:
        pass

    asyncio.run(wrapped({"type": "lifespan"}, receive, send))
    assert seen == ["lifespan"]


def test_auth_safety_500_includes_request_id_without_leaking_secrets(
    caplog: pytest.LogCaptureFixture,
) -> None:
    from florabase.auth.http_safety import AuthSafetyMiddleware

    async def failing_auth(scope: Scope, receive: Receive, send: Send) -> None:
        raise RuntimeError("private-db-dsn-canary")

    wrapped = RequestIdMiddleware(UnhandledErrorMiddleware(AuthSafetyMiddleware(failing_auth)))
    messages: list[Message] = []
    sent = False

    async def receive() -> Message:
        nonlocal sent
        if not sent:
            sent = True
            payload = b'{"current_password":"secret-cur-canary","new_password":"secret-new-canary"}'
            return {
                "type": "http.request",
                "body": payload,
                "more_body": False,
            }
        return {"type": "http.disconnect"}

    async def send(message: Message) -> None:
        messages.append(message)

    scope: Scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/v1/auth/password",
        "query_string": b"",
        "headers": [
            (b"content-type", b"application/json"),
            (b"x-request-id", b"auth-500-req-12345"),
        ],
        "state": {},
    }

    with caplog.at_level(logging.ERROR):
        asyncio.run(wrapped(scope, receive, send))

    start = next(m for m in messages if m["type"] == "http.response.start")
    body = b"".join(m.get("body", b"") for m in messages if m["type"] == "http.response.body")
    headers = {k.lower(): v for k, v in start["headers"]}
    assert start["status"] == 500
    assert headers[b"x-request-id"] == b"auth-500-req-12345"
    assert json.loads(body) == {
        "detail": "Authentication operation failed",
        "request_id": "auth-500-req-12345",
    }

    error_records = [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert len(error_records) == 1
    assert getattr(error_records[0], "request_id", None) == "auth-500-req-12345"
    for secret in ("private-db-dsn-canary", "secret-cur-canary", "secret-new-canary"):
        assert secret not in caplog.text + body.decode("utf-8")
