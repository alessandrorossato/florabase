from datetime import UTC, datetime
from uuid import UUID, uuid7

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    Text,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base


def utc_now() -> datetime:
    return datetime.now(UTC)


OCCURRED_ON_CHECK = (
    "occurred_on_year BETWEEN 1 AND 9999 AND ("
    "(occurred_on_precision = 'year' AND occurred_on_month IS NULL "
    "AND occurred_on_day IS NULL) OR "
    "(occurred_on_precision = 'month' AND occurred_on_month BETWEEN 1 AND 12 "
    "AND occurred_on_day IS NULL) OR "
    "(occurred_on_precision = 'day' AND occurred_on_month BETWEEN 1 AND 12 "
    "AND occurred_on_day BETWEEN 1 AND 31 AND "
    "make_date(occurred_on_year, occurred_on_month, occurred_on_day) IS NOT NULL))"
)
REASON_CHECK = (
    "reason IS NULL OR (char_length(reason) BETWEEN 1 AND 2000 AND reason = btrim(reason) "
    "AND regexp_replace(reason, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')"
)


class MaterialMovement(Base):
    """A dated location change of a non-plant material record.

    Plants and PlantGroups keep their ``movement`` Events; this table covers the four material
    kinds whose location was previously overwritten without history.
    """

    __tablename__ = "material_movements"
    __table_args__ = (
        CheckConstraint(
            "num_nonnulls(seed_lot_id, sowing_id, harvest_inventory_id, vegetative_lot_id) = 1",
            name="ck_material_movements_target_exclusive",
        ),
        CheckConstraint(
            "from_location_id IS DISTINCT FROM to_location_id",
            name="ck_material_movements_changed",
        ),
        CheckConstraint(OCCURRED_ON_CHECK, name="ck_material_movements_occurred_on"),
        CheckConstraint(REASON_CHECK, name="ck_material_movements_reason"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    seed_lot_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("seed_lots.id", ondelete="RESTRICT"), nullable=True
    )
    sowing_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("sowings.id", ondelete="RESTRICT"), nullable=True
    )
    # Stored material and cuttings lots can be hard-deleted today; their history goes with them.
    harvest_inventory_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("harvest_material_inventory.id", ondelete="CASCADE"), nullable=True
    )
    vegetative_lot_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("vegetative_lots.id", ondelete="CASCADE"), nullable=True
    )
    from_location_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("locations.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    to_location_id: Mapped[UUID] = mapped_column(
        Uuid(), ForeignKey("locations.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    occurred_on_precision: Mapped[str] = mapped_column(String(8), nullable=False)
    occurred_on_year: Mapped[int] = mapped_column(SmallInteger(), nullable=False)
    occurred_on_month: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    occurred_on_day: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    reason: Mapped[str | None] = mapped_column(Text(), nullable=True)
    batch_id: Mapped[UUID | None] = mapped_column(Uuid(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    created_by_user_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )


TARGET_COLUMNS = ("seed_lot_id", "sowing_id", "harvest_inventory_id", "vegetative_lot_id")
for _column in TARGET_COLUMNS:
    Index(
        f"ix_material_movements_{_column.removesuffix('_id')}_history",
        getattr(MaterialMovement, _column),
        MaterialMovement.created_at.desc(),
        MaterialMovement.id.desc(),
        postgresql_where=text(f"{_column} IS NOT NULL"),
    )
