"""Recorded pollinations (CROSS-001) and the external parents they may name."""

from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID, uuid7

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base
from florabase.moves.model import OCCURRED_ON_CHECK


def utc_now() -> datetime:
    return datetime.now(UTC)


class PollenKind(StrEnum):
    PLANT = "plant"
    PLANT_GROUP = "plant_group"
    EXTERNAL = "external"
    OPEN = "open"
    UNKNOWN = "unknown"
    SELF = "self"


class CrossStatus(StrEnum):
    POLLINATED = "pollinated"
    SET = "set"
    FAILED = "failed"
    HARVESTED = "harvested"


NOTES_CHECK = (
    "notes IS NULL OR (char_length(notes) BETWEEN 1 AND 20000 AND notes = btrim(notes) "
    "AND regexp_replace(notes, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')"
)


def single_line_check(column: str, length: int) -> str:
    return (
        f"char_length({column}) BETWEEN 1 AND {length} "
        f"AND {column} = regexp_replace(btrim({column}), '[[:space:]]+', ' ', 'g') "
        f"AND {column} !~ '[[:cntrl:]]'"
    )


POLLEN_KIND_CHECK = (
    "(pollen_kind = 'plant' AND pollen_plant_id IS NOT NULL "
    "AND num_nonnulls(pollen_plant_group_id, pollen_external_parent_id) = 0) OR "
    "(pollen_kind = 'plant_group' AND pollen_plant_group_id IS NOT NULL "
    "AND num_nonnulls(pollen_plant_id, pollen_external_parent_id) = 0) OR "
    "(pollen_kind = 'external' AND pollen_external_parent_id IS NOT NULL "
    "AND num_nonnulls(pollen_plant_id, pollen_plant_group_id) = 0) OR "
    "(pollen_kind IN ('open', 'unknown', 'self') "
    "AND num_nonnulls(pollen_plant_id, pollen_plant_group_id, pollen_external_parent_id) = 0)"
)
NOT_SELF_BY_ID_CHECK = (
    "(pollen_plant_id IS NULL OR seed_plant_id IS NULL OR pollen_plant_id <> seed_plant_id) "
    "AND (pollen_plant_group_id IS NULL OR seed_plant_group_id IS NULL "
    "OR pollen_plant_group_id <> seed_plant_group_id)"
)


class ExternalParent(Base):
    """A clone or cultivar outside the collection; a pedigree leaf with no lineage."""

    __tablename__ = "external_parents"
    __table_args__ = (
        CheckConstraint(single_line_check("name", 255), name="ck_external_parents_name"),
        CheckConstraint(NOTES_CHECK, name="ck_external_parents_notes"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    botanical_identity_id: Mapped[UUID | None] = mapped_column(
        Uuid(),
        ForeignKey("botanical_identities.id", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    notes: Mapped[str | None] = mapped_column(Text(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )
    created_by_user_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )


Index("uq_external_parents_name", func.lower(ExternalParent.name), unique=True)


class Cross(Base):
    """One pollination: a collection seed parent and a pollen parent of a recorded kind."""

    __tablename__ = "crosses"
    __table_args__ = (
        UniqueConstraint("id", "seed_plant_id", name="uq_crosses_id_seed_plant"),
        UniqueConstraint("id", "seed_plant_group_id", name="uq_crosses_id_seed_group"),
        CheckConstraint(
            "num_nonnulls(seed_plant_id, seed_plant_group_id) = 1",
            name="ck_crosses_seed_parent",
        ),
        CheckConstraint(POLLEN_KIND_CHECK, name="ck_crosses_pollen_kind"),
        CheckConstraint(NOT_SELF_BY_ID_CHECK, name="ck_crosses_not_self_by_id"),
        CheckConstraint(
            "status IN ('pollinated', 'set', 'failed', 'harvested')", name="ck_crosses_status"
        ),
        CheckConstraint(OCCURRED_ON_CHECK, name="ck_crosses_occurred_on"),
        CheckConstraint(
            f"code IS NULL OR ({single_line_check('code', 64)})", name="ck_crosses_code"
        ),
        CheckConstraint(NOTES_CHECK, name="ck_crosses_notes"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    seed_plant_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("plants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    seed_plant_group_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("plant_groups.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    pollen_kind: Mapped[str] = mapped_column(String(16), nullable=False)
    pollen_plant_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("plants.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    pollen_plant_group_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("plant_groups.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    pollen_external_parent_id: Mapped[UUID | None] = mapped_column(
        Uuid(), ForeignKey("external_parents.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    occurred_on_precision: Mapped[str] = mapped_column(String(8), nullable=False)
    occurred_on_year: Mapped[int] = mapped_column(SmallInteger(), nullable=False)
    occurred_on_month: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    occurred_on_day: Mapped[int | None] = mapped_column(SmallInteger(), nullable=True)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=CrossStatus.POLLINATED.value
    )
    notes: Mapped[str | None] = mapped_column(Text(), nullable=True)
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
    "uq_crosses_code",
    func.lower(Cross.code),
    unique=True,
    postgresql_where=text("code IS NOT NULL"),
)
