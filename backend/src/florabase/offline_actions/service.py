"""Accept an action recorded on a device exactly once (OFFLINE-ACTIONS-001).

The lock, the lookup, the action and its stored answer share one transaction: a device that never
saw the answer sends the same key again and gets it, without a second entry. A refusal stores
nothing, so the person can correct the cause and send again.
"""

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid7

from sqlalchemy import delete, select, text
from sqlalchemy.orm import Session

from florabase.bulk.care_schemas import BulkCarePreviewRequest, BulkCareRecordTargets
from florabase.bulk.care_service import BulkCareError, log_care_for_records
from florabase.events.model import Event
from florabase.events.service import (
    EventDomainConflictError,
    EventReferenceNotFoundError,
    create_event,
)
from florabase.moves.service import MoveConflictError, MoveNotFoundError, move_from_seen
from florabase.offline_actions.model import IDEMPOTENCY_KEY_PATTERN, OfflineAction
from florabase.offline_actions.schemas import (
    CareAction,
    GerminationAddAction,
    JournalEntryAction,
    MoveAction,
    MoveActionRecord,
    OfflineActionRequest,
    OfflineActionResponse,
    ScheduleCompleteAction,
    SkippedRecord,
    SowingCreateAction,
)
from florabase.schedule.schemas import ScheduleComplete, ScheduleEvent
from florabase.schedule.service import (
    ScheduleError,
    complete,
    lock_routine_and_activity,
    target_reference,
)
from florabase.sowings.germination_schemas import GerminationObservationWrite
from florabase.sowings.germination_service import (
    GerminationConflictError,
    add_to_observation,
    create_observation,
)
from florabase.sowings.service import (
    SowingDomainConflictError,
    SowingReferenceNotFoundError,
    create_sowing,
)

OFFLINE_ACTION_LOCK_NS = 1_330_005_059
# Longer than the 180 days a device session can live, so a key outlives any phone that holds it.
LEDGER_DAYS = 400
PRUNE_BATCH = 200
_KEY_RE = re.compile(IDEMPOTENCY_KEY_PATTERN)


@dataclass(frozen=True)
class OfflineActionError(Exception):
    status: int
    code: str
    message: str
    skipped: tuple[SkippedRecord, ...] = ()
    records: tuple[MoveActionRecord, ...] = ()
    extra: tuple[tuple[str, object], ...] = ()


def validate_key(raw_key: str | None) -> str:
    if raw_key is None or not _KEY_RE.fullmatch(raw_key):
        raise OfflineActionError(
            422,
            "invalid_idempotency_key",
            "Idempotency-Key header must be 16-128 ASCII [A-Za-z0-9._-] characters.",
        )
    return raw_key


def _request_hash(payload: OfflineActionRequest) -> str:
    """What makes two requests the same action: not `recorded_at`, new at each press of Save."""
    canonical = json.dumps(
        payload.model_dump(mode="json", exclude={"recorded_at"}),
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _lock_and_find(database: Session, user_id: UUID, key: str) -> OfflineAction | None:
    database.execute(
        text("SELECT pg_advisory_xact_lock(:ns, hashtext(:k))"),
        {"ns": OFFLINE_ACTION_LOCK_NS, "k": f"{user_id}:{key}"},
    )
    return database.scalar(
        select(OfflineAction)
        .where(OfflineAction.user_id == user_id, OfflineAction.idempotency_key == key)
        .execution_options(populate_existing=True)
    )


def _prune_expired(database: Session, now: datetime) -> None:
    expired = list(
        database.scalars(
            select(OfflineAction.id)
            .where(OfflineAction.expires_at <= now)
            .limit(PRUNE_BATCH)
            .with_for_update(skip_locked=True)
        )
    )
    if expired:
        database.execute(delete(OfflineAction).where(OfflineAction.id.in_(expired)))


def _replayed(row: OfflineAction) -> OfflineActionResponse:
    return OfflineActionResponse.model_validate({**row.answer, "replayed": True})


def _journal_entry(
    database: Session, identifier: UUID, action: JournalEntryAction
) -> OfflineActionResponse:
    try:
        event = create_event(database, action.target_kind, action.target_id, action.event)
    except EventReferenceNotFoundError as error:
        raise OfflineActionError(
            410, "record_gone", "The record of this entry was deleted."
        ) from error
    except EventDomainConflictError as error:
        raise OfflineActionError(409, error.code, error.message) from error
    return OfflineActionResponse(
        id=identifier, type="journal_entry", outcome="applied", event_ids=[event.id]
    )


def _care(database: Session, identifier: UUID, action: CareAction) -> OfflineActionResponse:
    request = BulkCarePreviewRequest(
        targets=BulkCareRecordTargets(records=action.records),
        kind=action.kind,
        occurred_on=action.occurred_on,
        notes=action.notes,
    )
    try:
        logged = log_care_for_records(database, request)
    except BulkCareError as error:
        raise OfflineActionError(
            409,
            error.code,
            "None of these plants is active any more, so no care was logged.",
            tuple(SkippedRecord.from_row(row) for row in error.rows),
        ) from error
    skipped = [SkippedRecord.from_row(row) for row in logged.rows if row.status == "skipped"]
    return OfflineActionResponse(
        id=identifier,
        type="care",
        outcome="partly_applied" if skipped else "applied",
        event_ids=logged.event_ids,
        batch_id=logged.batch_id,
        skipped=skipped,
    )


def _schedule_complete(
    database: Session,
    identifier: UUID,
    action: ScheduleCompleteAction,
    recorded_at: datetime,
) -> OfflineActionResponse:
    try:
        _, activity = lock_routine_and_activity(
            database, action.activity_id, lock_lineage_if_repeating=True
        )
    except ScheduleError as error:
        raise OfflineActionError(
            410, "activity_gone", "The planned activity was deleted."
        ) from error
    if activity.status == "completed":
        return OfflineActionResponse(
            id=identifier,
            type="schedule_complete",
            outcome="already_done",
            event_ids=[],
            entry_not_saved=action.event is not None,
        )
    if activity.status == "cancelled":
        raise OfflineActionError(
            409, "activity_cancelled", "The planned activity was cancelled meanwhile."
        )
    if target_reference(activity) != action.seen_target:
        raise OfflineActionError(
            409,
            "activity_target_changed",
            "The planned activity is now about another record.",
        )
    event = (
        ScheduleEvent(
            kind=action.event.kind,
            occurred_on=action.event.occurred_on,
            notes=action.event.notes,
        )
        if action.event
        else None
    )
    # When omitted (beta.19 app), use the event's date or the calendar day of recorded_at
    # in the offset the device sent — never the day of synchronisation.
    day_done = (
        action.completed_on
        if action.completed_on is not None
        else (action.event.occurred_on if action.event is not None else recorded_at.date())
    )
    try:
        # A new date or title does not undo work already done, so the present version is used.
        completed = complete(
            database,
            activity.id,
            ScheduleComplete(
                expected_version=activity.version,
                completed_on=day_done,
                event=event,
            ),
        )
    except ScheduleError as error:
        raise OfflineActionError(409, error.code, error.message) from error
    event_ids: list[UUID] = []
    batch_id = getattr(completed, "linked_batch_id", None)
    if completed.linked_event_id is not None:
        event_ids = [completed.linked_event_id]
    elif batch_id is not None:
        event_ids = list(
            database.scalars(select(Event.id).where(Event.batch_id == batch_id).order_by(Event.id))
        )
    return OfflineActionResponse(
        id=identifier,
        type="schedule_complete",
        outcome="applied",
        event_ids=event_ids,
        batch_id=batch_id,
    )


def _move(
    database: Session, user_id: UUID, identifier: UUID, action: MoveAction
) -> OfflineActionResponse:
    try:
        result = move_from_seen(
            database,
            [(row.kind, row.id, row.seen_location_id) for row in action.targets],
            action.to_location_id,
            occurred_on=action.occurred_on,
            reason=action.reason,
            actor_user_id=user_id,
        )
    except MoveNotFoundError as error:
        raise OfflineActionError(410, error.code, error.message) from error
    except MoveConflictError as error:
        raise OfflineActionError(409, error.code, error.message) from error
    except (EventDomainConflictError, EventReferenceNotFoundError) as error:
        raise OfflineActionError(409, error.code, error.message) from error

    records = [
        MoveActionRecord(
            kind=row.kind,
            id=row.id,
            label=row.label,
            status=row.status,
            current_location_id=row.current_location_id,
            current_location=row.current_location,
        )
        for row in result.rows
    ]
    if result.batch_id is None:
        if all(row.status == "already_there" for row in records):
            return OfflineActionResponse(
                id=identifier,
                type="move",
                outcome="already_done",
                event_ids=[],
                move_records=records,
            )
        if any(row.status == "location_changed" for row in records):
            raise OfflineActionError(
                409,
                "move_conflict",
                "No records were moved because their place changed meanwhile.",
                records=tuple(records),
            )
        raise OfflineActionError(
            409,
            "nothing_to_move",
            "None of these records could be moved.",
            records=tuple(records),
        )
    has_unmoved = any(row.status in {"location_changed", "missing", "inactive"} for row in records)
    return OfflineActionResponse(
        id=identifier,
        type="move",
        outcome="partly_applied" if has_unmoved else "applied",
        event_ids=result.event_ids,
        batch_id=result.batch_id,
        move_records=records,
    )


def _sowing_create(
    database: Session, identifier: UUID, action: SowingCreateAction
) -> OfflineActionResponse:
    try:
        sowing = create_sowing(database, action.sowing)
    except SowingReferenceNotFoundError as error:
        if error.code == "seed_lot_not_found":
            raise OfflineActionError(410, "seed_lot_gone", "The seed lot was deleted.") from error
        if error.code == "location_not_found":
            raise OfflineActionError(
                410, "location_gone", "The selected location was deleted."
            ) from error
        raise OfflineActionError(410, error.code, error.message) from error
    except SowingDomainConflictError as error:
        raise OfflineActionError(409, error.code, error.message) from error
    return OfflineActionResponse(
        id=identifier,
        type="sowing_create",
        outcome="applied",
        event_ids=[],
        sowing_id=sowing.id,
    )


def _germination_add(
    database: Session, identifier: UUID, action: GerminationAddAction
) -> OfflineActionResponse:
    write = GerminationObservationWrite(
        observed_on=action.observed_on,
        newly_germinated_count=action.newly_germinated_count,
    )
    try:
        if action.expected_existing_count is None:
            observation = create_observation(database, action.sowing_id, write)
        else:
            observation = add_to_observation(
                database,
                action.sowing_id,
                write,
                expected_existing_count=action.expected_existing_count,
            )
    except GerminationConflictError as error:
        extra: list[tuple[str, object]] = []
        if error.code in {"observation_date_exists", "observation_changed"}:
            extra.append(
                (
                    "existing_observation_id",
                    str(error.existing_observation_id)
                    if error.existing_observation_id is not None
                    else None,
                )
            )
            extra.append(("existing_count", error.existing_count))
            if error.observed_on is not None:
                extra.append(("observed_on", error.observed_on.isoformat()))
        if error.sowing_date is not None:
            extra.append(("sowing_date", error.sowing_date.isoformat()))
        if error.exact_seed_count is not None:
            extra.append(("exact_seed_count", error.exact_seed_count))
        if error.observed_cumulative_count is not None:
            extra.append(("observed_cumulative_count", error.observed_cumulative_count))
        raise OfflineActionError(409, error.code, error.message, extra=tuple(extra)) from error
    if observation is None:
        raise OfflineActionError(410, "sowing_gone", "The sowing was deleted.")
    return OfflineActionResponse(
        id=identifier,
        type="germination_add",
        outcome="applied",
        event_ids=[],
        observation_id=observation.id,
    )


def submit(
    database: Session, user_id: UUID, raw_key: str | None, payload: OfflineActionRequest
) -> OfflineActionResponse:
    key = validate_key(raw_key)
    request_hash = _request_hash(payload)
    now = datetime.now(UTC)
    existing = _lock_and_find(database, user_id, key)
    if existing is not None:
        if existing.request_hash != request_hash:
            raise OfflineActionError(
                409,
                "idempotency_key_conflict",
                "An earlier version of this entry was already saved. Check it before saving again.",
            )
        return _replayed(existing)
    _prune_expired(database, now)

    identifier = uuid7()
    action = payload.action
    if isinstance(action, JournalEntryAction):
        answer = _journal_entry(database, identifier, action)
    elif isinstance(action, CareAction):
        answer = _care(database, identifier, action)
    elif isinstance(action, ScheduleCompleteAction):
        answer = _schedule_complete(database, identifier, action, payload.recorded_at)
    elif isinstance(action, MoveAction):
        answer = _move(database, user_id, identifier, action)
    elif isinstance(action, SowingCreateAction):
        answer = _sowing_create(database, identifier, action)
    else:
        answer = _germination_add(database, identifier, action)

    database.add(
        OfflineAction(
            id=identifier,
            user_id=user_id,
            idempotency_key=key,
            request_hash=request_hash,
            action_type=action.type,
            recorded_at=payload.recorded_at,
            answer=answer.model_dump(mode="json"),
            created_at=now,
            expires_at=now + timedelta(days=LEDGER_DAYS),
        )
    )
    database.flush()
    return answer


def find(database: Session, user_id: UUID, raw_key: str) -> OfflineActionResponse:
    """The stored answer. Waits for a request with the same key that is still being handled."""
    row = _lock_and_find(database, user_id, validate_key(raw_key))
    if row is None:
        raise OfflineActionError(404, "action_not_found", "No action was accepted with this key.")
    return _replayed(row)
