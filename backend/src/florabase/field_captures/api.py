"""FIELD-CAPTURE-001: HTTP endpoints for idempotent field captures, drafts, and photo upload."""

from collections.abc import Callable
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
from florabase.auth.demo_readonly import raise_demo_readonly
from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.collection_photos.schemas import LocalPhotoResponse
from florabase.collection_photos.service import CollectionPhotoError
from florabase.core.config import Settings, get_settings
from florabase.db.session import get_database_session
from florabase.field_captures.schemas import (
    FieldCaptureDraftAttachRequest,
    FieldCaptureDraftAttachResponse,
    FieldCaptureDraftCompleteNewRequest,
    FieldCaptureDraftCreate,
    FieldCaptureDraftListResponse,
    FieldCaptureDraftPhotoResponse,
    FieldCaptureDraftResponse,
    FieldCaptureRequest,
    FieldCaptureResponse,
)
from florabase.field_captures.service import (
    FieldCaptureError,
    attach_field_capture_draft,
    attach_field_capture_draft_photo,
    attach_field_capture_photo,
    complete_field_capture_draft_as_new,
    create_field_capture,
    create_field_capture_draft,
    discard_field_capture_draft,
    get_field_capture_draft,
    list_field_capture_drafts,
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
Reader = Annotated[AuthenticatedActor, Depends(require_authenticated_actor)]
Writer = Annotated[AuthenticatedActor, Depends(require_csrf)]
Storage = Annotated[AttachmentStorage, Depends(get_attachment_storage)]


def _raise_photo_error(error: CollectionPhotoError) -> HTTPException:
    error_status = getattr(error, "status", 409)
    return HTTPException(error_status, {"code": error.code, "message": error.message})


def _run_capture_operation(
    action: Callable[[], FieldCaptureResponse], response: Response
) -> FieldCaptureResponse:
    try:
        with acquisition_errors():
            result = action()
    except FieldCaptureError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
    except QuickAddError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
    except CollectionPhotoError as error:
        raise _raise_photo_error(error) from error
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
    "",
    response_model=FieldCaptureResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createFieldCapture",
    responses={
        404: {"description": "Botanical identity, Location or ProvenanceSite not found"},
        409: {
            "description": "Idempotency key reused with different payload or concurrent conflict"
        },
        410: {"description": "Replayed capture's record was deleted"},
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
    return _run_capture_operation(
        lambda: create_field_capture(
            database,
            payload,
            idempotency_key=idempotency_key or "",
            actor=actor,
            source=source,
        ),
        response,
    )


@router.post(
    "/drafts",
    response_model=FieldCaptureDraftResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createFieldCaptureDraft",
    responses={
        409: {"description": "Idempotency key reused with a different draft payload"},
        422: {"description": "Invalid draft payload or missing/invalid Idempotency-Key"},
    },
)
def post_field_capture_draft(
    payload: FieldCaptureDraftCreate,
    response: Response,
    database: Database,
    actor: Writer,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> FieldCaptureDraftResponse:
    """Create an open save-for-later field capture draft idempotently."""
    require_owner(actor)
    try:
        result = create_field_capture_draft(
            database,
            payload,
            idempotency_key=idempotency_key or "",
            actor=actor,
        )
    except FieldCaptureError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
    if result.replayed:
        response.headers["Idempotency-Replayed"] = "true"
    return result


@router.get(
    "/drafts",
    response_model=FieldCaptureDraftListResponse,
    operation_id="listFieldCaptureDrafts",
)
def get_field_capture_drafts(
    database: Database,
    actor: Reader,
    settings: Annotated[Settings | None, Depends(get_settings)] = None,
) -> FieldCaptureDraftListResponse:
    """List open save-for-later drafts for the current owner with thumbnail URLs."""
    if settings is not None and settings.demo_readonly:
        raise_demo_readonly()
    require_owner(actor)
    return list_field_capture_drafts(database, actor=actor)


@router.get(
    "/drafts/{draft_id}",
    response_model=FieldCaptureDraftResponse,
    operation_id="getFieldCaptureDraft",
    responses={404: {"description": "Field capture draft not found"}},
)
def get_field_capture_draft_detail(
    draft_id: UUID,
    database: Database,
    actor: Reader,
    settings: Annotated[Settings | None, Depends(get_settings)] = None,
) -> FieldCaptureDraftResponse:
    """Fetch a single field capture draft owned by the current user."""
    if settings is not None and settings.demo_readonly:
        raise_demo_readonly()
    require_owner(actor)
    try:
        return get_field_capture_draft(database, draft_id=draft_id, actor=actor)
    except FieldCaptureError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error


@router.post(
    "/drafts/{draft_id}/photo",
    response_model=FieldCaptureDraftPhotoResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="uploadFieldCaptureDraftPhoto",
    responses={
        404: {"description": "Field capture draft not found"},
        409: {"description": "Draft is not open or a different photo is already attached"},
        413: {"description": "Photo exceeds maximum attachment size"},
        415: {"description": "Unsupported image media type"},
        422: {"description": "Invalid or malformed image"},
    },
)
def post_field_capture_draft_photo(
    draft_id: UUID,
    database: Database,
    actor: Writer,
    storage: Storage,
    file: Annotated[UploadFile, File()],
) -> FieldCaptureDraftPhotoResponse:
    """Attach the photo to an open draft idempotently with lossless location stripping."""
    require_owner(actor)
    try:
        return attach_field_capture_draft_photo(
            database,
            storage,
            draft_id=draft_id,
            actor=actor,
            upload=file,
        )
    except FieldCaptureError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
    except AttachmentStorageError as error:
        raise attachment_http_error(error) from error


@router.post(
    "/drafts/{draft_id}/complete-new",
    response_model=FieldCaptureResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="completeFieldCaptureDraftAsNew",
    responses={
        404: {"description": "Draft, botanical identity, location or provenance site not found"},
        409: {"description": "Draft not open or idempotency key conflict"},
        422: {"description": "Invalid completion payload or missing/invalid Idempotency-Key"},
        503: {"description": "WFO index unavailable for a picked WFO name"},
    },
)
def post_complete_field_capture_draft(
    draft_id: UUID,
    payload: FieldCaptureDraftCompleteNewRequest,
    response: Response,
    database: Database,
    actor: Writer,
    source: Source,
    storage: Storage,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> FieldCaptureResponse:
    """Complete an open draft as a new material/identity/site/acquisition and move its photo."""
    require_owner(actor)
    return _run_capture_operation(
        lambda: complete_field_capture_draft_as_new(
            database,
            storage,
            draft_id=draft_id,
            payload=payload,
            idempotency_key=idempotency_key or "",
            actor=actor,
            source=source,
        ),
        response,
    )


@router.post(
    "/drafts/{draft_id}/attach",
    response_model=FieldCaptureDraftAttachResponse,
    operation_id="attachFieldCaptureDraft",
    responses={
        404: {"description": "Draft or target collection record not found"},
        409: {"description": "Draft not open, has no photo, or duplicate link"},
    },
)
def post_attach_field_capture_draft(
    draft_id: UUID,
    payload: FieldCaptureDraftAttachRequest,
    database: Database,
    actor: Writer,
    storage: Storage,
) -> FieldCaptureDraftAttachResponse:
    """Attach an open draft's photo to an existing collection record without altering provenance."""
    require_owner(actor)
    try:
        return attach_field_capture_draft(
            database,
            storage,
            draft_id=draft_id,
            payload=payload,
            actor=actor,
        )
    except FieldCaptureError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
    except CollectionPhotoError as error:
        raise _raise_photo_error(error) from error


@router.post(
    "/drafts/{draft_id}/discard",
    response_model=FieldCaptureDraftResponse,
    operation_id="discardFieldCaptureDraft",
    responses={
        404: {"description": "Field capture draft not found"},
        409: {"description": "Draft has already been completed or discarded"},
    },
)
def post_discard_field_capture_draft(
    draft_id: UUID,
    database: Database,
    actor: Writer,
    storage: Storage,
) -> FieldCaptureDraftResponse:
    """Discard an open draft and delete its unreferenced photo."""
    require_owner(actor)
    try:
        return discard_field_capture_draft(
            database,
            storage,
            draft_id=draft_id,
            actor=actor,
        )
    except FieldCaptureError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error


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
def post_field_capture_photo(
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
        return attach_field_capture_photo(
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
        raise _raise_photo_error(error) from error
