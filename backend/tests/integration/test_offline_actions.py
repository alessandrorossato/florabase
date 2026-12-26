"""OFFLINE-ACTIONS-001: an action from a phone reaches the server exactly once."""

from __future__ import annotations

import os
import threading
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID, uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, create_engine, delete, func, inspect, select
from sqlalchemy.orm import Session

from alembic import command
from florabase.auth.model import User
from florabase.auth.security import password_hasher
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import BotanicalIdentityCreate
from florabase.botanical_identities.service import create_botanical_identity
from florabase.events.model import Event
from florabase.identifications.model import Identification
from florabase.offline_actions import service
from florabase.offline_actions.model import OfflineAction
from florabase.offline_actions.schemas import OfflineActionRequest
from florabase.plants.model import Plant
from florabase.plants.schemas import PlantCreate, PlantGroupCreate, PlantGroupQuantity
from florabase.plants.service import create_plant, create_plant_group
from florabase.schedule.model import ScheduledActivity

from .test_supplier_api import ORIGIN, mutate, request
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration
URL = "/api/v1/offline-actions"
DAY = {"precision": "day", "year": 2026, "month": 12, "day": 20}
RECORDED = "2026-12-20T18:30:00+01:00"


@dataclass(frozen=True)
class Collection:
    plants: list[UUID]
    group: UUID


@pytest.fixture
def collection(database_connection: Connection) -> Collection:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as database:
        identity = create_botanical_identity(
            database, BotanicalIdentityCreate(scientific_name="Hoya carnosa")
        )
        plants = [
            create_plant(
                database, PlantCreate(botanical_identity_id=identity.id, label=f"Hoya {i}")
            )
            for i in range(3)
        ]
        group = create_plant_group(
            database,
            PlantGroupCreate(
                botanical_identity_id=identity.id,
                label="Tray",
                quantity=PlantGroupQuantity(value=6, is_approximate=False),
            ),
        )
        made = Collection([plant.id for plant in plants], group.id)
        database.commit()
    return made


@pytest.fixture
def database(database_connection: Connection) -> Iterator[Session]:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as session:
        yield session


def _key() -> str:
    return f"offline-{uuid7().hex}"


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


def _entry(plant: UUID, **event: Any) -> dict[str, Any]:
    return {
        "type": "journal_entry",
        "target_kind": "plant",
        "target_id": str(plant),
        "event": {"kind": "observation", "occurred_on": DAY, **event},
    }


def _count(database: Session, model: type[Event] | type[OfflineAction]) -> int:
    database.expire_all()
    return database.scalar(select(func.count()).select_from(model)) or 0


def _activity(browser: tuple[str, str], target: UUID | None, **values: Any) -> dict[str, Any]:
    status, _, body = mutate(
        browser,
        "POST",
        "/api/v1/schedule",
        {
            "activity_kind": "inspect",
            "title": "Look for buds",
            "due_on": "2026-12-20",
            "target": {"kind": "plant", "id": str(target)} if target else None,
            **values,
        },
    )
    assert status == 201, body
    return dict(body)


def _done(activity: dict[str, Any], target: UUID | None, **values: Any) -> dict[str, Any]:
    return {
        "type": "schedule_complete",
        "activity_id": activity["id"],
        "seen_target": {"kind": "plant", "id": str(target)} if target else None,
        **values,
    }


EVENT = {"kind": "observation", "occurred_on": "2026-12-20", "notes": "Two buds"}


def test_journal_entry_is_added_once_and_its_answer_can_be_read_again(
    authenticated_browser: tuple[str, str], collection: Collection, database: Session
) -> None:
    key = _key()
    action = _entry(collection.plants[0], notes="New leaf")
    status, headers, first = _send(authenticated_browser, action, key)
    assert status == 200, first
    assert "idempotency-replayed" not in headers
    assert (first["outcome"], first["replayed"], len(first["event_ids"])) == ("applied", False, 1)

    status, headers, second = _send(authenticated_browser, action, key)
    assert status == 200
    assert headers["idempotency-replayed"] == "true"
    assert second == {**first, "replayed": True}
    assert _count(database, Event) == 1
    event = database.get(Event, UUID(first["event_ids"][0]))
    assert event is not None
    assert (event.plant_id, event.notes, event.occurred_on_day) == (
        collection.plants[0],
        "New leaf",
        20,
    )

    status, _, conflict = _send(
        authenticated_browser, _entry(collection.plants[0], notes="Other"), key
    )
    assert (status, conflict["detail"]["code"]) == (409, "idempotency_key_conflict")

    cookie, _ = authenticated_browser
    status, _, stored = request("GET", f"{URL}/by-key/{key}", headers={"cookie": cookie})
    assert (status, stored) == (200, second)
    status, _, missing = request("GET", f"{URL}/by-key/{_key()}", headers={"cookie": cookie})
    assert (status, missing["detail"]["code"]) == (404, "action_not_found")
    assert request("GET", f"{URL}/by-key/{key}")[0] == 401


def test_the_answer_stays_the_same_after_the_entry_was_deleted(
    authenticated_browser: tuple[str, str], collection: Collection, database: Session
) -> None:
    key, action = _key(), _entry(collection.plants[0])
    first = _send(authenticated_browser, action, key)[2]
    database.execute(delete(Event))
    database.commit()
    status, _, again = _send(authenticated_browser, action, key)
    assert (status, again) == (200, {**first, "replayed": True})
    assert _count(database, Event) == 0


def test_a_refusal_leaves_nothing_behind_and_the_same_key_can_be_sent_again(
    authenticated_browser: tuple[str, str], collection: Collection, database: Session
) -> None:
    key = _key()
    status, _, gone = _send(authenticated_browser, _entry(uuid7()), key)
    assert (status, gone["detail"]["code"]) == (410, "record_gone")
    assert _count(database, OfflineAction) == 0
    assert _send(authenticated_browser, _entry(collection.plants[0]), key)[0] == 200


@pytest.mark.parametrize(
    "event",
    [
        {"kind": "death"},
        {"kind": "loss"},
        {"kind": "discarded"},
        {"kind": "harvest"},
        {"kind": "transfer"},
        {"kind": "movement", "destination_location_id": str(uuid7())},
        {"kind": "extraction", "resulting_plant_id": str(uuid7())},
    ],
)
def test_entries_that_change_the_record_are_refused(
    authenticated_browser: tuple[str, str],
    collection: Collection,
    database: Session,
    event: dict[str, Any],
) -> None:
    status, _, _ = _send(authenticated_browser, _entry(collection.plants[0], **event))
    assert status == 422
    assert _count(database, Event) == 0


def test_measurement_needs_a_single_plant_and_inactive_plants_keep_their_journal(
    authenticated_browser: tuple[str, str], collection: Collection, database: Session
) -> None:
    height = {
        "kind": "measurement",
        "measurement": {"quantity": "height", "value": "12.5", "unit": "cm"},
    }
    on_group = {
        **_entry(collection.group, **height),
        "target_kind": "plant_group",
    }
    assert _send(authenticated_browser, on_group)[0] == 422
    assert _send(authenticated_browser, _entry(collection.plants[0], **height))[0] == 200
    plant = database.get(Plant, collection.plants[1])
    assert plant is not None
    plant.lifecycle = "dead"
    database.commit()
    assert _send(authenticated_browser, _entry(collection.plants[1]))[0] == 200


def test_care_skips_gone_and_inactive_records_and_can_be_undone(
    authenticated_browser: tuple[str, str], collection: Collection, database: Session
) -> None:
    first, second, _ = collection.plants
    plant = database.get(Plant, second)
    assert plant is not None
    plant.lifecycle = "dead"
    database.commit()
    gone = uuid7()
    action = {
        "type": "care",
        "kind": "watering",
        "occurred_on": DAY,
        "notes": "Rain water",
        "records": [
            {"kind": "plant", "id": str(first)},
            {"kind": "plant", "id": str(second)},
            {"kind": "plant", "id": str(gone)},
            {"kind": "plant_group", "id": str(collection.group)},
        ],
    }
    key = _key()
    status, _, body = _send(authenticated_browser, action, key)
    assert status == 200, body
    assert body["outcome"] == "partly_applied"
    assert len(body["event_ids"]) == 2
    assert [(row["id"], row["reason"]) for row in body["skipped"]] == [
        (str(second), "inactive"),
        (str(gone), "missing"),
    ]
    assert _send(authenticated_browser, action, key)[2]["batch_id"] == body["batch_id"]
    assert _count(database, Event) == 2
    status, _, undone = mutate(
        authenticated_browser, "DELETE", f"/api/v1/bulk/care/batches/{body['batch_id']}"
    )
    assert (status, undone["deleted_count"]) == (200, 2)

    none_left = {**action, "records": action["records"][1:3]}  # type: ignore[index]
    status, _, refused = _send(authenticated_browser, none_left)
    assert (status, refused["detail"]["code"]) == (409, "nothing_to_log")
    assert [row["reason"] for row in refused["detail"]["skipped"]] == ["inactive", "missing"]


def test_activity_is_completed_even_after_a_new_date(
    authenticated_browser: tuple[str, str], collection: Collection, database: Session
) -> None:
    plant = collection.plants[0]
    activity = _activity(authenticated_browser, plant)
    status, _, moved = mutate(
        authenticated_browser,
        "PUT",
        f"/api/v1/schedule/{activity['id']}",
        {
            "activity_kind": "inspect",
            "title": "Look again",
            "due_on": "2026-12-28",
            "target": {"kind": "plant", "id": str(plant)},
            "expected_version": activity["version"],
        },
    )
    assert status == 200, moved
    status, _, body = _send(authenticated_browser, _done(activity, plant, event=EVENT))
    assert status == 200, body
    assert (body["outcome"], body["entry_not_saved"]) == ("applied", False)
    stored = database.get(ScheduledActivity, UUID(activity["id"]))
    assert stored is not None
    assert stored.status == "completed"
    assert [str(stored.linked_event_id)] == body["event_ids"]
    event = database.get(Event, stored.linked_event_id)
    assert event is not None
    assert event.notes == "Two buds"


def test_activity_already_completed_elsewhere_gets_no_second_entry(
    authenticated_browser: tuple[str, str], collection: Collection, database: Session
) -> None:
    plant = collection.plants[0]
    for event, not_saved in ((EVENT, True), (None, False)):
        activity = _activity(authenticated_browser, plant)
        assert (
            mutate(
                authenticated_browser,
                "POST",
                f"/api/v1/schedule/{activity['id']}/complete",
                {"expected_version": activity["version"]},
            )[0]
            == 200
        )
        body = _send(authenticated_browser, _done(activity, plant, event=event))[2]
        assert (body["outcome"], body["event_ids"], body["entry_not_saved"]) == (
            "already_done",
            [],
            not_saved,
        )
    assert _count(database, Event) == 0


def test_activity_that_no_longer_applies_is_refused(
    authenticated_browser: tuple[str, str], collection: Collection, database: Session
) -> None:
    first, second, _ = collection.plants

    def refused(action: dict[str, Any]) -> tuple[int, str]:
        status, _, body = _send(authenticated_browser, action)
        return status, body["detail"]["code"]

    assert refused(_done({"id": str(uuid7())}, None)) == (410, "activity_gone")
    activity = _activity(authenticated_browser, first)
    assert refused(_done(activity, second)) == (409, "activity_target_changed")
    assert refused(_done(activity, None)) == (409, "activity_target_changed")
    plant = database.get(Plant, first)
    assert plant is not None
    plant.lifecycle = "dead"
    database.commit()
    assert refused(_done(activity, first, event=EVENT)) == (409, "schedule_target_inactive")
    assert _send(authenticated_browser, _done(activity, first))[0] == 200

    cancelled = _activity(authenticated_browser, None)
    mutate(
        authenticated_browser,
        "POST",
        f"/api/v1/schedule/{cancelled['id']}/cancel",
        {"expected_version": cancelled["version"]},
    )
    assert refused(_done(cancelled, None)) == (409, "activity_cancelled")
    watering = _activity(authenticated_browser, second, activity_kind="water")
    assert refused(_done(watering, second, event=EVENT)) == (409, "schedule_event_incompatible")
    assert _count(database, Event) == 0


def test_request_shape_key_and_session_are_checked(
    authenticated_browser: tuple[str, str], collection: Collection
) -> None:
    action = _entry(collection.plants[0])
    status, _, body = _send(authenticated_browser, action, "short")
    assert (status, body["detail"]["code"]) == (422, "invalid_idempotency_key")
    status, _, _ = mutate(
        authenticated_browser, "POST", URL, {"recorded_at": RECORDED, "action": action}
    )
    assert status == 422
    for wrong in (
        {"type": "move"},
        {"type": "care", "kind": "watering", "records": []},
        {**action, "location_id": str(uuid7())},
    ):
        assert _send(authenticated_browser, wrong)[0] == 422
    status, _, _ = mutate(
        authenticated_browser,
        "POST",
        URL,
        {"recorded_at": "2026-12-20T18:30:00", "action": action},
    )
    assert status == 422
    assert request("POST", URL, body={}, headers={"origin": ORIGIN})[0] == 401


def test_expired_rows_are_pruned(
    authenticated_browser: tuple[str, str], collection: Collection, database: Session
) -> None:
    old = _key()
    assert _send(authenticated_browser, _entry(collection.plants[0]), old)[0] == 200
    row = database.scalars(select(OfflineAction)).one()
    assert row.expires_at - row.created_at == timedelta(days=400)
    assert row.recorded_at == datetime(2026, 12, 20, 17, 30, tzinfo=UTC)
    row.created_at = datetime(2020, 1, 1, tzinfo=UTC)
    row.expires_at = datetime(2021, 1, 1, tzinfo=UTC)
    database.commit()
    assert _send(authenticated_browser, _entry(collection.plants[0]))[0] == 200
    keys = set(database.scalars(select(OfflineAction.idempotency_key)))
    assert len(keys) == 1
    assert old not in keys


def test_two_requests_with_one_key_at_the_same_time_add_one_entry(database_engine: Engine) -> None:
    """Real connections: the second waits for the first and gets its answer."""
    user_id, key = uuid7(), _key()
    with Session(database_engine) as setup:
        setup.add(
            User(
                id=user_id,
                login_name=f"phone-{uuid7().hex[-8:]}",
                display_name="Phone",
                password_hash=password_hasher().hash("ConcurrentPass123!"),
                owner=True,
            )
        )
        identity = create_botanical_identity(
            setup, BotanicalIdentityCreate(scientific_name=f"Hoya race{uuid7().hex[-6:]}")
        )
        plant = create_plant(setup, PlantCreate(botanical_identity_id=identity.id))
        identity_id, plant_id = identity.id, plant.id
        setup.commit()
    payload = OfflineActionRequest.model_validate(
        {"recorded_at": RECORDED, "action": _entry(plant_id)}
    )
    barrier = threading.Barrier(4)

    def worker(_index: int) -> tuple[bool, list[UUID]]:
        with Session(database_engine) as session:
            barrier.wait(timeout=5)
            answer = service.submit(session, user_id, key, payload)
            session.commit()
            return answer.replayed, answer.event_ids

    try:
        with ThreadPoolExecutor(max_workers=4) as pool:
            answers = list(pool.map(worker, range(4)))
        assert sorted(replayed for replayed, _ in answers) == [False, True, True, True]
        assert len({tuple(ids) for _, ids in answers}) == 1
        with Session(database_engine) as check:
            entries = check.scalar(
                select(func.count()).select_from(Event).where(Event.plant_id == plant_id)
            )
            assert entries == 1
    finally:
        with Session(database_engine) as cleanup:
            cleanup.execute(delete(Event).where(Event.plant_id == plant_id))
            cleanup.execute(delete(Identification).where(Identification.plant_id == plant_id))
            cleanup.execute(delete(Plant).where(Plant.id == plant_id))
            cleanup.execute(delete(BotanicalIdentity).where(BotanicalIdentity.id == identity_id))
            cleanup.execute(delete(User).where(User.id == user_id))
            cleanup.commit()


def test_migration_0067_downgrade_and_upgrade() -> None:
    config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
    url = os.environ["FLORABASE_DATABASE_URL"]
    config.set_main_option("sqlalchemy.url", url)
    engine = create_engine(url)
    try:
        command.downgrade(config, "20261224_0066")
        assert "offline_actions" not in inspect(engine).get_table_names()
        command.upgrade(config, "20261226_0067")
        assert "offline_actions" in inspect(engine).get_table_names()
    finally:
        command.upgrade(config, "head")
        engine.dispose()
