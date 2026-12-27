"""Decisions of the offline actions without a database (OFFLINE-ACTIONS-001)."""

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid7

import pytest
from fastapi import HTTPException, Response
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from florabase.auth.dependencies import AuthenticatedActor
from florabase.bulk.care_schemas import BulkCareRow
from florabase.bulk.care_service import BulkCareError, LoggedCare
from florabase.core.config import Settings
from florabase.events.service import EventDomainConflictError, EventReferenceNotFoundError
from florabase.offline_actions import api, service
from florabase.offline_actions.model import OfflineAction
from florabase.offline_actions.schemas import (
    OfflineActionRequest,
    OfflineActionResponse,
    SkippedRecord,
)
from florabase.schedule.schemas import ScheduleComplete, ScheduleTarget
from florabase.schedule.service import ScheduleError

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
    ],
)
def test_actions_outside_the_first_stage_are_invalid(action: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        request(action)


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
