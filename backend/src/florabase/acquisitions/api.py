from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from florabase.acquisitions import service
from florabase.acquisitions.http import acquisition_errors
from florabase.acquisitions.schemas import (
    AccessionPreview,
    AcquisitionCreate,
    AcquisitionDetail,
    AcquisitionList,
    AcquisitionUpdate,
    MaterialKind,
    ProvenanceTypeValue,
)
from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.db.session import get_database_session

Database = Annotated[Session, Depends(get_database_session, scope="function")]
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]

router = APIRouter(prefix="/acquisitions", tags=["acquisitions"])


@router.get("", response_model=AcquisitionList, operation_id="listAcquisitions")
def list_all(
    _actor: Reader,
    database: Database,
    q: Annotated[str | None, Query(max_length=200)] = None,
    provenance_type: ProvenanceTypeValue | None = None,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=service.MAX_PAGE)] = 50,
) -> AcquisitionList:
    return service.list_acquisitions(
        database, query=q, provenance_type=provenance_type, offset=offset, limit=limit
    )


@router.get(
    "/accession-preview", response_model=AccessionPreview, operation_id="previewAccessionNumber"
)
def accession_preview(_actor: Reader, database: Database) -> AccessionPreview:
    return service.preview(database)


@router.post(
    "",
    response_model=AcquisitionDetail,
    status_code=status.HTTP_201_CREATED,
    operation_id="createAcquisition",
)
def create(
    payload: AcquisitionCreate, response: Response, actor: Writer, database: Database
) -> AcquisitionDetail:
    require_owner(actor)
    with acquisition_errors():
        acquisition = service.create_acquisition(database, payload, actor_user_id=actor.user_id)
    response.headers["Location"] = f"/api/v1/acquisitions/{acquisition.id}"
    return service.detail(database, acquisition)


@router.get("/{acquisition_id}", response_model=AcquisitionDetail, operation_id="getAcquisition")
def read(acquisition_id: UUID, _actor: Reader, database: Database) -> AcquisitionDetail:
    with acquisition_errors():
        return service.detail(database, service.require(database, acquisition_id))


@router.put("/{acquisition_id}", response_model=AcquisitionDetail, operation_id="updateAcquisition")
def update(
    acquisition_id: UUID, payload: AcquisitionUpdate, actor: Writer, database: Database
) -> AcquisitionDetail:
    require_owner(actor)
    with acquisition_errors():
        acquisition = service.update_acquisition(database, acquisition_id, payload)
        return service.detail(database, acquisition)


@router.delete(
    "/{acquisition_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="deleteAcquisition",
)
def delete(acquisition_id: UUID, actor: Writer, database: Database) -> Response:
    require_owner(actor)
    with acquisition_errors():
        service.delete_acquisition(database, acquisition_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def _add_link_routes(segment: str, kind: MaterialKind, op_name: str) -> None:
    """Explicit per-kind routes (no wildcard kind segment), as IDENTIFICATION-001 does."""

    @router.put(
        f"/{{acquisition_id}}/{segment}/{{record_id}}",
        response_model=AcquisitionDetail,
        operation_id=f"link{op_name}ToAcquisition",
    )
    def link(
        acquisition_id: UUID, record_id: UUID, actor: Writer, database: Database
    ) -> AcquisitionDetail:
        require_owner(actor)
        with acquisition_errors():
            service.link(database, acquisition_id, kind, record_id)
            return service.detail(database, service.require(database, acquisition_id))

    @router.delete(
        f"/{{acquisition_id}}/{segment}/{{record_id}}",
        response_model=AcquisitionDetail,
        operation_id=f"unlink{op_name}FromAcquisition",
    )
    def unlink(
        acquisition_id: UUID, record_id: UUID, actor: Writer, database: Database
    ) -> AcquisitionDetail:
        require_owner(actor)
        with acquisition_errors():
            service.unlink(database, acquisition_id, kind, record_id)
            return service.detail(database, service.require(database, acquisition_id))


_add_link_routes("plants", "plant", "Plant")
_add_link_routes("plant-groups", "plant_group", "PlantGroup")
_add_link_routes("seed-lots", "seed_lot", "SeedLot")
_add_link_routes("vegetative-lots", "vegetative_lot", "VegetativeLot")
