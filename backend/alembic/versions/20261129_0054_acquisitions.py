"""Add acquisitions with ITF2 provenance and accession numbers (ACQUISITION-001).

Additive only (ADR 0014, model A): a new ``acquisitions`` header, a per-year accession counter,
a nullable ``acquisition_id`` on the four material tables and an optional accession template.
Supplier, order, place, site and origin columns stay where they are. No backfill.

Revision ID: 20261129_0054
Revises: 20261129_0053
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261129_0054"
down_revision: str | None = "20261129_0053"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _line(column: str, length: int) -> str:
    return (
        f"{column} IS NULL OR (char_length({column}) BETWEEN 1 AND {length} "
        f"AND {column} = regexp_replace(btrim({column}), '[[:space:]]+', ' ', 'g') "
        f"AND {column} !~ '[[:cntrl:]]')"
    )


NOTES_CHECK = (
    "notes IS NULL OR (char_length(notes) BETWEEN 1 AND 20000 AND notes = btrim(notes) "
    "AND regexp_replace(notes, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')"
)
RECEIVED_ON_CHECK = (
    "(received_on_precision IS NULL AND received_on_year IS NULL "
    "AND received_on_month IS NULL AND received_on_day IS NULL) OR ("
    "received_on_year BETWEEN 1 AND 9999 AND ("
    "(received_on_precision = 'year' AND received_on_month IS NULL "
    "AND received_on_day IS NULL) OR "
    "(received_on_precision = 'month' AND received_on_month BETWEEN 1 AND 12 "
    "AND received_on_day IS NULL) OR "
    "(received_on_precision = 'day' AND received_on_month BETWEEN 1 AND 12 "
    "AND received_on_day BETWEEN 1 AND 31 "
    "AND make_date(received_on_year, received_on_month, received_on_day) "
    "IS NOT NULL))) IS TRUE"
)
TEMPLATE_PATTERN = r"^[^{}]*(\{year\}[^{}]*)?\{seq(\u003a0[1-9])?\}[^{}]*(\{year\}[^{}]*)?$"
TEMPLATE_CHECK = (
    "accession_template IS NULL OR ((char_length(accession_template) BETWEEN 1 AND 64 "
    "AND accession_template = regexp_replace(btrim(accession_template), '[[:space:]]+', ' ', 'g') "
    "AND accession_template !~ '[[:cntrl:]]') "
    f"AND accession_template ~ '{TEMPLATE_PATTERN}' "
    "AND accession_template !~ '\\{year\\}.*\\{year\\}')"
)

# Records created from a parent show the ancestor's acquisition and hold none themselves.
MATERIALS = (
    (
        "plants",
        "originating_sowing_id, originating_propagation_attempt_id, originating_plant_group_id",
    ),
    ("plant_groups", "originating_sowing_id, originating_propagation_attempt_id"),
    ("seed_lots", "producer_plant_id, producer_plant_group_id"),
    ("vegetative_lots", "mother_plant_id, mother_plant_group_id"),
)


def upgrade() -> None:
    op.create_table(
        "acquisitions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("accession_number", sa.String(length=64), nullable=True),
        sa.Column("provenance_type", sa.String(length=1), server_default="U", nullable=False),
        sa.Column("received_on_precision", sa.String(length=8), nullable=True),
        sa.Column("received_on_year", sa.SmallInteger(), nullable=True),
        sa.Column("received_on_month", sa.SmallInteger(), nullable=True),
        sa.Column("received_on_day", sa.SmallInteger(), nullable=True),
        sa.Column("collector", sa.String(length=200), nullable=True),
        sa.Column("collector_number", sa.String(length=64), nullable=True),
        sa.Column("permit_reference", sa.String(length=255), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(_line("accession_number", 64), name="ck_acquisitions_accession_number"),
        sa.CheckConstraint(
            "provenance_type IN ('W', 'Z', 'G', 'U')", name="ck_acquisitions_provenance_type"
        ),
        sa.CheckConstraint(RECEIVED_ON_CHECK, name="ck_acquisitions_received_on"),
        sa.CheckConstraint(_line("collector", 200), name="ck_acquisitions_collector"),
        sa.CheckConstraint(_line("collector_number", 64), name="ck_acquisitions_collector_number"),
        sa.CheckConstraint(_line("permit_reference", 255), name="ck_acquisitions_permit_reference"),
        sa.CheckConstraint(NOTES_CHECK, name="ck_acquisitions_notes"),
    )
    op.create_index("ix_acquisitions_created_by_user_id", "acquisitions", ["created_by_user_id"])
    op.create_index(
        "uq_acquisitions_accession_number",
        "acquisitions",
        [sa.text("lower(accession_number)")],
        unique=True,
        postgresql_where=sa.text("accession_number IS NOT NULL"),
    )
    op.create_index("ix_acquisitions_collector", "acquisitions", [sa.text("lower(collector)")])

    op.create_table(
        "accession_sequences",
        sa.Column("scope_year", sa.SmallInteger(), autoincrement=False, nullable=False),
        sa.Column("last_value", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("scope_year"),
        sa.CheckConstraint("scope_year BETWEEN 0 AND 9999", name="ck_accession_sequences_year"),
        sa.CheckConstraint("last_value > 0", name="ck_accession_sequences_last_value"),
    )

    for table, parents in MATERIALS:
        op.add_column(table, sa.Column("acquisition_id", sa.Uuid(), nullable=True))
        op.create_index(f"ix_{table}_acquisition_id", table, ["acquisition_id"])
        op.create_foreign_key(
            f"fk_{table}_acquisition_id",
            table,
            "acquisitions",
            ["acquisition_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        op.create_check_constraint(
            f"ck_{table}_acquisition_direct",
            table,
            f"acquisition_id IS NULL OR num_nonnulls({parents}) = 0",
        )

    op.add_column("application_settings", sa.Column("accession_template", sa.String(length=64)))
    op.create_check_constraint(
        "ck_application_settings_accession_template", "application_settings", TEMPLATE_CHECK
    )


def downgrade() -> None:
    # Acquisition data is dropped; material origin columns were never touched.
    # Fire deferred FK checks first: ALTER TABLE refuses tables with pending trigger events.
    op.execute("SET CONSTRAINTS ALL IMMEDIATE")
    op.drop_constraint(
        "ck_application_settings_accession_template", "application_settings", type_="check"
    )
    op.drop_column("application_settings", "accession_template")
    for table, _parents in reversed(MATERIALS):
        op.drop_constraint(f"ck_{table}_acquisition_direct", table, type_="check")
        op.drop_constraint(f"fk_{table}_acquisition_id", table, type_="foreignkey")
        op.drop_index(f"ix_{table}_acquisition_id", table_name=table)
        op.drop_column(table, "acquisition_id")
    op.drop_table("accession_sequences")
    op.drop_index("ix_acquisitions_collector", table_name="acquisitions")
    op.drop_index("uq_acquisitions_accession_number", table_name="acquisitions")
    op.drop_index("ix_acquisitions_created_by_user_id", table_name="acquisitions")
    op.drop_table("acquisitions")
