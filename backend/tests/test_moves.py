"""MOVE-001 unit checks: request validation and edit-history rules."""

from datetime import UTC, datetime
from typing import Any
from unittest.mock import MagicMock
from uuid import uuid7

import pytest
from pydantic import ValidationError

from florabase.moves.edits import EDITED_REASON, record_edit_move, record_material_move, today
from florabase.moves.model import MaterialMovement
from florabase.moves.schemas import MovePreviewRequest, MoveRequest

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
