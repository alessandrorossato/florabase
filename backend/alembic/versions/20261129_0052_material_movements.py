"""Add dated movement history for non-plant material records (MOVE-001).

Revision ID: 20261129_0052
Revises: 20261128_0051
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261129_0052"
down_revision: str | None = "20261128_0051"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TARGET_COLUMNS = ("seed_lot_id", "sowing_id", "harvest_inventory_id", "vegetative_lot_id")
STARTED_KEY = "movement_history_started_at"


def upgrade() -> None:
    # No backfill: existing records keep their current location and get no invented moves.
    op.create_table(
        "material_movements",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("seed_lot_id", sa.Uuid(), nullable=True),
        sa.Column("sowing_id", sa.Uuid(), nullable=True),
        sa.Column("harvest_inventory_id", sa.Uuid(), nullable=True),
        sa.Column("vegetative_lot_id", sa.Uuid(), nullable=True),
        sa.Column("from_location_id", sa.Uuid(), nullable=True),
        sa.Column("to_location_id", sa.Uuid(), nullable=False),
        sa.Column("occurred_on_precision", sa.String(length=8), nullable=False),
        sa.Column("occurred_on_year", sa.SmallInteger(), nullable=False),
        sa.Column("occurred_on_month", sa.SmallInteger(), nullable=True),
        sa.Column("occurred_on_day", sa.SmallInteger(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("batch_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by_user_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(["seed_lot_id"], ["seed_lots.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["sowing_id"], ["sowings.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(
            ["harvest_inventory_id"], ["harvest_material_inventory.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["vegetative_lot_id"], ["vegetative_lots.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["from_location_id"], ["locations.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["to_location_id"], ["locations.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["created_by_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "num_nonnulls(seed_lot_id, sowing_id, harvest_inventory_id, vegetative_lot_id) = 1",
            name="ck_material_movements_target_exclusive",
        ),
        sa.CheckConstraint(
            "from_location_id IS DISTINCT FROM to_location_id",
            name="ck_material_movements_changed",
        ),
        sa.CheckConstraint(
            "occurred_on_year BETWEEN 1 AND 9999 AND ("
            "(occurred_on_precision = 'year' AND occurred_on_month IS NULL "
            "AND occurred_on_day IS NULL) OR "
            "(occurred_on_precision = 'month' AND occurred_on_month BETWEEN 1 AND 12 "
            "AND occurred_on_day IS NULL) OR "
            "(occurred_on_precision = 'day' AND occurred_on_month BETWEEN 1 AND 12 "
            "AND occurred_on_day BETWEEN 1 AND 31 AND "
            "make_date(occurred_on_year, occurred_on_month, occurred_on_day) IS NOT NULL))",
            name="ck_material_movements_occurred_on",
        ),
        sa.CheckConstraint(
            "reason IS NULL OR (char_length(reason) BETWEEN 1 AND 2000 AND reason = btrim(reason) "
            "AND regexp_replace(reason, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')",
            name="ck_material_movements_reason",
        ),
    )
    for column in ("from_location_id", "to_location_id", "created_by_user_id"):
        op.create_index(f"ix_material_movements_{column}", "material_movements", [column])
    for column in TARGET_COLUMNS:
        op.create_index(
            f"ix_material_movements_{column.removesuffix('_id')}_history",
            "material_movements",
            [column, sa.text("created_at DESC"), sa.text("id DESC")],
            unique=False,
            postgresql_where=sa.text(f"{column} IS NOT NULL"),
        )
    # Lets the UI say "No moves recorded before <date>" without inventing history.
    op.execute(
        "INSERT INTO app_metadata (key, value) "
        f"VALUES ('{STARTED_KEY}', to_char(now() AT TIME ZONE 'UTC', "
        '\'YYYY-MM-DD"T"HH24:MI:SS"Z"\')) ON CONFLICT (key) DO NOTHING'
    )


def downgrade() -> None:
    # Current location_id values on every material table stay intact; only history is removed.
    op.execute(f"DELETE FROM app_metadata WHERE key = '{STARTED_KEY}'")
    op.drop_table("material_movements")
