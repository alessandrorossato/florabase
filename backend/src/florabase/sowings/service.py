from dataclasses import dataclass
from datetime import UTC, datetime
from datetime import date as calendar_date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import case, desc, func, select
from sqlalchemy.orm import Session
from sqlalchemy.sql import Select

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import BotanicalIdentityResponse
from florabase.lineage.service import (
    LineageCycleError,
    lock_lineage_writes,
    validate_source_assignment,
)
from florabase.locations.model import Location
from florabase.locations.schemas import LocationUsageScope
from florabase.locations.service import (
    LocationIntegrityError,
    LocationNotFoundError,
    display_path,
    list_locations,
    require_location_for_scope,
    validate_location_scope,
)
from florabase.moves.edits import keep_omitted_location, record_edit_move
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import PartialDate
from florabase.sowings.model import GerminationObservation, Sowing
from florabase.sowings.schemas import (
    SowingCreate,
    SowingLocationSummary,
    SowingQuantity,
    SowingResponse,
    SowingSeedLotSummary,
    SowingUpdate,
)


@dataclass(frozen=True)
class SowingReferenceNotFoundError(Exception):
    code: str
    message: str


@dataclass(frozen=True)
class SowingDomainConflictError(Exception):
    code: str
    message: str


@dataclass(frozen=True)
class SowingProjection:
    sowing: Sowing
    seed_lot: SeedLot
    botanical_identity: BotanicalIdentity
    location: Location | None


def _require_references(
    database: Session, payload: SowingCreate | SowingUpdate, *, allow_historical: bool = False
) -> tuple[SeedLot, Location | None]:
    seed_lot = database.get(SeedLot, payload.seed_lot_id)
    if seed_lot is None:
        raise SowingReferenceNotFoundError("seed_lot_not_found", "SeedLot not found")
    if seed_lot.lifecycle == "reversed" and not allow_historical:
        raise SowingDomainConflictError(
            "seed_lot_reversed", "A reversed Seed lot cannot create new Sowings"
        )
    try:
        location = require_location_for_scope(
            database, payload.location_id, LocationUsageScope.SOWINGS
        )
    except LocationNotFoundError as error:
        raise SowingReferenceNotFoundError("location_not_found", "Location not found") from error
    except LocationIntegrityError as error:
        raise SowingDomainConflictError(error.code, error.message) from error
    return seed_lot, location


def _write_values(payload: SowingCreate | SowingUpdate) -> dict[str, object]:
    date = payload.sowing_date
    quantity = payload.quantity
    return {
        "seed_lot_id": payload.seed_lot_id,
        "label": payload.label,
        "sowing_date_precision": date.precision.value if date else None,
        "sowing_date_year": date.year if date else None,
        "sowing_date_month": date.month if date else None,
        "sowing_date_day": date.day if date else None,
        "quantity_kind": quantity.kind.value if quantity else None,
        "quantity_value": quantity.value if quantity else None,
        "quantity_unit": quantity.unit.value if quantity and quantity.unit else None,
        "quantity_is_approximate": quantity.is_approximate if quantity else None,
        "germinated_count": payload.germinated_count,
        "location_id": payload.location_id,
        "substrate": payload.substrate,
        "method_container": payload.method_container,
        "pretreatment": payload.pretreatment,
        "temperature_min_c": payload.temperature_min_c,
        "temperature_max_c": payload.temperature_max_c,
        "environment": payload.environment,
        "lifecycle": payload.lifecycle.value,
        "notes": payload.notes,
    }


def create_sowing(database: Session, payload: SowingCreate) -> Sowing:
    lock_lineage_writes(database)
    _require_references(database, payload)
    sowing = Sowing(**_write_values(payload))
    database.add(sowing)
    database.flush()
    return sowing


def assign_location(sowing: Sowing, location: Location | None) -> None:
    """Assign a scope-validated Location without altering origin, quantity or lifecycle."""
    if location is not None:
        validate_location_scope(location, LocationUsageScope.SOWINGS)
    sowing.location_id = location.id if location else None
    sowing.updated_at = datetime.now(UTC)


def update_sowing(
    database: Session,
    sowing: Sowing,
    payload: SowingUpdate,
    *,
    actor_user_id: UUID | None = None,
) -> Sowing:
    lock_lineage_writes(database)
    database.refresh(sowing, with_for_update=True)
    payload = keep_omitted_location(payload, sowing.location_id)
    if (sowing.lifecycle == "reversed") != (payload.lifecycle.value == "reversed"):
        raise SowingDomainConflictError(
            "reversed_lifecycle_immutable",
            "Reversed lifecycle is assigned only by reversal and cannot be changed",
        )
    if sowing.lifecycle == "reversed" and payload.seed_lot_id != sowing.seed_lot_id:
        raise SowingDomainConflictError(
            "reversed_origin_immutable", "Historical propagation origin cannot be changed"
        )
    observations = list(
        database.scalars(
            select(GerminationObservation).where(GerminationObservation.sowing_id == sowing.id)
        )
    )
    if observations:
        date = payload.sowing_date
        if date is not None and date.precision.value == "day":
            assert date.month is not None
            assert date.day is not None
            sown_on = calendar_date(date.year, date.month, date.day)
            if any(item.observed_on < sown_on for item in observations):
                raise SowingDomainConflictError(
                    "sowing_after_observation",
                    "Exact Sowing date cannot be later than a recorded observation",
                )
        quantity = payload.quantity
        if (
            quantity is not None
            and quantity.kind.value == "seed_count"
            and not quantity.is_approximate
            and sum(item.newly_germinated_count for item in observations) > quantity.value
        ):
            raise SowingDomainConflictError(
                "observations_exceed_seeds",
                "Observed germinations exceed the new exact seed count sown",
            )
    _, location = _require_references(
        database,
        payload,
        allow_historical=sowing.lifecycle == "reversed"
        and payload.seed_lot_id == sowing.seed_lot_id,
    )
    try:
        validate_source_assignment(
            database, ("sowing", sowing.id), ("seed_lot", payload.seed_lot_id)
        )
    except LineageCycleError as error:
        raise SowingDomainConflictError(error.code, error.message) from error
    previous_location_id = sowing.location_id
    for field, value in _write_values(payload).items():
        if field != "location_id":
            setattr(sowing, field, value)
    assign_location(sowing, location)
    database.flush()
    record_edit_move(
        database,
        kind="sowing",
        record_id=sowing.id,
        from_location_id=previous_location_id,
        to_location_id=sowing.location_id,
        correction=payload.location_correction,
        actor_user_id=actor_user_id,
    )
    return sowing


def _projection_statement() -> Select[tuple[Sowing, SeedLot, BotanicalIdentity, Location]]:
    return (
        select(Sowing, SeedLot, BotanicalIdentity, Location)
        .join(SeedLot, SeedLot.id == Sowing.seed_lot_id)
        .join(BotanicalIdentity, BotanicalIdentity.id == SeedLot.botanical_identity_id)
        .outerjoin(Location, Location.id == Sowing.location_id)
    )


def get_sowing(database: Session, sowing_id: UUID) -> SowingProjection | None:
    row = database.execute(_projection_statement().where(Sowing.id == sowing_id)).one_or_none()
    return SowingProjection(*row) if row is not None else None


def list_sowings(
    database: Session,
    botanical_identity_id: UUID | None = None,
    *,
    seed_lot_id: UUID | None = None,
) -> list[SowingProjection]:
    statement = _projection_statement()
    if seed_lot_id is not None:
        statement = statement.where(Sowing.seed_lot_id == seed_lot_id)
    if botanical_identity_id is not None:
        statement = statement.where(SeedLot.botanical_identity_id == botanical_identity_id)
    statement = statement.order_by(
        case((Sowing.lifecycle == "active", 0), else_=1),
        case((Sowing.sowing_date_precision.is_not(None), 0), else_=1),
        desc(Sowing.sowing_date_year).nulls_last(),
        desc(Sowing.sowing_date_month).nulls_last(),
        desc(Sowing.sowing_date_day).nulls_last(),
        case(
            (Sowing.sowing_date_precision == "day", 0),
            (Sowing.sowing_date_precision == "month", 1),
            (Sowing.sowing_date_precision == "year", 2),
            else_=3,
        ),
        func.lower(Sowing.label).nulls_last(),
        Sowing.id,
    )
    return [SowingProjection(*row) for row in database.execute(statement)]


def _partial_date(sowing: Sowing) -> PartialDate | None:
    if sowing.sowing_date_precision is None:
        return None
    return PartialDate(
        precision=sowing.sowing_date_precision,
        year=sowing.sowing_date_year,
        month=sowing.sowing_date_month,
        day=sowing.sowing_date_day,
    )


def _quantity(sowing: Sowing) -> SowingQuantity | None:
    if sowing.quantity_kind is None:
        return None
    assert isinstance(sowing.quantity_value, Decimal)
    assert sowing.quantity_is_approximate is not None
    return SowingQuantity(
        kind=sowing.quantity_kind,
        value=sowing.quantity_value,
        unit=sowing.quantity_unit,
        is_approximate=sowing.quantity_is_approximate,
    )


def responses(database: Session, projections: list[SowingProjection]) -> list[SowingResponse]:
    locations = (
        {location.id: location for location in list_locations(database)}
        if any(item.location for item in projections)
        else {}
    )
    result: list[SowingResponse] = []
    for item in projections:
        sowing = item.sowing
        botanical = BotanicalIdentityResponse.from_model(item.botanical_identity)
        result.append(
            SowingResponse(
                id=sowing.id,
                seed_lot_id=sowing.seed_lot_id,
                seed_lot=SowingSeedLotSummary(
                    id=item.seed_lot.id,
                    label=item.seed_lot.label,
                    lifecycle=item.seed_lot.lifecycle,
                    botanical_identity_id=item.seed_lot.botanical_identity_id,
                    botanical_identity_display_label=botanical.display_label,
                ),
                label=sowing.label,
                sowing_date=_partial_date(sowing),
                quantity=_quantity(sowing),
                germinated_count=sowing.germinated_count,
                location_id=sowing.location_id,
                location=(
                    SowingLocationSummary(
                        id=item.location.id,
                        display_path=display_path(item.location, locations),
                    )
                    if item.location
                    else None
                ),
                substrate=sowing.substrate,
                method_container=sowing.method_container,
                pretreatment=sowing.pretreatment,
                temperature_min_c=sowing.temperature_min_c,
                temperature_max_c=sowing.temperature_max_c,
                environment=sowing.environment,
                lifecycle=sowing.lifecycle,
                notes=sowing.notes,
                created_at=sowing.created_at,
                updated_at=sowing.updated_at,
            )
        )
    return result
