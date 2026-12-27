"""Disposable PostgreSQL integration tests for multi-release schema upgrades."""

from __future__ import annotations

import secrets
import textwrap
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import Engine, create_engine, inspect, text
from sqlalchemy.exc import ProgrammingError

from alembic import command
from florabase.db import release_schema

pytestmark = pytest.mark.integration

ALEMBIC_DIR = Path(__file__).resolve().parents[2] / "alembic"
ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"


def _create_disposable_database(base_engine: Engine) -> Iterator[tuple[Engine, str]]:
    db_name = f"florabase_upg_{secrets.token_hex(6)}"
    with base_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text(f'CREATE DATABASE "{db_name}"'))
    url = base_engine.url.set(database=db_name)
    engine = create_engine(url, pool_pre_ping=True)
    try:
        yield engine, url.render_as_string(hide_password=False)
    finally:
        engine.dispose()
        with base_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)'))


@pytest.fixture
def disposable_db(
    database_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> Iterator[tuple[Engine, str]]:
    for engine, url in _create_disposable_database(database_engine):
        monkeypatch.setattr(release_schema, "get_readiness_engine", lambda e=engine: e)
        yield engine, url


def _snapshot_db(engine: Engine) -> dict[str, Any]:
    """Capture public schema tables, columns, and ordered row data for before/after equality."""
    with engine.connect() as conn:
        insp = inspect(conn)
        tables = sorted(insp.get_table_names(schema="public"))
        columns: dict[str, list[tuple[str, str]]] = {}
        rows: dict[str, list[tuple[Any, ...]]] = {}
        for table in tables:
            cols = insp.get_columns(table, schema="public")
            columns[table] = [(c["name"], str(c["type"])) for c in cols]
            col_names = [c["name"] for c in cols]
            order_by = ", ".join(f'"{name}"' for name in col_names)
            result = conn.execute(text(f'SELECT * FROM "{table}" ORDER BY {order_by}')).fetchall()
            rows[table] = [tuple(r) for r in result]
        return {"tables": tables, "columns": columns, "rows": rows}


def _write_matching_marker(engine: Engine, state_dir: Path, **override: str) -> None:
    with engine.connect() as conn:
        identity = release_schema.cluster_identity(conn)
    values = {"FLORABASE_INSTALLATION_ID": "ab12cd34", **identity, **override}
    (state_dir / release_schema.MARKER_NAME).write_text(
        "".join(f"{key}={values[key]}\n" for key in release_schema.MARKER_KEYS)
    )


def _make_chain_config(
    work: Path,
    migrations: list[tuple[str, str | None, str]],
    *,
    use_real_env: bool = True,
) -> tuple[Config, ScriptDirectory, str]:
    versions_dir = work / "versions"
    versions_dir.mkdir(parents=True, exist_ok=True)
    for rev, down, body in migrations:
        down_literal = "None" if down is None else f'"{down}"'
        script = (
            "from alembic import op\n"
            "import sqlalchemy as sa\n\n"
            f'revision = "{rev}"\n'
            f"down_revision = {down_literal}\n"
            "branch_labels = None\n"
            "depends_on = None\n\n"
            "def upgrade() -> None:\n"
            f"{textwrap.indent(textwrap.dedent(body).strip(), '    ')}\n\n"
            "def downgrade() -> None:\n"
            "    pass\n"
        )
        (versions_dir / f"{rev}_step.py").write_text(script)

    config = Config()
    if use_real_env:
        config.set_main_option("script_location", str(ALEMBIC_DIR))
        config.set_main_option("version_locations", str(versions_dir))
    else:
        script_dir = work / "no_hook_alembic"
        script_dir.mkdir(parents=True, exist_ok=True)
        (script_dir / "env.py").write_text(
            textwrap.dedent("""\
                from alembic import context

                connection = context.config.attributes["connection"]
                context.configure(connection=connection)
                with context.begin_transaction():
                    context.run_migrations()
            """)
        )
        config.set_main_option("script_location", str(script_dir))
        config.set_main_option("version_locations", str(versions_dir))

    scripts = ScriptDirectory.from_config(config)
    heads = scripts.get_heads()
    assert len(heads) == 1
    return config, scripts, heads[0]


def _upgrade_to(engine: Engine, config: Config, revision: str) -> None:
    with engine.begin() as conn:
        config.attributes["connection"] = conn
        command.upgrade(config, revision)


def _fake_dump(recorded: list[str]) -> release_schema.Dump:
    def dump(backup_dir: Path, name: str) -> Path:
        recorded.append(name)
        target = backup_dir / name
        target.write_bytes(b"PGDMP-verified-fixture")
        return target

    return dump


STANDARD_CHAIN: list[tuple[str, str | None, str]] = [
    (
        "20260101_0001",
        None,
        """
        op.execute("CREATE TABLE items (id integer PRIMARY KEY, name text NOT NULL)")
        """,
    ),
    (
        "20260102_0002",
        "20260101_0001",
        """
        op.execute("ALTER TABLE items ADD COLUMN stage text NOT NULL DEFAULT 's1'")
        """,
    ),
    (
        "20260103_0003",
        "20260102_0002",
        """
        op.execute("ALTER TABLE items ADD COLUMN score integer NOT NULL DEFAULT 10")
        op.execute("UPDATE items SET score = score + 5")
        """,
    ),
    (
        "20260104_0004",
        "20260103_0003",
        """
        op.execute("ALTER TABLE items ADD COLUMN archived boolean NOT NULL DEFAULT false")
        """,
    ),
]


def test_upgrade_one_release_behind_with_data(
    disposable_db: tuple[Engine, str], tmp_path: Path
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config, scripts, head = _make_chain_config(tmp_path / "chain", STANDARD_CHAIN)
    _upgrade_to(engine, config, "20260103_0003")
    with engine.begin() as conn:
        conn.execute(
            text("INSERT INTO items (id, name, stage, score) VALUES (1, 'rosa', 's2', 42)")
        )
    _write_matching_marker(engine, state)

    dumps: list[str] = []
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260102_0002")
    release_schema.deploy(
        config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
    )

    assert len(dumps) == 1
    assert dumps[0].startswith("florabase-20260103_0003-to-20260104_0004-")
    with engine.connect() as conn:
        assert release_schema.current_heads(conn) == ("20260104_0004",)
        row = conn.execute(text("SELECT id, name, stage, score, archived FROM items")).one()
        assert row == (1, "rosa", "s2", 42, False)


def test_upgrade_several_releases_behind_with_data(
    disposable_db: tuple[Engine, str], tmp_path: Path
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config, scripts, head = _make_chain_config(tmp_path / "chain", STANDARD_CHAIN)
    _upgrade_to(engine, config, "20260101_0001")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO items (id, name) VALUES (1, 'aloe'), (2, 'agave')"))
    _write_matching_marker(engine, state)

    dumps: list[str] = []
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260101_0001")
    release_schema.deploy(
        config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
    )

    assert len(dumps) == 1
    assert dumps[0].startswith("florabase-20260101_0001-to-20260104_0004-")
    with engine.connect() as conn:
        assert release_schema.current_heads(conn) == ("20260104_0004",)
        rows = [
            tuple(r)
            for r in conn.execute(
                text("SELECT id, name, stage, score, archived FROM items ORDER BY id")
            ).fetchall()
        ]
        assert rows == [(1, "aloe", "s1", 15, False), (2, "agave", "s1", 15, False)]


def test_upgrade_from_exact_oldest_supported(
    disposable_db: tuple[Engine, str], tmp_path: Path
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config, scripts, head = _make_chain_config(tmp_path / "chain", STANDARD_CHAIN)
    _upgrade_to(engine, config, "20260102_0002")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO items (id, name, stage) VALUES (7, 'salvia', 'kept')"))
    _write_matching_marker(engine, state)

    dumps: list[str] = []
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260102_0002")
    release_schema.deploy(
        config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
    )

    assert len(dumps) == 1
    assert dumps[0].startswith("florabase-20260102_0002-to-20260104_0004-")
    with engine.connect() as conn:
        assert release_schema.current_heads(conn) == ("20260104_0004",)
        row = conn.execute(text("SELECT id, name, stage, score, archived FROM items")).one()
        assert row == (7, "salvia", "kept", 15, False)


def test_upgrade_converted_beta17_database_at_oldest_transitions_marker(
    disposable_db: tuple[Engine, str], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config, scripts, head = _make_chain_config(tmp_path / "chain", STANDARD_CHAIN)
    _upgrade_to(engine, config, "20260102_0002")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO items (id, name, stage) VALUES (3, 'beta17', 'pg18')"))
        actual_identity = release_schema.cluster_identity(conn)

    old_system_id = "1111222233334444555"
    _write_matching_marker(
        engine, state, FLORABASE_PG_MAJOR="18", FLORABASE_PG_SYSTEM_ID=old_system_id
    )
    monkeypatch.setattr(
        release_schema,
        "cluster_identity",
        lambda _: {
            "FLORABASE_PG_MAJOR": "19",
            "FLORABASE_PG_SYSTEM_ID": actual_identity["FLORABASE_PG_SYSTEM_ID"],
        },
    )
    monkeypatch.setattr(
        release_schema, "converted_from_setting", lambda _: f"18:{old_system_id}"
    )

    dumps: list[str] = []
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260102_0002")
    release_schema.deploy(
        config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
    )

    assert len(dumps) == 1
    assert dumps[0].startswith("florabase-20260102_0002-to-20260104_0004-")
    updated = release_schema.read_marker(state)
    assert updated == {
        "FLORABASE_INSTALLATION_ID": "ab12cd34",
        "FLORABASE_PG_MAJOR": "19",
        "FLORABASE_PG_SYSTEM_ID": actual_identity["FLORABASE_PG_SYSTEM_ID"],
    }
    assert (state / release_schema.MARKER_PG18_BACKUP_NAME).is_file()
    with engine.connect() as conn:
        assert release_schema.current_heads(conn) == ("20260104_0004",)


def test_real_florabase_migrations_from_0066_to_head(
    disposable_db: tuple[Engine, str], tmp_path: Path
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config = Config(str(ALEMBIC_INI))
    config.set_main_option("script_location", str(ALEMBIC_DIR))
    scripts = ScriptDirectory.from_config(config)
    head = scripts.get_heads()[0]

    _upgrade_to(engine, config, "20261224_0066")
    _write_matching_marker(engine, state)
    floor = release_schema.oldest_supported_release(ALEMBIC_DIR / "release-upgrade-from.json")
    assert floor is not None
    assert floor.alembic_head == "20261224_0066"

    dumps: list[str] = []
    release_schema.deploy(
        config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
    )

    assert len(dumps) == 1
    assert dumps[0].startswith(f"florabase-20261224_0066-to-{head}-")
    with engine.connect() as conn:
        assert release_schema.current_heads(conn) == (head,)
        assert inspect(conn).has_table("offline_actions")
        cols = {c["name"] for c in inspect(conn).get_columns("media_assets")}
        assert "hidden_from_gallery" in cols


def test_refuse_one_older_than_oldest_leaves_db_unchanged(
    disposable_db: tuple[Engine, str], tmp_path: Path
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config, scripts, head = _make_chain_config(tmp_path / "chain", STANDARD_CHAIN)
    _upgrade_to(engine, config, "20260101_0001")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO items (id, name) VALUES (1, 'keep-me')"))
    _write_matching_marker(engine, state)
    before = _snapshot_db(engine)

    dumps: list[str] = []
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260102_0002")
    with pytest.raises(
        release_schema.SchemaError,
        match=(
            r"20260101_0001.*older than the oldest release"
            r".*install v0\.1\.0-beta\.18 first.*nothing was changed"
        ),
    ):
        release_schema.deploy(
            config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
        )

    assert dumps == []
    assert _snapshot_db(engine) == before


@pytest.mark.parametrize(
    ("revision", "pattern"),
    [
        (
            "20991231_9999",
            r"20991231_9999.*probably comes from a newer release.*nothing was changed",
        ),
        ("foreign_rev", r"foreign_rev.*not known to this image.*nothing was changed"),
        ("20260102_9999", r"20260102_9999.*not known to this image.*nothing was changed"),
    ],
)
def test_refuse_unknown_revisions_leaves_db_unchanged(
    disposable_db: tuple[Engine, str], tmp_path: Path, revision: str, pattern: str
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config, scripts, head = _make_chain_config(tmp_path / "chain", STANDARD_CHAIN)
    _upgrade_to(engine, config, "20260102_0002")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO items (id, name, stage) VALUES (1, 'intact', 's1')"))
        conn.execute(text("UPDATE alembic_version SET version_num = :rev"), {"rev": revision})
    _write_matching_marker(engine, state)
    before = _snapshot_db(engine)

    dumps: list[str] = []
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260102_0002")
    with pytest.raises(release_schema.SchemaError, match=pattern):
        release_schema.deploy(
            config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
        )

    assert dumps == []
    assert _snapshot_db(engine) == before


def test_refuse_two_current_revisions_leaves_db_unchanged(
    disposable_db: tuple[Engine, str], tmp_path: Path
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config, scripts, head = _make_chain_config(tmp_path / "chain", STANDARD_CHAIN)
    _upgrade_to(engine, config, "20260102_0002")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO alembic_version (version_num) VALUES ('20260103_0003')"))
    _write_matching_marker(engine, state)
    before = _snapshot_db(engine)

    dumps: list[str] = []
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260102_0002")
    with pytest.raises(
        release_schema.SchemaError,
        match=r"multiple revisions.*20260102_0002.*20260103_0003.*nothing was changed",
    ):
        release_schema.deploy(
            config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
        )

    assert dumps == []
    assert _snapshot_db(engine) == before


def test_empty_database_initializes_without_marker_and_refuses_with_marker(
    disposable_db: tuple[Engine, str], tmp_path: Path
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config, scripts, head = _make_chain_config(tmp_path / "chain", STANDARD_CHAIN)
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260102_0002")

    # Empty DB with a marker is refused and left empty.
    _write_matching_marker(engine, state)
    before_empty = _snapshot_db(engine)
    dumps: list[str] = []
    with pytest.raises(release_schema.SchemaError, match="database is empty"):
        release_schema.deploy(
            config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
        )
    assert dumps == []
    assert _snapshot_db(engine) == before_empty

    # Empty DB without a marker initializes cleanly to head and writes the marker.
    (state / release_schema.MARKER_NAME).unlink()
    release_schema.deploy(
        config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
    )
    assert dumps == []
    assert release_schema.read_marker(state) is not None
    with engine.connect() as conn:
        assert release_schema.current_heads(conn) == (head,)


def test_already_at_head_makes_no_dump_and_no_change(
    disposable_db: tuple[Engine, str], tmp_path: Path
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config, scripts, head = _make_chain_config(tmp_path / "chain", STANDARD_CHAIN)
    _upgrade_to(engine, config, head)
    _write_matching_marker(engine, state)
    before = _snapshot_db(engine)

    dumps: list[str] = []
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260102_0002")
    release_schema.deploy(
        config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
    )

    assert dumps == []
    assert _snapshot_db(engine) == before


def test_dump_failure_refuses_before_migration_and_writes_no_latch(
    disposable_db: tuple[Engine, str], tmp_path: Path
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    config, scripts, head = _make_chain_config(tmp_path / "chain", STANDARD_CHAIN)
    _upgrade_to(engine, config, "20260102_0002")
    _write_matching_marker(engine, state)
    before = _snapshot_db(engine)

    def failing_dump(_backup_dir: Path, _name: str) -> Path:
        raise release_schema.SchemaError(
            "pre-upgrade backup failed (disk full); nothing was migrated"
        )

    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260102_0002")
    with pytest.raises(release_schema.SchemaError, match="pre-upgrade backup failed"):
        release_schema.deploy(
            config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=failing_dump
        )

    assert _snapshot_db(engine) == before
    assert not (state / release_schema.UPGRADE_FAILED_NAME).exists()


def test_second_of_three_migrations_fails_rolls_back_latches_and_recovers(
    disposable_db: tuple[Engine, str], tmp_path: Path
) -> None:
    engine, _ = disposable_db
    state, backup = tmp_path / "state", tmp_path / "backup"
    state.mkdir()
    backup.mkdir()
    chain = [
        (
            "20260201_0001",
            None,
            'op.execute("CREATE TABLE base_data (id integer PRIMARY KEY, label text)")',
        ),
        (
            "20260202_0002",
            "20260201_0001",
            'op.execute("CREATE TABLE step_one (id integer PRIMARY KEY)")',
        ),
        (
            "20260203_0003",
            "20260202_0002",
            'op.execute("CREATE TABLE step_two (id integer PRIMARY KEY)")',
        ),
        (
            "20260204_0004",
            "20260203_0003",
            'op.execute("CREATE TABLE step_three (id integer PRIMARY KEY)")',
        ),
    ]
    config, scripts, head = _make_chain_config(tmp_path / "chain", chain)
    _upgrade_to(engine, config, "20260201_0001")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO base_data (id, label) VALUES (1, 'safe')"))
        # Blocker table causes the second of the three pending migrations (0003) to fail.
        conn.execute(text("CREATE TABLE step_two (sentinel integer)"))
    _write_matching_marker(engine, state)
    before = _snapshot_db(engine)

    dumps: list[str] = []
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260201_0001")
    with pytest.raises(ProgrammingError):
        release_schema.deploy(
            config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
        )

    # Transaction rolled back completely: DB is identical to before (step_one was rolled back).
    assert _snapshot_db(engine) == before
    assert len(dumps) == 1
    assert dumps[0].startswith("florabase-20260201_0001-to-20260204_0004-")
    latch = state / release_schema.UPGRADE_FAILED_NAME
    assert latch.is_file()
    latch_text = latch.read_text()
    assert "FLORABASE_UPGRADE_FROM=20260201_0001\n" in latch_text
    assert "FLORABASE_UPGRADE_TO=20260204_0004\n" in latch_text
    assert f"FLORABASE_UPGRADE_DUMP={dumps[0]}\n" in latch_text
    assert "SQLSTATE 42P07" in latch_text

    # Simulated container restart refuses immediately with zero additional dumps.
    with pytest.raises(release_schema.SchemaError, match=r"remove state/upgrade-failed\.env"):
        release_schema.deploy(
            config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
        )
    assert len(dumps) == 1
    assert _snapshot_db(engine) == before

    # After resolving the blocker and removing the latch, retry succeeds cleanly.
    with engine.begin() as conn:
        conn.execute(text("DROP TABLE step_two"))
    latch.unlink()
    release_schema.deploy(
        config, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
    )
    assert len(dumps) == 2
    with engine.connect() as conn:
        assert release_schema.current_heads(conn) == ("20260204_0004",)
        assert inspect(conn).has_table("step_one")
        assert inspect(conn).has_table("step_two")
        assert inspect(conn).has_table("step_three")


def test_before_and_after_migration_squash(
    database_engine: Engine, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pre_squash = [
        (
            "20260101_0001",
            None,
            'op.execute("CREATE TABLE plants_tmp (id integer PRIMARY KEY, name text)")',
        ),
        (
            "20260102_0002",
            "20260101_0001",
            'op.execute("ALTER TABLE plants_tmp ADD COLUMN tag text")',
        ),
        (
            "20260103_0003",
            "20260102_0002",
            'op.execute("ALTER TABLE plants_tmp ADD COLUMN origin text")',
        ),
        (
            "20260104_0004",
            "20260103_0003",
            'op.execute("ALTER TABLE plants_tmp ADD COLUMN v1_flag boolean DEFAULT true")',
        ),
    ]
    post_squash = [
        (
            "20260103_0003",
            None,
            (
                'op.execute("CREATE TABLE plants_tmp '
                '(id integer PRIMARY KEY, name text, tag text, origin text)")'
            ),
        ),
        (
            "20260104_0004",
            "20260103_0003",
            'op.execute("ALTER TABLE plants_tmp ADD COLUMN v1_flag boolean DEFAULT true")',
        ),
    ]
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.20", alembic_head="20260103_0003")

    # 1. Before squash: 0002 is known older -> refused; 0003 upgrades to 0004.
    for engine, _ in _create_disposable_database(database_engine):
        monkeypatch.setattr(release_schema, "get_readiness_engine", lambda e=engine: e)
        state, backup = tmp_path / "pre_state", tmp_path / "pre_backup"
        state.mkdir()
        backup.mkdir()
        cfg, scripts, head = _make_chain_config(tmp_path / "pre_chain", pre_squash)
        _upgrade_to(engine, cfg, "20260102_0002")
        _write_matching_marker(engine, state)
        before = _snapshot_db(engine)
        dumps: list[str] = []
        with pytest.raises(
            release_schema.SchemaError,
            match=(
                r"20260102_0002.*older than the oldest release"
                r".*install v0\.1\.0-beta\.20 first.*nothing was changed"
            ),
        ):
            release_schema.deploy(
                cfg,
                scripts,
                head,
                floor,
                state_dir=state,
                backup_dir=backup,
                dump=_fake_dump(dumps),
            )
        assert dumps == []
        assert _snapshot_db(engine) == before

        _upgrade_to(engine, cfg, "20260103_0003")
        release_schema.deploy(
            cfg, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
        )
        assert len(dumps) == 1
        with engine.connect() as conn:
            assert release_schema.current_heads(conn) == ("20260104_0004",)

    # 2. After squash: 0002 is unknown, yet still gives actionable v0.1.0-beta.20 refusal.
    for engine, _ in _create_disposable_database(database_engine):
        monkeypatch.setattr(release_schema, "get_readiness_engine", lambda e=engine: e)
        state, backup = tmp_path / "post_state", tmp_path / "post_backup"
        state.mkdir()
        backup.mkdir()
        pre_cfg, _, _ = _make_chain_config(tmp_path / "pre_chain_2", pre_squash)
        post_cfg, post_scripts, post_head = _make_chain_config(tmp_path / "post_chain", post_squash)

        _upgrade_to(engine, pre_cfg, "20260102_0002")
        _write_matching_marker(engine, state)
        before = _snapshot_db(engine)
        dumps = []
        with pytest.raises(
            release_schema.SchemaError,
            match=(
                r"20260102_0002.*not in this image's migration history and appears older than "
                r"v0\.1\.0-beta\.20.*install v0\.1\.0-beta\.20 first.*nothing was changed"
            ),
        ):
            release_schema.deploy(
                post_cfg,
                post_scripts,
                post_head,
                floor,
                state_dir=state,
                backup_dir=backup,
                dump=_fake_dump(dumps),
            )
        assert dumps == []
        assert _snapshot_db(engine) == before

        # Newer revision after squash is refused as probably newer.
        with engine.begin() as conn:
            conn.execute(text("UPDATE alembic_version SET version_num = '20260105_0005'"))
        before_newer = _snapshot_db(engine)
        with pytest.raises(
            release_schema.SchemaError,
            match=r"20260105_0005.*probably comes from a newer release.*nothing was changed",
        ):
            release_schema.deploy(
                post_cfg,
                post_scripts,
                post_head,
                floor,
                state_dir=state,
                backup_dir=backup,
                dump=_fake_dump(dumps),
            )
        assert dumps == []
        assert _snapshot_db(engine) == before_newer

        # Restoring to 0003 upgrades cleanly to 0004 using the squashed chain.
        with engine.begin() as conn:
            conn.execute(text("UPDATE alembic_version SET version_num = '20260102_0002'"))
        _upgrade_to(engine, pre_cfg, "20260103_0003")
        release_schema.deploy(
            post_cfg,
            post_scripts,
            post_head,
            floor,
            state_dir=state,
            backup_dir=backup,
            dump=_fake_dump(dumps),
        )
        assert len(dumps) == 1
        assert dumps[0].startswith("florabase-20260103_0003-to-20260104_0004-")
        with engine.connect() as conn:
            assert release_schema.current_heads(conn) == ("20260104_0004",)


def test_deferred_constraint_trigger_settled_between_migrations_and_rolls_back_on_violation(
    database_engine: Engine, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    deferred_chain = [
        (
            "20260301_0001",
            None,
            """
            op.execute(
                '''
                CREATE TABLE deferred_items (
                    id integer PRIMARY KEY,
                    label text NOT NULL,
                    valid boolean NOT NULL DEFAULT true
                );
                CREATE FUNCTION check_deferred_item() RETURNS trigger AS $$
                BEGIN
                    IF NOT NEW.valid THEN
                        RAISE EXCEPTION 'deferred constraint violated for id %', NEW.id;
                    END IF;
                    RETURN NEW;
                END;
                $$ LANGUAGE plpgsql;
                CREATE CONSTRAINT TRIGGER trg_deferred_items_valid
                    AFTER UPDATE ON deferred_items
                    DEFERRABLE INITIALLY DEFERRED
                    FOR EACH ROW EXECUTE FUNCTION check_deferred_item();
                INSERT INTO deferred_items (id, label, valid) VALUES (1, 'seed', true);
                '''
            )
            """,
        ),
        (
            "20260302_0002",
            "20260301_0001",
            """
            op.execute("UPDATE deferred_items SET label = 'updated' WHERE id = 1")
            """,
        ),
        (
            "20260303_0003",
            "20260302_0002",
            """
            op.execute("ALTER TABLE deferred_items ADD COLUMN note text")
            """,
        ),
    ]
    floor = release_schema.UpgradeFloor(version="0.1.0-beta.18", alembic_head="20260301_0001")

    # 1. Without the env.py hook, ALTER TABLE in revision 3 fails with pending trigger events.
    for engine, _ in _create_disposable_database(database_engine):
        monkeypatch.setattr(release_schema, "get_readiness_engine", lambda e=engine: e)
        state, backup = tmp_path / "nohook_state", tmp_path / "nohook_backup"
        state.mkdir()
        backup.mkdir()
        cfg, scripts, head = _make_chain_config(
            tmp_path / "nohook_chain", deferred_chain, use_real_env=False
        )
        _upgrade_to(engine, cfg, "20260301_0001")
        _write_matching_marker(engine, state)
        before = _snapshot_db(engine)
        dumps: list[str] = []
        with pytest.raises(Exception, match="pending trigger events"):
            release_schema.deploy(
                cfg,
                scripts,
                head,
                floor,
                state_dir=state,
                backup_dir=backup,
                dump=_fake_dump(dumps),
            )
        assert _snapshot_db(engine) == before

    # 2. Through the real backend/alembic/env.py hook, the same chain passes cleanly.
    for engine, _ in _create_disposable_database(database_engine):
        monkeypatch.setattr(release_schema, "get_readiness_engine", lambda e=engine: e)
        state, backup = tmp_path / "hook_state", tmp_path / "hook_backup"
        state.mkdir()
        backup.mkdir()
        cfg, scripts, head = _make_chain_config(
            tmp_path / "hook_chain", deferred_chain, use_real_env=True
        )
        _upgrade_to(engine, cfg, "20260301_0001")
        _write_matching_marker(engine, state)
        dumps = []
        release_schema.deploy(
            cfg, scripts, head, floor, state_dir=state, backup_dir=backup, dump=_fake_dump(dumps)
        )
        with engine.connect() as conn:
            assert release_schema.current_heads(conn) == ("20260303_0003",)
            row = conn.execute(text("SELECT id, label, valid, note FROM deferred_items")).one()
            assert row == (1, "updated", True, None)

    # 3. A deferred constraint violation in revision 2 rolls back everything to revision 1.
    violating_chain = [
        deferred_chain[0],
        (
            "20260302_0002",
            "20260301_0001",
            """
            op.execute("UPDATE deferred_items SET label = 'bad', valid = false WHERE id = 1")
            """,
        ),
        deferred_chain[2],
    ]
    for engine, _ in _create_disposable_database(database_engine):
        monkeypatch.setattr(release_schema, "get_readiness_engine", lambda e=engine: e)
        state, backup = tmp_path / "viol_state", tmp_path / "viol_backup"
        state.mkdir()
        backup.mkdir()
        cfg, scripts, head = _make_chain_config(
            tmp_path / "viol_chain", violating_chain, use_real_env=True
        )
        _upgrade_to(engine, cfg, "20260301_0001")
        _write_matching_marker(engine, state)
        before = _snapshot_db(engine)
        dumps = []
        with pytest.raises(Exception, match="deferred constraint violated"):
            release_schema.deploy(
                cfg,
                scripts,
                head,
                floor,
                state_dir=state,
                backup_dir=backup,
                dump=_fake_dump(dumps),
            )
        assert _snapshot_db(engine) == before
