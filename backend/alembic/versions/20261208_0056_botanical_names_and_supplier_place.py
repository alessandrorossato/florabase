"""Add multilingual common names, botanical name fields, and supplier geographic place (NAMES-001).

Revision ID: 20261208_0056
Revises: 20261205_0055
"""

from collections.abc import Sequence
from uuid import uuid7

import sqlalchemy as sa

from alembic import op

revision: str = "20261208_0056"
down_revision: str | None = "20261205_0055"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "botanical_identity_common_names",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("botanical_identity_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("language", sa.String(length=3), nullable=True),
        sa.Column("is_preferred", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column(
            "source",
            sa.String(length=16),
            server_default=sa.text("'operator'"),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["botanical_identity_id"],
            ["botanical_identities.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "char_length(name) BETWEEN 1 AND 160",
            name="ck_botanical_identity_common_names_name_length",
        ),
        sa.CheckConstraint(
            "name = regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g')",
            name="ck_botanical_identity_common_names_name_normalized",
        ),
        sa.CheckConstraint(
            "name !~ '[[:cntrl:]]'",
            name="ck_botanical_identity_common_names_name_no_control",
        ),
        sa.CheckConstraint(
            "language IS NULL OR language ~ '^[a-z]{2,3}$'",
            name="ck_botanical_identity_common_names_language",
        ),
        sa.CheckConstraint(
            "source IN ('operator', 'gbif', 'import')",
            name="ck_botanical_identity_common_names_source",
        ),
    )
    op.create_index(
        "ix_botanical_identity_common_names_botanical_identity_id",
        "botanical_identity_common_names",
        ["botanical_identity_id"],
    )
    op.create_index(
        "uq_botanical_identity_common_names_identity_name_lang",
        "botanical_identity_common_names",
        ["botanical_identity_id", sa.text("lower(name)"), "language"],
        unique=True,
        postgresql_nulls_not_distinct=True,
    )
    op.create_index(
        "uq_botanical_identity_common_names_preferred",
        "botanical_identity_common_names",
        ["botanical_identity_id", "language"],
        unique=True,
        postgresql_nulls_not_distinct=True,
        postgresql_where=sa.text("is_preferred IS TRUE"),
    )

    op.add_column(
        "botanical_identities",
        sa.Column("authorship", sa.String(length=255), nullable=True),
    )
    op.add_column(
        "botanical_identities",
        sa.Column("trade_name", sa.String(length=120), nullable=True),
    )
    op.add_column(
        "botanical_identities",
        sa.Column("cultivar_group", sa.String(length=120), nullable=True),
    )
    op.create_check_constraint(
        "ck_botanical_identities_authorship",
        "botanical_identities",
        "authorship IS NULL OR (char_length(authorship) BETWEEN 1 AND 255 "
        "AND authorship = regexp_replace(btrim(authorship), '[[:space:]]+', ' ', 'g') "
        "AND authorship !~ '[[:cntrl:]]')",
    )
    op.create_check_constraint(
        "ck_botanical_identities_trade_name",
        "botanical_identities",
        "trade_name IS NULL OR (char_length(trade_name) BETWEEN 1 AND 120 "
        "AND trade_name = regexp_replace(btrim(trade_name), '[[:space:]]+', ' ', 'g') "
        "AND trade_name !~ '[[:cntrl:]]')",
    )
    op.create_check_constraint(
        "ck_botanical_identities_cultivar_group",
        "botanical_identities",
        "cultivar_group IS NULL OR (char_length(cultivar_group) BETWEEN 1 AND 120 "
        "AND cultivar_group = regexp_replace(btrim(cultivar_group), '[[:space:]]+', ' ', 'g') "
        "AND cultivar_group !~ '[[:cntrl:]]')",
    )

    op.add_column(
        "suppliers",
        sa.Column("geographic_place_id", sa.Uuid(), nullable=True),
    )
    op.create_index(
        "ix_suppliers_geographic_place_id",
        "suppliers",
        ["geographic_place_id"],
    )
    op.create_foreign_key(
        "fk_suppliers_geographic_place_id",
        "suppliers",
        "geographic_places",
        ["geographic_place_id"],
        ["id"],
        ondelete="RESTRICT",
    )

    # Backfill existing non-null common_name values as one preferred NULL-language row each (D1).
    bind = op.get_bind()
    identities_table = sa.table(
        "botanical_identities",
        sa.column("id", sa.Uuid()),
        sa.column("common_name", sa.String()),
        sa.column("created_at", sa.DateTime(timezone=True)),
    )
    common_names_table = sa.table(
        "botanical_identity_common_names",
        sa.column("id", sa.Uuid()),
        sa.column("botanical_identity_id", sa.Uuid()),
        sa.column("name", sa.String()),
        sa.column("language", sa.String()),
        sa.column("is_preferred", sa.Boolean()),
        sa.column("source", sa.String()),
        sa.column("created_at", sa.DateTime(timezone=True)),
    )
    existing_rows = bind.execute(
        sa.select(
            identities_table.c.id,
            identities_table.c.common_name,
            identities_table.c.created_at,
        )
        .where(identities_table.c.common_name.is_not(None))
        .order_by(identities_table.c.created_at, identities_table.c.id)
    ).all()
    if existing_rows:
        bind.execute(
            sa.insert(common_names_table),
            [
                {
                    "id": uuid7(),
                    "botanical_identity_id": row.id,
                    "name": row.common_name,
                    "language": None,
                    "is_preferred": True,
                    "source": "operator",
                    "created_at": row.created_at,
                }
                for row in existing_rows
            ],
        )


def downgrade() -> None:
    op.execute("SET CONSTRAINTS ALL IMMEDIATE")
    op.drop_constraint("fk_suppliers_geographic_place_id", "suppliers", type_="foreignkey")
    op.drop_index("ix_suppliers_geographic_place_id", table_name="suppliers")
    op.drop_column("suppliers", "geographic_place_id")

    op.drop_constraint(
        "ck_botanical_identities_cultivar_group", "botanical_identities", type_="check"
    )
    op.drop_constraint("ck_botanical_identities_trade_name", "botanical_identities", type_="check")
    op.drop_constraint("ck_botanical_identities_authorship", "botanical_identities", type_="check")
    op.drop_column("botanical_identities", "cultivar_group")
    op.drop_column("botanical_identities", "trade_name")
    op.drop_column("botanical_identities", "authorship")

    op.drop_index(
        "uq_botanical_identity_common_names_preferred",
        table_name="botanical_identity_common_names",
    )
    op.drop_index(
        "uq_botanical_identity_common_names_identity_name_lang",
        table_name="botanical_identity_common_names",
    )
    op.drop_index(
        "ix_botanical_identity_common_names_botanical_identity_id",
        table_name="botanical_identity_common_names",
    )
    op.drop_table("botanical_identity_common_names")
