"""PostgreSQL integration tests for previewed cascade deletion (RECORD-DELETE-002)."""

from __future__ import annotations

from typing import Any
from uuid import UUID, uuid7

import pytest
from sqlalchemy import Connection, func, select, text
from sqlalchemy.orm import Session

import florabase.main  # noqa: F401
from florabase.acquisitions.model import Acquisition
from florabase.acquisitions.schemas import AcquisitionCreate
from florabase.acquisitions.service import create_acquisition
from florabase.attachments.model import Attachment
from florabase.attachments.storage import AttachmentStorage
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.bulk.care_service import undo_bulk_care
from florabase.collection_photos.model import MediaAsset
from florabase.crosses.model import Cross
from florabase.crosses.schemas import CrossCreate
from florabase.crosses.service import create_cross
from florabase.events.model import Event
from florabase.events.schemas import EventCreate
from florabase.events.service import create_event
from florabase.harvests import conversion_service as conversions
from florabase.harvests.inventory_model import HarvestMaterialDisposition as Disposition
from florabase.harvests.inventory_model import HarvestMaterialInventory as Inventory
from florabase.harvests.model import Harvest
from florabase.lineage.cascade import CascadeConflictError, cascade_delete, delete_preview
from florabase.plants.model import Plant
from florabase.plants.schemas import PlantCreate
from florabase.plants.service import create_plant
from florabase.propagation.schemas import SeedLotSowingTransitionCreate
from florabase.propagation.service import create_sowing_from_seed_lot
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import SeedLotCreate
from florabase.seed_lots.service import create_seed_lot
from florabase.sowings.model import Sowing

from .test_attachment_api import attachment_browser as attachment_browser_fixture
from .test_attachment_api import authenticated_browser as browser_fixture
from .test_attachment_api import png, request
from .test_harvest_inventory import setup
from .test_harvest_seed_conversion import payload as conversion_payload
from .test_harvest_seed_conversion import sow

pytestmark = pytest.mark.integration
authenticated_browser = browser_fixture
attachment_browser = attachment_browser_fixture

SEEDS = {"kind": "seed_count", "value": 50, "is_approximate": False}
DAY = {"precision": "day", "year": 2026, "month": 5, "day": 1}


def _session(connection: Connection) -> Session:
    return Session(bind=connection, join_transaction_mode="create_savepoint")


def _check_deferred(db: Session) -> None:
    """Fire deferred coherence triggers now, as a real commit would."""
    db.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
    db.execute(text("SET CONSTRAINTS ALL DEFERRED"))


def _plant(db: Session, identity: BotanicalIdentity, **extra: Any) -> Plant:
    fields = {"botanical_identity_id": identity.id, **extra}
    if "originating_sowing_id" not in extra:
        fields["direct_origin_kind"] = "unknown"
    return create_plant(db, PlantCreate.model_validate(fields))


def _sow(db: Session, seed_lot_id: UUID) -> Sowing:
    sowing, _ = create_sowing_from_seed_lot(
        db,
        seed_lot_id,
        SeedLotSowingTransitionCreate.model_validate(
            {
                "sowing": {"quantity": {**SEEDS, "value": 5}},
                "source_adjustment": {"mode": "partial"},
            }
        ),
    )
    return sowing


def _cross(db: Session, seed: Plant, pollen: Plant) -> Cross:
    return create_cross(
        db,
        CrossCreate.model_validate(
            {
                "seed_parent": {"kind": "plant", "id": str(seed.id)},
                "pollen": {"kind": "plant", "id": str(pollen.id)},
                "occurred_on": DAY,
            }
        ),
    )


def _event(db: Session, plant: Plant, batch_id: UUID | None = None) -> Event:
    return create_event(
        db,
        "plant",
        plant.id,
        EventCreate.model_validate({"kind": "observation", "occurred_on": DAY}),
        batch_id=batch_id,
    )


def test_multi_generation_cascade_detaches_pollen_keeps_acquisition_and_bulk_undo(
    database_connection: Connection,
) -> None:
    with _session(database_connection) as db:
        identity = BotanicalIdentity(scientific_name=f"Cascade {uuid7().hex}")
        db.add(identity)
        db.flush()
        acquisition = create_acquisition(
            db, AcquisitionCreate.model_validate({}), actor_user_id=None
        )
        seed_a = create_seed_lot(
            db,
            SeedLotCreate.model_validate(
                {
                    "botanical_identity_id": identity.id,
                    "quantity": SEEDS,
                }
            ),
        )
        seed_a.acquisition_id = acquisition.id  # attached by the API layer in production
        s1 = _sow(db, seed_a.id)
        p1 = _plant(db, identity, originating_sowing_id=s1.id)
        survivor = _plant(db, identity)
        seed_b = create_seed_lot(
            db,
            SeedLotCreate.model_validate(
                {
                    "botanical_identity_id": identity.id,
                    "source_kind": "collection_produced",
                    "producer_plant_id": p1.id,
                    "quantity": SEEDS,
                }
            ),
        )
        s2 = _sow(db, seed_b.id)
        p2 = _plant(db, identity, originating_sowing_id=s2.id)
        deleted_cross = _cross(db, p1, survivor)
        kept_cross = _cross(db, survivor, p2)
        batch_id = uuid7()
        _event(db, p2, batch_id)
        _event(db, survivor, batch_id)
        _event(db, p1)
        db.flush()

        preview = delete_preview(db, "seed_lot", seed_a.id)
        assert preview.root.id == seed_a.id
        assert [child.id for child in preview.root.children] == [s1.id]
        p1_node = preview.root.children[0].children[0]
        assert p1_node.id == p1.id
        assert p1_node.children[0].id == seed_b.id
        assert p1_node.children[0].children[0].children[0].id == p2.id
        assert preview.totals.primary_records_deleted == 6
        assert preview.totals.by_kind["crosses"] == 1
        assert preview.totals.by_kind["events"] == 2
        assert [(d.id, d.reason) for d in preview.detached] == [
            (kept_cross.id, "pollen_parent_cleared")
        ]
        assert [(a.id, a.remaining_linked) for a in preview.kept_acquisitions] == [
            (acquisition.id, 0)
        ]
        assert preview.parent_side_effects_warning is False
        assert preview.exceeds_cap is False
        assert preview.preview_token.startswith("v1:")
        assert delete_preview(db, "sowing", s1.id).parent_side_effects_warning is True

        # A change after the preview makes its token stale (R2).
        _event(db, p2)
        with pytest.raises(CascadeConflictError) as stale:
            cascade_delete(db, "seed_lot", seed_a.id, preview.preview_token)
        assert stale.value.code == "delete_preview_stale"

        doomed = (
            (SeedLot, seed_a.id),
            (Sowing, s1.id),
            (Plant, p1.id),
            (SeedLot, seed_b.id),
            (Sowing, s2.id),
            (Plant, p2.id),
            (Cross, deleted_cross.id),
        )
        survivor_id, kept_cross_id, acquisition_id = survivor.id, kept_cross.id, acquisition.id
        fresh = delete_preview(db, "seed_lot", seed_a.id)
        result, assets = cascade_delete(db, "seed_lot", doomed[0][1], fresh.preview_token)
        _check_deferred(db)
        assert result.detached_count == 1
        assert result.deleted_count == fresh.totals.rows_deleted
        assert assets == set()
        for model, row_id in doomed:
            assert db.get(model, row_id) is None
        assert db.get(Plant, survivor_id) is not None
        assert db.get(Acquisition, acquisition_id) is not None
        kept = db.get(Cross, kept_cross_id)
        assert kept is not None
        assert (kept.pollen_kind, kept.pollen_plant_id) == ("unknown", None)
        # R4: the bulk care batch still undoes its surviving event.
        assert undo_bulk_care(db, batch_id).deleted_count == 1
        _check_deferred(db)


def test_cap_refuses_more_than_one_hundred_primary_records(
    database_connection: Connection,
) -> None:
    with _session(database_connection) as db:
        identity = BotanicalIdentity(scientific_name=f"Cap {uuid7().hex}")
        db.add(identity)
        db.flush()
        seed = create_seed_lot(
            db,
            SeedLotCreate.model_validate({"botanical_identity_id": identity.id, "quantity": SEEDS}),
        )
        sowing = _sow(db, seed.id)
        for _ in range(99):
            _plant(db, identity, originating_sowing_id=sowing.id)
        assert delete_preview(db, "sowing", sowing.id).exceeds_cap is False
        _plant(db, identity, originating_sowing_id=sowing.id)
        preview = delete_preview(db, "sowing", sowing.id)
        assert preview.exceeds_cap is True
        assert preview.totals.primary_records_deleted == 101
        with pytest.raises(CascadeConflictError) as refused:
            cascade_delete(db, "sowing", sowing.id, preview.preview_token)
        assert refused.value.code == "cascade_limit_exceeded"
        assert db.get(Sowing, sowing.id) is not None


def test_harvest_conversions_restore_only_when_safe_and_follow_their_plant(
    database_connection: Connection,
) -> None:
    with _session(database_connection) as db:
        inventory, _ = setup(db)
        # Safe: deleting the converted seed lot alone gives the stock back (R3).
        safe = conversions.create(db, inventory.id, conversion_payload())
        safe_lot, safe_disposition = safe.seed_lot_id, safe.disposition_id
        assert inventory.quantity_value == 7
        preview = delete_preview(db, "seed_lot", safe_lot)
        assert [d.reason for d in preview.detached] == ["harvest_stock_restored"]
        assert preview.reverse_instead is True
        cascade_delete(db, "seed_lot", safe_lot, preview.preview_token)
        _check_deferred(db)
        db.refresh(inventory)
        assert inventory.quantity_value == 10
        assert db.get(Disposition, safe_disposition) is None

        # Blocked: a sowing used the lot, so the disposition ledger stays and stock is kept.
        blocked = conversions.create(db, inventory.id, conversion_payload())
        blocked_lot, blocked_disposition = blocked.seed_lot_id, blocked.disposition_id
        sow(db, blocked_lot)
        preview = delete_preview(db, "seed_lot", blocked_lot)
        assert [d.reason for d in preview.detached] == ["harvest_conversion_removed"]
        cascade_delete(db, "seed_lot", blocked_lot, preview.preview_token)
        _check_deferred(db)
        db.refresh(inventory)
        assert inventory.quantity_value == 7
        assert db.get(Disposition, blocked_disposition) is not None

        # Reversed: the stock is already back; the compensated disposition goes with the lot.
        undone = conversions.create(db, inventory.id, conversion_payload())
        undone_lot, undone_disposition = undone.seed_lot_id, undone.disposition_id
        conversions.reverse(db, undone.id)
        db.refresh(inventory)
        assert inventory.quantity_value == 7
        preview = delete_preview(db, "seed_lot", undone_lot)
        assert preview.detached == []
        cascade_delete(db, "seed_lot", undone_lot, preview.preview_token)
        _check_deferred(db)
        db.refresh(inventory)
        assert inventory.quantity_value == 7
        assert db.get(Disposition, undone_disposition) is None
        # The blocked conversion's earlier ledger can still be evaluated (no orphan disposition).

        # Deleting the harvested plant removes its harvest, stock and remaining conversion.
        last_lot = conversions.create(db, inventory.id, conversion_payload()).seed_lot_id
        harvest = db.get(Harvest, inventory.harvest_id)
        assert harvest is not None
        assert harvest.plant_id is not None
        harvest_id, plant_id, inventory_id = harvest.id, harvest.plant_id, inventory.id
        preview = delete_preview(db, "plant", plant_id)
        assert preview.totals.by_kind["harvests"] == 1
        cascade_delete(db, "plant", plant_id, preview.preview_token)
        _check_deferred(db)
        assert db.get(Harvest, harvest_id) is None
        assert db.get(Inventory, inventory_id) is None
        assert db.get(SeedLot, last_lot) is None


def test_api_preview_and_cascade_remove_only_unshared_media_after_commit(
    attachment_browser: tuple[tuple[str, str], AttachmentStorage],
    database_connection: Connection,
) -> None:
    browser, storage = attachment_browser
    with _session(database_connection) as db:
        identity = BotanicalIdentity(scientific_name=f"Media cascade {uuid7().hex}")
        db.add(identity)
        db.flush()
        doomed, kept = _plant(db, identity), _plant(db, identity)
        db.commit()
        doomed_id, kept_id = doomed.id, kept.id

    def upload() -> dict[str, Any]:
        created = request(
            "POST",
            f"/api/v1/collection-records/plant/{doomed_id}/photos/local",
            browser=browser,
            mutation_headers=True,
            file=("leaf.png", png(), "image/png"),
        )
        assert created.status_code == 201, created.text
        body: dict[str, Any] = created.json()
        return body

    exclusive, shared = upload(), upload()
    linked = request(
        "POST",
        f"/api/v1/collection-records/plant/{kept_id}/media-links",
        browser=browser,
        mutation_headers=True,
        body={"media_asset_id": shared["media_asset_id"]},
    )
    assert linked.status_code == 201, linked.text

    preview_path = f"/api/v1/plants/{doomed_id}/delete-preview"
    assert request("GET", preview_path).status_code == 401
    preview = request("GET", preview_path, browser=browser)
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["totals"]["media_files_deleted"] == 1
    assert body["totals"]["media_links_unlinked"] == 1

    path = f"/api/v1/plants/{doomed_id}?cascade=true"
    stale = request(
        "DELETE",
        path,
        browser=browser,
        mutation_headers=True,
        request_headers={"X-Delete-Preview-Token": "v1:stale"},
    )
    assert stale.status_code == 409
    assert stale.json()["detail"]["code"] == "delete_preview_stale"
    deleted = request(
        "DELETE",
        path,
        browser=browser,
        mutation_headers=True,
        request_headers={"X-Delete-Preview-Token": body["preview_token"]},
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["media_files_deleted"] == 1

    with _session(database_connection) as db:
        assert db.get(Plant, doomed_id) is None
        assert db.get(MediaAsset, UUID(exclusive["media_asset_id"])) is None
        assert db.get(MediaAsset, UUID(shared["media_asset_id"])) is not None
        assert (
            db.scalar(
                select(func.count()).select_from(MediaAsset).where(MediaAsset.state != "active")
            )
            == 0
        )
        assert db.get(Attachment, UUID(exclusive["attachment_id"])) is None
        assert db.get(Attachment, UUID(shared["attachment_id"])) is not None
    assert storage is not None
    missing = request("GET", "/api/v1/plants/" + str(uuid7()) + "/delete-preview", browser=browser)
    assert missing.status_code == 404
