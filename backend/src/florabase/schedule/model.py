from datetime import UTC, date, datetime
from uuid import UUID, uuid7

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    Uuid,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base

KINDS = (
    "repot",
    "water",
    "fertilize",
    "prune",
    "treat",
    "move",
    "check_germination",
    "check_rooting",
    "inspect",
    "harvest",
    "follow_up",
)
ROUTINE_UNITS = ("day", "week", "month", "year")
ROUTINE_COUNTS_FROM = ("done", "planned")
ROUTINE_STATES = ("active", "paused", "ended")

TARGETS = {
    "botanical_identity": "botanical_identities",
    "seed_lot": "seed_lots",
    "sowing": "sowings",
    "plant": "plants",
    "plant_group": "plant_groups",
    "location": "locations",
    "vegetative_lot": "vegetative_lots",
    "propagation_attempt": "propagation_attempts",
}


def utc_now() -> datetime:
    return datetime.now(UTC)


class ScheduleRoutine(Base):
    __tablename__ = "schedule_routines"
    __table_args__ = (
        CheckConstraint("every BETWEEN 1 AND 999", name="ck_schedule_routines_every"),
        CheckConstraint(
            "unit IN ('day', 'week', 'month', 'year')", name="ck_schedule_routines_unit"
        ),
        CheckConstraint(
            "counts_from IN ('done', 'planned')", name="ck_schedule_routines_counts_from"
        ),
        CheckConstraint(
            "months IS NULL OR ("
            "array_position(months, NULL) IS NULL "
            "AND cardinality(months) BETWEEN 1 AND 12 "
            "AND months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[])",
            name="ck_schedule_routines_months",
        ),
        CheckConstraint(
            "ends_on IS NULL OR ends_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'",
            name="ck_schedule_routines_ends_on",
        ),
        CheckConstraint("anchor_day BETWEEN 1 AND 31", name="ck_schedule_routines_anchor_day"),
        CheckConstraint(
            "state IN ('active', 'paused', 'ended')", name="ck_schedule_routines_state"
        ),
        CheckConstraint("version >= 1", name="ck_schedule_routines_version"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    every: Mapped[int] = mapped_column(SmallInteger())
    unit: Mapped[str] = mapped_column(String(8))
    counts_from: Mapped[str] = mapped_column(String(8))
    months: Mapped[list[int] | None] = mapped_column(ARRAY(SmallInteger()), nullable=True)
    ends_on: Mapped[date | None] = mapped_column(Date(), nullable=True)
    anchor_day: Mapped[int] = mapped_column(SmallInteger())
    state: Mapped[str] = mapped_column(String(16), default="active", index=True)
    version: Mapped[int] = mapped_column(Integer(), default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class ScheduledActivity(Base):
    __tablename__ = "scheduled_activities"
    __table_args__ = (
        CheckConstraint(
            "activity_kind IN (" + ", ".join(f"'{kind}'" for kind in KINDS) + ")",
            name="ck_schedule_kind",
        ),
        CheckConstraint(
            "status IN ('planned', 'completed', 'cancelled')", name="ck_schedule_status"
        ),
        CheckConstraint("version >= 1", name="ck_schedule_version"),
        CheckConstraint(
            "char_length(title) BETWEEN 1 AND 255 AND title = btrim(title) "
            "AND title !~ '[[:cntrl:]]'",
            name="ck_schedule_title",
        ),
        CheckConstraint(
            "notes IS NULL OR char_length(notes) BETWEEN 1 AND 20000", name="ck_schedule_notes"
        ),
        CheckConstraint(
            "due_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'", name="ck_schedule_due"
        ),
        CheckConstraint(
            (
                "num_nonnulls(botanical_identity_id, seed_lot_id, sowing_id, plant_id, "
                "plant_group_id, location_id, vegetative_lot_id, propagation_attempt_id) <= 1"
            ),
            name="ck_schedule_target",
        ),
        CheckConstraint(
            (
                "(status = 'planned' AND completed_at IS NULL AND cancelled_at IS NULL AND "
                "completion_fingerprint IS NULL AND linked_event_id IS NULL AND "
                "linked_batch_id IS NULL AND completed_on IS NULL AND next_activity_id IS NULL) OR "
                "(status = 'completed' AND completed_at IS NOT NULL AND cancelled_at IS NULL AND "
                "completion_fingerprint IS NOT NULL AND "
                "NOT (linked_event_id IS NOT NULL AND linked_batch_id IS NOT NULL)) OR "
                "(status = 'cancelled' AND cancelled_at IS NOT NULL AND completed_at IS NULL AND "
                "completion_fingerprint IS NULL AND linked_event_id IS NULL AND "
                "linked_batch_id IS NULL AND completed_on IS NULL)"
            ),
            name="ck_schedule_transition",
        ),
        CheckConstraint(
            "linked_event_id IS NULL OR num_nonnulls(plant_id, plant_group_id) = 1",
            name="ck_schedule_event_target",
        ),
        CheckConstraint(
            "linked_batch_id IS NULL OR location_id IS NOT NULL",
            name="ck_schedule_batch_target",
        ),
        CheckConstraint(
            (
                "(routine_id IS NULL AND planned_for IS NULL) OR "
                "(routine_id IS NOT NULL AND planned_for IS NOT NULL AND "
                "planned_for BETWEEN DATE '0001-01-01' AND DATE '9999-12-31')"
            ),
            name="ck_schedule_routine_planned_for",
        ),
        CheckConstraint(
            "completed_on IS NULL OR completed_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'",
            name="ck_schedule_completed_on",
        ),
        CheckConstraint(
            "next_activity_id IS NULL OR routine_id IS NOT NULL",
            name="ck_schedule_next_activity",
        ),
        Index(
            "uq_scheduled_activities_routine_planned",
            "routine_id",
            unique=True,
            postgresql_where=text("routine_id IS NOT NULL AND status = 'planned'"),
        ),
        Index(
            "ix_scheduled_activities_linked_batch_id",
            "linked_batch_id",
            postgresql_where=text("linked_batch_id IS NOT NULL"),
        ),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    activity_kind: Mapped[str] = mapped_column(String(24))
    title: Mapped[str] = mapped_column(String(255))
    due_on: Mapped[date] = mapped_column(Date(), index=True)
    planned_for: Mapped[date | None] = mapped_column(Date(), nullable=True)
    completed_on: Mapped[date | None] = mapped_column(Date(), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text())
    status: Mapped[str] = mapped_column(String(16), default="planned", index=True)
    version: Mapped[int] = mapped_column(Integer(), default=1)
    routine_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("schedule_routines.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    next_activity_id: Mapped[UUID | None] = mapped_column(Uuid(), nullable=True)
    botanical_identity_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("botanical_identities.id", ondelete="RESTRICT"), index=True
    )
    seed_lot_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("seed_lots.id", ondelete="RESTRICT"), index=True
    )
    sowing_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("sowings.id", ondelete="RESTRICT"), index=True
    )
    plant_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("plants.id", ondelete="RESTRICT"), index=True
    )
    plant_group_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("plant_groups.id", ondelete="RESTRICT"), index=True
    )
    location_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("locations.id", ondelete="RESTRICT"), index=True
    )
    vegetative_lot_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("vegetative_lots.id", ondelete="RESTRICT"), index=True
    )
    propagation_attempt_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("propagation_attempts.id", ondelete="RESTRICT"), index=True
    )
    linked_event_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("events.id", ondelete="RESTRICT"), unique=True
    )
    linked_batch_id: Mapped[UUID | None] = mapped_column(Uuid(), nullable=True)
    completion_fingerprint: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
