from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.db.session import get_database_session
from florabase.identifications.model import IdentificationTargetKind
from florabase.identifications.schemas import (
    IdentificationCreate,
    IdentificationHistoryResponse,
    IdentificationResponse,
    IdentificationUpdate,
)
from florabase.identifications.service import (
    IdentificationConflictError,
    IdentificationNotFoundError,
    IdentificationValidationError,
    delete_latest_identification,
    list_identifications,
    reidentify,
    update_latest_identification,
)

Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]


def _translate(
    error: IdentificationNotFoundError | IdentificationConflictError,
) -> HTTPException:
    if isinstance(error, IdentificationNotFoundError):
        code = status.HTTP_404_NOT_FOUND
    elif isinstance(error, IdentificationValidationError):
        code = status.HTTP_422_UNPROCESSABLE_CONTENT
    else:
        code = status.HTTP_409_CONFLICT
    return HTTPException(status_code=code, detail={"code": error.code, "message": error.message})


def _build_target_router(
    *,
    prefix: str,
    target_kind: IdentificationTargetKind,
    op_prefix: str,
) -> APIRouter:
    router = APIRouter(prefix=prefix, tags=["identifications"])

    @router.get(
        "/{record_id}/identifications",
        response_model=IdentificationHistoryResponse,
        operation_id=f"list{op_prefix}Identifications",
    )
    def list_for_record(
        record_id: UUID,
        _actor: Reader,
        database: Database,
    ) -> IdentificationHistoryResponse:
        try:
            return list_identifications(database, target_kind, record_id)
        except (IdentificationNotFoundError, IdentificationConflictError) as error:
            raise _translate(error) from error

    @router.post(
        "/{record_id}/identifications",
        response_model=IdentificationResponse,
        status_code=status.HTTP_201_CREATED,
        operation_id=f"create{op_prefix}Identification",
    )
    def create_for_record(
        record_id: UUID,
        payload: IdentificationCreate,
        response: Response,
        actor: Writer,
        database: Database,
    ) -> IdentificationResponse:
        require_owner(actor)
        try:
            created = reidentify(
                database,
                target_kind,
                record_id,
                payload,
                actor_user_id=actor.user_id,
            )
        except (IdentificationNotFoundError, IdentificationConflictError) as error:
            raise _translate(error) from error
        response.headers["Location"] = f"/api/v1{prefix}/{record_id}/identifications/{created.id}"
        return created

    @router.patch(
        "/{record_id}/identifications/{identification_id}",
        response_model=IdentificationResponse,
        operation_id=f"update{op_prefix}Identification",
    )
    def update_for_record(
        record_id: UUID,
        identification_id: UUID,
        payload: IdentificationUpdate,
        actor: Writer,
        database: Database,
    ) -> IdentificationResponse:
        require_owner(actor)
        try:
            return update_latest_identification(
                database, target_kind, record_id, identification_id, payload
            )
        except (IdentificationNotFoundError, IdentificationConflictError) as error:
            raise _translate(error) from error

    @router.delete(
        "/{record_id}/identifications/{identification_id}",
        status_code=status.HTTP_204_NO_CONTENT,
        operation_id=f"delete{op_prefix}Identification",
    )
    def delete_for_record(
        record_id: UUID,
        identification_id: UUID,
        actor: Writer,
        database: Database,
    ) -> Response:
        require_owner(actor)
        try:
            delete_latest_identification(database, target_kind, record_id, identification_id)
        except (IdentificationNotFoundError, IdentificationConflictError) as error:
            raise _translate(error) from error
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    return router


plants_identifications_router = _build_target_router(
    prefix="/plants", target_kind="plant", op_prefix="Plant"
)
plant_groups_identifications_router = _build_target_router(
    prefix="/plant-groups", target_kind="plant_group", op_prefix="PlantGroup"
)
seed_lots_identifications_router = _build_target_router(
    prefix="/seed-lots", target_kind="seed_lot", op_prefix="SeedLot"
)
vegetative_lots_identifications_router = _build_target_router(
    prefix="/vegetative-lots", target_kind="vegetative_lot", op_prefix="VegetativeLot"
)
