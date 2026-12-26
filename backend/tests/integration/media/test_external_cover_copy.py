"""A cover from an address is saved together with its image, or not at all."""

from collections.abc import Callable
from io import BytesIO
from pathlib import Path

import pytest
from PIL import Image
from sqlalchemy import Connection, func, select
from sqlalchemy.orm import Session

from florabase.attachments.model import Attachment
from florabase.attachments.storage import AttachmentStorage, AttachmentStorageError
from florabase.collection_photos.model import MediaAsset
from florabase.collection_photos.schemas import ExternalCoverWrite
from florabase.collection_photos.service import (
    CollectionPhotoError,
    read_identity_cover,
    set_external_identity_cover,
)
from florabase.media import copies
from florabase.media.fetch import ExternalFetchError

from ..test_shared_media import fixture

pytestmark = pytest.mark.integration


def cover_write(name: str, *, save: bool = True) -> ExternalCoverWrite:
    return ExternalCoverWrite(
        image_url=f"https://images.example.test/{name}.png",
        source_url="https://example.test/source",
        privacy_acknowledged=True,
        save_local_copy=save,
    )


def test_a_dead_or_unreadable_image_changes_nothing(
    database_connection: Connection, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    stream = BytesIO()
    Image.new("RGB", (64, 32), "green").save(stream, "PNG")
    storage = AttachmentStorage(tmp_path)

    def files() -> list[Path]:
        return sorted(path for path in tmp_path.rglob("*") if path.is_file())

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        _, _, identity = fixture(db)
        identity_id = identity.id
        db.commit()

        def counts() -> tuple[int, int]:
            return (
                db.scalar(select(func.count()).select_from(MediaAsset)) or 0,
                db.scalar(select(func.count()).select_from(Attachment)) or 0,
            )

        empty = counts()
        monkeypatch.setattr(copies, "fetch_image", lambda *_: (stream.getvalue(), "image/png"))
        saved = set_external_identity_cover(db, storage, identity_id, cover_write("good"))
        assert saved.content_url
        assert saved.thumbnail_url
        assert saved.fetched_at
        assert counts() == (empty[0] + 1, empty[1] + 1)
        before, kept = counts(), files()

        def dead(*_: object) -> tuple[bytes, str]:
            raise ExternalFetchError("The external image is unavailable. Try again.")

        monkeypatch.setattr(copies, "fetch_image", dead)
        with pytest.raises(ExternalFetchError):
            set_external_identity_cover(db, storage, identity_id, cover_write("dead"))
        monkeypatch.setattr(copies, "fetch_image", lambda *_: (b"not an image", "image/png"))
        with pytest.raises(AttachmentStorageError):
            set_external_identity_cover(db, storage, identity_id, cover_write("broken"))

        # The image arrived but the database refused: the new files go away too.
        monkeypatch.setattr(copies, "fetch_image", lambda *_: (stream.getvalue(), "image/png"))
        commit = db.commit

        def fail_last_commit(*, applied: bool) -> Callable[[], None]:
            calls = iter((True, False))

            def run() -> None:
                before_download = next(calls)
                if before_download or applied:
                    commit()
                if not before_download:
                    raise RuntimeError("offline")

            return run

        with monkeypatch.context() as patch:
            patch.setattr(db, "commit", fail_last_commit(applied=False))
            with pytest.raises(CollectionPhotoError):
                set_external_identity_cover(db, storage, identity_id, cover_write("late"))

        assert counts() == before
        assert files() == kept
        current = read_identity_cover(db, identity_id)
        assert current is not None
        assert current.media_asset_id == saved.media_asset_id

        # Saved, but the answer was lost: the image must not be deleted.
        with monkeypatch.context() as patch:
            patch.setattr(db, "commit", fail_last_commit(applied=True))
            with pytest.raises(CollectionPhotoError):
                set_external_identity_cover(db, storage, identity_id, cover_write("lost"))
        assert counts() == (before[0] + 1, before[1] + 1)
        assert len(files()) == 2 * len(kept)
