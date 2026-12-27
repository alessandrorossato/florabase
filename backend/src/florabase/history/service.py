"""One bounded SQL projection, with deduplication before global filtering/pagination."""

from datetime import date
from typing import Any
from typing import cast as typing_cast
from uuid import UUID

from sqlalchemy import (
    Date,
    Integer,
    Select,
    String,
    Text,
    Uuid,
    and_,
    case,
    cast,
    func,
    literal,
    null,
    or_,
    select,
    true,
    union_all,
)
from sqlalchemy.dialects.postgresql import JSONB, JSONPATH
from sqlalchemy.orm import Session, aliased

from florabase.attachments.model import Attachment, AttachmentState
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.collection_photos.model import LocalCollectionPhoto, MediaAsset
from florabase.collection_photos.primary import PrimaryTarget, primary_summaries
from florabase.collection_photos.schemas import PrimaryPhotoResponse
from florabase.cuttings.model import PropagationAttempt, RootingObservation, VegetativeLot
from florabase.events.model import Event
from florabase.harvests.conversion_model import HarvestSeedLotConversion as Conversion
from florabase.harvests.inventory_model import HarvestMaterialDisposition as Disposition
from florabase.harvests.inventory_model import HarvestMaterialInventory as Inventory
from florabase.harvests.model import Harvest, HarvestItem
from florabase.history.schemas import (
    HistoryCategory,
    HistoryEntry,
    HistoryEntryType,
    HistoryResponse,
    HistoryScope,
    HistorySubjectKind,
)
from florabase.locations.model import Location
from florabase.plants.model import Plant, PlantGroup
from florabase.reversals.model import OperationKind
from florabase.reversals.model import OperationReceipt as Receipt
from florabase.schedule.model import ScheduledActivity
from florabase.seed_lots.model import SeedLot
from florabase.sowings.model import GerminationObservation as Germination
from florabase.sowings.model import Sowing


def _label(record: Any, fallback: str, identity: Any = BotanicalIdentity) -> Any:
    return _display_label(record.label, fallback, identity)


def _identity_id(model: Any) -> Any:
    return model.botanical_identity_id


def _display_label(label: Any, fallback: str, identity: Any = BotanicalIdentity) -> Any:
    # Same priority as recordPresentation: explicit, common, cultivar, scientific.
    return func.coalesce(
        label,
        func.nullif(identity.common_name, ""),
        func.nullif(identity.cultivar_name, ""),
        identity.scientific_name,
        fallback,
    )


def _ref(kind: Any, record_id: Any, label: Any, harvest_id: Any = None) -> Any:
    return cast(
        func.jsonb_build_object(
            "kind", kind, "id", record_id, "label", label, "harvest_id", harvest_id
        ),
        JSONB,
    )


def _identity_ref(identity: Any) -> Any:
    # Same shape as format_identity_display_label: scientific name, cultivar group, cultivar.
    label = func.concat(
        identity.scientific_name,
        case((identity.cultivar_group.is_not(None), " " + identity.cultivar_group), else_=""),
        case(
            (identity.cultivar_name.is_not(None), " \u2018" + identity.cultivar_name + "\u2019"),
            else_="",
        ),
    )
    return case((identity.id.is_not(None), _ref("botanical_identity", identity.id, label)))


def _branch(
    source: str,
    record: Any,
    category: str,
    subtype: Any,
    title: Any,
    primary: Any,
    *,
    date: Any = None,
    date_prefix: str = "occurred_on",
    instant: Any = None,
    calendar_date: Any = None,
    context: Any = "",
    related: Any = None,
    status: Any = None,
    suffix: str = "",
    notes: Any = None,
    identity: Any = BotanicalIdentity,
    batch_id: Any = None,
) -> Select[Any]:
    stamp = instant if instant is not None else record.created_at
    # Cast NULLs explicitly so each UNION column has one PostgreSQL type.
    precision = (
        getattr(date, f"{date_prefix}_precision") if date is not None else literal(None, String)
    )
    year = getattr(date, f"{date_prefix}_year") if date is not None else None
    month = getattr(date, f"{date_prefix}_month") if date is not None else None
    day = getattr(date, f"{date_prefix}_day") if date is not None else None
    if instant is not None:
        precision = literal("day")
        utc = func.timezone("UTC", instant)
        day_expr = (
            func.coalesce(calendar_date, cast(utc, Date)) if calendar_date is not None else utc
        )
        year, month, day = (func.extract(part, day_expr) for part in ("year", "month", "day"))
    return select(
        (literal(f"{source}:") + cast(record.id, String) + literal(suffix)).label("key"),
        literal(source).label("source_kind"),
        record.id.label("source_id"),
        literal(category).label("category"),
        cast(subtype, String).label("subtype"),
        precision.label("precision"),
        cast(year, String).label("year"),
        cast(month, String).label("month"),
        cast(day, String).label("day"),
        (instant if instant is not None else cast(None, Receipt.created_at.type)).label(
            "occurred_at"
        ),
        record.created_at.label("recorded_at"),
        stamp.label("sort_stamp"),
        cast(title, String).label("title"),
        cast(context, String).label("context"),
        primary.label("primary"),
        (related if related is not None else func.jsonb_build_array()).label("related"),
        cast(status, String).label("status"),
        cast(notes, String).label("notes"),
        (_identity_ref(identity) if identity is not None else cast(null(), JSONB)).label(
            "identity"
        ),
        (batch_id if batch_id is not None else cast(null(), Uuid())).label("batch_id"),
    )


# Same wording as the Journal (frontend eventData.phenophaseLabels).
_STAGES = {
    "bud_break": "Bud break / new growth",
    "leaf_color_change": "Leaf colour change",
    "leaf_fall": "Leaf loss",
    "dormancy_entry": "Entering dormancy",
    "dormancy_exit": "Dormancy exit / renewed growth",
    "flowering_onset": "Flowering began",
    "flowering_ongoing": "In flower",
    "flowering_end": "Flowering ended",
    "fruit_set": "Fruit set",
    "fruit_ripening": "Fruit ripening",
    "fruit_ripe": "Fruit ready for harvest",
}


def candidates() -> Any:
    target_kind = case((Event.plant_id.is_not(None), "plant"), else_="plant_group")
    target_id = func.coalesce(Event.plant_id, Event.plant_group_id)
    target_label = func.coalesce(Plant.label, PlantGroup.label)
    target = _ref(target_kind, target_id, _display_label(target_label, "Unlabelled record"))
    result = aliased(Plant)
    result_identity = aliased(BotanicalIdentity)
    event_refs = case(
        (
            Event.destination_location_id.is_not(None),
            func.jsonb_build_array(_ref("location", Location.id, Location.name)),
        ),
        (
            Event.resulting_plant_id.is_not(None),
            func.jsonb_build_array(
                _ref("plant", result.id, _label(result, "Unlabelled plant", result_identity))
            ),
        ),
        else_=func.jsonb_build_array(),
    )
    events = (
        _branch(
            "event",
            Event,
            "event",
            Event.kind,
            func.initcap(Event.kind),
            target,
            date=Event,
            context=case(
                (Event.recipient.is_not(None), func.concat("Recipient: ", Event.recipient)),
                (
                    Event.measurement_quantity.is_not(None),
                    func.concat(
                        func.initcap(Event.measurement_quantity),
                        ": ",
                        cast(Event.measurement_value, String),
                        " ",
                        Event.measurement_unit,
                        case(
                            (Event.measurement_is_approximate.is_(True), " (approximate)"), else_=""
                        ),
                    ),
                ),
                (
                    Event.phenophase.is_not(None),
                    func.concat(
                        "Stage: ",
                        case(*((Event.phenophase == key, label) for key, label in _STAGES.items())),
                        case(
                            (Event.phenophase_date_is_approximate.is_(True), " (approximate date)"),
                            else_="",
                        ),
                    ),
                ),
                else_="",
            ),
            related=event_refs,
            status=Receipt.status,
            notes=Event.notes,
            batch_id=Event.batch_id,
        )
        .select_from(Event)
        .outerjoin(Plant, Plant.id == Event.plant_id)
        .outerjoin(PlantGroup, PlantGroup.id == Event.plant_group_id)
        .join(
            BotanicalIdentity,
            BotanicalIdentity.id
            == func.coalesce(Plant.botanical_identity_id, PlantGroup.botanical_identity_id),
        )
        .outerjoin(Location, Location.id == Event.destination_location_id)
        .outerjoin(result, result.id == Event.resulting_plant_id)
        .outerjoin(result_identity, result_identity.id == result.botanical_identity_id)
        .outerjoin(Receipt, Receipt.event_id == Event.id)
        .where(~select(Harvest.id).where(Harvest.event_id == Event.id).exists())
    )
    source_kind = case((Harvest.plant_id.is_not(None), "plant"), else_="plant_group")
    source = _ref(
        source_kind,
        func.coalesce(Harvest.plant_id, Harvest.plant_group_id),
        _display_label(func.coalesce(Plant.label, PlantGroup.label), "Unlabelled source"),
    )
    materials = (
        select(HarvestItem.harvest_id, func.count().label("count"))
        .group_by(HarvestItem.harvest_id)
        .subquery()
    )
    harvests = (
        _branch(
            "harvest",
            Harvest,
            "harvest",
            literal("harvest"),
            literal("Harvest recorded"),
            _ref("harvest", Harvest.id, func.coalesce(Harvest.label, "Harvest")),
            date=Harvest,
            context=func.concat(
                materials.c.count,
                case((materials.c.count == 1, " material line"), else_=" material lines"),
            ),
            related=func.jsonb_build_array(source),
            notes=Harvest.notes,
        )
        .select_from(Harvest)
        .join(materials, materials.c.harvest_id == Harvest.id)
        .outerjoin(Plant, Plant.id == Harvest.plant_id)
        .outerjoin(PlantGroup, PlantGroup.id == Harvest.plant_group_id)
        .join(
            BotanicalIdentity,
            BotanicalIdentity.id
            == func.coalesce(Plant.botanical_identity_id, PlantGroup.botanical_identity_id),
        )
    )
    germination = (
        _branch(
            "germination",
            Germination,
            "germination",
            literal("observation"),
            literal("Germination observed"),
            _ref("sowing", Sowing.id, _label(Sowing, "Sowing")),
            instant=None,
            context=func.concat(Germination.newly_germinated_count, " newly germinated"),
        )
        .select_from(Germination)
        .join(Sowing, Sowing.id == Germination.sowing_id)
        .join(SeedLot, SeedLot.id == Sowing.seed_lot_id)
        .join(BotanicalIdentity, BotanicalIdentity.id == SeedLot.botanical_identity_id)
    )
    # observed_on is an exact domain date, not created_at.
    germination = germination.with_only_columns(
        *[
            literal("day").label("precision")
            if c.key == "precision"
            else cast(func.extract(c.key, Germination.observed_on), String).label(c.key)
            if c.key in {"year", "month", "day"}
            else c
            for c in germination.selected_columns
        ]
    )
    receipts: list[Select[Any]] = []
    for kind, model, result_id, subject_kind, title in (
        (
            OperationKind.SEED_LOT_TO_SOWING,
            Sowing,
            Receipt.sowing_id,
            "sowing",
            "Sowing created from Seed lot",
        ),
        (
            OperationKind.SOWING_TO_PLANT,
            Plant,
            Receipt.plant_id,
            "plant",
            "Plant created from Sowing",
        ),
        (
            OperationKind.SOWING_TO_PLANT_GROUP,
            PlantGroup,
            Receipt.plant_group_id,
            "plant_group",
            "Plant group created from Sowing",
        ),
    ):
        parent = SeedLot if kind == OperationKind.SEED_LOT_TO_SOWING else Sowing
        parent_id = Receipt.seed_lot_id if parent is SeedLot else Receipt.sowing_id
        parent_kind = "seed_lot" if parent is SeedLot else "sowing"
        parent_identity = aliased(BotanicalIdentity)
        statement = (
            _branch(
                "operation_receipt",
                Receipt,
                "propagation",
                Receipt.kind,
                literal(title),
                _ref(
                    subject_kind,
                    result_id,
                    _label(model, subject_kind.replace("_", " ").capitalize()),
                ),
                status=Receipt.status,
                related=func.jsonb_build_array(
                    _ref(
                        parent_kind,
                        parent_id,
                        _label(parent, parent_kind.replace("_", " ").capitalize(), parent_identity),
                    )
                ),
            )
            .select_from(Receipt)
            .join(model, model.id == result_id)
        )
        if model is Sowing:
            statement = statement.join(SeedLot, SeedLot.id == Receipt.seed_lot_id)
        else:
            statement = statement.join(Sowing, Sowing.id == Receipt.sowing_id).join(
                SeedLot, SeedLot.id == Sowing.seed_lot_id
            )
        statement = statement.join(
            parent_identity, parent_identity.id == SeedLot.botanical_identity_id
        )
        statement = statement.join(
            BotanicalIdentity,
            BotanicalIdentity.id
            == (SeedLot.botanical_identity_id if model is Sowing else _identity_id(model)),
        )
        receipts.append(statement.where(Receipt.kind == kind.value, Receipt.event_id.is_(None)))
    inventory_label = func.concat(
        func.initcap(func.replace(Inventory.material_kind, "_", " ")),
        " · ",
        func.coalesce(HarvestItem.description, Harvest.label, "Stored material"),
    )
    inventory_ref = _ref(
        "harvest_inventory", Inventory.id, func.left(inventory_label, 180), Inventory.harvest_id
    )
    amount = case(
        (Disposition.quantity_kind.is_(None), "Amount unknown"),
        else_=func.concat(
            case((Disposition.quantity_is_approximate.is_(True), "Approximately "), else_=""),
            Disposition.quantity_value,
            " ",
            func.coalesce(Disposition.quantity_unit, "items"),
        ),
    )
    dispositions = (
        _branch(
            "disposition",
            Disposition,
            "material",
            Disposition.kind,
            func.concat("Material ", func.replace(Disposition.kind, "_", " ")),
            inventory_ref,
            date=Disposition,
            context=func.concat(
                case((Disposition.mode == "use_all", "Use all"), else_="Partial use"), " · ", amount
            ),
            related=func.jsonb_build_array(
                _ref("harvest", Harvest.id, func.coalesce(Harvest.label, "Harvest"))
            ),
            notes=Disposition.notes,
            identity=None,
        )
        .select_from(Disposition)
        .join(Inventory, Inventory.id == Disposition.inventory_id)
        .join(HarvestItem, HarvestItem.id == Inventory.harvest_item_id)
        .join(Harvest, Harvest.id == Inventory.harvest_id)
        .where(~select(Conversion.id).where(Conversion.disposition_id == Disposition.id).exists())
    )
    conversions: list[Select[Any]] = []
    for reversed_entry in (False, True):
        statement = (
            _branch(
                "conversion",
                Conversion,
                "material",
                literal("reversed" if reversed_entry else "applied"),
                literal(
                    "Seed conversion reversed"
                    if reversed_entry
                    else "Seed lot created from stored seeds"
                ),
                _ref("seed_lot", SeedLot.id, _label(SeedLot, "Seed lot")),
                instant=Conversion.reversed_at if reversed_entry else None,
                related=func.jsonb_build_array(inventory_ref),
                status=Conversion.status,
                suffix=":reversed" if reversed_entry else ":applied",
            )
            .select_from(Conversion)
            .join(Inventory, Inventory.id == Conversion.inventory_id)
            .join(HarvestItem, HarvestItem.id == Inventory.harvest_item_id)
            .join(Harvest, Harvest.id == Inventory.harvest_id)
            .join(SeedLot, SeedLot.id == Conversion.seed_lot_id)
            .join(BotanicalIdentity, BotanicalIdentity.id == SeedLot.botanical_identity_id)
        )
        conversions.append(
            statement.where(Conversion.reversed_at.is_not(None)) if reversed_entry else statement
        )
    rooting_checks = (
        _branch(
            "rooting_observation",
            RootingObservation,
            "propagation",
            RootingObservation.stage,
            literal("Rooting check recorded"),
            _ref(
                "propagation_attempt",
                PropagationAttempt.id,
                _label(PropagationAttempt, "Rooting attempt"),
            ),
            date=RootingObservation,
            date_prefix="observed_on",
            context=case(
                (
                    RootingObservation.rooted_count.is_not(None),
                    func.concat(RootingObservation.rooted_count, " rooted"),
                ),
                else_="Rooted count unrecorded",
            ),
            notes=RootingObservation.notes,
        )
        .select_from(RootingObservation)
        .join(
            PropagationAttempt, PropagationAttempt.id == RootingObservation.propagation_attempt_id
        )
        .join(VegetativeLot, VegetativeLot.id == PropagationAttempt.vegetative_lot_id)
        .join(BotanicalIdentity, BotanicalIdentity.id == VegetativeLot.botanical_identity_id)
    )
    for kind, cutting_model, result_id, subject_kind, title in (
        (
            OperationKind.VEGETATIVE_LOT_TO_PROPAGATION_ATTEMPT,
            PropagationAttempt,
            Receipt.propagation_attempt_id,
            "propagation_attempt",
            "Rooting attempt started",
        ),
        (
            OperationKind.PROPAGATION_ATTEMPT_TO_PLANT,
            Plant,
            Receipt.plant_id,
            "plant",
            "Plant established from cuttings",
        ),
        (
            OperationKind.PROPAGATION_ATTEMPT_TO_PLANT_GROUP,
            PlantGroup,
            Receipt.plant_group_id,
            "plant_group",
            "Plant group established from cuttings",
        ),
    ):
        from_lot = cutting_model is PropagationAttempt
        cutting_parent = VegetativeLot if from_lot else PropagationAttempt
        parent_kind = "vegetative_lot" if from_lot else "propagation_attempt"
        statement = (
            _branch(
                "operation_receipt",
                Receipt,
                "propagation",
                Receipt.kind,
                literal(title),
                _ref(subject_kind, result_id, _label(cutting_model, title)),
                status=Receipt.status,
                related=func.jsonb_build_array(
                    _ref(parent_kind, cutting_parent.id, _label(cutting_parent, "Cuttings"))
                ),
            )
            .select_from(Receipt)
            .join(cutting_model, cutting_model.id == result_id)
            .where(Receipt.kind == kind.value, Receipt.event_id.is_(None))
        )
        if cutting_model is PropagationAttempt:
            statement = statement.join(VegetativeLot, VegetativeLot.id == Receipt.vegetative_lot_id)
            identity_id = VegetativeLot.botanical_identity_id
        else:
            statement = statement.join(
                PropagationAttempt, PropagationAttempt.id == Receipt.propagation_attempt_id
            )
            identity_id = (
                Plant.botanical_identity_id
                if cutting_model is Plant
                else PlantGroup.botanical_identity_id
            )
        receipts.append(statement.join(BotanicalIdentity, BotanicalIdentity.id == identity_id))
    # A terminal planning fact has its own persisted instant. It never borrows due_on
    # or implies the optional linked Journal occurrence happened at completion time.
    activity = ScheduledActivity
    completion_refs = []
    for ref_kind, target_model, ref_label in (
        ("plant", Plant, _label(Plant, "Unlabelled plant")),
        ("plant_group", PlantGroup, _label(PlantGroup, "Unlabelled plant group")),
        ("seed_lot", SeedLot, _label(SeedLot, "Unlabelled seed lot")),
        ("sowing", Sowing, _label(Sowing, "Unlabelled sowing")),
        ("vegetative_lot", VegetativeLot, _label(VegetativeLot, "Vegetative lot")),
        ("propagation_attempt", PropagationAttempt, _label(PropagationAttempt, "Rooting attempt")),
        ("location", Location, Location.name),
        ("botanical_identity", BotanicalIdentity, BotanicalIdentity.scientific_name),
    ):
        completion_refs.append(
            (
                getattr(activity, f"{ref_kind}_id").is_not(None),
                func.jsonb_build_array(_ref(ref_kind, target_model.id, ref_label)),
            )
        )
    completions = (
        _branch(
            "scheduled_activity",
            activity,
            "schedule",
            literal("completed"),
            literal("Scheduled work marked completed"),
            _ref("scheduled_activity", activity.id, activity.title),
            instant=activity.completed_at,
            calendar_date=activity.completed_on,
            context=case(
                (
                    activity.linked_event_id.is_not(None),
                    "Completion recorded; a separate Journal occurrence is linked in Schedule.",
                ),
                (
                    activity.linked_batch_id.is_not(None),
                    "Completion recorded; separate Journal entries were logged for the location.",
                ),
                else_="Completion recorded without a Journal occurrence.",
            ),
            related=case(*completion_refs, else_=func.jsonb_build_array()),
        )
        .select_from(activity)
        .outerjoin(Plant, Plant.id == activity.plant_id)
        .outerjoin(PlantGroup, PlantGroup.id == activity.plant_group_id)
        .outerjoin(Sowing, Sowing.id == activity.sowing_id)
        .outerjoin(SeedLot, SeedLot.id == func.coalesce(activity.seed_lot_id, Sowing.seed_lot_id))
        .outerjoin(Location, Location.id == activity.location_id)
        .outerjoin(PropagationAttempt, PropagationAttempt.id == activity.propagation_attempt_id)
        .outerjoin(
            VegetativeLot,
            VegetativeLot.id
            == func.coalesce(activity.vegetative_lot_id, PropagationAttempt.vegetative_lot_id),
        )
        .outerjoin(
            BotanicalIdentity,
            BotanicalIdentity.id
            == func.coalesce(
                activity.botanical_identity_id,
                Plant.botanical_identity_id,
                PlantGroup.botanical_identity_id,
                SeedLot.botanical_identity_id,
                VegetativeLot.botanical_identity_id,
            ),
        )
        .where(activity.status == "completed", activity.completed_at.is_not(None))
    )
    return union_all(
        events,
        harvests,
        germination,
        rooting_checks,
        *receipts,
        dispositions,
        *conversions,
        completions,
    ).subquery()


# Event kinds behind each Journal entry type.
_ENTRY_TYPES: dict[HistoryEntryType, tuple[str, ...]] = {
    HistoryEntryType.CARE: ("watering", "feeding"),
    HistoryEntryType.OBSERVATIONS: ("observation", "flowering", "fruiting", "measurement"),
    HistoryEntryType.CULTIVATION: (
        "movement",
        "repotting",
        "pruning",
        "treatment",
        "harvest",
        "extraction",
        "reintegration",
    ),
    HistoryEntryType.STATUS: ("transfer", "death", "loss", "discarded"),
}
# Same wording as the Journal (frontend eventData.rootingStageLabels).
_ROOTING_STAGES = {
    "callus": "Callus",
    "root_initials": "Root initials",
    "rooted": "Rooted",
    "loss": "Loss",
    "inspection": "Inspection",
}


def _events_moved_within(q: str) -> Select[Any]:
    """Events whose destination has ``q`` in its path, parent Locations included."""
    # Start from the roots, so a persisted parent cycle is never entered.
    paths = (
        select(Location.id, cast(Location.name, Text).label("path"))
        .where(Location.parent_id.is_(None))
        .cte("location_paths", recursive=True)
    )
    paths = paths.union_all(
        select(Location.id, paths.c.path + " \u2192 " + Location.name).join(
            paths, Location.parent_id == paths.c.id
        )
    )
    return (
        select(Event.id)
        .join(paths, paths.c.id == Event.destination_location_id)
        .where(paths.c.path.icontains(q, autoescape=True))
    )


# Recorded by an action elsewhere: part of the diary only when the operator added a note.
_ACTION_KINDS = ("movement", "transfer", "death", "loss", "discarded", "harvest")


def _diary(rows: Any) -> Any:
    """What the operator wrote: Journal entries and rooting checks, not system operations."""
    return or_(
        rows.c.source_kind == "rooting_observation",
        and_(
            rows.c.source_kind == "event",
            rows.c.status.is_(None),
            rows.c.subtype.not_in(["extraction", "reintegration"]),
            or_(rows.c.subtype.not_in(_ACTION_KINDS), rows.c.notes.is_not(None)),
        ),
    )


def _entry_types(rows: Any, entry_types: tuple[HistoryEntryType, ...]) -> Any:
    kinds = [kind for entry_type in entry_types for kind in _ENTRY_TYPES[entry_type]]
    matches = and_(rows.c.source_kind == "event", rows.c.subtype.in_(kinds))
    if HistoryEntryType.OBSERVATIONS in entry_types:
        return or_(matches, rows.c.source_kind == "rooting_observation")
    return matches


def _period_bounds(rows: Any) -> tuple[Any, Any]:
    """Inclusive [start, end] dates for a row; undated rows use their UTC recorded day."""
    year = cast(rows.c.year, Integer)
    month = cast(rows.c.month, Integer)
    day = cast(rows.c.day, Integer)
    recorded_day = cast(func.timezone("UTC", rows.c.sort_stamp), Date)
    start = case(
        (rows.c.precision == "day", cast(func.make_date(year, month, day), Date)),
        (rows.c.precision == "month", cast(func.make_date(year, month, 1), Date)),
        (rows.c.precision == "year", cast(func.make_date(year, 1, 1), Date)),
        else_=recorded_day,
    )
    month_end = case(
        (month == 12, cast(func.make_date(year, 12, 31), Date)),
        else_=cast(func.make_date(year, month + 1, 1), Date) - 1,
    )
    end = case(
        (rows.c.precision == "day", cast(func.make_date(year, month, day), Date)),
        (rows.c.precision == "month", month_end),
        (rows.c.precision == "year", cast(func.make_date(year, 12, 31), Date)),
        else_=recorded_day,
    )
    return start, end


def history_statement(
    *,
    categories: tuple[HistoryCategory, ...] = (),
    subject_kind: HistorySubjectKind | tuple[HistorySubjectKind, ...] | None = None,
    year: int | None = None,
    occurred_from: date | None = None,
    occurred_to: date | None = None,
    offset: int = 0,
    limit: int = 50,
    q: str = "",
    scope: HistoryScope = HistoryScope.ALL,
    entry_types: tuple[HistoryEntryType, ...] = (),
) -> Select[Any]:
    rows = candidates()
    utc = func.timezone("UTC", rows.c.sort_stamp)
    displayed_year = func.coalesce(
        cast(rows.c.year, String), cast(func.extract("year", utc), String)
    )
    filtered = select(rows)
    if q.strip():
        source_label = case(
            (
                rows.c.source_kind == "event",
                case(
                    (
                        or_(
                            rows.c.status.is_not(None),
                            rows.c.subtype.in_(["extraction", "reintegration"]),
                        ),
                        "Collection operation",
                    ),
                    else_="Journal",
                ),
            ),
            (rows.c.source_kind == "operation_receipt", "Sowing Propagation"),
            (rows.c.source_kind == "germination", "Germination"),
            (rows.c.source_kind == "rooting_observation", "Rooting observation"),
            (rows.c.source_kind == "harvest", "Harvest"),
            (rows.c.source_kind.in_(["disposition", "conversion"]), "Stored material"),
            else_="Scheduled activity",
        )
        related_labels = cast(
            func.jsonb_path_query_array(rows.c.related, cast("$[*].label", JSONPATH)), String
        )
        filtered = filtered.where(
            or_(
                rows.c.title.icontains(q.strip(), autoescape=True),
                rows.c.context.icontains(q.strip(), autoescape=True),
                rows.c.primary["label"].astext.icontains(q.strip(), autoescape=True),
                related_labels.icontains(q.strip(), autoescape=True),
                source_label.icontains(q.strip(), autoescape=True),
                rows.c.notes.icontains(q.strip(), autoescape=True),
                rows.c.identity["label"].astext.icontains(q.strip(), autoescape=True),
                and_(
                    rows.c.source_kind == "rooting_observation",
                    case(_ROOTING_STAGES, value=rows.c.subtype, else_="").icontains(
                        q.strip(), autoescape=True
                    ),
                ),
                and_(
                    rows.c.source_kind == "event",
                    rows.c.source_id.in_(_events_moved_within(q.strip())),
                ),
            )
        )
    if scope is HistoryScope.DIARY:
        filtered = filtered.where(_diary(rows))
    if entry_types:
        filtered = filtered.where(_entry_types(rows, entry_types))
    if categories:
        filtered = filtered.where(rows.c.category.in_([c.value for c in categories]))
    if subject_kind:
        subjects = (subject_kind,) if isinstance(subject_kind, HistorySubjectKind) else subject_kind
        filtered = filtered.where(
            rows.c.primary["kind"].astext.in_([item.value for item in subjects])
        )
    if year is not None:
        filtered = filtered.where(cast(displayed_year, Integer) == year)
    if occurred_from is not None or occurred_to is not None:
        period_start, period_end = _period_bounds(rows)
        if occurred_from is not None:
            filtered = filtered.where(period_end >= occurred_from)
        if occurred_to is not None:
            filtered = filtered.where(period_start <= occurred_to)
    data = filtered.cte("history_candidates")
    total = select(func.count().label("total")).select_from(data).subquery()
    page = select(data).order_by(*_ordering(data)).offset(offset).limit(limit).subquery()
    # Outer-join a scalar count so empty pages still carry the correct total.
    return (
        select(total.c.total, page)
        .select_from(total.outerjoin(page, true()))
        .order_by(*_ordering(page))
    )


def _ordering(rows: Any) -> list[Any]:
    stamp = func.timezone("UTC", rows.c.sort_stamp)
    return [
        func.coalesce(cast(rows.c.year, Integer), func.extract("year", stamp)).desc().nulls_last(),
        case(
            (rows.c.precision.is_not(None), cast(rows.c.month, Integer)),
            else_=func.extract("month", stamp),
        )
        .desc()
        .nulls_last(),
        case(
            (rows.c.precision.is_not(None), cast(rows.c.day, Integer)),
            else_=func.extract("day", stamp),
        )
        .desc()
        .nulls_last(),
        rows.c.sort_stamp.desc(),
        rows.c.key.asc(),
    ]


def list_history(
    database: Session,
    *,
    categories: tuple[HistoryCategory, ...] = (),
    subject_kind: HistorySubjectKind | tuple[HistorySubjectKind, ...] | None = None,
    year: int | None = None,
    occurred_from: date | None = None,
    occurred_to: date | None = None,
    offset: int = 0,
    limit: int = 50,
    q: str = "",
    scope: HistoryScope = HistoryScope.ALL,
    entry_types: tuple[HistoryEntryType, ...] = (),
) -> HistoryResponse:
    rows = (
        database.execute(
            history_statement(
                categories=categories,
                subject_kind=subject_kind,
                year=year,
                occurred_from=occurred_from,
                occurred_to=occurred_to,
                offset=offset,
                limit=limit,
                q=q,
                scope=scope,
                entry_types=entry_types,
            )
        )
        .mappings()
        .all()
    )
    items = []
    for row in rows:
        if row["key"] is None:
            continue
        occurred_on = (
            {
                "precision": row["precision"],
                **{
                    part: int(row[part]) if row[part] is not None else None
                    for part in ("year", "month", "day")
                },
            }
            if row["precision"]
            else None
        )
        items.append(
            HistoryEntry.model_validate(
                {
                    **row,
                    "occurred_on": occurred_on,
                    "date_basis": "occurred" if occurred_on else "recorded",
                }
            )
        )
    return HistoryResponse(items=items, total=rows[0]["total"], offset=offset, limit=limit)


_PHOTO_SOURCES = {"event", "harvest", "rooting_observation"}


def attach_photos(database: Session, response: HistoryResponse) -> HistoryResponse:
    """Add one photo per entry: its own first, otherwise its record's primary photo.

    Kept apart from the projection so that callers without photos stay at one query. The
    number of queries depends on the record kinds on the page, never on the number of rows.
    """
    entries = [entry for entry in response.items if entry.source_kind in _PHOTO_SOURCES]
    event_ids = [entry.source_id for entry in entries if entry.source_kind == "event"]
    own: dict[UUID, PrimaryPhotoResponse] = {}
    if event_ids:
        for event_id, photo_id, asset_id in database.execute(
            select(
                LocalCollectionPhoto.event_id,
                LocalCollectionPhoto.id,
                LocalCollectionPhoto.media_asset_id,
            )
            .join(MediaAsset, MediaAsset.id == LocalCollectionPhoto.media_asset_id)
            .join(Attachment, Attachment.id == MediaAsset.attachment_id)
            .where(
                LocalCollectionPhoto.event_id.in_(event_ids),
                Attachment.state == AttachmentState.ACTIVE,
            )
            .order_by(LocalCollectionPhoto.created_at, LocalCollectionPhoto.id)
        ):
            own.setdefault(
                event_id,
                PrimaryPhotoResponse(
                    kind="local",
                    photo_id=photo_id,
                    thumbnail_url=f"/api/v1/media-assets/{asset_id}/thumbnail",
                ),
            )
    records: dict[str, set[UUID]] = {}
    for entry in entries:
        if entry.source_id not in own:
            records.setdefault(entry.primary.kind, set()).add(entry.primary.id)
    primary = {
        kind: primary_summaries(database, typing_cast(PrimaryTarget, kind), sorted(ids))
        for kind, ids in records.items()
    }
    for entry in entries:
        if entry.source_id in own:
            entry.photo, entry.photo_of = own[entry.source_id], "entry"
        elif photo := primary[entry.primary.kind].get(entry.primary.id):
            entry.photo, entry.photo_of = photo, "record"
    return response
