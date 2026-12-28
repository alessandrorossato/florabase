"""MOVE-001 unit checks: request validation and edit-history rules."""

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from pydantic import ValidationError

from florabase.locations.model import Location
from florabase.moves import service as move_service
from florabase.moves.edits import EDITED_REASON, record_edit_move, record_material_move, today
from florabase.moves.model import MaterialMovement
from florabase.moves.schemas import MovePreviewRequest, MoveRequest
from florabase.seed_lots.schemas import PartialDate

NOW = datetime(2026, 11, 29, tzinfo=UTC)


def _request(**changes: Any) -> dict[str, Any]:
    return {
        "targets": [{"kind": "vegetative_lot", "id": str(uuid7()), "expected_updated_at": NOW}],
        "to_location_id": str(uuid7()),
        "occurred_on": {"precision": "year", "year": 2026},
    } | changes


def test_move_request_is_dated_and_normalizes_reason() -> None:
    parsed = MoveRequest.model_validate(_request(reason="  Winter bench \r\n "))
    assert parsed.reason == "Winter bench"
    assert MoveRequest.model_validate(_request(reason="   ")).reason is None
    with pytest.raises(ValidationError):
        MoveRequest.model_validate(_request(occurred_on=None))
    payload = _request()
    del payload["occurred_on"]
    with pytest.raises(ValidationError):
        MoveRequest.model_validate(payload)


@pytest.mark.parametrize(
    "changes",
    [
        {"reason": "x" * 2001},
        {"reason": "bad\x00value"},
        {"targets": []},
        {"targets": [{"kind": "harvest", "id": str(uuid7()), "expected_updated_at": NOW}]},
        {"occurred_on": {"precision": "day", "year": 2026, "month": 2, "day": 30}},
        {"extra": True},
    ],
)
def test_move_request_rejects_malformed(changes: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        MoveRequest.model_validate(_request(**changes))


def test_duplicate_targets_rejected() -> None:
    row = {"kind": "seed_lot", "id": str(uuid7())}
    with pytest.raises(ValidationError, match="duplicate_reference"):
        MovePreviewRequest.model_validate({"targets": [row, row], "to_location_id": str(uuid7())})


def test_material_move_skips_unchanged_and_cleared_locations() -> None:
    database = MagicMock()
    same = uuid7()
    common: dict[str, Any] = {"kind": "seed_lot", "record_id": uuid7(), "reason": None}
    assert (
        record_material_move(
            database, from_location_id=same, to_location_id=same, occurred_on=today(), **common
        )
        is None
    )
    assert (
        record_material_move(
            database, from_location_id=same, to_location_id=None, occurred_on=today(), **common
        )
        is None
    )
    database.add.assert_not_called()
    row = record_material_move(
        database, from_location_id=None, to_location_id=same, occurred_on=today(), **common
    )
    assert isinstance(row, MaterialMovement)
    assert row.occurred_on_precision == "day"
    database.add.assert_called_once_with(row)


def test_edit_move_respects_correction_flag() -> None:
    database = MagicMock()
    args: dict[str, Any] = {
        "kind": "sowing",
        "record_id": uuid7(),
        "from_location_id": uuid7(),
        "to_location_id": uuid7(),
    }
    record_edit_move(database, correction=True, **args)
    database.add.assert_not_called()
    record_edit_move(database, correction=False, **args)
    added = database.add.call_args.args[0]
    assert added.reason == EDITED_REASON
    assert added.sowing_id == args["record_id"]


def test_move_from_seen_evaluates_each_record_and_applies_valid_moves(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    loc_a, loc_b, loc_c = uuid7(), uuid7(), uuid7()
    target = Location(id=loc_b, name="Greenhouse", supports_plants=True, supports_seed_lots=True)
    other = Location(id=loc_c, name="Balcony", supports_plants=True, supports_seed_lots=True)
    day = PartialDate.model_validate({"precision": "day", "year": 2026, "month": 12, "day": 15})
    p_move, s_move, p_same, p_third, p_dead, p_gone = (uuid7() for _ in range(6))

    records = {
        ("plant", p_move): (
            SimpleNamespace(id=p_move, location_id=loc_a, lifecycle="active"),
            "P1",
        ),
        ("seed_lot", s_move): (
            SimpleNamespace(id=s_move, location_id=loc_a, lifecycle="active"),
            "S1",
        ),
        ("plant", p_same): (
            SimpleNamespace(id=p_same, location_id=loc_b, lifecycle="active"),
            "P2",
        ),
        ("plant", p_third): (
            SimpleNamespace(id=p_third, location_id=loc_c, lifecycle="active"),
            "P3",
        ),
        ("plant", p_dead): (SimpleNamespace(id=p_dead, location_id=loc_a, lifecycle="dead"), "P4"),
    }
    database = MagicMock()
    database.get.return_value = target
    monkeypatch.setattr(move_service, "lock_lineage_writes", lambda _db: None)
    monkeypatch.setattr(move_service, "_records", lambda _db, _refs, *, lock: records)
    monkeypatch.setattr(move_service, "list_locations", lambda _db: [target, other])
    monkeypatch.setattr(move_service, "display_path", lambda loc, _all: loc.name)

    event_id = uuid7()
    applied: list[str] = []

    def fake_apply(_db: object, **kwargs: Any) -> object:
        applied.append(kwargs["kind"])
        return SimpleNamespace(id=event_id) if kwargs["kind"] == "plant" else None

    monkeypatch.setattr(move_service, "_apply_record_move", fake_apply)

    result = move_service.move_from_seen(
        database,
        [
            ("plant", p_move, loc_a),
            ("seed_lot", s_move, loc_a),
            ("plant", p_same, loc_a),
            ("plant", p_third, loc_a),
            ("plant", p_dead, loc_a),
            ("plant", p_gone, loc_a),
        ],
        loc_b,
        occurred_on=day,
        reason="Winter",
    )
    assert result.batch_id is not None
    assert result.event_ids == [event_id]
    assert applied == ["plant", "seed_lot"]
    assert [(row.status, row.current_location) for row in result.rows] == [
        ("moved", "Greenhouse"),
        ("moved", "Greenhouse"),
        ("already_there", "Greenhouse"),
        ("location_changed", "Balcony"),
        ("inactive", None),
        ("missing", None),
    ]

    # When nothing is movable, returns batch_id=None and applies nothing.
    applied.clear()
    no_move = move_service.move_from_seen(
        database, [("plant", p_third, loc_a)], loc_b, occurred_on=day, reason=None
    )
    assert (no_move.batch_id, no_move.event_ids, applied) == (None, [], [])

    # Incompatible destination scope refuses the whole move.
    target.supports_seed_lots = False
    with pytest.raises(move_service.MoveConflictError) as scope_err:
        move_service.move_from_seen(
            database, [("seed_lot", s_move, loc_a)], loc_b, occurred_on=day, reason=None
        )
    assert scope_err.value.code == "location_scope_not_supported"

    # Deleted destination raises MoveNotFoundError.
    database.get.return_value = None
    with pytest.raises(move_service.MoveNotFoundError) as gone_err:
        move_service.move_from_seen(
            database, [("plant", p_move, loc_a)], loc_b, occurred_on=day, reason=None
        )
    assert gone_err.value.code == "target_location_gone"
