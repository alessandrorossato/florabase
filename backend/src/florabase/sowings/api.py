from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response, status
from sqlalchemy.orm import Session

from florabase.api.pagination import PAGINATED_LIST, PageCursor, PageLimit, paginate
from florabase.attachments.api import get_attachment_storage
from florabase.attachments.storage import AttachmentStorage
from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.db.session import get_database_session
from florabase.identifications.service import resolve_actor_user_id
from florabase.lineage.cascade import (
    CascadeDeleteResult,
    add_delete_preview_route,
    cascade_delete_response,
)
from florabase.lineage.deletion import (
    MaterialDeleteConflictResponse,
    MaterialHasDependentsError,
    MaterialNotFoundError,
    delete_material_record,
    material_delete_conflict_http,
)
from florabase.plants.service import (
    PlantDomainConflictError,
    PlantReferenceNotFoundError,
    get_plant,
    get_plant_group,
    plant_group_responses,
    plant_responses,
)
from florabase.propagation.schemas import (
    SowingPlantGroupTransitionCreate,
    SowingPlantGroupTransitionResponse,
    SowingPlantTransitionCreate,
    SowingPlantTransitionResponse,
    SowingPropagationSummary,
)
from florabase.propagation.service import (
    PropagationConflictError,
    PropagationNotFoundError,
    create_plant_from_sowing,
    create_plant_group_from_sowing,
    propagation_summary,
)
from florabase.sowings.germination_schemas import (
    GerminationObservationWrite,
    SowingGerminationDetail,
)
from florabase.sowings.germination_service import (
    GerminationConflictError,
    create_observation,
    delete_observation,
    germination_detail,
    update_observation,
)
from florabase.sowings.schemas import SowingCreate, SowingResponse, SowingUpdate
from florabase.sowings.service import (
    SowingDomainConflictError,
    SowingProjection,
    SowingReferenceNotFoundError,
    create_sowing,
    get_sowing,
    list_sowings,
    responses,
    update_sowing,
)

router = APIRouter(prefix="/sowings", tags=["sowings"])


def _not_found() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": "sowing_not_found", "message": "Sowing not found"},
    )


def _reference_not_found(error: SowingReferenceNotFoundError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": error.code, "message": error.message},
    )


def _require_sowing(database: Session, sowing_id: UUID) -> SowingProjection:
    projection = get_sowing(database, sowing_id)
    if projection is None:
        raise _not_found()
    return projection


def _response(database: Session, sowing_id: UUID) -> SowingResponse:
    return responses(database, [_require_sowing(database, sowing_id)])[0]


def _propagation_not_found(error: PropagationNotFoundError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": error.code, "message": error.message},
    )


def _plant_reference_not_found(error: PlantReferenceNotFoundError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": error.code, "message": error.message},
    )


def _plant_domain_conflict(error: PlantDomainConflictError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"code": error.code, "message": error.message},
    )


def _germination_detail(database: Session, sowing_id: UUID) -> SowingGerminationDetail:
    detail = germination_detail(database, sowing_id)
    if detail is None:
        raise _not_found()
    return detail


def _observation_not_found() -> HTTPException:
    return HTTPException(
        404, detail={"code": "observation_not_found", "message": "Observation not found"}
    )


def _germination_conflict(error: GerminationConflictError) -> HTTPException:
    return HTTPException(409, detail={"code": error.code, "message": error.message})


@router.get(
    "", response_model=list[SowingResponse], operation_id="listSowings", responses=PAGINATED_LIST
)
def list_all(
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    request: Request,
    response: Response,
    limit: PageLimit = None,
    cursor: PageCursor = None,
    seed_lot_id: Annotated[
        UUID | None, Query(description="Only the sowings made from this seed lot.")
    ] = None,
) -> list[SowingResponse]:
    page = paginate(
        list_sowings(database, seed_lot_id=seed_lot_id),
        request,
        response,
        limit,
        cursor,
        identify=lambda item: item.sowing.id,
    )
    return responses(database, page)


@router.post(
    "",
    response_model=SowingResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createSowing",
)
def create(
    payload: SowingCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SowingResponse:
    require_owner(actor)
    try:
        sowing = create_sowing(database, payload)
    except SowingDomainConflictError as error:
        raise HTTPException(409, detail={"code": error.code, "message": error.message}) from error
    except SowingReferenceNotFoundError as error:
        raise _reference_not_found(error) from error
    response.headers["Location"] = f"/api/v1/sowings/{sowing.id}"
    return _response(database, sowing.id)


@router.post(
    "/{sowing_id}/create-plant",
    response_model=SowingPlantTransitionResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createPlantFromSowing",
)
def create_plant_transition(
    sowing_id: UUID,
    payload: SowingPlantTransitionCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SowingPlantTransitionResponse:
    require_owner(actor)
    try:
        plant, sowing = create_plant_from_sowing(
            database,
            sowing_id,
            payload.plant,
            payload.resulting_sowing_lifecycle.value,
            actor_user_id=resolve_actor_user_id(actor),
        )
    except PropagationConflictError as error:
        raise HTTPException(409, detail={"code": error.code, "message": error.message}) from error
    except PropagationNotFoundError as error:
        raise _propagation_not_found(error) from error
    except PlantReferenceNotFoundError as error:
        raise _plant_reference_not_found(error) from error
    except PlantDomainConflictError as error:
        raise _plant_domain_conflict(error) from error
    plant_projection = get_plant(database, plant.id)
    if plant_projection is None:
        raise RuntimeError("Created Plant could not be projected")
    response.headers["Location"] = f"/api/v1/plants/{plant.id}"
    return SowingPlantTransitionResponse(
        plant=plant_responses(database, [plant_projection])[0],
        sowing=_response(database, sowing.id),
    )


@router.post(
    "/{sowing_id}/create-plant-group",
    response_model=SowingPlantGroupTransitionResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createPlantGroupFromSowing",
)
def create_plant_group_transition(
    sowing_id: UUID,
    payload: SowingPlantGroupTransitionCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SowingPlantGroupTransitionResponse:
    require_owner(actor)
    try:
        plant_group, sowing = create_plant_group_from_sowing(
            database,
            sowing_id,
            payload.plant_group,
            payload.resulting_sowing_lifecycle.value,
            actor_user_id=resolve_actor_user_id(actor),
        )
    except PropagationConflictError as error:
        raise HTTPException(409, detail={"code": error.code, "message": error.message}) from error
    except PropagationNotFoundError as error:
        raise _propagation_not_found(error) from error
    except PlantReferenceNotFoundError as error:
        raise _plant_reference_not_found(error) from error
    except PlantDomainConflictError as error:
        raise _plant_domain_conflict(error) from error
    group_projection = get_plant_group(database, plant_group.id)
    if group_projection is None:
        raise RuntimeError("Created PlantGroup could not be projected")
    response.headers["Location"] = f"/api/v1/plant-groups/{plant_group.id}"
    return SowingPlantGroupTransitionResponse(
        plant_group=plant_group_responses(database, [group_projection])[0],
        sowing=_response(database, sowing.id),
    )


@router.get("/{sowing_id}", response_model=SowingResponse, operation_id="getSowing")
def read(
    sowing_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SowingResponse:
    return _response(database, sowing_id)


@router.get(
    "/{sowing_id}/germination",
    response_model=SowingGerminationDetail,
    operation_id="getSowingGermination",
)
def read_germination(
    sowing_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SowingGerminationDetail:
    return _germination_detail(database, sowing_id)


@router.post(
    "/{sowing_id}/germination-observations",
    response_model=SowingGerminationDetail,
    status_code=status.HTTP_201_CREATED,
    operation_id="createGerminationObservation",
)
def create_germination_observation(
    sowing_id: UUID,
    payload: GerminationObservationWrite,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SowingGerminationDetail:
    require_owner(actor)
    try:
        if create_observation(database, sowing_id, payload) is None:
            raise _not_found()
    except GerminationConflictError as error:
        raise _germination_conflict(error) from error
    return _germination_detail(database, sowing_id)


@router.put(
    "/{sowing_id}/germination-observations/{observation_id}",
    response_model=SowingGerminationDetail,
    operation_id="updateGerminationObservation",
)
def edit_germination_observation(
    sowing_id: UUID,
    observation_id: UUID,
    payload: GerminationObservationWrite,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SowingGerminationDetail:
    require_owner(actor)
    try:
        if update_observation(database, sowing_id, observation_id, payload) is None:
            raise _observation_not_found()
    except GerminationConflictError as error:
        raise _germination_conflict(error) from error
    return _germination_detail(database, sowing_id)


@router.delete(
    "/{sowing_id}/germination-observations/{observation_id}",
    response_model=SowingGerminationDetail,
    operation_id="deleteGerminationObservation",
)
def remove_germination_observation(
    sowing_id: UUID,
    observation_id: UUID,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SowingGerminationDetail:
    require_owner(actor)
    try:
        if not delete_observation(database, sowing_id, observation_id):
            raise _observation_not_found()
    except GerminationConflictError as error:
        raise _germination_conflict(error) from error
    return _germination_detail(database, sowing_id)


@router.get(
    "/{sowing_id}/propagation-summary",
    response_model=SowingPropagationSummary,
    operation_id="getSowingPropagationSummary",
)
def read_propagation_summary(
    sowing_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SowingPropagationSummary:
    try:
        return propagation_summary(database, sowing_id)
    except PropagationConflictError as error:
        raise HTTPException(409, detail={"code": error.code, "message": error.message}) from error
    except PropagationNotFoundError as error:
        raise _propagation_not_found(error) from error


@router.put("/{sowing_id}", response_model=SowingResponse, operation_id="updateSowing")
def update(
    sowing_id: UUID,
    payload: SowingUpdate,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SowingResponse:
    require_owner(actor)
    projection = _require_sowing(database, sowing_id)
    try:
        update_sowing(database, projection.sowing, payload, actor_user_id=actor.user_id)
    except SowingDomainConflictError as error:
        raise HTTPException(409, detail={"code": error.code, "message": error.message}) from error
    except SowingReferenceNotFoundError as error:
        raise _reference_not_found(error) from error
    return _response(database, sowing_id)


@router.delete(
    "/{sowing_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="deleteSowing",
    responses={200: {"model": CascadeDeleteResult}, 409: {"model": MaterialDeleteConflictResponse}},
)
def delete(
    sowing_id: UUID,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
    cascade: bool = False,
    preview_token: Annotated[str | None, Header(alias="X-Delete-Preview-Token")] = None,
) -> Response:
    require_owner(actor)
    try:
        if cascade:
            return cascade_delete_response(database, storage, "sowing", sowing_id, preview_token)
        delete_material_record(database, "sowing", sowing_id)
    except MaterialNotFoundError as error:
        raise _not_found() from error
    except MaterialHasDependentsError as error:
        raise material_delete_conflict_http(error) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


add_delete_preview_route(router, "/{record_id}/delete-preview", "sowing", "getSowingDeletePreview")
