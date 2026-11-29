from datetime import UTC, datetime
from enum import StrEnum
from typing import Literal
from uuid import UUID, uuid7

from sqlalchemy import (
    Boolean,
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


IdentificationTargetKind = Literal["plant", "plant_group", "seed_lot", "vegetative_lot"]


class IdentificationBasis(StrEnum):
    UNKNOWN = "unknown"
    RECEIVED_LABEL = "received_label"
    LINEAGE_DEFAULT = "lineage_default"
    MORPHOLOGY = "morphology"
    FLOWERS = "flowers"
    FRUIT = "fruit"
    DNA = "dna"
    EXPERT = "expert"
    REFERENCE_KEY = "reference_key"
    OTHER = "other"


class IdentificationQualifier(StrEnum):
    NONE = "none"
    CF = "cf"
    AFF = "aff"
    SP = "sp"
    PROVISIONAL = "provisional"


_PARTIAL_DATE_CHECK = (
    "(determined_on_precision IS NULL AND determined_on_year IS NULL "
    "AND determined_on_month IS NULL AND determined_on_day IS NULL) OR ("
    "determined_on_year BETWEEN 1 AND 9999 AND ("
    "(determined_on_precision = 'year' AND determined_on_month IS NULL "
    "AND determined_on_day IS NULL) OR "
    "(determined_on_precision = 'month' AND determined_on_month BETWEEN 1 AND 12 "
    "AND determined_on_day IS NULL) OR "
    "(determined_on_precision = 'day' AND determined_on_month BETWEEN 1 AND 12 "
    "AND determined_on_day BETWEEN 1 AND 31 "
    "AND make_date(determined_on_year, determined_on_month, determined_on_day) IS NOT NULL))) "
    "IS TRUE"
)


class Identification(Base):
    __tablename__ = "identifications"
    __table_args__ = (
        CheckConstraint(
            "num_nonnulls(plant_id, plant_group_id, seed_lot_id, vegetative_lot_id) = 1",
            name="ck_identifications_target_exclusive",
        ),
        CheckConstraint(
            "basis IN ('unknown', 'received_label', 'lineage_default', 'morphology', "
            "'flowers', 'fruit', 'dna', 'expert', 'reference_key', 'other')",
            name="ck_identifications_basis",
        ),
        CheckConstraint(
            "qualifier IN ('none', 'cf', 'aff', 'sp', 'provisional')",
            name="ck_identifications_qualifier",
        ),
        CheckConstraint(
            "verification_level IS NULL OR verification_level BETWEEN 0 AND 4",
            name="ck_identifications_verification_level",
        ),
        CheckConstraint(_PARTIAL_DATE_CHECK, name="ck_identifications_determined_on"),
        CheckConstraint(
            "determined_by IS NULL OR (char_length(determined_by) BETWEEN 1 AND 200 "
            "AND determined_by = regexp_replace(btrim(determined_by), '[[:space:]]+', ' ', 'g') "
            "AND determined_by !~ '[[:cntrl:]]')",
            name="ck_identifications_determined_by",
        ),
        CheckConstraint(
            "remarks IS NULL OR (char_length(remarks) BETWEEN 1 AND 20000 "
            "AND remarks = btrim(remarks) "
            "AND regexp_replace(remarks, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')",
            name="ck_identifications_remarks",
        ),
        CheckConstraint(
            "superseded_at IS NULL OR superseded_at >= created_at",
            name="ck_identifications_superseded_order",
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    plant_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("plants.id", ondelete="RESTRICT"), nullable=True
    )
    plant_group_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("plant_groups.id", ondelete="RESTRICT"), nullable=True
    )
    seed_lot_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("seed_lots.id", ondelete="RESTRICT"), nullable=True
    )
    vegetative_lot_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("vegetative_lots.id", ondelete="RESTRICT"), nullable=True
    )
    botanical_identity_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey("botanical_identities.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    determined_by: Mapped[str | None] = mapped_column(String(200), nullable=True)
    determined_on_precision: Mapped[str | None] = mapped_column(String(8), nullable=True)
    determined_on_year: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    determined_on_month: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    determined_on_day: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    basis: Mapped[str] = mapped_column(String(32), nullable=False)
    qualifier: Mapped[str] = mapped_column(
        String(16), nullable=False, default=IdentificationQualifier.NONE.value
    )
    verification_level: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    remarks: Mapped[str | None] = mapped_column(Text(), nullable=True)
    received_as: Mapped[bool] = mapped_column(Boolean(), nullable=False, default=False)
    is_backfilled: Mapped[bool] = mapped_column(Boolean(), nullable=False, default=False)
    superseded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )
    created_by_user_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )


Index(
    "uq_identifications_current_plant",
    Identification.plant_id,
    unique=True,
    postgresql_where=text("plant_id IS NOT NULL AND superseded_at IS NULL"),
)
Index(
    "uq_identifications_current_plant_group",
    Identification.plant_group_id,
    unique=True,
    postgresql_where=text("plant_group_id IS NOT NULL AND superseded_at IS NULL"),
)
Index(
    "uq_identifications_current_seed_lot",
    Identification.seed_lot_id,
    unique=True,
    postgresql_where=text("seed_lot_id IS NOT NULL AND superseded_at IS NULL"),
)
Index(
    "uq_identifications_current_vegetative_lot",
    Identification.vegetative_lot_id,
    unique=True,
    postgresql_where=text("vegetative_lot_id IS NOT NULL AND superseded_at IS NULL"),
)

Index(
    "ix_identifications_plant_history",
    Identification.plant_id,
    Identification.created_at.desc(),
    Identification.id.desc(),
    postgresql_where=text("plant_id IS NOT NULL"),
)
Index(
    "ix_identifications_plant_group_history",
    Identification.plant_group_id,
    Identification.created_at.desc(),
    Identification.id.desc(),
    postgresql_where=text("plant_group_id IS NOT NULL"),
)
Index(
    "ix_identifications_seed_lot_history",
    Identification.seed_lot_id,
    Identification.created_at.desc(),
    Identification.id.desc(),
    postgresql_where=text("seed_lot_id IS NOT NULL"),
)
Index(
    "ix_identifications_vegetative_lot_history",
    Identification.vegetative_lot_id,
    Identification.created_at.desc(),
    Identification.id.desc(),
    postgresql_where=text("vegetative_lot_id IS NOT NULL"),
)
