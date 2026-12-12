from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from florabase.api.pagination import PAGINATED_LIST, PageCursor, PageLimit, paginate
from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.db.session import get_database_session
from florabase.suppliers.model import Supplier
from florabase.suppliers.schemas import (
    SupplierCreate,
    SupplierDetailResponse,
    SupplierListResponse,
    SupplierResponse,
    SupplierUpdate,
)
from florabase.suppliers.service import (
    SupplierGeographicPlaceError,
    create_supplier,
    get_supplier,
    get_supplier_detail,
    list_suppliers,
    set_supplier_retired,
    supplier_place_path,
    update_supplier,
)

router = APIRouter(prefix="/suppliers", tags=["suppliers"])


def _not_found() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": "supplier_not_found", "message": "Supplier not found"},
    )


def _require_supplier(database: Session, supplier_id: UUID) -> Supplier:
    supplier = get_supplier(database, supplier_id)
    if supplier is None:
        raise _not_found()
    return supplier


@router.get(
    "",
    response_model=list[SupplierListResponse],
    operation_id="listSuppliers",
    responses=PAGINATED_LIST,
)
def list_all(
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    request: Request,
    response: Response,
    limit: PageLimit = None,
    cursor: PageCursor = None,
) -> list[SupplierListResponse]:
    return paginate(list_suppliers(database), request, response, limit, cursor)


@router.post(
    "",
    response_model=SupplierResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createSupplier",
)
def create(
    payload: SupplierCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SupplierResponse:
    require_owner(actor)
    try:
        supplier = create_supplier(database, payload)
    except SupplierGeographicPlaceError as error:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": error.code, "message": error.message},
        ) from error
    response.headers["Location"] = f"/api/v1/suppliers/{supplier.id}"
    return SupplierResponse.from_model(
        supplier,
        geographic_place_path=supplier_place_path(database, supplier.geographic_place_id),
    )


@router.get("/{supplier_id}", response_model=SupplierDetailResponse, operation_id="getSupplier")
def read(
    supplier_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SupplierDetailResponse:
    return get_supplier_detail(database, _require_supplier(database, supplier_id))


@router.put("/{supplier_id}", response_model=SupplierResponse, operation_id="updateSupplier")
def update(
    supplier_id: UUID,
    payload: SupplierUpdate,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SupplierResponse:
    require_owner(actor)
    try:
        updated = update_supplier(database, _require_supplier(database, supplier_id), payload)
    except SupplierGeographicPlaceError as error:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": error.code, "message": error.message},
        ) from error
    return SupplierResponse.from_model(
        updated,
        geographic_place_path=supplier_place_path(database, updated.geographic_place_id),
    )


@router.post(
    "/{supplier_id}/retire",
    response_model=SupplierResponse,
    operation_id="retireSupplier",
)
def retire(
    supplier_id: UUID,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SupplierResponse:
    require_owner(actor)
    retired = set_supplier_retired(database, _require_supplier(database, supplier_id), retired=True)
    return SupplierResponse.from_model(
        retired,
        geographic_place_path=supplier_place_path(database, retired.geographic_place_id),
    )


@router.post(
    "/{supplier_id}/reactivate",
    response_model=SupplierResponse,
    operation_id="reactivateSupplier",
)
def reactivate(
    supplier_id: UUID,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> SupplierResponse:
    require_owner(actor)
    reactivated = set_supplier_retired(
        database, _require_supplier(database, supplier_id), retired=False
    )
    return SupplierResponse.from_model(
        reactivated,
        geographic_place_path=supplier_place_path(database, reactivated.geographic_place_id),
    )
