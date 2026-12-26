from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from fastapi import HTTPException, Response, UploadFile

from florabase.attachments.storage import AttachmentStorageError
from florabase.collection_photos import api
from florabase.collection_photos.model import ExternalImageReference
from florabase.collection_photos.schemas import (
    ExternalCoverResponse,
    ExternalCoverWrite,
    ExternalImageCreate,
    ExternalImageUpdate,
    LocalPhotoResponse,
    LocalPhotoUpdate,
    PrimaryPhotoResponse,
    PrimaryPhotoSelection,
)
from florabase.collection_photos.service import CollectionPhotoError
from florabase.media.fetch import ExternalFetchError


def local_response() -> LocalPhotoResponse:
    now = datetime.now(UTC)
    attachment_id = uuid7()
    return LocalPhotoResponse(
        id=uuid7(),
        attachment_id=attachment_id,
        original_filename="leaf.png",
        media_type="image/png",
        caption=None,
        attribution=None,
        deletion_pending=False,
        content_url=f"/api/v1/attachments/{attachment_id}/content",
        created_at=now,
        updated_at=now,
    )


def external_reference() -> ExternalImageReference:
    now = datetime.now(UTC)
    return ExternalImageReference(
        id=uuid7(),
        plant_id=uuid7(),
        display_order=0,
        image_url="https://images.example.test/leaf.jpg",
        source_url="https://example.test/source",
        attribution="Author",
        caption=None,
        created_at=now,
        updated_at=now,
    )


def external_cover() -> ExternalCoverResponse:
    now = datetime.now(UTC)
    return ExternalCoverResponse(
        id=uuid7(),
        image_url="https://images.example.test/cover.jpg",
        source_url="https://example.test/cover",
        attribution="Cover author",
        licence_label=None,
        licence_url=None,
        created_at=now,
        updated_at=now,
    )


def test_list_create_and_upload_routes(monkeypatch: pytest.MonkeyPatch) -> None:
    target_id = uuid7()
    local = local_response()
    external = external_reference()
    actor = MagicMock(owner=True)
    database = MagicMock()

    monkeypatch.setattr(api, "list_photos", lambda *_args: [local, external])
    listed = api.list_collection_photos("plant", target_id, actor, database)
    assert [item.kind for item in listed] == ["local", "external"]

    upload = MagicMock(return_value=local)
    monkeypatch.setattr(api, "upload_local_photo", upload)
    response = Response()
    result = api.upload_collection_photo(
        "plant",
        target_id,
        response,
        actor,
        database,
        MagicMock(),
        MagicMock(spec=UploadFile),
        " caption ",
        " credit ",
    )
    assert result.id == local.id
    assert response.headers["location"].endswith(str(local.id))

    monkeypatch.setattr(api, "create_external_image", lambda *_args: external)
    response = Response()
    created = api.create_external_image_reference(
        "plant",
        target_id,
        ExternalImageCreate(
            image_url=external.image_url,
            source_url=external.source_url,
            attribution=external.attribution,
        ),
        response,
        actor,
        database,
    )
    assert created.id == external.id
    assert response.headers["location"].endswith(str(external.id))


def test_update_and_delete_routes(monkeypatch: pytest.MonkeyPatch) -> None:
    local = local_response()
    external = external_reference()
    actor = MagicMock(owner=True)
    database = MagicMock()
    attachment = MagicMock()
    photo = MagicMock()
    monkeypatch.setattr(api, "get_local_photo", lambda *_args: (photo, attachment))
    monkeypatch.setattr(api, "update_local_photo", lambda *_args: local)
    assert (
        api.update_collection_photo(
            local.id,
            LocalPhotoUpdate(caption="Leaf", attribution=None),
            actor,
            database,
        ).id
        == local.id
    )

    monkeypatch.setattr(api, "get_external_image", lambda *_args: external)
    monkeypatch.setattr(api, "update_external_image", lambda *_args: external)
    updated = api.update_external_image_reference(
        external.id,
        ExternalImageUpdate(
            image_url=external.image_url,
            source_url=external.source_url,
            attribution="Updated author",
        ),
        actor,
        database,
    )
    assert updated.kind == "external"

    monkeypatch.setattr(api, "delete_local_photo", lambda *_args: True)
    assert api.delete_collection_photo(local.id, actor, database, MagicMock()).status_code == 204
    delete_external = MagicMock()
    monkeypatch.setattr(api, "delete_external_image", delete_external)
    assert api.delete_external_image_reference(external.id, actor, database).status_code == 204
    delete_external.assert_called_once_with(database, external)


def test_route_errors_are_normalized(monkeypatch: pytest.MonkeyPatch) -> None:
    actor = MagicMock(owner=True)
    database = MagicMock()
    target_id = uuid7()

    def fail(*_args: object) -> None:
        raise CollectionPhotoError("photo_target_not_found", "missing")

    monkeypatch.setattr(api, "list_photos", fail)
    with pytest.raises(HTTPException) as missing_target:
        api.list_collection_photos("event", target_id, actor, database)
    assert missing_target.value.status_code == 404

    monkeypatch.setattr(api, "get_local_photo", lambda *_args: None)
    with pytest.raises(HTTPException) as missing_local:
        api.update_collection_photo(target_id, LocalPhotoUpdate(), actor, database)
    assert missing_local.value.status_code == 404

    monkeypatch.setattr(api, "get_external_image", lambda *_args: None)
    with pytest.raises(HTTPException) as missing_external:
        api.delete_external_image_reference(target_id, actor, database)
    assert missing_external.value.status_code == 404

    monkeypatch.setattr(api, "delete_local_photo", lambda *_args: False)
    with pytest.raises(HTTPException) as delete_missing:
        api.delete_collection_photo(target_id, actor, database, MagicMock())
    assert delete_missing.value.status_code == 404

    with pytest.raises(HTTPException) as forbidden:
        api.delete_collection_photo(target_id, MagicMock(owner=False), database, MagicMock())
    assert forbidden.value.status_code == 403


def test_primary_photo_routes_normalize_selection_and_target_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target_id, photo_id = uuid7(), uuid7()
    actor = MagicMock(owner=True)
    database, storage = MagicMock(), MagicMock()
    primary = PrimaryPhotoResponse(kind="external", photo_id=photo_id, thumbnail_url=None)
    monkeypatch.setattr(api, "read_primary", lambda *_args: primary)
    assert api.get_collection_primary_photo("plant", target_id, actor, database) == primary

    selection = PrimaryPhotoSelection(kind="external", photo_id=photo_id)
    monkeypatch.setattr(api, "set_primary", lambda *_args: primary)
    assert (
        api.set_collection_primary_photo("plant", target_id, selection, actor, database, storage)
        == primary
    )
    monkeypatch.setattr(api, "clear_primary", lambda *_args: None)
    assert (
        api.clear_collection_primary_photo("plant", target_id, actor, database).status_code == 204
    )

    def missing(*_args: object) -> None:
        raise CollectionPhotoError("primary_photo_not_found", "missing photo")

    monkeypatch.setattr(api, "set_primary", missing)
    with pytest.raises(HTTPException) as not_found:
        api.set_collection_primary_photo("plant", target_id, selection, actor, database, storage)
    assert not_found.value.status_code == 404

    monkeypatch.setattr(api, "clear_primary", missing)
    with pytest.raises(HTTPException) as clear_error:
        api.clear_collection_primary_photo("plant", target_id, actor, database)
    assert clear_error.value.status_code == 404


def test_local_photo_thumbnail_private_validator_and_failures(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    photo_id = uuid7()
    actor, database, storage = MagicMock(), MagicMock(), MagicMock()
    attachment = MagicMock(
        state="active", sha256="b" * 64, storage_key="objects/bb/" + "b" * 32, byte_size=24
    )
    monkeypatch.setattr(api, "get_local_photo", lambda *_args: (MagicMock(), attachment))
    storage.active_path.return_value = Path("/tmp/review-image")
    render = MagicMock(return_value=b"webp")
    from florabase.media import service as media

    monkeypatch.setattr(media, "asset_thumbnail", render)
    monkeypatch.setattr(media, "require_asset", lambda *_args, **_kwargs: MagicMock())
    monkeypatch.setattr(media, "require_active", lambda *_args: None)

    response = api.get_collection_photo_thumbnail(photo_id, actor, database, storage)
    assert response.status_code == 200
    assert response.media_type == "image/webp"
    assert response.headers["Cache-Control"].startswith("private")
    assert response.headers["Vary"] == "Cookie"
    assert response.headers["X-Content-Type-Options"] == "nosniff"

    etag = response.headers["ETag"]
    cached = api.get_collection_photo_thumbnail(
        photo_id, actor, database, storage, if_none_match=f"W/{etag}"
    )
    assert cached.status_code == 304
    assert render.call_count == 1

    monkeypatch.setattr(api, "get_local_photo", lambda *_args: None)
    with pytest.raises(HTTPException) as missing:
        api.get_collection_photo_thumbnail(photo_id, actor, database, storage)
    assert missing.value.status_code == 404

    monkeypatch.setattr(api, "get_local_photo", lambda *_args: (MagicMock(), attachment))
    storage.active_path.side_effect = AttachmentStorageError("missing", "file unavailable")
    with pytest.raises(HTTPException) as unavailable:
        api.get_collection_photo_thumbnail(photo_id, actor, database, storage)
    assert unavailable.value.status_code == 503


def test_photo_upload_validation_and_storage_errors_are_normalized(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    target_id = uuid7()
    actor, database, storage, response = MagicMock(owner=True), MagicMock(), MagicMock(), Response()
    file = MagicMock(spec=UploadFile)
    with pytest.raises(HTTPException) as invalid:
        api.upload_collection_photo(
            "plant", target_id, response, actor, database, storage, file, "x" * 2001
        )
    assert invalid.value.status_code == 422

    def fail(*_args: object) -> None:
        raise AttachmentStorageError("invalid_image", "unsupported image")

    monkeypatch.setattr(api, "upload_local_photo", fail)
    with pytest.raises(HTTPException) as failed_upload:
        api.upload_collection_photo("plant", target_id, response, actor, database, storage, file)
    assert failed_upload.value.status_code == 422


def test_identity_cover_routes_are_narrow_and_normalized(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    identity_id = uuid7()
    actor = MagicMock(owner=True)
    database = MagicMock()
    storage = MagicMock()
    cover = external_cover()
    monkeypatch.setattr(api, "read_identity_cover", lambda *_args: None)
    assert api.get_botanical_identity_cover_image(identity_id, actor, database) is None

    local = local_response()
    local_upload = MagicMock(return_value=local)
    monkeypatch.setattr(api, "set_local_identity_cover", local_upload)
    response = Response()
    created = api.set_local_botanical_identity_cover_image(
        identity_id,
        response,
        actor,
        database,
        storage,
        MagicMock(spec=UploadFile),
    )
    assert created.kind == "local"
    assert response.headers["location"].endswith("/cover-image")

    monkeypatch.setattr(api, "set_external_identity_cover", lambda *_args: cover)
    saved = api.set_external_botanical_identity_cover_image(
        identity_id,
        ExternalCoverWrite(
            image_url=cover.image_url,
            source_url=cover.source_url,
            attribution=cover.attribution,
            privacy_acknowledged=True,
        ),
        actor,
        database,
        storage,
    )
    assert saved.kind == "external"

    monkeypatch.setattr(api, "delete_identity_cover", lambda *_args: True)
    assert (
        api.delete_botanical_identity_cover_image(identity_id, actor, database, storage).status_code
        == 204
    )

    monkeypatch.setattr(api, "delete_identity_cover", lambda *_args: False)
    with pytest.raises(HTTPException) as missing:
        api.delete_botanical_identity_cover_image(identity_id, actor, database, storage)
    assert missing.value.status_code == 404


def test_external_cover_download_failure_is_a_named_422(monkeypatch: pytest.MonkeyPatch) -> None:
    refusal = ExternalFetchError("The external image is unavailable. Try again.")
    monkeypatch.setattr(api, "set_external_identity_cover", MagicMock(side_effect=refusal))
    with pytest.raises(HTTPException) as caught:
        api.set_external_botanical_identity_cover_image(
            uuid7(), MagicMock(), MagicMock(owner=True), MagicMock(), MagicMock()
        )
    assert caught.value.status_code == 422
    assert "external_fetch_failed" in str(caught.value.detail)
    assert "The external image is unavailable. Try again." in str(caught.value.detail)


def test_local_identity_cover_thumbnail_has_private_validator_and_no_resize_api(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    identity_id = uuid7()
    actor = MagicMock(owner=True)
    database = MagicMock()
    storage = MagicMock()
    attachment = MagicMock(
        sha256="a" * 64,
        storage_key="objects/aa/" + "a" * 32,
        byte_size=1024,
    )
    storage.active_path.return_value = MagicMock()
    monkeypatch.setattr(api, "local_identity_cover_attachment", lambda *_args: attachment)
    render = MagicMock(return_value=b"webp-thumbnail")
    from florabase.media import service as media

    monkeypatch.setattr(media, "asset_thumbnail", render)
    monkeypatch.setattr(media, "require_asset", lambda *_args, **_kwargs: MagicMock())
    monkeypatch.setattr(media, "require_active", lambda *_args: None)

    response = api.get_botanical_identity_cover_thumbnail(
        identity_id, actor, database, storage, None
    )
    assert response.status_code == 200
    assert response.media_type == "image/webp"
    assert response.headers["cache-control"].startswith("private,")
    etag = response.headers["etag"]
    assert attachment.sha256 in etag
    render.assert_called_once()

    render.reset_mock()
    cached = api.get_botanical_identity_cover_thumbnail(identity_id, actor, database, storage, etag)
    assert cached.status_code == 304
    render.assert_not_called()

    monkeypatch.setattr(api, "local_identity_cover_attachment", lambda *_args: None)
    with pytest.raises(HTTPException) as unavailable:
        api.get_botanical_identity_cover_thumbnail(identity_id, actor, database, storage, None)
    assert unavailable.value.status_code == 404
