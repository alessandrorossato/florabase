"""OFFLINE-ACTIONS-002: offline moves, sowings and germination counts on PostgreSQL."""

from __future__ import annotations

import threading
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any
from unittest.mock import patch
from uuid import UUID, uuid7

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Connection, Engine, delete, func, select
from sqlalchemy.orm import Session
from support.identifications import attach_initial_identification

from florabase.auth.demo_readonly import (
    DEMO_MARKER_FILENAME,
    DEMO_MARKER_TOKEN,
    DEMO_READONLY_CODE,
)
from florabase.auth.model import User
from florabase.auth.security import password_hasher
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import BotanicalIdentityCreate
from florabase.botanical_identities.service import create_botanical_identity
from florabase.core.config import CookieMode, Environment, Settings, get_settings
from florabase.cuttings.model import VegetativeLot
from florabase.db.session import get_database_session
from florabase.events.model import Event
from florabase.identifications.model import Identification
from florabase.locations.model import Location
from florabase.main import create_app
from florabase.moves.model import MaterialMovement
from florabase.offline_actions import service
from florabase.offline_actions.model import OfflineAction
from florabase.offline_actions.schemas import OfflineActionRequest
from florabase.plants.model import Plant, PlantGroup
from florabase.plants.schemas import PlantCreate
from florabase.plants.service import create_plant
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import GerminationObservation, Sowing

from .test_harvest_inventory import setup as inventory_setup
from .test_supplier_api import ORIGIN, request
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration
URL = "/api/v1/offline-actions"
DAY = {"precision": "day", "year": 2026, "month": 12, "day": 15}
DAY2 = {"precision": "day", "year": 2026, "month": 12, "day": 16}
RECORDED = "2026-12-15T14:20:00+01:00"


@pytest.fixture
def database(database_connection: Connection) -> Iterator[Session]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        yield session


def _key() -> str:
    return f"offline-mat-{uuid7().hex}"


def _send(
    browser: tuple[str, str], action: dict[str, Any], key: str | None = None
) -> tuple[int, dict[str, str], Any]:
    cookie, csrf = browser
    return request(
        "POST",
        URL,
        body={"recorded_at": RECORDED, "action": action},
        headers={
            "cookie": cookie,
            "origin": ORIGIN,
            "x-csrf-token": csrf,
            "idempotency-key": key or _key(),
        },
    )


def _count(database: Session, model: type[Any]) -> int:
    database.expire_all()
    return database.scalar(select(func.count()).select_from(model)) or 0


def _make_all_kinds(
    database: Session,
) -> tuple[dict[str, Any], Location, Location, Location]:
    identity = BotanicalIdentity(scientific_name=f"Offline Move {uuid7().hex}")
    loc_a = Location(
        name="Terrace", supports_harvest_inventory=True, supports_vegetative_lots=True
    )
    loc_b = Location(
        name="Greenhouse", supports_harvest_inventory=True, supports_vegetative_lots=True
    )
    loc_c = Location(
        name="Balcony", supports_harvest_inventory=True, supports_vegetative_lots=True
    )
    database.add_all([identity, loc_a, loc_b, loc_c])
    database.flush()

    seed = SeedLot(botanical_identity_id=identity.id, label="Seed A", location_id=loc_a.id)
    plant = Plant(
        botanical_identity_id=identity.id,
        label="Plant A",
        location_id=loc_a.id,
        direct_origin_kind="unknown",
    )
    group = PlantGroup(
        botanical_identity_id=identity.id,
        label="Group A",
        location_id=loc_a.id,
        direct_origin_kind="unknown",
    )
    lot = VegetativeLot(
        botanical_identity_id=identity.id,
        label="Cuttings A",
        material_type="stem_cutting",
        source_kind="purchased",
        location_id=loc_a.id,
    )
    database.add_all([seed, plant, group, lot])
    database.flush()
    for record in (seed, plant, group, lot):
        attach_initial_identification(database, record)
    sowing = Sowing(seed_lot_id=seed.id, label="Sowing A", location_id=loc_a.id)
    database.add(sowing)
    inventory, _ = inventory_setup(database)
    inventory.location_id = loc_a.id
    database.commit()
    records = {
        "seed_lot": seed,
        "sowing": sowing,
        "plant": plant,
        "plant_group": group,
        "harvest_inventory": inventory,
        "vegetative_lot": lot,
    }
    return records, loc_a, loc_b, loc_c


def test_move_every_record_kind_ignores_updated_at_and_replays(
    authenticated_browser: tuple[str, str], database: Session
) -> None:
    records, loc_a, loc_b, _ = _make_all_kinds(database)
    # Editing an unrelated field changes updated_at but must not block an offline move.
    records["plant"].notes = "Edited meanwhile"
    database.commit()

    action = {
        "type": "move",
        "targets": [
            {"kind": kind, "id": str(record.id), "seen_location_id": str(loc_a.id)}
            for kind, record in records.items()
        ],
        "to_location_id": str(loc_b.id),
        "occurred_on": DAY,
        "reason": "Winter shelter",
    }
    key = _key()
    status, headers, first = _send(authenticated_browser, action, key)
    assert status == 200, first
    assert "idempotency-replayed" not in headers
    assert first["outcome"] == "applied"
    assert first["batch_id"] is not None
    assert len(first["event_ids"]) == 2
    assert all(row["status"] == "moved" for row in first["move_records"])
    assert len(first["move_records"]) == 6

    # Repeat after commit returns stored answer with Idempotency-Replayed header.
    status, headers, second = _send(authenticated_browser, action, key)
    assert status == 200
    assert headers["idempotency-replayed"] == "true"
    assert second == {**first, "replayed": True}

    # Same key with different payload is refused.
    status, _, conflict = _send(
        authenticated_browser, {**action, "reason": "Different reason"}, key
    )
    assert (status, conflict["detail"]["code"]) == (409, "idempotency_key_conflict")

    database.expire_all()
    for record in records.values():
        database.refresh(record)
        assert record.location_id == loc_b.id
    events = list(database.scalars(select(Event).where(Event.id.in_(
        [UUID(eid) for eid in first["event_ids"]]
    ))))
    assert len(events) == 2
    assert all(ev.occurred_on_day == 15 and ev.notes == "Winter shelter" for ev in events)
    movements = list(
        database.scalars(
            select(MaterialMovement).where(MaterialMovement.batch_id == UUID(first["batch_id"]))
        )
    )
    assert len(movements) == 4
    assert all(m.occurred_on_day == 15 and m.reason == "Winter shelter" for m in movements)


def test_move_decision_table_outcomes_and_refusals(
    authenticated_browser: tuple[str, str], database: Session
) -> None:
    identity = create_botanical_identity(
        database, BotanicalIdentityCreate(scientific_name="Move Table Plant")
    )
    loc_a = Location(name="Bench A")
    loc_b = Location(name="Bench B")
    loc_c = Location(name="Bench C")
    no_plants = Location(name="Seed Fridge", supports_plants=False)
    database.add_all([loc_a, loc_b, loc_c, no_plants])
    database.flush()

    p_move = create_plant(
        database, PlantCreate(botanical_identity_id=identity.id, label="P1", location_id=loc_a.id)
    )
    p_already = create_plant(
        database, PlantCreate(botanical_identity_id=identity.id, label="P2", location_id=loc_b.id)
    )
    p_third = create_plant(
        database, PlantCreate(botanical_identity_id=identity.id, label="P3", location_id=loc_c.id)
    )
    p_dead = create_plant(
        database, PlantCreate(botanical_identity_id=identity.id, label="P4", location_id=loc_a.id)
    )
    p_dead.lifecycle = "dead"
    gone_id = uuid7()
    database.commit()

    # 1. Destination deleted -> 410, nothing moved, no ledger row.
    key_gone = _key()
    status, _, body = _send(
        authenticated_browser,
        {
            "type": "move",
            "targets": [{"kind": "plant", "id": str(p_move.id), "seen_location_id": str(loc_a.id)}],
            "to_location_id": str(uuid7()),
            "occurred_on": DAY,
        },
        key_gone,
    )
    assert (status, body["detail"]["code"]) == (410, "target_location_gone")
    assert _count(database, OfflineAction) == 0

    # 2. Destination does not accept kind -> 409, nothing moved, no ledger row.
    status, _, body = _send(
        authenticated_browser,
        {
            "type": "move",
            "targets": [{"kind": "plant", "id": str(p_move.id), "seen_location_id": str(loc_a.id)}],
            "to_location_id": str(no_plants.id),
            "occurred_on": DAY,
        },
        key_gone,
    )
    assert (status, body["detail"]["code"]) == (409, "location_scope_not_supported")
    assert _count(database, OfflineAction) == 0

    # 3. None movable + one in third place -> 409 move_conflict with present place name, no ledger.
    status, _, body = _send(
        authenticated_browser,
        {
            "type": "move",
            "targets": [
                {"kind": "plant", "id": str(p_third.id), "seen_location_id": str(loc_a.id)},
                {"kind": "plant", "id": str(p_already.id), "seen_location_id": str(loc_a.id)},
            ],
            "to_location_id": str(loc_b.id),
            "occurred_on": DAY,
        },
        key_gone,
    )
    assert (status, body["detail"]["code"]) == (409, "move_conflict")
    assert _count(database, OfflineAction) == 0
    by_id = {row["id"]: row for row in body["detail"]["records"]}
    assert by_id[str(p_third.id)]["status"] == "location_changed"
    assert by_id[str(p_third.id)]["current_location"] == "Bench C"
    assert by_id[str(p_third.id)]["current_location_id"] == str(loc_c.id)
    assert by_id[str(p_already.id)]["status"] == "already_there"

    # 4. None movable + only missing/inactive -> 409 nothing_to_move, no ledger row.
    status, _, body = _send(
        authenticated_browser,
        {
            "type": "move",
            "targets": [
                {"kind": "plant", "id": str(p_dead.id), "seen_location_id": str(loc_a.id)},
                {"kind": "plant", "id": str(gone_id), "seen_location_id": str(loc_a.id)},
            ],
            "to_location_id": str(loc_b.id),
            "occurred_on": DAY,
        },
        key_gone,
    )
    assert (status, body["detail"]["code"]) == (409, "nothing_to_move")
    assert _count(database, OfflineAction) == 0

    # 5. All already there -> 200 already_done (reusing key_gone proves refusals stored nothing!).
    status, _, body = _send(
        authenticated_browser,
        {
            "type": "move",
            "targets": [
                {"kind": "plant", "id": str(p_already.id), "seen_location_id": str(loc_a.id)}
            ],
            "to_location_id": str(loc_b.id),
            "occurred_on": DAY,
        },
        key_gone,
    )
    assert (status, body["outcome"], body["batch_id"], body["event_ids"]) == (
        200,
        "already_done",
        None,
        [],
    )
    assert body["move_records"][0]["status"] == "already_there"

    # 6. Mixed: movable + already_there + third place + inactive + missing -> partly_applied.
    status, _, body = _send(
        authenticated_browser,
        {
            "type": "move",
            "targets": [
                {"kind": "plant", "id": str(p_move.id), "seen_location_id": str(loc_a.id)},
                {"kind": "plant", "id": str(p_already.id), "seen_location_id": str(loc_a.id)},
                {"kind": "plant", "id": str(p_third.id), "seen_location_id": str(loc_a.id)},
                {"kind": "plant", "id": str(p_dead.id), "seen_location_id": str(loc_a.id)},
                {"kind": "plant", "id": str(gone_id), "seen_location_id": str(loc_a.id)},
            ],
            "to_location_id": str(loc_b.id),
            "occurred_on": DAY,
        },
    )
    assert status == 200, body
    assert body["outcome"] == "partly_applied"
    assert len(body["event_ids"]) == 1
    statuses = {row["id"]: row["status"] for row in body["move_records"]}
    assert statuses == {
        str(p_move.id): "moved",
        str(p_already.id): "already_there",
        str(p_third.id): "location_changed",
        str(p_dead.id): "inactive",
        str(gone_id): "missing",
    }
    database.expire_all()
    moved_plant = database.get(Plant, p_move.id)
    third_plant = database.get(Plant, p_third.id)
    assert moved_plant is not None
    assert moved_plant.location_id == loc_b.id
    assert third_plant is not None
    assert third_plant.location_id == loc_c.id


def test_move_100_records_with_one_doubtful_and_a_to_b_to_c_in_order(
    authenticated_browser: tuple[str, str], database: Session
) -> None:
    identity = create_botanical_identity(
        database, BotanicalIdentityCreate(scientific_name="Bulk Move 100")
    )
    loc_a = Location(name="Zone A")
    loc_b = Location(name="Zone B")
    loc_c = Location(name="Zone C")
    database.add_all([loc_a, loc_b, loc_c])
    database.flush()

    plants = [
        create_plant(
            database,
            PlantCreate(
                botanical_identity_id=identity.id,
                label=f"P{i:03d}",
                location_id=loc_c.id if i == 99 else loc_a.id,
            ),
        )
        for i in range(100)
    ]
    database.commit()

    status, _, body = _send(
        authenticated_browser,
        {
            "type": "move",
            "targets": [
                {"kind": "plant", "id": str(p.id), "seen_location_id": str(loc_a.id)}
                for p in plants
            ],
            "to_location_id": str(loc_b.id),
            "occurred_on": DAY,
        },
    )
    assert status == 200, body
    assert body["outcome"] == "partly_applied"
    assert len(body["event_ids"]) == 99
    assert sum(row["status"] == "moved" for row in body["move_records"]) == 99
    doubtful = [row for row in body["move_records"] if row["status"] == "location_changed"]
    assert len(doubtful) == 1
    assert doubtful[0]["id"] == str(plants[99].id)
    assert doubtful[0]["current_location"] == "Zone C"

    # A -> B, then B -> C in order on plants[0] (already at B now, move to C).
    status, _, second = _send(
        authenticated_browser,
        {
            "type": "move",
            "targets": [
                {"kind": "plant", "id": str(plants[0].id), "seen_location_id": str(loc_b.id)}
            ],
            "to_location_id": str(loc_c.id),
            "occurred_on": DAY2,
        },
    )
    assert (status, second["outcome"]) == (200, "applied")
    database.expire_all()
    moved_zero = database.get(Plant, plants[0].id)
    assert moved_zero is not None
    assert moved_zero.location_id == loc_c.id


def test_sowing_create_and_refusals_and_replay(
    authenticated_browser: tuple[str, str], database: Session
) -> None:
    identity = create_botanical_identity(
        database, BotanicalIdentityCreate(scientific_name="Offline Sowing")
    )
    good_loc = Location(name="Propagation Mat", supports_sowings=True)
    bad_loc = Location(name="Dry Shelf", supports_sowings=False)
    database.add_all([good_loc, bad_loc])
    database.flush()
    lot = SeedLot(botanical_identity_id=identity.id, label="Lot 1")
    reversed_lot = SeedLot(
        botanical_identity_id=identity.id, label="Lot Reversed", lifecycle="reversed"
    )
    database.add_all([lot, reversed_lot])
    database.flush()
    attach_initial_identification(database, lot)
    attach_initial_identification(database, reversed_lot)
    database.commit()

    # Refusals leave no ledger row.
    key = _key()
    for sowing_payload, expected in (
        ({"seed_lot_id": str(uuid7())}, (410, "seed_lot_gone")),
        ({"seed_lot_id": str(reversed_lot.id)}, (409, "seed_lot_reversed")),
        ({"seed_lot_id": str(lot.id), "location_id": str(uuid7())}, (410, "location_gone")),
        (
            {"seed_lot_id": str(lot.id), "location_id": str(bad_loc.id)},
            (409, "location_scope_not_supported"),
        ),
    ):
        status, _, body = _send(
            authenticated_browser,
            {"type": "sowing_create", "sowing": sowing_payload},
            key,
        )
        assert (status, body["detail"]["code"]) == expected
        assert _count(database, OfflineAction) == 0

    # Valid sowing_create returns sowing_id and preserves sowing_date.
    sowing_data: dict[str, Any] = {
        "seed_lot_id": str(lot.id),
        "label": "Tray 1",
        "sowing_date": DAY,
        "location_id": str(good_loc.id),
        "quantity": {"kind": "seed_count", "value": "20", "is_approximate": False},
    }
    action: dict[str, Any] = {"type": "sowing_create", "sowing": sowing_data}
    status, headers, first = _send(authenticated_browser, action, key)
    assert status == 200, first
    assert "idempotency-replayed" not in headers
    assert first["outcome"] == "applied"
    assert first["sowing_id"] is not None

    # Repeat returns stored answer.
    status, headers, replay = _send(authenticated_browser, action, key)
    assert (status, headers["idempotency-replayed"], replay) == (
        200,
        "true",
        {**first, "replayed": True},
    )

    # Same key with different payload is refused.
    status, _, conflict = _send(
        authenticated_browser,
        {"type": "sowing_create", "sowing": {**sowing_data, "label": "Tray 2"}},
        key,
    )
    assert (status, conflict["detail"]["code"]) == (409, "idempotency_key_conflict")

    # A second sowing from the same seed lot succeeds without conflict.
    status, _, second = _send(
        authenticated_browser,
        {"type": "sowing_create", "sowing": {**sowing_data, "label": "Tray 2"}},
    )
    assert status == 200
    assert second["sowing_id"] != first["sowing_id"]

    database.expire_all()
    stored = database.get(Sowing, UUID(first["sowing_id"]))
    assert stored is not None
    assert (stored.label, stored.sowing_date_day, stored.location_id) == ("Tray 1", 15, good_loc.id)


def test_germination_add_table_and_replay(
    authenticated_browser: tuple[str, str], database: Session
) -> None:
    identity = create_botanical_identity(
        database, BotanicalIdentityCreate(scientific_name="Offline Germ")
    )
    lot = SeedLot(botanical_identity_id=identity.id, label="Germ Lot")
    database.add(lot)
    database.flush()
    attach_initial_identification(database, lot)
    sowing = Sowing(
        seed_lot_id=lot.id,
        label="Germ Tray",
        sowing_date_precision="day",
        sowing_date_year=2026,
        sowing_date_month=12,
        sowing_date_day=10,
        quantity_kind="seed_count",
        quantity_value=Decimal(10),
        quantity_is_approximate=False,
    )
    database.add(sowing)
    database.commit()

    # 1. Sowing deleted -> 410 sowing_gone, no ledger row.
    key = _key()
    status, _, body = _send(
        authenticated_browser,
        {
            "type": "germination_add",
            "sowing_id": str(uuid7()),
            "observed_on": "2026-12-15",
            "newly_germinated_count": 3,
        },
        key,
    )
    assert (status, body["detail"]["code"]) == (410, "sowing_gone")
    assert _count(database, OfflineAction) == 0

    # 2. Day before exact sowing date -> 409 observation_before_sowing with sowing_date.
    status, _, body = _send(
        authenticated_browser,
        {
            "type": "germination_add",
            "sowing_id": str(sowing.id),
            "observed_on": "2026-12-09",
            "newly_germinated_count": 2,
        },
        key,
    )
    assert (status, body["detail"]["code"], body["detail"]["sowing_date"]) == (
        409,
        "observation_before_sowing",
        "2026-12-10",
    )
    assert _count(database, OfflineAction) == 0

    # 3. No count on that day -> added, returns observation_id.
    action = {
        "type": "germination_add",
        "sowing_id": str(sowing.id),
        "observed_on": "2026-12-15",
        "newly_germinated_count": 6,
    }
    status, headers, first = _send(authenticated_browser, action, key)
    assert status == 200, first
    assert "idempotency-replayed" not in headers
    assert first["outcome"] == "applied"
    assert first["observation_id"] is not None

    # Repeat after commit replays stored answer.
    status, headers, replay = _send(authenticated_browser, action, key)
    assert (status, headers["idempotency-replayed"], replay) == (
        200,
        "true",
        {**first, "replayed": True},
    )

    # Same key with different payload -> 409 idempotency_key_conflict.
    status, _, conflict = _send(
        authenticated_browser, {**action, "newly_germinated_count": 2}, key
    )
    assert (status, conflict["detail"]["code"]) == (409, "idempotency_key_conflict")

    # 4. Count on that day already exists -> 409 with server's count; never added up.
    status, _, dup = _send(
        authenticated_browser,
        {
            "type": "germination_add",
            "sowing_id": str(sowing.id),
            "observed_on": "2026-12-15",
            "newly_germinated_count": 2,
        },
    )
    assert (
        status,
        dup["detail"]["code"],
        dup["detail"]["existing_count"],
        dup["detail"]["existing_observation_id"],
        dup["detail"]["observed_on"],
    ) == (409, "observation_date_exists", 6, first["observation_id"], "2026-12-15")
    database.expire_all()
    obs = database.get(GerminationObservation, UUID(first["observation_id"]))
    assert obs is not None
    assert obs.newly_germinated_count == 6
    assert obs.observed_on == date(2026, 12, 15)

    # 5. Total above exact seed count -> 409 observations_exceed_seeds with counts.
    status, _, over = _send(
        authenticated_browser,
        {
            "type": "germination_add",
            "sowing_id": str(sowing.id),
            "observed_on": "2026-12-16",
            "newly_germinated_count": 5,
        },
    )
    assert (
        status,
        over["detail"]["code"],
        over["detail"]["exact_seed_count"],
        over["detail"]["observed_cumulative_count"],
    ) == (409, "observations_exceed_seeds", 10, 6)
    assert _count(database, GerminationObservation) == 1


def test_out_of_range_values_return_422_without_ledger_and_allow_retry_with_same_key(
    authenticated_browser: tuple[str, str], database: Session
) -> None:
    identity = create_botanical_identity(
        database, BotanicalIdentityCreate(scientific_name="Offline Range")
    )
    lot = SeedLot(botanical_identity_id=identity.id, label="Range Lot")
    database.add(lot)
    database.flush()
    attach_initial_identification(database, lot)
    sowing = Sowing(seed_lot_id=lot.id, label="Range Sowing")
    database.add(sowing)
    database.commit()

    germ_key = _key()
    status, _, body = _send(
        authenticated_browser,
        {
            "type": "germination_add",
            "sowing_id": str(sowing.id),
            "observed_on": "2026-12-15",
            "newly_germinated_count": 3_000_000_000,
        },
        germ_key,
    )
    assert (status, body["detail"]["code"]) == (422, "value_out_of_range")
    assert _count(database, OfflineAction) == 0
    assert _count(database, GerminationObservation) == 0

    status, _, ok_germ = _send(
        authenticated_browser,
        {
            "type": "germination_add",
            "sowing_id": str(sowing.id),
            "observed_on": "2026-12-15",
            "newly_germinated_count": 4,
        },
        germ_key,
    )
    assert status == 200
    assert ok_germ["outcome"] == "applied"
    assert ok_germ["observation_id"] is not None

    sow_key = _key()
    status, _, body = _send(
        authenticated_browser,
        {
            "type": "sowing_create",
            "sowing": {"seed_lot_id": str(lot.id), "germinated_count": 3_000_000_000},
        },
        sow_key,
    )
    assert (status, body["detail"]["code"]) == (422, "value_out_of_range")
    assert _count(database, OfflineAction) == 1
    assert _count(database, Sowing) == 1

    status, _, ok_sow = _send(
        authenticated_browser,
        {
            "type": "sowing_create",
            "sowing": {"seed_lot_id": str(lot.id), "germinated_count": 4},
        },
        sow_key,
    )
    assert status == 200
    assert ok_sow["outcome"] == "applied"
    assert ok_sow["sowing_id"] is not None
    assert _count(database, Sowing) == 2


def test_germination_add_together_rules_conflicts_and_replay(
    authenticated_browser: tuple[str, str], database: Session
) -> None:
    identity = create_botanical_identity(
        database, BotanicalIdentityCreate(scientific_name="Offline Add Together")
    )
    lot = SeedLot(botanical_identity_id=identity.id, label="AddTogether Lot")
    database.add(lot)
    database.flush()
    attach_initial_identification(database, lot)
    sowing = Sowing(
        seed_lot_id=lot.id,
        label="AddTogether Tray",
        sowing_date_precision="day",
        sowing_date_year=2026,
        sowing_date_month=12,
        sowing_date_day=10,
        quantity_kind="seed_count",
        quantity_value=Decimal(10),
        quantity_is_approximate=False,
    )
    database.add(sowing)
    database.commit()

    # Initial count of 4 on 2026-12-15.
    init_key = _key()
    base_action: dict[str, Any] = {
        "type": "germination_add",
        "sowing_id": str(sowing.id),
        "observed_on": "2026-12-15",
        "newly_germinated_count": 4,
    }
    status, _, created = _send(authenticated_browser, base_action, init_key)
    assert status == 200
    obs_id = created["observation_id"]

    # Same key first without and then with expected_existing_count -> idempotency_key_conflict.
    status, _, key_conflict = _send(
        authenticated_browser,
        {**base_action, "expected_existing_count": 4},
        init_key,
    )
    assert (status, key_conflict["detail"]["code"]) == (409, "idempotency_key_conflict")

    # Sum above exact seed count -> 409 observations_exceed_seeds, nothing changed, no ledger row.
    over_key = _key()
    status, _, over = _send(
        authenticated_browser,
        {
            "type": "germination_add",
            "sowing_id": str(sowing.id),
            "observed_on": "2026-12-15",
            "newly_germinated_count": 7,
            "expected_existing_count": 4,
        },
        over_key,
    )
    assert (
        status,
        over["detail"]["code"],
        over["detail"]["exact_seed_count"],
        over["detail"]["observed_cumulative_count"],
    ) == (409, "observations_exceed_seeds", 10, 4)
    database.expire_all()
    stored_obs = database.get(GerminationObservation, UUID(obs_id))
    assert stored_obs is not None
    assert stored_obs.newly_germinated_count == 4

    # Add together with matching expected_existing_count=4 (+3 -> 7), reusing over_key.
    add_action: dict[str, Any] = {
        "type": "germination_add",
        "sowing_id": str(sowing.id),
        "observed_on": "2026-12-15",
        "newly_germinated_count": 3,
        "expected_existing_count": 4,
    }
    status, headers, merged = _send(authenticated_browser, add_action, over_key)
    assert status == 200
    assert "idempotency-replayed" not in headers
    assert (merged["outcome"], merged["observation_id"]) == ("applied", obs_id)

    # Repeating the same key replays the stored answer without adding again.
    status, headers, replay = _send(authenticated_browser, add_action, over_key)
    assert (status, headers["idempotency-replayed"], replay) == (
        200,
        "true",
        {**merged, "replayed": True},
    )
    database.expire_all()
    stored_obs = database.get(GerminationObservation, UUID(obs_id))
    assert stored_obs is not None
    assert stored_obs.newly_germinated_count == 7

    # Number changed meanwhile (client still expects 4, server has 7) -> 409 observation_changed.
    status, _, stale = _send(
        authenticated_browser,
        {
            "type": "germination_add",
            "sowing_id": str(sowing.id),
            "observed_on": "2026-12-15",
            "newly_germinated_count": 2,
            "expected_existing_count": 4,
        },
    )
    assert (
        status,
        stale["detail"]["code"],
        stale["detail"]["observed_on"],
        stale["detail"]["existing_count"],
        stale["detail"]["existing_observation_id"],
    ) == (409, "observation_changed", "2026-12-15", 7, obs_id)

    # Observation deleted meanwhile -> 409 observation_changed with null count and id.
    database.execute(
        delete(GerminationObservation).where(GerminationObservation.id == UUID(obs_id))
    )
    database.commit()
    status, _, deleted_resp = _send(
        authenticated_browser,
        {
            "type": "germination_add",
            "sowing_id": str(sowing.id),
            "observed_on": "2026-12-15",
            "newly_germinated_count": 2,
            "expected_existing_count": 7,
        },
    )
    assert (
        status,
        deleted_resp["detail"]["code"],
        deleted_resp["detail"]["observed_on"],
        deleted_resp["detail"]["existing_count"],
        deleted_resp["detail"]["existing_observation_id"],
    ) == (409, "observation_changed", "2026-12-15", None, None)


def test_parallel_moves_same_key_and_two_phones_germination_on_postgresql(
    database_engine: Engine,
) -> None:
    """Real PostgreSQL connections racing on moves, sowings, germination and same-key submits."""
    user_id = uuid7()
    with Session(database_engine) as setup:
        setup.add(
            User(
                id=user_id,
                login_name=f"mat-race-{uuid7().hex[-8:]}",
                display_name="Phone",
                password_hash=password_hasher().hash("ConcurrentPass123!"),
                owner=True,
            )
        )
        identity = create_botanical_identity(
            setup, BotanicalIdentityCreate(scientific_name=f"Race Species {uuid7().hex[-6:]}")
        )
        loc_a = Location(name="Race A")
        loc_b = Location(name="Race B")
        loc_c = Location(name="Race C")
        setup.add_all([loc_a, loc_b, loc_c])
        setup.flush()
        p_same_key = create_plant(
            setup,
            PlantCreate(botanical_identity_id=identity.id, label="SameKey", location_id=loc_a.id),
        )
        p_conflict = create_plant(
            setup,
            PlantCreate(botanical_identity_id=identity.id, label="Conflict", location_id=loc_a.id),
        )
        lot = SeedLot(botanical_identity_id=identity.id, label="Race Lot")
        setup.add(lot)
        setup.flush()
        attach_initial_identification(setup, lot)
        sowing = Sowing(
            seed_lot_id=lot.id,
            label="Race Sowing",
            sowing_date_precision="day",
            sowing_date_year=2026,
            sowing_date_month=12,
            sowing_date_day=10,
        )
        setup.add(sowing)
        setup.commit()
        ids = (
            identity.id,
            loc_a.id,
            loc_b.id,
            loc_c.id,
            p_same_key.id,
            p_conflict.id,
            lot.id,
            sowing.id,
        )

    identity_id, loc_a_id, loc_b_id, loc_c_id, p_same_id, p_conf_id, lot_id, sowing_id = ids

    try:
        # 1. Same key sent twice at the same moment for move -> one applied, one replayed.
        same_key = _key()
        move_payload = OfflineActionRequest.model_validate(
            {
                "recorded_at": RECORDED,
                "action": {
                    "type": "move",
                    "targets": [
                        {"kind": "plant", "id": str(p_same_id), "seen_location_id": str(loc_a_id)}
                    ],
                    "to_location_id": str(loc_b_id),
                    "occurred_on": DAY,
                },
            }
        )
        barrier_same = threading.Barrier(2)

        def run_same(_i: int) -> tuple[bool, UUID | None]:
            with Session(database_engine) as session:
                barrier_same.wait(timeout=5)
                ans = service.submit(session, user_id, same_key, move_payload)
                session.commit()
                return ans.replayed, ans.batch_id

        with ThreadPoolExecutor(max_workers=2) as pool:
            same_res = list(pool.map(run_same, range(2)))
        assert sorted(r for r, _ in same_res) == [False, True]
        assert len({b for _, b in same_res}) == 1

        # 2. Parallel moves A->B and A->C on the same plant -> one applied, one 409 move_conflict.
        barrier_move = threading.Barrier(2)

        def run_move_race(dest_id: UUID) -> tuple[str, str | None]:
            payload = OfflineActionRequest.model_validate(
                {
                    "recorded_at": RECORDED,
                    "action": {
                        "type": "move",
                        "targets": [
                            {
                                "kind": "plant",
                                "id": str(p_conf_id),
                                "seen_location_id": str(loc_a_id),
                            }
                        ],
                        "to_location_id": str(dest_id),
                        "occurred_on": DAY,
                    },
                }
            )
            with Session(database_engine) as session:
                barrier_move.wait(timeout=5)
                try:
                    ans = service.submit(session, user_id, _key(), payload)
                    session.commit()
                    return ans.outcome, None
                except service.OfflineActionError as error:
                    session.rollback()
                    return error.code, error.records[0].current_location

        with ThreadPoolExecutor(max_workers=2) as pool:
            race_res = list(pool.map(run_move_race, [loc_b_id, loc_c_id]))
        assert sorted(status for status, _ in race_res) == ["applied", "move_conflict"]
        loser_place = next(place for status, place in race_res if status == "move_conflict")
        assert loser_place in {"Race B", "Race C"}

        # 3. Two phones creating sowings from the same seed lot at once -> both succeed.
        barrier_sow = threading.Barrier(2)

        def run_sow(index: int) -> UUID | None:
            payload = OfflineActionRequest.model_validate(
                {
                    "recorded_at": RECORDED,
                    "action": {
                        "type": "sowing_create",
                        "sowing": {"seed_lot_id": str(lot_id), "label": f"Parallel {index}"},
                    },
                }
            )
            with Session(database_engine) as session:
                barrier_sow.wait(timeout=5)
                ans = service.submit(session, user_id, _key(), payload)
                session.commit()
                return ans.sowing_id

        with ThreadPoolExecutor(max_workers=2) as pool:
            sown_ids = list(pool.map(run_sow, range(2)))
        assert len({sid for sid in sown_ids if sid is not None}) == 2

        # 4. Two phones counting germination on the same day -> one added, one refused with count.
        barrier_germ = threading.Barrier(2)

        def run_germ(count: int) -> tuple[str, int | None]:
            payload = OfflineActionRequest.model_validate(
                {
                    "recorded_at": RECORDED,
                    "action": {
                        "type": "germination_add",
                        "sowing_id": str(sowing_id),
                        "observed_on": "2026-12-15",
                        "newly_germinated_count": count,
                    },
                }
            )
            with Session(database_engine) as session:
                barrier_germ.wait(timeout=5)
                try:
                    ans = service.submit(session, user_id, _key(), payload)
                    session.commit()
                    return ans.outcome, None
                except service.OfflineActionError as error:
                    session.rollback()
                    extra = dict(error.extra)
                    existing_count = extra.get("existing_count")
                    assert isinstance(existing_count, int)
                    return error.code, existing_count

        with ThreadPoolExecutor(max_workers=2) as pool:
            germ_res = list(pool.map(run_germ, [3, 5]))
        assert sorted(code for code, _ in germ_res) == ["applied", "observation_date_exists"]
        loser_count = next(c for code, c in germ_res if code == "observation_date_exists")
        assert loser_count in {3, 5}
        with Session(database_engine) as check:
            obs_rows = list(
                check.scalars(
                    select(GerminationObservation).where(
                        GerminationObservation.sowing_id == sowing_id
                    )
                )
            )
            assert len(obs_rows) == 1
            assert obs_rows[0].newly_germinated_count == loser_count
            existing_obs_id = obs_rows[0].id

        # 5. Same key sent twice at the same moment for add-together -> sum saved once.
        merge_key = _key()
        merge_payload = OfflineActionRequest.model_validate(
            {
                "recorded_at": RECORDED,
                "action": {
                    "type": "germination_add",
                    "sowing_id": str(sowing_id),
                    "observed_on": "2026-12-15",
                    "newly_germinated_count": 2,
                    "expected_existing_count": loser_count,
                },
            }
        )
        barrier_merge_same = threading.Barrier(2)

        def run_merge_same(_i: int) -> tuple[bool, UUID | None]:
            with Session(database_engine) as session:
                barrier_merge_same.wait(timeout=5)
                ans = service.submit(session, user_id, merge_key, merge_payload)
                session.commit()
                return ans.replayed, ans.observation_id

        with ThreadPoolExecutor(max_workers=2) as pool:
            merge_same_res = list(pool.map(run_merge_same, range(2)))
        assert sorted(r for r, _ in merge_same_res) == [False, True]
        assert {oid for _, oid in merge_same_res} == {existing_obs_id}
        after_first_merge = loser_count + 2

        # 6. Two phones adding together at once (different keys) -> one applied, one changed.
        barrier_merge_race = threading.Barrier(2)

        def run_merge_race(delta: int) -> tuple[str, int | None]:
            payload = OfflineActionRequest.model_validate(
                {
                    "recorded_at": RECORDED,
                    "action": {
                        "type": "germination_add",
                        "sowing_id": str(sowing_id),
                        "observed_on": "2026-12-15",
                        "newly_germinated_count": delta,
                        "expected_existing_count": after_first_merge,
                    },
                }
            )
            with Session(database_engine) as session:
                barrier_merge_race.wait(timeout=5)
                try:
                    ans = service.submit(session, user_id, _key(), payload)
                    session.commit()
                    return ans.outcome, None
                except service.OfflineActionError as error:
                    session.rollback()
                    extra = dict(error.extra)
                    seen_count = extra.get("existing_count")
                    assert isinstance(seen_count, int)
                    return error.code, seen_count

        with ThreadPoolExecutor(max_workers=2) as pool:
            merge_race_res = list(pool.map(run_merge_race, [1, 4]))
        assert sorted(code for code, _ in merge_race_res) == ["applied", "observation_changed"]
        final_reported = next(c for code, c in merge_race_res if code == "observation_changed")
        assert final_reported in {after_first_merge + 1, after_first_merge + 4}
        with Session(database_engine) as check:
            final_obs = check.get(GerminationObservation, existing_obs_id)
            assert final_obs is not None
            assert final_obs.newly_germinated_count == final_reported
    finally:
        with Session(database_engine) as cleanup:
            cleanup.execute(delete(OfflineAction).where(OfflineAction.user_id == user_id))
            cleanup.execute(
                delete(GerminationObservation).where(GerminationObservation.sowing_id == sowing_id)
            )
            cleanup.execute(delete(Sowing).where(Sowing.seed_lot_id == lot_id))
            cleanup.execute(delete(Event).where(Event.plant_id.in_([p_same_id, p_conf_id])))
            cleanup.execute(
                delete(Identification).where(Identification.plant_id.in_([p_same_id, p_conf_id]))
            )
            cleanup.execute(delete(Identification).where(Identification.seed_lot_id == lot_id))
            cleanup.execute(delete(Plant).where(Plant.id.in_([p_same_id, p_conf_id])))
            cleanup.execute(delete(SeedLot).where(SeedLot.id == lot_id))
            cleanup.execute(
                delete(Location).where(Location.id.in_([loc_a_id, loc_b_id, loc_c_id]))
            )
            cleanup.execute(delete(BotanicalIdentity).where(BotanicalIdentity.id == identity_id))
            cleanup.execute(delete(User).where(User.id == user_id))
            cleanup.commit()


def test_demo_readonly_refuses_material_offline_actions(
    database: Session, tmp_path: Path
) -> None:
    (tmp_path / DEMO_MARKER_FILENAME).write_text(f"{DEMO_MARKER_TOKEN}\n", encoding="ascii")
    settings = Settings.model_validate(
        {
            "environment": Environment.PRODUCTION,
            "database_url": "postgresql+psycopg://unused",
            "canonical_origin": "https://demo.example.org",
            "cookie_mode": CookieMode.SECURE,
            "attachment_storage_root": str(tmp_path),
            "references_setup": "off",
            "demo_readonly": True,
        }
    )
    with patch("florabase.main.get_settings", return_value=settings):
        app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_database_session] = lambda: database

    actions: list[dict[str, Any]] = [
        {
            "type": "move",
            "targets": [{"kind": "plant", "id": str(uuid7()), "seen_location_id": None}],
            "to_location_id": str(uuid7()),
            "occurred_on": DAY,
        },
        {
            "type": "sowing_create",
            "sowing": {"seed_lot_id": str(uuid7())},
        },
        {
            "type": "germination_add",
            "sowing_id": str(uuid7()),
            "observed_on": "2026-12-15",
            "newly_germinated_count": 2,
        },
    ]
    with TestClient(app, base_url="https://demo.example.org") as client:
        for action in actions:
            resp = client.post(
                URL,
                json={"recorded_at": RECORDED, "action": action},
                headers={"Origin": "https://demo.example.org", "Idempotency-Key": _key()},
            )
            assert resp.status_code == 403
            assert resp.json()["detail"]["code"] == DEMO_READONLY_CODE
