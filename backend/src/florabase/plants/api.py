from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from florabase.acquisitions import service as acquisitions
from florabase.acquisitions.http import acquisition_errors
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
from florabase.events.schemas import (
    EventResponse,
    PlantExtractionResponse,
    PlantGroupTransferResponse,
    PlantReintegrationResponse,
    PlantTransferResponse,
    TransferCreate,
)
from florabase.events.service import (
    EventDomainConflictError,
    EventReferenceNotFoundError,
    event_responses,
    get_event,
    transfer_target,
)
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
from florabase.lineage.schemas import LineageResponse
from florabase.lineage.service import LineageCycleError, LineageKey, lineage
from florabase.plants.schemas import (
    PlantCreate,
    PlantExtractionCreate,
    PlantGroupCreate,
    PlantGroupExtractBatchCreate,
    PlantGroupExtractBatchResponse,
    PlantGroupResponse,
    PlantGroupUpdate,
    PlantReintegrationCreate,
    PlantReintegrationEligibility,
    PlantResponse,
    PlantUpdate,
    RetainedObservation,
)
from florabase.plants.service import (
    PlantDomainConflictError,
    PlantGroupProjection,
    PlantProjection,
    PlantReferenceNotFoundError,
    create_plant,
    create_plant_group,
    evaluate_reintegration,
    extract_plant,
    extract_plants_batch,
    get_plant,
    get_plant_group,
    list_plant_groups,
    list_plants,
    plant_group_responses,
    plant_responses,
    reintegrate_plant,
    update_plant,
    update_plant_group,
)

plants_router = APIRouter(prefix="/plants", tags=["plants"])
plant_groups_router = APIRouter(prefix="/plant-groups", tags=["plant-groups"])


def _not_found(code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": code, "message": message},
    )


def _reference_not_found(error: PlantReferenceNotFoundError) -> HTTPException:
    return _not_found(error.code, error.message)


def _domain_conflict(error: PlantDomainConflictError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"code": error.code, "message": error.message},
    )


def _require_plant(database: Session, plant_id: UUID) -> PlantProjection:
    projection = get_plant(database, plant_id)
    if projection is None:
        raise _not_found("plant_not_found", "Plant not found")
    return projection


def _require_plant_group(database: Session, plant_group_id: UUID) -> PlantGroupProjection:
    projection = get_plant_group(database, plant_group_id)
    if projection is None:
        raise _not_found("plant_group_not_found", "PlantGroup not found")
    return projection


def _plant_response(database: Session, plant_id: UUID) -> PlantResponse:
    return plant_responses(database, [_require_plant(database, plant_id)])[0]


def _plant_group_response(database: Session, plant_group_id: UUID) -> PlantGroupResponse:
    return plant_group_responses(database, [_require_plant_group(database, plant_group_id)])[0]


def _event_response(database: Session, event_id: UUID) -> EventResponse:
    projection = get_event(database, event_id)
    if projection is None:
        raise RuntimeError("Newly created Event could not be read")
    return event_responses(database, [projection])[0]


def _lineage_response(database: Session, subject: LineageKey) -> LineageResponse:
    try:
        return lineage(database, subject)
    except LineageCycleError as error:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": error.code, "message": error.message},
        ) from error


@plants_router.get(
    "", response_model=list[PlantResponse], operation_id="listPlants", responses=PAGINATED_LIST
)
def list_all_plants(
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    request: Request,
    response: Response,
    limit: PageLimit = None,
    cursor: PageCursor = None,
) -> list[PlantResponse]:
    page = paginate(
        list_plants(database),
        request,
        response,
        limit,
        cursor,
        identify=lambda item: item.plant.id,
    )
    return plant_responses(database, page)


@plants_router.post(
    "",
    response_model=PlantResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createPlant",
)
def create_one_plant(
    payload: PlantCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantResponse:
    require_owner(actor)
    actor_user_id = resolve_actor_user_id(actor)
    try:
        plant = create_plant(database, payload, actor_user_id=actor_user_id)
        with acquisition_errors():
            acquisitions.attach_on_create(
                database,
                "plant",
                plant,
                acquisition_id=payload.acquisition_id,
                acquisition=payload.acquisition,
                actor_user_id=actor_user_id,
            )
    except PlantDomainConflictError as error:
        raise _domain_conflict(error) from error
    except PlantReferenceNotFoundError as error:
        raise _reference_not_found(error) from error
    response.headers["Location"] = f"/api/v1/plants/{plant.id}"
    return _plant_response(database, plant.id)


@plants_router.get("/{plant_id}", response_model=PlantResponse, operation_id="getPlant")
def read_plant(
    plant_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantResponse:
    return _plant_response(database, plant_id)


@plants_router.get(
    "/{plant_id}/lineage", response_model=LineageResponse, operation_id="getPlantLineage"
)
def read_plant_lineage(
    plant_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> LineageResponse:
    _require_plant(database, plant_id)
    return _lineage_response(database, ("plant", plant_id))


@plants_router.get(
    "/{plant_id}/reintegration",
    response_model=PlantReintegrationEligibility,
    operation_id="getPlantReintegrationEligibility",
)
def read_plant_reintegration_eligibility(
    plant_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantReintegrationEligibility:
    try:
        evaluation = evaluate_reintegration(database, plant_id)
    except PlantReferenceNotFoundError as error:
        raise _reference_not_found(error) from error
    plant = _plant_response(database, plant_id)
    return PlantReintegrationEligibility(
        status=evaluation.status,
        operation_receipt_id=evaluation.receipt.id if evaluation.receipt else None,
        source_plant_group=plant.originating_plant_group,
        reasons=list(evaluation.reasons),
        retained_observations=[
            RetainedObservation.model_validate(
                {
                    "id": event.id,
                    "kind": event.kind,
                    "occurred_on": (
                        {
                            "precision": event.occurred_on_precision,
                            "year": event.occurred_on_year,
                            "month": event.occurred_on_month,
                            "day": event.occurred_on_day,
                        }
                        if event.occurred_on_precision
                        else None
                    ),
                    "notes": event.notes,
                }
            )
            for event in evaluation.retained_observations
        ],
    )


@plants_router.post(
    "/{plant_id}/reintegrate",
    response_model=PlantReintegrationResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="reintegratePlant",
)
def reintegrate_one_plant(
    plant_id: UUID,
    payload: PlantReintegrationCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantReintegrationResponse:
    require_owner(actor)
    try:
        plant, plant_group, event, _receipt = reintegrate_plant(
            database,
            plant_id,
            confirm_retained_observations=payload.confirm_retained_observations,
        )
    except PlantDomainConflictError as error:
        raise _domain_conflict(error) from error
    except PlantReferenceNotFoundError as error:
        raise _reference_not_found(error) from error
    response.headers["Location"] = f"/api/v1/events/{event.id}"
    return PlantReintegrationResponse(
        plant=_plant_response(database, plant.id),
        plant_group=_plant_group_response(database, plant_group.id),
        event=_event_response(database, event.id),
    )


@plants_router.put("/{plant_id}", response_model=PlantResponse, operation_id="updatePlant")
def update_one_plant(
    plant_id: UUID,
    payload: PlantUpdate,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantResponse:
    require_owner(actor)
    projection = _require_plant(database, plant_id)
    with acquisition_errors():
        acquisitions.refuse_derived_while_linked(
            projection.plant.acquisition_id, payload.originating_sowing_id is not None
        )
    try:
        update_plant(
            database, projection.plant, payload, actor_user_id=resolve_actor_user_id(actor)
        )
    except PlantDomainConflictError as error:
        raise _domain_conflict(error) from error
    except PlantReferenceNotFoundError as error:
        raise _reference_not_found(error) from error
    return _plant_response(database, plant_id)


@plants_router.post(
    "/{plant_id}/transfer",
    response_model=PlantTransferResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="transferPlant",
)
def transfer_one_plant(
    plant_id: UUID,
    payload: TransferCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantTransferResponse:
    require_owner(actor)
    try:
        event, _target = transfer_target(database, "plant", plant_id, payload)
    except EventReferenceNotFoundError as error:
        raise _not_found(error.code, error.message) from error
    except EventDomainConflictError as error:
        raise _domain_conflict(PlantDomainConflictError(error.code, error.message)) from error
    response.headers["Location"] = f"/api/v1/events/{event.id}"
    return PlantTransferResponse(
        plant=_plant_response(database, plant_id),
        event=_event_response(database, event.id),
    )


@plant_groups_router.get(
    "",
    response_model=list[PlantGroupResponse],
    operation_id="listPlantGroups",
    responses=PAGINATED_LIST,
)
def list_all_plant_groups(
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    request: Request,
    response: Response,
    limit: PageLimit = None,
    cursor: PageCursor = None,
) -> list[PlantGroupResponse]:
    page = paginate(
        list_plant_groups(database),
        request,
        response,
        limit,
        cursor,
        identify=lambda item: item.plant_group.id,
    )
    return plant_group_responses(database, page)


@plant_groups_router.post(
    "",
    response_model=PlantGroupResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createPlantGroup",
)
def create_one_plant_group(
    payload: PlantGroupCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantGroupResponse:
    require_owner(actor)
    actor_user_id = resolve_actor_user_id(actor)
    try:
        plant_group = create_plant_group(database, payload, actor_user_id=actor_user_id)
        with acquisition_errors():
            acquisitions.attach_on_create(
                database,
                "plant_group",
                plant_group,
                acquisition_id=payload.acquisition_id,
                acquisition=payload.acquisition,
                actor_user_id=actor_user_id,
            )
    except PlantDomainConflictError as error:
        raise _domain_conflict(error) from error
    except PlantReferenceNotFoundError as error:
        raise _reference_not_found(error) from error
    response.headers["Location"] = f"/api/v1/plant-groups/{plant_group.id}"
    return _plant_group_response(database, plant_group.id)


@plant_groups_router.post(
    "/{plant_group_id}/extract-plant",
    response_model=PlantExtractionResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="extractPlantFromGroup",
)
def extract_one_plant(
    plant_group_id: UUID,
    payload: PlantExtractionCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantExtractionResponse:
    require_owner(actor)
    try:
        plant, plant_group, event = extract_plant(
            database, plant_group_id, payload, actor_user_id=resolve_actor_user_id(actor)
        )
    except PlantDomainConflictError as error:
        raise _domain_conflict(error) from error
    except PlantReferenceNotFoundError as error:
        raise _reference_not_found(error) from error
    response.headers["Location"] = f"/api/v1/plants/{plant.id}"
    return PlantExtractionResponse(
        plant=_plant_response(database, plant.id),
        plant_group=_plant_group_response(database, plant_group.id),
        event=_event_response(database, event.id),
    )


@plant_groups_router.get(
    "/{plant_group_id}", response_model=PlantGroupResponse, operation_id="getPlantGroup"
)
def read_plant_group(
    plant_group_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantGroupResponse:
    return _plant_group_response(database, plant_group_id)


@plant_groups_router.get(
    "/{plant_group_id}/lineage",
    response_model=LineageResponse,
    operation_id="getPlantGroupLineage",
)
def read_plant_group_lineage(
    plant_group_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> LineageResponse:
    _require_plant_group(database, plant_group_id)
    return _lineage_response(database, ("plant_group", plant_group_id))


@plant_groups_router.put(
    "/{plant_group_id}", response_model=PlantGroupResponse, operation_id="updatePlantGroup"
)
def update_one_plant_group(
    plant_group_id: UUID,
    payload: PlantGroupUpdate,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantGroupResponse:
    require_owner(actor)
    projection = _require_plant_group(database, plant_group_id)
    with acquisition_errors():
        acquisitions.refuse_derived_while_linked(
            projection.plant_group.acquisition_id, payload.originating_sowing_id is not None
        )
    try:
        update_plant_group(
            database, projection.plant_group, payload, actor_user_id=resolve_actor_user_id(actor)
        )
    except PlantDomainConflictError as error:
        raise _domain_conflict(error) from error
    except PlantReferenceNotFoundError as error:
        raise _reference_not_found(error) from error
    return _plant_group_response(database, plant_group_id)


@plant_groups_router.post(
    "/{plant_group_id}/transfer",
    response_model=PlantGroupTransferResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="transferPlantGroup",
)
def transfer_one_plant_group(
    plant_group_id: UUID,
    payload: TransferCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantGroupTransferResponse:
    require_owner(actor)
    try:
        event, _target = transfer_target(database, "plant_group", plant_group_id, payload)
    except EventReferenceNotFoundError as error:
        raise _not_found(error.code, error.message) from error
    except EventDomainConflictError as error:
        raise _domain_conflict(PlantDomainConflictError(error.code, error.message)) from error
    response.headers["Location"] = f"/api/v1/events/{event.id}"
    return PlantGroupTransferResponse(
        plant_group=_plant_group_response(database, plant_group_id),
        event=_event_response(database, event.id),
    )


@plant_groups_router.post(
    "/{plant_group_id}/extract-batch",
    response_model=PlantGroupExtractBatchResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="extractPlantsFromGroup",
)
def extract_plants_batch_route(
    plant_group_id: UUID,
    payload: PlantGroupExtractBatchCreate,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PlantGroupExtractBatchResponse:
    require_owner(actor)
    try:
        plants, plant_group, events = extract_plants_batch(
            database, plant_group_id, payload, actor_user_id=resolve_actor_user_id(actor)
        )
    except PlantDomainConflictError as error:
        raise _domain_conflict(error) from error
    except PlantReferenceNotFoundError as error:
        raise _reference_not_found(error) from error
    except OperationalError as error:
        if getattr(error.orig, "sqlstate", None) not in {"40001", "40P01", "55P03"}:
            raise
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "propagation_concurrency_conflict",
                "message": "Concurrent work conflicted. Refresh and retry.",
            },
        ) from error
    projections = [_require_plant(database, plant.id) for plant in plants]
    return PlantGroupExtractBatchResponse(
        plant_group=_plant_group_response(database, plant_group.id),
        plants=plant_responses(database, projections),
        event_ids=[event.id for event in events],
    )


@plants_router.delete(
    "/{plant_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="deletePlant",
    responses={200: {"model": CascadeDeleteResult}, 409: {"model": MaterialDeleteConflictResponse}},
)
def delete_plant(
    plant_id: UUID,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
    cascade: bool = False,
    preview_token: Annotated[str | None, Header(alias="X-Delete-Preview-Token")] = None,
) -> Response:
    require_owner(actor)
    try:
        if cascade:
            return cascade_delete_response(database, storage, "plant", plant_id, preview_token)
        delete_material_record(database, "plant", plant_id)
    except MaterialNotFoundError as error:
        raise _not_found(error.code, error.message) from error
    except MaterialHasDependentsError as error:
        raise material_delete_conflict_http(error) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@plant_groups_router.delete(
    "/{plant_group_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="deletePlantGroup",
    responses={200: {"model": CascadeDeleteResult}, 409: {"model": MaterialDeleteConflictResponse}},
)
def delete_plant_group(
    plant_group_id: UUID,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
    cascade: bool = False,
    preview_token: Annotated[str | None, Header(alias="X-Delete-Preview-Token")] = None,
) -> Response:
    require_owner(actor)
    try:
        if cascade:
            return cascade_delete_response(
                database, storage, "plant_group", plant_group_id, preview_token
            )
        delete_material_record(database, "plant_group", plant_group_id)
    except MaterialNotFoundError as error:
        raise _not_found(error.code, error.message) from error
    except MaterialHasDependentsError as error:
        raise material_delete_conflict_http(error) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


add_delete_preview_route(
    plants_router, "/{record_id}/delete-preview", "plant", "getPlantDeletePreview"
)


add_delete_preview_route(
    plant_groups_router, "/{record_id}/delete-preview", "plant_group", "getPlantGroupDeletePreview"
)
