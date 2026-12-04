from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.crosses import service
from florabase.crosses.model import Cross, ExternalParent
from florabase.crosses.schemas import (
    CrossCreate,
    CrossList,
    CrossResponse,
    CrossUpdate,
    ExternalParentResponse,
    ExternalParentWrite,
)
from florabase.db.session import get_database_session
from florabase.lineage.pedigree import DEFAULT_GENERATIONS, MAX_GENERATIONS, MIN_GENERATIONS
from florabase.lineage.pedigree import pedigree as build_pedigree
from florabase.lineage.schemas import CrossStatusValue, LineageKind, PedigreeResponse
from florabase.lineage.service import LineageCycleError, exists

Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]

router = APIRouter(prefix="/crosses", tags=["crosses"])
external_router = APIRouter(prefix="/external-parents", tags=["crosses"])


def failure(database: Session, error: Exception) -> HTTPException:
    database.rollback()
    if isinstance(error, service.CrossNotFoundError):
        return HTTPException(404, detail={"code": error.code, "message": error.message})
    if isinstance(error, (service.CrossConflictError, LineageCycleError)):
        return HTTPException(409, detail={"code": error.code, "message": error.message})
    return HTTPException(
        409,
        detail={"code": "concurrent_change", "message": "Nothing changed. Refresh and try again."},
    )


_ERRORS = (
    service.CrossNotFoundError,
    service.CrossConflictError,
    LineageCycleError,
    IntegrityError,
    OperationalError,
)


def _one(database: Session, cross: Cross) -> CrossResponse:
    return service.responses(database, [cross])[0]


@router.get("", response_model=CrossList, operation_id="listCrosses")
def list_all(
    _actor: Reader,
    database: Database,
    seed_plant_id: UUID | None = None,
    seed_plant_group_id: UUID | None = None,
    parent_plant_id: UUID | None = None,
    parent_plant_group_id: UUID | None = None,
    status_in: Annotated[list[CrossStatusValue] | None, Query(alias="status")] = None,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=service.MAX_PAGE)] = 25,
) -> CrossList:
    return service.list_crosses(
        database,
        seed_plant_id=seed_plant_id,
        seed_plant_group_id=seed_plant_group_id,
        parent_plant_id=parent_plant_id,
        parent_plant_group_id=parent_plant_group_id,
        statuses=status_in,
        offset=offset,
        limit=limit,
    )


@router.post(
    "",
    response_model=CrossResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createCross",
)
def create(payload: CrossCreate, database: Database, actor: Writer) -> CrossResponse:
    require_owner(actor)
    try:
        cross = service.create_cross(database, payload, actor_user_id=actor.user_id)
        response = _one(database, cross)
        database.commit()
        return response
    except _ERRORS as error:
        raise failure(database, error) from error


@router.get("/{cross_id}", response_model=CrossResponse, operation_id="getCross")
def read(cross_id: UUID, _actor: Reader, database: Database) -> CrossResponse:
    cross = database.get(Cross, cross_id)
    if cross is None:
        raise HTTPException(404, detail={"code": "cross_not_found", "message": "Cross not found"})
    return _one(database, cross)


@router.put("/{cross_id}", response_model=CrossResponse, operation_id="updateCross")
def update(
    cross_id: UUID, payload: CrossUpdate, database: Database, actor: Writer
) -> CrossResponse:
    require_owner(actor)
    try:
        cross = service.update_cross(database, cross_id, payload, actor_user_id=actor.user_id)
        response = _one(database, cross)
        database.commit()
        return response
    except _ERRORS as error:
        raise failure(database, error) from error


@router.delete("/{cross_id}", status_code=status.HTTP_204_NO_CONTENT, operation_id="deleteCross")
def delete(cross_id: UUID, database: Database, actor: Writer) -> Response:
    require_owner(actor)
    try:
        service.delete_cross(database, cross_id)
        database.commit()
    except _ERRORS as error:
        raise failure(database, error) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@external_router.get(
    "", response_model=list[ExternalParentResponse], operation_id="listExternalParents"
)
def list_external(
    _actor: Reader,
    database: Database,
    q: Annotated[str | None, Query(max_length=255)] = None,
    limit: Annotated[int, Query(ge=1, le=service.MAX_PAGE)] = 25,
) -> list[ExternalParentResponse]:
    return service.list_external_parents(database, query=q, limit=limit)


@external_router.post(
    "",
    response_model=ExternalParentResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createExternalParent",
)
def create_external(
    payload: ExternalParentWrite, database: Database, actor: Writer
) -> ExternalParentResponse:
    require_owner(actor)
    try:
        parent = service.create_external_parent(database, payload, actor_user_id=actor.user_id)
        response = service.external_parent_responses(database, [parent])[0]
        database.commit()
        return response
    except _ERRORS as error:
        raise failure(database, error) from error


def _external(database: Session, parent_id: UUID) -> ExternalParent:
    parent = database.get(ExternalParent, parent_id)
    if parent is None:
        raise HTTPException(
            404,
            detail={"code": "external_parent_not_found", "message": "External parent not found"},
        )
    return parent


@external_router.get(
    "/{parent_id}", response_model=ExternalParentResponse, operation_id="getExternalParent"
)
def read_external(parent_id: UUID, _actor: Reader, database: Database) -> ExternalParentResponse:
    return service.external_parent_responses(database, [_external(database, parent_id)])[0]


@external_router.put(
    "/{parent_id}", response_model=ExternalParentResponse, operation_id="updateExternalParent"
)
def update_external(
    parent_id: UUID, payload: ExternalParentWrite, database: Database, actor: Writer
) -> ExternalParentResponse:
    require_owner(actor)
    try:
        parent = service.update_external_parent(database, _external(database, parent_id), payload)
        response = service.external_parent_responses(database, [parent])[0]
        database.commit()
        return response
    except _ERRORS as error:
        raise failure(database, error) from error


Generations = Annotated[int, Query(ge=MIN_GENERATIONS, le=MAX_GENERATIONS)]


def _pedigree_router(*, prefix: str, kind: LineageKind, op_prefix: str) -> APIRouter:
    pedigree_router = APIRouter(prefix=prefix, tags=["lineage"])

    @pedigree_router.get(
        "/{record_id}/pedigree",
        response_model=PedigreeResponse,
        operation_id=f"get{op_prefix}Pedigree",
    )
    def read_pedigree(
        record_id: UUID,
        _actor: Reader,
        database: Database,
        generations: Generations = DEFAULT_GENERATIONS,
    ) -> PedigreeResponse:
        if not exists(database, (kind, record_id)):
            raise HTTPException(
                404, detail={"code": "lineage_record_not_found", "message": "Record not found"}
            )
        return build_pedigree(database, (kind, record_id), generations=generations)

    return pedigree_router


pedigree_routers = (
    _pedigree_router(prefix="/plants", kind="plant", op_prefix="Plant"),
    _pedigree_router(prefix="/plant-groups", kind="plant_group", op_prefix="PlantGroup"),
    _pedigree_router(prefix="/seed-lots", kind="seed_lot", op_prefix="SeedLot"),
)
