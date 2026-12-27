"""Rules for changing, pausing, resuming, skipping and stopping a routine (SCHEDULE-003)."""

from datetime import UTC, date, datetime
from typing import Any
from unittest.mock import MagicMock
from uuid import uuid7

import pytest

from florabase.plants.model import Plant
from florabase.schedule import service
from florabase.schedule.model import TARGETS, ScheduledActivity, ScheduleRoutine
from florabase.schedule.schemas import RoutineResume, RoutineStop, ScheduleUpdate
from florabase.schedule.service import ScheduleError

DUE = date(2026, 5, 10)


def _routine(**changes: Any) -> ScheduleRoutine:
    now = datetime.now(UTC)
    values: dict[str, Any] = {
        "id": uuid7(),
        "every": 7,
        "unit": "day",
        "counts_from": "done",
        "months": None,
        "ends_on": None,
        "anchor_day": 10,
        "state": "active",
        "version": 3,
        "created_at": now,
        "updated_at": now,
    }
    return ScheduleRoutine(**(values | changes))


def _activity(routine: ScheduleRoutine | None, **changes: Any) -> ScheduledActivity:
    now = datetime.now(UTC)
    values: dict[str, Any] = {
        "id": uuid7(),
        "activity_kind": "water",
        "title": "Water",
        "due_on": DUE,
        "planned_for": DUE if routine else None,
        "notes": "Rain water",
        "status": "planned",
        "version": 1,
        "routine_id": routine.id if routine else None,
        "created_at": now,
        "updated_at": now,
    }
    values |= {f"{kind}_id": None for kind in TARGETS}
    return ScheduledActivity(**(values | changes))


def _use(
    monkeypatch: pytest.MonkeyPatch,
    routine: ScheduleRoutine,
    *,
    opened: ScheduledActivity | None = None,
    latest: ScheduledActivity | None = None,
) -> None:
    monkeypatch.setattr(service, "lock_lineage_writes", lambda _db: None)
    monkeypatch.setattr(service, "require_routine", lambda *_a, **_k: routine)
    monkeypatch.setattr(service, "_open_activity_for_routine", lambda *_a, **_k: opened)
    monkeypatch.setattr(service, "_latest_activity_for_routine", lambda *_a: latest)


def test_pause_cancels_the_open_activity_and_a_repeated_request_changes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    routine = _routine()
    opened = _activity(routine)
    _use(monkeypatch, routine, opened=opened)
    assert service.pause_routine(MagicMock(), routine.id, 3) is routine
    assert (routine.state, routine.version, opened.status) == ("paused", 4, "cancelled")
    assert opened.cancelled_at is not None
    assert service.pause_routine(MagicMock(), routine.id, 3).version == 4
    with pytest.raises(ScheduleError, match="schedule_routine_stale"):
        service.pause_routine(MagicMock(), routine.id, 4)


def test_resume_plans_a_copy_of_the_latest_activity(monkeypatch: pytest.MonkeyPatch) -> None:
    routine = _routine(state="paused")
    plant = uuid7()
    latest = _activity(routine, status="cancelled", plant_id=plant)
    _use(monkeypatch, routine, latest=latest)
    monkeypatch.setattr(
        service, "require_target", lambda *_a, **_k: Plant(id=plant, lifecycle="active")
    )
    database = MagicMock()
    payload = RoutineResume(expected_version=3, next_due_on=date(2026, 6, 21))
    assert service.resume_routine(database, routine.id, payload) is routine
    planned = database.add.call_args.args[0]
    assert (planned.title, planned.notes, planned.plant_id) == ("Water", "Rain water", plant)
    assert (planned.due_on, planned.planned_for) == (date(2026, 6, 21), date(2026, 6, 21))
    assert (planned.status, planned.routine_id) == ("planned", routine.id)
    assert (routine.state, routine.anchor_day, routine.version) == ("active", 21, 4)


def test_resume_is_refused_when_it_cannot_be_planned(monkeypatch: pytest.MonkeyPatch) -> None:
    routine = _routine(state="paused", ends_on=date(2026, 6, 30))
    plant = uuid7()
    latest = _activity(routine, plant_id=plant)
    monkeypatch.setattr(
        service, "require_target", lambda *_a, **_k: Plant(id=plant, lifecycle="dead")
    )
    database = MagicMock()

    def resume(day: date, version: int = 3) -> None:
        service.resume_routine(
            database, routine.id, RoutineResume(expected_version=version, next_due_on=day)
        )

    _use(monkeypatch, routine, latest=latest)
    with pytest.raises(ScheduleError, match="schedule_routine_stale"):
        resume(date(2026, 6, 1), version=2)
    with pytest.raises(ScheduleError, match="schedule_routine_ends_before_due"):
        resume(date(2026, 7, 1))
    with pytest.raises(ScheduleError, match="schedule_target_inactive"):
        resume(date(2026, 6, 1))
    _use(monkeypatch, routine)
    with pytest.raises(ScheduleError, match="schedule_routine_not_found"):
        resume(date(2026, 6, 1))
    database.add.assert_not_called()
    assert (routine.state, routine.version) == ("paused", 3)


def test_stop_cancels_or_keeps_the_open_activity(monkeypatch: pytest.MonkeyPatch) -> None:
    routine = _routine()
    opened = _activity(routine)
    _use(monkeypatch, routine, opened=opened)
    outcome = service.stop_routine(MagicMock(), routine.id, RoutineStop(expected_version=3))
    assert (outcome.routine, outcome.kept_activity) == (routine, None)
    assert (routine.state, routine.version, opened.status) == ("ended", 4, "cancelled")
    # The same request again answers as before; a different version is refused.
    assert (
        service.stop_routine(MagicMock(), routine.id, RoutineStop(expected_version=3)).routine
        is routine
    )
    with pytest.raises(ScheduleError, match="schedule_routine_stale"):
        service.stop_routine(MagicMock(), routine.id, RoutineStop(expected_version=4))

    keep = RoutineStop(expected_version=3, keep_open_activity=True)
    for others in (0, 2):
        routine = _routine()
        opened = _activity(routine)
        _use(monkeypatch, routine, opened=opened)
        database = MagicMock()
        database.scalar.return_value = others
        outcome = service.stop_routine(database, routine.id, keep)
        assert outcome.kept_activity is opened
        assert (opened.status, opened.routine_id, opened.planned_for) == ("planned", None, None)
        # Without other activities nothing is left to show, so the routine itself goes.
        assert outcome.routine is (routine if others else None)
        assert database.delete.called is (others == 0)


def _update(monkeypatch: pytest.MonkeyPatch, activity: ScheduledActivity, **changes: Any) -> None:
    payload = ScheduleUpdate.model_validate(
        {
            "activity_kind": "water",
            "title": "Water",
            "due_on": DUE.isoformat(),
            "expected_version": activity.version,
        }
        | changes
    )
    database = MagicMock()
    database.scalar.return_value = 1
    service.update(database, activity.id, payload)


def test_editing_an_activity_changes_adds_or_removes_its_routine(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    current: dict[str, Any] = {}
    monkeypatch.setattr(
        service,
        "_lock_routine_and_activity",
        lambda *_a, **_k: (current["routine"], current["activity"]),
    )
    monkeypatch.setattr(service, "lock_lineage_writes", lambda _db: None)

    def start(routine: ScheduleRoutine | None) -> ScheduledActivity:
        current.update(routine=routine, activity=_activity(routine))
        return current["activity"]  # type: ignore[no-any-return]

    routine = _routine()
    activity = start(routine)
    _update(monkeypatch, activity, due_on="2026-05-22")
    assert (activity.planned_for, routine.anchor_day, routine.version) == (date(2026, 5, 22), 22, 4)
    assert routine.every == 7

    routine = _routine()
    activity = start(routine)
    rule = {"every": 2, "unit": "month", "counts_from": "planned", "months": [5, 6]}
    _update(monkeypatch, activity, routine=rule)
    assert (routine.every, routine.unit, routine.counts_from) == (2, "month", "planned")
    assert (routine.months, routine.anchor_day, activity.planned_for) == ([5, 6], 10, DUE)

    activity = start(None)
    _update(monkeypatch, activity, routine={"every": 1, "unit": "week"})
    assert activity.planned_for == DUE

    routine = _routine()
    activity = start(routine)
    _update(monkeypatch, activity, routine=None)
    assert (activity.routine_id, activity.planned_for, routine.state) == (None, None, "ended")


def test_skip_needs_an_active_routine_and_repeats_its_first_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    today = date(2026, 5, 12)
    current: dict[str, Any] = {}
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: current["locked"])
    following = _activity(None)
    asked: list[date] = []

    def spawn(*_a: Any, done_on: date, **_k: Any) -> tuple[ScheduledActivity, None]:
        asked.append(done_on)
        return following, None

    monkeypatch.setattr(service, "_spawn_next_for_routine", spawn)
    database = MagicMock()
    database.get.return_value = following

    single = _activity(None)
    current["locked"] = (None, single)
    with pytest.raises(ScheduleError, match="schedule_not_recurring"):
        service.skip_with_outcome(database, single.id, 1, today=today)

    paused = _routine(state="paused")
    current["locked"] = (paused, _activity(paused))
    with pytest.raises(ScheduleError, match="schedule_stale"):
        service.skip_with_outcome(database, single.id, 1, today=today)

    routine = _routine()
    activity = _activity(routine)
    current["locked"] = (routine, activity)
    for _ in range(2):
        outcome = service.skip_with_outcome(database, activity.id, 1, today=today)
        assert outcome.next_activity is following
        assert (activity.status, activity.version) == ("cancelled", 2)
        assert activity.next_activity_id == following.id
    assert asked == [today]


@pytest.mark.parametrize(
    ("ends_on", "lifecycle", "reason"),
    [
        (date(2026, 5, 11), None, "ends_on_reached"),
        (None, None, "max_date_reached"),
        (None, "active", "max_date_reached"),
        (None, "dead", "target_inactive"),
    ],
)
def test_a_repeated_skip_says_why_the_routine_ended(
    monkeypatch: pytest.MonkeyPatch, ends_on: date | None, lifecycle: str | None, reason: str
) -> None:
    routine = _routine(state="ended", ends_on=ends_on)
    plant = uuid7() if lifecycle else None
    activity = _activity(routine, status="cancelled", version=2, plant_id=plant)
    monkeypatch.setattr(
        service, "_lock_routine_and_activity", lambda *_a, **_k: (routine, activity)
    )
    database = MagicMock()
    database.get.return_value = Plant(id=plant, lifecycle=lifecycle) if lifecycle else None
    outcome = service.skip_with_outcome(database, activity.id, 1, today=DUE)
    assert (outcome.next_activity, outcome.routine_ended_reason) == (None, reason)
