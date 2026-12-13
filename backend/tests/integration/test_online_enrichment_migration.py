"""PostgreSQL migration tests for 20261213_0060 online enrichment sources (ENRICHMENT-006)."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Engine, inspect, text
from sqlalchemy.exc import IntegrityError

from alembic import command

pytestmark = pytest.mark.integration


def test_migration_0060_upgrade_downgrade_and_guarded_refusal(
    database_engine: Engine,
) -> None:
    config = Config("alembic.ini")
    command.downgrade(config, "20261212_0059")
    try:
        with database_engine.connect() as conn:
            app_cols = {col["name"] for col in inspect(conn).get_columns("application_settings")}
            assert "online_enrichment_enabled" not in app_cols
            assert "online_enrichment_prompted_at" not in app_cols
            assert "online_enrichment_languages" not in app_cols
            state_cols = {
                col["name"] for col in inspect(conn).get_columns("enrichment_source_states")
            }
            assert "details" not in state_cols

        command.upgrade(config, "20261213_0060")
        with database_engine.begin() as conn:
            row = conn.execute(
                text(
                    "SELECT online_enrichment_enabled, online_enrichment_prompted_at, "
                    "online_enrichment_languages FROM application_settings WHERE id = 1"
                )
            ).one()
            assert row == (False, None, ["en"])

            # Language code CHECK constraint rejects invalid codes and empty arrays.
            with pytest.raises(IntegrityError), conn.begin_nested():
                conn.execute(
                    text(
                        "UPDATE application_settings SET online_enrichment_languages = '{}'"
                        " WHERE id = 1"
                    )
                )
            with pytest.raises(IntegrityError), conn.begin_nested():
                conn.execute(
                    text(
                        "UPDATE application_settings SET online_enrichment_languages = "
                        "ARRAY['EN'] WHERE id = 1"
                    )
                )

            # Insert an identity + wikidata common name -> downgrade must refuse clearly.
            identity_id = uuid7()
            common_name_id = uuid7()
            now = datetime.now(UTC)
            conn.execute(
                text(
                    "INSERT INTO botanical_identities "
                    "(id, scientific_name, created_at, updated_at) "
                    "VALUES (:id, 'Acer migrationtest', :now, :now)"
                ),
                {"id": identity_id, "now": now},
            )
            conn.execute(
                text(
                    "INSERT INTO botanical_identity_common_names "
                    "(id, botanical_identity_id, name, language, is_preferred, source, created_at) "
                    "VALUES (:id, :identity_id, 'Test Maple', 'en', true, 'wikidata', :now)"
                ),
                {"id": common_name_id, "identity_id": identity_id, "now": now},
            )

        with pytest.raises(RuntimeError, match="source='wikidata'"):
            command.downgrade(config, "20261212_0059")

        # Remove wikidata row, insert wikipedia profile application -> downgrade must refuse too.
        app_id = uuid7()
        with database_engine.begin() as conn:
            conn.execute(
                text("DELETE FROM botanical_identity_common_names WHERE id = :id"),
                {"id": common_name_id},
            )
            conn.execute(
                text(
                    "INSERT INTO botanical_profile_field_applications ("
                    "id, botanical_identity_id, field, provider, source_record_id, source_version, "
                    "retrieved_at, applied_at, applied_value_hash, action, licence_label, "
                    "licence_url, attribution_text, source_url, language"
                    ") VALUES ("
                    ":id, :identity_id, 'description', 'wikipedia', 'en:1', '99', "
                    ":now, :now, :hash, 'apply', 'CC BY-SA 4.0', "
                    "'https://creativecommons.org/licenses/by-sa/4.0/', "
                    "$$From the Wikipedia article 'Acer'$$, "
                    "'https://en.wikipedia.org/wiki/Acer', 'en'"
                    ")"
                ),
                {
                    "id": app_id,
                    "identity_id": identity_id,
                    "now": now,
                    "hash": "a" * 64,
                },
            )

        with pytest.raises(RuntimeError, match="provider='wikipedia'"):
            command.downgrade(config, "20261212_0059")

        # Clean up rows (bypassing the immutability trigger only for test teardown) ->
        # downgrade succeeds cleanly and restores original checks.
        with database_engine.begin() as conn:
            conn.execute(
                text("ALTER TABLE botanical_profile_field_applications DISABLE TRIGGER USER")
            )
            try:
                conn.execute(
                    text("DELETE FROM botanical_profile_field_applications WHERE id = :id"),
                    {"id": app_id},
                )
            finally:
                conn.execute(
                    text("ALTER TABLE botanical_profile_field_applications ENABLE TRIGGER USER")
                )
            conn.execute(
                text("DELETE FROM botanical_identities WHERE id = :id"),
                {"id": identity_id},
            )

        command.downgrade(config, "20261212_0059")
        with database_engine.connect() as conn:
            app_cols = {col["name"] for col in inspect(conn).get_columns("application_settings")}
            assert "online_enrichment_enabled" not in app_cols
            state_cols = {
                col["name"] for col in inspect(conn).get_columns("enrichment_source_states")
            }
            assert "details" not in state_cols
    finally:
        command.upgrade(config, "head")
