"""MOVE-001: unified dated Move, movement history for every material kind, edit rules."""

from collections.abc import Iterator
from typing import Any
from uuid import uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, create_engine, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session
from support.identifications import attach_initial_identification

from alembic import command
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.core.config import get_settings
from florabase.cuttings.model import VegetativeLot
from florabase.events.model import Event, EventKind
from florabase.events.schemas import EventCreate
from florabase.events.service import create_event
from florabase.harvests.inventory_model import HarvestMaterialInventory as Inventory
from florabase.harvests.inventory_schemas import InventoryCorrection
from florabase.harvests.inventory_service import correct
from florabase.harvests.inventory_service import quantity as current_quantity
from florabase.locations.model import Location
from florabase.locations.service import LocationIntegrityError, delete_location
from florabase.moves import service
from florabase.moves.edits import EDITED_REASON
from florabase.moves.model import MaterialMovement
from florabase.plants.model import Plant, PlantGroup
from florabase.plants.schemas import PlantUpdate
from florabase.plants.service import update_plant
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import PartialDate, SeedLotUpdate
from florabase.seed_lots.service import update_seed_lot
from florabase.sowings.model import Sowing

from .test_attachment_api import authenticated_browser as authenticated_browser
from .test_attachment_api import request
from .test_harvest_inventory import setup as inventory_setup

pytestmark = pytest.mark.integration

HEAD = "20261129_0052"
PREVIOUS = "20261128_0051"
MONTH = PartialDate.model_validate({"precision": "month", "year": 2026, "month": 4})


@pytest.fixture
def db(database_connection: Connection) -> Iterator[Session]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        yield session


def _setup(db: Session) -> tuple[dict[str, Any], Location, Location]:
    identity = BotanicalIdentity(scientific_name=f"Move species {uuid7().hex}")
    source = Location(
        name="Terrace", supports_harvest_inventory=True, supports_vegetative_lots=True
    )
    target = Location(
        name="Greenhouse", supports_harvest_inventory=True, supports_vegetative_lots=True
    )
    db.add_all([identity, source, target])
    db.flush()
    seed = SeedLot(botanical_identity_id=identity.id, label="Basil packet", location_id=source.id)
    plant = Plant(
        botanical_identity_id=identity.id,
        label="Basil plant",
        location_id=source.id,
        direct_origin_kind="unknown",
    )
    group = PlantGroup(
        botanical_identity_id=identity.id,
        label="Basil group",
        location_id=source.id,
        direct_origin_kind="unknown",
    )
    lot = VegetativeLot(
        botanical_identity_id=identity.id,
        label="Basil cuttings",
        material_type="stem_cutting",
        source_kind="purchased",
        location_id=source.id,
    )
    db.add_all([seed, plant, group, lot])
    db.flush()
    for record in (seed, plant, group, lot):
        attach_initial_identification(db, record)
    sowing = Sowing(seed_lot_id=seed.id, label="Basil tray", location_id=source.id)
    db.add(sowing)
    inventory, _ = inventory_setup(db)
    inventory.location_id = source.id
    db.flush()
    records = {
        "seed_lot": seed,
        "sowing": sowing,
        "plant": plant,
        "plant_group": group,
        "harvest_inventory": inventory,
        "vegetative_lot": lot,
    }
    return records, source, target


def _targets(records: dict[str, Any], kinds: list[str] | None = None) -> list[Any]:
    return [(kind, records[kind].id, records[kind].updated_at) for kind in (kinds or list(records))]


def _movements(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(MaterialMovement)) or 0


def test_move_each_kind_dated_with_reason_and_plant_events(db: Session) -> None:
    records, source, target = _setup(db)
    before = _movements(db)
    result = service.move(
        db,
        _targets(records),
        target.id,
        occurred_on=MONTH,
        reason="Moved for winter",
    )
    assert (result.moved_count, result.unchanged_count) == (6, 0)
    assert {row.status for row in result.results} == {"moved"}
    assert all(row.from_location and row.from_location.id == source.id for row in result.results)
    for record in records.values():
        assert record.location_id == target.id
    rows = list(
        db.scalars(select(MaterialMovement).where(MaterialMovement.batch_id == result.batch_id))
    )
    assert len(rows) == 4
    assert _movements(db) == before + 4
    assert {
        next(kind for kind in service.MATERIAL_COLUMNS if getattr(row, f"{kind}_id"))
        for row in rows
    } == {"seed_lot", "sowing", "harvest_inventory", "vegetative_lot"}
    for row in rows:
        assert (row.from_location_id, row.to_location_id) == (source.id, target.id)
        assert (row.occurred_on_precision, row.occurred_on_year, row.occurred_on_month) == (
            "month",
            2026,
            4,
        )
        assert row.occurred_on_day is None
        assert row.reason == "Moved for winter"
    # Plants and PlantGroups keep their movement Events (no material rows).
    for kind, column in (("plant", Event.plant_id), ("plant_group", Event.plant_group_id)):
        event = db.scalar(select(Event).where(column == records[kind].id, Event.kind == "movement"))
        assert event is not None
        assert event.destination_location_id == target.id
        assert event.notes == "Moved for winter"
        assert (event.occurred_on_precision, event.occurred_on_month) == ("month", 4)


def test_mixed_move_through_api_including_cuttings_is_atomic(
    db: Session, authenticated_browser: tuple[str, str]
) -> None:
    records, _source, target = _setup(db)
    db.commit()
    targets = [{"kind": kind, "id": str(record.id)} for kind, record in records.items()]
    preview = request(
        "POST",
        "/api/v1/moves/preview",
        browser=authenticated_browser,
        mutation_headers=True,
        body={"targets": targets, "to_location_id": str(target.id)},
    )
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert (body["selected_count"], body["move_count"]) == (6, 6)
    move = {
        "to_location_id": str(target.id),
        "expected_target_updated_at": body["target_updated_at"],
        "occurred_on": {"precision": "day", "year": 2026, "month": 11, "day": 29},
        "reason": "  Bench rebuild  ",
        "targets": [
            {"kind": row["kind"], "id": row["id"], "expected_updated_at": row["updated_at"]}
            for row in body["rows"]
        ],
    }
    # A record that changed after the preview refuses the whole move.
    stale = dict(move, targets=[dict(row) for row in move["targets"]])
    stale["targets"][0]["expected_updated_at"] = "2001-01-01T00:00:00Z"
    before = _movements(db)
    refused = request(
        "POST", "/api/v1/moves", browser=authenticated_browser, mutation_headers=True, body=stale
    )
    assert refused.status_code == 409
    assert refused.json()["detail"]["code"] == "stale_preview"
    db.expire_all()
    assert _movements(db) == before
    assert all(record.location_id != target.id for record in records.values())

    applied = request(
        "POST", "/api/v1/moves", browser=authenticated_browser, mutation_headers=True, body=move
    )
    assert applied.status_code == 200, applied.text
    result = applied.json()
    assert result["moved_count"] == 6
    db.expire_all()
    assert _movements(db) == before + 4
    reasons = set(db.scalars(select(MaterialMovement.reason)))
    assert "Bench rebuild" in reasons

    lot = records["vegetative_lot"]
    history = request(
        "GET", f"/api/v1/vegetative-lots/{lot.id}/moves", browser=authenticated_browser
    ).json()
    assert len(history["items"]) == 1
    assert history["items"][0]["to_location"]["id"] == str(target.id)
    assert history["items"][0]["reason"] == "Bench rebuild"
    assert history["items"][0]["created_by"] == "Florabase Owner"
    assert history["recorded_since"] is not None
    for kind, prefix in (
        ("seed_lot", "seed-lots"),
        ("sowing", "sowings"),
        ("harvest_inventory", "harvest-inventory"),
        ("plant", "plants"),
        ("plant_group", "plant-groups"),
    ):
        response = request(
            "GET", f"/api/v1/{prefix}/{records[kind].id}/moves", browser=authenticated_browser
        )
        assert response.status_code == 200, (kind, response.text)
        items = response.json()["items"]
        assert len(items) == 1, kind
        assert items[0]["source"] == ("event" if kind.startswith("plant") else "movement")
        # Journal movement Events predate MOVE-001, so only material history has a start.
        assert (response.json()["recorded_since"] is None) == kind.startswith("plant")
    missing = request("GET", f"/api/v1/seed-lots/{uuid7()}/moves", browser=authenticated_browser)
    assert missing.status_code == 404


def test_scope_refusal_moves_nothing(db: Session) -> None:
    records, _source, target = _setup(db)
    target.supports_vegetative_lots = False
    db.flush()
    before = _movements(db)
    with pytest.raises(service.MoveConflictError, match="selection_conflict") as error:
        service.move(db, _targets(records), target.id, occurred_on=MONTH, reason=None)
    assert [row.kind for row in error.value.rows] == ["vegetative_lot"]
    assert _movements(db) == before
    assert (
        db.scalar(
            select(func.count()).select_from(Event).where(Event.plant_id == records["plant"].id)
        )
        == 0
    )


def test_unchanged_targets_report_and_all_unchanged_refuses(db: Session) -> None:
    records, _source, target = _setup(db)
    records["sowing"].location_id = target.id
    db.flush()
    result = service.move(
        db, _targets(records, ["seed_lot", "sowing"]), target.id, occurred_on=MONTH, reason=None
    )
    assert (result.moved_count, result.unchanged_count) == (1, 1)
    with pytest.raises(service.MoveConflictError, match="all_unchanged"):
        service.move(
            db, _targets(records, ["seed_lot", "sowing"]), target.id, occurred_on=MONTH, reason=None
        )


def test_put_location_change_records_edited_move_unless_correction(db: Session) -> None:
    records, source, target = _setup(db)
    seed: SeedLot = records["seed_lot"]
    before = _movements(db)
    payload = {"botanical_identity_id": seed.botanical_identity_id, "label": seed.label}
    update_seed_lot(db, seed, SeedLotUpdate.model_validate(payload | {"location_id": target.id}))
    row = db.scalar(select(MaterialMovement).where(MaterialMovement.seed_lot_id == seed.id))
    assert row is not None
    assert (row.from_location_id, row.to_location_id, row.reason) == (
        source.id,
        target.id,
        EDITED_REASON,
    )
    assert row.occurred_on_precision == "day"
    # Explicit correction: plain overwrite, no history.
    update_seed_lot(
        db,
        seed,
        SeedLotUpdate.model_validate(
            payload | {"location_id": source.id, "location_correction": True}
        ),
    )
    assert seed.location_id == source.id
    # Clearing the location is a correction too.
    update_seed_lot(db, seed, SeedLotUpdate.model_validate(payload | {"location_id": None}))
    assert seed.location_id is None
    assert _movements(db) == before + 1

    inventory: Inventory = records["harvest_inventory"]
    correct(
        db,
        inventory.id,
        InventoryCorrection(
            state=inventory.state, quantity=current_quantity(inventory), location_id=target.id
        ),
    )
    assert (
        db.scalar(
            select(func.count())
            .select_from(MaterialMovement)
            .where(MaterialMovement.harvest_inventory_id == inventory.id)
        )
        == 1
    )


def test_plant_put_writes_journal_movement_event_unless_correction(db: Session) -> None:
    records, _source, target = _setup(db)
    plant: Plant = records["plant"]
    payload = {
        "botanical_identity_id": plant.botanical_identity_id,
        "label": plant.label,
        "direct_origin_kind": "unknown",
    }
    update_plant(db, plant, PlantUpdate.model_validate(payload | {"location_id": target.id}))
    events = list(
        db.scalars(select(Event).where(Event.plant_id == plant.id, Event.kind == "movement"))
    )
    assert len(events) == 1
    assert events[0].destination_location_id == target.id
    assert events[0].notes == EDITED_REASON
    assert plant.location_id == target.id
    other = Location(name="Shelf")
    db.add(other)
    db.flush()
    update_plant(
        db,
        plant,
        PlantUpdate.model_validate(
            payload | {"location_id": other.id, "location_correction": True}
        ),
    )
    assert plant.location_id == other.id
    assert (
        db.scalar(
            select(func.count())
            .select_from(Event)
            .where(Event.plant_id == plant.id, Event.kind == "movement")
        )
        == 1
    )


def test_put_without_location_keeps_a_concurrent_move(db: Session) -> None:
    """An edit form opened before a Move must not move the record back (review F1)."""
    records, source, target = _setup(db)
    seed: SeedLot = records["seed_lot"]
    plant: Plant = records["plant"]
    inventory: Inventory = records["harvest_inventory"]
    service.move(
        db,
        [
            ("seed_lot", seed.id, seed.updated_at),
            ("plant", plant.id, plant.updated_at),
            ("harvest_inventory", inventory.id, inventory.updated_at),
        ],
        target.id,
        occurred_on=PartialDate(precision="day", year=2026, month=11, day=29),
        reason=None,
    )
    movements = _movements(db)
    plant_events = db.scalar(
        select(func.count()).select_from(Event).where(Event.plant_id == plant.id)
    )
    update_seed_lot(
        db,
        seed,
        SeedLotUpdate.model_validate(
            {"botanical_identity_id": seed.botanical_identity_id, "label": "Renamed"}
        ),
    )
    update_plant(
        db,
        plant,
        PlantUpdate.model_validate(
            {
                "botanical_identity_id": plant.botanical_identity_id,
                "label": "Renamed plant",
                "direct_origin_kind": "unknown",
            }
        ),
    )
    correct(
        db,
        inventory.id,
        InventoryCorrection(state=inventory.state, quantity=current_quantity(inventory)),
    )
    assert (seed.label, seed.location_id) == ("Renamed", target.id)
    assert (plant.label, plant.location_id) == ("Renamed plant", target.id)
    assert inventory.location_id == target.id
    assert source.id != target.id
    assert _movements(db) == movements
    assert (
        db.scalar(select(func.count()).select_from(Event).where(Event.plant_id == plant.id))
        == plant_events
    )


def test_plant_history_derives_from_location_by_partial_date_order(db: Session) -> None:
    records, _source, target = _setup(db)
    shelf = Location(name="Shelf")
    db.add(shelf)
    db.flush()
    plant: Plant = records["plant"]
    # Recorded first but happened later (month precision), then an older year-only move.
    create_event(
        db,
        "plant",
        plant.id,
        EventCreate(
            kind=EventKind.MOVEMENT,
            destination_location_id=target.id,
            occurred_on=PartialDate.model_validate(
                {"precision": "month", "year": 2026, "month": 5}
            ),
        ),
    )
    create_event(
        db,
        "plant",
        plant.id,
        EventCreate(
            kind=EventKind.MOVEMENT,
            destination_location_id=shelf.id,
            occurred_on=PartialDate.model_validate({"precision": "year", "year": 2025}),
        ),
    )
    history = service.history(db, "plant", plant.id)
    assert [item.to_location.id for item in history.items] == [target.id, shelf.id]
    assert history.items[0].from_location is not None
    assert history.items[0].from_location.id == shelf.id
    assert history.items[1].from_location is None


def test_location_referenced_only_by_move_history_cannot_be_deleted(db: Session) -> None:
    records, source, target = _setup(db)
    service.move(db, _targets(records, ["seed_lot"]), target.id, occurred_on=MONTH, reason=None)
    scratch = Location(name="Scratch")
    db.add(scratch)
    db.flush()
    service.move(db, _targets(records, ["seed_lot"]), scratch.id, occurred_on=MONTH, reason=None)
    # Nothing is stored at `target` any more; only the history row points at it.
    records["plant"].location_id = source.id
    records["plant_group"].location_id = source.id
    db.flush()
    with pytest.raises(LocationIntegrityError, match="retained"):
        delete_location(db, target.id)


def test_deleting_a_cuttings_lot_with_move_history_is_refused(db: Session) -> None:
    """ADR 0017 / R2 + R6: move history blocks deletion instead of silently cascading."""
    from florabase.cuttings.service import delete_lot
    from florabase.lineage.deletion import MaterialHasDependentsError

    records, _source, target = _setup(db)
    lot: VegetativeLot = records["vegetative_lot"]
    service.move(
        db, _targets(records, ["vegetative_lot"]), target.id, occurred_on=MONTH, reason=None
    )
    with pytest.raises(MaterialHasDependentsError) as blocked:
        delete_lot(db, lot.id)
    assert [b.kind for b in blocked.value.blockers] == ["movements"]
    assert blocked.value.blockers[0].count == 1
    assert (
        db.scalar(
            select(func.count())
            .select_from(MaterialMovement)
            .where(MaterialMovement.vegetative_lot_id == lot.id)
        )
        == 1
    )


def _alembic(engine: Engine, action: str, revision: str) -> None:
    cfg = Config("alembic.ini")
    with engine.connect() as conn:
        cfg.attributes["connection"] = conn
        getattr(command, action)(cfg, revision)


def test_migration_0052_roundtrip_creates_no_movement_rows(database_engine: Engine) -> None:
    admin_url = make_url(get_settings().database_url)
    scratch_db = f"florabase_mig0052_{uuid7().hex[:10]}"
    scratch_url = admin_url.set(database=scratch_db).render_as_string(hide_password=False)
    with database_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text(f'CREATE DATABASE "{scratch_db}"'))
    engine = create_engine(scratch_url)
    try:
        _alembic(engine, "upgrade", PREVIOUS)
        with engine.begin() as conn:
            identity, location = uuid7(), uuid7()
            conn.execute(
                text(
                    "INSERT INTO botanical_identities (id, scientific_name, created_at, updated_at)"
                    " VALUES (:i, 'Ocimum basilicum', now(), now())"
                ),
                {"i": identity},
            )
            conn.execute(
                text(
                    "INSERT INTO locations (id, name, created_at, updated_at)"
                    " VALUES (:l, 'Terrace', now(), now())"
                ),
                {"l": location},
            )
        _alembic(engine, "upgrade", HEAD)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM material_movements")) == 0
            started = conn.scalar(
                text("SELECT value FROM app_metadata WHERE key = 'movement_history_started_at'")
            )
            assert started is not None
            assert started.endswith("Z")
        _alembic(engine, "downgrade", PREVIOUS)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT to_regclass('material_movements')")) is None
            assert (
                conn.scalar(
                    text(
                        "SELECT count(*) FROM app_metadata"
                        " WHERE key = 'movement_history_started_at'"
                    )
                )
                == 0
            )
            assert conn.scalar(text("SELECT count(*) FROM locations")) == 1
        _alembic(engine, "upgrade", HEAD)
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM material_movements")) == 0
    finally:
        engine.dispose()
        with database_engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            conn.execute(
                text(
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity"
                    " WHERE datname = :name AND pid <> pg_backend_pid()"
                ),
                {"name": scratch_db},
            )
            conn.execute(text(f'DROP DATABASE IF EXISTS "{scratch_db}"'))
