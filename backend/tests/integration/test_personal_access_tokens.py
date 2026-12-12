import logging
from collections.abc import Iterator
from datetime import timedelta
from typing import Any

import pytest
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, delete, inspect, select, update
from sqlalchemy.orm import Session

from alembic import command
from florabase.auth.model import LoginThrottle, PersonalAccessToken, User
from florabase.auth.security import token_digest
from florabase.auth.service import bootstrap_owner, reset_owner_password, utc_now
from florabase.core.config import CookieMode, Environment, Settings, get_settings
from florabase.main import create_app
from florabase.suppliers.model import Supplier

pytestmark = pytest.mark.integration

PASSWORD = "correct horse battery staple"
NEW_PASSWORD = "a second botanical passphrase"
ORIGIN = "https://florabase.example"
TOKENS = "/api/v1/auth/tokens"


def _settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "environment": Environment.TEST,
        "database_url": "postgresql+psycopg://unused",
        "canonical_origin": ORIGIN,
        "cookie_mode": CookieMode.SECURE,
        "login_failure_threshold": 3,
    }
    values.update(overrides)
    return Settings.model_validate(values)


def _clean(engine: Engine) -> None:
    with engine.begin() as connection:
        connection.execute(delete(User))
        connection.execute(delete(LoginThrottle))


@pytest.fixture
def client(database_engine: Engine, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    _clean(database_engine)
    monkeypatch.setattr("florabase.db.session.get_engine", lambda: database_engine)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: _settings()
    try:
        with Session(database_engine) as database, database.begin():
            bootstrap_owner(database, "owner", PASSWORD)
        yield TestClient(app, base_url=ORIGIN)
    finally:
        _clean(database_engine)


def _login(client: TestClient) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/login",
        headers={"Origin": ORIGIN},
        json={"login_name": "owner", "password": PASSWORD},
    )
    assert response.status_code == 200, response.text
    return {"Origin": ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def _create(client: TestClient, csrf: dict[str, str], **body: Any) -> dict[str, Any]:
    response = client.post(TOKENS, headers=csrf, json={"name": "Backup script", **body})
    assert response.status_code == 201, response.text
    assert response.headers["cache-control"] == "no-store"
    payload: dict[str, Any] = response.json()
    return payload


def _as_token(client: TestClient, method: str, path: str, token: str, **kwargs: Any) -> Any:
    """Send a request with only the API token: no cookie, no CSRF, no Origin."""
    bare = TestClient(client.app, base_url=ORIGIN)
    return bare.request(method, path, headers={"Authorization": f"Bearer {token}"}, **kwargs)


def test_token_lifecycle_scope_and_stable_boundary(
    client: TestClient, database_engine: Engine, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    csrf = _login(client)
    read = _create(client, csrf, scope="read")
    write = _create(client, csrf, name="Importer", scope="read_write", expires_in_days=None)
    assert read["token"].startswith("fbt_")
    assert len(read["token"]) > 40
    assert read["token_hint"] == read["token"][:8]
    assert read["expires_at"] is not None
    assert write["expires_at"] is None

    with Session(database_engine) as database:
        row = database.scalars(
            select(PersonalAccessToken).where(
                PersonalAccessToken.token_digest == token_digest(read["token"])
            )
        ).one()
        assert row.expires_at is not None
        assert row.expires_at - row.created_at == timedelta(days=90)
        assert row.last_used_at is None

    listed = client.get(TOKENS)
    assert listed.status_code == 200
    assert {item["name"] for item in listed.json()["items"]} == {"Backup script", "Importer"}
    assert read["token"] not in listed.text

    # Stable reads work with a read token and no CSRF; last_used_at is refreshed.
    assert _as_token(client, "GET", "/api/v1/plants", read["token"]).status_code == 200
    with Session(database_engine) as database:
        assert database.get(PersonalAccessToken, row.id).last_used_at is not None  # type: ignore[union-attr]

    # A read token cannot write; a read_write token passes authentication and CSRF.
    refused = _as_token(client, "POST", "/api/v1/plants", read["token"], json={})
    assert refused.status_code == 403
    assert _as_token(client, "POST", "/api/v1/plants", write["token"], json={}).status_code == 422

    # Internal operations and token management stay out of reach of any token.
    for method, path in (
        ("GET", "/api/v1/dashboard"),
        ("GET", TOKENS),
        ("POST", TOKENS),
        ("GET", "/api/v1/auth/device-sessions"),
    ):
        assert _as_token(client, method, path, write["token"]).status_code == 403, path

    # Revocation takes effect at once.
    assert client.delete(f"{TOKENS}/{read['id']}", headers=csrf).status_code == 204
    assert client.delete(f"{TOKENS}/{read['id']}", headers=csrf).status_code == 404
    revoked = _as_token(client, "GET", "/api/v1/plants", read["token"])
    assert revoked.status_code == 401
    assert revoked.headers["www-authenticate"] == "Bearer"

    for secret in (read["token"], write["token"]):
        assert all(secret not in record.getMessage() for record in caplog.records)


def test_expired_token_is_refused(client: TestClient, database_engine: Engine) -> None:
    token = _create(client, _login(client), scope="read", expires_in_days=1)
    now = utc_now()
    with Session(database_engine) as database, database.begin():
        database.execute(
            update(PersonalAccessToken).values(
                created_at=now - timedelta(days=3), expires_at=now - timedelta(seconds=1)
            )
        )
    assert _as_token(client, "GET", "/api/v1/plants", token["token"]).status_code == 401
    # Expired tokens stay listed until the owner removes them.
    assert len(client.get(TOKENS).json()["items"]) == 1


def test_password_change_keeps_tokens_unless_asked_and_offline_reset_revokes(
    client: TestClient, database_engine: Engine
) -> None:
    csrf = _login(client)
    kept = _create(client, csrf, scope="read")
    response = client.post(
        "/api/v1/auth/password",
        headers=csrf,
        json={"current_password": PASSWORD, "new_password": NEW_PASSWORD},
    )
    assert response.status_code == 200, response.text
    assert _as_token(client, "GET", "/api/v1/plants", kept["token"]).status_code == 200

    csrf = {"Origin": ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}
    response = client.post(
        "/api/v1/auth/password",
        headers=csrf,
        json={
            "current_password": NEW_PASSWORD,
            "new_password": PASSWORD,
            "revoke_api_tokens": True,
        },
    )
    assert response.status_code == 200, response.text
    assert _as_token(client, "GET", "/api/v1/plants", kept["token"]).status_code == 401

    csrf = {"Origin": ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}
    survivor = _create(client, csrf, scope="read")
    with Session(database_engine) as database, database.begin():
        reset_owner_password(database, "owner", NEW_PASSWORD)
    assert _as_token(client, "GET", "/api/v1/plants", survivor["token"]).status_code == 401


def test_failed_token_lookups_back_off_per_client(
    client: TestClient, database_engine: Engine
) -> None:
    valid = _create(client, _login(client), scope="read")["token"]
    bogus = "fbt_" + "x" * 43
    for _ in range(3):
        assert _as_token(client, "GET", "/api/v1/plants", bogus).status_code == 401
    throttled = _as_token(client, "GET", "/api/v1/plants", bogus)
    assert throttled.status_code == 429
    assert int(throttled.headers["retry-after"]) >= 1
    # Behind the bundled proxy every client shares one host: a valid token is never throttled.
    assert _as_token(client, "GET", "/api/v1/plants", valid).status_code == 200
    with Session(database_engine) as database:
        # The key fits login_throttles.login_name (String 64, no format CHECK).
        assert database.get(LoginThrottle, "pat:testclient") is not None


def test_device_session_bearer_still_reaches_internal_endpoints(client: TestClient) -> None:
    created = client.post(
        "/api/v1/auth/device-sessions",
        headers={"Content-Type": "application/json"},
        json={"login_name": "owner", "password": PASSWORD, "device_label": "Pixel"},
    )
    assert created.status_code == 201, created.text
    device_token = created.json()["token"]
    assert not device_token.startswith("fbt_")
    assert _as_token(client, "GET", "/api/v1/dashboard", device_token).status_code == 200


def test_demo_instance_refuses_token_creation(client: TestClient) -> None:
    client.app.dependency_overrides[get_settings] = lambda: _settings(demo_readonly=True)  # type: ignore[attr-defined]
    response = client.post(TOKENS, json={"name": "x", "scope": "read"})
    assert response.status_code == 403
    assert client.get(TOKENS).json() == {"items": []}


def test_stable_list_cursor_pagination_keeps_array_body_and_order(
    client: TestClient, database_engine: Engine
) -> None:
    token = _create(client, _login(client), scope="read")["token"]
    with Session(database_engine) as database, database.begin():
        database.add_all(
            [Supplier(name=f"Nursery {index:03d}", kind="nursery") for index in range(205)]
        )
    try:
        whole = _as_token(client, "GET", "/api/v1/suppliers", token)
        assert whole.status_code == 200
        assert "x-next-cursor" not in whole.headers
        expected = [row["id"] for row in whole.json()]
        assert len(expected) == 205

        seen: list[str] = []
        path = "/api/v1/suppliers?limit=50"
        pages = 0
        while path:
            page = _as_token(client, "GET", path, token)
            assert page.status_code == 200
            assert isinstance(page.json(), list)
            seen += [row["id"] for row in page.json()]
            pages += 1
            cursor = page.headers.get("x-next-cursor")
            if cursor is None:
                assert "link" not in page.headers
                break
            assert page.headers["link"].endswith('>; rel="next"')
            path = page.headers["link"][1 : page.headers["link"].index(">")]
            assert f"cursor={cursor}" in path
        assert pages == 5
        assert seen == expected

        # A deleted anchor resumes at its old position without skipping the next row.
        first = _as_token(client, "GET", "/api/v1/suppliers?limit=10", token)
        anchor = first.json()[-1]["id"]
        with Session(database_engine) as database, database.begin():
            database.execute(delete(Supplier).where(Supplier.id == anchor))
        second = _as_token(
            client, "GET", f"/api/v1/suppliers?cursor={first.headers['x-next-cursor']}", token
        )
        assert [row["id"] for row in second.json()][:1] == [expected[10]]
        assert len(second.json()) == 50  # cursor without limit uses the default page size

        assert _as_token(client, "GET", "/api/v1/suppliers?cursor=bm9wZQ", token).status_code == 400
        # {"a":1,"p":0}: a non-string anchor is a bad cursor, not a server error.
        bad_anchor = "eyJhIjoxLCJwIjowfQ"
        assert (
            _as_token(client, "GET", f"/api/v1/suppliers?cursor={bad_anchor}", token).status_code
            == 400
        )
        assert _as_token(client, "GET", "/api/v1/suppliers?limit=201", token).status_code == 422
    finally:
        with database_engine.begin() as connection:
            connection.execute(delete(Supplier))


def test_personal_access_tokens_migration_roundtrip(database_engine: Engine) -> None:
    config = Config("alembic.ini")
    _clean(database_engine)
    command.downgrade(config, "20261208_0057")
    try:
        with database_engine.connect() as connection:
            assert "personal_access_tokens" not in inspect(connection).get_table_names()
        command.upgrade(config, "head")
        with database_engine.connect() as connection:
            checks = {
                item["name"]
                for item in inspect(connection).get_check_constraints("personal_access_tokens")
            }
            assert "ck_personal_access_tokens_scope" in checks
            assert "ck_personal_access_tokens_expiry_after_create" in checks
    finally:
        command.upgrade(config, "head")
        _clean(database_engine)
