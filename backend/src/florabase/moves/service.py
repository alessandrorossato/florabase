"""One Move for every material record: single record, bulk selection and QR scan (MOVE-001)."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal, cast
from uuid import UUID, uuid7

from sqlalchemy import Select, case, desc, func, select, text
from sqlalchemy.orm import Session

from florabase.auth.model import User
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.bulk.schemas import BulkKind, BulkLocationPreview, BulkLocationRow, BulkReference
from florabase.cuttings.model import VegetativeLot
from florabase.events.model import Event, EventKind
from florabase.events.schemas import EventCreate
from florabase.events.service import create_event
from florabase.harvests.inventory_model import HarvestMaterialInventory as Inventory
from florabase.harvests.inventory_service import assign_location as assign_inventory_location
from florabase.harvests.model import Harvest, HarvestItem
from florabase.lineage.service import lock_lineage_writes
from florabase.locations.model import Location
from florabase.locations.schemas import LocationUsageScope
from florabase.locations.service import (
    LocationIntegrityError,
    display_path,
    list_locations,
    validate_location_scope,
)
from florabase.moves.edits import MaterialKind, record_material_move, today
from florabase.moves.model import MaterialMovement
from florabase.moves.schemas import (
    MoveHistoryEntry,
    MoveHistoryResponse,
    MoveKind,
    MoveResult,
    MoveTargetResult,
)
from florabase.plants.model import Plant, PlantGroup
from florabase.plants.schemas import LocationSummary
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import PartialDate
from florabase.seed_lots.service import assign_location as assign_seed_location
from florabase.sowings.model import Sowing
from florabase.sowings.service import assign_location as assign_sowing_location

Record = SeedLot | Sowing | Plant | PlantGroup | Inventory | VegetativeLot
RecordModel = (
    type[SeedLot]
    | type[Sowing]
    | type[Plant]
    | type[PlantGroup]
    | type[Inventory]
    | type[VegetativeLot]
)
MODELS: dict[BulkKind, RecordModel] = {
    "seed_lot": SeedLot,
    "sowing": Sowing,
    "plant": Plant,
    "plant_group": PlantGroup,
    "harvest_inventory": Inventory,
    "vegetative_lot": VegetativeLot,
}
SCOPES: dict[BulkKind, LocationUsageScope] = {
    "seed_lot": LocationUsageScope.SEED_LOTS,
    "sowing": LocationUsageScope.SOWINGS,
    "plant": LocationUsageScope.PLANTS,
    "plant_group": LocationUsageScope.PLANTS,
    "harvest_inventory": LocationUsageScope.HARVEST_INVENTORY,
    "vegetative_lot": LocationUsageScope.VEGETATIVE_LOTS,
}
NOUNS: dict[BulkKind, str] = {
    "seed_lot": "Seed lot",
    "sowing": "Sowing",
    "plant": "Plant",
    "plant_group": "Plant group",
    "harvest_inventory": "Stored material",
    "vegetative_lot": "Cuttings lot",
}
MATERIAL_COLUMNS: dict[MaterialKind, Any] = {
    "seed_lot": MaterialMovement.seed_lot_id,
    "sowing": MaterialMovement.sowing_id,
    "harvest_inventory": MaterialMovement.harvest_inventory_id,
    "vegetative_lot": MaterialMovement.vegetative_lot_id,
}
STARTED_KEY = "movement_history_started_at"


@dataclass(eq=False)
class MoveConflictError(Exception):
    code: str
    message: str
    rows: tuple[BulkLocationRow, ...] = ()


@dataclass(eq=False)
class MoveNotFoundError(Exception):
    code: str
    message: str


OfflineMoveStatus = Literal["moved", "already_there", "location_changed", "missing", "inactive"]


@dataclass(frozen=True)
class OfflineMoveRow:
    kind: BulkKind
    id: UUID
    label: str
    status: OfflineMoveStatus
    current_location_id: UUID | None
    current_location: str | None


@dataclass(frozen=True)
class OfflineMoveResult:
    batch_id: UUID | None
    event_ids: list[UUID]
    rows: list[OfflineMoveRow]


@dataclass(frozen=True)
class _Preview:
    preview: BulkLocationPreview
    records: dict[tuple[BulkKind, UUID], tuple[Record, str]]
    target: Location
    paths: dict[UUID, str]


def _records(
    database: Session, references: list[BulkReference], *, lock: bool
) -> dict[tuple[BulkKind, UUID], tuple[Record, str]]:
    result: dict[tuple[BulkKind, UUID], tuple[Record, str]] = {}
    # Inventory always locks its Harvest owner before the inventory rows, like normal correction.
    inventory_ids = [row.id for row in references if row.kind == "harvest_inventory"]
    if lock and inventory_ids:
        list(
            database.scalars(
                select(Harvest)
                .where(
                    Harvest.id.in_(
                        select(Inventory.harvest_id).where(Inventory.id.in_(inventory_ids))
                    )
                )
                .order_by(Harvest.id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        )
    for kind, model in MODELS.items():
        ids = [row.id for row in references if row.kind == kind]
        if not ids:
            continue
        statement: Select[Any]
        if model is Inventory:
            statement = (
                select(Inventory, func.coalesce(HarvestItem.description, Harvest.label))
                .join(HarvestItem, HarvestItem.id == Inventory.harvest_item_id)
                .join(Harvest, Harvest.id == Inventory.harvest_id)
                .where(Inventory.id.in_(ids))
            )
        elif model is Sowing:
            statement = (
                select(Sowing, BotanicalIdentity.scientific_name)
                .join(SeedLot, SeedLot.id == Sowing.seed_lot_id)
                .join(BotanicalIdentity, BotanicalIdentity.id == SeedLot.botanical_identity_id)
                .where(Sowing.id.in_(ids))
            )
        else:
            statement = (
                select(model, BotanicalIdentity.scientific_name)
                .join(
                    BotanicalIdentity,
                    BotanicalIdentity.id
                    == cast(
                        type[SeedLot] | type[Plant] | type[PlantGroup] | type[VegetativeLot], model
                    ).botanical_identity_id,
                )
                .where(model.id.in_(ids))
            )
        statement = statement.order_by(model.id).execution_options(populate_existing=True)
        if lock:
            statement = statement.with_for_update(of=model)
        for row, context in database.execute(statement):
            record = cast(Record, row)
            if isinstance(record, Inventory):
                label = (
                    f"Stored {record.material_kind.replace('_', ' ')} · "
                    f"{context or 'Unlabelled harvest item'}"
                )
            elif isinstance(record, VegetativeLot):
                label = f"{record.label or NOUNS[kind]} · {context}"
            else:
                label = f"{record.label or kind.replace('_', ' ').title()} · {context}"
            result[kind, record.id] = record, label
    return result


def _is_active(record: Record) -> bool:
    return (record.state if isinstance(record, Inventory) else record.lifecycle) == "active"


def _preview(
    database: Session,
    references: list[BulkReference],
    target_id: UUID,
    *,
    lock: bool = False,
) -> _Preview:
    if lock:
        lock_lineage_writes(database)
    records = _records(database, references, lock=lock)
    target = database.get(Location, target_id, with_for_update=lock, populate_existing=True)
    if target is None:
        raise MoveConflictError(
            "target_location_not_found", "The target Location no longer exists."
        )
    locations = list_locations(database)
    paths = {row.id: display_path(row, locations) for row in locations}
    rows: list[BulkLocationRow] = []
    for ref in references:
        found = records.get((ref.kind, ref.id))
        record, label = found if found else (None, f"{ref.kind.replace('_', ' ')} · {ref.id}")
        code = message = None
        if record is None:
            code, message = "record_not_found", "Selected record no longer exists in this domain."
        elif not _is_active(record):
            code, message = "record_not_active", "Only current active records can be moved."
        else:
            try:
                validate_location_scope(target, SCOPES[ref.kind])
            except LocationIntegrityError as error:
                code, message = error.code, error.message
        rows.append(
            BulkLocationRow(
                kind=ref.kind,
                id=ref.id,
                label=label,
                current_location_id=record.location_id if record else None,
                current_location=paths.get(record.location_id)
                if record and record.location_id
                else None,
                updated_at=record.updated_at if record else None,
                status="conflict"
                if code
                else "unchanged"
                if record and record.location_id == target_id
                else "move",
                code=code,
                message=message,
            )
        )
    moves = sum(row.status == "move" for row in rows)
    return _Preview(
        BulkLocationPreview(
            target_location_id=target.id,
            target_location=paths[target.id],
            target_updated_at=target.updated_at,
            selected_count=len(rows),
            move_count=moves,
            unchanged_count=sum(row.status == "unchanged" for row in rows),
            can_apply=moves > 0 and all(row.status != "conflict" for row in rows),
            rows=rows,
        ),
        records,
        target,
        paths,
    )


def preview(
    database: Session, references: list[BulkReference], to_location_id: UUID
) -> BulkLocationPreview:
    return _preview(database, references, to_location_id).preview


def _apply_record_move(
    database: Session,
    *,
    kind: BulkKind,
    record: Record,
    target: Location,
    occurred_on: PartialDate | None,
    material_date: PartialDate,
    reason: str | None,
    batch_id: UUID,
    actor_user_id: UUID | None,
) -> Event | None:
    previous = record.location_id
    if isinstance(record, (Plant, PlantGroup)):
        return create_event(
            database,
            "plant" if isinstance(record, Plant) else "plant_group",
            record.id,
            EventCreate(
                kind=EventKind.MOVEMENT,
                destination_location_id=target.id,
                occurred_on=occurred_on,
                notes=reason,
            ),
        )
    if isinstance(record, SeedLot):
        assign_seed_location(record, target)
    elif isinstance(record, Sowing):
        assign_sowing_location(record, target)
    elif isinstance(record, Inventory):
        assign_inventory_location(record, target)
    else:
        validate_location_scope(target, LocationUsageScope.VEGETATIVE_LOTS)
        record.location_id = target.id
        record.updated_at = datetime.now(UTC)
    record_material_move(
        database,
        kind=cast(MaterialKind, kind),
        record_id=record.id,
        from_location_id=previous,
        to_location_id=target.id,
        occurred_on=material_date,
        reason=reason,
        batch_id=batch_id,
        actor_user_id=actor_user_id,
    )
    return None


def move(
    database: Session,
    targets: list[tuple[BulkKind, UUID, datetime]],
    to_location_id: UUID,
    *,
    occurred_on: PartialDate | None,
    reason: str | None,
    actor_user_id: UUID | None = None,
    expected_target_updated_at: datetime | None = None,
) -> MoveResult:
    """Move every target atomically; any conflict or stale version moves nothing.

    ``occurred_on`` None keeps Plant/PlantGroup Events undated (bulk compatibility); material
    history rows are always dated, so they fall back to today.
    """
    references = [BulkReference(kind=kind, id=record_id) for kind, record_id, _ in targets]
    # Lock and re-read every selected record before any domain mutation.
    state = _preview(database, references, to_location_id, lock=True)
    result, records, target = state.preview, state.records, state.target
    conflicts = tuple(row for row in result.rows if row.status == "conflict")
    if conflicts:
        raise MoveConflictError(
            "selection_conflict", "No records moved. Review the selection again.", conflicts
        )
    expected = {(kind, record_id): version for kind, record_id, version in targets}
    stale = tuple(row for row in result.rows if row.updated_at != expected[row.kind, row.id])
    if stale or (
        expected_target_updated_at is not None and target.updated_at != expected_target_updated_at
    ):
        raise MoveConflictError(
            "stale_preview", "No records moved. Records or target changed; preview again.", stale
        )
    if not result.move_count:
        raise MoveConflictError(
            "all_unchanged", "All selected records are already at this Location."
        )
    batch_id = uuid7()
    material_date = occurred_on or today()
    moved: list[tuple[BulkLocationRow, Record]] = []
    for row in result.rows:
        record = records[row.kind, row.id][0]
        if row.status == "unchanged":
            moved.append((row, record))
            continue
        _apply_record_move(
            database,
            kind=row.kind,
            record=record,
            target=target,
            occurred_on=occurred_on,
            material_date=material_date,
            reason=reason,
            batch_id=batch_id,
            actor_user_id=actor_user_id,
        )
        moved.append((row, record))
    database.flush()
    to_summary = LocationSummary(id=target.id, display_path=state.paths[target.id])
    return MoveResult(
        batch_id=batch_id,
        moved_count=result.move_count,
        unchanged_count=result.unchanged_count,
        results=[
            MoveTargetResult(
                kind=row.kind,
                id=row.id,
                label=row.label,
                status="unchanged" if row.status == "unchanged" else "moved",
                from_location=LocationSummary(
                    id=row.current_location_id, display_path=state.paths[row.current_location_id]
                )
                if row.current_location_id
                else None,
                to_location=to_summary,
                updated_at=record.updated_at,
            )
            for row, record in moved
        ],
    )


def move_from_seen(
    database: Session,
    targets: list[tuple[BulkKind, UUID, UUID | None]],
    to_location_id: UUID,
    *,
    occurred_on: PartialDate,
    reason: str | None,
    actor_user_id: UUID | None = None,
) -> OfflineMoveResult:
    """Move each record whose place still matches what the device showed (OFFLINE-ACTIONS-002)."""
    lock_lineage_writes(database)
    references = [BulkReference(kind=kind, id=record_id) for kind, record_id, _ in targets]
    records = _records(database, references, lock=True)
    target = database.get(Location, to_location_id, with_for_update=True, populate_existing=True)
    if target is None:
        raise MoveNotFoundError("target_location_gone", "The destination location was deleted.")
    for kind in dict.fromkeys(row_kind for row_kind, _, _ in targets):
        try:
            validate_location_scope(target, SCOPES[kind])
        except LocationIntegrityError as error:
            raise MoveConflictError(error.code, error.message) from error

    locations = list_locations(database)
    paths = {row.id: display_path(row, locations) for row in locations}
    target_path = paths[target.id]

    plan: list[tuple[OfflineMoveRow, Record | None]] = []
    for kind, record_id, seen_location_id in targets:
        found = records.get((kind, record_id))
        record, label = found if found else (None, f"{kind.replace('_', ' ')} · {record_id}")
        if record is None:
            plan.append((OfflineMoveRow(kind, record_id, label, "missing", None, None), None))
            continue
        current_id = record.location_id
        current_path = paths.get(current_id) if current_id is not None else None
        if not _is_active(record):
            plan.append(
                (OfflineMoveRow(kind, record_id, label, "inactive", current_id, current_path), None)
            )
        elif current_id == target.id:
            plan.append(
                (
                    OfflineMoveRow(kind, record_id, label, "already_there", target.id, target_path),
                    None,
                )
            )
        elif current_id == seen_location_id:
            plan.append(
                (OfflineMoveRow(kind, record_id, label, "moved", target.id, target_path), record)
            )
        else:
            plan.append(
                (
                    OfflineMoveRow(
                        kind, record_id, label, "location_changed", current_id, current_path
                    ),
                    None,
                )
            )

    if not any(record is not None for _, record in plan):
        return OfflineMoveResult(batch_id=None, event_ids=[], rows=[row for row, _ in plan])

    batch_id = uuid7()
    event_ids: list[UUID] = []
    for row, record in plan:
        if record is None:
            continue
        event = _apply_record_move(
            database,
            kind=row.kind,
            record=record,
            target=target,
            occurred_on=occurred_on,
            material_date=occurred_on,
            reason=reason,
            batch_id=batch_id,
            actor_user_id=actor_user_id,
        )
        if event is not None:
            event_ids.append(event.id)
    database.flush()
    return OfflineMoveResult(batch_id=batch_id, event_ids=event_ids, rows=[row for row, _ in plan])


def _partial(
    precision: str | None, year: int | None, month: int | None, day: int | None
) -> PartialDate | None:
    if precision is None or year is None:
        return None
    return PartialDate.model_validate(
        {"precision": precision, "year": year, "month": month, "day": day}
    )


def _ordering(model: type[Event] | type[MaterialMovement]) -> tuple[Any, ...]:
    # Newest first, precision-aware like the Journal: dated rows before undated ones.
    return (
        case((model.occurred_on_precision.is_not(None), 0), else_=1),
        desc(model.occurred_on_year).nulls_last(),
        desc(model.occurred_on_month).nulls_last(),
        desc(model.occurred_on_day).nulls_last(),
        desc(model.created_at),
        desc(model.id),
    )


def recorded_since(database: Session) -> datetime | None:
    # app_metadata is unmodelled installation bookkeeping (migration-owned).
    value = database.scalar(
        text("SELECT value FROM app_metadata WHERE key = :key"), {"key": STARTED_KEY}
    )
    if value is None:
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def history(database: Session, kind: MoveKind, record_id: UUID) -> MoveHistoryResponse:
    if database.get(MODELS[kind], record_id) is None:
        raise MoveNotFoundError(f"{kind}_not_found", f"{NOUNS[kind]} not found")
    return histories(database, kind, [record_id])[record_id]


def histories(
    database: Session, kind: MoveKind, record_ids: Sequence[UUID]
) -> dict[UUID, MoveHistoryResponse]:
    """The movement history of several records of one kind."""
    locations = list_locations(database)
    paths = {row.id: display_path(row, locations) for row in locations}

    def summary(location_id: UUID | None) -> LocationSummary | None:
        if location_id is None:
            return None
        return LocationSummary(id=location_id, display_path=paths.get(location_id, ""))

    items: dict[UUID, list[MoveHistoryEntry]] = {record_id: [] for record_id in record_ids}
    if kind in {"plant", "plant_group"}:
        column = Event.plant_id if kind == "plant" else Event.plant_group_id
        events: dict[UUID, list[Event]] = {}
        for event in database.scalars(
            select(Event)
            .where(column.in_(record_ids), Event.kind == EventKind.MOVEMENT.value)
            .order_by(*_ordering(Event))
        ):
            target_id = event.plant_id if kind == "plant" else event.plant_group_id
            assert target_id is not None
            events.setdefault(target_id, []).append(event)
        for target_id, moved in events.items():
            for index, event in enumerate(moved):
                destination = event.destination_location_id
                assert destination is not None
                # Derived for display: the previous (older) movement's destination.
                older = moved[index + 1].destination_location_id if index + 1 < len(moved) else None
                to_location = summary(destination)
                assert to_location is not None
                items[target_id].append(
                    MoveHistoryEntry(
                        id=event.id,
                        source="event",
                        occurred_on=_partial(
                            event.occurred_on_precision,
                            event.occurred_on_year,
                            event.occurred_on_month,
                            event.occurred_on_day,
                        ),
                        from_location=summary(older),
                        to_location=to_location,
                        reason=event.notes,
                        created_at=event.created_at,
                        created_by=None,
                    )
                )
    else:
        column = MATERIAL_COLUMNS[kind]
        rows = database.execute(
            select(MaterialMovement, column, User.display_name, User.login_name)
            .outerjoin(User, User.id == MaterialMovement.created_by_user_id)
            .where(column.in_(record_ids))
            .order_by(*_ordering(MaterialMovement))
        ).all()
        for row, target_id, display_name, login_name in rows:
            to_location = summary(row.to_location_id)
            assert to_location is not None
            items[target_id].append(
                MoveHistoryEntry(
                    id=row.id,
                    source="movement",
                    occurred_on=_partial(
                        row.occurred_on_precision,
                        row.occurred_on_year,
                        row.occurred_on_month,
                        row.occurred_on_day,
                    ),
                    from_location=summary(row.from_location_id),
                    to_location=to_location,
                    reason=row.reason,
                    created_at=row.created_at,
                    created_by=display_name or login_name,
                )
            )
    # Plant and PlantGroup history is their movement Events, which predate MOVE-001.
    since = None if kind in {"plant", "plant_group"} else recorded_since(database)
    return {
        record_id: MoveHistoryResponse(items=found, recorded_since=since)
        for record_id, found in items.items()
    }
