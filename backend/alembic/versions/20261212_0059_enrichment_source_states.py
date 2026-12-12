"""Add per-identity enrichment source state and source switches (ENRICHMENT-005).

Revision ID: 20261212_0059
Revises: 20261212_0058
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "20261212_0059"
down_revision: str | None = "20261212_0058"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "enrichment_source_states",
        sa.Column("identity_id", sa.Uuid(), nullable=False),
        sa.Column("source_key", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=24), nullable=True),
        sa.Column("reason_code", sa.String(length=64), nullable=True),
        sa.Column("reason", sa.String(length=500), nullable=True),
        sa.Column("excluded", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("checked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "source_key ~ '^[a-z][a-z0-9_]{1,31}$'", name="ck_enrichment_source_states_key"
        ),
        sa.CheckConstraint(
            "status IS NULL OR status IN "
            "('linked', 'not_found', 'needs_review', 'unavailable', 'failed')",
            name="ck_enrichment_source_states_status",
        ),
        sa.CheckConstraint(
            "reason IS NULL OR char_length(reason) <= 500",
            name="ck_enrichment_source_states_reason",
        ),
        sa.ForeignKeyConstraint(
            ["identity_id"],
            ["botanical_identities.id"],
            name=op.f("fk_enrichment_source_states_identity_id_botanical_identities"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint(
            "identity_id", "source_key", name=op.f("pk_enrichment_source_states")
        ),
    )
    op.add_column(
        "application_settings",
        sa.Column(
            "disabled_enrichment_sources",
            postgresql.ARRAY(sa.String(length=32)),
            server_default=sa.text("'{}'"),
            nullable=False,
        ),
    )


def downgrade() -> None:
    # Loses only derived source outcomes, per-record exclusions and the source switches.
    op.drop_column("application_settings", "disabled_enrichment_sources")
    op.drop_table("enrichment_source_states")
