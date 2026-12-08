"""Migration 20261208_0056 upgrade, backfill, downgrade, and metadata alignment tests."""

from datetime import UTC, datetime
from uuid import uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Engine, inspect, text

from alembic import command

pytestmark = pytest.mark.integration


def test_names_001_migration_up_backfill_down_and_reupgrade(database_engine: Engine) -> None:
    config = Config("alembic.ini")
    command.downgrade(config, "20261205_0055")
    try:
        with database_engine.begin() as conn:
            assert not inspect(conn).has_table("botanical_identity_common_names")
            now = datetime.now(UTC)
            with_name_id = uuid7()
            without_name_id = uuid7()
            conn.execute(
                text(
                    """
                    INSERT INTO botanical_identities
                        (id, scientific_name, cultivar_name, common_name, created_at, updated_at)
                    VALUES
                        (:id1, 'Phaseolus vulgaris', NULL, 'Bean', :now, :now),
                        (:id2, 'Allium fistulosum', NULL, NULL, :now, :now)
                    """
                ),
                {"id1": with_name_id, "id2": without_name_id, "now": now},
            )

        command.upgrade(config, "20261208_0056")
        with database_engine.connect() as conn:
            inspector = inspect(conn)
            assert inspector.has_table("botanical_identity_common_names")
            bi_cols = {c["name"] for c in inspector.get_columns("botanical_identities")}
            assert {"authorship", "trade_name", "cultivar_group"} <= bi_cols
            sup_cols = {c["name"] for c in inspector.get_columns("suppliers")}
            assert "geographic_place_id" in sup_cols

            rows = conn.execute(
                text(
                    """
                    SELECT botanical_identity_id, name, language, is_preferred, source
                    FROM botanical_identity_common_names
                    WHERE botanical_identity_id IN (:id1, :id2)
                    """
                ),
                {"id1": with_name_id, "id2": without_name_id},
            ).all()
            assert len(rows) == 1
            assert rows[0] == (with_name_id, "Bean", None, True, "operator")

        command.downgrade(config, "20261205_0055")
        with database_engine.connect() as conn:
            inspector = inspect(conn)
            assert not inspector.has_table("botanical_identity_common_names")
            bi_cols = {c["name"] for c in inspector.get_columns("botanical_identities")}
            assert "authorship" not in bi_cols
            assert "trade_name" not in bi_cols
            assert "cultivar_group" not in bi_cols
            sup_cols = {c["name"] for c in inspector.get_columns("suppliers")}
            assert "geographic_place_id" not in sup_cols
    finally:
        command.upgrade(config, "head")
        with database_engine.begin() as conn:
            conn.execute(
                text(
                    "DELETE FROM botanical_identities "
                    "WHERE scientific_name IN ('Phaseolus vulgaris', 'Allium fistulosum')"
                )
            )
