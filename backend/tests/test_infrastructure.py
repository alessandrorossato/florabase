import asyncio
import contextlib
import json
import logging
import os
import subprocess
import sys
from collections.abc import Callable, Generator, Iterator, Sequence
from pathlib import Path
from typing import Annotated, cast
from unittest.mock import MagicMock, patch
from uuid import uuid7

import pytest
from fastapi import APIRouter, Depends, FastAPI
from fastapi.dependencies.models import Dependant
from fastapi.exceptions import DependencyScopeError
from fastapi.routing import APIRoute, APIWebSocketRoute, iter_route_contexts
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool
from starlette.routing import BaseRoute

from florabase.auth.dependencies import AuthenticatedActor, require_authenticated_actor
from florabase.auth.model import AuthSession
from florabase.auth.service import InvalidCredentialsError
from florabase.core.config import CookieMode, Environment, LogFormat, Settings, get_settings
from florabase.core.logging import (
    AuthAccessFilter,
    HealthProbeAccessFilter,
    JsonFormatter,
    configure_logging,
)
from florabase.db.session import (
    READINESS_CONNECT_TIMEOUT_SECONDS,
    check_database,
    get_database_session,
    get_engine,
    get_readiness_engine,
)
from florabase.main import app, create_app, lifespan


def settings(*, log_format: LogFormat = LogFormat.JSON) -> Settings:
    return Settings.model_validate(
        {
            "environment": Environment.TEST,
            "database_url": "postgresql+psycopg://test:test@db/test",
            "cors_origins": ["http://localhost:5173"],
            "cookie_mode": CookieMode.SECURE,
            "log_format": log_format,
        }
    )


def test_json_formatter_includes_exception() -> None:
    formatter = JsonFormatter()
    try:
        raise RuntimeError("visible failure")
    except RuntimeError:
        record = logging.LogRecord(
            "florabase.test",
            logging.ERROR,
            __file__,
            1,
            "request failed",
            (),
            exc_info=sys.exc_info(),
        )

    payload = json.loads(formatter.format(record))

    assert payload["level"] == "ERROR"
    assert payload["message"] == "request failed"
    assert "RuntimeError: visible failure" in payload["exception"]


def test_configure_logging_supports_json_and_text() -> None:
    root = logging.getLogger()
    access = logging.getLogger("uvicorn.access")
    original_handlers = root.handlers.copy()
    original_level = root.level
    original_filters = access.filters.copy()
    try:
        access.filters.clear()
        configure_logging(settings())
        assert isinstance(root.handlers[0].formatter, JsonFormatter)

        configure_logging(settings(log_format=LogFormat.TEXT))
        assert not isinstance(root.handlers[0].formatter, JsonFormatter)
        assert sum(isinstance(item, AuthAccessFilter) for item in access.filters) == 1
        assert sum(isinstance(item, HealthProbeAccessFilter) for item in access.filters) == 1
    finally:
        root.handlers = original_handlers
        root.setLevel(original_level)
        access.filters = original_filters


def _access_record(client: str, method: str, path: str, status: int) -> logging.LogRecord:
    return logging.LogRecord(
        "uvicorn.access",
        logging.INFO,
        "",
        0,
        '%s - "%s %s HTTP/%s" %d',
        (client, method, path, "1.1", status),
        None,
    )


@pytest.mark.parametrize(
    "client",
    ["127.0.0.1", "127.0.0.1:54321", "::1", "::1:8080", "::1:54321", "[::1]:54321"],
)
@pytest.mark.parametrize("path", ["/api/v1/health", "/api/v1/ready"])
def test_health_probe_filter_drops_loopback_2xx(client: str, path: str) -> None:
    probe_filter = HealthProbeAccessFilter()
    assert not probe_filter.filter(_access_record(client, "GET", path, 200))


@pytest.mark.parametrize(
    ("client", "method", "path", "status"),
    [
        ("127.0.0.1:54321", "GET", "/api/v1/ready", 503),
        ("127.0.0.1:54321", "GET", "/api/v1/health", 500),
        ("::1:54321", "GET", "/api/v1/ready", 503),
        ("198.51.100.3:54321", "GET", "/api/v1/health", 200),
        ("198.51.100.3:54321", "GET", "/api/v1/ready", 200),
        ("203.0.113.5:1234", "GET", "/api/v1/ready", 200),
        ("2001:db8::1:443", "GET", "/api/v1/health", 200),
        ("127.0.0.1:54321", "GET", "/api/v1/plants", 200),
        ("127.0.0.1:54321", "POST", "/api/v1/health", 200),
        ("127.0.0.1:54321", "GET", "/api/v1/health?check=1", 200),
        ("127.0.0.1:notaport", "GET", "/api/v1/health", 200),
    ],
)
def test_health_probe_filter_keeps_non_loopback_errors_and_other_requests(
    client: str, method: str, path: str, status: int
) -> None:
    probe_filter = HealthProbeAccessFilter()
    assert probe_filter.filter(_access_record(client, method, path, status))


def test_health_probe_filter_coexists_with_auth_query_scrubbing() -> None:
    auth_filter = AuthAccessFilter()
    probe_filter = HealthProbeAccessFilter()

    auth_record = _access_record(
        "127.0.0.1:54321", "POST", "/api/v1/auth/password?token=canary", 400
    )
    assert auth_filter.filter(auth_record)
    assert probe_filter.filter(auth_record)
    assert "canary" not in auth_record.getMessage()
    assert "/api/v1/auth/password" in auth_record.getMessage()

    probe_record = _access_record("127.0.0.1:54321", "GET", "/api/v1/health", 200)
    assert auth_filter.filter(probe_record)
    assert not probe_filter.filter(probe_record)


def test_database_check_executes_probe() -> None:
    engine = MagicMock()
    with (
        patch("florabase.db.session._readiness_ok_until", 0.0),
        patch("florabase.db.session.get_readiness_engine", return_value=engine),
    ):
        check_database()

    engine.connect.return_value.__enter__.return_value.execute.assert_called_once()


def test_readiness_reuses_only_a_recent_success() -> None:
    engine = MagicMock()
    clock = [100.0]
    with (
        patch("florabase.db.session._readiness_ok_until", 0.0),
        patch("florabase.db.session.get_readiness_engine", return_value=engine),
        patch("florabase.db.session.time.monotonic", side_effect=lambda: clock[0]),
    ):
        check_database()
        clock[0] += 0.5
        check_database()
        assert engine.connect.call_count == 1
        clock[0] += 1.0
        check_database()
        assert engine.connect.call_count == 2
        # A failure is never cached: the next probe tries again.
        clock[0] += 2.0
        engine.connect.side_effect = OperationalError("SELECT 1", {}, RuntimeError("down"))
        for _ in range(2):
            with pytest.raises(OperationalError):
                check_database()
        assert engine.connect.call_count == 4


def test_readiness_engine_is_unpooled_and_time_bounded() -> None:
    get_readiness_engine.cache_clear()
    with (
        patch("florabase.db.session.get_settings", return_value=settings()),
        patch("florabase.db.session.create_engine") as create,
    ):
        get_readiness_engine()
    get_readiness_engine.cache_clear()
    keywords = create.call_args.kwargs
    assert keywords["poolclass"] is NullPool
    assert keywords["connect_args"]["connect_timeout"] == READINESS_CONNECT_TIMEOUT_SECONDS
    assert (
        keywords["connect_args"]["options"]
        == "-c statement_timeout=2000 -c jit=off -c timezone=UTC"
    )
    # Docker health checks give the probe 5 to 10 seconds.
    assert READINESS_CONNECT_TIMEOUT_SECONDS < 5


def test_database_session_commits_and_rolls_back() -> None:
    session = MagicMock()
    session_class = MagicMock()
    session_class.return_value.__enter__.return_value = session
    with (
        patch("florabase.db.session.get_engine", return_value=MagicMock()),
        patch("florabase.db.session.Session", session_class),
    ):
        successful = get_database_session(None)
        assert next(successful) is session
        with pytest.raises(StopIteration):
            next(successful)
        session.commit.assert_called_once()

        failing = cast(Generator[object], get_database_session(None))
        assert next(failing) is session
        with pytest.raises(RuntimeError, match="failure"):
            failing.throw(RuntimeError("failure"))
        session.rollback.assert_called_once()


def _session_dependencies(dependant: Dependant) -> Iterator[Dependant]:
    """Every node in a resolved dependency tree, at any depth, that yields the request Session."""
    for dependency in dependant.dependencies:
        if dependency.call is get_database_session:
            yield dependency
        yield from _session_dependencies(dependency)


def _database_session_violations(routes: Sequence[BaseRoute]) -> tuple[set[str], list[str]]:
    """Inspect each route's effective dependency tree, as FastAPI resolves it per request.

    ``RouteContext.dependant`` merges application, every enclosing router, and route-level
    dependencies with nested sub-dependencies such as authentication and CSRF. Every Session node
    must be function-scoped, so it commits before the response starts, and cached, so all nodes in
    one request share the same Session; FastAPI's cache key includes the scope, and an uncached
    node is solved again, so either deviation creates an independent second transaction.
    """
    operations: set[str] = set()
    violations: list[str] = []
    for context in iter_route_contexts(routes):
        if not isinstance(context.route, APIRoute | APIWebSocketRoute):
            continue
        methods = sorted(context.methods or {"WEBSOCKET"})
        operations.update(f"{method} {context.path}" for method in methods)
        for dependency in _session_dependencies(context.dependant):
            if dependency.scope != "function":
                violations.append(f"{methods} {context.path}: scope={dependency.scope!r}")
            if not dependency.use_cache:
                violations.append(f"{methods} {context.path}: use_cache=False")
    return operations, violations


def test_every_route_uses_one_function_scoped_cached_database_session() -> None:
    """TX-001: commit must precede the response, and one request must own one Session."""
    operations, violations = _database_session_violations(app.routes)
    assert violations == []
    documented = {
        f"{method.upper()} {path}"
        for path, item in app.openapi()["paths"].items()
        for method in item
    }
    assert operations == documented
    session_routes = [
        context
        for context in iter_route_contexts(app.routes)
        if isinstance(context.route, APIRoute)
        and any(True for _ in _session_dependencies(context.dependant))
    ]
    assert len(session_routes) > 150


def _authenticated(
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> Session:
    return database


def _uncached_authenticated(
    database: Annotated[Session, Depends(get_database_session, scope="function", use_cache=False)],
) -> Session:
    return database


def _request_scoped_authenticated(
    database: Annotated[Session, Depends(get_database_session)],
) -> Session:
    return database


def _guarded_app(actor: Callable[..., Session]) -> FastAPI:
    """Nest the Session under a router-level authentication dependency, like require_csrf."""
    router = APIRouter(prefix="/guarded", dependencies=[Depends(actor)])

    @router.post("/write")
    def write(
        actor_database: Annotated[Session, Depends(actor)],
        database: Annotated[Session, Depends(get_database_session, scope="function")],
    ) -> dict[str, bool]:
        return {"shared": actor_database is database}

    probe = FastAPI()
    outer = APIRouter(prefix="/api")
    outer.include_router(router)
    probe.include_router(outer)
    return probe


def test_session_guard_accepts_nested_cached_function_scope() -> None:
    operations, violations = _database_session_violations(_guarded_app(_authenticated).routes)
    assert operations == {"POST /api/guarded/write"}
    assert violations == []


def test_session_guard_rejects_nested_uncached_session() -> None:
    _, violations = _database_session_violations(_guarded_app(_uncached_authenticated).routes)
    assert violations
    assert all(violation.endswith("use_cache=False") for violation in violations)
    assert all(
        "POST" in violation and "/api/guarded/write" in violation for violation in violations
    )


def test_request_scoped_session_cannot_be_declared() -> None:
    """The Session's own function-scoped dependency makes FastAPI refuse it at route creation."""
    with pytest.raises(DependencyScopeError, match="get_database_session"):
        _guarded_app(_request_scoped_authenticated)


def _shares_one_session(actor: Callable[..., Session]) -> bool:
    """Resolve the endpoint's cached Session first, then an authentication-style dependency."""
    probe = FastAPI()

    @probe.post("/write")
    def write(
        database: Annotated[Session, Depends(get_database_session, scope="function")],
        actor_database: Annotated[Session, Depends(actor)],
    ) -> dict[str, bool]:
        return {"shared": actor_database is database}

    session_class = MagicMock()
    session_class.return_value.__enter__.side_effect = lambda: MagicMock()
    with (
        patch("florabase.db.session.get_engine", return_value=MagicMock()),
        patch("florabase.db.session.Session", session_class),
        TestClient(probe) as client,
    ):
        return bool(client.post("/write").json()["shared"])


def test_rejected_session_declarations_really_open_a_second_session() -> None:
    """The rejected declaration is not cosmetic: it splits one request's transaction."""
    assert _shares_one_session(_authenticated)
    assert not _shares_one_session(_uncached_authenticated)


def _send_probe_write(*, fail_commit: bool) -> list[str]:
    """Drive the production dependency declaration through ASGI and record the event order."""
    events: list[str] = []
    session = MagicMock()
    session.commit.side_effect = (
        RuntimeError("commit failed") if fail_commit else lambda: events.append("commit")
    )
    session.rollback.side_effect = lambda: events.append("rollback")
    session_class = MagicMock()
    session_class.return_value.__enter__.return_value = session
    probe = FastAPI()

    @probe.post("/write", status_code=201)
    def write(
        database: Annotated[Session, Depends(get_database_session, scope="function")],
    ) -> dict[str, bool]:
        events.append("endpoint")
        return {"ok": database is session}

    async def receive() -> dict[str, object]:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message: dict[str, object]) -> None:
        if message["type"] == "http.response.start":
            events.append(f"response-start {message['status']}")

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": "/write",
        "raw_path": b"/write",
        "query_string": b"",
        "headers": [],
        "client": ("127.0.0.1", 1),
        "server": ("testserver", 80),
    }
    with (
        patch("florabase.db.session.get_engine", return_value=MagicMock()),
        patch("florabase.db.session.Session", session_class),
        contextlib.suppress(RuntimeError),
    ):
        asyncio.run(probe(scope, receive, send))  # type: ignore[arg-type]
    return events


def test_function_scoped_session_commits_before_response_start() -> None:
    assert _send_probe_write(fail_commit=False) == ["endpoint", "commit", "response-start 201"]


def test_function_scoped_commit_failure_never_sends_success() -> None:
    assert _send_probe_write(fail_commit=True) == ["endpoint", "rollback", "response-start 500"]


def test_engine_uses_central_settings() -> None:
    get_engine.cache_clear()
    with patch("florabase.db.session.get_settings", return_value=settings()):
        engine = get_engine()
    try:
        assert engine.url.database == "test"
    finally:
        engine.dispose()
        get_engine.cache_clear()


def test_app_applies_cors_and_lifespan_logging() -> None:
    with patch("florabase.main.get_settings", return_value=settings()):
        application = create_app()
    assert [getattr(m.cls, "__name__", None) for m in application.user_middleware] == [
        "RequestIdMiddleware",
        "NativeAppCorsMiddleware",
        "CORSMiddleware",
        "UnhandledErrorMiddleware",
        "AuthSafetyMiddleware",
    ]
    cors_middlewares = [
        m
        for m in application.user_middleware
        if getattr(m.cls, "__name__", None) == "CORSMiddleware"
    ]
    assert len(cors_middlewares) == 1
    assert cors_middlewares[0].kwargs["allow_origins"] == ["http://localhost:5173"]

    async def enter_lifespan() -> None:
        with (
            patch("florabase.main.get_settings", return_value=settings()),
            patch("florabase.main.configure_logging") as configure,
        ):
            async with lifespan(application):
                configure.assert_called_once()

    asyncio.run(enter_lifespan())


DOCS_AND_SCHEMA_PATHS = ("/docs", "/redoc", "/docs/oauth2-redirect", "/openapi.json")


def _production_settings(attachment_root: Path | None = None) -> Settings:
    values: dict[str, object] = {
        "environment": Environment.PRODUCTION,
        "database_url": "postgresql+psycopg://test:test@db/test",
        "canonical_origin": "https://florabase.example",
        "cors_origins": [],
        "cookie_mode": CookieMode.SECURE,
    }
    if attachment_root is not None:
        values["attachment_storage_root"] = str(attachment_root)
    return Settings.model_validate(values)


def test_production_disables_docs_and_schema_routes(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("FLORABASE_ENVIRONMENT", "production")
    monkeypatch.setenv("FLORABASE_DATABASE_URL", "postgresql+psycopg://test:test@db/test")
    monkeypatch.setenv("FLORABASE_CANONICAL_ORIGIN", "https://florabase.example")
    monkeypatch.setenv("FLORABASE_COOKIE_MODE", "secure")
    monkeypatch.setenv("FLORABASE_CORS_ORIGINS", "[]")
    monkeypatch.setenv("FLORABASE_ATTACHMENT_STORAGE_ROOT", str(tmp_path))
    get_settings.cache_clear()
    try:
        production_app = create_app()
    finally:
        get_settings.cache_clear()

    route_paths = {
        getattr(context, "path", None) for context in iter_route_contexts(production_app.routes)
    }
    for path in DOCS_AND_SCHEMA_PATHS:
        assert path not in route_paths

    with TestClient(production_app) as client:
        for path in DOCS_AND_SCHEMA_PATHS:
            assert client.get(path).status_code == 404
            assert client.head(path).status_code == 404


def test_development_preserves_docs_and_schema_routes(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.setenv("FLORABASE_ENVIRONMENT", "development")
    monkeypatch.setenv("FLORABASE_DATABASE_URL", "postgresql+psycopg://test:test@db/test")
    monkeypatch.setenv("FLORABASE_CANONICAL_ORIGIN", "http://localhost:5173")
    monkeypatch.setenv("FLORABASE_COOKIE_MODE", "loopback-development")
    monkeypatch.setenv("FLORABASE_CORS_ORIGINS", '["http://localhost:5173"]')
    monkeypatch.setenv("FLORABASE_ATTACHMENT_STORAGE_ROOT", str(tmp_path))
    get_settings.cache_clear()
    try:
        development_app = create_app()
    finally:
        get_settings.cache_clear()

    with TestClient(development_app) as client:
        for path in DOCS_AND_SCHEMA_PATHS:
            assert client.get(path).status_code == 200
            assert client.head(path).status_code == 200
        schema_response = client.get("/openapi.json")
        assert schema_response.json()["openapi"].startswith("3.")
        assert "/api/v1/health" in schema_response.json()["paths"]


def test_offline_openapi_generation_works_in_production_and_matches_artifact() -> None:
    with patch("florabase.main.get_settings", return_value=_production_settings()):
        production_app = create_app()

    schema = production_app.openapi()
    assert schema == app.openapi()
    committed = (Path(__file__).resolve().parents[1] / "openapi.json").read_text(encoding="utf-8")
    assert json.dumps(schema, indent=2, sort_keys=True) + "\n" == committed


def test_production_route_inventory_satisfies_gsec_allowlist() -> None:
    with patch("florabase.main.get_settings", return_value=_production_settings()):
        production_app = create_app()
    non_api_contexts = [
        context
        for context in iter_route_contexts(production_app.routes)
        if not isinstance(context.route, APIRoute)
    ]
    assert non_api_contexts == []

    result = subprocess.run(
        [sys.executable, "scripts/check_api_routes.py", "--format", "json"],
        cwd=Path(__file__).resolve().parents[1],
        # Ambient FLORABASE_* settings must not leak into the production inventory check.
        env={key: value for key, value in os.environ.items() if not key.startswith("FLORABASE_")}
        | {
            "FLORABASE_ENVIRONMENT": "production",
            "FLORABASE_DATABASE_URL": "postgresql+psycopg://test:test@db/test",
            "FLORABASE_CANONICAL_ORIGIN": "https://florabase.example",
            "FLORABASE_COOKIE_MODE": "secure",
            "FLORABASE_CORS_ORIGINS": "[]",
        },
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_production_public_and_authenticated_api_routes_remain_intact(tmp_path: Path) -> None:
    production_settings = _production_settings(tmp_path)
    with patch("florabase.main.get_settings", return_value=production_settings):
        production_app = create_app()

    actor = AuthenticatedActor(
        user_id=uuid7(),
        login_name="owner",
        display_name="Owner",
        owner=True,
        session=MagicMock(spec=AuthSession),
    )

    with (
        patch("florabase.main.get_settings", return_value=production_settings),
        patch("florabase.api.health.check_database"),
        patch("florabase.auth.api.authenticate", side_effect=InvalidCredentialsError),
        TestClient(production_app) as client,
    ):
        assert client.get("/api/v1/health").json() == {"status": "ok"}
        assert client.get("/api/v1/ready").json() == {"status": "ok"}
        assert client.get("/api/v1/auth/session").status_code == 401

        production_app.dependency_overrides[get_database_session] = lambda: MagicMock(spec=Session)
        production_app.dependency_overrides[get_settings] = lambda: production_settings
        try:
            login_response = client.post(
                "/api/v1/auth/login",
                json={"login_name": "owner", "password": "wrong-password-123"},
                headers={"Origin": "https://florabase.example"},
            )
            assert login_response.status_code == 401

            production_app.dependency_overrides[require_authenticated_actor] = lambda: actor
            session_response = client.get("/api/v1/auth/session")
            assert session_response.status_code == 200
            assert session_response.json() == {
                "user_id": str(actor.user_id),
                "login_name": "owner",
                "display_name": "Owner",
                "owner": True,
                "canonical_origin": "https://florabase.example",
                "demo_readonly": False,
                "online_enrichment_prompt_needed": False,
            }
        finally:
            production_app.dependency_overrides.clear()
