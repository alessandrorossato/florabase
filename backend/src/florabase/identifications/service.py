from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid7

from sqlalchemy import delete, func, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import format_identity_display_label
from florabase.botanical_identities.service import get_active_botanical_identity
from florabase.cuttings.model import VegetativeLot
from florabase.identifications.model import (
    Identification,
    IdentificationBasis,
    IdentificationQualifier,
    IdentificationTargetKind,
)
from florabase.identifications.schemas import (
    IdentificationBotanicalIdentitySummary,
    IdentificationCreate,
    IdentificationHistoryResponse,
    IdentificationResponse,
    IdentificationUpdate,
    format_qualified_display_label,
)
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import PartialDate

MaterialRecord = Plant | PlantGroup | SeedLot | VegetativeLot


def resolve_actor_user_id(actor: object) -> UUID | None:
    """Return an actor's UUID user_id when present (handles unit-test sentinel actors)."""
    value = getattr(actor, "user_id", None)
    return value if isinstance(value, UUID) else None


_TARGET_MODELS: dict[IdentificationTargetKind, type[MaterialRecord]] = {
    "plant": Plant,
    "plant_group": PlantGroup,
    "seed_lot": SeedLot,
    "vegetative_lot": VegetativeLot,
}

_TARGET_COLUMNS: dict[IdentificationTargetKind, InstrumentedAttribute[UUID | None]] = {
    "plant": Identification.plant_id,
    "plant_group": Identification.plant_group_id,
    "seed_lot": Identification.seed_lot_id,
    "vegetative_lot": Identification.vegetative_lot_id,
}

_TARGET_LABELS: dict[IdentificationTargetKind, str] = {
    "plant": "Plant",
    "plant_group": "PlantGroup",
    "seed_lot": "SeedLot",
    "vegetative_lot": "VegetativeLot",
}

EXTERNAL_PLANT_ORIGINS = frozenset({"purchased", "gift_exchange"})
EXTERNAL_SEED_LOT_ORIGINS = frozenset({"purchased", "purchased_fruit", "gift_exchange"})
EXTERNAL_VEGETATIVE_LOT_ORIGINS = frozenset({"purchased", "gift_exchange"})


@dataclass(frozen=True)
class IdentificationNotFoundError(Exception):
    code: str
    message: str


@dataclass(frozen=True)
class IdentificationConflictError(Exception):
    code: str
    message: str


class IdentificationValidationError(IdentificationConflictError):
    """A request that is well-formed but not meaningful for this identity (HTTP 422)."""


_UNDETERMINED_SPECIES_MARKERS = frozenset({"sp", "sp.", "spp", "spp."})


def require_qualifier_fits_identity(
    qualifier: IdentificationQualifier, scientific_name: str
) -> None:
    """``sp.`` means "species undetermined", so it only fits a genus-level name.

    A genus-level name is one word (``Hoya``), optionally already followed by ``sp.``/``spp.``.
    """
    if qualifier != IdentificationQualifier.SP:
        return
    words = scientific_name.split()
    if words and words[-1].lower() in _UNDETERMINED_SPECIES_MARKERS:
        words = words[:-1]
    if len(words) != 1:
        raise IdentificationValidationError(
            "sp_requires_genus_identity",
            "The sp. qualifier needs a genus-level identity (for example Hoya); "
            "pick the genus or use cf. / aff. / provisional instead.",
        )


def _partial_date_columns(value: PartialDate | None) -> dict[str, object]:
    if value is None:
        return {
            "determined_on_precision": None,
            "determined_on_year": None,
            "determined_on_month": None,
            "determined_on_day": None,
        }
    return {
        "determined_on_precision": value.precision.value,
        "determined_on_year": value.year,
        "determined_on_month": value.month,
        "determined_on_day": value.day,
    }


def _to_partial_date(row: Identification) -> PartialDate | None:
    if row.determined_on_precision is None:
        return None
    return PartialDate.model_validate(
        {
            "precision": row.determined_on_precision,
            "year": row.determined_on_year,
            "month": row.determined_on_month,
            "day": row.determined_on_day,
        }
    )


def _target_kwargs(
    target_kind: IdentificationTargetKind, target_id: UUID
) -> dict[str, UUID | None]:
    return {
        "plant_id": target_id if target_kind == "plant" else None,
        "plant_group_id": target_id if target_kind == "plant_group" else None,
        "seed_lot_id": target_id if target_kind == "seed_lot" else None,
        "vegetative_lot_id": target_id if target_kind == "vegetative_lot" else None,
    }


def _target_for_row(row: Identification) -> tuple[IdentificationTargetKind, UUID]:
    if row.plant_id is not None:
        return "plant", row.plant_id
    if row.plant_group_id is not None:
        return "plant_group", row.plant_group_id
    if row.seed_lot_id is not None:
        return "seed_lot", row.seed_lot_id
    assert row.vegetative_lot_id is not None
    return "vegetative_lot", row.vegetative_lot_id


def _require_target(
    database: Session, target_kind: IdentificationTargetKind, target_id: UUID, *, lock: bool = False
) -> MaterialRecord:
    model = _TARGET_MODELS[target_kind]
    statement: Any = select(model).where(model.id == target_id)
    if lock:
        statement = statement.with_for_update().execution_options(populate_existing=True)
    record: MaterialRecord | None = database.scalar(statement)
    if record is None:
        raise IdentificationNotFoundError(
            f"{target_kind}_not_found", f"{_TARGET_LABELS[target_kind]} not found"
        )
    return record


def _advance_timestamp(previous: datetime, now: datetime) -> datetime:
    return max(now, previous + timedelta(microseconds=1))


def default_initial_basis_and_received(
    *,
    is_external_receipt: bool,
    is_lineage_derived: bool,
) -> tuple[IdentificationBasis, bool]:
    if is_lineage_derived:
        return IdentificationBasis.LINEAGE_DEFAULT, False
    if is_external_receipt:
        return IdentificationBasis.RECEIVED_LABEL, True
    return IdentificationBasis.UNKNOWN, False


def current_qualifier_for_target(
    database: Session, target_kind: IdentificationTargetKind, target_id: UUID
) -> IdentificationQualifier:
    column = _TARGET_COLUMNS[target_kind]
    qualifier = database.scalar(
        select(Identification.qualifier).where(
            column == target_id,
            Identification.superseded_at.is_(None),
        )
    )
    if qualifier is None:
        return IdentificationQualifier.NONE
    return IdentificationQualifier(qualifier)


def current_qualifiers_for_targets(
    database: Session, target_kind: IdentificationTargetKind, target_ids: list[UUID]
) -> dict[UUID, IdentificationQualifier]:
    if not target_ids:
        return {}
    column = _TARGET_COLUMNS[target_kind]
    rows = database.execute(
        select(column, Identification.qualifier).where(
            column.in_(target_ids),
            Identification.superseded_at.is_(None),
        )
    ).all()
    return {
        row_target_id: IdentificationQualifier(row_qualifier)
        for row_target_id, row_qualifier in rows
        if row_target_id is not None
    }


def create_initial_identification(
    database: Session,
    *,
    target_kind: IdentificationTargetKind,
    target_id: UUID,
    botanical_identity_id: UUID,
    basis: IdentificationBasis,
    qualifier: IdentificationQualifier = IdentificationQualifier.NONE,
    received_as: bool = False,
    created_at: datetime | None = None,
    created_by_user_id: UUID | None = None,
) -> Identification:
    timestamp = created_at or datetime.now(UTC)
    row = Identification(
        id=uuid7(),
        **_target_kwargs(target_kind, target_id),
        botanical_identity_id=botanical_identity_id,
        basis=basis.value,
        qualifier=qualifier.value,
        received_as=received_as,
        is_backfilled=False,
        superseded_at=None,
        created_at=timestamp,
        updated_at=timestamp,
        created_by_user_id=created_by_user_id,
    )
    database.add(row)
    database.flush()
    return row


def append_identification_on_update(
    database: Session,
    *,
    target_kind: IdentificationTargetKind,
    target_id: UUID,
    botanical_identity_id: UUID,
    created_by_user_id: UUID | None = None,
) -> Identification:
    """Append a basis=unknown row when a PUT endpoint changes botanical_identity_id."""
    column = _TARGET_COLUMNS[target_kind]
    current = database.scalar(
        select(Identification).where(column == target_id, Identification.superseded_at.is_(None))
    )
    now = datetime.now(UTC)
    new_created_at = now
    if current is not None:
        supersede_at = max(now, current.created_at)
        current.superseded_at = supersede_at
        current.updated_at = supersede_at
        database.flush()
        new_created_at = max(now, supersede_at)
    row = Identification(
        id=uuid7(),
        **_target_kwargs(target_kind, target_id),
        botanical_identity_id=botanical_identity_id,
        basis=IdentificationBasis.UNKNOWN.value,
        qualifier=IdentificationQualifier.NONE.value,
        received_as=False,
        is_backfilled=False,
        superseded_at=None,
        created_at=new_created_at,
        updated_at=new_created_at,
        created_by_user_id=created_by_user_id,
    )
    database.add(row)
    database.flush()
    return row


def delete_identifications_for_vegetative_lot(database: Session, lot_id: UUID) -> None:
    """Remove a VegetativeLot's identification rows inside delete_lot before deleting the lot."""
    database.execute(delete(Identification).where(Identification.vegetative_lot_id == lot_id))
    database.flush()


def has_identification_after(
    database: Session,
    target_kind: IdentificationTargetKind,
    target_id: UUID,
    since: datetime,
) -> bool:
    """Return True if a newer identification row was recorded after ``since`` (e.g. a receipt)."""
    column = _TARGET_COLUMNS[target_kind]
    total = (
        database.scalar(select(func.count()).select_from(Identification).where(column == target_id))
        or 0
    )
    if total <= 1:
        return False
    later = database.scalar(
        select(Identification.id)
        .where(column == target_id, Identification.created_at >= since)
        .order_by(Identification.created_at.desc(), Identification.id.desc())
        .limit(1)
    )
    return later is not None


def _build_response(
    row: Identification,
    identity: BotanicalIdentity,
    *,
    total: int,
    target_reversed: bool,
) -> IdentificationResponse:
    target_kind, target_id = _target_for_row(row)
    is_current = row.superseded_at is None
    display_label = format_identity_display_label(identity.scientific_name, identity.cultivar_name)
    return IdentificationResponse(
        id=row.id,
        target_kind=target_kind,
        target_id=target_id,
        botanical_identity_id=row.botanical_identity_id,
        botanical_identity=IdentificationBotanicalIdentitySummary(
            id=identity.id,
            scientific_name=identity.scientific_name,
            cultivar_name=identity.cultivar_name,
            common_name=identity.common_name,
            display_label=display_label,
        ),
        qualified_display_label=format_qualified_display_label(
            identity.scientific_name, identity.cultivar_name, row.qualifier
        ),
        determined_by=row.determined_by,
        determined_on=_to_partial_date(row),
        basis=IdentificationBasis(row.basis),
        qualifier=IdentificationQualifier(row.qualifier),
        verification_level=row.verification_level,
        remarks=row.remarks,
        received_as=row.received_as,
        is_backfilled=row.is_backfilled,
        is_current=is_current,
        superseded_at=row.superseded_at,
        created_at=row.created_at,
        updated_at=row.updated_at,
        created_by_user_id=row.created_by_user_id,
        can_edit=is_current and not target_reversed,
        can_delete=is_current and not row.is_backfilled and total > 1 and not target_reversed,
    )


def _response_for_id(
    database: Session,
    target_kind: IdentificationTargetKind,
    target_id: UUID,
    identification_id: UUID,
    *,
    target_reversed: bool,
) -> IdentificationResponse:
    column = _TARGET_COLUMNS[target_kind]
    total = int(
        database.scalar(select(func.count()).select_from(Identification).where(column == target_id))
        or 0
    )
    pair = database.execute(
        select(Identification, BotanicalIdentity)
        .join(BotanicalIdentity, BotanicalIdentity.id == Identification.botanical_identity_id)
        .where(Identification.id == identification_id, column == target_id)
    ).one()
    return _build_response(pair[0], pair[1], total=total, target_reversed=target_reversed)


def list_identifications(
    database: Session, target_kind: IdentificationTargetKind, target_id: UUID
) -> IdentificationHistoryResponse:
    _require_target(database, target_kind, target_id)
    found = identification_histories(database, target_kind, [target_id]).get(target_id)
    if found is None:
        raise RuntimeError(
            f"Record {target_kind}:{target_id} is missing its current identification row"
        )
    return found


def identification_histories(
    database: Session, target_kind: IdentificationTargetKind, target_ids: Sequence[UUID]
) -> dict[UUID, IdentificationHistoryResponse]:
    """The identification history of several records of one kind; a deleted one is left out."""
    column = _TARGET_COLUMNS[target_kind]
    model: Any = _TARGET_MODELS[target_kind]
    pairs: dict[UUID, list[tuple[Identification, BotanicalIdentity]]] = {}
    reversed_ids: set[UUID] = set()
    for row, identity, target_id, lifecycle in database.execute(
        select(Identification, BotanicalIdentity, model.id, model.lifecycle)
        .join(BotanicalIdentity, BotanicalIdentity.id == Identification.botanical_identity_id)
        .join(model, model.id == column)
        .where(column.in_(target_ids))
        .order_by(
            Identification.superseded_at.is_(None).desc(),
            Identification.created_at.desc(),
            Identification.id.desc(),
        )
    ):
        pairs.setdefault(target_id, []).append((row, identity))
        if lifecycle == "reversed":
            reversed_ids.add(target_id)
    found: dict[UUID, IdentificationHistoryResponse] = {}
    for target_id in target_ids:
        rows = pairs.get(target_id, [])
        items = [
            _build_response(
                row, identity, total=len(rows), target_reversed=target_id in reversed_ids
            )
            for row, identity in rows
        ]
        current = next((item for item in items if item.is_current), None)
        if current is None:
            continue
        found[target_id] = IdentificationHistoryResponse(
            target_kind=target_kind,
            target_id=target_id,
            current=current,
            items=items,
            total=len(items),
        )
    return found


def reidentify(
    database: Session,
    target_kind: IdentificationTargetKind,
    target_id: UUID,
    payload: IdentificationCreate,
    *,
    actor_user_id: UUID | None = None,
) -> IdentificationResponse:
    target = _require_target(database, target_kind, target_id, lock=True)
    if target.lifecycle == "reversed":
        raise IdentificationConflictError(
            "reversed_record_immutable",
            "A reversed historical record cannot be re-identified.",
        )
    identity = get_active_botanical_identity(database, payload.botanical_identity_id)
    if identity is None:
        raise IdentificationNotFoundError(
            "botanical_identity_not_found", "Botanical identity not found"
        )

    require_qualifier_fits_identity(payload.qualifier, identity.scientific_name)

    column = _TARGET_COLUMNS[target_kind]
    current = database.scalar(
        select(Identification).where(column == target_id, Identification.superseded_at.is_(None))
    )
    now = datetime.now(UTC)
    new_created_at = now
    if current is not None:
        supersede_at = max(now, current.created_at)
        current.superseded_at = supersede_at
        current.updated_at = supersede_at
        database.flush()
        new_created_at = max(now, supersede_at)

    created = Identification(
        id=uuid7(),
        **_target_kwargs(target_kind, target_id),
        botanical_identity_id=payload.botanical_identity_id,
        determined_by=payload.determined_by,
        **_partial_date_columns(payload.determined_on),
        basis=payload.basis.value,
        qualifier=payload.qualifier.value,
        verification_level=payload.verification_level,
        remarks=payload.remarks,
        received_as=payload.received_as,
        is_backfilled=False,
        superseded_at=None,
        created_at=new_created_at,
        updated_at=new_created_at,
        created_by_user_id=actor_user_id,
    )
    database.add(created)
    target.botanical_identity_id = payload.botanical_identity_id
    target.updated_at = _advance_timestamp(target.updated_at, new_created_at)
    database.flush()
    return _response_for_id(database, target_kind, target_id, created.id, target_reversed=False)


def update_latest_identification(
    database: Session,
    target_kind: IdentificationTargetKind,
    target_id: UUID,
    identification_id: UUID,
    payload: IdentificationUpdate,
) -> IdentificationResponse:
    target = _require_target(database, target_kind, target_id, lock=True)
    if target.lifecycle == "reversed":
        raise IdentificationConflictError(
            "reversed_record_immutable",
            "A reversed historical record cannot be edited.",
        )
    column = _TARGET_COLUMNS[target_kind]
    row = database.scalar(
        select(Identification).where(Identification.id == identification_id, column == target_id)
    )
    if row is None:
        raise IdentificationNotFoundError("identification_not_found", "Identification not found")
    if row.superseded_at is not None:
        raise IdentificationConflictError(
            "identification_immutable",
            "Only the current identification's details can be edited; older history is immutable.",
        )

    fields = payload.model_fields_set
    if "basis" in fields:
        assert payload.basis is not None
        row.basis = payload.basis.value
    if "qualifier" in fields:
        assert payload.qualifier is not None
        row_identity = database.get(BotanicalIdentity, row.botanical_identity_id)
        assert row_identity is not None
        require_qualifier_fits_identity(payload.qualifier, row_identity.scientific_name)
        row.qualifier = payload.qualifier.value
    if "determined_by" in fields:
        row.determined_by = payload.determined_by
    if "determined_on" in fields:
        for key, value in _partial_date_columns(payload.determined_on).items():
            setattr(row, key, value)
    if "verification_level" in fields:
        row.verification_level = payload.verification_level
    if "remarks" in fields:
        row.remarks = payload.remarks
    if "received_as" in fields:
        assert payload.received_as is not None
        row.received_as = payload.received_as

    now = datetime.now(UTC)
    row.updated_at = max(now, row.created_at)
    target.updated_at = _advance_timestamp(target.updated_at, now)
    database.flush()
    return _response_for_id(database, target_kind, target_id, row.id, target_reversed=False)


def delete_latest_identification(
    database: Session,
    target_kind: IdentificationTargetKind,
    target_id: UUID,
    identification_id: UUID,
) -> None:
    target = _require_target(database, target_kind, target_id, lock=True)
    if target.lifecycle == "reversed":
        raise IdentificationConflictError(
            "reversed_record_immutable",
            "A reversed historical record cannot be modified.",
        )
    column = _TARGET_COLUMNS[target_kind]
    row = database.scalar(
        select(Identification).where(Identification.id == identification_id, column == target_id)
    )
    if row is None:
        raise IdentificationNotFoundError("identification_not_found", "Identification not found")
    if row.superseded_at is not None:
        raise IdentificationConflictError(
            "identification_immutable",
            "Only the current identification can be removed; older history is immutable.",
        )
    if row.is_backfilled:
        raise IdentificationConflictError(
            "cannot_delete_backfilled_identification",
            "A backfilled initial identification cannot be removed.",
        )
    predecessor = database.scalar(
        select(Identification)
        .where(column == target_id, Identification.id != row.id)
        .order_by(Identification.created_at.desc(), Identification.id.desc())
        .limit(1)
    )
    if predecessor is None:
        raise IdentificationConflictError(
            "cannot_delete_only_identification",
            "A record must retain at least one identification.",
        )

    database.delete(row)
    database.flush()

    now = datetime.now(UTC)
    predecessor.superseded_at = None
    predecessor.updated_at = max(now, predecessor.created_at)
    target.botanical_identity_id = predecessor.botanical_identity_id
    target.updated_at = _advance_timestamp(target.updated_at, now)
    database.flush()
