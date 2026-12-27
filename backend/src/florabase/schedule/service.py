from dataclasses import dataclass
from datetime import UTC, date, datetime
from hashlib import sha256
from typing import Any, cast
from uuid import UUID

from sqlalchemy import ColumnElement, Date, case, desc, func, or_, select
from sqlalchemy import cast as sa_cast
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity, BotanicalIdentityCommonName
from florabase.botanical_identities.schemas import BotanicalIdentityResponse
from florabase.bulk.care_schemas import (
    BulkCareEventKind,
    BulkCareLocationTargets,
    BulkCarePreviewRequest,
)
from florabase.bulk.care_service import (
    BulkCareError,
    log_care_for_location_if_any,
    undo_bulk_care,
)
from florabase.cuttings.model import PropagationAttempt, VegetativeLot
from florabase.events.model import Event
from florabase.events.schemas import EventCreate
from florabase.events.service import (
    EventDomainConflictError,
    EventReferenceNotFoundError,
    create_event,
    delete_event,
)
from florabase.lineage.service import lock_lineage_writes
from florabase.locations.model import Location
from florabase.plants.model import Plant, PlantGroup
from florabase.schedule.model import TARGETS, ScheduledActivity, ScheduleRoutine
from florabase.schedule.recurrence import (
    MAX_EXPECTED_HORIZON_DAYS,
    MAX_EXPECTED_PER_ROUTINE,
    MAX_EXPECTED_RANGE_DAYS,
    MAX_EXPECTED_TOTAL,
    RoutineCountsFrom,
    RoutineRule,
    RoutineUnit,
    expected_occurrences,
    next_occurrence,
)
from florabase.schedule.schemas import (
    ActivityKind,
    DateWindow,
    RoutineEndedReason,
    RoutineListItem,
    RoutinePage,
    RoutineResume,
    RoutineRuleWrite,
    RoutineState,
    RoutineStop,
    RoutineStopResponse,
    RoutineSummary,
    ScheduleComplete,
    ScheduleCompleteResponse,
    ScheduleExpectedOccurrence,
    ScheduleExpectedPage,
    SchedulePage,
    SchedulePostpone,
    SchedulePostponeBatch,
    ScheduleResponse,
    ScheduleStatus,
    ScheduleTarget,
    ScheduleTargetPage,
    ScheduleTargetResponse,
    ScheduleUpdate,
    ScheduleWrite,
    TargetKind,
)
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import PartialDate
from florabase.sowings.model import Sowing

TargetRecord = (
    BotanicalIdentity
    | SeedLot
    | Sowing
    | Plant
    | PlantGroup
    | Location
    | PropagationAttempt
    | VegetativeLot
)

MODELS: dict[
    str,
    type[BotanicalIdentity]
    | type[SeedLot]
    | type[Sowing]
    | type[Plant]
    | type[PlantGroup]
    | type[Location]
    | type[VegetativeLot]
    | type[PropagationAttempt],
] = {
    "botanical_identity": BotanicalIdentity,
    "seed_lot": SeedLot,
    "sowing": Sowing,
    "plant": Plant,
    "plant_group": PlantGroup,
    "location": Location,
    "vegetative_lot": VegetativeLot,
    "propagation_attempt": PropagationAttempt,
}
EVENT_KINDS: dict[str, set[str]] = {
    "repot": {"repotting"},
    "water": {"watering"},
    "fertilize": {"feeding"},
    "prune": {"pruning"},
    "treat": {"treatment"},
    "move": {"movement"},
    "inspect": {"observation"},
    "follow_up": {"observation", "other"},
}
LOCATION_CARE_EVENT_KINDS: dict[str, BulkCareEventKind] = {
    "water": "watering",
    "fertilize": "feeding",
    "prune": "pruning",
    "treat": "treatment",
}


@dataclass
class ScheduleError(Exception):
    code: str
    message: str
    status: int = 409


@dataclass(frozen=True)
class CompleteOutcome:
    activity: ScheduledActivity
    next_activity: ScheduledActivity | None = None
    logged_event_count: int = 0
    location_empty: bool = False
    routine_ended_reason: RoutineEndedReason | None = None


@dataclass(frozen=True)
class StopRoutineOutcome:
    routine: ScheduleRoutine | None = None
    kept_activity: ScheduledActivity | None = None


def target_reference(activity: ScheduledActivity) -> ScheduleTarget | None:
    for kind in TARGETS:
        identifier = getattr(activity, f"{kind}_id")
        if identifier is not None:
            return ScheduleTarget(kind=cast(TargetKind, kind), id=identifier)
    return None


def _lifecycle(record: TargetRecord) -> str | None:
    if isinstance(record, Location):
        return "retired" if record.retired_at is not None else "active"
    if isinstance(record, BotanicalIdentity):
        return "retired" if record.merged_into_id is not None else "active"
    return cast(str | None, getattr(record, "lifecycle", None))


def _target_response(kind: str, record: TargetRecord) -> ScheduleTargetResponse:
    if isinstance(record, BotanicalIdentity):
        label = BotanicalIdentityResponse.from_model(record).display_label
    elif isinstance(record, Location):
        label = record.name
    else:
        label = getattr(record, "label", None) or f"{kind.replace('_', ' ').title()} {record.id}"
    return ScheduleTargetResponse(
        kind=cast(TargetKind, kind),
        id=record.id,
        label=label,
        lifecycle=_lifecycle(record),
        scientific_name=record.scientific_name if isinstance(record, BotanicalIdentity) else None,
        cultivar_name=record.cultivar_name if isinstance(record, BotanicalIdentity) else None,
    )


def _routine_summary(routine: ScheduleRoutine) -> RoutineSummary:
    return RoutineSummary(
        id=routine.id,
        every=routine.every,
        unit=cast(RoutineUnit, routine.unit),
        counts_from=cast(RoutineCountsFrom, routine.counts_from),
        months=list(routine.months) if routine.months is not None else None,
        ends_on=routine.ends_on,
        anchor_day=routine.anchor_day,
        state=cast(RoutineState, routine.state),
        version=routine.version,
    )


def require_target(
    database: Session, target: ScheduleTarget, *, lock: bool = False
) -> TargetRecord:
    model = MODELS[target.kind]
    statement = select(model).where(model.id == target.id).execution_options(populate_existing=True)
    if lock:
        statement = statement.with_for_update(read=(model is BotanicalIdentity))
    record = database.scalar(statement)
    if record is None or (
        isinstance(record, BotanicalIdentity) and record.merged_into_id is not None
    ):
        raise ScheduleError(
            "schedule_target_missing", "The selected collection record no longer exists", 404
        )
    return cast(TargetRecord, record)


def _batch_targets(
    database: Session, activities: list[ScheduledActivity]
) -> dict[tuple[str, UUID], ScheduleTargetResponse]:
    targets: dict[tuple[str, UUID], ScheduleTargetResponse] = {}
    for kind, model in MODELS.items():
        identifiers = {getattr(item, f"{kind}_id") for item in activities} - {None}
        if identifiers:
            for record in database.scalars(select(model).where(model.id.in_(identifiers))):
                target = cast(TargetRecord, record)
                targets[kind, target.id] = _target_response(kind, target)
    return targets


def _batch_routines(
    database: Session, activities: list[ScheduledActivity]
) -> dict[UUID, RoutineSummary]:
    routine_ids = {item.routine_id for item in activities if item.routine_id is not None}
    if not routine_ids:
        return {}
    rows = database.scalars(select(ScheduleRoutine).where(ScheduleRoutine.id.in_(routine_ids)))
    return {row.id: _routine_summary(row) for row in rows}


def responses(
    database: Session, activities: list[ScheduledActivity], today: date
) -> list[ScheduleResponse]:
    # At most one query per target kind + one for routines regardless of page size.
    targets = _batch_targets(database, activities)
    routines = _batch_routines(database, activities)
    result = []
    for activity in activities:
        ref = target_reference(activity)
        result.append(
            ScheduleResponse(
                id=activity.id,
                activity_kind=cast(ActivityKind, activity.activity_kind),
                title=activity.title,
                due_on=activity.due_on,
                planned_for=activity.planned_for,
                completed_on=activity.completed_on,
                notes=activity.notes,
                target=targets[(ref.kind, ref.id)] if ref else None,
                status=cast(ScheduleStatus, activity.status),
                version=activity.version,
                overdue=activity.status == "planned" and activity.due_on < today,
                linked_event_id=activity.linked_event_id,
                linked_batch_id=activity.linked_batch_id,
                next_activity_id=activity.next_activity_id,
                routine=routines.get(activity.routine_id) if activity.routine_id else None,
                created_at=activity.created_at,
                updated_at=activity.updated_at,
                completed_at=activity.completed_at,
                cancelled_at=activity.cancelled_at,
            )
        )
    return result


def require_activity(
    database: Session, identifier: UUID, *, lock: bool = False
) -> ScheduledActivity:
    statement = (
        select(ScheduledActivity)
        .where(ScheduledActivity.id == identifier)
        .execution_options(populate_existing=True)
    )
    if lock:
        statement = statement.with_for_update()
    activity = database.scalar(statement)
    if activity is None:
        raise ScheduleError("schedule_not_found", "Scheduled activity not found", 404)
    return activity


def require_routine(database: Session, identifier: UUID, *, lock: bool = False) -> ScheduleRoutine:
    statement = (
        select(ScheduleRoutine)
        .where(ScheduleRoutine.id == identifier)
        .execution_options(populate_existing=True)
    )
    if lock:
        statement = statement.with_for_update()
    routine = database.scalar(statement)
    if routine is None:
        raise ScheduleError("schedule_routine_not_found", "Routine not found", 404)
    return routine


def _lock_routine_and_activity(
    database: Session, activity_id: UUID, *, lock_lineage_if_repeating: bool = False
) -> tuple[ScheduleRoutine | None, ScheduledActivity]:
    """Always lock lineage (when repeating), then routine, then activity to prevent deadlocks."""
    routine_id = database.scalar(
        select(ScheduledActivity.routine_id).where(ScheduledActivity.id == activity_id)
    )
    if lock_lineage_if_repeating and routine_id is not None:
        lock_lineage_writes(database)
    routine = require_routine(database, routine_id, lock=True) if routine_id is not None else None
    activity = require_activity(database, activity_id, lock=True)
    if activity.routine_id != routine_id:
        if lock_lineage_if_repeating and routine_id is None and activity.routine_id is not None:
            lock_lineage_writes(database)
        routine = (
            require_routine(database, activity.routine_id, lock=True)
            if activity.routine_id is not None
            else None
        )
    return routine, activity


lock_routine_and_activity = _lock_routine_and_activity


def read(database: Session, identifier: UUID, today: date) -> ScheduleResponse:
    return responses(database, [require_activity(database, identifier)], today)[0]


def _assign(database: Session, activity: ScheduledActivity, payload: ScheduleWrite) -> None:
    if payload.target:
        record = require_target(database, payload.target, lock=True)
        # Retained historical targets remain understandable and may be rescheduled or closed.
        if payload.target != target_reference(activity) and _lifecycle(record) not in {
            None,
            "active",
        }:
            raise ScheduleError(
                "schedule_target_inactive",
                "Choose a current collection record for new planned work",
            )
    for kind in TARGETS:
        setattr(
            activity,
            f"{kind}_id",
            payload.target.id if payload.target and payload.target.kind == kind else None,
        )
    activity.activity_kind = payload.activity_kind
    assert payload.title is not None
    activity.title = payload.title
    activity.due_on = payload.due_on
    activity.notes = payload.notes


def _new_routine(rule: RoutineRuleWrite, due_on: date, now: datetime) -> ScheduleRoutine:
    return ScheduleRoutine(
        every=rule.every,
        unit=rule.unit,
        counts_from=rule.counts_from,
        months=list(rule.months) if rule.months is not None else None,
        ends_on=rule.ends_on,
        anchor_day=rule.anchor_day if rule.anchor_day is not None else due_on.day,
        state="active",
        version=1,
        created_at=now,
        updated_at=now,
    )


def _update_routine_rule(
    routine: ScheduleRoutine,
    rule: RoutineRuleWrite,
    due_on: date,
    now: datetime,
    *,
    due_changed: bool,
) -> None:
    routine.every = rule.every
    routine.unit = rule.unit
    routine.counts_from = rule.counts_from
    routine.months = list(rule.months) if rule.months is not None else None
    routine.ends_on = rule.ends_on
    if rule.anchor_day is not None:
        routine.anchor_day = rule.anchor_day
    elif due_changed:
        routine.anchor_day = due_on.day
    routine.version += 1
    routine.updated_at = now


def create(database: Session, payload: ScheduleWrite) -> ScheduledActivity:
    if payload.target is not None:
        lock_lineage_writes(database)
    now = datetime.now(UTC)
    activity = ScheduledActivity(created_at=now, updated_at=now)
    _assign(database, activity, payload)
    if payload.routine is not None:
        routine = _new_routine(payload.routine, payload.due_on, now)
        database.add(routine)
        database.flush()
        activity.routine_id = routine.id
        activity.planned_for = payload.due_on
    database.add(activity)
    database.flush()
    return activity


def _planned(activity: ScheduledActivity, version: int) -> None:
    if activity.version != version or activity.status != "planned":
        raise ScheduleError(
            "schedule_stale", "This activity changed. Reload it before trying again"
        )


def _changed(activity: ScheduledActivity, *, now: datetime | None = None) -> None:
    activity.version += 1
    activity.updated_at = now or datetime.now(UTC)


def update(database: Session, identifier: UUID, payload: ScheduleUpdate) -> ScheduledActivity:
    lock_lineage_writes(database)
    routine, activity = _lock_routine_and_activity(database, identifier)
    _planned(activity, payload.expected_version)
    now = datetime.now(UTC)
    due_changed = payload.due_on != activity.due_on
    _assign(database, activity, payload)
    if "routine" in payload.model_fields_set:
        if payload.routine is not None:
            if routine is not None:
                _update_routine_rule(
                    routine, payload.routine, payload.due_on, now, due_changed=due_changed
                )
                if due_changed or activity.planned_for is None:
                    activity.planned_for = payload.due_on
            else:
                routine = _new_routine(payload.routine, payload.due_on, now)
                database.add(routine)
                database.flush()
                activity.routine_id = routine.id
                activity.planned_for = payload.due_on
        elif routine is not None:
            # Switching a routine's open activity to "Once" keeps the activity standalone.
            # Delete the routine if no other activities remain, else end it to preserve history.
            activity.routine_id = None
            activity.planned_for = None
            database.flush()
            if not _delete_if_orphan_routine(database, routine):
                routine.state = "ended"
                routine.version += 1
                routine.updated_at = now
    elif routine is not None and due_changed:
        # Omitted routine keeps the rule intact; update rhythm only when due_on changed.
        activity.planned_for = payload.due_on
        routine.anchor_day = payload.due_on.day
        routine.version += 1
        routine.updated_at = now
    _changed(activity, now=now)
    database.flush()
    return activity


def postpone(database: Session, identifier: UUID, payload: SchedulePostpone) -> ScheduledActivity:
    activity = require_activity(database, identifier, lock=True)
    _planned(activity, payload.expected_version)
    activity.due_on = payload.due_on
    _changed(activity)
    database.flush()
    return activity


def postpone_late(database: Session, payload: SchedulePostponeBatch) -> list[ScheduledActivity]:
    expected_versions = {item.id: item.expected_version for item in payload.items}
    ordered_ids = sorted(expected_versions)
    rows = list(
        database.scalars(
            select(ScheduledActivity)
            .where(ScheduledActivity.id.in_(ordered_ids))
            .order_by(ScheduledActivity.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )
    by_id = {row.id: row for row in rows}
    if len(by_id) != len(ordered_ids):
        raise ScheduleError(
            "schedule_stale",
            "One or more activities changed or no longer exist. Reload and try again",
        )
    for activity_id in ordered_ids:
        _planned(by_id[activity_id], expected_versions[activity_id])
    now = datetime.now(UTC)
    for activity_id in ordered_ids:
        activity = by_id[activity_id]
        activity.due_on = payload.due_on
        _changed(activity, now=now)
    database.flush()
    return [by_id[item.id] for item in payload.items]


def cancel(database: Session, identifier: UUID, version: int) -> ScheduledActivity:
    routine, activity = _lock_routine_and_activity(database, identifier)
    if activity.status == "cancelled" and activity.version == version + 1:
        return activity
    _planned(activity, version)
    if routine is not None:
        raise ScheduleError(
            "schedule_routine_cancel_requires_choice",
            "This activity belongs to a routine. Skip this time or stop repeating instead",
        )
    activity.status = "cancelled"
    activity.cancelled_at = datetime.now(UTC)
    _changed(activity)
    database.flush()
    return activity


def _spawn_next_for_routine(
    database: Session,
    routine: ScheduleRoutine,
    closed_activity: ScheduledActivity,
    *,
    done_on: date,
    now: datetime,
) -> tuple[ScheduledActivity | None, RoutineEndedReason | None]:
    ref = target_reference(closed_activity)
    if ref is not None:
        record = database.get(MODELS[ref.kind], ref.id)
        if record is None or _lifecycle(cast(TargetRecord, record)) not in {None, "active"}:
            routine.state = "ended"
            routine.version += 1
            routine.updated_at = now
            database.flush()
            return None, "target_inactive"

    next_date = next_occurrence(
        every=routine.every,
        unit=cast(RoutineUnit, routine.unit),
        counts_from=cast(RoutineCountsFrom, routine.counts_from),
        months=routine.months,
        ends_on=routine.ends_on,
        anchor_day=routine.anchor_day,
        planned_for=closed_activity.planned_for or closed_activity.due_on,
        done_on=done_on,
    )
    if next_date is None:
        routine.state = "ended"
        routine.version += 1
        routine.updated_at = now
        database.flush()
        reason: RoutineEndedReason = (
            "ends_on_reached" if routine.ends_on is not None else "max_date_reached"
        )
        return None, reason

    next_act = ScheduledActivity(
        activity_kind=closed_activity.activity_kind,
        title=closed_activity.title,
        due_on=next_date,
        planned_for=next_date,
        notes=closed_activity.notes,
        status="planned",
        version=1,
        routine_id=routine.id,
        created_at=now,
        updated_at=now,
    )
    for kind in TARGETS:
        setattr(next_act, f"{kind}_id", getattr(closed_activity, f"{kind}_id"))
    database.add(next_act)
    database.flush()
    return next_act, None


def skip_with_outcome(
    database: Session, identifier: UUID, version: int, *, today: date
) -> CompleteOutcome:
    routine, activity = _lock_routine_and_activity(
        database, identifier, lock_lineage_if_repeating=True
    )
    if routine is None:
        raise ScheduleError(
            "schedule_not_recurring", "Only activities belonging to a routine can be skipped"
        )
    if activity.status == "cancelled" and activity.version == version + 1:
        next_act = (
            database.get(ScheduledActivity, activity.next_activity_id)
            if activity.next_activity_id
            else None
        )
        reason: RoutineEndedReason | None = None
        if next_act is None and routine.state == "ended":
            ref = target_reference(activity)
            if ref is not None:
                rec = database.get(MODELS[ref.kind], ref.id)
                if rec is None or _lifecycle(cast(TargetRecord, rec)) not in {None, "active"}:
                    reason = "target_inactive"
            if reason is None:
                reason = "ends_on_reached" if routine.ends_on is not None else "max_date_reached"
        return CompleteOutcome(
            activity=activity, next_activity=next_act, routine_ended_reason=reason
        )
    _planned(activity, version)
    if routine.state != "active":
        raise ScheduleError("schedule_stale", "This routine is no longer active")
    now = datetime.now(UTC)
    activity.status = "cancelled"
    activity.cancelled_at = now
    _changed(activity, now=now)
    database.flush()
    next_act, ended_reason = _spawn_next_for_routine(
        database, routine, activity, done_on=max(today, activity.due_on), now=now
    )
    if next_act is not None:
        activity.next_activity_id = next_act.id
        database.flush()
    return CompleteOutcome(
        activity=activity,
        next_activity=next_act,
        routine_ended_reason=ended_reason,
    )


def _reconstruct_complete_outcome(
    database: Session,
    activity: ScheduledActivity,
    routine: ScheduleRoutine | None,
    payload: ScheduleComplete,
) -> CompleteOutcome:
    next_act = (
        database.get(ScheduledActivity, activity.next_activity_id)
        if activity.next_activity_id
        else None
    )
    logged_count = 0
    location_empty = False
    if activity.linked_event_id is not None:
        logged_count = 1
    elif activity.linked_batch_id is not None:
        logged_count = int(
            database.scalar(
                select(func.count())
                .select_from(Event)
                .where(Event.batch_id == activity.linked_batch_id)
            )
            or 0
        )
    elif payload.event is not None and activity.location_id is not None:
        location_empty = True

    ended_reason: RoutineEndedReason | None = None
    if routine is not None and next_act is None and routine.state == "ended":
        ref = target_reference(activity)
        if ref is not None:
            rec = database.get(MODELS[ref.kind], ref.id)
            if rec is None or _lifecycle(cast(TargetRecord, rec)) not in {None, "active"}:
                ended_reason = "target_inactive"
        if ended_reason is None:
            ended_reason = "ends_on_reached" if routine.ends_on is not None else "max_date_reached"
    return CompleteOutcome(
        activity=activity,
        next_activity=next_act,
        logged_event_count=logged_count,
        location_empty=location_empty,
        routine_ended_reason=ended_reason,
    )


def completion_fingerprint(payload: ScheduleComplete) -> str:
    # Keep beta.19 fingerprints identical when completed_on is omitted so retries still match.
    exclude = {"completed_on"} if payload.completed_on is None else None
    return sha256(payload.model_dump_json(exclude=exclude).encode()).hexdigest()


def complete_with_outcome(
    database: Session,
    identifier: UUID,
    payload: ScheduleComplete,
    *,
    today: date | None = None,
) -> CompleteOutcome:
    routine, activity = _lock_routine_and_activity(
        database, identifier, lock_lineage_if_repeating=True
    )
    fingerprint = completion_fingerprint(payload)
    if activity.status == "completed" and activity.completion_fingerprint == fingerprint:
        return _reconstruct_complete_outcome(database, activity, routine, payload)
    _planned(activity, payload.expected_version)

    if (
        payload.completed_on is not None
        and payload.event is not None
        and payload.completed_on != payload.event.occurred_on
    ):
        raise ScheduleError(
            "schedule_completed_on_mismatch",
            "The completion day and the Journal entry date must match",
            422,
        )

    explicit_done = (
        payload.completed_on or (payload.event.occurred_on if payload.event else None) or today
    )
    day_done = explicit_done or datetime.now(UTC).date()
    logged_event_count = 0
    location_empty = False

    if payload.event:
        ref = target_reference(activity)
        if (
            ref is not None
            and ref.kind in {"plant", "plant_group"}
            and payload.event.kind in EVENT_KINDS.get(activity.activity_kind, set())
        ):
            record = require_target(database, ref, lock=True)
            if _lifecycle(record) != "active":
                raise ScheduleError(
                    "schedule_target_inactive",
                    "Recording this activity requires a current Plant or Plant group",
                )
            actual = payload.event.occurred_on
            event_payload = EventCreate(
                kind=payload.event.kind,
                occurred_on=PartialDate(
                    precision="day", year=actual.year, month=actual.month, day=actual.day
                ),
                destination_location_id=payload.event.destination_location_id,
                notes=payload.event.notes,
            )
            try:
                event = create_event(database, ref.kind, ref.id, event_payload)
            except (EventDomainConflictError, EventReferenceNotFoundError) as error:
                raise ScheduleError(error.code, error.message) from error
            activity.linked_event_id = event.id
            logged_event_count = 1
        elif (
            ref is not None
            and ref.kind == "location"
            and activity.activity_kind in LOCATION_CARE_EVENT_KINDS
            and payload.event.kind == LOCATION_CARE_EVENT_KINDS[activity.activity_kind]
        ):
            record = require_target(database, ref, lock=True)
            if _lifecycle(record) != "active":
                raise ScheduleError(
                    "schedule_target_inactive",
                    "Recording care for a location requires an active Location",
                )
            actual = payload.event.occurred_on
            bulk_request = BulkCarePreviewRequest(
                targets=BulkCareLocationTargets(location_id=ref.id, include_sublocations=True),
                kind=LOCATION_CARE_EVENT_KINDS[activity.activity_kind],
                occurred_on=PartialDate(
                    precision="day", year=actual.year, month=actual.month, day=actual.day
                ),
                notes=payload.event.notes,
            )
            try:
                logged = log_care_for_location_if_any(database, bulk_request)
            except BulkCareError as error:
                raise ScheduleError("schedule_location_too_many_targets", error.message) from error
            if logged is None:
                location_empty = True
            else:
                activity.linked_batch_id = logged.batch_id
                logged_event_count = len(logged.event_ids)
        else:
            raise ScheduleError(
                "schedule_event_incompatible",
                (
                    "This activity cannot record that Event. Complete without an Event or use "
                    "the existing Journal workflow"
                ),
            )

    now = datetime.now(UTC)
    activity.status = "completed"
    activity.completed_at = now
    activity.completed_on = explicit_done
    activity.completion_fingerprint = fingerprint
    _changed(activity, now=now)
    database.flush()

    next_act: ScheduledActivity | None = None
    ended_reason: RoutineEndedReason | None = None
    if routine is not None and routine.state == "active":
        next_act, ended_reason = _spawn_next_for_routine(
            database, routine, activity, done_on=day_done, now=now
        )
        if next_act is not None:
            activity.next_activity_id = next_act.id
            database.flush()

    return CompleteOutcome(
        activity=activity,
        next_activity=next_act,
        logged_event_count=logged_event_count,
        location_empty=location_empty,
        routine_ended_reason=ended_reason,
    )


def complete(
    database: Session,
    identifier: UUID,
    payload: ScheduleComplete,
    *,
    today: date | None = None,
) -> ScheduledActivity:
    return complete_with_outcome(database, identifier, payload, today=today).activity


def complete_response(
    database: Session, outcome: CompleteOutcome, today: date
) -> ScheduleCompleteResponse:
    items = [outcome.activity] + ([outcome.next_activity] if outcome.next_activity else [])
    rendered = responses(database, items, today)
    base = rendered[0]
    next_rendered = rendered[1] if len(rendered) > 1 else None
    return ScheduleCompleteResponse(
        **base.model_dump(),
        next_activity=next_rendered,
        logged_event_count=outcome.logged_event_count,
        location_empty=outcome.location_empty,
        routine_ended_reason=outcome.routine_ended_reason,
    )


def undo_complete(database: Session, identifier: UUID, expected_version: int) -> ScheduledActivity:
    routine, activity = _lock_routine_and_activity(database, identifier)
    if activity.status != "completed" or activity.version != expected_version:
        raise ScheduleError(
            "schedule_stale", "This activity changed. Reload it before trying again"
        )

    next_act: ScheduledActivity | None = None
    if activity.next_activity_id is not None:
        next_act = database.scalar(
            select(ScheduledActivity)
            .where(ScheduledActivity.id == activity.next_activity_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if (
            next_act is None
            or next_act.status != "planned"
            or next_act.version != 1
            or next_act.routine_id != activity.routine_id
        ):
            raise ScheduleError(
                "schedule_undo_next_changed",
                "Cannot undo because the next scheduled activity was already changed or closed",
            )
    elif routine is not None:
        if routine.state == "paused" or (
            routine.state == "ended"
            and activity.completed_at is not None
            and routine.updated_at > activity.completed_at
        ):
            raise ScheduleError(
                "schedule_undo_routine_changed",
                "Cannot undo because the routine was changed after completion",
            )
        other_planned = database.scalar(
            select(ScheduledActivity.id).where(
                ScheduledActivity.routine_id == routine.id,
                ScheduledActivity.status == "planned",
            )
        )
        if other_planned is not None:
            raise ScheduleError(
                "schedule_undo_routine_changed",
                "Cannot undo because the routine already has another planned activity",
            )

    now = datetime.now(UTC)
    try:
        with database.begin_nested():
            if activity.linked_event_id is not None:
                event = database.scalar(
                    select(Event)
                    .where(Event.id == activity.linked_event_id)
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
                if event is None:
                    raise ScheduleError(
                        "schedule_undo_event_missing",
                        "Cannot undo because the linked Journal entry no longer exists",
                    )
                if event.kind == "movement":
                    raise ScheduleError(
                        "schedule_undo_movement_unsupported",
                        "Cannot undo a completed movement automatically. "
                        "Move the plant back if needed",
                    )
                if event.updated_at != event.created_at:
                    raise ScheduleError(
                        "schedule_undo_event_edited",
                        "Cannot undo because the linked Journal entry was edited",
                    )
                activity.linked_event_id = None
                database.flush()
                try:
                    delete_event(database, event)
                except EventDomainConflictError as error:
                    raise ScheduleError(f"schedule_undo_{error.code}", error.message) from error
            elif activity.linked_batch_id is not None:
                try:
                    batch_result = undo_bulk_care(database, activity.linked_batch_id)
                except BulkCareError as error:
                    if error.code != "batch_not_found":
                        raise ScheduleError("schedule_undo_batch_blocked", error.message) from error
                else:
                    if batch_result.kept_count > 0:
                        raise ScheduleError(
                            "schedule_undo_batch_blocked",
                            "Cannot undo because one or more Journal entries from this completion "
                            "were edited, have photos, or are used elsewhere",
                        )
                activity.linked_batch_id = None

            if next_act is not None:
                activity.next_activity_id = None
                database.flush()
                database.delete(next_act)
                database.flush()
            elif routine is not None and routine.state == "ended":
                routine.state = "active"
                routine.version += 1
                routine.updated_at = now

            activity.status = "planned"
            activity.completed_at = None
            activity.completed_on = None
            activity.completion_fingerprint = None
            activity.linked_event_id = None
            activity.linked_batch_id = None
            activity.next_activity_id = None
            _changed(activity, now=now)
            database.flush()
    except ScheduleError:
        database.expire_all()
        raise

    return activity


def _latest_activity_for_routine(database: Session, routine_id: UUID) -> ScheduledActivity | None:
    return database.scalar(
        select(ScheduledActivity)
        .where(ScheduledActivity.routine_id == routine_id)
        .order_by(desc(ScheduledActivity.created_at), desc(ScheduledActivity.id))
        .limit(1)
    )


def _open_activity_for_routine(
    database: Session, routine_id: UUID, *, lock: bool = False
) -> ScheduledActivity | None:
    stmt = (
        select(ScheduledActivity)
        .where(
            ScheduledActivity.routine_id == routine_id,
            ScheduledActivity.status == "planned",
        )
        .execution_options(populate_existing=True)
    )
    if lock:
        stmt = stmt.with_for_update()
    return database.scalar(stmt)


def pause_routine(database: Session, routine_id: UUID, expected_version: int) -> ScheduleRoutine:
    routine = require_routine(database, routine_id, lock=True)
    if routine.state == "paused" and routine.version == expected_version + 1:
        return routine
    if routine.version != expected_version or routine.state != "active":
        raise ScheduleError(
            "schedule_routine_stale", "This routine changed. Reload it before trying again"
        )
    now = datetime.now(UTC)
    open_act = _open_activity_for_routine(database, routine.id, lock=True)
    if open_act is not None:
        open_act.status = "cancelled"
        open_act.cancelled_at = now
        _changed(open_act, now=now)
    routine.state = "paused"
    routine.version += 1
    routine.updated_at = now
    database.flush()
    return routine


def resume_routine(database: Session, routine_id: UUID, payload: RoutineResume) -> ScheduleRoutine:
    lock_lineage_writes(database)
    routine = require_routine(database, routine_id, lock=True)
    if routine.version != payload.expected_version or routine.state != "paused":
        raise ScheduleError(
            "schedule_routine_stale", "This routine changed. Reload it before trying again"
        )
    if routine.ends_on is not None and payload.next_due_on > routine.ends_on:
        raise ScheduleError(
            "schedule_routine_ends_before_due",
            "The next date cannot be after the routine's end date",
            422,
        )
    latest = _latest_activity_for_routine(database, routine.id)
    if latest is None:
        raise ScheduleError("schedule_routine_not_found", "Routine has no activity template", 404)
    ref = target_reference(latest)
    if ref is not None:
        record = require_target(database, ref, lock=True)
        if _lifecycle(record) not in {None, "active"}:
            raise ScheduleError(
                "schedule_target_inactive",
                "Cannot resume this routine because its collection record is no longer active",
            )
    now = datetime.now(UTC)
    next_act = ScheduledActivity(
        activity_kind=latest.activity_kind,
        title=latest.title,
        due_on=payload.next_due_on,
        planned_for=payload.next_due_on,
        notes=latest.notes,
        status="planned",
        version=1,
        routine_id=routine.id,
        created_at=now,
        updated_at=now,
    )
    for kind in TARGETS:
        setattr(next_act, f"{kind}_id", getattr(latest, f"{kind}_id"))
    database.add(next_act)
    routine.state = "active"
    routine.anchor_day = (
        payload.anchor_day if payload.anchor_day is not None else payload.next_due_on.day
    )
    routine.version += 1
    routine.updated_at = now
    database.flush()
    return routine


def _delete_if_orphan_routine(database: Session, routine: ScheduleRoutine) -> bool:
    remaining = database.scalar(
        select(func.count())
        .select_from(ScheduledActivity)
        .where(ScheduledActivity.routine_id == routine.id)
    )
    if not remaining:
        database.delete(routine)
        database.flush()
        return True
    return False


def stop_routine(database: Session, routine_id: UUID, payload: RoutineStop) -> StopRoutineOutcome:
    routine = require_routine(database, routine_id, lock=True)
    if routine.state == "ended" and routine.version == payload.expected_version + 1:
        return StopRoutineOutcome(routine=routine, kept_activity=None)
    if routine.version != payload.expected_version or routine.state == "ended":
        raise ScheduleError(
            "schedule_routine_stale", "This routine changed. Reload it before trying again"
        )
    now = datetime.now(UTC)
    open_act = _open_activity_for_routine(database, routine.id, lock=True)
    kept: ScheduledActivity | None = None
    if open_act is not None:
        if payload.keep_open_activity:
            open_act.routine_id = None
            open_act.planned_for = None
            _changed(open_act, now=now)
            kept = open_act
        else:
            open_act.status = "cancelled"
            open_act.cancelled_at = now
            _changed(open_act, now=now)
    database.flush()
    if payload.keep_open_activity and _delete_if_orphan_routine(database, routine):
        return StopRoutineOutcome(routine=None, kept_activity=kept)
    routine.state = "ended"
    routine.version += 1
    routine.updated_at = now
    database.flush()
    return StopRoutineOutcome(routine=routine, kept_activity=kept)


def stop_routine_response(
    database: Session, outcome: StopRoutineOutcome, today: date
) -> RoutineStopResponse:
    routine_item = (
        _render_routines(database, [outcome.routine], today)[0]
        if outcome.routine is not None
        else None
    )
    kept_item = (
        responses(database, [outcome.kept_activity], today)[0]
        if outcome.kept_activity is not None
        else None
    )
    return RoutineStopResponse(routine=routine_item, kept_activity=kept_item)


def _render_routines(
    database: Session, routines: list[ScheduleRoutine], today: date
) -> list[RoutineListItem]:
    if not routines:
        return []
    routine_ids = [r.id for r in routines]
    done_day_expr = func.coalesce(
        ScheduledActivity.completed_on,
        sa_cast(func.timezone("UTC", ScheduledActivity.completed_at), Date),
    )
    stats_rows = database.execute(
        select(
            ScheduledActivity.routine_id,
            func.count().label("completed_count"),
            func.max(done_day_expr).label("last_done_on"),
        )
        .where(
            ScheduledActivity.routine_id.in_(routine_ids),
            ScheduledActivity.status == "completed",
        )
        .group_by(ScheduledActivity.routine_id)
    ).all()
    last_done_by_routine: dict[UUID, date] = {}
    completed_count_by_routine: dict[UUID, int] = dict.fromkeys(routine_ids, 0)
    for rid, count_val, last_done in stats_rows:
        if rid is None:
            continue
        completed_count_by_routine[rid] = int(count_val or 0)
        if last_done is not None:
            last_done_by_routine[rid] = last_done

    rep_subq = (
        select(
            ScheduledActivity.id.label("rep_id"),
            func.row_number()
            .over(
                partition_by=ScheduledActivity.routine_id,
                order_by=(
                    case((ScheduledActivity.status == "planned", 0), else_=1),
                    desc(ScheduledActivity.created_at),
                    desc(ScheduledActivity.id),
                ),
            )
            .label("rn"),
        )
        .where(ScheduledActivity.routine_id.in_(routine_ids))
        .subquery()
    )
    rep_acts = list(
        database.scalars(
            select(ScheduledActivity)
            .join(rep_subq, rep_subq.c.rep_id == ScheduledActivity.id)
            .where(rep_subq.c.rn == 1)
        )
    )
    rep_by_routine = {act.routine_id: act for act in rep_acts if act.routine_id is not None}
    open_acts = [act for act in rep_acts if act.status == "planned"]
    targets = _batch_targets(database, rep_acts)
    open_rendered = {resp.id: resp for resp in responses(database, open_acts, today)}

    items: list[RoutineListItem] = []
    for routine in routines:
        rep = rep_by_routine.get(routine.id)
        if rep is None:
            continue
        ref = target_reference(rep)
        open_act = rep if rep.status == "planned" else None
        items.append(
            RoutineListItem(
                id=routine.id,
                every=routine.every,
                unit=cast(RoutineUnit, routine.unit),
                counts_from=cast(RoutineCountsFrom, routine.counts_from),
                months=list(routine.months) if routine.months is not None else None,
                ends_on=routine.ends_on,
                anchor_day=routine.anchor_day,
                state=cast(RoutineState, routine.state),
                version=routine.version,
                created_at=routine.created_at,
                updated_at=routine.updated_at,
                activity_kind=cast(ActivityKind, rep.activity_kind),
                title=rep.title,
                notes=rep.notes,
                target=targets[(ref.kind, ref.id)] if ref else None,
                last_done_on=last_done_by_routine.get(routine.id),
                next_activity=open_rendered.get(open_act.id) if open_act else None,
                completed_count=completed_count_by_routine.get(routine.id, 0),
            )
        )
    return items


def get_routine(database: Session, routine_id: UUID, today: date) -> RoutineListItem:
    routine = require_routine(database, routine_id)
    rendered = _render_routines(database, [routine], today)
    if not rendered:
        raise ScheduleError("schedule_routine_not_found", "Routine not found", 404)
    return rendered[0]


def list_routines(
    database: Session,
    *,
    today: date,
    state: tuple[RoutineState, ...] | None = None,
    activity_kind: tuple[ActivityKind, ...] | None = None,
    target_kind: tuple[TargetKind, ...] | None = None,
    target_id: UUID | None = None,
    q: str = "",
    offset: int = 0,
    limit: int = 50,
) -> RoutinePage:
    if target_id and (not target_kind or len(target_kind) != 1):
        raise ScheduleError(
            "schedule_target_kind_required", "Target ID requires exactly one record type", 422
        )

    # Representative activity per routine: planned activity first, else latest activity.
    rep_subq = (
        select(
            ScheduledActivity.id.label("rep_id"),
            ScheduledActivity.routine_id.label("routine_id"),
            func.row_number()
            .over(
                partition_by=ScheduledActivity.routine_id,
                order_by=(
                    case((ScheduledActivity.status == "planned", 0), else_=1),
                    desc(ScheduledActivity.created_at),
                    desc(ScheduledActivity.id),
                ),
            )
            .label("rn"),
        )
        .where(ScheduledActivity.routine_id.is_not(None))
        .subquery()
    )

    rep_act = ScheduledActivity
    criteria: list[Any] = [rep_subq.c.rn == 1]
    if state:
        criteria.append(ScheduleRoutine.state.in_(state))
    if activity_kind:
        criteria.append(rep_act.activity_kind.in_(activity_kind))
    if target_kind:
        criteria.append(
            or_(
                *(
                    getattr(rep_act, f"{kind}_id") == target_id
                    if target_id
                    else getattr(rep_act, f"{kind}_id").is_not(None)
                    for kind in target_kind
                )
            )
        )
    if q.strip():
        needle = q.strip()
        criteria.append(
            or_(
                rep_act.title.icontains(needle, autoescape=True),
                rep_act.notes.icontains(needle, autoescape=True),
                *_activity_target_matches_query(rep_act, needle),
            )
        )

    base = (
        select(ScheduleRoutine)
        .join(rep_subq, rep_subq.c.routine_id == ScheduleRoutine.id)
        .join(rep_act, rep_act.id == rep_subq.c.rep_id)
        .where(*criteria)
    )
    total = int(database.scalar(select(func.count()).select_from(base.subquery())) or 0)
    state_order = case(
        (ScheduleRoutine.state == "active", 0),
        (ScheduleRoutine.state == "paused", 1),
        else_=2,
    )
    rows = list(
        database.scalars(
            base.order_by(state_order, rep_act.due_on, ScheduleRoutine.id)
            .offset(offset)
            .limit(limit)
        )
    )
    return RoutinePage(
        items=_render_routines(database, rows, today),
        total=total,
        offset=offset,
        limit=limit,
        today=today,
    )


def list_expected(
    database: Session,
    *,
    today: date,
    due_from: date,
    due_to: date,
    activity_kind: tuple[ActivityKind, ...] | None = None,
    target_kind: tuple[TargetKind, ...] | None = None,
    target_id: UUID | None = None,
    q: str = "",
) -> ScheduleExpectedPage:
    if due_from > due_to:
        raise ScheduleError("schedule_date_range_invalid", "The due-date range is reversed", 422)
    if (due_to - due_from).days > MAX_EXPECTED_RANGE_DAYS:
        raise ScheduleError(
            "schedule_date_range_too_large",
            f"Expected dates can be queried for at most {MAX_EXPECTED_RANGE_DAYS} days at once",
            422,
        )
    max_due_from = date.fromordinal(
        min(today.toordinal() + MAX_EXPECTED_HORIZON_DAYS, date.max.toordinal())
    )
    if due_from > max_due_from:
        raise ScheduleError(
            "schedule_date_range_too_far",
            f"Expected dates can be queried at most {MAX_EXPECTED_HORIZON_DAYS} days ahead",
            422,
        )
    if target_id and (not target_kind or len(target_kind) != 1):
        raise ScheduleError(
            "schedule_target_kind_required", "Target ID requires exactly one record type", 422
        )

    model = ScheduledActivity
    criteria: list[Any] = [
        ScheduleRoutine.state == "active",
        model.status == "planned",
        model.routine_id == ScheduleRoutine.id,
    ]
    if activity_kind:
        criteria.append(model.activity_kind.in_(activity_kind))
    if target_kind:
        criteria.append(
            or_(
                *(
                    getattr(model, f"{kind}_id") == target_id
                    if target_id
                    else getattr(model, f"{kind}_id").is_not(None)
                    for kind in target_kind
                )
            )
        )
    if q.strip():
        needle = q.strip()
        criteria.append(
            or_(
                model.title.icontains(needle, autoescape=True),
                model.notes.icontains(needle, autoescape=True),
            )
        )

    pairs = list(
        database.execute(
            select(ScheduleRoutine, model)
            .where(*criteria)
            .order_by(model.due_on, ScheduleRoutine.id)
        ).all()
    )
    acts = [act for _, act in pairs]
    targets = _batch_targets(database, acts)

    occurrences: list[ScheduleExpectedOccurrence] = []
    any_capped = False
    for routine, open_act in pairs:
        rule = RoutineRule(
            every=routine.every,
            unit=cast(RoutineUnit, routine.unit),
            counts_from=cast(RoutineCountsFrom, routine.counts_from),
            months=tuple(routine.months) if routine.months is not None else None,
            ends_on=routine.ends_on,
            anchor_day=routine.anchor_day,
        )
        dates, routine_capped = expected_occurrences(
            rule=rule,
            open_due_on=open_act.due_on,
            open_planned_for=open_act.planned_for or open_act.due_on,
            today=today,
            range_from=due_from,
            range_to=due_to,
            limit=MAX_EXPECTED_PER_ROUTINE,
        )
        if routine_capped:
            any_capped = True
        ref = target_reference(open_act)
        summary = _routine_summary(routine)
        for day in dates:
            occurrences.append(
                ScheduleExpectedOccurrence(
                    routine_id=routine.id,
                    expected_on=day,
                    activity_kind=cast(ActivityKind, open_act.activity_kind),
                    title=open_act.title,
                    notes=open_act.notes,
                    target=targets[(ref.kind, ref.id)] if ref else None,
                    routine=summary,
                )
            )

    occurrences.sort(key=lambda item: (item.expected_on, item.routine_id))
    if len(occurrences) > MAX_EXPECTED_TOTAL:
        occurrences = occurrences[:MAX_EXPECTED_TOTAL]
        any_capped = True

    return ScheduleExpectedPage(items=occurrences, capped=any_capped, today=today)


def list_activities(
    database: Session,
    *,
    today: date,
    status: ScheduleStatus | tuple[ScheduleStatus, ...] = "planned",
    window: DateWindow = "all",
    activity_kind: ActivityKind | tuple[ActivityKind, ...] | None = None,
    target_kind: TargetKind | tuple[TargetKind, ...] | None = None,
    target_id: UUID | None = None,
    routine_id: UUID | None = None,
    q: str = "",
    offset: int = 0,
    limit: int = 50,
    due_from: date | None = None,
    due_to: date | None = None,
) -> SchedulePage:
    model = ScheduledActivity
    statuses = (status,) if isinstance(status, str) else status
    criteria: list[Any] = [model.status.in_(statuses)]
    if due_from and due_to and due_from > due_to:
        raise ScheduleError("schedule_date_range_invalid", "The due-date range is reversed", 422)
    if due_from:
        criteria.append(model.due_on >= due_from)
    if due_to:
        criteria.append(model.due_on <= due_to)
    if routine_id is not None:
        criteria.append(model.routine_id == routine_id)
    if activity_kind:
        kinds = (activity_kind,) if isinstance(activity_kind, str) else activity_kind
        criteria.append(model.activity_kind.in_(kinds))
    if target_kind:
        targets = (target_kind,) if isinstance(target_kind, str) else target_kind
        if target_id and len(targets) != 1:
            raise ScheduleError(
                "schedule_target_kind_required", "Target ID requires exactly one record type", 422
            )
        criteria.append(
            or_(
                *(
                    getattr(model, f"{kind}_id") == target_id
                    if target_id
                    else getattr(model, f"{kind}_id").is_not(None)
                    for kind in targets
                )
            )
        )
    elif target_id:
        raise ScheduleError(
            "schedule_target_kind_required", "Target ID requires its record type", 422
        )
    if q.strip():
        criteria.append(
            or_(
                model.title.icontains(q.strip(), autoescape=True),
                model.notes.icontains(q.strip(), autoescape=True),
            )
        )
    if window == "overdue":
        criteria.extend([model.status == "planned", model.due_on < today])
    elif window == "today":
        criteria.append(model.due_on == today)
    elif window == "next_seven_days":
        criteria.extend(
            [
                model.due_on > today,
                model.due_on <= date.fromordinal(min(today.toordinal() + 7, date.max.toordinal())),
            ]
        )
    elif window == "later":
        criteria.append(
            model.due_on > date.fromordinal(min(today.toordinal() + 7, date.max.toordinal()))
        )
    count = database.scalar(select(func.count()).select_from(model).where(*criteria)) or 0
    items = list(
        database.scalars(
            select(model)
            .where(*criteria)
            .order_by(model.due_on, model.id)
            .offset(offset)
            .limit(limit)
        )
    )
    overdue_count, today_count = database.execute(
        select(
            func.count().filter(model.due_on < today), func.count().filter(model.due_on == today)
        ).where(model.status == "planned")
    ).one()
    return SchedulePage(
        items=responses(database, items, today),
        total=count,
        offset=offset,
        limit=limit,
        today=today,
        overdue_count=overdue_count,
        today_count=today_count,
    )


def _identities_named(needle: str) -> Any:
    """Identities whose botanical name or any common name contains the text."""
    columns: tuple[Any, ...] = (
        BotanicalIdentity.scientific_name,
        BotanicalIdentity.cultivar_name,
        BotanicalIdentity.common_name,
    )
    return select(BotanicalIdentity.id).where(
        or_(
            *(column.icontains(needle, autoescape=True) for column in columns),
            BotanicalIdentity.id.in_(
                select(BotanicalIdentityCommonName.botanical_identity_id).where(
                    BotanicalIdentityCommonName.name.icontains(needle, autoescape=True)
                )
            ),
        )
    )


def _target_matches(model: Any, label: Any, needle: str) -> ColumnElement[bool]:
    """A record matches by its own label or by the names of its botanical identity."""
    own = label.icontains(needle, autoescape=True)
    if model is Location:
        return cast(ColumnElement[bool], own)
    identities = _identities_named(needle)
    if model is BotanicalIdentity:
        named = BotanicalIdentity.id.in_(identities)
    elif model is Sowing:
        named = Sowing.seed_lot_id.in_(
            select(SeedLot.id).where(SeedLot.botanical_identity_id.in_(identities))
        )
    elif model is PropagationAttempt:
        named = PropagationAttempt.vegetative_lot_id.in_(
            select(VegetativeLot.id).where(VegetativeLot.botanical_identity_id.in_(identities))
        )
    else:
        named = model.botanical_identity_id.in_(identities)
    return or_(own, named)


def _target_label_column(model: Any) -> Any:
    if model is BotanicalIdentity:
        return BotanicalIdentity.scientific_name
    if model is Location:
        return Location.name
    return model.label


def _activity_target_matches_query(activity_model: Any, needle: str) -> list[Any]:
    return [
        getattr(activity_model, f"{kind}_id").in_(
            select(model.id).where(_target_matches(model, _target_label_column(model), needle))
        )
        for kind, model in MODELS.items()
    ]


def target_choices(
    database: Session, kind: TargetKind, q: str, offset: int, limit: int
) -> ScheduleTargetPage:
    model = MODELS[kind]
    label = (
        model.scientific_name
        if model is BotanicalIdentity
        else model.name
        if model is Location
        else cast(
            type[SeedLot]
            | type[Sowing]
            | type[Plant]
            | type[PlantGroup]
            | type[VegetativeLot]
            | type[PropagationAttempt],
            model,
        ).label
    )
    criteria = [_target_matches(model, label, q.strip())] if q.strip() else []
    if model is BotanicalIdentity:
        criteria.append(BotanicalIdentity.merged_into_id.is_(None))
    count = database.scalar(select(func.count()).select_from(model).where(*criteria)) or 0
    rows = database.scalars(
        select(model)
        .where(*criteria)
        .order_by(func.lower(label).nulls_last(), model.id)
        .offset(offset)
        .limit(limit)
    )
    return ScheduleTargetPage(
        items=[_target_response(kind, cast(TargetRecord, record)) for record in rows], total=count
    )


def retained_reference_count(database: Session, kind: str, identifier: UUID) -> int:
    return int(
        database.scalar(
            select(func.count())
            .select_from(ScheduledActivity)
            .where(getattr(ScheduledActivity, f"{kind}_id") == identifier)
        )
        or 0
    )


def retained_reference(database: Session, kind: str, identifier: UUID) -> bool:
    return retained_reference_count(database, kind, identifier) > 0
