import os
import re
from pathlib import Path

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, Engine, text

from florabase.api.health import database_readiness

pytestmark = pytest.mark.integration

_DEV_POSTGRES_IMAGE_RE = re.compile(
    r"^\s+image:\s*['\"]?postgres:(?P<major>[1-9][0-9]*)(?:\.[0-9]+)*(?:-[A-Za-z0-9._-]+)?(?:@sha256:[a-f0-9]{64})?['\"]?\s*(?:#.*)?$"
)


def _expected_postgres_major() -> int:
    """Return the expected PostgreSQL major version from the tracked DEV source, never the server."""
    env_value = os.environ.get("FLORABASE_EXPECTED_PG_MAJOR")
    if env_value is not None:
        raw = env_value.strip()
        if not raw.isdigit() or int(raw) <= 0:
            raise AssertionError(f"Invalid FLORABASE_EXPECTED_PG_MAJOR: {env_value!r}")
        return int(raw)

    compose_dev = Path(__file__).resolve().parents[3] / "compose.dev.yaml"
    if compose_dev.is_file():
        in_services = False
        in_db = False
        for line in compose_dev.read_text(encoding="utf-8").splitlines():
            if re.match(r"^[A-Za-z0-9_-]+:\s*(?:#.*)?$", line):
                in_services = line.startswith("services:")
                in_db = False
                continue
            if in_services and re.match(r"^  [A-Za-z0-9_-]+:\s*(?:#.*)?$", line):
                in_db = line.startswith("  db:")
                continue
            if in_db:
                match = _DEV_POSTGRES_IMAGE_RE.match(line)
                if match:
                    return int(match.group("major"))
        raise AssertionError(f"Could not find services.db.image in {compose_dev}")

    raise AssertionError(
        "Expected PostgreSQL major version is unavailable: set FLORABASE_EXPECTED_PG_MAJOR "
        "from compose.dev.yaml (scripts/disposable_workflow.py sets it automatically)."
    )


def test_postgresql_server_matches_expected_major_and_migrations(
    database_connection: Connection,
) -> None:
    expected_major = _expected_postgres_major()
    server_version = database_connection.execute(text("SHOW server_version_num")).scalar_one()
    server_major = int(server_version) // 10000
    revision = database_connection.execute(
        text("SELECT version_num FROM alembic_version")
    ).scalar_one()
    initialized = database_connection.execute(
        text("SELECT value FROM app_metadata WHERE key = 'schema_initialized'")
    ).scalar_one()

    assert server_major == expected_major, (
        f"Integration tests ran against PostgreSQL {server_major}, "
        f"expected PostgreSQL {expected_major} from compose.dev.yaml"
    )
    assert revision == ScriptDirectory.from_config(Config("alembic.ini")).get_current_head()
    assert initialized == "true"
    database_readiness()


def test_each_test_uses_an_uncommitted_transaction(
    database_connection: Connection, database_engine: Engine
) -> None:
    database_connection.execute(
        text("INSERT INTO app_metadata (key, value) VALUES ('integration_isolation_probe', 'true')")
    )

    local_count = database_connection.execute(
        text("SELECT count(*) FROM app_metadata WHERE key = 'integration_isolation_probe'")
    ).scalar_one()
    with database_engine.connect() as independent_connection:
        external_count = independent_connection.execute(
            text("SELECT count(*) FROM app_metadata WHERE key = 'integration_isolation_probe'")
        ).scalar_one()

    assert local_count == 1
    assert external_count == 0
