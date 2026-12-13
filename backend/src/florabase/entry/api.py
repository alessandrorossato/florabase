"""ENTRY-FLOW-001 REST endpoint (internal under API-001)."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from florabase.acquisitions.service import AcquisitionConflictError, AcquisitionNotFoundError
from florabase.auth.dependencies import AuthenticatedActor, require_csrf, require_owner
from florabase.db.session import get_database_session
from florabase.entry.schemas import EntryAcquireRequest, EntryAcquireResponse
from florabase.entry.service import EntryError, entry_acquire
from florabase.locations.service import LocationIntegrityError, LocationNotFoundError
from florabase.orders.service import OrderError
from florabase.plants.service import PlantDomainConflictError, PlantReferenceNotFoundError
from florabase.propagation.service import PropagationConflictError, PropagationNotFoundError
from florabase.quick_add.service import QuickAddError
from florabase.seed_lots.service import SeedLotDomainConflictError, SeedLotReferenceNotFoundError
from florabase.suppliers.service import SupplierGeographicPlaceError
from florabase.taxonomy.api import Source
from florabase.taxonomy.service import TaxonomyConflictError, TaxonomyNotFoundError
from florabase.taxonomy.source import SourceUnavailableError

router = APIRouter(prefix="/entry", tags=["entry"])
Database = Annotated[Session, Depends(get_database_session, scope="function")]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]

_LOCATION_PREFIX: dict[str, str] = {
    "seed_lot": "seed-lots",
    "plant": "plants",
    "plant_group": "plant-groups",
    "vegetative_lot": "vegetative-lots",
}


@router.post(
    "/acquire",
    response_model=EntryAcquireResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="entryAcquire",
    responses={
        404: {
            "description": (
                "Referenced identity, supplier, order, location, place, or acquisition not found"
            )
        },
        409: {
            "description": (
                "Conflict with existing identity, link, order, supplier, location, or accession"
            )
        },
        422: {"description": "Invalid payload or WFO choice mismatch"},
        503: {"description": "WFO index unavailable for a picked WFO name"},
    },
)
def acquire_entry(
    payload: EntryAcquireRequest,
    response: Response,
    database: Database,
    actor: Writer,
    source: Source,
) -> EntryAcquireResponse:
    """Create a newly acquired seed lot, plant, plant group, or vegetative lot atomically."""
    require_owner(actor)
    try:
        result = entry_acquire(database, payload, source, actor_user_id=actor.user_id)
    except (EntryError, QuickAddError) as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
    except OrderError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
    except (
        SeedLotReferenceNotFoundError,
        PlantReferenceNotFoundError,
        PropagationNotFoundError,
        SupplierGeographicPlaceError,
        AcquisitionNotFoundError,
    ) as error:
        raise HTTPException(404, {"code": error.code, "message": error.message}) from error
    except LocationNotFoundError as error:
        raise HTTPException(404, {"code": "location_not_found", "message": str(error)}) from error
    except (
        SeedLotDomainConflictError,
        PlantDomainConflictError,
        PropagationConflictError,
        LocationIntegrityError,
        AcquisitionConflictError,
    ) as error:
        raise HTTPException(409, {"code": error.code, "message": error.message}) from error
    except SourceUnavailableError as error:
        raise HTTPException(
            503,
            {
                "code": "taxonomy_unavailable",
                "message": "The WFO index is not available. Save without the WFO link.",
            },
        ) from error
    except TaxonomyNotFoundError as error:
        raise HTTPException(
            404, {"code": "botanical_identity_not_found", "message": str(error)}
        ) from error
    except TaxonomyConflictError as error:
        raise HTTPException(
            409,
            {
                "code": "taxonomy_conflict",
                "message": "The identity or its WFO link changed meanwhile. Try again.",
            },
        ) from error
    prefix = _LOCATION_PREFIX[result.record_kind]
    response.headers["Location"] = f"/api/v1/{prefix}/{result.record_id}"
    return result
