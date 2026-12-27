"""PostgreSQL integration tests for recurring activities and routines (SCHEDULE-003)."""

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta, timezone
from threading import Barrier
from uuid import UUID, uuid7

import pytest
from alembic.config import Config
from sqlalchemy import Connection, Engine, delete, func, select
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Session

from alembic import command
from florabase.attachments.model import Attachment, AttachmentState
from florabase.auth.service import bootstrap_owner
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.collection_photos.model import MediaAsset, RecordMediaLink
from florabase.events.model import Event
from florabase.lineage.cascade import cascade_delete, delete_preview
from florabase.locations.model import Location
from florabase.offline_actions.schemas import (
    OfflineActionRequest,
    OfflineScheduleEvent,
    ScheduleCompleteAction,
)
from florabase.offline_actions.service import submit as submit_offline_action
from florabase.plants.model import Plant, PlantGroup
from florabase.schedule import service
from florabase.schedule.model import ScheduledActivity, ScheduleRoutine
from florabase.schedule.schemas import (
    RoutineResume,
    RoutineRuleWrite,
    RoutineStop,
    ScheduleComplete,
    ScheduleEvent,
    SchedulePostpone,
    SchedulePostponeBatch,
    SchedulePostponeItem,
    ScheduleTarget,
    ScheduleUpdate,
    ScheduleWrite,
)

from .test_supplier_api import ORIGIN, mutate, request
from .test_supplier_api import authenticated_browser as authenticated_browser

pytestmark = pytest.mark.integration
TODAY = date(2026, 12, 27)


def _seed_plant(
    db: Session, *, label: str = "Monstera #1", location: Location | None = None
) -> Plant:
    identity = BotanicalIdentity(scientific_name=f"Monstera {label}")
    db.add(identity)
    db.flush()
    plant = Plant(
        direct_origin_kind="unknown",
        botanical_identity_id=identity.id,
        label=label,
        lifecycle="active",
        location_id=location.id if location else None,
    )
    db.add(plant)
    db.flush()
    return plant


def test_routine_complete_retry_skip_postpone_pause_resume_stop(
    database_connection: Connection,
) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        plant = _seed_plant(db)
        target = ScheduleTarget(kind="plant", id=plant.id)

        # Create routine with optional title omitted -> defaults to activity kind label
        created = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=date(2026, 12, 27),
                target=target,
                notes="Rainwater only",
                routine=RoutineRuleWrite(every=3, unit="day", counts_from="done"),
            ),
        )
        assert created.title == "Water"
        assert created.routine_id is not None
        assert created.planned_for == date(2026, 12, 27)
        routine_id = created.routine_id

        # Plain cancel of a routine activity is refused
        with pytest.raises(service.ScheduleError) as plain_cancel:
            service.cancel(db, created.id, created.version)
        assert plain_cancel.value.code == "schedule_routine_cancel_requires_choice"

        # Update without routine fields keeps the routine intact (compatibility)
        updated = service.update(
            db,
            created.id,
            ScheduleUpdate(
                activity_kind="water",
                title="Water monstera",
                due_on=date(2026, 12, 27),
                target=target,
                notes="Updated note",
                expected_version=created.version,
            ),
        )
        assert updated.routine_id == routine_id

        # Postpone changes only due_on, leaving planned_for unchanged
        postponed = service.postpone(
            db,
            updated.id,
            SchedulePostpone(expected_version=updated.version, due_on=date(2026, 12, 29)),
        )
        assert postponed.due_on == date(2026, 12, 29)
        assert postponed.planned_for == date(2026, 12, 27)

        # Complete with Journal entry (water -> watering) creates next activity & copies edits
        complete_payload = ScheduleComplete(
            expected_version=postponed.version,
            completed_on=date(2026, 12, 28),
            event=ScheduleEvent(kind="watering", occurred_on=date(2026, 12, 28), notes="Done"),
        )
        outcome = service.complete_with_outcome(db, postponed.id, complete_payload, today=TODAY)
        assert outcome.logged_event_count == 1
        assert outcome.activity.linked_event_id is not None
        assert outcome.activity.completed_on == date(2026, 12, 28)
        assert outcome.next_activity is not None
        assert outcome.next_activity.due_on == date(2026, 12, 31)
        assert outcome.next_activity.planned_for == date(2026, 12, 31)
        assert outcome.next_activity.title == "Water monstera"
        assert outcome.next_activity.notes == "Updated note"

        # Exact retry returns the same result without creating another activity or event
        retried = service.complete_with_outcome(db, postponed.id, complete_payload, today=TODAY)
        assert retried.activity.id == outcome.activity.id
        assert retried.next_activity is not None
        assert retried.next_activity.id == outcome.next_activity.id
        assert retried.logged_event_count == 1
        assert (
            db.scalar(
                select(func.count())
                .select_from(ScheduledActivity)
                .where(ScheduledActivity.routine_id == routine_id)
            )
            == 2
        )

        # Skip this time cancels open activity and creates next counted from today (for done)
        skipped = service.skip_with_outcome(
            db, outcome.next_activity.id, outcome.next_activity.version, today=date(2027, 1, 2)
        )
        assert skipped.activity.status == "cancelled"
        assert skipped.next_activity is not None
        assert skipped.next_activity.due_on == date(2027, 1, 5)

        # Pause cancels open activity
        routine = service.require_routine(db, routine_id)
        paused = service.pause_routine(db, routine_id, routine.version)
        assert paused.state == "paused"
        assert (
            db.scalar(
                select(func.count())
                .select_from(ScheduledActivity)
                .where(
                    ScheduledActivity.routine_id == routine_id,
                    ScheduledActivity.status == "planned",
                )
            )
            == 0
        )

        # Resume asks for next date and creates it from the latest activity
        resumed = service.resume_routine(
            db,
            routine_id,
            RoutineResume(expected_version=paused.version, next_due_on=date(2027, 2, 1)),
        )
        assert resumed.state == "active"
        routine_item = service.get_routine(db, routine_id, TODAY)
        assert routine_item.next_activity is not None
        assert routine_item.next_activity.due_on == date(2027, 2, 1)
        assert routine_item.last_done_on == date(2026, 12, 28)
        assert routine_item.completed_count == 1

        # Stop repeating while keeping the open activity as a normal single activity
        stopped = service.stop_routine(
            db, routine_id, RoutineStop(expected_version=resumed.version, keep_open_activity=True)
        )
        assert stopped.routine is not None
        assert stopped.routine.state == "ended"
        assert stopped.kept_activity is not None
        kept = service.require_activity(db, routine_item.next_activity.id)
        assert kept.status == "planned"
        assert kept.routine_id is None
        assert kept.planned_for is None
        # History is preserved (1 completed + 2 cancelled from skip & pause)
        assert (
            db.scalar(
                select(func.count())
                .select_from(ScheduledActivity)
                .where(ScheduledActivity.routine_id == routine_id)
            )
            == 3
        )


def test_late_fixed_routine_and_season_boundary(database_connection: Connection) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="fertilize",
                title="Feed citrus",
                due_on=date(2026, 10, 15),
                routine=RoutineRuleWrite(
                    every=2,
                    unit="week",
                    counts_from="planned",
                    months=[3, 4, 5, 6, 7, 8, 9, 10],
                ),
            ),
        )
        # Complete late across winter:
        # Oct 15 + 14d = Oct 29 (<= Mar 10), + 14d = Nov 12 -> Mar 1 (<= Mar 10), + 14d = Mar 15
        outcome = service.complete_with_outcome(
            db,
            act.id,
            ScheduleComplete(expected_version=act.version, completed_on=date(2027, 3, 10)),
            today=date(2027, 3, 10),
        )
        assert outcome.next_activity is not None
        assert outcome.next_activity.due_on == date(2027, 3, 15)
        assert outcome.next_activity.planned_for == date(2027, 3, 15)


def test_retired_target_ends_routine_and_reports_reason(database_connection: Connection) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        plant = _seed_plant(db, label="Retiring fern")
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=TODAY,
                target=ScheduleTarget(kind="plant", id=plant.id),
                routine=RoutineRuleWrite(every=4, unit="day", counts_from="done"),
            ),
        )
        assert act.routine_id is not None
        plant.lifecycle = "dead"
        db.flush()

        outcome = service.complete_with_outcome(
            db,
            act.id,
            ScheduleComplete(expected_version=act.version, completed_on=TODAY),
            today=TODAY,
        )
        assert outcome.next_activity is None
        assert outcome.routine_ended_reason == "target_inactive"
        routine = service.require_routine(db, act.routine_id)
        assert routine.state == "ended"


def test_location_care_sublocations_batch_and_empty_location(
    database_connection: Connection,
) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        greenhouse = Location(name="Greenhouse")
        db.add(greenhouse)
        db.flush()
        bench = Location(name="Bench A", parent_id=greenhouse.id)
        empty_shelf = Location(name="Empty shelf")
        db.add_all([bench, empty_shelf])
        db.flush()

        p1 = _seed_plant(db, label="P1", location=greenhouse)
        p2 = _seed_plant(db, label="P2", location=bench)
        dead = _seed_plant(db, label="Dead", location=bench)
        dead.lifecycle = "dead"
        grp = PlantGroup(
            direct_origin_kind="unknown",
            botanical_identity_id=p1.botanical_identity_id,
            label="Tray 1",
            lifecycle="active",
            location_id=bench.id,
        )
        db.add(grp)
        db.flush()

        # Watering greenhouse logs care on active plants + group across sublocations
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="prune",
                due_on=TODAY,
                target=ScheduleTarget(kind="location", id=greenhouse.id),
                routine=RoutineRuleWrite(every=1, unit="month", counts_from="planned"),
            ),
        )
        outcome = service.complete_with_outcome(
            db,
            act.id,
            ScheduleComplete(
                expected_version=act.version,
                completed_on=TODAY,
                event=ScheduleEvent(kind="pruning", occurred_on=TODAY, notes="Light trim"),
            ),
            today=TODAY,
        )
        assert outcome.logged_event_count == 3
        assert outcome.location_empty is False
        assert outcome.activity.linked_batch_id is not None
        assert outcome.next_activity is not None
        batch_id = outcome.activity.linked_batch_id
        batch_events = list(db.scalars(select(Event).where(Event.batch_id == batch_id)))
        assert len(batch_events) == 3
        assert {e.plant_id for e in batch_events if e.plant_id} == {p1.id, p2.id}
        assert {e.plant_group_id for e in batch_events if e.plant_group_id} == {grp.id}

        # Undo succeeds when untouched
        reopened = service.undo_complete(db, outcome.activity.id, outcome.activity.version)
        assert reopened.status == "planned"
        assert reopened.linked_batch_id is None
        assert (
            db.scalar(select(func.count()).select_from(Event).where(Event.batch_id == batch_id))
            == 0
        )
        assert db.get(ScheduledActivity, outcome.next_activity.id) is None

        # Empty location completes cleanly without entries and reports location_empty=True
        empty_act = service.create(
            db,
            ScheduleWrite(
                activity_kind="treat",
                due_on=TODAY,
                target=ScheduleTarget(kind="location", id=empty_shelf.id),
            ),
        )
        empty_outcome = service.complete_with_outcome(
            db,
            empty_act.id,
            ScheduleComplete(
                expected_version=empty_act.version,
                completed_on=TODAY,
                event=ScheduleEvent(kind="treatment", occurred_on=TODAY),
            ),
            today=TODAY,
        )
        assert empty_outcome.location_empty is True
        assert empty_outcome.logged_event_count == 0
        assert empty_outcome.activity.linked_batch_id is None


def test_undo_accepted_and_refused_cases(database_connection: Connection) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        loc_a = Location(name="Shelf A")
        loc_b = Location(name="Shelf B")
        db.add_all([loc_a, loc_b])
        db.flush()
        plant = _seed_plant(db, label="Undo plant", location=loc_a)
        target = ScheduleTarget(kind="plant", id=plant.id)

        # 1. Refused when next activity was changed
        a1 = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=TODAY,
                target=target,
                routine=RoutineRuleWrite(every=3, unit="day", counts_from="done"),
            ),
        )
        o1 = service.complete_with_outcome(
            db,
            a1.id,
            ScheduleComplete(expected_version=a1.version, completed_on=TODAY),
            today=TODAY,
        )
        assert o1.next_activity is not None
        service.postpone(
            db,
            o1.next_activity.id,
            SchedulePostpone(expected_version=o1.next_activity.version, due_on=date(2027, 1, 2)),
        )
        with pytest.raises(service.ScheduleError) as err_next:
            service.undo_complete(db, o1.activity.id, o1.activity.version)
        assert err_next.value.code == "schedule_undo_next_changed"

        # 2. Refused when linked Journal entry was edited
        a2 = service.create(db, ScheduleWrite(activity_kind="water", due_on=TODAY, target=target))
        o2 = service.complete_with_outcome(
            db,
            a2.id,
            ScheduleComplete(
                expected_version=a2.version,
                event=ScheduleEvent(kind="watering", occurred_on=TODAY),
            ),
            today=TODAY,
        )
        assert o2.activity.linked_event_id is not None
        ev2 = db.get(Event, o2.activity.linked_event_id)
        assert ev2 is not None
        ev2.updated_at = ev2.created_at + timedelta(seconds=5)
        db.flush()
        with pytest.raises(service.ScheduleError) as err_edited:
            service.undo_complete(db, o2.activity.id, o2.activity.version)
        assert err_edited.value.code == "schedule_undo_event_edited"

        # 3. Refused when linked Journal entry has photos
        a3 = service.create(db, ScheduleWrite(activity_kind="water", due_on=TODAY, target=target))
        o3 = service.complete_with_outcome(
            db,
            a3.id,
            ScheduleComplete(
                expected_version=a3.version,
                event=ScheduleEvent(kind="watering", occurred_on=TODAY),
            ),
            today=TODAY,
        )
        assert o3.activity.linked_event_id is not None
        att = Attachment(
            storage_key=f"objects/ab/{uuid7().hex}",
            sha256="a" * 64,
            original_filename="photo.jpg",
            media_type="image/jpeg",
            byte_size=123,
            state=AttachmentState.ACTIVE,
        )
        db.add(att)
        db.flush()
        asset = MediaAsset(kind="local", attachment_id=att.id, state="active")
        db.add(asset)
        db.flush()
        db.add(
            RecordMediaLink(
                media_asset_id=asset.id, source_kind="local", event_id=o3.activity.linked_event_id
            )
        )
        db.flush()
        with pytest.raises(service.ScheduleError) as err_photo:
            service.undo_complete(db, o3.activity.id, o3.activity.version)
        assert err_photo.value.code == "schedule_undo_event_has_photos"

        # 4. Refused for completed movement
        a4 = service.create(db, ScheduleWrite(activity_kind="move", due_on=TODAY, target=target))
        o4 = service.complete_with_outcome(
            db,
            a4.id,
            ScheduleComplete(
                expected_version=a4.version,
                event=ScheduleEvent(
                    kind="movement", occurred_on=TODAY, destination_location_id=loc_b.id
                ),
            ),
            today=TODAY,
        )
        with pytest.raises(service.ScheduleError) as err_move:
            service.undo_complete(db, o4.activity.id, o4.activity.version)
        assert err_move.value.code == "schedule_undo_movement_unsupported"

        # 5. Batch undo refused atomically if one event in the batch was edited
        p_extra = _seed_plant(db, label="Batch mate", location=loc_b)
        a5 = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=TODAY,
                target=ScheduleTarget(kind="location", id=loc_b.id),
            ),
        )
        o5 = service.complete_with_outcome(
            db,
            a5.id,
            ScheduleComplete(
                expected_version=a5.version,
                event=ScheduleEvent(kind="watering", occurred_on=TODAY),
            ),
            today=TODAY,
        )
        assert o5.activity.linked_batch_id is not None
        batch_events = list(
            db.scalars(select(Event).where(Event.batch_id == o5.activity.linked_batch_id))
        )
        assert len(batch_events) == 2
        assert p_extra.id in {e.plant_id for e in batch_events}
        batch_events[0].updated_at = batch_events[0].created_at + timedelta(seconds=10)
        db.flush()
        with pytest.raises(service.ScheduleError) as err_batch:
            service.undo_complete(db, o5.activity.id, o5.activity.version)
        assert err_batch.value.code == "schedule_undo_batch_blocked"
        # Neither event in the batch was deleted (atomic rollback)
        assert (
            db.scalar(
                select(func.count())
                .select_from(Event)
                .where(Event.batch_id == o5.activity.linked_batch_id)
            )
            == 2
        )


def test_postpone_late_all_or_nothing(database_connection: Connection) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        a1 = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=date(2026, 12, 24),
                routine=RoutineRuleWrite(every=3, unit="day", counts_from="planned"),
            ),
        )
        a2 = service.create(db, ScheduleWrite(activity_kind="inspect", due_on=date(2026, 12, 25)))

        # One stale version -> neither changes
        with pytest.raises(service.ScheduleError) as err:
            service.postpone_late(
                db,
                SchedulePostponeBatch(
                    items=[
                        SchedulePostponeItem(id=a1.id, expected_version=a1.version),
                        SchedulePostponeItem(id=a2.id, expected_version=a2.version + 1),
                    ],
                    due_on=date(2026, 12, 28),
                ),
            )
        assert err.value.code == "schedule_stale"
        assert service.require_activity(db, a1.id).due_on == date(2026, 12, 24)

        # Valid versions -> both move, planned_for stays untouched
        updated = service.postpone_late(
            db,
            SchedulePostponeBatch(
                items=[
                    SchedulePostponeItem(id=a1.id, expected_version=a1.version),
                    SchedulePostponeItem(id=a2.id, expected_version=a2.version),
                ],
                due_on=date(2026, 12, 28),
            ),
        )
        assert [item.due_on for item in updated] == [date(2026, 12, 28), date(2026, 12, 28)]
        assert updated[0].planned_for == date(2026, 12, 24)


def test_concurrent_completions_create_only_one_next_activity(database_engine: Engine) -> None:
    with Session(bind=database_engine) as db:
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                title="Concurrent water",
                due_on=TODAY,
                routine=RoutineRuleWrite(every=4, unit="day", counts_from="done"),
            ),
        )
        activity_id = act.id
        routine_id = act.routine_id
        version = act.version
        db.commit()

    barrier = Barrier(2)

    def worker(completed_on: date) -> str:
        with Session(bind=database_engine) as db:
            barrier.wait()
            try:
                service.complete(
                    db,
                    activity_id,
                    ScheduleComplete(expected_version=version, completed_on=completed_on),
                    today=TODAY,
                )
                db.commit()
                return "ok"
            except service.ScheduleError as error:
                db.rollback()
                return error.code

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(worker, date(2026, 12, 27))
            f2 = pool.submit(worker, date(2026, 12, 28))
            results = sorted([f1.result(), f2.result()])
        assert results == ["ok", "schedule_stale"]
        with Session(bind=database_engine) as db:
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(ScheduledActivity)
                    .where(
                        ScheduledActivity.routine_id == routine_id,
                        ScheduledActivity.status == "planned",
                    )
                )
                == 1
            )
    finally:
        with Session(bind=database_engine) as db:
            db.execute(delete(ScheduledActivity).where(ScheduledActivity.routine_id == routine_id))
            db.execute(delete(ScheduleRoutine).where(ScheduleRoutine.id == routine_id))
            db.commit()


def test_offline_completion_sent_days_later_uses_device_offset_day(
    database_connection: Connection,
) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        owner = bootstrap_owner(db, "offline-owner", "CorrectHorseBattery1!", "Offline Owner")
        user_id = owner.id
        plant = _seed_plant(db, label="Offline plant")
        target = ScheduleTarget(kind="plant", id=plant.id)
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=date(2026, 12, 20),
                target=target,
                routine=RoutineRuleWrite(every=5, unit="day", counts_from="done"),
            ),
        )
        # Beta.19 client omits completed_on and sends recorded_at at 2026-12-21T00:30:00+02:00
        # (which is 2026-12-20 in UTC, but 2026-12-21 in the device's offset!), synced days later.
        recorded_at = datetime(2026, 12, 21, 0, 30, tzinfo=timezone(timedelta(hours=2)))
        answer = submit_offline_action(
            db,
            user_id,
            f"offline-schedule-{uuid7()}",
            OfflineActionRequest(
                recorded_at=recorded_at,
                action=ScheduleCompleteAction(
                    type="schedule_complete",
                    activity_id=act.id,
                    seen_target=target,
                ),
            ),
        )
        assert answer.outcome == "applied"
        refreshed = service.require_activity(db, act.id)
        assert refreshed.completed_on == date(2026, 12, 21)
        assert refreshed.next_activity_id is not None
        next_act = service.require_activity(db, refreshed.next_activity_id)
        assert next_act.due_on == date(2026, 12, 26)

        # Offline completion with event uses event.occurred_on when completed_on is omitted
        act2 = service.create(
            db,
            ScheduleWrite(
                activity_kind="fertilize",
                due_on=date(2026, 12, 20),
                target=target,
                routine=RoutineRuleWrite(every=7, unit="day", counts_from="done"),
            ),
        )
        answer2 = submit_offline_action(
            db,
            user_id,
            f"offline-schedule-{uuid7()}",
            OfflineActionRequest(
                recorded_at=datetime(2026, 12, 27, 10, 0, tzinfo=UTC),
                action=ScheduleCompleteAction(
                    type="schedule_complete",
                    activity_id=act2.id,
                    seen_target=target,
                    event=OfflineScheduleEvent(
                        kind="feeding", occurred_on=date(2026, 12, 22), notes="Half dose"
                    ),
                ),
            ),
        )
        assert answer2.outcome == "applied"
        assert len(answer2.event_ids) == 1
        refreshed2 = service.require_activity(db, act2.id)
        assert refreshed2.completed_on == date(2026, 12, 22)
        assert refreshed2.next_activity_id is not None
        assert service.require_activity(db, refreshed2.next_activity_id).due_on == date(
            2026, 12, 29
        )


def test_cascade_delete_plant_cleans_up_active_routine(database_connection: Connection) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        plant = _seed_plant(db, label="Cascade plant")
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=TODAY,
                target=ScheduleTarget(kind="plant", id=plant.id),
                routine=RoutineRuleWrite(every=3, unit="day", counts_from="done"),
            ),
        )
        assert act.routine_id is not None
        routine_id = act.routine_id
        preview = delete_preview(db, "plant", plant.id)
        cascade_delete(db, "plant", plant.id, preview.preview_token)
        # Routine had only this plant's activity -> deleted cleanly, never left active without one
        assert db.get(ScheduleRoutine, routine_id) is None


def test_expected_occurrences_and_settings_api(
    authenticated_browser: tuple[str, str],
) -> None:
    cookie, _ = authenticated_browser
    # Check default settings
    status, _, body = request("GET", "/api/v1/application-settings", headers={"Cookie": cookie})
    assert status == 200
    assert body["schedule_done_records_journal"] is True
    assert body["growing_season_months"] == [3, 4, 5, 6, 7, 8, 9, 10]

    # Save custom schedule settings
    updated_body = {
        **body,
        "schedule_done_records_journal": False,
        "growing_season_months": [4, 5, 6, 7, 8, 9],
    }
    status, _, saved = mutate(
        authenticated_browser, "PUT", "/api/v1/application-settings", updated_body
    )
    assert status == 200
    assert saved["schedule_done_records_journal"] is False
    assert saved["growing_season_months"] == [4, 5, 6, 7, 8, 9]

    # Omitting the new fields keeps their saved values (compatibility)
    legacy_body = {
        k: v
        for k, v in body.items()
        if k not in {"schedule_done_records_journal", "growing_season_months"}
    }
    status, _, kept = mutate(
        authenticated_browser, "PUT", "/api/v1/application-settings", legacy_body
    )
    assert status == 200
    assert kept["schedule_done_records_journal"] is False
    assert kept["growing_season_months"] == [4, 5, 6, 7, 8, 9]

    # Restore defaults
    mutate(authenticated_browser, "PUT", "/api/v1/application-settings", body)

    # Create a routine and query /schedule/expected and /schedule/routines
    status, _, created = mutate(
        authenticated_browser,
        "POST",
        "/api/v1/schedule",
        {
            "activity_kind": "water",
            "due_on": "2026-12-28",
            "routine": {"every": 3, "unit": "day", "counts_from": "done"},
        },
    )
    assert status == 201
    routine_id = created["routine"]["id"]

    from fastapi.testclient import TestClient

    from florabase.main import app

    with TestClient(app, base_url=ORIGIN) as client:
        expected = client.get(
            "/api/v1/schedule/expected",
            params={"due_from": "2026-12-27", "due_to": "2027-01-05", "today": "2026-12-27"},
            headers={"Cookie": cookie},
        )
        assert expected.status_code == 200
        expected_dates = [
            item["expected_on"]
            for item in expected.json()["items"]
            if item["routine_id"] == routine_id
        ]
        assert expected_dates == ["2026-12-31", "2027-01-03"]

        routines_resp = client.get(
            "/api/v1/schedule/routines",
            params={"state": "active"},
            headers={"Cookie": cookie},
        )
        assert routines_resp.status_code == 200
        assert any(item["id"] == routine_id for item in routines_resp.json()["items"])

        # Point 5: stop a brand-new routine with keep_open_activity=True over HTTP
        # deletes the orphan routine and returns routine=None + kept_activity
        stop_status, _, stopped_body = mutate(
            authenticated_browser,
            "POST",
            f"/api/v1/schedule/routines/{routine_id}/stop",
            {"expected_version": 1, "keep_open_activity": True},
        )
        assert stop_status == 200
        assert stopped_body["routine"] is None
        assert stopped_body["kept_activity"]["id"] == created["id"]
        assert stopped_body["kept_activity"]["routine"] is None
        gone = client.get(
            f"/api/v1/schedule/routines/{routine_id}",
            headers={"Cookie": cookie},
        )
        assert gone.status_code == 404

        # Point 5: switching a brand-new routine to "Once" via PUT also deletes the orphan routine
        st2, _, created2 = mutate(
            authenticated_browser,
            "POST",
            "/api/v1/schedule",
            {
                "activity_kind": "inspect",
                "due_on": "2026-12-29",
                "routine": {"every": 1, "unit": "week", "counts_from": "done"},
            },
        )
        assert st2 == 201
        rid2 = created2["routine"]["id"]
        st3, _, updated2 = mutate(
            authenticated_browser,
            "PUT",
            f"/api/v1/schedule/{created2['id']}",
            {
                "activity_kind": "inspect",
                "due_on": "2026-12-29",
                "expected_version": created2["version"],
                "routine": None,
            },
        )
        assert st3 == 200
        assert updated2["routine"] is None
        gone2 = client.get(
            f"/api/v1/schedule/routines/{rid2}",
            headers={"Cookie": cookie},
        )
        assert gone2.status_code == 404


def test_migration_0069_downgrade_refused_when_populated_and_clean_when_empty(
    database_engine: Engine,
) -> None:
    alembic_cfg = Config("alembic.ini")
    with Session(bind=database_engine) as db:
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="prune",
                due_on=TODAY,
                routine=RoutineRuleWrite(every=1, unit="month", counts_from="planned"),
            ),
        )
        routine_id = act.routine_id
        db.commit()

    try:
        with pytest.raises((DBAPIError, IntegrityError)):
            command.downgrade(alembic_cfg, "20261226_0068")
    finally:
        with Session(bind=database_engine) as db:
            db.execute(delete(ScheduledActivity).where(ScheduledActivity.routine_id == routine_id))
            db.execute(delete(ScheduleRoutine).where(ScheduleRoutine.id == routine_id))
            db.commit()

    # Clean downgrade & re-upgrade when empty
    command.downgrade(alembic_cfg, "20261226_0068")
    command.upgrade(alembic_cfg, "head")


def test_edit_preserves_planned_for_and_anchor_day_rules(
    database_connection: Connection,
) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        # Point 2: postponed fixed weekly routine, editing notes only keeps planned_for intact
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=date(2027, 1, 4),
                routine=RoutineRuleWrite(every=1, unit="week", counts_from="planned"),
            ),
        )
        postponed = service.postpone(
            db, act.id, SchedulePostpone(expected_version=act.version, due_on=date(2027, 1, 7))
        )
        assert postponed.planned_for == date(2027, 1, 4)

        # Edit note without routine in request (beta.19 style)
        edited_no_routine = service.update(
            db,
            postponed.id,
            ScheduleUpdate(
                activity_kind="water",
                due_on=date(2027, 1, 7),
                notes="Updated note",
                expected_version=postponed.version,
            ),
        )
        assert edited_no_routine.planned_for == date(2027, 1, 4)

        # Edit note with routine in request, same due_on
        edited_with_routine = service.update(
            db,
            edited_no_routine.id,
            ScheduleUpdate(
                activity_kind="water",
                due_on=date(2027, 1, 7),
                notes="Updated again",
                expected_version=edited_no_routine.version,
                routine=RoutineRuleWrite(every=1, unit="week", counts_from="planned"),
            ),
        )
        assert edited_with_routine.planned_for == date(2027, 1, 4)

        # Point 3: anchor_day=31 preserved when editing on Feb 28 without changing due_on
        jan_act = service.create(
            db,
            ScheduleWrite(
                activity_kind="fertilize",
                due_on=date(2026, 1, 31),
                routine=RoutineRuleWrite(every=1, unit="month", counts_from="planned"),
            ),
        )
        assert jan_act.routine_id is not None
        feb_outcome = service.complete_with_outcome(
            db,
            jan_act.id,
            ScheduleComplete(expected_version=jan_act.version, completed_on=date(2026, 1, 31)),
            today=date(2026, 1, 31),
        )
        assert feb_outcome.next_activity is not None
        feb_act = feb_outcome.next_activity
        assert feb_act.due_on == date(2026, 2, 28)

        # Edit on Feb 28 with routine (no anchor_day sent) and same due_on -> keeps anchor_day=31
        feb_edited = service.update(
            db,
            feb_act.id,
            ScheduleUpdate(
                activity_kind="fertilize",
                due_on=date(2026, 2, 28),
                notes="Half dose",
                expected_version=feb_act.version,
                routine=RoutineRuleWrite(every=1, unit="month", counts_from="planned"),
            ),
        )
        assert service.require_routine(db, jan_act.routine_id).anchor_day == 31

        # Changing due_on without routine (beta.19) updates anchor_day and planned_for
        moved = service.update(
            db,
            feb_edited.id,
            ScheduleUpdate(
                activity_kind="fertilize",
                due_on=date(2026, 2, 12),
                notes="Half dose",
                expected_version=feb_edited.version,
            ),
        )
        assert moved.planned_for == date(2026, 2, 12)
        assert service.require_routine(db, jan_act.routine_id).anchor_day == 12

        # Resuming on another day updates anchor_day to the resumed date's day
        r_now = service.require_routine(db, jan_act.routine_id)
        paused = service.pause_routine(db, r_now.id, r_now.version)
        resumed = service.resume_routine(
            db,
            paused.id,
            RoutineResume(expected_version=paused.version, next_due_on=date(2026, 4, 10)),
        )
        assert resumed.anchor_day == 10


def test_skip_does_not_go_back_in_time(database_connection: Connection) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=date(2026, 1, 20),
                routine=RoutineRuleWrite(every=3, unit="day", counts_from="done"),
            ),
        )
        # Skipping on Jan 10 an activity due Jan 20 every 3 days -> Jan 23, not Jan 13
        outcome = service.skip_with_outcome(db, act.id, act.version, today=date(2026, 1, 10))
        assert outcome.next_activity is not None
        assert outcome.next_activity.due_on == date(2026, 1, 23)


def test_undo_succeeds_after_journal_already_undid_location_batch_and_refuses_date_mismatch(
    database_connection: Connection,
) -> None:
    from florabase.bulk.care_service import undo_bulk_care

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        loc = Location(name="Undo batch house")
        db.add(loc)
        db.flush()
        _seed_plant(db, label="Batch plant", location=loc)
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=TODAY,
                target=ScheduleTarget(kind="location", id=loc.id),
                routine=RoutineRuleWrite(every=3, unit="day", counts_from="done"),
            ),
        )
        # Point 12: mismatched completed_on vs event.occurred_on refused
        with pytest.raises(service.ScheduleError) as mismatch:
            service.complete_with_outcome(
                db,
                act.id,
                ScheduleComplete(
                    expected_version=act.version,
                    completed_on=date(2026, 12, 20),
                    event=ScheduleEvent(kind="watering", occurred_on=date(2026, 12, 18)),
                ),
                today=TODAY,
            )
        assert mismatch.value.code == "schedule_completed_on_mismatch"
        assert mismatch.value.status == 422

        # Complete normally with location care batch
        done = service.complete_with_outcome(
            db,
            act.id,
            ScheduleComplete(
                expected_version=act.version,
                event=ScheduleEvent(kind="watering", occurred_on=TODAY),
            ),
            today=TODAY,
        )
        assert done.activity.linked_batch_id is not None
        assert done.activity.completed_on == TODAY

        # Undo the care batch directly in Journal first
        undo_bulk_care(db, done.activity.linked_batch_id)

        # Point 7: undo_complete still succeeds and reopens the activity
        reopened = service.undo_complete(db, done.activity.id, done.activity.version)
        assert reopened.status == "planned"
        assert reopened.linked_batch_id is None
        assert reopened.next_activity_id is None


def test_concurrent_browser_and_offline_completion_no_deadlock(database_engine: Engine) -> None:
    """Point 1 & 9: concurrent browser + offline completion on a routine must never deadlock."""
    from florabase.auth.model import User
    from florabase.offline_actions.model import OfflineAction

    with Session(bind=database_engine) as db:
        owner = bootstrap_owner(db, "deadlock-owner", "CorrectHorseBattery1!", "Deadlock Owner")
        user_id = owner.id
        db.commit()

    created_routine_ids: list[UUID] = []
    try:
        for iteration in range(20):
            with Session(bind=database_engine) as db:
                act = service.create(
                    db,
                    ScheduleWrite(
                        activity_kind="water",
                        title=f"Race water {iteration}",
                        due_on=TODAY,
                        routine=RoutineRuleWrite(every=3, unit="day", counts_from="done"),
                    ),
                )
                activity_id = act.id
                version = act.version
                assert act.routine_id is not None
                created_routine_ids.append(act.routine_id)
                db.commit()

            barrier = Barrier(2)

            def browser_worker(
                aid: UUID = activity_id, ver: int = version, sync: Barrier = barrier
            ) -> str:
                with Session(bind=database_engine) as db:
                    sync.wait()
                    try:
                        service.complete(
                            db,
                            aid,
                            ScheduleComplete(expected_version=ver, completed_on=TODAY),
                            today=TODAY,
                        )
                        db.commit()
                        return "browser_ok"
                    except service.ScheduleError as error:
                        db.rollback()
                        return error.code

            def offline_worker(
                aid: UUID = activity_id, idx: int = iteration, sync: Barrier = barrier
            ) -> str:
                with Session(bind=database_engine) as db:
                    sync.wait()
                    ans = submit_offline_action(
                        db,
                        user_id,
                        f"deadlock-race-{idx}-{uuid7()}",
                        OfflineActionRequest(
                            recorded_at=datetime(2026, 12, 27, 10, 0, tzinfo=UTC),
                            action=ScheduleCompleteAction(
                                type="schedule_complete",
                                activity_id=aid,
                                seen_target=None,
                            ),
                        ),
                    )
                    db.commit()
                    return ans.outcome

            with ThreadPoolExecutor(max_workers=2) as pool:
                f_browser = pool.submit(browser_worker)
                f_offline = pool.submit(offline_worker)
                browser_res = f_browser.result()
                offline_res = f_offline.result()

            assert (browser_res, offline_res) in {
                ("browser_ok", "already_done"),
                ("schedule_stale", "applied"),
            }
    finally:
        with Session(bind=database_engine) as db:
            db.execute(delete(OfflineAction).where(OfflineAction.user_id == user_id))
            if created_routine_ids:
                db.execute(
                    delete(ScheduledActivity).where(
                        ScheduledActivity.routine_id.in_(created_routine_ids)
                    )
                )
                db.execute(
                    delete(ScheduleRoutine).where(ScheduleRoutine.id.in_(created_routine_ids))
                )
            db.execute(delete(User).where(User.id == user_id))
            db.commit()


def test_history_uses_completed_on_day_and_location_batch_text(
    database_connection: Connection,
) -> None:
    from florabase.history.schemas import HistoryCategory
    from florabase.history.service import list_history

    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        loc = Location(name="History greenhouse")
        db.add(loc)
        db.flush()
        _seed_plant(db, label="History fern", location=loc)

        # Completed on Monday 2026-12-21, synced/recorded days later (now)
        act = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                title="Water history greenhouse",
                due_on=date(2026, 12, 21),
                target=ScheduleTarget(kind="location", id=loc.id),
            ),
        )
        done = service.complete_with_outcome(
            db,
            act.id,
            ScheduleComplete(
                expected_version=act.version,
                completed_on=date(2026, 12, 21),
                event=ScheduleEvent(kind="watering", occurred_on=date(2026, 12, 21)),
            ),
            today=TODAY,
        )
        assert done.activity.linked_batch_id is not None

        page = list_history(
            db, categories=(HistoryCategory.SCHEDULE,), q="Water history greenhouse"
        )
        assert page.total == 1
        entry = page.items[0]
        assert entry.occurred_on is not None
        assert (entry.occurred_on.year, entry.occurred_on.month, entry.occurred_on.day) == (
            2026,
            12,
            21,
        )
        assert "location" in entry.context.lower()
        assert "without a Journal occurrence" not in entry.context


def test_routine_search_matches_target_names_and_sql_stats(
    database_connection: Connection,
) -> None:
    with Session(bind=database_connection, join_transaction_mode="create_savepoint") as db:
        loc = Location(name="Solarium Bench North")
        db.add(loc)
        db.flush()
        plant = _seed_plant(db, label="Citrus Meyer #9", location=loc)

        plant_act = service.create(
            db,
            ScheduleWrite(
                activity_kind="fertilize",
                due_on=TODAY,
                target=ScheduleTarget(kind="plant", id=plant.id),
                routine=RoutineRuleWrite(every=2, unit="week", counts_from="done"),
            ),
        )
        loc_act = service.create(
            db,
            ScheduleWrite(
                activity_kind="water",
                due_on=TODAY,
                target=ScheduleTarget(kind="location", id=loc.id),
                routine=RoutineRuleWrite(every=3, unit="day", counts_from="done"),
            ),
        )
        # Complete plant routine twice so SQL aggregation computes count=2 and max(completed_on)
        c1 = service.complete_with_outcome(
            db,
            plant_act.id,
            ScheduleComplete(expected_version=plant_act.version, completed_on=date(2026, 12, 10)),
            today=TODAY,
        )
        assert c1.next_activity is not None
        service.complete_with_outcome(
            db,
            c1.next_activity.id,
            ScheduleComplete(
                expected_version=c1.next_activity.version, completed_on=date(2026, 12, 24)
            ),
            today=TODAY,
        )

        # Search by plant label
        by_plant = service.list_routines(db, today=TODAY, q="Citrus Meyer")
        assert [item.id for item in by_plant.items] == [plant_act.routine_id]
        assert by_plant.items[0].completed_count == 2
        assert by_plant.items[0].last_done_on == date(2026, 12, 24)

        # Search by location name
        by_loc = service.list_routines(db, today=TODAY, q="Solarium Bench")
        assert [item.id for item in by_loc.items] == [loc_act.routine_id]
        assert by_loc.items[0].completed_count == 0
        assert by_loc.items[0].last_done_on is None
