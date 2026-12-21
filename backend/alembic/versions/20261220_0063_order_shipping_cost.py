"""Add order shipping_cost and application_settings default_currency (ORDER-002).

Revision ID: 20261220_0063
Revises: 20261220_0062
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261220_0063"
down_revision: str | None = "20261220_0062"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_PRICE_CURRENCY_CHECK = (
    "(total_price IS NULL AND currency IS NULL) OR "
    "(total_price IS NOT NULL AND total_price >= 0 AND total_price < 'Infinity'::numeric "
    "AND currency IS NOT NULL AND currency ~ '^[A-Z]{3}$')"
)

NEW_PRICE_CURRENCY_CHECK = (
    "(total_price IS NULL AND shipping_cost IS NULL AND currency IS NULL) OR ("
    "(total_price IS NOT NULL OR shipping_cost IS NOT NULL) "
    "AND (total_price IS NULL OR (total_price >= 0 AND total_price < 'Infinity'::numeric)) "
    "AND (shipping_cost IS NULL OR (shipping_cost >= 0 AND shipping_cost < 'Infinity'::numeric)) "
    "AND currency IS NOT NULL AND currency ~ '^[A-Z]{3}$')"
)

DEFAULT_CURRENCY_CHECK = "default_currency IS NULL OR default_currency ~ '^[A-Z]{3}$'"


def upgrade() -> None:
    op.add_column("orders", sa.Column("shipping_cost", sa.Numeric(), nullable=True))
    op.drop_constraint("ck_orders_price_currency", "orders", type_="check")
    op.create_check_constraint("ck_orders_price_currency", "orders", NEW_PRICE_CURRENCY_CHECK)

    op.add_column(
        "application_settings",
        sa.Column("default_currency", sa.String(length=3), nullable=True),
    )
    op.create_check_constraint(
        "ck_application_settings_default_currency",
        "application_settings",
        DEFAULT_CURRENCY_CHECK,
    )


def downgrade() -> None:
    op.drop_constraint(
        "ck_application_settings_default_currency", "application_settings", type_="check"
    )
    op.drop_column("application_settings", "default_currency")

    bind = op.get_bind()
    shipping_only = bind.execute(
        sa.text(
            "SELECT count(*) FROM orders WHERE total_price IS NULL AND shipping_cost IS NOT NULL"
        )
    ).scalar_one()
    if shipping_only:
        raise RuntimeError(
            f"Cannot downgrade 20261220_0063: {shipping_only} order(s) have shipping_cost without "
            "total_price, which would violate the restored ck_orders_price_currency constraint."
        )

    op.drop_constraint("ck_orders_price_currency", "orders", type_="check")
    op.drop_column("orders", "shipping_cost")
    op.create_check_constraint("ck_orders_price_currency", "orders", OLD_PRICE_CURRENCY_CHECK)
