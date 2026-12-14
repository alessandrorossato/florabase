"""PostgreSQL migration tests for 20261214_0061 occurrence density grids (MAPS-DISTRIBUTION-002)."""

from __future__ import annotations

import pytest
from alembic.config import Config
from sqlalchemy import Engine, inspect, text
from sqlalchemy.exc import IntegrityError

from alembic import command

pytestmark = pytest.mark.integration

CACHE_KEYS = ("occurrence-v1:abc", "match-v2-colxr:abc", "taxon-v2-colxr:abc")

INSERT_GRID = text(
    "INSERT INTO occurrence_density_grids (id, provider, external_taxon_id, checklist_key, "
    "taxon_scientific_name, total_matching_records, eligible_mapped_records, projection, "
    "grid_resolution, cell_count, bucket_thresholds, bounds, cells, fetched_at, "
    "last_refresh_attempt_at) VALUES (gen_random_uuid(), :provider, 'A1', 'k', 'n', 1, 1, "
    ":projection, :resolution, 0, '[1,6,26,101,501]', NULL, '{}', now(), now())"
)


def test_migration_0061_upgrade_cleans_legacy_rows_downgrade_and_reupgrade(
    database_engine: Engine,
) -> None:
    config = Config("alembic.ini")
    command.downgrade(config, "20261213_0060")
    try:
        assert not inspect(database_engine).has_table("occurrence_density_grids")
        with database_engine.begin() as conn:
            for key in CACHE_KEYS:
                conn.execute(
                    text(
                        "INSERT INTO external_provider_cache "
                        "(provider, resource_key, fetched_at, payload) "
                        "VALUES ('gbif', :key, now(), '{}'::jsonb)"
                    ),
                    {"key": key},
                )

        command.upgrade(config, "20261214_0061")
        assert inspect(database_engine).has_table("occurrence_density_grids")
        with database_engine.begin() as conn:
            keys = set(
                conn.scalars(
                    text("SELECT resource_key FROM external_provider_cache WHERE provider = 'gbif'")
                )
            )
            assert "occurrence-v1:abc" not in keys
            assert {"match-v2-colxr:abc", "taxon-v2-colxr:abc"} <= keys

            conn.execute(
                INSERT_GRID, {"provider": "gbif", "projection": "EPSG:3857", "resolution": 512}
            )
            for bad in (
                {"provider": "gbif", "projection": "EPSG:3857", "resolution": 512},  # duplicate
                {"provider": "GBIF", "projection": "EPSG:3857", "resolution": 512},
                {"provider": "gbif", "projection": "EPSG:4326", "resolution": 512},
                {"provider": "gbif", "projection": "EPSG:3857", "resolution": 300},
            ):
                with pytest.raises(IntegrityError), conn.begin_nested():
                    conn.execute(INSERT_GRID, bad)

        command.downgrade(config, "20261213_0060")
        assert not inspect(database_engine).has_table("occurrence_density_grids")
        command.upgrade(config, "20261214_0061")
        assert inspect(database_engine).has_table("occurrence_density_grids")
    finally:
        with database_engine.begin() as conn:
            conn.execute(
                text("DELETE FROM external_provider_cache WHERE resource_key = ANY(:keys)"),
                {"keys": list(CACHE_KEYS)},
            )
        command.upgrade(config, "head")
