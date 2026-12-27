"""Add schedule routines, new schedule kinds, batch care link and schedule settings (SCHEDULE-003).

Revision ID: 20261227_0070
Revises: 20261227_0069
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "20261227_0070"
down_revision: str | None = "20261227_0069"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_KINDS = (
    "repot",
    "water",
    "fertilize",
    "move",
    "check_germination",
    "check_rooting",
    "inspect",
    "harvest",
    "follow_up",
)
_NEW_KINDS = (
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

_OLD_TRANSITION_CHECK = (
    "(status = 'planned' AND completed_at IS NULL AND cancelled_at IS NULL AND "
    "completion_fingerprint IS NULL AND linked_event_id IS NULL) OR (status = "
    "'completed' AND completed_at IS NOT NULL AND cancelled_at IS NULL AND "
    "completion_fingerprint IS NOT NULL) OR (status = 'cancelled' AND "
    "cancelled_at IS NOT NULL AND completed_at IS NULL AND "
    "completion_fingerprint IS NULL AND linked_event_id IS NULL)"
)

_NEW_TRANSITION_CHECK = (
    "(status = 'planned' AND completed_at IS NULL AND cancelled_at IS NULL AND "
    "completion_fingerprint IS NULL AND linked_event_id IS NULL AND "
    "linked_batch_id IS NULL AND completed_on IS NULL AND next_activity_id IS NULL) OR "
    "(status = 'completed' AND completed_at IS NOT NULL AND cancelled_at IS NULL AND "
    "completion_fingerprint IS NOT NULL AND "
    "NOT (linked_event_id IS NOT NULL AND linked_batch_id IS NOT NULL)) OR "
    "(status = 'cancelled' AND cancelled_at IS NOT NULL AND completed_at IS NULL AND "
    "completion_fingerprint IS NULL AND linked_event_id IS NULL AND "
    "linked_batch_id IS NULL AND completed_on IS NULL)"
)


def upgrade() -> None:
    op.create_table(
        "schedule_routines",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("every", sa.SmallInteger(), nullable=False),
        sa.Column("unit", sa.String(length=8), nullable=False),
        sa.Column("counts_from", sa.String(length=8), nullable=False),
        sa.Column("months", postgresql.ARRAY(sa.SmallInteger()), nullable=True),
        sa.Column("ends_on", sa.Date(), nullable=True),
        sa.Column("anchor_day", sa.SmallInteger(), nullable=False),
        sa.Column("state", sa.String(length=16), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint("every BETWEEN 1 AND 999", name="ck_schedule_routines_every"),
        sa.CheckConstraint(
            "unit IN ('day', 'week', 'month', 'year')", name="ck_schedule_routines_unit"
        ),
        sa.CheckConstraint(
            "counts_from IN ('done', 'planned')", name="ck_schedule_routines_counts_from"
        ),
        sa.CheckConstraint(
            "months IS NULL OR ("
            "array_position(months, NULL) IS NULL "
            "AND cardinality(months) BETWEEN 1 AND 12 "
            "AND months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[])",
            name="ck_schedule_routines_months",
        ),
        sa.CheckConstraint(
            "ends_on IS NULL OR ends_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'",
            name="ck_schedule_routines_ends_on",
        ),
        sa.CheckConstraint("anchor_day BETWEEN 1 AND 31", name="ck_schedule_routines_anchor_day"),
        sa.CheckConstraint(
            "state IN ('active', 'paused', 'ended')", name="ck_schedule_routines_state"
        ),
        sa.CheckConstraint("version >= 1", name="ck_schedule_routines_version"),
    )
    op.create_index("ix_schedule_routines_state", "schedule_routines", ["state"], unique=False)

    op.add_column("scheduled_activities", sa.Column("planned_for", sa.Date(), nullable=True))
    op.add_column("scheduled_activities", sa.Column("completed_on", sa.Date(), nullable=True))
    op.add_column(
        "scheduled_activities",
        sa.Column(
            "routine_id",
            sa.Uuid(),
            sa.ForeignKey("schedule_routines.id", ondelete="RESTRICT"),
            nullable=True,
        ),
    )
    op.add_column("scheduled_activities", sa.Column("next_activity_id", sa.Uuid(), nullable=True))
    op.add_column("scheduled_activities", sa.Column("linked_batch_id", sa.Uuid(), nullable=True))

    op.drop_constraint("ck_schedule_kind", "scheduled_activities", type_="check")
    op.create_check_constraint(
        "ck_schedule_kind",
        "scheduled_activities",
        "activity_kind IN (" + ", ".join(f"'{k}'" for k in _NEW_KINDS) + ")",
    )
    op.drop_constraint("ck_schedule_transition", "scheduled_activities", type_="check")
    op.create_check_constraint(
        "ck_schedule_transition",
        "scheduled_activities",
        _NEW_TRANSITION_CHECK,
    )
    op.create_check_constraint(
        "ck_schedule_batch_target",
        "scheduled_activities",
        "linked_batch_id IS NULL OR location_id IS NOT NULL",
    )
    op.create_check_constraint(
        "ck_schedule_routine_planned_for",
        "scheduled_activities",
        "(routine_id IS NULL AND planned_for IS NULL) OR "
        "(routine_id IS NOT NULL AND planned_for IS NOT NULL AND "
        "planned_for BETWEEN DATE '0001-01-01' AND DATE '9999-12-31')",
    )
    op.create_check_constraint(
        "ck_schedule_completed_on",
        "scheduled_activities",
        "completed_on IS NULL OR completed_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'",
    )
    op.create_check_constraint(
        "ck_schedule_next_activity",
        "scheduled_activities",
        "next_activity_id IS NULL OR routine_id IS NOT NULL",
    )

    op.create_index(
        "ix_scheduled_activities_routine_id",
        "scheduled_activities",
        ["routine_id"],
        unique=False,
    )
    op.create_index(
        "uq_scheduled_activities_routine_planned",
        "scheduled_activities",
        ["routine_id"],
        unique=True,
        postgresql_where=sa.text("routine_id IS NOT NULL AND status = 'planned'"),
    )
    op.create_index(
        "ix_scheduled_activities_linked_batch_id",
        "scheduled_activities",
        ["linked_batch_id"],
        unique=False,
        postgresql_where=sa.text("linked_batch_id IS NOT NULL"),
    )

    op.add_column(
        "application_settings",
        sa.Column(
            "schedule_done_records_journal",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
    )
    op.add_column(
        "application_settings",
        sa.Column(
            "growing_season_months",
            postgresql.ARRAY(sa.SmallInteger()),
            nullable=False,
            server_default=sa.text("'{3,4,5,6,7,8,9,10}'"),
        ),
    )
    op.create_check_constraint(
        "ck_application_settings_growing_season_months",
        "application_settings",
        "array_position(growing_season_months, NULL) IS NULL "
        "AND cardinality(growing_season_months) BETWEEN 1 AND 12 "
        "AND growing_season_months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]",
    )


def downgrade() -> None:
    op.execute("LOCK TABLE schedule_routines, scheduled_activities IN ACCESS EXCLUSIVE MODE")
    op.execute(
        """DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM schedule_routines) THEN
                RAISE EXCEPTION 'Retained schedule routines prevent downgrade';
            END IF;
            IF EXISTS (
                SELECT 1 FROM scheduled_activities
                WHERE activity_kind IN ('prune', 'treat')
                   OR routine_id IS NOT NULL
                   OR linked_batch_id IS NOT NULL
            ) THEN
                RAISE EXCEPTION 'Retained SCHEDULE-003 activities prevent downgrade';
            END IF;
        END $$"""
    )

    op.drop_constraint(
        "ck_application_settings_growing_season_months", "application_settings", type_="check"
    )
    op.drop_column("application_settings", "growing_season_months")
    op.drop_column("application_settings", "schedule_done_records_journal")

    op.drop_index("ix_scheduled_activities_linked_batch_id", table_name="scheduled_activities")
    op.drop_index("uq_scheduled_activities_routine_planned", table_name="scheduled_activities")
    op.drop_index("ix_scheduled_activities_routine_id", table_name="scheduled_activities")

    op.drop_constraint("ck_schedule_next_activity", "scheduled_activities", type_="check")
    op.drop_constraint("ck_schedule_completed_on", "scheduled_activities", type_="check")
    op.drop_constraint("ck_schedule_routine_planned_for", "scheduled_activities", type_="check")
    op.drop_constraint("ck_schedule_batch_target", "scheduled_activities", type_="check")
    op.drop_constraint("ck_schedule_transition", "scheduled_activities", type_="check")
    op.create_check_constraint(
        "ck_schedule_transition",
        "scheduled_activities",
        _OLD_TRANSITION_CHECK,
    )
    op.drop_constraint("ck_schedule_kind", "scheduled_activities", type_="check")
    op.create_check_constraint(
        "ck_schedule_kind",
        "scheduled_activities",
        "activity_kind IN (" + ", ".join(f"'{k}'" for k in _OLD_KINDS) + ")",
    )

    op.drop_column("scheduled_activities", "linked_batch_id")
    op.drop_column("scheduled_activities", "next_activity_id")
    op.drop_column("scheduled_activities", "routine_id")
    op.drop_column("scheduled_activities", "completed_on")
    op.drop_column("scheduled_activities", "planned_for")

    op.drop_index("ix_schedule_routines_state", table_name="schedule_routines")
    op.drop_table("schedule_routines")
