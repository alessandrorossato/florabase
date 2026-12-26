"""MEDIA-HIDE-001: hiding leaves a photo out of the gallery and changes nothing else."""

from io import BytesIO
from pathlib import Path
from uuid import UUID, uuid7

import pytest
from alembic.config import Config
from fastapi import UploadFile
from PIL import Image
from sqlalchemy import Connection, Engine, inspect, text
from sqlalchemy.orm import Session
from starlette.datastructures import Headers

from alembic import command
from florabase.attachments.storage import AttachmentStorage
from florabase.collection_photos.model import BotanicalIdentityCoverImage, MediaAsset
from florabase.collection_photos.schemas import PhotoMetadataWrite
from florabase.collection_photos.service import list_photos, upload_local_photo
from florabase.media import service
from florabase.media.schemas import AssetUpdate, LinkWrite, MediaVisibility
from florabase.suppliers.model import Supplier

from ..test_shared_media import external, fixture

pytestmark = pytest.mark.integration


def shown(db: Session, visibility: MediaVisibility, query: str = "") -> set[UUID]:
    page = service.list_assets(db, visibility=visibility, query=query, limit=100)
    assert page.total == len(page.items)
    return {item.id for item in page.items}


def test_supplier_image_starts_hidden_and_can_be_shown(
    database_connection: Connection, tmp_path: Path
) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        plant, _, _ = fixture(db)
        supplier = Supplier(name="Logo nursery", kind="nursery")
        db.add(supplier)
        db.flush()
        stream = BytesIO()
        Image.new("RGB", (64, 32), "green").save(stream, "PNG")
        photo = upload_local_photo(
            db,
            AttachmentStorage(tmp_path),
            "supplier",
            supplier.id,
            UploadFile(
                filename="logo.png",
                file=BytesIO(stream.getvalue()),
                headers=Headers({"content-type": "image/png"}),
            ),
            PhotoMetadataWrite(),
        )
        logo = photo.media_asset_id
        other = external(db).id
        service.create_link(db, "plant", plant.id, other, LinkWrite())

        assert logo in shown(db, "hidden")
        assert logo not in shown(db, "shown")
        assert {logo, other} <= shown(db, "all")
        # The supplier keeps its image, and the count says that a match is hidden.
        assert [row.media_asset_id for row in list_photos(db, "supplier", supplier.id)] == [logo]
        page = service.list_assets(db, target="supplier", visibility="shown")
        assert (page.total, page.hidden_total) == (0, 1)

        service.update_asset(db, logo, AssetUpdate(hidden_from_gallery=False))
        service.update_asset(db, other, AssetUpdate(hidden_from_gallery=True))
        assert logo in shown(db, "shown")
        assert other not in shown(db, "shown")
        assert len(list_photos(db, "plant", plant.id)) == 1


def test_migration_hides_only_images_used_on_suppliers_alone(database_engine: Engine) -> None:
    config = Config("alembic.ini")
    supplier_id = uuid7()
    with Session(database_engine) as db:
        plant, _, identity = fixture(db)
        db.add(Supplier(id=supplier_id, name="Migrated nursery", kind="nursery"))
        db.commit()
        logo, shared, cover, unlinked = (external(db).id for _ in range(4))
        for asset_id in (logo, shared, cover):
            service.create_link(db, "supplier", supplier_id, asset_id, LinkWrite())
        service.create_link(db, "plant", plant.id, shared, LinkWrite())
        db.add(
            BotanicalIdentityCoverImage(
                id=uuid7(),
                botanical_identity_id=identity.id,
                media_asset_id=cover,
                source_mode="external",
            )
        )
        db.commit()
        identity_id = identity.id
    ids = [logo, shared, cover, unlinked]
    try:
        # The step just before this revision.
        command.downgrade(config, "20261226_0068-1")
        with database_engine.connect() as conn:
            assert "hidden_from_gallery" not in {
                column["name"] for column in inspect(conn).get_columns("media_assets")
            }
        command.upgrade(config, "head")
        with Session(database_engine) as db:
            hidden = {
                asset_id
                for asset_id in ids
                if (row := db.get(MediaAsset, asset_id)) and row.hidden_from_gallery
            }
            assert hidden == {logo}
    finally:
        command.upgrade(config, "head")
        with database_engine.begin() as conn:
            for table, column, value in (
                ("record_media_links", "supplier_id", supplier_id),
                ("record_media_links", "media_asset_id", shared),
                ("botanical_identity_cover_images", "media_asset_id", cover),
                *(("media_assets", "id", asset_id) for asset_id in ids),
                ("suppliers", "id", supplier_id),
            ):
                conn.execute(text(f"DELETE FROM {table} WHERE {column} = :id"), {"id": value})
            conn.execute(
                text(
                    "DELETE FROM identifications WHERE plant_id IN "
                    "(SELECT id FROM plants WHERE botanical_identity_id = :id)"
                ),
                {"id": identity_id},
            )
            conn.execute(
                text("DELETE FROM plants WHERE botanical_identity_id = :id"), {"id": identity_id}
            )
            conn.execute(
                text("DELETE FROM botanical_identities WHERE id = :id"), {"id": identity_id}
            )
