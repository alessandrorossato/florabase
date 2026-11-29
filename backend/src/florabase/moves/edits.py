"""History rows for location changes that arrive through ordinary record edits (MOVE-001).

Kept apart from ``moves.service`` so material services can import it without a cycle.
"""

from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy.orm import Session

from florabase.events.model import EventKind
from florabase.events.schemas import EventCreate
from florabase.events.service import create_event
from florabase.moves.model import MaterialMovement
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import PartialDatePrecision
from florabase.seed_lots.schemas import PartialDate

MaterialKind = Literal["seed_lot", "sowing", "harvest_inventory", "vegetative_lot"]
EDITED_REASON = "Edited"
HISTORICAL_LIFECYCLES = frozenset({"reintegrated", "reversed"})


def today() -> PartialDate:
    """The server's UTC calendar day: Edited moves and undated legacy bulk moves use it.

    Clients date their own moves (the Move dialog sends the device's day), so this only dates
    moves the user did not date, and can differ from the local day near midnight.
    """
    now = datetime.now(UTC).date()
    return PartialDate(
        precision=PartialDatePrecision.DAY, year=now.year, month=now.month, day=now.day
    )


def record_material_move(
    database: Session,
    *,
    kind: MaterialKind,
    record_id: UUID,
    from_location_id: UUID | None,
    to_location_id: UUID | None,
    occurred_on: PartialDate,
    reason: str | None,
    batch_id: UUID | None = None,
    actor_user_id: UUID | None = None,
) -> MaterialMovement | None:
    """Append one movement row; a clear or an unchanged location records nothing."""
    if to_location_id is None or from_location_id == to_location_id:
        return None
    row = MaterialMovement(
        **{f"{kind}_id": record_id},
        from_location_id=from_location_id,
        to_location_id=to_location_id,
        occurred_on_precision=occurred_on.precision.value,
        occurred_on_year=occurred_on.year,
        occurred_on_month=occurred_on.month,
        occurred_on_day=occurred_on.day,
        reason=reason,
        batch_id=batch_id,
        created_by_user_id=actor_user_id,
    )
    database.add(row)
    return row


def record_edit_move(
    database: Session,
    *,
    kind: MaterialKind,
    record_id: UUID,
    from_location_id: UUID | None,
    to_location_id: UUID | None,
    correction: bool,
    actor_user_id: UUID | None = None,
) -> None:
    """A PUT location change is a dated move unless the caller asked for a plain correction."""
    if correction:
        return
    record_material_move(
        database,
        kind=kind,
        record_id=record_id,
        from_location_id=from_location_id,
        to_location_id=to_location_id,
        occurred_on=today(),
        reason=EDITED_REASON,
        actor_user_id=actor_user_id,
    )
    database.flush()


def record_plant_edit_move(
    database: Session,
    target: Plant | PlantGroup,
    *,
    previous_location_id: UUID | None,
    correction: bool,
) -> None:
    """Write the same ``movement`` Event a Journal entry would, after the PUT has been applied.

    Historical (reversed/reintegrated) records cannot receive current-state Events, so their
    location edits stay corrections.
    """
    destination = target.location_id
    if (
        correction
        or destination is None
        or destination == previous_location_id
        or target.lifecycle in HISTORICAL_LIFECYCLES
    ):
        return
    database.flush()
    create_event(
        database,
        "plant" if isinstance(target, Plant) else "plant_group",
        target.id,
        EventCreate(
            kind=EventKind.MOVEMENT,
            destination_location_id=destination,
            occurred_on=today(),
            notes=EDITED_REASON,
        ),
    )


def keep_omitted_location[P: BaseModel](payload: P, current_location_id: UUID | None) -> P:
    """An edit that leaves `location_id` out keeps the locked current Location.

    Edit forms send a Location only when correcting it; otherwise a record moved elsewhere while
    the form was open would be moved back and recorded as a false Edited move.
    """
    if "location_id" in payload.model_fields_set:
        return payload
    return payload.model_copy(update={"location_id": current_location_id})
