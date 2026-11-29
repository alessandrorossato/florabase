from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.bulk.schemas import BulkLocationPreview
from florabase.db.session import get_database_session
from florabase.events.service import EventDomainConflictError, EventReferenceNotFoundError
from florabase.locations.service import LocationIntegrityError
from florabase.moves import service
from florabase.moves.schemas import (
    MoveHistoryResponse,
    MoveKind,
    MovePreviewRequest,
    MoveRequest,
    MoveResult,
)

Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]

router = APIRouter(prefix="/moves", tags=["moves"])


def failure(database: Session, error: Exception) -> HTTPException:
    database.rollback()
    if isinstance(error, service.MoveConflictError):
        return HTTPException(
            404 if error.code == "target_location_not_found" else 409,
            detail={
                "code": error.code,
                "message": error.message,
                "rows": [row.model_dump(mode="json") for row in error.rows],
            },
        )
    if isinstance(
        error, (EventDomainConflictError, EventReferenceNotFoundError, LocationIntegrityError)
    ):
        return HTTPException(409, detail={"code": error.code, "message": error.message})
    return HTTPException(
        409,
        detail={
            "code": "concurrent_change",
            "message": "No records moved. Refresh and try again.",
        },
    )


@router.post("/preview", response_model=BulkLocationPreview, operation_id="previewMove")
def preview(payload: MovePreviewRequest, database: Database, actor: Writer) -> BulkLocationPreview:
    require_owner(actor)
    try:
        return service.preview(database, payload.targets, payload.to_location_id)
    except service.MoveConflictError as error:
        raise failure(database, error) from error


@router.post("", response_model=MoveResult, operation_id="createMove")
def create(payload: MoveRequest, database: Database, actor: Writer) -> MoveResult:
    require_owner(actor)
    try:
        result = service.move(
            database,
            [(row.kind, row.id, row.expected_updated_at) for row in payload.targets],
            payload.to_location_id,
            occurred_on=payload.occurred_on,
            reason=payload.reason,
            actor_user_id=actor.user_id,
            expected_target_updated_at=payload.expected_target_updated_at,
        )
        database.commit()
        return result
    except (
        service.MoveConflictError,
        EventDomainConflictError,
        EventReferenceNotFoundError,
        LocationIntegrityError,
        IntegrityError,
        OperationalError,
    ) as error:
        raise failure(database, error) from error


def _history_router(*, prefix: str, kind: MoveKind, op_prefix: str) -> APIRouter:
    history_router = APIRouter(prefix=prefix, tags=["moves"])

    @history_router.get(
        "/{record_id}/moves",
        response_model=MoveHistoryResponse,
        operation_id=f"list{op_prefix}Moves",
    )
    def list_for_record(record_id: UUID, _actor: Reader, database: Database) -> MoveHistoryResponse:
        try:
            return service.history(database, kind, record_id)
        except service.MoveNotFoundError as error:
            raise HTTPException(
                404, detail={"code": error.code, "message": error.message}
            ) from error

    return history_router


history_routers = (
    _history_router(prefix="/plants", kind="plant", op_prefix="Plant"),
    _history_router(prefix="/plant-groups", kind="plant_group", op_prefix="PlantGroup"),
    _history_router(prefix="/seed-lots", kind="seed_lot", op_prefix="SeedLot"),
    _history_router(prefix="/sowings", kind="sowing", op_prefix="Sowing"),
    _history_router(
        prefix="/harvest-inventory", kind="harvest_inventory", op_prefix="HarvestInventory"
    ),
    _history_router(prefix="/vegetative-lots", kind="vegetative_lot", op_prefix="VegetativeLot"),
)
