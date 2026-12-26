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
from pydantic import ValidationError
from sqlalchemy.orm import Session

from florabase.attachments.api import _http_error as attachment_http_error
from florabase.attachments.api import get_attachment_storage
from florabase.attachments.storage import AttachmentStorage, AttachmentStorageError
from florabase.auth.demo_readonly import demo_thumbnail_headers
from florabase.auth.dependencies import (
    AuthenticatedActor,
    require_authenticated_actor,
    require_csrf,
    require_owner,
)
from florabase.collection_photos.model import ExternalImageReference
from florabase.collection_photos.primary import (
    PrimaryTarget,
    clear_primary,
    read_primary,
    set_primary,
)
from florabase.collection_photos.schemas import (
    BotanicalIdentityCoverResponse,
    CollectionPhotoResponse,
    ExternalCoverResponse,
    ExternalCoverWrite,
    ExternalImageCreate,
    ExternalImageResponse,
    ExternalImageUpdate,
    LocalCoverResponse,
    LocalPhotoResponse,
    LocalPhotoUpdate,
    PhotoMetadataWrite,
    PrimaryPhotoResponse,
    PrimaryPhotoSelection,
)
from florabase.collection_photos.service import (
    CollectionPhotoError,
    TargetType,
    create_external_image,
    delete_external_image,
    delete_identity_cover,
    delete_local_photo,
    get_external_image,
    get_local_photo,
    list_photos,
    local_identity_cover_attachment,
    read_identity_cover,
    set_external_identity_cover,
    set_local_identity_cover,
    update_external_image,
    update_local_photo,
    upload_local_photo,
)
from florabase.core.config import Settings, get_settings
from florabase.db.session import get_database_session
from florabase.media.fetch import ExternalFetchError

router = APIRouter(tags=["collection photos"])


def _error(error: CollectionPhotoError) -> HTTPException:
    response_status = {
        "photo_target_not_found": status.HTTP_404_NOT_FOUND,
        "botanical_identity_not_found": status.HTTP_404_NOT_FOUND,
        "photo_deletion_pending": status.HTTP_409_CONFLICT,
        "attachment_content_missing": status.HTTP_409_CONFLICT,
        "cover_attachment_missing": status.HTTP_409_CONFLICT,
        "cover_external_metadata_missing": status.HTTP_409_CONFLICT,
        "primary_photo_not_found": status.HTTP_404_NOT_FOUND,
        "primary_photo_wrong_target": status.HTTP_409_CONFLICT,
        "primary_photo_unavailable": status.HTTP_409_CONFLICT,
    }.get(error.code, getattr(error, "status", status.HTTP_503_SERVICE_UNAVAILABLE))
    return HTTPException(
        status_code=response_status,
        detail={"code": error.code, "message": error.message},
    )


def _missing(kind: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": f"{kind}_not_found", "message": "Photo reference not found"},
    )


def _external_response(reference: ExternalImageReference) -> ExternalImageResponse:
    return ExternalImageResponse.model_validate(reference, from_attributes=True)


@router.get(
    "/collection-records/{target_type}/{target_id}/primary-photo",
    response_model=PrimaryPhotoResponse | None,
    operation_id="getCollectionPrimaryPhoto",
)
def get_collection_primary_photo(
    target_type: PrimaryTarget,
    target_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> PrimaryPhotoResponse | None:
    try:
        return read_primary(database, target_type, target_id)
    except CollectionPhotoError as error:
        raise _error(error) from error


@router.put(
    "/collection-records/{target_type}/{target_id}/primary-photo",
    response_model=PrimaryPhotoResponse,
    operation_id="setCollectionPrimaryPhoto",
)
def set_collection_primary_photo(
    target_type: PrimaryTarget,
    target_id: UUID,
    payload: PrimaryPhotoSelection,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
) -> PrimaryPhotoResponse:
    require_owner(actor)
    try:
        return set_primary(database, storage, target_type, target_id, payload)
    except CollectionPhotoError as error:
        raise _error(error) from error


@router.delete(
    "/collection-records/{target_type}/{target_id}/primary-photo",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="clearCollectionPrimaryPhoto",
)
def clear_collection_primary_photo(
    target_type: PrimaryTarget,
    target_id: UUID,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> Response:
    require_owner(actor)
    try:
        clear_primary(database, target_type, target_id)
    except CollectionPhotoError as error:
        raise _error(error) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/collection-photos/local/{photo_id}/thumbnail",
    response_class=Response,
    responses={
        200: {"content": {"image/webp": {}}, "description": "Bounded local photo thumbnail"}
    },
    operation_id="getCollectionPhotoThumbnail",
)
def get_collection_photo_thumbnail(
    photo_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
    if_none_match: Annotated[str | None, Header()] = None,
    settings: Annotated[Settings | None, Depends(get_settings)] = None,
) -> Response:
    row = get_local_photo(database, photo_id)
    if row is None or row[1].state != "active":
        raise _missing("collection_photo_thumbnail")
    from florabase.media.service import asset_thumbnail, require_active, require_asset

    demo_readonly = bool(settings and settings.demo_readonly)
    asset = require_asset(database, row[0].media_asset_id, lock=not demo_readonly)
    require_active(database, asset)
    attachment = row[1]
    etag = f'"collection-photo-{attachment.sha256}-320-webp-v1"'
    headers = demo_thumbnail_headers(etag, demo_readonly=demo_readonly)
    try:
        storage.active_path(attachment.storage_key, attachment.byte_size)
        validators = {value.strip() for value in (if_none_match or "").split(",")}
        if "*" in validators or etag in validators or f"W/{etag}" in validators:
            return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
        content = asset_thumbnail(storage, asset, attachment)
        return Response(content=content, media_type="image/webp", headers=headers)
    except AttachmentStorageError as error:
        raise attachment_http_error(error) from error


@router.get(
    "/botanical-identities/{botanical_identity_id}/cover-image",
    response_model=BotanicalIdentityCoverResponse | None,
    operation_id="getBotanicalIdentityCoverImage",
)
def get_botanical_identity_cover_image(
    botanical_identity_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> LocalCoverResponse | ExternalCoverResponse | None:
    try:
        return read_identity_cover(database, botanical_identity_id)
    except CollectionPhotoError as error:
        raise _error(error) from error


@router.get(
    "/botanical-identities/{botanical_identity_id}/cover-image/thumbnail",
    response_class=Response,
    responses={
        200: {
            "content": {"image/webp": {}},
            "description": "Bounded local BotanicalIdentity cover thumbnail",
        }
    },
    operation_id="getBotanicalIdentityCoverThumbnail",
)
def get_botanical_identity_cover_thumbnail(
    botanical_identity_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
    if_none_match: Annotated[str | None, Header()] = None,
    settings: Annotated[Settings | None, Depends(get_settings)] = None,
) -> Response:
    try:
        attachment = local_identity_cover_attachment(database, botanical_identity_id)
        if attachment is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail={
                    "code": "botanical_identity_cover_thumbnail_not_available",
                    "message": "A local cover thumbnail is not available",
                },
            )
        demo_readonly = bool(settings and settings.demo_readonly)
        etag = f'"cover-{attachment.sha256}-320-webp-v1"'
        headers = demo_thumbnail_headers(etag, demo_readonly=demo_readonly)
        from sqlalchemy import select

        from florabase.collection_photos.model import MediaAsset
        from florabase.media.service import asset_thumbnail, require_active

        stmt = select(MediaAsset).where(MediaAsset.attachment_id == attachment.id)
        if not demo_readonly:
            stmt = stmt.with_for_update()
        asset = database.scalar(stmt)
        if asset is None:
            raise _missing("botanical_identity_cover_thumbnail")
        require_active(database, asset)
        storage.active_path(attachment.storage_key, attachment.byte_size)
        validators = {validator.strip() for validator in (if_none_match or "").split(",")}
        if "*" in validators or etag in validators or f"W/{etag}" in validators:
            return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
        content = asset_thumbnail(storage, asset, attachment)
        return Response(content=content, media_type="image/webp", headers=headers)
    except AttachmentStorageError as error:
        raise attachment_http_error(error) from error
    except CollectionPhotoError as error:
        raise _error(error) from error


@router.post(
    "/botanical-identities/{botanical_identity_id}/cover-image/local",
    response_model=LocalCoverResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="setLocalBotanicalIdentityCoverImage",
)
def set_local_botanical_identity_cover_image(
    botanical_identity_id: UUID,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
    file: Annotated[UploadFile, File(description="JPEG, PNG, or WebP identity cover")],
) -> LocalCoverResponse:
    require_owner(actor)
    try:
        result = set_local_identity_cover(database, storage, botanical_identity_id, file)
    except AttachmentStorageError as error:
        raise attachment_http_error(error) from error
    except CollectionPhotoError as error:
        raise _error(error) from error
    response.headers["Location"] = (
        f"/api/v1/botanical-identities/{botanical_identity_id}/cover-image"
    )
    return result


@router.put(
    "/botanical-identities/{botanical_identity_id}/cover-image/external",
    response_model=ExternalCoverResponse,
    operation_id="setExternalBotanicalIdentityCoverImage",
)
def set_external_botanical_identity_cover_image(
    botanical_identity_id: UUID,
    payload: ExternalCoverWrite,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
) -> ExternalCoverResponse:
    require_owner(actor)
    try:
        return set_external_identity_cover(database, storage, botanical_identity_id, payload)
    except ExternalFetchError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "external_fetch_failed", "message": str(error)},
        ) from error
    except AttachmentStorageError as error:
        raise attachment_http_error(error) from error
    except CollectionPhotoError as error:
        raise _error(error) from error


@router.delete(
    "/botanical-identities/{botanical_identity_id}/cover-image",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="deleteBotanicalIdentityCoverImage",
)
def delete_botanical_identity_cover_image(
    botanical_identity_id: UUID,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
) -> Response:
    require_owner(actor)
    try:
        if not delete_identity_cover(database, storage, botanical_identity_id):
            raise _missing("botanical_identity_cover")
    except AttachmentStorageError as error:
        raise attachment_http_error(error) from error
    except CollectionPhotoError as error:
        raise _error(error) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/collection-records/{target_type}/{target_id}/photos",
    response_model=list[CollectionPhotoResponse],
    operation_id="listCollectionPhotos",
)
def list_collection_photos(
    target_type: TargetType,
    target_id: UUID,
    _actor: Annotated[AuthenticatedActor, Depends(require_authenticated_actor)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> list[LocalPhotoResponse | ExternalImageResponse]:
    try:
        items = list_photos(database, target_type, target_id)
    except CollectionPhotoError as error:
        raise _error(error) from error
    return [
        item if isinstance(item, LocalPhotoResponse) else _external_response(item) for item in items
    ]


@router.post(
    "/collection-records/{target_type}/{target_id}/photos/local",
    response_model=LocalPhotoResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="uploadCollectionPhoto",
)
def upload_collection_photo(
    target_type: TargetType,
    target_id: UUID,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
    file: Annotated[UploadFile, File(description="JPEG, PNG, or WebP collection photo")],
    caption: Annotated[str | None, Form(max_length=2000)] = None,
    attribution: Annotated[str | None, Form(max_length=2000)] = None,
    licence_label: Annotated[str | None, Form(max_length=2000)] = None,
    licence_url: Annotated[str | None, Form(max_length=2048)] = None,
) -> LocalPhotoResponse:
    from florabase.media.schemas import AssetMetadataWrite

    require_owner(actor)
    try:
        metadata = PhotoMetadataWrite(caption=caption, attribution=attribution)
        asset_metadata = AssetMetadataWrite(
            attribution=metadata.attribution, licence_label=licence_label, licence_url=licence_url
        )
    except ValidationError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "code": "invalid_photo_metadata",
                "message": "Check the photo caption, attribution and licence",
            },
        ) from error
    try:
        result = upload_local_photo(
            database, storage, target_type, target_id, file, metadata, asset_metadata
        )
    except AttachmentStorageError as error:
        raise attachment_http_error(error) from error
    except CollectionPhotoError as error:
        raise _error(error) from error
    response.headers["Location"] = f"/api/v1/collection-photos/local/{result.id}"
    return result


@router.post(
    "/collection-records/{target_type}/{target_id}/photos/external",
    response_model=ExternalImageResponse,
    status_code=status.HTTP_201_CREATED,
    operation_id="createExternalImageReference",
)
def create_external_image_reference(
    target_type: TargetType,
    target_id: UUID,
    payload: ExternalImageCreate,
    response: Response,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> ExternalImageResponse:
    require_owner(actor)
    try:
        reference = create_external_image(database, target_type, target_id, payload)
    except CollectionPhotoError as error:
        raise _error(error) from error
    response.headers["Location"] = f"/api/v1/collection-photos/external/{reference.id}"
    return _external_response(reference)


@router.patch(
    "/collection-photos/local/{photo_id}",
    response_model=LocalPhotoResponse,
    operation_id="updateCollectionPhoto",
)
def update_collection_photo(
    photo_id: UUID,
    payload: LocalPhotoUpdate,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> LocalPhotoResponse:
    require_owner(actor)
    row = get_local_photo(database, photo_id)
    if row is None:
        raise _missing("collection_photo")
    try:
        return update_local_photo(database, *row, payload)
    except CollectionPhotoError as error:
        raise _error(error) from error


@router.patch(
    "/collection-photos/external/{reference_id}",
    response_model=ExternalImageResponse,
    operation_id="updateExternalImageReference",
)
def update_external_image_reference(
    reference_id: UUID,
    payload: ExternalImageUpdate,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> ExternalImageResponse:
    require_owner(actor)
    reference = get_external_image(database, reference_id)
    if reference is None:
        raise _missing("external_image_reference")
    return _external_response(update_external_image(database, reference, payload))


@router.delete(
    "/collection-photos/local/{photo_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="deleteCollectionPhoto",
)
def delete_collection_photo(
    photo_id: UUID,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
    storage: Annotated[AttachmentStorage, Depends(get_attachment_storage)],
) -> Response:
    require_owner(actor)
    try:
        if not delete_local_photo(database, storage, photo_id):
            raise _missing("collection_photo")
    except AttachmentStorageError as error:
        raise attachment_http_error(error) from error
    except CollectionPhotoError as error:
        raise _error(error) from error
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/collection-photos/external/{reference_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    operation_id="deleteExternalImageReference",
)
def delete_external_image_reference(
    reference_id: UUID,
    actor: Annotated[AuthenticatedActor, Depends(require_csrf)],
    database: Annotated[Session, Depends(get_database_session, scope="function")],
) -> Response:
    require_owner(actor)
    reference = get_external_image(database, reference_id)
    if reference is None:
        raise _missing("external_image_reference")
    delete_external_image(database, reference)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
