"""Crosses and external parents (CROSS-001).

Plain functions over a Session with no request objects, so scripts (DEMO-002) can use them.
Every write that can change a pollen edge takes the shared lineage lock first.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import cast
from uuid import UUID, uuid7

from sqlalchemy import exists, func, or_, select
from sqlalchemy.orm import Session

from florabase.botanical_identities.service import get_active_botanical_identity
from florabase.crosses.model import Cross, CrossStatus, ExternalParent, PollenKind
from florabase.crosses.schemas import (
    CrossCreate,
    CrossList,
    CrossResponse,
    CrossUpdate,
    ExternalParentResponse,
    ExternalParentWrite,
    ParentReference,
    PollenParentInput,
)
from florabase.lineage.schemas import (
    CrossStatusValue,
    LineageKind,
    PlantGroupLineageNode,
    PlantLineageNode,
    SeedLotLineageNode,
)
from florabase.lineage.service import (
    LineageKey,
    _summaries,
    cross_evidence,
    external_parent_summary,
    lock_lineage_writes,
    validate_source_assignment,
)
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot
from florabase.seed_lots.schemas import PartialDate

HISTORICAL = frozenset({"reversed", "reintegrated"})
MAX_PAGE = 100


@dataclass(frozen=True)
class CrossNotFoundError(Exception):
    code: str
    message: str


@dataclass(frozen=True)
class CrossConflictError(Exception):
    code: str
    message: str


def utc_now() -> datetime:
    return datetime.now(UTC)


def _date_values(value: PartialDate) -> dict[str, object]:
    return {
        "occurred_on_precision": value.precision.value,
        "occurred_on_year": value.year,
        "occurred_on_month": value.month,
        "occurred_on_day": value.day,
    }


def _locked_parent(database: Session, kind: LineageKind, record_id: UUID) -> Plant | PlantGroup:
    model = Plant if kind == "plant" else PlantGroup
    record = database.scalar(
        select(model)
        .where(model.id == record_id)
        .with_for_update(read=True)
        .execution_options(populate_existing=True)
    )
    if record is None:
        label = "Plant" if kind == "plant" else "Plant group"
        raise CrossNotFoundError(f"{kind}_not_found", f"{label} not found")
    assert isinstance(record, (Plant, PlantGroup))
    if record.lifecycle in HISTORICAL:
        raise CrossConflictError(
            "parent_is_historical", "A reversed or reintegrated record cannot be a cross parent"
        )
    return record


# External parents


def _external_by_name(database: Session, name: str) -> ExternalParent | None:
    return database.scalar(
        select(ExternalParent).where(func.lower(ExternalParent.name) == name.lower())
    )


def _check_identity(database: Session, identity_id: UUID | None) -> None:
    if identity_id is not None and get_active_botanical_identity(database, identity_id) is None:
        raise CrossNotFoundError("botanical_identity_not_found", "Botanical identity not found")


def create_external_parent(
    database: Session, payload: ExternalParentWrite, *, actor_user_id: UUID | None = None
) -> ExternalParent:
    if _external_by_name(database, payload.name) is not None:
        raise CrossConflictError(
            "external_parent_name_taken", "An external parent with this name already exists"
        )
    _check_identity(database, payload.botanical_identity_id)
    parent = ExternalParent(
        id=uuid7(),
        name=payload.name,
        botanical_identity_id=payload.botanical_identity_id,
        notes=payload.notes,
        created_by_user_id=actor_user_id,
    )
    database.add(parent)
    database.flush()
    return parent


def update_external_parent(
    database: Session, parent: ExternalParent, payload: ExternalParentWrite
) -> ExternalParent:
    other = _external_by_name(database, payload.name)
    if other is not None and other.id != parent.id:
        raise CrossConflictError(
            "external_parent_name_taken", "An external parent with this name already exists"
        )
    _check_identity(database, payload.botanical_identity_id)
    parent.name = payload.name
    parent.botanical_identity_id = payload.botanical_identity_id
    parent.notes = payload.notes
    parent.updated_at = utc_now()
    database.flush()
    return parent


def _resolve_external(
    database: Session, pollen: PollenParentInput, actor_user_id: UUID | None
) -> ExternalParent:
    if pollen.external_parent_id is not None:
        parent = database.get(ExternalParent, pollen.external_parent_id)
        if parent is None:
            raise CrossNotFoundError("external_parent_not_found", "External parent not found")
        return parent
    assert pollen.external_parent is not None
    existing = _external_by_name(database, pollen.external_parent.name)
    if existing is not None:
        return existing
    return create_external_parent(database, pollen.external_parent, actor_user_id=actor_user_id)


def list_external_parents(
    database: Session, *, query: str | None = None, limit: int = 25
) -> list[ExternalParentResponse]:
    statement = select(ExternalParent).order_by(func.lower(ExternalParent.name))
    if query:
        statement = statement.where(ExternalParent.name.ilike(f"%{_escape(query)}%", escape="\\"))
    return external_parent_responses(database, list(database.scalars(statement.limit(limit))))


def _escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def external_parent_responses(
    database: Session, parents: list[ExternalParent]
) -> list[ExternalParentResponse]:
    from florabase.botanical_identities.model import BotanicalIdentity

    if not parents:
        return []
    ids = [parent.id for parent in parents]
    usage: dict[UUID | None, int] = dict(
        database.execute(
            select(Cross.pollen_external_parent_id, func.count())
            .where(Cross.pollen_external_parent_id.in_(ids))
            .group_by(Cross.pollen_external_parent_id)
        )
        .tuples()
        .all()
    )
    identity_ids = [p.botanical_identity_id for p in parents if p.botanical_identity_id]
    identities = (
        {
            item.id: item
            for item in database.scalars(
                select(BotanicalIdentity).where(BotanicalIdentity.id.in_(identity_ids))
            )
        }
        if identity_ids
        else {}
    )
    result: list[ExternalParentResponse] = []
    for parent in parents:
        identity = (
            identities.get(parent.botanical_identity_id) if parent.botanical_identity_id else None
        )
        summary = external_parent_summary(parent, identity)
        result.append(
            ExternalParentResponse(
                **summary.model_dump(),
                notes=parent.notes,
                used_by_crosses=int(usage.get(parent.id, 0)),
                created_at=parent.created_at,
                updated_at=parent.updated_at,
            )
        )
    return result


# Crosses


def _seed_values(reference: ParentReference) -> dict[str, UUID | None]:
    return {
        "seed_plant_id": reference.id if reference.kind == "plant" else None,
        "seed_plant_group_id": reference.id if reference.kind == "plant_group" else None,
    }


def _pollen_values(
    database: Session,
    pollen: PollenParentInput,
    seed: ParentReference,
    actor_user_id: UUID | None,
) -> dict[str, object]:
    values: dict[str, object] = {
        "pollen_kind": pollen.kind.value,
        "pollen_plant_id": None,
        "pollen_plant_group_id": None,
        "pollen_external_parent_id": None,
    }
    if pollen.kind in (PollenKind.PLANT, PollenKind.PLANT_GROUP):
        assert pollen.id is not None
        if pollen.kind.value == seed.kind and pollen.id == seed.id:
            raise CrossConflictError(
                "self_cross_by_record",
                "The seed parent cannot also be the pollen parent; record a self cross instead",
            )
        _locked_parent(database, cast(LineageKind, pollen.kind.value), pollen.id)
        values[f"pollen_{pollen.kind.value}_id"] = pollen.id
    elif pollen.kind == PollenKind.EXTERNAL:
        values["pollen_external_parent_id"] = _resolve_external(database, pollen, actor_user_id).id
    return values


def pollen_key(cross: Cross) -> LineageKey | None:
    if cross.pollen_plant_id is not None:
        return ("plant", cross.pollen_plant_id)
    if cross.pollen_plant_group_id is not None:
        return ("plant_group", cross.pollen_plant_group_id)
    return None


def seed_key(cross: Cross) -> LineageKey:
    if cross.seed_plant_id is not None:
        return ("plant", cross.seed_plant_id)
    assert cross.seed_plant_group_id is not None
    return ("plant_group", cross.seed_plant_group_id)


def _code_taken(database: Session, code: str | None, exclude: UUID | None = None) -> None:
    if code is None:
        return
    statement = select(Cross.id).where(func.lower(Cross.code) == code.lower())
    if exclude is not None:
        statement = statement.where(Cross.id != exclude)
    if database.scalar(statement.limit(1)) is not None:
        raise CrossConflictError("cross_code_taken", "Another cross already uses this code")


def create_cross(
    database: Session, payload: CrossCreate, *, actor_user_id: UUID | None = None
) -> Cross:
    # A new cross feeds no seed lot yet, so it cannot close a cycle.
    _locked_parent(database, payload.seed_parent.kind, payload.seed_parent.id)
    _code_taken(database, payload.code)
    cross = Cross(
        id=uuid7(),
        code=payload.code,
        status=payload.status,
        notes=payload.notes,
        created_by_user_id=actor_user_id,
        **_seed_values(payload.seed_parent),
        **_pollen_values(database, payload.pollen, payload.seed_parent, actor_user_id),
        **_date_values(payload.occurred_on),
    )
    database.add(cross)
    database.flush()
    return cross


def _linked_lots(database: Session, cross_id: UUID) -> list[SeedLot]:
    return list(
        database.scalars(select(SeedLot).where(SeedLot.cross_id == cross_id).order_by(SeedLot.id))
    )


def locked_cross(database: Session, cross_id: UUID) -> Cross:
    cross = database.scalar(
        select(Cross)
        .where(Cross.id == cross_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if cross is None:
        raise CrossNotFoundError("cross_not_found", "Cross not found")
    return cross


def update_cross(
    database: Session, cross_id: UUID, payload: CrossUpdate, *, actor_user_id: UUID | None = None
) -> Cross:
    lock_lineage_writes(database)
    cross = locked_cross(database, cross_id)
    if payload.expected_updated_at is not None and payload.expected_updated_at != cross.updated_at:
        raise CrossConflictError("stale_cross", "The cross changed; refresh and try again")
    lots = _linked_lots(database, cross.id)
    seed = _seed_values(payload.seed_parent)
    if seed != {
        "seed_plant_id": cross.seed_plant_id,
        "seed_plant_group_id": cross.seed_plant_group_id,
    }:
        if lots:
            raise CrossConflictError(
                "cross_has_seed_lots",
                "The seed parent of a cross with seed lots is the lots' producer and cannot change",
            )
        _locked_parent(database, payload.seed_parent.kind, payload.seed_parent.id)
    _code_taken(database, payload.code, exclude=cross.id)
    pollen = _pollen_values(database, payload.pollen, payload.seed_parent, actor_user_id)
    new_pollen = (
        ("plant", pollen["pollen_plant_id"])
        if pollen["pollen_plant_id"] is not None
        else ("plant_group", pollen["pollen_plant_group_id"])
        if pollen["pollen_plant_group_id"] is not None
        else None
    )
    if new_pollen is not None and new_pollen != pollen_key(cross):
        for lot in lots:
            validate_source_assignment(database, ("seed_lot", lot.id), cast(LineageKey, new_pollen))
    live = any(lot.lifecycle != "reversed" for lot in lots)
    if payload.status is not None and live and payload.status != cross.status:
        raise CrossConflictError(
            "cross_has_seed_lots", "A cross with seed lots stays harvested while its lots exist"
        )
    for field, value in {**seed, **pollen, **_date_values(payload.occurred_on)}.items():
        setattr(cross, field, value)
    cross.code = payload.code
    cross.notes = payload.notes
    if payload.status is not None and not live:
        cross.status = payload.status
    cross.updated_at = utc_now()
    database.flush()
    return cross


def delete_cross(database: Session, cross_id: UUID) -> None:
    cross = locked_cross(database, cross_id)
    if database.scalar(select(exists().where(SeedLot.cross_id == cross.id))):
        raise CrossConflictError(
            "cross_in_use", "Seed lots come from this cross; it cannot be deleted"
        )
    database.delete(cross)
    database.flush()


def refresh_status(database: Session, cross_id: UUID) -> Cross:
    """Harvested while a non-reversed seed lot comes from the cross; otherwise back to set."""
    cross = locked_cross(database, cross_id)
    live = database.scalar(
        select(exists().where(SeedLot.cross_id == cross.id, SeedLot.lifecycle != "reversed"))
    )
    status = cross.status
    if live:
        status = CrossStatus.HARVESTED.value
    elif cross.status == CrossStatus.HARVESTED.value:
        status = CrossStatus.SET.value
    if status != cross.status:
        cross.status = status
        cross.updated_at = utc_now()
        database.flush()
    return cross


def validate_seed_lot_cross(
    database: Session,
    *,
    seed_lot_id: UUID,
    cross_id: UUID,
    producer_plant_id: UUID | None,
    producer_plant_group_id: UUID | None,
) -> Cross:
    """Checks before a seed lot links a cross; the caller holds the lineage lock."""
    cross = locked_cross(database, cross_id)
    if (cross.seed_plant_id, cross.seed_plant_group_id) != (
        producer_plant_id,
        producer_plant_group_id,
    ):
        raise CrossConflictError(
            "cross_seed_parent_mismatch",
            "The cross's seed parent must be the seed lot's producer",
        )
    if cross.status == CrossStatus.FAILED.value:
        raise CrossConflictError("cross_failed", "A failed cross cannot produce a seed lot")
    pollen = pollen_key(cross)
    if pollen is not None:
        validate_source_assignment(database, ("seed_lot", seed_lot_id), pollen)
    return cross


def list_crosses(
    database: Session,
    *,
    seed_plant_id: UUID | None = None,
    seed_plant_group_id: UUID | None = None,
    parent_plant_id: UUID | None = None,
    parent_plant_group_id: UUID | None = None,
    statuses: list[CrossStatusValue] | None = None,
    offset: int = 0,
    limit: int = 25,
) -> CrossList:
    limit = min(limit, MAX_PAGE)
    statement = select(Cross)
    if seed_plant_id is not None:
        statement = statement.where(Cross.seed_plant_id == seed_plant_id)
    if seed_plant_group_id is not None:
        statement = statement.where(Cross.seed_plant_group_id == seed_plant_group_id)
    if parent_plant_id is not None:
        statement = statement.where(
            or_(Cross.seed_plant_id == parent_plant_id, Cross.pollen_plant_id == parent_plant_id)
        )
    if parent_plant_group_id is not None:
        statement = statement.where(
            or_(
                Cross.seed_plant_group_id == parent_plant_group_id,
                Cross.pollen_plant_group_id == parent_plant_group_id,
            )
        )
    if statuses:
        statement = statement.where(Cross.status.in_(statuses))
    total = int(
        database.execute(select(func.count()).select_from(statement.subquery())).scalar_one()
    )
    page = list(
        database.scalars(
            statement.order_by(
                Cross.occurred_on_year.desc(),
                func.coalesce(Cross.occurred_on_month, 0).desc(),
                func.coalesce(Cross.occurred_on_day, 0).desc(),
                Cross.id.desc(),
            )
            .offset(offset)
            .limit(limit)
        )
    )
    return CrossList(total=total, offset=offset, limit=limit, items=responses(database, page))


def responses(database: Session, crosses: list[Cross]) -> list[CrossResponse]:
    if not crosses:
        return []
    lots_by_cross: dict[UUID, list[UUID]] = {item.id: [] for item in crosses}
    for lot_id, cross_id in database.execute(
        select(SeedLot.id, SeedLot.cross_id)
        .where(SeedLot.cross_id.in_(list(lots_by_cross)))
        .order_by(SeedLot.id)
    ).tuples():
        assert cross_id is not None
        lots_by_cross[cross_id].append(lot_id)
    keys: list[LineageKey] = [seed_key(item) for item in crosses]
    keys += [("seed_lot", lot_id) for ids in lots_by_cross.values() for lot_id in ids]
    keys += [key for key in (pollen_key(item) for item in crosses) if key is not None]
    summaries = _summaries(database, list(dict.fromkeys(keys)))
    evidence = cross_evidence(database, crosses, summaries=summaries)
    result: list[CrossResponse] = []
    for item in crosses:
        seed = summaries[seed_key(item)][0]
        assert isinstance(seed, (PlantLineageNode, PlantGroupLineageNode))
        lots = [summaries[("seed_lot", lot_id)][0] for lot_id in lots_by_cross[item.id]]
        info = evidence[item.id]
        result.append(
            CrossResponse(
                id=item.id,
                code=item.code,
                seed_parent=seed,
                pollen_kind=PollenKind(item.pollen_kind),
                pollen_parent=info.pollen_parent,
                external_parent=info.external_parent,
                occurred_on=info.occurred_on,
                status=info.status,
                notes=item.notes,
                seed_lots=[lot for lot in lots if isinstance(lot, SeedLotLineageNode)],
                created_at=item.created_at,
                updated_at=item.updated_at,
            )
        )
    return result
