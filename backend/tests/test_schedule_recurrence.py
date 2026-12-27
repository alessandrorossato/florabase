import json
from datetime import date
from pathlib import Path
from typing import Any

import pytest

from florabase.schedule.recurrence import (
    RoutineCountsFrom,
    RoutineRule,
    RoutineUnit,
    expected_occurrences,
    next_occurrence,
)

CASES_PATH = Path(__file__).parent / "fixtures" / "schedule" / "recurrence_cases.json"
CASES: dict[str, list[dict[str, Any]]] = json.loads(CASES_PATH.read_text(encoding="utf-8"))


def test_shared_recurrence_cases_match_frontend_copy() -> None:
    frontend_copy = (
        Path(__file__).resolve().parents[2]
        / "frontend"
        / "src"
        / "schedule"
        / "recurrence_cases.json"
    )
    if frontend_copy.is_file():
        assert frontend_copy.read_text(encoding="utf-8") == CASES_PATH.read_text(encoding="utf-8")


def _d(value: str | None) -> date | None:
    return date.fromisoformat(value) if value is not None else None


@pytest.mark.parametrize("case", CASES["next_occurrence"], ids=lambda c: c["name"])
def test_next_occurrence_shared_cases(case: dict[str, Any]) -> None:
    actual = next_occurrence(
        every=case["every"],
        unit=case["unit"],
        counts_from=case["counts_from"],
        months=case["months"],
        ends_on=_d(case["ends_on"]),
        anchor_day=case["anchor_day"],
        planned_for=date.fromisoformat(case["planned_for"]),
        done_on=date.fromisoformat(case["done_on"]),
    )
    assert actual == _d(case["expected"])


@pytest.mark.parametrize("case", CASES["expected_occurrences"], ids=lambda c: c["name"])
def test_expected_occurrences_shared_cases(case: dict[str, Any]) -> None:
    rule = RoutineRule(
        every=case["every"],
        unit=case["unit"],
        counts_from=case["counts_from"],
        months=tuple(case["months"]) if case["months"] is not None else None,
        ends_on=_d(case["ends_on"]),
        anchor_day=case["anchor_day"],
    )
    dates, capped = expected_occurrences(
        rule=rule,
        open_due_on=date.fromisoformat(case["open_due_on"]),
        open_planned_for=date.fromisoformat(case["open_planned_for"]),
        today=date.fromisoformat(case["today"]),
        range_from=date.fromisoformat(case["range_from"]),
        range_to=date.fromisoformat(case["range_to"]),
    )
    assert [d.isoformat() for d in dates] == case["expected"]
    assert capped is False


def test_expected_occurrences_caps_large_ranges() -> None:
    rule = RoutineRule(
        every=1,
        unit="day",
        counts_from="done",
        months=None,
        ends_on=None,
        anchor_day=1,
    )
    dates, capped = expected_occurrences(
        rule=rule,
        open_due_on=date(2026, 1, 1),
        open_planned_for=date(2026, 1, 1),
        today=date(2026, 1, 1),
        range_from=date(2026, 1, 1),
        range_to=date(2026, 12, 31),
        limit=10,
    )
    assert len(dates) == 10
    assert capped is True
    assert dates[0] == date(2026, 1, 2)
    assert dates[-1] == date(2026, 1, 11)


def test_next_occurrence_all_twelve_months_equivalent_to_none() -> None:
    d_none = next_occurrence(
        every=1,
        unit="month",
        counts_from="planned",
        months=None,
        ends_on=None,
        anchor_day=31,
        planned_for=date(2026, 1, 31),
        done_on=date(2026, 1, 31),
    )
    d_all = next_occurrence(
        every=1,
        unit="month",
        counts_from="planned",
        months=list(range(1, 13)),
        ends_on=None,
        anchor_day=31,
        planned_for=date(2026, 1, 31),
        done_on=date(2026, 1, 31),
    )
    assert d_none == d_all == date(2026, 2, 28)


def test_recurrence_edge_cases_and_bounds() -> None:
    from florabase.schedule.recurrence import _add_interval, _snap_to_allowed_month

    assert _add_interval(date(9999, 12, 31), 1, "day", 31) is None
    assert _add_interval(date(9999, 12, 30), 1, "week", 30) is None
    assert _add_interval(date(9999, 12, 1), 1, "month", 1) is None
    assert _add_interval(date(9999, 6, 1), 1, "year", 1) is None
    assert _snap_to_allowed_month(date(9999, 12, 1), frozenset({3})) is None

    # Planned unrestricted month/year multi-step catch-up
    assert next_occurrence(
        every=1,
        unit="month",
        counts_from="planned",
        months=None,
        ends_on=None,
        anchor_day=31,
        planned_for=date(2026, 1, 31),
        done_on=date(2026, 5, 15),
    ) == date(2026, 5, 31)
    assert next_occurrence(
        every=1,
        unit="year",
        counts_from="planned",
        months=None,
        ends_on=None,
        anchor_day=29,
        planned_for=date(2024, 2, 29),
        done_on=date(2028, 1, 1),
    ) == date(2028, 2, 29)
    # Planned unrestricted early completion
    assert next_occurrence(
        every=1,
        unit="month",
        counts_from="planned",
        months=None,
        ends_on=None,
        anchor_day=15,
        planned_for=date(2026, 5, 15),
        done_on=date(2026, 5, 1),
    ) == date(2026, 6, 15)
    # Planned unrestricted exceeding ends_on or max date
    assert (
        next_occurrence(
            every=1,
            unit="year",
            counts_from="planned",
            months=None,
            ends_on=date(2026, 12, 31),
            anchor_day=1,
            planned_for=date(2026, 6, 1),
            done_on=date(2026, 6, 1),
        )
        is None
    )
    assert (
        next_occurrence(
            every=1,
            unit="year",
            counts_from="planned",
            months=None,
            ends_on=None,
            anchor_day=1,
            planned_for=date(9999, 6, 1),
            done_on=date(9999, 6, 1),
        )
        is None
    )
    # Expected occurrences edge cases: reversed range, zero limit, ends_on before range_from
    rule = RoutineRule(
        every=1,
        unit="day",
        counts_from="done",
        months=None,
        ends_on=date(2026, 1, 5),
        anchor_day=1,
    )
    assert expected_occurrences(
        rule=rule,
        open_due_on=date(2026, 1, 1),
        open_planned_for=date(2026, 1, 1),
        today=date(2026, 1, 1),
        range_from=date(2026, 1, 10),
        range_to=date(2026, 1, 1),
    ) == ([], False)
    assert expected_occurrences(
        rule=rule,
        open_due_on=date(2026, 1, 1),
        open_planned_for=date(2026, 1, 1),
        today=date(2026, 1, 1),
        range_from=date(2026, 1, 10),
        range_to=date(2026, 1, 20),
    ) == ([], False)


def test_routine_and_postpone_schema_validation() -> None:
    from uuid import uuid7

    from pydantic import ValidationError

    from florabase.schedule.schemas import (
        RoutineRuleWrite,
        SchedulePostponeBatch,
        SchedulePostponeItem,
        ScheduleWrite,
    )

    assert RoutineRuleWrite(every=1, unit="month", months=list(range(1, 13))).months is None
    assert RoutineRuleWrite(every=1, unit="month", months=[5, 3, 5]).months == [3, 5]
    with pytest.raises(ValidationError):
        RoutineRuleWrite(every=1, unit="month", months=[])
    with pytest.raises(ValidationError):
        RoutineRuleWrite(every=1, unit="month", months=[0, 13])

    # Default title from kind
    w = ScheduleWrite(activity_kind="prune", due_on=date(2026, 5, 1))
    assert w.title == "Prune"

    # Routine end date before due date rejected
    with pytest.raises(ValidationError):
        ScheduleWrite(
            activity_kind="water",
            due_on=date(2026, 5, 10),
            routine=RoutineRuleWrite(every=3, unit="day", ends_on=date(2026, 5, 5)),
        )

    # Duplicate IDs in postpone batch rejected
    dup = uuid7()
    with pytest.raises(ValidationError):
        SchedulePostponeBatch(
            items=[
                SchedulePostponeItem(id=dup, expected_version=1),
                SchedulePostponeItem(id=dup, expected_version=1),
            ],
            due_on=date(2026, 5, 15),
        )


def test_schedule_routine_api_adapters_and_error_translation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from types import SimpleNamespace
    from unittest.mock import MagicMock
    from uuid import uuid7

    from fastapi import HTTPException

    from florabase.schedule import api, service
    from florabase.schedule.schemas import (
        RoutineResume,
        RoutineStop,
        SchedulePostpone,
        SchedulePostponeBatch,
        SchedulePostponeItem,
        ScheduleVersion,
    )

    actor: Any = SimpleNamespace(owner=True)
    db = MagicMock()
    rid = uuid7()
    aid = uuid7()
    sentinel: Any = SimpleNamespace(id=rid)
    err = service.ScheduleError("schedule_routine_stale", "stale", 409)

    monkeypatch.setattr(service, "list_expected", lambda *_a, **_k: sentinel)
    assert api.expected(actor, db, date(2026, 1, 1), date(2026, 1, 31)) is sentinel

    monkeypatch.setattr(service, "list_routines", lambda *_a, **_k: sentinel)
    assert api.list_routines(actor, db) is sentinel

    monkeypatch.setattr(service, "get_routine", lambda *_a, **_k: sentinel)
    assert api.read_routine(rid, actor, db) is sentinel

    monkeypatch.setattr(service, "pause_routine", lambda *_a, **_k: sentinel)
    assert api.pause_routine(rid, ScheduleVersion(expected_version=1), actor, db) is sentinel

    monkeypatch.setattr(service, "resume_routine", lambda *_a, **_k: sentinel)
    assert (
        api.resume_routine(
            rid, RoutineResume(expected_version=1, next_due_on=date(2026, 2, 1)), actor, db
        )
        is sentinel
    )

    monkeypatch.setattr(service, "stop_routine", lambda *_a, **_k: sentinel)
    monkeypatch.setattr(service, "stop_routine_response", lambda *_a, **_k: sentinel)
    assert api.stop_routine(rid, RoutineStop(expected_version=1), actor, db) is sentinel

    monkeypatch.setattr(service, "postpone_late", lambda *_a, **_k: [])
    monkeypatch.setattr(service, "responses", lambda *_a, **_k: [])
    assert (
        api.postpone_late(
            SchedulePostponeBatch(
                items=[SchedulePostponeItem(id=aid, expected_version=1)],
                due_on=date(2026, 2, 1),
            ),
            actor,
            db,
        ).items
        == []
    )

    monkeypatch.setattr(service, "postpone", lambda *_a, **_k: sentinel)
    monkeypatch.setattr(service, "read", lambda *_a, **_k: sentinel)
    assert (
        api.postpone(aid, SchedulePostpone(expected_version=1, due_on=date(2026, 2, 1)), actor, db)
        is sentinel
    )

    monkeypatch.setattr(service, "skip_with_outcome", lambda *_a, **_k: sentinel)
    monkeypatch.setattr(service, "complete_response", lambda *_a, **_k: sentinel)
    assert api.skip(aid, ScheduleVersion(expected_version=1), actor, db) is sentinel

    monkeypatch.setattr(service, "undo_complete", lambda *_a, **_k: sentinel)
    assert api.undo_complete(aid, ScheduleVersion(expected_version=1), actor, db) is sentinel

    # Error translation
    for fn_name, call in (
        ("list_expected", lambda: api.expected(actor, db, date(2026, 1, 1), date(2026, 1, 31))),
        ("list_routines", lambda: api.list_routines(actor, db)),
        ("get_routine", lambda: api.read_routine(rid, actor, db)),
        (
            "pause_routine",
            lambda: api.pause_routine(rid, ScheduleVersion(expected_version=1), actor, db),
        ),
        (
            "resume_routine",
            lambda: api.resume_routine(
                rid, RoutineResume(expected_version=1, next_due_on=date(2026, 2, 1)), actor, db
            ),
        ),
        ("stop_routine", lambda: api.stop_routine(rid, RoutineStop(expected_version=1), actor, db)),
        (
            "postpone_late",
            lambda: api.postpone_late(
                SchedulePostponeBatch(
                    items=[SchedulePostponeItem(id=aid, expected_version=1)],
                    due_on=date(2026, 2, 1),
                ),
                actor,
                db,
            ),
        ),
        (
            "postpone",
            lambda: api.postpone(
                aid, SchedulePostpone(expected_version=1, due_on=date(2026, 2, 1)), actor, db
            ),
        ),
        (
            "skip_with_outcome",
            lambda: api.skip(aid, ScheduleVersion(expected_version=1), actor, db),
        ),
        (
            "undo_complete",
            lambda: api.undo_complete(aid, ScheduleVersion(expected_version=1), actor, db),
        ),
    ):
        monkeypatch.setattr(service, fn_name, lambda *_a, **_k: (_ for _ in ()).throw(err))
        with pytest.raises(HTTPException) as caught:
            call()
        assert caught.value.status_code == 409


def test_schedule_service_routine_unit_paths(monkeypatch: pytest.MonkeyPatch) -> None:
    from datetime import UTC, datetime
    from types import SimpleNamespace
    from typing import Any, cast
    from unittest.mock import MagicMock
    from uuid import uuid7

    from florabase.bulk.care_service import BulkCareError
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
        ScheduleUpdate,
        ScheduleWrite,
    )

    now = datetime(2026, 12, 27, 12, 0, tzinfo=UTC)

    def _routine(**kw: Any) -> ScheduleRoutine:
        defaults: dict[str, Any] = {
            "id": uuid7(),
            "every": 3,
            "unit": "day",
            "counts_from": "done",
            "months": None,
            "ends_on": None,
            "anchor_day": 27,
            "state": "active",
            "version": 1,
            "created_at": now,
            "updated_at": now,
        }
        defaults.update(kw)
        return ScheduleRoutine(**defaults)

    def _act(**kw: Any) -> ScheduledActivity:
        defaults: dict[str, Any] = {
            "id": uuid7(),
            "activity_kind": "water",
            "title": "Water",
            "due_on": date(2026, 12, 27),
            "planned_for": None,
            "completed_on": None,
            "notes": None,
            "status": "planned",
            "version": 1,
            "routine_id": None,
            "next_activity_id": None,
            "linked_event_id": None,
            "linked_batch_id": None,
            "completion_fingerprint": None,
            "created_at": now,
            "updated_at": now,
            "completed_at": None,
            "cancelled_at": None,
        }
        defaults.update(kw)
        return ScheduledActivity(**defaults)

    # require_routine not found
    db = MagicMock()
    db.scalar.return_value = None
    with pytest.raises(service.ScheduleError) as err:
        service.require_routine(db, uuid7())
    assert err.value.status == 404

    # _routine_summary & _update_routine_rule & _new_routine
    rule = RoutineRuleWrite(
        every=2, unit="week", counts_from="planned", months=[3, 4], anchor_day=5
    )
    r = service._new_routine(rule, date(2026, 3, 5), now)
    assert r.anchor_day == 5
    r.id = uuid7()
    summary = service._routine_summary(r)
    assert summary.every == 2
    assert summary.months == [3, 4]
    service._update_routine_rule(
        r,
        RoutineRuleWrite(every=1, unit="month", counts_from="done"),
        date(2026, 4, 10),
        now,
        due_changed=True,
    )
    assert r.version == 2
    assert r.anchor_day == 10
    service._update_routine_rule(
        r,
        RoutineRuleWrite(every=2, unit="month", counts_from="done"),
        date(2026, 4, 15),
        now,
        due_changed=False,
    )
    assert r.anchor_day == 10

    # postpone & postpone_late stale
    a = _act()
    monkeypatch.setattr(service, "require_activity", lambda *_a, **_k: a)
    p = service.postpone(db, a.id, SchedulePostpone(expected_version=1, due_on=date(2026, 12, 30)))
    assert p.due_on == date(2026, 12, 30)
    assert p.version == 2

    db.scalars.return_value = []
    with pytest.raises(service.ScheduleError) as stale_batch:
        service.postpone_late(
            db,
            SchedulePostponeBatch(
                items=[SchedulePostponeItem(id=a.id, expected_version=1)],
                due_on=date(2026, 12, 31),
            ),
        )
    assert stale_batch.value.code == "schedule_stale"

    # skip non-recurring & skip inactive routine & skip retry
    non_rec = _act()
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (None, non_rec))
    with pytest.raises(service.ScheduleError) as not_rec:
        service.skip_with_outcome(db, non_rec.id, 1, today=date(2026, 12, 27))
    assert not_rec.value.code == "schedule_not_recurring"

    paused_r = _routine(state="paused")
    rec_a = _act(routine_id=paused_r.id, planned_for=date(2026, 12, 27))
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (paused_r, rec_a))
    with pytest.raises(service.ScheduleError):
        service.skip_with_outcome(db, rec_a.id, 1, today=date(2026, 12, 27))

    ended_r = _routine(state="ended", ends_on=date(2026, 12, 27))
    cancelled_a = _act(
        routine_id=ended_r.id,
        planned_for=date(2026, 12, 27),
        status="cancelled",
        version=2,
        cancelled_at=now,
    )
    monkeypatch.setattr(
        service, "_lock_routine_and_activity", lambda *_a, **_k: (ended_r, cancelled_a)
    )
    retry_skip = service.skip_with_outcome(db, cancelled_a.id, 1, today=date(2026, 12, 27))
    assert retry_skip.routine_ended_reason == "ends_on_reached"

    # pause / resume / stop error & retry branches
    paused_v2 = _routine(state="paused", version=2)
    monkeypatch.setattr(service, "require_routine", lambda *_a, **_k: paused_v2)
    assert service.pause_routine(db, paused_v2.id, 1) is paused_v2
    with pytest.raises(service.ScheduleError):
        service.pause_routine(db, paused_v2.id, 2)

    monkeypatch.setattr(service, "lock_lineage_writes", lambda *_a, **_k: None)
    paused_with_end = _routine(state="paused", ends_on=date(2026, 12, 20))
    monkeypatch.setattr(service, "require_routine", lambda *_a, **_k: paused_with_end)
    with pytest.raises(service.ScheduleError) as end_err:
        service.resume_routine(
            db,
            paused_with_end.id,
            RoutineResume(expected_version=1, next_due_on=date(2026, 12, 25)),
        )
    assert end_err.value.code == "schedule_routine_ends_before_due"

    ended_v2 = _routine(state="ended", version=2)
    monkeypatch.setattr(service, "require_routine", lambda *_a, **_k: ended_v2)
    assert (
        service.stop_routine(db, ended_v2.id, RoutineStop(expected_version=1)).routine is ended_v2
    )
    with pytest.raises(service.ScheduleError):
        service.stop_routine(db, ended_v2.id, RoutineStop(expected_version=2))

    # list_expected validation errors
    with pytest.raises(service.ScheduleError) as rev_err:
        service.list_expected(
            db, today=date(2026, 1, 1), due_from=date(2026, 2, 1), due_to=date(2026, 1, 1)
        )
    assert rev_err.value.code == "schedule_date_range_invalid"
    with pytest.raises(service.ScheduleError) as big_err:
        service.list_expected(
            db, today=date(2026, 1, 1), due_from=date(2026, 1, 1), due_to=date(2028, 1, 1)
        )
    assert big_err.value.code == "schedule_date_range_too_large"
    with pytest.raises(service.ScheduleError) as far_err:
        service.list_expected(
            db, today=date(2026, 1, 1), due_from=date(2035, 1, 1), due_to=date(2035, 1, 31)
        )
    assert far_err.value.code == "schedule_date_range_too_far"
    with pytest.raises(service.ScheduleError) as tgt_err:
        service.list_expected(
            db,
            today=date(2026, 1, 1),
            due_from=date(2026, 1, 1),
            due_to=date(2026, 1, 31),
            target_id=uuid7(),
        )
    assert tgt_err.value.code == "schedule_target_kind_required"

    # list_routines target_id without target_kind
    with pytest.raises(service.ScheduleError) as r_tgt_err:
        service.list_routines(db, today=date(2026, 1, 1), target_id=uuid7())
    assert r_tgt_err.value.code == "schedule_target_kind_required"

    # location care too_many_targets error translation
    loc_id = uuid7()
    loc_act = _act(activity_kind="water", location_id=loc_id)
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (None, loc_act))
    monkeypatch.setattr(
        service,
        "require_target",
        lambda *_a, **_k: cast(Any, SimpleNamespace(id=loc_id, retired_at=None, name="GH")),
    )
    monkeypatch.setattr(service, "_lifecycle", lambda *_a, **_k: "active")
    monkeypatch.setattr(
        service,
        "log_care_for_location_if_any",
        lambda *_a, **_k: (_ for _ in ()).throw(BulkCareError("too_many_targets", "too many")),
    )
    with pytest.raises(service.ScheduleError) as too_many:
        service.complete_with_outcome(
            db,
            loc_act.id,
            ScheduleComplete(
                expected_version=1,
                event=ScheduleEvent(kind="watering", occurred_on=date(2026, 12, 27)),
            ),
        )
    assert too_many.value.code == "schedule_location_too_many_targets"

    # update switching standalone -> routine and routine -> standalone
    standalone = _act()
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (None, standalone))
    updated_to_r = service.update(
        db,
        standalone.id,
        ScheduleUpdate(
            activity_kind="water",
            due_on=date(2026, 12, 27),
            expected_version=1,
            routine=RoutineRuleWrite(every=4, unit="day"),
        ),
    )
    assert updated_to_r.planned_for == date(2026, 12, 27)
    r_active = _routine()
    updated_to_r.routine_id = r_active.id
    monkeypatch.setattr(
        service, "_lock_routine_and_activity", lambda *_a, **_k: (r_active, updated_to_r)
    )
    db.scalar.return_value = 1
    updated_to_once = service.update(
        db,
        updated_to_r.id,
        ScheduleUpdate(
            activity_kind="water",
            due_on=date(2026, 12, 27),
            expected_version=updated_to_r.version,
            routine=None,
        ),
    )
    assert updated_to_once.routine_id is None
    assert r_active.state == "ended"
    # create with routine
    created_r = service.create(
        db,
        ScheduleWrite(
            activity_kind="treat",
            due_on=date(2026, 12, 27),
            routine=RoutineRuleWrite(every=2, unit="week"),
        ),
    )
    assert created_r.planned_for == date(2026, 12, 27)
    assert service._render_routines(db, [], date(2026, 12, 27)) == []

    # Point 9: lock_routine_and_activity takes lineage lock before routine and activity locks
    call_order: list[str] = []
    rid_lock = uuid7()
    aid_lock = uuid7()
    db_lock = MagicMock()
    db_lock.scalar.return_value = rid_lock
    monkeypatch.setattr(
        service, "lock_lineage_writes", lambda *_a, **_k: call_order.append("lineage")
    )

    def _mock_routine(*_a: Any, **_k: Any) -> ScheduleRoutine:
        call_order.append("routine")
        return _routine(id=rid_lock)

    def _mock_activity(*_a: Any, **_k: Any) -> ScheduledActivity:
        call_order.append("activity")
        return _act(id=aid_lock, routine_id=rid_lock)

    monkeypatch.setattr(service, "require_routine", _mock_routine)
    monkeypatch.setattr(service, "require_activity", _mock_activity)
    service.lock_routine_and_activity(db_lock, aid_lock, lock_lineage_if_repeating=True)
    assert call_order == ["lineage", "routine", "activity"]


def test_schedule_service_undo_and_render_unit_paths(monkeypatch: pytest.MonkeyPatch) -> None:
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace
    from unittest.mock import MagicMock
    from uuid import uuid7

    from florabase.bulk.care_service import BulkCareError
    from florabase.events.service import EventDomainConflictError
    from florabase.schedule import service
    from florabase.schedule.model import ScheduledActivity, ScheduleRoutine
    from florabase.schedule.schemas import ScheduleComplete, ScheduleEvent

    now = datetime(2026, 12, 27, 12, 0, tzinfo=UTC)

    def _routine(**kw: Any) -> ScheduleRoutine:
        defaults: dict[str, Any] = {
            "id": uuid7(),
            "every": 3,
            "unit": "day",
            "counts_from": "done",
            "months": None,
            "ends_on": None,
            "anchor_day": 27,
            "state": "active",
            "version": 1,
            "created_at": now,
            "updated_at": now,
        }
        defaults.update(kw)
        return ScheduleRoutine(**defaults)

    def _act(**kw: Any) -> ScheduledActivity:
        defaults: dict[str, Any] = {
            "id": uuid7(),
            "activity_kind": "water",
            "title": "Water",
            "due_on": date(2026, 12, 27),
            "planned_for": None,
            "completed_on": None,
            "notes": None,
            "status": "completed",
            "version": 2,
            "routine_id": None,
            "next_activity_id": None,
            "linked_event_id": None,
            "linked_batch_id": None,
            "completion_fingerprint": "abc",
            "created_at": now,
            "updated_at": now,
            "completed_at": now,
            "cancelled_at": None,
        }
        defaults.update(kw)
        return ScheduledActivity(**defaults)

    db = MagicMock()
    db.begin_nested.return_value.__enter__ = lambda *_a: None
    db.begin_nested.return_value.__exit__ = lambda *_a: False

    # 1. undo stale
    planned_a = _act(status="planned", version=1, completed_at=None, completion_fingerprint=None)
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (None, planned_a))
    with pytest.raises(service.ScheduleError) as err:
        service.undo_complete(db, planned_a.id, 1)
    assert err.value.code == "schedule_stale"

    # 2. undo next_act changed
    r = _routine()
    next_id = uuid7()
    done_a = _act(routine_id=r.id, planned_for=date(2026, 12, 27), next_activity_id=next_id)
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (r, done_a))
    db.scalar.return_value = _act(id=next_id, routine_id=r.id, status="planned", version=2)
    with pytest.raises(service.ScheduleError) as err:
        service.undo_complete(db, done_a.id, 2)
    assert err.value.code == "schedule_undo_next_changed"

    # 3. undo routine paused after completion
    paused_r = _routine(state="paused")
    done_no_next = _act(routine_id=paused_r.id, planned_for=date(2026, 12, 27))
    monkeypatch.setattr(
        service, "_lock_routine_and_activity", lambda *_a, **_k: (paused_r, done_no_next)
    )
    with pytest.raises(service.ScheduleError) as err:
        service.undo_complete(db, done_no_next.id, 2)
    assert err.value.code == "schedule_undo_routine_changed"

    # 4. undo linked event missing, movement, edited, conflict
    ev_id = uuid7()
    done_ev = _act(linked_event_id=ev_id)
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (None, done_ev))
    db.scalar.return_value = None
    with pytest.raises(service.ScheduleError) as err:
        service.undo_complete(db, done_ev.id, 2)
    assert err.value.code == "schedule_undo_event_missing"

    db.scalar.return_value = SimpleNamespace(
        id=ev_id, kind="movement", created_at=now, updated_at=now
    )
    with pytest.raises(service.ScheduleError) as err:
        service.undo_complete(db, done_ev.id, 2)
    assert err.value.code == "schedule_undo_movement_unsupported"

    db.scalar.return_value = SimpleNamespace(
        id=ev_id, kind="watering", created_at=now, updated_at=now + timedelta(seconds=1)
    )
    with pytest.raises(service.ScheduleError) as err:
        service.undo_complete(db, done_ev.id, 2)
    assert err.value.code == "schedule_undo_event_edited"

    db.scalar.return_value = SimpleNamespace(
        id=ev_id, kind="watering", created_at=now, updated_at=now
    )
    monkeypatch.setattr(
        service,
        "delete_event",
        lambda *_a, **_k: (_ for _ in ()).throw(
            EventDomainConflictError("event_has_photos", "has photos")
        ),
    )
    with pytest.raises(service.ScheduleError) as err:
        service.undo_complete(db, done_ev.id, 2)
    assert err.value.code == "schedule_undo_event_has_photos"

    # 5. undo linked batch already removed / blocked / success
    batch_id = uuid7()
    done_batch = _act(linked_batch_id=batch_id)
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (None, done_batch))
    monkeypatch.setattr(
        service,
        "undo_bulk_care",
        lambda *_a, **_k: (_ for _ in ()).throw(BulkCareError("batch_not_found", "gone")),
    )
    reopened_empty_batch = service.undo_complete(db, done_batch.id, 2)
    assert reopened_empty_batch.status == "planned"
    assert reopened_empty_batch.linked_batch_id is None

    done_batch = _act(linked_batch_id=batch_id)
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (None, done_batch))
    monkeypatch.setattr(
        service,
        "undo_bulk_care",
        lambda *_a, **_k: SimpleNamespace(kept_count=1),
    )
    with pytest.raises(service.ScheduleError) as err:
        service.undo_complete(db, done_batch.id, 2)
    assert err.value.code == "schedule_undo_batch_blocked"

    monkeypatch.setattr(
        service,
        "undo_bulk_care",
        lambda *_a, **_k: SimpleNamespace(kept_count=0),
    )
    reopened = service.undo_complete(db, done_batch.id, 2)
    assert reopened.status == "planned"
    assert reopened.linked_batch_id is None

    # 5b. completed_on mismatch with event.occurred_on refused
    mismatch_act = _act(status="planned", version=1, completed_at=None, completion_fingerprint=None)
    monkeypatch.setattr(
        service, "_lock_routine_and_activity", lambda *_a, **_k: (None, mismatch_act)
    )
    with pytest.raises(service.ScheduleError) as mismatch_err:
        service.complete_with_outcome(
            db,
            mismatch_act.id,
            ScheduleComplete(
                expected_version=1,
                completed_on=date(2026, 1, 20),
                event=ScheduleEvent(kind="watering", occurred_on=date(2026, 1, 18)),
            ),
        )
    assert mismatch_err.value.code == "schedule_completed_on_mismatch"
    assert mismatch_err.value.status == 422

    # 6. _render_routines & _reconstruct_complete_outcome & complete_response
    r2 = _routine()
    open_a = _act(
        routine_id=r2.id,
        planned_for=date(2026, 12, 30),
        due_on=date(2026, 12, 30),
        status="planned",
        version=1,
        completed_at=None,
        completion_fingerprint=None,
    )
    past_a = _act(
        routine_id=r2.id,
        planned_for=date(2026, 12, 27),
        completed_on=date(2026, 12, 27),
        next_activity_id=open_a.id,
    )
    db.execute.return_value.all.return_value = [(r2.id, 1, date(2026, 12, 27))]
    db.scalars.return_value = [open_a]
    monkeypatch.setattr(service, "_batch_targets", lambda *_a, **_k: {})
    monkeypatch.setattr(
        service, "_batch_routines", lambda *_a, **_k: {r2.id: service._routine_summary(r2)}
    )
    rendered = service._render_routines(db, [r2], date(2026, 12, 27))
    assert len(rendered) == 1
    assert rendered[0].last_done_on == date(2026, 12, 27)
    assert rendered[0].completed_count == 1
    assert rendered[0].next_activity is not None

    db.get.return_value = open_a
    reconstructed = service._reconstruct_complete_outcome(
        db,
        past_a,
        r2,
        ScheduleComplete(
            expected_version=1,
            event=ScheduleEvent(kind="watering", occurred_on=date(2026, 12, 27)),
        ),
    )
    assert reconstructed.next_activity is open_a
    resp = service.complete_response(db, reconstructed, date(2026, 12, 27))
    assert resp.next_activity is not None


def test_schedule_service_happy_paths_unit(monkeypatch: pytest.MonkeyPatch) -> None:
    from datetime import UTC, datetime
    from types import SimpleNamespace
    from typing import Any, cast
    from unittest.mock import MagicMock
    from uuid import uuid7

    from florabase.schedule import service
    from florabase.schedule.model import ScheduledActivity, ScheduleRoutine
    from florabase.schedule.schemas import (
        RoutineResume,
        RoutineStop,
        ScheduleComplete,
        ScheduleEvent,
        SchedulePostponeBatch,
        SchedulePostponeItem,
    )

    now = datetime(2026, 12, 27, 12, 0, tzinfo=UTC)

    def _routine(**kw: Any) -> ScheduleRoutine:
        defaults: dict[str, Any] = {
            "id": uuid7(),
            "every": 3,
            "unit": "day",
            "counts_from": "done",
            "months": None,
            "ends_on": None,
            "anchor_day": 27,
            "state": "active",
            "version": 1,
            "created_at": now,
            "updated_at": now,
        }
        defaults.update(kw)
        return ScheduleRoutine(**defaults)

    def _act(**kw: Any) -> ScheduledActivity:
        defaults: dict[str, Any] = {
            "id": uuid7(),
            "activity_kind": "water",
            "title": "Water",
            "due_on": date(2026, 12, 27),
            "planned_for": date(2026, 12, 27),
            "completed_on": None,
            "notes": "Note",
            "status": "planned",
            "version": 1,
            "routine_id": None,
            "next_activity_id": None,
            "linked_event_id": None,
            "linked_batch_id": None,
            "completion_fingerprint": None,
            "created_at": now,
            "updated_at": now,
            "completed_at": None,
            "cancelled_at": None,
        }
        defaults.update(kw)
        return ScheduledActivity(**defaults)

    db = MagicMock()
    db.begin_nested.return_value.__enter__ = lambda *_a: None
    db.begin_nested.return_value.__exit__ = lambda *_a: False

    # 1. postpone_late happy path
    a1 = _act()
    a2 = _act()
    db.scalars.return_value = [a1, a2]
    moved = service.postpone_late(
        db,
        SchedulePostponeBatch(
            items=[
                SchedulePostponeItem(id=a1.id, expected_version=1),
                SchedulePostponeItem(id=a2.id, expected_version=1),
            ],
            due_on=date(2026, 12, 30),
        ),
    )
    assert [m.due_on for m in moved] == [date(2026, 12, 30), date(2026, 12, 30)]

    # 2. _spawn_next_for_routine: active target, inactive target, ends_on reached
    r_ok = _routine()
    act_ok = _act(routine_id=r_ok.id)
    next_act, reason = service._spawn_next_for_routine(
        db, r_ok, act_ok, done_on=date(2026, 12, 27), now=now
    )
    assert next_act is not None
    assert reason is None
    assert next_act.due_on == date(2026, 12, 30)

    r_dead = _routine()
    act_dead = _act(routine_id=r_dead.id, plant_id=uuid7())
    db.get.return_value = SimpleNamespace(id=act_dead.plant_id, lifecycle="dead")
    next_dead, dead_reason = service._spawn_next_for_routine(
        db, r_dead, act_dead, done_on=date(2026, 12, 27), now=now
    )
    assert next_dead is None
    assert dead_reason == "target_inactive"

    r_end = _routine(ends_on=date(2026, 12, 28))
    act_end = _act(routine_id=r_end.id)
    next_end, end_reason = service._spawn_next_for_routine(
        db, r_end, act_end, done_on=date(2026, 12, 27), now=now
    )
    assert next_end is None
    assert end_reason == "ends_on_reached"

    # 3. skip_with_outcome happy path
    r_skip = _routine()
    act_skip = _act(routine_id=r_skip.id)
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (r_skip, act_skip))
    skipped = service.skip_with_outcome(db, act_skip.id, 1, today=date(2026, 12, 27))
    assert skipped.activity.status == "cancelled"
    assert skipped.next_activity is not None

    # 4. complete_with_outcome location empty & location logged & routine spawn
    loc_id = uuid7()
    loc_act = _act(activity_kind="water", location_id=loc_id, routine_id=r_ok.id)
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (r_ok, loc_act))
    monkeypatch.setattr(
        service,
        "require_target",
        lambda *_a, **_k: cast(Any, SimpleNamespace(id=loc_id, retired_at=None, name="GH")),
    )
    monkeypatch.setattr(service, "_lifecycle", lambda *_a, **_k: "active")
    monkeypatch.setattr(service, "log_care_for_location_if_any", lambda *_a, **_k: None)
    db.get.return_value = SimpleNamespace(id=loc_id, retired_at=None)
    empty_out = service.complete_with_outcome(
        db,
        loc_act.id,
        ScheduleComplete(
            expected_version=1,
            event=ScheduleEvent(kind="watering", occurred_on=date(2026, 12, 27)),
        ),
        today=date(2026, 12, 27),
    )
    assert empty_out.location_empty is True
    assert empty_out.next_activity is not None

    # 5. pause_routine, resume_routine, stop_routine happy paths
    r_life = _routine()
    open_life = _act(routine_id=r_life.id)
    monkeypatch.setattr(service, "require_routine", lambda *_a, **_k: r_life)
    monkeypatch.setattr(service, "_open_activity_for_routine", lambda *_a, **_k: open_life)
    service.pause_routine(db, r_life.id, 1)
    assert r_life.state == "paused"
    assert open_life.status == "cancelled"

    monkeypatch.setattr(service, "lock_lineage_writes", lambda *_a, **_k: None)
    monkeypatch.setattr(service, "_latest_activity_for_routine", lambda *_a, **_k: open_life)
    service.resume_routine(
        db, r_life.id, RoutineResume(expected_version=r_life.version, next_due_on=date(2027, 1, 5))
    )
    assert r_life.state == "active"

    open_stop = _act(routine_id=r_life.id)
    monkeypatch.setattr(service, "_open_activity_for_routine", lambda *_a, **_k: open_stop)
    service.stop_routine(
        db, r_life.id, RoutineStop(expected_version=r_life.version, keep_open_activity=True)
    )
    assert r_life.state == "ended"
    assert open_stop.routine_id is None

    # 6. list_routines & get_routine & list_expected happy paths
    r_list = _routine()
    open_list = _act(
        routine_id=r_list.id, due_on=date(2026, 12, 28), planned_for=date(2026, 12, 28)
    )
    db.scalar.return_value = 1
    db.scalars.side_effect = [[r_list], [open_list]]
    monkeypatch.setattr(service, "_batch_targets", lambda *_a, **_k: {})
    monkeypatch.setattr(
        service, "_batch_routines", lambda *_a, **_k: {r_list.id: service._routine_summary(r_list)}
    )
    page = service.list_routines(
        db,
        today=date(2026, 12, 27),
        state=("active",),
        activity_kind=("water",),
        target_kind=("plant",),
        q="Water",
    )
    assert page.total == 1
    assert len(page.items) == 1

    db.scalars.side_effect = None
    db.execute.return_value.all.return_value = [(r_list, open_list)]
    exp = service.list_expected(
        db,
        today=date(2026, 12, 27),
        due_from=date(2026, 12, 27),
        due_to=date(2027, 1, 5),
        activity_kind=("water",),
        target_kind=("plant",),
        q="Water",
    )
    assert [item.expected_on for item in exp.items] == [date(2026, 12, 31), date(2027, 1, 3)]


def test_application_settings_schedule_defaults_and_omitted_fields() -> None:
    from types import SimpleNamespace
    from unittest.mock import MagicMock

    from pydantic import ValidationError

    from florabase.application_settings import api as settings_api
    from florabase.application_settings.schemas import ApplicationSettingsValue

    base: dict[str, object] = {
        "public_qr_base_url": None,
        "default_label_preset": "medium",
        "media_save_local_copy_default": True,
        "media_default_attribution": None,
        "media_default_licence_label": None,
        "media_default_licence_url": None,
    }
    parsed = ApplicationSettingsValue.model_validate(base)
    assert parsed.schedule_done_records_journal is True
    assert parsed.growing_season_months == [3, 4, 5, 6, 7, 8, 9, 10]

    custom = ApplicationSettingsValue.model_validate(
        {**base, "schedule_done_records_journal": False, "growing_season_months": [6, 4, 6]}
    )
    assert custom.growing_season_months == [4, 6]

    with pytest.raises(ValidationError):
        ApplicationSettingsValue.model_validate({**base, "growing_season_months": []})
    with pytest.raises(ValidationError):
        ApplicationSettingsValue.model_validate({**base, "growing_season_months": [0, 13]})

    db = MagicMock()
    db.get.return_value = None
    actor: Any = SimpleNamespace(owner=True)
    read_default = settings_api.read(actor, db)
    assert read_default.schedule_done_records_journal is True
    assert read_default.growing_season_months == [3, 4, 5, 6, 7, 8, 9, 10]

    # Save with omitted fields does not overwrite stored values
    settings_api.save(parsed, actor, db)
    assert db.execute.called
    settings_api.save(custom, actor, db)
    assert db.execute.call_count == 2


def test_schedule_service_cancel_refusal_and_get_routine_unit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from datetime import UTC, datetime
    from unittest.mock import MagicMock
    from uuid import uuid7

    from florabase.schedule import service
    from florabase.schedule.model import ScheduledActivity, ScheduleRoutine

    now = datetime(2026, 12, 27, 12, 0, tzinfo=UTC)
    r = ScheduleRoutine(
        id=uuid7(),
        every=3,
        unit="day",
        counts_from="done",
        months=None,
        ends_on=None,
        anchor_day=27,
        state="active",
        version=1,
        created_at=now,
        updated_at=now,
    )
    act = ScheduledActivity(
        id=uuid7(),
        activity_kind="water",
        title="Water",
        due_on=date(2026, 12, 27),
        planned_for=date(2026, 12, 27),
        notes=None,
        status="planned",
        version=1,
        routine_id=r.id,
        created_at=now,
        updated_at=now,
    )
    db = MagicMock()
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (r, act))
    with pytest.raises(service.ScheduleError) as err:
        service.cancel(db, act.id, 1)
    assert err.value.code == "schedule_routine_cancel_requires_choice"

    monkeypatch.setattr(service, "require_routine", lambda *_a, **_k: r)
    monkeypatch.setattr(service, "_render_routines", lambda *_a, **_k: [])
    with pytest.raises(service.ScheduleError) as nf:
        service.get_routine(db, r.id, date(2026, 12, 27))
    assert nf.value.status == 404

    db.scalars.return_value = [r]
    summaries = service._batch_routines(db, [act])
    assert r.id in summaries

    # undo_complete restoring ended routine when completion ended it
    ended_r = ScheduleRoutine(
        id=r.id,
        every=3,
        unit="day",
        counts_from="done",
        months=None,
        ends_on=date(2026, 12, 27),
        anchor_day=27,
        state="ended",
        version=2,
        created_at=now,
        updated_at=now,
    )
    done_a = ScheduledActivity(
        id=act.id,
        activity_kind="water",
        title="Water",
        due_on=date(2026, 12, 27),
        planned_for=date(2026, 12, 27),
        completed_on=date(2026, 12, 27),
        notes=None,
        status="completed",
        version=2,
        routine_id=ended_r.id,
        completion_fingerprint="abc",
        created_at=now,
        updated_at=now,
        completed_at=now,
    )
    db.begin_nested.return_value.__enter__ = lambda *_a: None
    db.begin_nested.return_value.__exit__ = lambda *_a: False
    db.scalar.return_value = None
    monkeypatch.setattr(service, "_lock_routine_and_activity", lambda *_a, **_k: (ended_r, done_a))
    reopened = service.undo_complete(db, done_a.id, 2)
    assert reopened.status == "planned"
    assert ended_r.state == "active"


@pytest.mark.parametrize("unit", ["month", "year"])
def test_a_plan_done_late_moves_to_the_first_date_after_the_day_done(unit: RoutineUnit) -> None:
    planned = date(2024, 2, 29)
    done = date(2027, 2, 28)
    found = next_occurrence(
        every=1,
        unit=unit,
        counts_from="planned",
        months=None,
        ends_on=None,
        anchor_day=29,
        planned_for=planned,
        done_on=done,
    )
    # The 29th keeps its place where the month has one, and the last day stands in for it.
    assert found == (date(2027, 3, 29) if unit == "month" else date(2028, 2, 29))


@pytest.mark.parametrize("months", [None, (12,)])
@pytest.mark.parametrize("counts_from", ["done", "planned"])
@pytest.mark.parametrize("unit", ["day", "week", "month", "year"])
def test_a_routine_ends_at_the_last_day_of_the_calendar(
    unit: RoutineUnit, counts_from: RoutineCountsFrom, months: tuple[int, ...] | None
) -> None:
    assert (
        next_occurrence(
            every=999,
            unit=unit,
            counts_from=counts_from,
            months=months,
            ends_on=None,
            anchor_day=31,
            planned_for=date(9999, 12, 31),
            done_on=date(9999, 12, 31),
        )
        is None
    )


@pytest.mark.parametrize("counts_from", ["done", "planned"])
@pytest.mark.parametrize("unit", ["day", "week", "month", "year"])
def test_a_far_range_shows_the_dates_reached_one_step_at_a_time(
    unit: RoutineUnit, counts_from: RoutineCountsFrom
) -> None:
    rule = RoutineRule(
        every=2, unit=unit, counts_from=counts_from, months=None, ends_on=None, anchor_day=31
    )
    start = date(2026, 1, 31)
    first, last = date(2046, 1, 1), date(2048, 12, 31)
    stepped: list[date] = []
    current = start
    while current <= last:
        following = next_occurrence(
            every=rule.every,
            unit=rule.unit,
            counts_from=rule.counts_from,
            months=None,
            ends_on=None,
            anchor_day=rule.anchor_day,
            planned_for=current,
            done_on=current,
        )
        assert following is not None
        current = following
        if first <= current <= last:
            stepped.append(current)
    dates, capped = expected_occurrences(
        rule=rule,
        open_due_on=start,
        open_planned_for=start,
        today=start,
        range_from=first,
        range_to=last,
        limit=2000,
    )
    assert (dates, capped) == (stepped, False)
    assert dates


def test_no_dates_are_expected_outside_the_range_or_after_the_end() -> None:
    day = date(2026, 5, 1)

    def expected(range_from: date, range_to: date, limit: int = 5) -> tuple[list[date], bool]:
        return expected_occurrences(
            rule=RoutineRule(
                every=1,
                unit="day",
                counts_from="done",
                months=None,
                ends_on=date(2026, 5, 10),
                anchor_day=1,
            ),
            open_due_on=day,
            open_planned_for=day,
            today=day,
            range_from=range_from,
            range_to=range_to,
            limit=limit,
        )

    assert expected(date(2026, 5, 9), date(2026, 5, 8)) == ([], False)
    assert expected(date(2026, 5, 11), date(2026, 5, 20)) == ([], False)
    assert expected(date(2026, 5, 2), date(2026, 5, 20), limit=0) == ([], False)
    assert expected(date(2026, 5, 9), date(2026, 5, 20)) == (
        [date(2026, 5, 9), date(2026, 5, 10)],
        False,
    )
