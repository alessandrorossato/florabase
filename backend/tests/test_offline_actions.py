"""Decisions of the offline actions without a database (OFFLINE-ACTIONS-001)."""

from datetime import UTC, date, datetime
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid7

import pytest
from fastapi import HTTPException, Response
from pydantic import ValidationError
from sqlalchemy.exc import DataError, OperationalError
from sqlalchemy.orm import Session

from florabase.auth.dependencies import AuthenticatedActor
from florabase.bulk.care_schemas import BulkCareRow
from florabase.bulk.care_service import BulkCareError, LoggedCare
from florabase.core.config import Settings
from florabase.events.service import EventDomainConflictError, EventReferenceNotFoundError
from florabase.moves.service import (
    MoveConflictError,
    MoveNotFoundError,
    OfflineMoveResult,
    OfflineMoveRow,
)
from florabase.offline_actions import api, service
from florabase.offline_actions.model import OfflineAction
from florabase.offline_actions.schemas import (
    MoveActionRecord,
    OfflineActionRequest,
    OfflineActionResponse,
    SkippedRecord,
)
from florabase.schedule.schemas import ScheduleComplete, ScheduleTarget
from florabase.schedule.service import ScheduleError
from florabase.sowings.germination_service import GerminationConflictError
from florabase.sowings.service import SowingDomainConflictError, SowingReferenceNotFoundError

KEY = "offline-key-0123456789"
PLANT = uuid7()


class FakeDatabase:
    def __init__(self, stored: OfflineAction | None = None, expired: list[UUID] | None = None):
        self.stored = stored
        self.expired = expired or []
        self.executed = 0

    def execute(self, *_arguments: object) -> None:
        self.executed += 1

    def scalar(self, _statement: object) -> OfflineAction | None:
        return self.stored

    def scalars(self, _statement: object) -> list[UUID]:
        return self.expired

    def add(self, row: OfflineAction) -> None:
        self.stored = row

    def flush(self) -> None:
        pass


def as_session(database: FakeDatabase) -> Session:
    return cast(Session, database)


def request(action: dict[str, Any]) -> OfflineActionRequest:
    return OfflineActionRequest.model_validate(
        {"recorded_at": "2026-12-20T18:30:00+01:00", "action": action}
    )


def entry(**event: Any) -> dict[str, Any]:
    return {
        "type": "journal_entry",
        "target_kind": "plant",
        "target_id": str(PLANT),
        "event": {"kind": "observation", **event},
    }


def care() -> dict[str, Any]:
    return {
        "type": "care",
        "kind": "watering",
        "notes": " wet ",
        "records": [{"kind": "plant", "id": str(PLANT)}],
    }


def done(**values: Any) -> dict[str, Any]:
    return {
        "type": "schedule_complete",
        "activity_id": str(uuid7()),
        "seen_target": {"kind": "plant", "id": str(PLANT)},
        **values,
    }


def row(lifecycle: str | None, status: Any) -> BulkCareRow:
    return BulkCareRow(kind="plant", id=PLANT, label="Hoya", lifecycle=lifecycle, status=status)


def submit(database: FakeDatabase, action: dict[str, Any]) -> OfflineActionResponse:
    return service.submit(as_session(database), uuid7(), KEY, request(action))


def refusal(action: dict[str, Any]) -> service.OfflineActionError:
    database = FakeDatabase()
    with pytest.raises(service.OfflineActionError) as caught:
        submit(database, action)
    assert database.stored is None
    return caught.value


def test_a_stored_answer_is_given_again_only_for_the_same_action(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created: list[UUID] = []

    def create(*_arguments: object) -> object:
        created.append(uuid7())
        return SimpleNamespace(id=created[-1])

    monkeypatch.setattr(service, "create_event", create)
    database = FakeDatabase(expired=[uuid7()])
    first = submit(database, entry())
    assert first.event_ids == created
    assert database.executed == 2
    assert database.stored is not None
    assert database.stored.action_type == "journal_entry"
    assert submit(database, entry()) == first.model_copy(update={"replayed": True})
    later = request(entry()).model_copy(update={"recorded_at": datetime.now(UTC)})
    assert service.submit(as_session(database), uuid7(), KEY, later).id == first.id
    assert len(created) == 1
    with pytest.raises(service.OfflineActionError, match="idempotency_key_conflict"):
        submit(database, entry(notes="changed"))
    assert service.find(as_session(database), uuid7(), KEY).id == first.id
    with pytest.raises(service.OfflineActionError, match="action_not_found"):
        service.find(as_session(FakeDatabase()), uuid7(), KEY)
    for key in (None, "short", "with space in the key"):
        with pytest.raises(service.OfflineActionError, match="invalid_idempotency_key"):
            service.validate_key(key)


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (EventReferenceNotFoundError("plant_not_found", "Plant not found"), (410, "record_gone")),
        (EventDomainConflictError("anything", "No"), (409, "anything")),
    ],
)
def test_journal_refusals(
    monkeypatch: pytest.MonkeyPatch, error: Exception, expected: tuple[int, str]
) -> None:
    def create(*_arguments: object) -> None:
        raise error

    monkeypatch.setattr(service, "create_event", create)
    refused = refusal(entry())
    assert (refused.status, refused.code) == expected


def test_care_reports_what_it_skipped(monkeypatch: pytest.MonkeyPatch) -> None:
    batch, event = uuid7(), uuid7()
    rows = [row("active", "log")]
    monkeypatch.setattr(
        service, "log_care_for_records", lambda _db, _payload: LoggedCare(batch, [event], rows)
    )
    answer = submit(FakeDatabase(), care())
    assert (answer.outcome, answer.batch_id, answer.event_ids) == ("applied", batch, [event])
    rows += [row("dead", "skipped"), row(None, "skipped")]
    answer = submit(FakeDatabase(), care())
    assert answer.outcome == "partly_applied"
    assert [item.reason for item in answer.skipped] == ["inactive", "missing"]

    def none_left(*_arguments: object) -> None:
        raise BulkCareError("nothing_to_log", "None", (row(None, "skipped"),))

    monkeypatch.setattr(service, "log_care_for_records", none_left)
    refused = refusal(care())
    assert (refused.status, refused.code, len(refused.skipped)) == (409, "nothing_to_log", 1)


def test_schedule_outcomes(monkeypatch: pytest.MonkeyPatch) -> None:
    activity = SimpleNamespace(id=uuid7(), status="planned", version=7, linked_event_id=None)
    target = ScheduleTarget(kind="plant", id=PLANT)
    completed: list[ScheduleComplete] = []

    def complete(_database: object, _identifier: object, payload: ScheduleComplete) -> object:
        completed.append(payload)
        return SimpleNamespace(linked_event_id=uuid7() if payload.event else None)

    monkeypatch.setattr(service, "lock_routine_and_activity", lambda *_a, **_k: (None, activity))
    monkeypatch.setattr(service, "target_reference", lambda _activity: target)
    monkeypatch.setattr(service, "complete", complete)
    event = {"kind": "observation", "occurred_on": "2026-12-20", "notes": " buds "}

    assert submit(FakeDatabase(), done()).event_ids == []
    assert len(submit(FakeDatabase(), done(event=event)).event_ids) == 1
    assert [payload.expected_version for payload in completed] == [7, 7]
    assert completed[1].event is not None
    assert completed[1].event.notes == "buds"
    assert refusal(done(seen_target=None)).code == "activity_target_changed"

    activity.status = "completed"
    answer = submit(FakeDatabase(), done(event=event))
    assert (answer.outcome, answer.entry_not_saved) == ("already_done", True)
    assert not submit(FakeDatabase(), done()).entry_not_saved
    activity.status = "cancelled"
    assert refusal(done()).code == "activity_cancelled"

    def stop(*_arguments: object, **_options: object) -> None:
        raise ScheduleError("schedule_target_inactive", "Inactive")

    activity.status = "planned"
    monkeypatch.setattr(service, "complete", stop)
    assert (refusal(done()).status, refusal(done()).code) == (409, "schedule_target_inactive")
    monkeypatch.setattr(service, "lock_routine_and_activity", stop)
    assert (refusal(done()).status, refusal(done()).code) == (410, "activity_gone")


@pytest.mark.parametrize(
    "action",
    [
        entry(kind="death"),
        entry(kind="movement", destination_location_id=str(uuid7())),
        {
            **entry(
                kind="measurement",
                occurred_on={"precision": "year", "year": 2026},
                measurement={"quantity": "height", "value": "3", "unit": "cm"},
            ),
            "target_kind": "plant_group",
        },
        {**care(), "records": care()["records"] * 2},
        {**care(), "location_id": str(uuid7())},
        done(event={"kind": "movement", "occurred_on": "2026-12-20"}),
        {"type": "move"},
        {"type": "unknown"},
    ],
)
def test_actions_outside_the_first_stage_are_invalid(action: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        request(action)


def move_action(**values: Any) -> dict[str, Any]:
    return {
        "type": "move",
        "targets": [{"kind": "plant", "id": str(PLANT), "seen_location_id": None}],
        "to_location_id": str(uuid7()),
        "occurred_on": {"precision": "day", "year": 2026, "month": 12, "day": 20},
        "reason": "  winter bench  ",
        **values,
    }


def sowing_action(**sowing: Any) -> dict[str, Any]:
    return {
        "type": "sowing_create",
        "sowing": {"seed_lot_id": str(uuid7()), **sowing},
    }


def germination_action(**values: Any) -> dict[str, Any]:
    return {
        "type": "germination_add",
        "sowing_id": str(uuid7()),
        "observed_on": "2026-12-20",
        "newly_germinated_count": 3,
        **values,
    }


def test_move_outcomes_and_refusals(monkeypatch: pytest.MonkeyPatch) -> None:
    batch, event, dest, third = uuid7(), uuid7(), uuid7(), uuid7()
    moved = OfflineMoveRow("plant", PLANT, "Hoya", "moved", dest, "Greenhouse")
    already = OfflineMoveRow("seed_lot", uuid7(), "Lot", "already_there", dest, "Greenhouse")
    changed = OfflineMoveRow("sowing", uuid7(), "Tray", "location_changed", third, "Balcony")
    missing = OfflineMoveRow("plant", uuid7(), "Gone", "missing", None, None)

    monkeypatch.setattr(
        service, "move_from_seen", lambda *_a, **_k: OfflineMoveResult(batch, [event], [moved])
    )
    answer = submit(FakeDatabase(), move_action())
    assert (answer.outcome, answer.batch_id, answer.event_ids) == ("applied", batch, [event])
    assert [row.status for row in answer.move_records] == ["moved"]

    monkeypatch.setattr(
        service,
        "move_from_seen",
        lambda *_a, **_k: OfflineMoveResult(batch, [event], [moved, changed]),
    )
    partial = submit(FakeDatabase(), move_action())
    assert partial.outcome == "partly_applied"
    assert partial.move_records[1].current_location == "Balcony"

    monkeypatch.setattr(
        service, "move_from_seen", lambda *_a, **_k: OfflineMoveResult(None, [], [already])
    )
    done_answer = submit(FakeDatabase(), move_action())
    assert (done_answer.outcome, done_answer.batch_id, done_answer.event_ids) == (
        "already_done",
        None,
        [],
    )

    monkeypatch.setattr(
        service, "move_from_seen", lambda *_a, **_k: OfflineMoveResult(None, [], [changed, missing])
    )
    conflict = refusal(move_action())
    assert (conflict.status, conflict.code, len(conflict.records)) == (409, "move_conflict", 2)

    monkeypatch.setattr(
        service, "move_from_seen", lambda *_a, **_k: OfflineMoveResult(None, [], [missing])
    )
    nothing = refusal(move_action())
    assert (nothing.status, nothing.code, len(nothing.records)) == (409, "nothing_to_move", 1)

    for error, expected in (
        (MoveNotFoundError("target_location_gone", "Gone"), (410, "target_location_gone")),
        (
            MoveConflictError("location_scope_not_supported", "Unsupported"),
            (409, "location_scope_not_supported"),
        ),
        (EventDomainConflictError("event_conflict", "Conflict"), (409, "event_conflict")),
    ):

        def raise_error(*_a: object, _err: Exception = error, **_k: object) -> None:
            raise _err

        monkeypatch.setattr(service, "move_from_seen", raise_error)
        refused = refusal(move_action())
        assert (refused.status, refused.code) == expected


def test_sowing_create_outcomes_and_refusals(monkeypatch: pytest.MonkeyPatch) -> None:
    sowing_id = uuid7()
    monkeypatch.setattr(service, "create_sowing", lambda *_a: SimpleNamespace(id=sowing_id))
    answer = submit(FakeDatabase(), sowing_action(label="Tray A"))
    assert (answer.outcome, answer.sowing_id, answer.event_ids) == ("applied", sowing_id, [])

    for error, expected in (
        (SowingReferenceNotFoundError("seed_lot_not_found", "Gone"), (410, "seed_lot_gone")),
        (SowingReferenceNotFoundError("location_not_found", "Gone"), (410, "location_gone")),
        (SowingReferenceNotFoundError("other_missing", "Gone"), (410, "other_missing")),
        (SowingDomainConflictError("seed_lot_reversed", "Reversed"), (409, "seed_lot_reversed")),
        (
            SowingDomainConflictError("location_scope_not_supported", "No"),
            (409, "location_scope_not_supported"),
        ),
    ):

        def raise_error(*_a: object, _err: Exception = error) -> None:
            raise _err

        monkeypatch.setattr(service, "create_sowing", raise_error)
        refused = refusal(sowing_action())
        assert (refused.status, refused.code) == expected


def test_germination_add_outcomes_and_refusals(monkeypatch: pytest.MonkeyPatch) -> None:
    obs_id = uuid7()
    monkeypatch.setattr(service, "create_observation", lambda *_a: SimpleNamespace(id=obs_id))
    answer = submit(FakeDatabase(), germination_action())
    assert (answer.outcome, answer.observation_id, answer.event_ids) == ("applied", obs_id, [])

    monkeypatch.setattr(service, "create_observation", lambda *_a: None)
    gone = refusal(germination_action())
    assert (gone.status, gone.code) == (410, "sowing_gone")

    existing_id = uuid7()
    for error, expected_extra in (
        (
            GerminationConflictError(
                "observation_date_exists",
                "Exists",
                existing_observation_id=existing_id,
                existing_count=4,
                observed_on=date(2026, 12, 20),
            ),
            {
                "existing_observation_id": str(existing_id),
                "existing_count": 4,
                "observed_on": "2026-12-20",
            },
        ),
        (
            GerminationConflictError(
                "observation_before_sowing",
                "Before",
                sowing_date=date(2026, 12, 25),
            ),
            {"sowing_date": "2026-12-25"},
        ),
        (
            GerminationConflictError(
                "observations_exceed_seeds",
                "Too many",
                exact_seed_count=10,
                observed_cumulative_count=8,
            ),
            {"exact_seed_count": 10, "observed_cumulative_count": 8},
        ),
    ):

        def raise_error(*_a: object, _err: Exception = error) -> None:
            raise _err

        monkeypatch.setattr(service, "create_observation", raise_error)
        refused = refusal(germination_action())
        assert (refused.status, refused.code, dict(refused.extra)) == (
            409,
            error.code,
            expected_extra,
        )

    # expected_existing_count routes to add_to_observation and preserves null fields on delete.
    monkeypatch.setattr(service, "add_to_observation", lambda *_a, **_k: SimpleNamespace(id=obs_id))
    added = submit(FakeDatabase(), germination_action(expected_existing_count=4))
    assert (added.outcome, added.observation_id) == ("applied", obs_id)

    monkeypatch.setattr(service, "add_to_observation", lambda *_a, **_k: None)
    assert (
        refusal(germination_action(expected_existing_count=4)).status,
        refusal(germination_action(expected_existing_count=4)).code,
    ) == (410, "sowing_gone")

    def deleted_obs(*_a: object, **_k: object) -> None:
        raise GerminationConflictError(
            "observation_changed",
            "Gone",
            existing_observation_id=None,
            existing_count=None,
            observed_on=date(2026, 12, 20),
        )

    monkeypatch.setattr(service, "add_to_observation", deleted_obs)
    obs_gone = refusal(germination_action(expected_existing_count=4))
    assert (obs_gone.status, obs_gone.code, dict(obs_gone.extra)) == (
        409,
        "observation_changed",
        {
            "existing_observation_id": None,
            "existing_count": None,
            "observed_on": "2026-12-20",
        },
    )


@pytest.mark.parametrize(
    "action",
    [
        move_action(targets=[]),
        move_action(
            targets=[
                {"kind": "plant", "id": str(PLANT), "seen_location_id": None},
                {"kind": "plant", "id": str(PLANT), "seen_location_id": None},
            ]
        ),
        move_action(targets=[{"kind": "plant", "id": str(PLANT)}]),
        sowing_action(lifecycle="reversed"),
        germination_action(newly_germinated_count=-1),
        germination_action(expected_existing_count=-1),
        germination_action(observed_on="2026-12-20T10:00:00Z"),
    ],
)
def test_material_action_validation(action: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        request(action)


def test_api_error_serializes_records_and_extra(monkeypatch: pytest.MonkeyPatch) -> None:
    actor = cast(AuthenticatedActor, SimpleNamespace(user_id=uuid7(), owner=True))
    database = as_session(FakeDatabase())
    rec = MoveActionRecord(
        kind="plant",
        id=PLANT,
        label="Hoya",
        status="location_changed",
        current_location_id=uuid7(),
        current_location="Balcony",
    )

    def fail(*_a: object) -> None:
        raise service.OfflineActionError(
            409,
            "move_conflict",
            "Moved elsewhere",
            records=(rec,),
            extra=(("existing_count", 5),),
        )

    monkeypatch.setattr(service, "submit", fail)
    with pytest.raises(HTTPException) as caught:
        api.submit(request(move_action()), Response(), actor, database, KEY)
    detail = cast(dict[str, Any], caught.value.detail)
    assert detail["records"][0]["current_location"] == "Balcony"
    assert detail["existing_count"] == 5

    def fail_range(*_a: object) -> None:
        raise DataError("", {}, Exception("integer out of range"))

    monkeypatch.setattr(service, "submit", fail_range)
    with pytest.raises(HTTPException) as range_err:
        api.submit(request(germination_action()), Response(), actor, database, KEY)
    assert range_err.value.status_code == 422
    assert cast(dict[str, Any], range_err.value.detail)["code"] == "value_out_of_range"


def test_api_answers(monkeypatch: pytest.MonkeyPatch) -> None:
    actor = cast(AuthenticatedActor, SimpleNamespace(user_id=uuid7(), owner=True))
    database = as_session(FakeDatabase())
    answer = OfflineActionResponse(
        id=uuid7(), type="care", outcome="applied", event_ids=[], replayed=True
    )
    monkeypatch.setattr(service, "submit", lambda *_arguments: answer)
    monkeypatch.setattr(service, "find", lambda *_arguments: answer)
    response = Response()
    payload = request(care())
    assert api.submit(payload, response, actor, database, KEY) == answer
    assert response.headers["Idempotency-Replayed"] == "true"

    def settings(demo: bool) -> Settings:
        return cast(Settings, SimpleNamespace(demo_readonly=demo))

    assert api.by_key(KEY, actor, database, settings(False)) == answer
    with pytest.raises(HTTPException) as demo:
        api.by_key(KEY, actor, database, settings(True))
    assert demo.value.status_code == 403

    raised: list[Exception] = [
        service.OfflineActionError(
            409, "nothing_to_log", "None", (SkippedRecord.from_row(row(None, "skipped")),)
        ),
        OperationalError("", {}, Exception("deadlock detected")),
    ]

    def fail(*_arguments: object) -> None:
        raise raised[0]

    monkeypatch.setattr(service, "submit", fail)
    monkeypatch.setattr(service, "find", fail)
    with pytest.raises(HTTPException) as refused:
        api.submit(payload, Response(), actor, database, KEY)
    assert refused.value.status_code == 409
    assert cast(dict[str, Any], refused.value.detail)["skipped"][0]["reason"] == "missing"
    with pytest.raises(HTTPException):
        api.by_key(KEY, actor, database, settings(False))
    raised.pop(0)
    with pytest.raises(HTTPException) as retry:
        api.submit(payload, Response(), actor, database, KEY)
    assert (retry.value.status_code, retry.value.headers) == (503, {"Retry-After": "2"})


def test_recorded_time_keeps_its_instant() -> None:
    assert request(care()).recorded_at == datetime(2026, 12, 20, 17, 30, tzinfo=UTC)
