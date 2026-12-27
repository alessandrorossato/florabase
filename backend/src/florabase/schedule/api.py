from datetime import UTC, date, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.db.session import get_database_session
from florabase.schedule import service
from florabase.schedule.schemas import (
    ActivityKind,
    CalendarDay,
    DateWindow,
    RoutineListItem,
    RoutinePage,
    RoutineResume,
    RoutineState,
    RoutineStop,
    RoutineStopResponse,
    ScheduleComplete,
    ScheduleCompleteResponse,
    ScheduleExpectedPage,
    SchedulePage,
    SchedulePostpone,
    SchedulePostponeBatch,
    SchedulePostponeBatchResponse,
    ScheduleResponse,
    ScheduleStatus,
    ScheduleTarget,
    ScheduleTargetPage,
    ScheduleTargetResponse,
    ScheduleUpdate,
    ScheduleVersion,
    ScheduleWrite,
    TargetKind,
)

router = APIRouter(prefix="/schedule", tags=["schedule"])
Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]
Day = Annotated[
    CalendarDay | None,
    Query(description="Calendar day for overdue. Defaults to UTC; browser supplies its local day."),
]


def _today(day: date | None) -> date:
    return day or datetime.now(UTC).date()


def _error(error: service.ScheduleError) -> HTTPException:
    return HTTPException(
        status_code=error.status, detail={"code": error.code, "message": error.message}
    )


@router.get("", response_model=SchedulePage, operation_id="listScheduledActivities")
def list_all(
    _actor: Reader,
    database: Database,
    today: Day = None,
    status: Annotated[list[ScheduleStatus] | None, Query(max_length=3)] = None,
    window: DateWindow = "all",
    activity_kind: Annotated[list[ActivityKind] | None, Query(max_length=11)] = None,
    target_kind: Annotated[list[TargetKind] | None, Query(max_length=8)] = None,
    target_id: UUID | None = None,
    routine_id: UUID | None = None,
    q: Annotated[str, Query(max_length=200)] = "",
    offset: Annotated[int, Query(ge=0, le=100000)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    due_from: Annotated[
        CalendarDay | None, Query(description="Inclusive due-date lower bound")
    ] = None,
    due_to: Annotated[
        CalendarDay | None, Query(description="Inclusive due-date upper bound")
    ] = None,
) -> SchedulePage:
    try:
        return service.list_activities(
            database,
            today=_today(today),
            status=tuple(dict.fromkeys(status)) if status else "planned",
            window=window,
            activity_kind=tuple(dict.fromkeys(activity_kind or [])),
            target_kind=tuple(dict.fromkeys(target_kind or [])),
            target_id=target_id,
            routine_id=routine_id,
            q=q,
            offset=offset,
            limit=limit,
            due_from=due_from,
            due_to=due_to,
        )
    except service.ScheduleError as error:
        raise _error(error) from error


@router.get(
    "/expected",
    response_model=ScheduleExpectedPage,
    operation_id="listExpectedScheduleOccurrences",
)
def expected(
    _actor: Reader,
    database: Database,
    due_from: Annotated[CalendarDay, Query(description="Inclusive range start")],
    due_to: Annotated[CalendarDay, Query(description="Inclusive range end")],
    today: Day = None,
    activity_kind: Annotated[list[ActivityKind] | None, Query(max_length=11)] = None,
    target_kind: Annotated[list[TargetKind] | None, Query(max_length=8)] = None,
    target_id: UUID | None = None,
    q: Annotated[str, Query(max_length=200)] = "",
) -> ScheduleExpectedPage:
    try:
        return service.list_expected(
            database,
            today=_today(today),
            due_from=due_from,
            due_to=due_to,
            activity_kind=tuple(dict.fromkeys(activity_kind or [])),
            target_kind=tuple(dict.fromkeys(target_kind or [])),
            target_id=target_id,
            q=q,
        )
    except service.ScheduleError as error:
        raise _error(error) from error


@router.get("/routines", response_model=RoutinePage, operation_id="listScheduleRoutines")
def list_routines(
    _actor: Reader,
    database: Database,
    today: Day = None,
    state: Annotated[list[RoutineState] | None, Query(max_length=3)] = None,
    activity_kind: Annotated[list[ActivityKind] | None, Query(max_length=11)] = None,
    target_kind: Annotated[list[TargetKind] | None, Query(max_length=8)] = None,
    target_id: UUID | None = None,
    q: Annotated[str, Query(max_length=200)] = "",
    offset: Annotated[int, Query(ge=0, le=100000)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> RoutinePage:
    try:
        return service.list_routines(
            database,
            today=_today(today),
            state=tuple(dict.fromkeys(state)) if state else None,
            activity_kind=tuple(dict.fromkeys(activity_kind or [])),
            target_kind=tuple(dict.fromkeys(target_kind or [])),
            target_id=target_id,
            q=q,
            offset=offset,
            limit=limit,
        )
    except service.ScheduleError as error:
        raise _error(error) from error


@router.get(
    "/routines/{routine_id}", response_model=RoutineListItem, operation_id="getScheduleRoutine"
)
def read_routine(
    routine_id: UUID, _actor: Reader, database: Database, today: Day = None
) -> RoutineListItem:
    try:
        return service.get_routine(database, routine_id, _today(today))
    except service.ScheduleError as error:
        raise _error(error) from error


@router.post(
    "/routines/{routine_id}/pause",
    response_model=RoutineListItem,
    operation_id="pauseScheduleRoutine",
)
def pause_routine(
    routine_id: UUID,
    payload: ScheduleVersion,
    actor: Writer,
    database: Database,
    today: Day = None,
) -> RoutineListItem:
    require_owner(actor)
    try:
        service.pause_routine(database, routine_id, payload.expected_version)
        return service.get_routine(database, routine_id, _today(today))
    except service.ScheduleError as error:
        raise _error(error) from error


@router.post(
    "/routines/{routine_id}/resume",
    response_model=RoutineListItem,
    operation_id="resumeScheduleRoutine",
)
def resume_routine(
    routine_id: UUID,
    payload: RoutineResume,
    actor: Writer,
    database: Database,
    today: Day = None,
) -> RoutineListItem:
    require_owner(actor)
    try:
        service.resume_routine(database, routine_id, payload)
        return service.get_routine(database, routine_id, _today(today))
    except service.ScheduleError as error:
        raise _error(error) from error


@router.post(
    "/routines/{routine_id}/stop",
    response_model=RoutineStopResponse,
    operation_id="stopScheduleRoutine",
)
def stop_routine(
    routine_id: UUID,
    payload: RoutineStop,
    actor: Writer,
    database: Database,
    today: Day = None,
) -> RoutineStopResponse:
    require_owner(actor)
    try:
        outcome = service.stop_routine(database, routine_id, payload)
        return service.stop_routine_response(database, outcome, _today(today))
    except service.ScheduleError as error:
        raise _error(error) from error


@router.post(
    "/postpone-late",
    response_model=SchedulePostponeBatchResponse,
    operation_id="postponeLateScheduledActivities",
)
def postpone_late(
    payload: SchedulePostponeBatch,
    actor: Writer,
    database: Database,
    today: Day = None,
) -> SchedulePostponeBatchResponse:
    require_owner(actor)
    try:
        updated = service.postpone_late(database, payload)
        return SchedulePostponeBatchResponse(
            items=service.responses(database, updated, _today(today))
        )
    except service.ScheduleError as error:
        raise _error(error) from error


@router.get(
    "/targets/{kind}", response_model=ScheduleTargetPage, operation_id="listScheduleTargets"
)
def targets(
    kind: TargetKind,
    _actor: Reader,
    database: Database,
    q: Annotated[str, Query(max_length=200)] = "",
    offset: Annotated[int, Query(ge=0, le=100000)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> ScheduleTargetPage:
    return service.target_choices(database, kind, q, offset, limit)


@router.get(
    "/targets/{kind}/{identifier}",
    response_model=ScheduleTargetResponse,
    operation_id="getScheduleTarget",
)
def target(
    kind: TargetKind, identifier: UUID, _actor: Reader, database: Database
) -> ScheduleTargetResponse:
    try:
        return service._target_response(
            kind, service.require_target(database, ScheduleTarget(kind=kind, id=identifier))
        )
    except service.ScheduleError as error:
        raise _error(error) from error


@router.get("/{identifier}", response_model=ScheduleResponse, operation_id="getScheduledActivity")
def read(
    identifier: UUID, _actor: Reader, database: Database, today: Day = None
) -> ScheduleResponse:
    try:
        return service.read(database, identifier, _today(today))
    except service.ScheduleError as error:
        raise _error(error) from error


@router.post(
    "", response_model=ScheduleResponse, status_code=201, operation_id="createScheduledActivity"
)
def create(
    payload: ScheduleWrite, response: Response, actor: Writer, database: Database, today: Day = None
) -> ScheduleResponse:
    require_owner(actor)
    try:
        activity = service.create(database, payload)
        response.headers["Location"] = f"/api/v1/schedule/{activity.id}"
        return service.read(database, activity.id, _today(today))
    except service.ScheduleError as error:
        raise _error(error) from error


@router.put(
    "/{identifier}", response_model=ScheduleResponse, operation_id="updateScheduledActivity"
)
def update(
    identifier: UUID, payload: ScheduleUpdate, actor: Writer, database: Database, today: Day = None
) -> ScheduleResponse:
    require_owner(actor)
    try:
        activity = service.update(database, identifier, payload)
        return service.read(database, activity.id, _today(today))
    except service.ScheduleError as error:
        raise _error(error) from error


@router.post(
    "/{identifier}/postpone",
    response_model=ScheduleResponse,
    operation_id="postponeScheduledActivity",
)
def postpone(
    identifier: UUID,
    payload: SchedulePostpone,
    actor: Writer,
    database: Database,
    today: Day = None,
) -> ScheduleResponse:
    require_owner(actor)
    try:
        activity = service.postpone(database, identifier, payload)
        return service.read(database, activity.id, _today(today))
    except service.ScheduleError as error:
        raise _error(error) from error


@router.post(
    "/{identifier}/cancel", response_model=ScheduleResponse, operation_id="cancelScheduledActivity"
)
def cancel(
    identifier: UUID, payload: ScheduleVersion, actor: Writer, database: Database, today: Day = None
) -> ScheduleResponse:
    require_owner(actor)
    try:
        activity = service.cancel(database, identifier, payload.expected_version)
        return service.read(database, activity.id, _today(today))
    except service.ScheduleError as error:
        raise _error(error) from error


@router.post(
    "/{identifier}/skip",
    response_model=ScheduleCompleteResponse,
    operation_id="skipScheduledActivity",
)
def skip(
    identifier: UUID,
    payload: ScheduleVersion,
    actor: Writer,
    database: Database,
    today: Day = None,
) -> ScheduleCompleteResponse:
    require_owner(actor)
    day = _today(today)
    try:
        outcome = service.skip_with_outcome(
            database, identifier, payload.expected_version, today=day
        )
        return service.complete_response(database, outcome, day)
    except service.ScheduleError as error:
        raise _error(error) from error


@router.post(
    "/{identifier}/complete",
    response_model=ScheduleCompleteResponse,
    operation_id="completeScheduledActivity",
)
def complete(
    identifier: UUID,
    payload: ScheduleComplete,
    actor: Writer,
    database: Database,
    today: Day = None,
) -> ScheduleCompleteResponse:
    require_owner(actor)
    day = _today(today)
    try:
        outcome = service.complete_with_outcome(database, identifier, payload, today=day)
        return service.complete_response(database, outcome, day)
    except service.ScheduleError as error:
        raise _error(error) from error


@router.post(
    "/{identifier}/undo-complete",
    response_model=ScheduleResponse,
    operation_id="undoCompleteScheduledActivity",
)
def undo_complete(
    identifier: UUID,
    payload: ScheduleVersion,
    actor: Writer,
    database: Database,
    today: Day = None,
) -> ScheduleResponse:
    require_owner(actor)
    try:
        activity = service.undo_complete(database, identifier, payload.expected_version)
        return service.read(database, activity.id, _today(today))
    except service.ScheduleError as error:
        raise _error(error) from error
