"""FIELD-CAPTURE-001: HTTP endpoints for idempotent field capture and photo upload."""

from typing import Annotated
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Response,
    UploadFile,
    status,
)
from sqlalchemy.orm import Session

from florabase.acquisitions.http import acquisition_errors
from florabase.attachments.api import _http_error as attachment_http_error
from florabase.attachments.api import get_attachment_storage
from florabase.attachments.storage import AttachmentStorage, AttachmentStorageError
from florabase.auth.dependencies import AuthenticatedActor, require_csrf, require_owner
from florabase.collection_photos.schemas import LocalPhotoResponse
from florabase.collection_photos.service import CollectionPhotoError
from florabase.db.session import get_database_session
from florabase.field_captures.schemas import FieldCaptureRequest, FieldCaptureResponse
from florabase.field_captures.service import (
    FieldCaptureError,
    attach_field_capture_photo,
    create_field_capture,
    record_location_header,
)
from florabase.plants.service import PlantDomainConflictError, PlantReferenceNotFoundError
from florabase.propagation.service import PropagationConflictError, PropagationNotFoundError
from florabase.provenance_sites.service import ProvenanceSiteError
from florabase.quick_add.service import QuickAddError
from florabase.seed_lots.service import SeedLotDomainConflictError, SeedLotReferenceNotFoundError
from florabase.taxonomy.api import Source
from florabase.taxonomy.service import TaxonomyConflictError, TaxonomyNotFoundError
from florabase.taxonomy.source import SourceUnavailableError

router = APIRouter(prefix="/field-captures", tags=["field captures"])
Database = Annotated[Session, Depends(get_database_session, scope="function")]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]
Storage = Annotated[AttachmentStorage, Depends(get_attachment_storage)]


@router.post(
    "",
    response_model=FieldCaptureResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createFieldCapture",
    responses={
        404: {"description": "Botanical identity, Location or ProvenanceSite not found"},
        409: {
            "description": "Idempotency key reused with different payload or concurrent conflict"
        },
        422: {"description": "Invalid capture payload or missing/invalid Idempotency-Key"},
        503: {"description": "WFO index unavailable for a picked WFO name"},
    },
)
def post_field_capture(
    payload: FieldCaptureRequest,
    response: Response,
    database: Database,
    actor: Writer,
    source: Source,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> FieldCaptureResponse:
    """Create a field-captured material, identity, provenance site and W acquisition atomically."""
    require_owner(actor)
    try:
        with acquisition_errors():
            result = create_field_capture(
                database,
                payload,
                idempotency_key=idempotency_key or "",
                actor=actor,
                source=source,
            )
    except FieldCaptureError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
    except QuickAddError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
    except (
        PlantReferenceNotFoundError,
        SeedLotReferenceNotFoundError,
        PropagationNotFoundError,
        ProvenanceSiteError,
    ) as error:
        raise HTTPException(404, {"code": error.code, "message": error.message}) from error
    except (
        PlantDomainConflictError,
        SeedLotDomainConflictError,
        PropagationConflictError,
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

    response.headers["Location"] = record_location_header(result.record_kind, result.record_id)
    if result.replayed:
        response.headers["Idempotency-Replayed"] = "true"
    return result


@router.post(
    "/{capture_id}/photo",
    response_model=LocalPhotoResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="attachFieldCapturePhoto",
    responses={
        404: {"description": "Field capture not found"},
        409: {"description": "A different photo is already attached to this capture"},
        410: {"description": "Captured collection record was deleted before photo arrived"},
        413: {"description": "Photo exceeds maximum attachment size"},
        415: {"description": "Unsupported image media type"},
        422: {"description": "Invalid or malformed image"},
    },
)
async def post_field_capture_photo(
    capture_id: UUID,
    database: Database,
    actor: Writer,
    storage: Storage,
    file: Annotated[UploadFile, File()],
    caption: Annotated[str | None, Form(max_length=500)] = None,
) -> LocalPhotoResponse:
    """Attach the field capture photo idempotently with lossless location metadata stripping."""
    require_owner(actor)
    normalized_caption = " ".join(caption.split()) if caption else None
    try:
        return await attach_field_capture_photo(
            database,
            storage,
            capture_id=capture_id,
            actor=actor,
            upload=file,
            caption=normalized_caption or None,
        )
    except FieldCaptureError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
    except AttachmentStorageError as error:
        raise attachment_http_error(error) from error
    except CollectionPhotoError as error:
        raise HTTPException(409, {"code": error.code, "message": error.message}) from error
