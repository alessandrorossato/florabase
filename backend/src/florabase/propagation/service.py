from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from florabase.lineage.service import lock_lineage_writes
from florabase.plants.model import Plant, PlantGroup
from florabase.plants.schemas import PlantCreate, PlantGroupCreate, PlantGroupQuantity
from florabase.plants.service import create_plant, create_plant_group
from florabase.propagation.labels import expand_label_pattern
from florabase.propagation.schemas import (
    PartialSourceAdjustment,
    PlantFromSowingCreate,
    PlantGroupFromSowingCreate,
    PropagationPlantGroupSummary,
    PropagationPlantSummary,
    SeedLotSowingTransitionCreate,
    SowingPotOnCreate,
    SowingPropagationSummary,
)
from florabase.propagation.snapshots import propagation_snapshot
from florabase.reversals.model import OperationKind
from florabase.reversals.service import add_receipt, seed_quantity
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import SeedQuantity
from florabase.sowings.model import Sowing
from florabase.sowings.schemas import SowingCreate, SowingQuantity
from florabase.sowings.service import create_sowing


@dataclass(frozen=True)
class PropagationNotFoundError(Exception):
    code: str
    message: str


@dataclass(frozen=True)
class PropagationConflictError(Exception):
    code: str
    message: str


def _compatible(left: SeedQuantity, right: SeedQuantity | SowingQuantity) -> bool:
    return left.kind == right.kind and left.unit == right.unit


def _stored_quantity(seed_lot: SeedLot) -> SeedQuantity | None:
    if seed_lot.quantity_kind is None:
        return None
    assert isinstance(seed_lot.quantity_value, Decimal)
    assert seed_lot.quantity_is_approximate is not None
    return SeedQuantity(
        kind=seed_lot.quantity_kind,
        value=seed_lot.quantity_value,
        unit=seed_lot.quantity_unit,
        is_approximate=seed_lot.quantity_is_approximate,
    )


def _set_seed_lot_quantity(seed_lot: SeedLot, quantity: SeedQuantity | None) -> None:
    seed_lot.quantity_kind = quantity.kind.value if quantity else None
    seed_lot.quantity_value = quantity.value if quantity else None
    seed_lot.quantity_unit = quantity.unit.value if quantity and quantity.unit else None
    seed_lot.quantity_is_approximate = quantity.is_approximate if quantity else None


def _require_active_source(seed_lot: SeedLot) -> None:
    if seed_lot.lifecycle != "active":
        raise PropagationConflictError(
            "seed_lot_not_active", "Only an active SeedLot can be adjusted by propagation"
        )


def _apply_partial_adjustment(
    seed_lot: SeedLot,
    sowing: SowingCreate,
    adjustment: PartialSourceAdjustment,
) -> None:
    _require_active_source(seed_lot)
    source = _stored_quantity(seed_lot)
    used = sowing.quantity
    if source is None:
        if adjustment.resulting_quantity is not None:
            raise PropagationConflictError(
                "unknown_source_numeric_remainder",
                "An unknown SeedLot quantity must remain unknown after partial use",
            )
        return
    if used is None:
        raise PropagationConflictError(
            "partial_usage_quantity_required",
            "A numeric SeedLot quantity requires a Sowing quantity for partial use",
        )
    if not _compatible(source, used):
        raise PropagationConflictError(
            "incompatible_seed_quantities",
            "SeedLot and Sowing quantities must use the same dimension and unit",
        )
    if not source.is_approximate:
        if used.is_approximate:
            raise PropagationConflictError(
                "exact_source_requires_exact_usage",
                "An exact SeedLot can only be subtracted by an exact Sowing quantity",
            )
        if adjustment.resulting_quantity is not None:
            raise PropagationConflictError(
                "exact_remainder_is_derived",
                "The remainder of an exact SeedLot is calculated by Florabase",
            )
        remainder = source.value - used.value
        if remainder < 0:
            raise PropagationConflictError(
                "seed_lot_quantity_exceeded",
                "Sowing quantity exceeds the exact quantity available in the SeedLot",
            )
        _set_seed_lot_quantity(
            seed_lot,
            SeedQuantity(
                kind=source.kind,
                value=remainder,
                unit=source.unit,
                is_approximate=False,
            ),
        )
        if remainder == 0:
            seed_lot.lifecycle = "exhausted"
        return
    confirmed_remainder = adjustment.resulting_quantity
    if confirmed_remainder is None:
        raise PropagationConflictError(
            "approximate_remainder_required",
            "Partial use of an approximate SeedLot requires a confirmed approximate remainder",
        )
    if not confirmed_remainder.is_approximate or not _compatible(source, confirmed_remainder):
        raise PropagationConflictError(
            "invalid_approximate_remainder",
            "The confirmed remainder must stay approximate and use the source dimension and unit",
        )
    _set_seed_lot_quantity(seed_lot, confirmed_remainder)


def _validate_use_all(seed_lot: SeedLot, sowing: SowingCreate) -> SeedQuantity | None:
    _require_active_source(seed_lot)
    source = _stored_quantity(seed_lot)
    used = sowing.quantity
    if source is None or used is None:
        return source
    if not _compatible(source, used):
        raise PropagationConflictError(
            "incompatible_seed_quantities",
            "SeedLot and Sowing quantities must use the same dimension and unit",
        )
    if not source.is_approximate and not used.is_approximate and source.value != used.value:
        raise PropagationConflictError(
            "use_all_exact_quantity_mismatch",
            "An exact Sowing quantity must equal the exact source quantity when using all",
        )
    return source


def create_sowing_from_seed_lot(
    database: Session, seed_lot_id: UUID, payload: SeedLotSowingTransitionCreate
) -> tuple[Sowing, SeedLot]:
    lock_lineage_writes(database)
    seed_lot = database.scalar(
        select(SeedLot)
        .where(SeedLot.id == seed_lot_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if seed_lot is None:
        raise PropagationNotFoundError("seed_lot_not_found", "SeedLot not found")
    before_lifecycle = seed_lot.lifecycle
    before_quantity = seed_quantity(seed_lot)
    sowing_payload = SowingCreate(seed_lot_id=seed_lot.id, **payload.sowing.model_dump())
    adjustment = payload.source_adjustment
    if adjustment.mode == "partial":
        _apply_partial_adjustment(seed_lot, sowing_payload, adjustment)
    elif adjustment.mode == "use_all":
        source = _validate_use_all(seed_lot, sowing_payload)
        if source is not None and not source.is_approximate:
            _set_seed_lot_quantity(
                seed_lot,
                SeedQuantity(
                    kind=source.kind,
                    value=Decimal(0),
                    unit=source.unit,
                    is_approximate=False,
                ),
            )
        seed_lot.lifecycle = "exhausted"
    if adjustment.mode != "none":
        seed_lot.updated_at = datetime.now(UTC)
    sowing = create_sowing(database, sowing_payload)
    database.flush()
    add_receipt(
        database,
        kind=OperationKind.SEED_LOT_TO_SOWING,
        propagation_snapshot=propagation_snapshot(seed_lot, sowing),
        seed_lot_id=seed_lot.id,
        sowing_id=sowing.id,
        adjustment_mode=adjustment.mode,
        before_lifecycle=before_lifecycle,
        after_lifecycle=seed_lot.lifecycle,
        before_quantity=before_quantity,
        after_quantity=seed_quantity(seed_lot),
    )
    return sowing, seed_lot


def _lock_sowing(database: Session, sowing_id: UUID) -> Sowing:
    lock_lineage_writes(database)
    sowing = database.scalar(
        select(Sowing)
        .where(Sowing.id == sowing_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if sowing is None:
        raise PropagationNotFoundError("sowing_not_found", "Sowing not found")
    if sowing.lifecycle == "reversed":
        raise PropagationConflictError(
            "reversed_sowing_is_historical", "A reversed Sowing cannot create descendants"
        )
    return sowing


def create_plant_from_sowing(
    database: Session,
    sowing_id: UUID,
    payload: PlantFromSowingCreate,
    resulting_lifecycle: str,
    *,
    actor_user_id: UUID | None = None,
) -> tuple[Plant, Sowing]:
    sowing = _lock_sowing(database, sowing_id)
    before_lifecycle = sowing.lifecycle
    before_quantity = seed_quantity(sowing)
    plant = create_plant(
        database,
        PlantCreate(
            **payload.model_dump(),
            originating_sowing_id=sowing.id,
        ),
        actor_user_id=actor_user_id,
    )
    sowing.lifecycle = resulting_lifecycle
    sowing.updated_at = datetime.now(UTC)
    database.flush()
    add_receipt(
        database,
        kind=OperationKind.SOWING_TO_PLANT,
        propagation_snapshot=propagation_snapshot(sowing, plant),
        before_quantity=before_quantity,
        after_quantity=seed_quantity(sowing),
        sowing_id=sowing.id,
        plant_id=plant.id,
        before_lifecycle=before_lifecycle,
        after_lifecycle=sowing.lifecycle,
    )
    return plant, sowing


def create_plant_group_from_sowing(
    database: Session,
    sowing_id: UUID,
    payload: PlantGroupFromSowingCreate,
    resulting_lifecycle: str,
    *,
    actor_user_id: UUID | None = None,
) -> tuple[PlantGroup, Sowing]:
    sowing = _lock_sowing(database, sowing_id)
    before_lifecycle = sowing.lifecycle
    before_quantity = seed_quantity(sowing)
    plant_group = create_plant_group(
        database,
        PlantGroupCreate(
            **payload.model_dump(),
            originating_sowing_id=sowing.id,
        ),
        actor_user_id=actor_user_id,
    )
    sowing.lifecycle = resulting_lifecycle
    sowing.updated_at = datetime.now(UTC)
    database.flush()
    add_receipt(
        database,
        kind=OperationKind.SOWING_TO_PLANT_GROUP,
        propagation_snapshot=propagation_snapshot(sowing, plant_group),
        before_quantity=before_quantity,
        after_quantity=seed_quantity(sowing),
        sowing_id=sowing.id,
        plant_group_id=plant_group.id,
        before_lifecycle=before_lifecycle,
        after_lifecycle=sowing.lifecycle,
    )
    return plant_group, sowing


def propagation_summary(database: Session, sowing_id: UUID) -> SowingPropagationSummary:
    sowing = database.get(Sowing, sowing_id)
    if sowing is None:
        raise PropagationNotFoundError("sowing_not_found", "Sowing not found")
    return propagation_summaries(database, [sowing])[sowing_id]


def propagation_summaries(
    database: Session, sowings: Sequence[Sowing]
) -> dict[UUID, SowingPropagationSummary]:
    """What came out of several sowings."""
    groups: dict[UUID, list[PlantGroup]] = {sowing.id: [] for sowing in sowings}
    sowing_of_group: dict[UUID, UUID] = {}
    for group in database.scalars(
        select(PlantGroup)
        .where(PlantGroup.originating_sowing_id.in_(groups))
        .order_by(PlantGroup.id)
    ):
        assert group.originating_sowing_id is not None
        groups[group.originating_sowing_id].append(group)
        sowing_of_group[group.id] = group.originating_sowing_id
    plants: dict[UUID, list[Plant]] = {sowing.id: [] for sowing in sowings}
    for plant in database.scalars(
        select(Plant)
        .where(
            or_(
                Plant.originating_sowing_id.in_(groups),
                Plant.originating_plant_group_id.in_(sowing_of_group),
            )
        )
        .order_by(Plant.id)
    ):
        # A plant can name both its sowing and the group it was taken from.
        origins = {plant.originating_sowing_id}
        if plant.originating_plant_group_id is not None:
            origins.add(sowing_of_group.get(plant.originating_plant_group_id))
        for origin in origins:
            if origin in plants:
                plants[origin].append(plant)
    return {
        sowing.id: _sowing_summary(sowing, groups[sowing.id], plants[sowing.id])
        for sowing in sowings
    }


def _sowing_summary(
    sowing: Sowing, groups: list[PlantGroup], plants: list[Plant]
) -> SowingPropagationSummary:
    exact_group_individuals = sum(
        group.quantity_value or 0
        for group in groups
        if group.quantity_is_approximate is False and group.lifecycle != "reversed"
    )
    return SowingPropagationSummary(
        sowing_id=sowing.id,
        lifecycle=sowing.lifecycle,
        germinated_count=sowing.germinated_count,
        plants=[
            PropagationPlantSummary(
                id=plant.id,
                botanical_identity_id=plant.botanical_identity_id,
                label=plant.label,
                lifecycle=plant.lifecycle,
                originating_plant_group_id=plant.originating_plant_group_id,
            )
            for plant in plants
        ],
        plant_groups=[
            PropagationPlantGroupSummary(
                id=group.id,
                botanical_identity_id=group.botanical_identity_id,
                label=group.label,
                lifecycle=group.lifecycle,
                quantity=(
                    PlantGroupQuantity(
                        value=group.quantity_value,
                        is_approximate=group.quantity_is_approximate,
                    )
                    if group.quantity_value is not None
                    and group.quantity_is_approximate is not None
                    else None
                ),
            )
            for group in groups
        ],
        exact_descendant_count=sum(p.lifecycle not in {"reversed", "reintegrated"} for p in plants)
        + exact_group_individuals,
        approximate_plant_group_count=sum(
            group.quantity_is_approximate is True and group.lifecycle != "reversed"
            for group in groups
        ),
        unknown_plant_group_count=sum(
            group.quantity_value is None and group.lifecycle != "reversed" for group in groups
        ),
    )


def _timestamps_match(actual: datetime, expected: datetime) -> bool:
    actual_utc = actual.replace(tzinfo=UTC) if actual.tzinfo is None else actual.astimezone(UTC)
    expected_utc = (
        expected.replace(tzinfo=UTC) if expected.tzinfo is None else expected.astimezone(UTC)
    )
    return actual_utc == expected_utc


def create_plants_from_sowing_batch(
    database: Session,
    sowing_id: UUID,
    payload: SowingPotOnCreate,
    *,
    actor_user_id: UUID | None = None,
) -> tuple[list[Plant], Sowing]:
    sowing = _lock_sowing(database, sowing_id)
    if payload.expected_sowing_updated_at is not None and not _timestamps_match(
        sowing.updated_at, payload.expected_sowing_updated_at
    ):
        raise PropagationConflictError(
            "stale_preview",
            "The Sowing changed before confirmation. Refresh and review again.",
        )
    if sowing.lifecycle != "active":
        raise PropagationConflictError(
            "sowing_not_active",
            "Only an active Sowing can be potted on in a batch",
        )
    labels = expand_label_pattern(
        payload.label_pattern,
        count=payload.count,
        counter_start=payload.counter_start,
        counter_padding=payload.counter_padding,
    )
    created: list[Plant] = []
    with database.begin_nested():
        for index, label in enumerate(labels):
            is_last = index == len(labels) - 1
            step_lifecycle = (
                payload.resulting_sowing_lifecycle.value if is_last else sowing.lifecycle
            )
            plant, sowing = create_plant_from_sowing(
                database,
                sowing.id,
                PlantFromSowingCreate(
                    botanical_identity_id=payload.botanical_identity_id,
                    label=label,
                    collection_entry_date=payload.collection_entry_date,
                    location_id=payload.location_id,
                    notes=payload.notes,
                    lifecycle=payload.plant_lifecycle,
                ),
                step_lifecycle,
                actor_user_id=actor_user_id,
            )
            created.append(plant)
    return created, sowing
