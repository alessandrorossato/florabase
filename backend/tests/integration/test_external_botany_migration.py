from datetime import UTC, datetime
from uuid import uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Engine, inspect, text

from alembic import command

pytestmark = pytest.mark.integration


def test_external_botany_upgrade_downgrade_reupgrade(database_engine: Engine) -> None:
    config = Config("alembic.ini")
    try:
        command.downgrade(config, "20260908_0020")
        inspector = inspect(database_engine)
        assert not inspector.has_table("external_taxon_links")
        assert not inspector.has_table("external_provider_cache")

        command.upgrade(config, "head")
        inspector = inspect(database_engine)
        assert inspector.has_table("external_taxon_links")
        assert inspector.has_table("external_provider_cache")
        with database_engine.connect() as connection:
            assert connection.scalar(text("SELECT count(*) FROM external_taxon_links")) == 0

        command.downgrade(config, "20260908_0020")
        command.upgrade(config, "head")
    finally:
        command.upgrade(config, "head")


def test_external_botany_downgrade_refuses_data_loss(database_engine: Engine) -> None:
    config = Config("alembic.ini")
    with database_engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO external_provider_cache (provider, resource_key, fetched_at, payload) "
                "VALUES ('gbif', 'fixture', now(), '{}'::jsonb)"
            )
        )
    try:
        with pytest.raises(Exception, match="cannot downgrade while external botanical"):
            command.downgrade(config, "20260908_0020")
    finally:
        with database_engine.begin() as connection:
            connection.execute(text("DELETE FROM external_provider_cache"))
        command.upgrade(config, "head")


def test_existing_links_get_the_name_they_were_confirmed_for(database_engine: Engine) -> None:
    """Links of before a rename, after it, of before a correction, and without any history."""
    config = Config("alembic.ini")
    cases = [
        # present name, former name (replaced on day 20), by a correction, linked on day, result
        ("Quercus robur", "Acer palmatum", False, 10, "Acer palmatum"),
        ("Quercus cerris", "Acer rubrum", False, 25, "Quercus cerris"),
        ("Acacia acuminata", "Racosperma acuminatum", True, 10, "Acacia acuminata"),
        ("Acacia dealbata", "Racosperma dealbatum", True, 5, "Acacia dealbata"),
        ("Aloe vera", None, False, 10, "Aloe vera"),
    ]
    ids = [uuid7() for _ in cases]
    try:
        command.downgrade(config, "20261224_0065")
        with database_engine.begin() as connection:
            for key, (present, former, corrected, day, _) in zip(ids, cases, strict=True):
                connection.execute(
                    text(
                        "INSERT INTO botanical_identities (id, scientific_name, created_at,"
                        " updated_at) VALUES (:id, :name, now(), now())"
                    ),
                    {"id": key, "name": present},
                )
                name_id = uuid7()
                if former is not None:
                    connection.execute(
                        text(
                            "INSERT INTO botanical_identity_names (id, botanical_identity_id,"
                            " scientific_name, status_kind, source_provider, effective_from,"
                            " superseded_at, created_at) VALUES (:id, :identity, :name,"
                            " 'initial_recorded', 'operator', '2026-11-01Z', '2026-11-20Z', now())"
                        ),
                        {"id": name_id, "identity": key, "name": former},
                    )
                if day == 5:
                    # Only the cultivar changed between the link and the correction.
                    connection.execute(
                        text(
                            "INSERT INTO botanical_identity_names (id, botanical_identity_id,"
                            " scientific_name, cultivar_name, status_kind, source_provider,"
                            " effective_from, superseded_at, created_at) VALUES (:id, :identity,"
                            " :name, 'Zulu', 'former_accepted', 'operator', '2026-11-01Z',"
                            " '2026-11-08Z', now())"
                        ),
                        {"id": uuid7(), "identity": key, "name": former},
                    )
                if corrected:
                    connection.execute(
                        text(
                            "INSERT INTO botanical_identity_reconciliations (id, identity_id, kind,"
                            " previous_scientific_name, applied_scientific_name, source_provider,"
                            " evidence, created_at) VALUES (:id, :identity,"
                            " 'accepted_name_correction', :former, :present, 'gbif',"
                            " jsonb_build_object('superseded_name_id', CAST(:name_id AS text)),"
                            " '2026-11-20Z')"
                        ),
                        {
                            "id": uuid7(),
                            "identity": key,
                            "former": former,
                            "present": present,
                            "name_id": str(name_id),
                        },
                    )
                connection.execute(
                    text(
                        "INSERT INTO external_taxon_links (id, botanical_identity_id, provider,"
                        " external_id, scientific_name,"
                        " linked_at, last_refreshed_at, last_refresh_attempt_at) VALUES (:id,"
                        " :identity, 'gbif', 'A1', :name, :day, now(), now())"
                    ),
                    {
                        "id": uuid7(),
                        "identity": key,
                        "name": former or present,
                        "day": datetime(2026, 11, day, tzinfo=UTC),
                    },
                )
        command.upgrade(config, "head")
        with database_engine.connect() as connection:
            saved = dict(
                connection.execute(
                    text(
                        "SELECT botanical_identity_id, identity_scientific_name"
                        " FROM external_taxon_links"
                    )
                )
                .tuples()
                .all()
            )
        assert [saved[key] for key in ids] == [case[-1] for case in cases]
        command.downgrade(config, "20261224_0065")
    finally:
        command.upgrade(config, "head")
        with database_engine.begin() as connection:
            for statement in (
                # The evidence is immutable for the application, not for this throwaway row.
                "ALTER TABLE botanical_identity_reconciliations DISABLE TRIGGER USER",
                "DELETE FROM botanical_identity_reconciliations WHERE identity_id = ANY(:ids)",
                "ALTER TABLE botanical_identity_reconciliations ENABLE TRIGGER USER",
                "DELETE FROM botanical_identities WHERE id = ANY(:ids)",
            ):
                connection.execute(text(statement), {"ids": ids} if ":ids" in statement else {})
