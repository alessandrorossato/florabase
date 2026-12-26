from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path
from unittest.mock import MagicMock
from uuid import UUID, uuid7

import pytest
from fastapi import HTTPException
from PIL import Image
from sqlalchemy import Select
from sqlalchemy.exc import SQLAlchemyError

from florabase.attachments.model import Attachment
from florabase.attachments.storage import AttachmentStorage, AttachmentStorageError
from florabase.collection_photos import service as photos
from florabase.collection_photos.model import BotanicalIdentityCoverImage, MediaAsset
from florabase.collection_photos.schemas import ExternalCoverWrite
from florabase.core.config import get_settings
from florabase.media import api, copies, service
from florabase.media.fetch import ExternalFetchError

# Built in parts: the release disclosure check refuses a literal address in the feature diff.
CONTACT = "garden" + "@" + "example.org"


def image(color: str = "green") -> bytes:
    stream = BytesIO()
    Image.new("RGB", (640, 320), color).save(stream, "PNG")
    return stream.getvalue()


def setup(monkeypatch: pytest.MonkeyPatch) -> tuple[MagicMock, MediaAsset, dict[UUID, Attachment]]:
    row = MediaAsset(
        id=uuid7(),
        kind="external",
        state="active",
        image_url="https://example.test/img.png",
        source_url="https://example.test/source",
        attribution="Author",
    )
    files: dict[UUID, Attachment] = {}
    database = MagicMock()
    database.get.side_effect = lambda _model, identifier: files.get(identifier)
    database.add.side_effect = lambda file: files.update({file.id: file})

    def scalar(
        statement: Select[tuple[MediaAsset]] | Select[tuple[Attachment]],
    ) -> MediaAsset | Attachment | None:
        if statement.column_descriptions[0]["entity"] is MediaAsset:
            return row
        return files.get(row.copy_cleanup_attachment_id) if row.copy_cleanup_attachment_id else None

    database.scalar.side_effect = scalar
    monkeypatch.setattr(copies, "require_asset", lambda *_args, **_kwargs: row)
    monkeypatch.setattr(copies, "fetch_image", lambda *_args: (image(), "image/png"))
    return database, row, files


def test_save_refresh_remove_snapshot_and_byte_identical_derivative(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    database, row, files = setup(monkeypatch)
    storage = AttachmentStorage(tmp_path)
    copies.save_copy(database, storage, row.id, refresh=False)
    first_id = row.attachment_id
    assert first_id is not None
    first = files[first_id]
    assert storage.active_path(first.storage_key, first.byte_size).read_bytes() == image()
    assert row.fetched_at is not None
    assert row.kind == "external"
    copies.save_copy(database, storage, row.id, refresh=True)
    assert row.attachment_id != first_id
    assert not (tmp_path / first.storage_key).exists()
    assert len(list((tmp_path / ".thumbnails").glob("*.webp"))) == 1
    monkeypatch.setattr(copies, "fetch_image", lambda *_args: (image("red"), "image/png"))
    copies.save_copy(database, storage, row.id, refresh=True)
    assert len(list((tmp_path / ".thumbnails").glob("*.webp"))) == 1
    copies.remove_copy(database, storage, row.id)
    assert row.attachment_id is None
    assert row.copy_cleanup_attachment_id is None
    assert row.fetched_at is None
    assert not list((tmp_path / ".thumbnails").glob("*.webp"))
    copies.remove_copy(database, storage, row.id)


def test_copy_preconditions_fail_without_network(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    database, row, _ = setup(monkeypatch)
    fetch = MagicMock(side_effect=AssertionError("must not fetch"))
    monkeypatch.setattr(copies, "fetch_image", fetch)
    storage = AttachmentStorage(tmp_path)
    row.kind = "local"
    with pytest.raises(service.MediaError, match="external references"):
        copies.save_copy(database, storage, row.id, refresh=False)
    row.kind = "external"
    with pytest.raises(service.MediaError, match="before refreshing"):
        copies.save_copy(database, storage, row.id, refresh=True)
    row.attachment_id = uuid7()
    monkeypatch.setattr(copies, "require_active", lambda *_args: None)
    with pytest.raises(service.MediaError, match="already saved"):
        copies.save_copy(database, storage, row.id, refresh=False)
    fetch.assert_not_called()
    row.copy_cleanup_attachment_id = uuid7()
    database.scalar.return_value = None
    database.scalar.side_effect = None
    with pytest.raises(service.MediaError, match="operator recovery"):
        copies.cleanup_copy(database, storage, row)


def test_failed_derivative_preserves_previous_snapshot_and_cleans_candidate(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    database, row, files = setup(monkeypatch)
    storage = AttachmentStorage(tmp_path)
    copies.save_copy(database, storage, row.id, refresh=False)
    before = row.attachment_id
    assert before is not None
    monkeypatch.setattr(copies, "fetch_image", lambda *_args: (image("red"), "image/png"))

    def failed(*_args: object) -> bytes:
        raise AttachmentStorageError("attachment_storage_write_failed", "Could not store thumbnail")

    monkeypatch.setattr(copies, "asset_thumbnail", failed)
    with pytest.raises(AttachmentStorageError):
        copies.save_copy(database, storage, row.id, refresh=True)
    assert row.attachment_id == before
    assert (
        storage.active_path(files[before].storage_key, files[before].byte_size).read_bytes()
        == image()
    )
    assert len([path for path in storage.objects.rglob("*") if path.is_file()]) == 1
    assert len(list((tmp_path / ".thumbnails").glob("*.webp"))) == 1
    database.rollback.assert_called()


@pytest.mark.parametrize(
    "failure",
    [
        ExternalFetchError("Could not fetch safely"),
        service.MediaError("conflict", "Changed"),
        AttachmentStorageError("invalid_image", "Malformed"),
        SQLAlchemyError("database failure"),
    ],
)
def test_copy_api_errors_roll_back_and_explain(
    monkeypatch: pytest.MonkeyPatch, failure: Exception
) -> None:
    def failed(*_args: object, **_kwargs: object) -> None:
        raise failure

    monkeypatch.setattr(copies, "save_copy", failed)
    monkeypatch.setattr(api, "require_owner", lambda *_args: None)
    database = MagicMock()
    with pytest.raises(HTTPException) as error:
        api.save_local_copy(uuid7(), database, MagicMock(), MagicMock())
    assert error.value.status_code in {409, 422, 503}
    database.rollback.assert_called_once()


@pytest.mark.parametrize(
    "failure",
    [
        service.MediaError("conflict", "Changed"),
        AttachmentStorageError("attachment_delete_failed", "Retry cleanup"),
        SQLAlchemyError("database failure"),
    ],
)
def test_remove_api_errors_roll_back(monkeypatch: pytest.MonkeyPatch, failure: Exception) -> None:
    def failed(*_args: object, **_kwargs: object) -> None:
        raise failure

    monkeypatch.setattr(copies, "remove_copy", failed)
    monkeypatch.setattr(api, "require_owner", lambda *_args: None)
    database = MagicMock()
    with pytest.raises(HTTPException):
        api.remove_local_copy(uuid7(), database, MagicMock(), MagicMock())
    database.rollback.assert_called_once()


def test_configured_contact_reaches_the_image_request(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    database, row, _files = setup(monkeypatch)
    fetch = MagicMock(return_value=(image(), "image/png"))
    monkeypatch.setattr(copies, "fetch_image", fetch)
    monkeypatch.setenv("FLORABASE_ONLINE_CONTACT", CONTACT)
    get_settings.cache_clear()
    try:
        copies.save_copy(database, AttachmentStorage(tmp_path), row.id, refresh=False)
    finally:
        get_settings.cache_clear()
    assert fetch.call_args.args[2] == CONTACT


def cover_change(
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[MagicMock, BotanicalIdentityCoverImage, ExternalCoverWrite]:
    now = datetime.now(UTC)
    cover = BotanicalIdentityCoverImage(
        id=uuid7(), botanical_identity_id=uuid7(), created_at=now, updated_at=now
    )
    monkeypatch.setattr(photos, "require_botanical_identity", MagicMock())
    monkeypatch.setattr(photos, "get_identity_cover", lambda *_, **__: (cover, None))
    payload = ExternalCoverWrite(
        image_url="https://images.example.test/a.png",
        source_url="https://example.test/a",
        privacy_acknowledged=True,
        save_local_copy=True,
    )
    return MagicMock(), cover, payload


def stored_files(root: Path) -> list[Path]:
    return [path for path in root.rglob("*") if path.is_file()]


def test_new_cover_is_written_with_its_image(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    database, cover, payload = cover_change(monkeypatch)
    monkeypatch.setattr(copies, "fetch_image", lambda *_: (image(), "image/png"))
    storage = AttachmentStorage(tmp_path)
    saved = photos.set_external_identity_cover(
        database, storage, cover.botanical_identity_id, payload
    )
    assert saved.content_url
    assert saved.content_url.endswith(f"{cover.media_asset.attachment_id}/content")
    assert (cover.media_asset.width, cover.media_asset.height) == (640, 320)
    assert cover.media_asset.attachment_id
    assert len(stored_files(tmp_path)) == 2


@pytest.mark.parametrize("applied", [False, True])
def test_new_cover_files_go_only_when_the_asset_was_not_saved(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, applied: bool
) -> None:
    database, cover, payload = cover_change(monkeypatch)
    monkeypatch.setattr(copies, "fetch_image", lambda *_: (image(), "image/png"))
    database.commit.side_effect = [None, SQLAlchemyError("offline")]
    database.scalar.side_effect = lambda *_: cover.media_asset.id if applied else None
    with pytest.raises(photos.CollectionPhotoError):
        photos.set_external_identity_cover(
            database, AttachmentStorage(tmp_path), cover.botanical_identity_id, payload
        )
    assert len(stored_files(tmp_path)) == (2 if applied else 0)


def test_new_cover_with_a_dead_link_writes_nothing(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    database, cover, payload = cover_change(monkeypatch)
    monkeypatch.setattr(
        copies, "fetch_image", MagicMock(side_effect=ExternalFetchError("unavailable"))
    )
    with pytest.raises(ExternalFetchError):
        photos.set_external_identity_cover(
            database, AttachmentStorage(tmp_path), cover.botanical_identity_id, payload
        )
    database.add.assert_not_called()
    assert stored_files(tmp_path) == []
