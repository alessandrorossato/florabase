"""Migration 0050 -> 0051 -> 0050 -> 0051 round-trip and golden backfill integrity tests."""

from __future__ import annotations

import os
import subprocess
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url

from alembic import command
from florabase.core.config import get_settings

pytestmark = pytest.mark.integration


def _alembic_upgrade(engine: Engine, revision: str) -> None:
    cfg = Config("alembic.ini")
    with engine.connect() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, revision)


def _alembic_downgrade(engine: Engine, revision: str) -> None:
    cfg = Config("alembic.ini")
    with engine.connect() as conn:
        cfg.attributes["connection"] = conn
        command.downgrade(cfg, revision)


@contextmanager
def _scratch_0050(database_engine: Engine) -> Iterator[Engine]:
    admin_url = make_url(get_settings().database_url)
    scratch_db = f"florabase_mig0051_{uuid7().hex[:10]}"
    scratch_url = admin_url.set(database=scratch_db).render_as_string(hide_password=False)

    with database_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text(f'CREATE DATABASE "{scratch_db}"'))

    scratch_engine = create_engine(scratch_url)
    try:
        _alembic_upgrade(scratch_engine, "20261125_0050")
        yield scratch_engine
    finally:
        scratch_engine.dispose()
        with database_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(
                text("""
                    SELECT pg_terminate_backend(pid)
                    FROM pg_stat_activity
                    WHERE datname = :name AND pid <> pg_backend_pid()
                """),
                {"name": scratch_db},
            )
            conn.execute(text(f'DROP DATABASE IF EXISTS "{scratch_db}"'))


def test_migration_0051_roundtrip_backfill_rule_and_zero_invented_dates(
    database_engine: Engine,
) -> None:
    """Upgrade 0050 -> 0051 -> 0050 -> 0051 on populated data covering all four material kinds."""
    with _scratch_0050(database_engine) as scratch_engine:
        # Seed records across all 4 material tables and external vs non-external origins at 0050.
        with scratch_engine.begin() as conn:
            id_a = uuid7()
            id_b = uuid7()
            conn.execute(
                text("""
                    INSERT INTO botanical_identities (id, scientific_name, created_at, updated_at)
                    VALUES (:a, 'Hoya carnosa', '2025-01-10T00:00:00Z', '2025-01-10T00:00:00Z'),
                           (:b, 'Hoya australis', '2025-01-10T00:00:00Z', '2025-01-10T00:00:00Z')
                """),
                {"a": id_a, "b": id_b},
            )
            p_bought, p_unknown = uuid7(), uuid7()
            conn.execute(
                text("""
                    INSERT INTO plants (
                        id, botanical_identity_id, direct_origin_kind, lifecycle,
                        created_at, updated_at
                    )
                    VALUES
                        (:p1, :a, 'purchased', 'active',
                         '2025-02-01T10:00:00Z', '2025-02-01T10:00:00Z'),
                        (:p2, :a, 'unknown', 'active',
                         '2025-02-02T10:00:00Z', '2025-02-02T10:00:00Z')
                """),
                {"p1": p_bought, "p2": p_unknown, "a": id_a},
            )
            g_gift, g_col = uuid7(), uuid7()
            conn.execute(
                text("""
                    INSERT INTO plant_groups (
                        id, botanical_identity_id, direct_origin_kind, lifecycle,
                        created_at, updated_at
                    )
                    VALUES
                        (:g1, :a, 'gift_exchange', 'active',
                         '2025-02-03T10:00:00Z', '2025-02-03T10:00:00Z'),
                        (:g2, :a, 'collection_produced', 'active',
                         '2025-02-04T10:00:00Z', '2025-02-04T10:00:00Z')
                """),
                {"g1": g_gift, "g2": g_col, "a": id_a},
            )
            s_fruit, s_wild = uuid7(), uuid7()
            conn.execute(
                text("""
                    INSERT INTO seed_lots (
                        id, botanical_identity_id, source_kind, lifecycle,
                        created_at, updated_at
                    )
                    VALUES
                        (:s1, :a, 'purchased_fruit', 'active',
                         '2025-02-05T10:00:00Z', '2025-02-05T10:00:00Z'),
                        (:s2, :a, 'self_collected', 'active',
                         '2025-02-06T10:00:00Z', '2025-02-06T10:00:00Z')
                """),
                {"s1": s_fruit, "s2": s_wild, "a": id_a},
            )
            v_bought, v_col = uuid7(), uuid7()
            conn.execute(
                text("""
                    INSERT INTO vegetative_lots (
                        id, botanical_identity_id, material_type, source_kind, lifecycle,
                        created_at, updated_at
                    )
                    VALUES
                        (:v1, :a, 'stem_cutting', 'purchased', 'active',
                         '2025-02-07T10:00:00Z', '2025-02-07T10:00:00Z'),
                        (:v2, :a, 'stem_cutting', 'collection_produced', 'active',
                         '2025-02-08T10:00:00Z', '2025-02-08T10:00:00Z')
                """),
                {"v1": v_bought, "v2": v_col, "a": id_a},
            )

        # Upgrade to 0051.
        _alembic_upgrade(scratch_engine, "20261128_0051")

        with scratch_engine.connect() as conn:
            # Count equality per kind.
            assert (
                conn.scalar(text("SELECT count(*) FROM identifications WHERE plant_id IS NOT NULL"))
                == 2
            )
            assert (
                conn.scalar(
                    text("SELECT count(*) FROM identifications WHERE plant_group_id IS NOT NULL")
                )
                == 2
            )
            assert (
                conn.scalar(
                    text("SELECT count(*) FROM identifications WHERE seed_lot_id IS NOT NULL")
                )
                == 2
            )
            assert (
                conn.scalar(
                    text("SELECT count(*) FROM identifications WHERE vegetative_lot_id IS NOT NULL")
                )
                == 2
            )

            # Zero invented dates, all backfilled, basis=unknown, qualifier=none.
            assert (
                conn.scalar(
                    text("""
                    SELECT count(*) FROM identifications
                    WHERE determined_on_precision IS NOT NULL
                       OR determined_on_year IS NOT NULL
                       OR determined_by IS NOT NULL
                       OR basis <> 'unknown'
                       OR qualifier <> 'none'
                       OR is_backfilled IS NOT TRUE
                """)
                )
                == 0
            )

            # Exact received_as rule.
            received = {
                row[0]: row[1]
                for row in conn.execute(
                    text("""
                        SELECT
                            COALESCE(plant_id, plant_group_id, seed_lot_id, vegetative_lot_id),
                            received_as
                        FROM identifications
                    """)
                )
            }
            assert received == {
                p_bought: True,
                p_unknown: False,
                g_gift: True,
                g_col: False,
                s_fruit: True,
                s_wild: False,
                v_bought: True,
                v_col: False,
            }

        # Re-identify p_bought to id_b, then downgrade 0051 -> 0050 and confirm cache survives.
        with scratch_engine.begin() as conn:
            conn.execute(
                text("UPDATE identifications SET superseded_at = now() WHERE plant_id = :p"),
                {"p": p_bought},
            )
            conn.execute(
                text("""
                    INSERT INTO identifications
                        (id, plant_id, botanical_identity_id, basis, qualifier,
                         received_as, is_backfilled, created_at, updated_at)
                    VALUES (uuidv7(), :p, :b, 'flowers', 'cf', false, false, now(), now())
                """),
                {"p": p_bought, "b": id_b},
            )
            conn.execute(
                text("UPDATE plants SET botanical_identity_id = :b WHERE id = :p"),
                {"p": p_bought, "b": id_b},
            )

        _alembic_downgrade(scratch_engine, "20261125_0050")
        with scratch_engine.connect() as conn:
            assert conn.scalar(text("SELECT to_regclass('public.identifications')")) is None
            assert (
                conn.scalar(
                    text("SELECT botanical_identity_id FROM plants WHERE id = :p"),
                    {"p": p_bought},
                )
                == id_b
            )

        # Re-upgrade 0050 -> 0051 cleanly.
        _alembic_upgrade(scratch_engine, "20261128_0051")
        with scratch_engine.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM identifications")) == 8
            assert (
                conn.scalar(
                    text("SELECT botanical_identity_id FROM identifications WHERE plant_id = :p"),
                    {"p": p_bought},
                )
                == id_b
            )


def test_golden_smoke_migration_0050_to_0051_roundtrip(database_engine: Engine) -> None:
    """Golden smoke copy 0050 -> 0051 round trip: count equality and zero invented dates."""
    if not Path("/review/golden_dataset.py").is_file():
        pytest.skip("golden_dataset.py available in integration runner only")

    copy_name = f"golden_mig0051_{uuid7().hex[:8]}"
    admin_url = make_url(get_settings().database_url)
    copy_url = admin_url.set(database=copy_name).render_as_string(hide_password=False)
    env = {**os.environ}
    try:
        for action in (
            ["create-copy", "--copy", copy_name, "--profile", "smoke"],
            ["generate", "--copy", copy_name, "--profile", "smoke"],
        ):
            res = subprocess.run(
                [sys.executable, "/review/golden_dataset.py", *action],
                env=env,
                capture_output=True,
                text=True,
                timeout=300,
                check=False,
            )
            assert res.returncode == 0, res.stderr

        copy_engine = create_engine(copy_url)
        try:
            # Modern smoke includes routines and other records that must block a
            # downgrade. Project the inputs read by 0051 into a fresh 0050 schema.
            with _scratch_0050(database_engine) as scratch:
                _project_material(copy_engine, scratch)
                for cycle in range(2):
                    if cycle:
                        _alembic_downgrade(scratch, "20261125_0050")
                    _alembic_upgrade(scratch, "20261128_0051")
                    _verify_backfill(copy_engine, scratch)
        finally:
            copy_engine.dispose()
    finally:
        subprocess.run(
            [sys.executable, "/review/golden_dataset.py", "retire-copy", "--copy", copy_name],
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )


_MATERIAL = (
    ("plants", "plant_id", "direct_origin_kind"),
    ("plant_groups", "plant_group_id", "direct_origin_kind"),
    ("seed_lots", "seed_lot_id", "source_kind"),
    ("vegetative_lots", "vegetative_lot_id", "source_kind"),
)


def _project_material(source: Engine, scratch: Engine) -> None:
    with source.connect() as src, scratch.begin() as dst:
        identities = "id, scientific_name, cultivar_name, created_at, updated_at"
        for identity in src.execute(text(f"SELECT {identities} FROM botanical_identities")):
            dst.execute(
                text(
                    f"INSERT INTO botanical_identities ({identities}) "
                    "VALUES (:id, :scientific_name, :cultivar_name, :created_at, :updated_at)"
                ),
                dict(identity._mapping),
            )
        for table, _, origin in _MATERIAL:
            columns = f"id, botanical_identity_id, created_at, updated_at, {origin}"
            if table == "vegetative_lots":
                columns += ", material_type"
            values = ", ".join(f":{col}" for col in columns.split(", "))
            for row in src.execute(text(f"SELECT {columns} FROM {table}")):
                data = dict(row._mapping)
                # Omit unrelated lineage FKs. Derived plants with no direct origin
                # use 0050's unknown origin, preserving the non-received classification.
                if origin == "direct_origin_kind" and data[origin] is None:
                    data[origin] = "unknown"
                dst.execute(
                    text(f"INSERT INTO {table} ({columns}, lifecycle) VALUES ({values}, 'active')"),
                    data,
                )


def _verify_backfill(source: Engine, scratch: Engine) -> None:
    with source.connect() as src, scratch.connect() as dst:
        for table, col, origin in _MATERIAL:
            external: tuple[str, ...] = ("purchased", "gift_exchange")
            if table == "seed_lots":
                external += ("purchased_fruit",)
            expected = [
                (row.id, row.botanical_identity_id, row.created_at, row.origin in external)
                for row in src.execute(
                    text(
                        f"SELECT id, botanical_identity_id, created_at, {origin} AS origin "
                        f"FROM {table} ORDER BY id"
                    )
                )
            ]
            assert expected, table
            actual = dst.execute(
                text(
                    f"SELECT {col}, botanical_identity_id, created_at, received_as "
                    f"FROM identifications WHERE {col} IS NOT NULL ORDER BY {col}"
                )
            ).all()
            assert [tuple(row) for row in actual] == expected, table
        assert (
            dst.scalar(
                text("""
                SELECT count(*) FROM identifications
                WHERE determined_on_precision IS NOT NULL OR determined_on_year IS NOT NULL
                   OR determined_on_month IS NOT NULL OR determined_on_day IS NOT NULL
                   OR determined_by IS NOT NULL OR is_backfilled IS NOT TRUE
            """)
            )
            == 0
        )
