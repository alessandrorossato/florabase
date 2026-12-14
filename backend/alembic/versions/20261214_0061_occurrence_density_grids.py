"""Add occurrence_density_grids and drop legacy occurrence-v1 cache rows (MAPS-DISTRIBUTION-002).

Revision ID: 20261214_0061
Revises: 20261213_0060
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "20261214_0061"
down_revision: str | None = "20261213_0060"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "occurrence_density_grids",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("external_taxon_id", sa.String(length=255), nullable=False),
        sa.Column("checklist_key", sa.String(length=64), nullable=False),
        sa.Column("taxon_scientific_name", sa.String(length=500), nullable=False),
        sa.Column("total_matching_records", sa.Integer(), nullable=False),
        sa.Column("eligible_mapped_records", sa.Integer(), nullable=False),
        sa.Column("projection", sa.String(length=32), nullable=False),
        sa.Column("grid_resolution", sa.Integer(), nullable=False),
        sa.Column("cell_count", sa.Integer(), nullable=False),
        sa.Column("bucket_thresholds", postgresql.JSONB(), nullable=False),
        sa.Column("bounds", postgresql.JSONB(), nullable=True),
        sa.Column("cells", postgresql.JSONB(), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_refresh_attempt_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("refresh_error", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "provider",
            "external_taxon_id",
            name="uq_occurrence_density_grids_provider_taxon",
        ),
        sa.CheckConstraint(
            "provider = lower(provider) AND char_length(provider) BETWEEN 1 AND 32",
            name="ck_occurrence_density_grids_provider",
        ),
        sa.CheckConstraint(
            "char_length(external_taxon_id) BETWEEN 1 AND 255",
            name="ck_occurrence_density_grids_external_taxon_id",
        ),
        sa.CheckConstraint(
            "total_matching_records >= 0",
            name="ck_occurrence_density_grids_total_records",
        ),
        sa.CheckConstraint(
            "eligible_mapped_records >= 0",
            name="ck_occurrence_density_grids_eligible_records",
        ),
        sa.CheckConstraint(
            "projection = 'EPSG:3857'",
            name="ck_occurrence_density_grids_projection",
        ),
        sa.CheckConstraint(
            "grid_resolution IN (256, 512, 1024)",
            name="ck_occurrence_density_grids_resolution",
        ),
        sa.CheckConstraint(
            "cell_count BETWEEN 0 AND 30000",
            name="ck_occurrence_density_grids_cell_count",
        ),
    )

    op.execute(
        sa.text(
            "DELETE FROM external_provider_cache "
            "WHERE provider = 'gbif' AND resource_key LIKE 'occurrence-v1:%'"
        )
    )


def downgrade() -> None:
    op.drop_table("occurrence_density_grids")
