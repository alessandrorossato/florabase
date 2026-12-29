"""Acquisitions, accession allocation, material links and lineage inheritance (ACQUISITION-001)."""

import re
from collections.abc import Iterable, Iterator, Sequence
from contextlib import contextmanager
from datetime import UTC, datetime
from typing import Any, Literal, cast
from uuid import UUID, uuid7

from sqlalchemy import func, literal, or_, select, text, union_all
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from florabase.acquisitions.model import AccessionSequence, Acquisition
from florabase.acquisitions.schemas import (
    AccessionPreview,
    AcquisitionCreate,
    AcquisitionDetail,
    AcquisitionList,
    AcquisitionMaterial,
    AcquisitionResponse,
    AcquisitionUpdate,
    AcquisitionWrite,
    MaterialAcquisition,
    MaterialKind,
    ReceivedOn,
)
from florabase.application_settings.model import ApplicationSettings
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import format_identity_display_label
from florabase.cuttings.model import VegetativeLot
from florabase.plants.model import Plant, PlantGroup
from florabase.seed_lots.model import SeedLot

MAX_PAGE = 100
MAX_ALLOCATION_TRIES = 1000

MaterialRecord = Plant | PlantGroup | SeedLot | VegetativeLot
MATERIAL_MODELS: dict[MaterialKind, type[MaterialRecord]] = {
    "plant": Plant,
    "plant_group": PlantGroup,
    "seed_lot": SeedLot,
    "vegetative_lot": VegetativeLot,
}
MATERIAL_KINDS: tuple[MaterialKind, ...] = ("plant", "plant_group", "seed_lot", "vegetative_lot")

# The columns that make a record lineage-derived: it then inherits and holds no acquisition.
# Mirrors the ck_<table>_acquisition_direct constraints of migration 0054.
DERIVED_COLUMNS: dict[MaterialKind, tuple[str, ...]] = {
    "plant": (
        "originating_sowing_id",
        "originating_propagation_attempt_id",
        "originating_plant_group_id",
    ),
    "plant_group": ("originating_sowing_id", "originating_propagation_attempt_id"),
    "seed_lot": ("producer_plant_id", "producer_plant_group_id"),
    "vegetative_lot": ("mother_plant_id", "mother_plant_group_id"),
}


class AcquisitionNotFoundError(Exception):
    def __init__(
        self, code: str = "acquisition_not_found", message: str = "Acquisition not found"
    ) -> None:
        super().__init__(code, message)
        self.code = code
        self.message = message


class AcquisitionConflictError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(code, message)
        self.code = code
        self.message = message


def in_use() -> AcquisitionConflictError:
    return AcquisitionConflictError(
        "acquisition_in_use", "Unlink its materials before deleting this acquisition"
    )


def on_derived_record() -> AcquisitionConflictError:
    return AcquisitionConflictError(
        "acquisition_on_derived_record",
        "This record comes from another record in the collection and shows that record's "
        "acquisition. Unlink the acquisition before giving it a parent.",
    )


def accession_taken(number: str) -> AcquisitionConflictError:
    return AcquisitionConflictError(
        "accession_number_taken", f"Accession number {number} is already used"
    )


UNIQUE_ACCESSION_INDEX = "uq_acquisitions_accession_number"


@contextmanager
def _number_guard(database: Session, number: str | None) -> Iterator[None]:
    """Write in a savepoint so a number committed concurrently after the pre-check is a 409."""
    try:
        with database.begin_nested():
            yield
            database.flush()
    except IntegrityError as error:
        diagnostic = getattr(error.orig, "diag", None)
        if number is None or getattr(diagnostic, "constraint_name", None) != UNIQUE_ACCESSION_INDEX:
            raise
        raise accession_taken(number) from error


# ---------------------------------------------------------------------------------------------
# Accession template

_PLACEHOLDER = re.compile(r"\{(year|seq)(?::0([1-9]))?\}")


def format_accession(template: str, *, year: int, seq: int) -> str:
    def replace(match: re.Match[str]) -> str:
        if match.group(1) == "year":
            return f"{year:04d}"
        width = int(match.group(2) or "1")
        return f"{seq:0{width}d}"

    return _PLACEHOLDER.sub(replace, template)


def accession_template(database: Session) -> str | None:
    return database.scalar(select(ApplicationSettings.accession_template).limit(1))


def _scope_year(template: str, year: int) -> int:
    return year if "{year}" in template else 0


def _year(received_on: ReceivedOn | None) -> int:
    return received_on.year if received_on is not None else datetime.now(UTC).year


def _number_exists(database: Session, number: str, *, exclude: UUID | None = None) -> bool:
    statement = select(Acquisition.id).where(
        func.lower(Acquisition.accession_number) == number.lower()
    )
    if exclude is not None:
        statement = statement.where(Acquisition.id != exclude)
    return database.scalar(statement.limit(1)) is not None


_NEXT_VALUE = text(
    """
    INSERT INTO accession_sequences (scope_year, last_value) VALUES (:scope_year, 1)
    ON CONFLICT (scope_year)
    DO UPDATE SET last_value = accession_sequences.last_value + 1
    RETURNING last_value
    """
)


def allocate_accession(database: Session, template: str, year: int) -> str:
    """Next free number for the template. The counter row lock serialises concurrent creates,
    and a rolled-back create rolls its increment back too."""
    scope_year = _scope_year(template, year)
    for _ in range(MAX_ALLOCATION_TRIES):
        seq = int(database.execute(_NEXT_VALUE, {"scope_year": scope_year}).scalar_one())
        number = format_accession(template, year=year, seq=seq)
        if len(number) <= 64 and not _number_exists(database, number):
            return number
        if len(number) > 64:
            break
    raise AcquisitionConflictError(
        "accession_allocation_failed",
        "No free accession number could be allocated from the template. Check the template.",
    )


def preview(database: Session) -> AccessionPreview:
    template = accession_template(database)
    if template is None:
        return AccessionPreview(template=None, next_accession_number=None)
    year = datetime.now(UTC).year
    last = database.scalar(
        select(AccessionSequence.last_value).where(
            AccessionSequence.scope_year == _scope_year(template, year)
        )
    )
    seq = (last or 0) + 1
    number = format_accession(template, year=year, seq=seq)
    while _number_exists(database, number) and seq < (last or 0) + MAX_ALLOCATION_TRIES:
        seq += 1
        number = format_accession(template, year=year, seq=seq)
    return AccessionPreview(template=template, next_accession_number=number)


# ---------------------------------------------------------------------------------------------
# Acquisition CRUD


def _values(payload: AcquisitionWrite) -> dict[str, object]:
    received = payload.received_on
    return {
        "provenance_type": payload.provenance_type,
        "received_on_precision": received.precision if received else None,
        "received_on_year": received.year if received else None,
        "received_on_month": received.month if received else None,
        "received_on_day": received.day if received else None,
        "collector": payload.collector,
        "collector_number": payload.collector_number,
        "permit_reference": payload.permit_reference,
        "notes": payload.notes,
    }


def require(database: Session, acquisition_id: UUID, *, lock: bool = False) -> Acquisition:
    statement = select(Acquisition).where(Acquisition.id == acquisition_id)
    if lock:
        statement = statement.with_for_update()
    acquisition = database.scalar(statement)
    if acquisition is None:
        raise AcquisitionNotFoundError()
    return acquisition


def create_acquisition(
    database: Session, payload: AcquisitionCreate, *, actor_user_id: UUID | None
) -> Acquisition:
    number = payload.accession_number
    if number is None:
        template = accession_template(database)
        if template is not None:
            number = allocate_accession(database, template, _year(payload.received_on))
    elif _number_exists(database, number):
        raise accession_taken(number)
    acquisition = Acquisition(
        id=uuid7(),
        accession_number=number,
        created_by_user_id=actor_user_id,
        **_values(payload),
    )
    with _number_guard(database, number):
        database.add(acquisition)
    return acquisition


def update_acquisition(
    database: Session, acquisition_id: UUID, payload: AcquisitionUpdate
) -> Acquisition:
    acquisition = require(database, acquisition_id, lock=True)
    number = payload.accession_number
    if number is not None and _number_exists(database, number, exclude=acquisition.id):
        raise accession_taken(number)
    with _number_guard(database, number):
        acquisition.accession_number = number
        for field, value in _values(payload).items():
            setattr(acquisition, field, value)
        acquisition.updated_at = datetime.now(UTC)
    return acquisition


def _linked_count(database: Session, acquisition_ids: Sequence[UUID]) -> dict[UUID, int]:
    if not acquisition_ids:
        return {}
    counts: dict[UUID, int] = dict.fromkeys(acquisition_ids, 0)
    for model in MATERIAL_MODELS.values():
        rows = database.execute(
            select(model.acquisition_id, func.count())
            .where(model.acquisition_id.in_(acquisition_ids))
            .group_by(model.acquisition_id)
        )
        for acquisition_id, count in rows:
            counts[acquisition_id] += count
    return counts


def _material_summaries(
    database: Session, acquisition_ids: Sequence[UUID]
) -> tuple[dict[UUID, dict[MaterialKind, int]], dict[UUID, list[str]]]:
    """Counts by kind and the first two material names for every acquisition in one query."""
    if not acquisition_ids:
        return {}, {}
    counts: dict[UUID, dict[MaterialKind, int]] = {item: {} for item in acquisition_ids}
    names: dict[UUID, list[str]] = {item: [] for item in acquisition_ids}
    parts = [
        select(
            model.acquisition_id.label("acquisition_id"),
            literal(kind).label("kind"),
            model.label.label("label"),
            BotanicalIdentity.scientific_name.label("scientific_name"),
            BotanicalIdentity.cultivar_name.label("cultivar_name"),
            model.created_at.label("created_at"),
            model.id.label("id"),
        )
        .join(BotanicalIdentity, BotanicalIdentity.id == model.botanical_identity_id)
        .where(model.acquisition_id.in_(acquisition_ids))
        for kind, model in MATERIAL_MODELS.items()
    ]
    rows = database.execute(union_all(*parts).order_by("created_at", "id"))
    for row in rows:
        acquisition_id = cast(UUID, row[0])
        kind = cast(MaterialKind, row[1])
        label = cast(str | None, row[2])
        scientific = cast(str, row[3])
        cultivar = cast(str | None, row[4])
        counts[acquisition_id][kind] = counts[acquisition_id].get(kind, 0) + 1
        if len(names[acquisition_id]) < 2:
            names[acquisition_id].append(
                label or format_identity_display_label(scientific, cultivar)
            )
    return counts, names


def delete_acquisition(database: Session, acquisition_id: UUID) -> None:
    acquisition = require(database, acquisition_id, lock=True)
    if _linked_count(database, [acquisition.id])[acquisition.id]:
        raise in_use()
    database.delete(acquisition)
    database.flush()


def _received_on(acquisition: Acquisition) -> ReceivedOn | None:
    if acquisition.received_on_precision is None or acquisition.received_on_year is None:
        return None
    return ReceivedOn(
        precision=cast(Literal["year", "month", "day"], acquisition.received_on_precision),
        year=acquisition.received_on_year,
        month=acquisition.received_on_month,
        day=acquisition.received_on_day,
    )


def responses(database: Session, acquisitions: Sequence[Acquisition]) -> list[AcquisitionResponse]:
    counts, names = _material_summaries(database, [item.id for item in acquisitions])
    return [
        AcquisitionResponse(
            id=item.id,
            accession_number=item.accession_number,
            provenance_type=cast(Any, item.provenance_type),
            received_on=_received_on(item),
            collector=item.collector,
            collector_number=item.collector_number,
            permit_reference=item.permit_reference,
            notes=item.notes,
            material_count=sum(counts.get(item.id, {}).values()),
            material_counts=counts.get(item.id, {}),
            material_names=names.get(item.id, []),
            created_at=item.created_at,
            updated_at=item.updated_at,
        )
        for item in acquisitions
    ]


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def list_acquisitions(
    database: Session,
    *,
    query: str | None,
    provenance_type: str | None,
    offset: int,
    limit: int,
) -> AcquisitionList:
    statement = select(Acquisition)
    if query:
        pattern = f"%{_escape_like(query.strip().lower())}%"
        statement = statement.where(
            or_(
                func.lower(Acquisition.accession_number).like(pattern, escape="\\"),
                func.lower(Acquisition.collector).like(pattern, escape="\\"),
                func.lower(Acquisition.collector_number).like(pattern, escape="\\"),
            )
        )
    if provenance_type:
        statement = statement.where(Acquisition.provenance_type == provenance_type)
    total = database.scalar(select(func.count()).select_from(statement.subquery())) or 0
    rows = database.scalars(
        statement.order_by(Acquisition.created_at.desc(), Acquisition.id.desc())
        .offset(offset)
        .limit(limit)
    ).all()
    return AcquisitionList(items=responses(database, rows), total=total)


def detail(database: Session, acquisition: Acquisition) -> AcquisitionDetail:
    return details(database, [acquisition])[acquisition.id]


def details(
    database: Session, acquisitions: Sequence[Acquisition]
) -> dict[UUID, AcquisitionDetail]:
    """Several acquisitions with the material each one brought in."""
    materials: dict[UUID, list[AcquisitionMaterial]] = {item.id: [] for item in acquisitions}
    for kind in MATERIAL_KINDS:
        model = MATERIAL_MODELS[kind]
        rows = database.execute(
            select(
                model.acquisition_id,
                model.id,
                model.label,
                model.lifecycle,
                BotanicalIdentity.id,
                BotanicalIdentity.scientific_name,
                BotanicalIdentity.cultivar_name,
            )
            .join(BotanicalIdentity, BotanicalIdentity.id == model.botanical_identity_id)
            .where(model.acquisition_id.in_(list(materials)))
            .order_by(model.created_at, model.id)
        )
        for acquisition_id, record_id, label, lifecycle, identity_id, scientific, cultivar in rows:
            assert acquisition_id is not None
            materials[acquisition_id].append(
                AcquisitionMaterial(
                    kind=kind,
                    id=record_id,
                    label=label,
                    botanical_identity_id=identity_id,
                    botanical_identity_label=format_identity_display_label(scientific, cultivar),
                    lifecycle=str(lifecycle),
                )
            )
    return {
        base.id: AcquisitionDetail(**base.model_dump(), materials=materials[base.id])
        for base in responses(database, acquisitions)
    }


# ---------------------------------------------------------------------------------------------
# Material links


def is_derived(kind: MaterialKind, record: object) -> bool:
    return any(getattr(record, column, None) is not None for column in DERIVED_COLUMNS[kind])


def _require_material(database: Session, kind: MaterialKind, record_id: UUID) -> MaterialRecord:
    model = MATERIAL_MODELS[kind]
    record = database.scalar(select(model).where(model.id == record_id).with_for_update())
    if record is None:
        raise AcquisitionNotFoundError(
            f"{kind}_not_found", f"{kind.replace('_', ' ').capitalize()} not found"
        )
    return cast(MaterialRecord, record)


def link(database: Session, acquisition_id: UUID, kind: MaterialKind, record_id: UUID) -> None:
    """Link a directly acquired record; linking an already linked record moves it."""
    require(database, acquisition_id)
    record = _require_material(database, kind, record_id)
    if is_derived(kind, record):
        raise on_derived_record()
    if record.acquisition_id != acquisition_id:
        record.acquisition_id = acquisition_id
        record.updated_at = datetime.now(UTC)
        database.flush()


def unlink(database: Session, acquisition_id: UUID, kind: MaterialKind, record_id: UUID) -> None:
    require(database, acquisition_id)
    record = _require_material(database, kind, record_id)
    if record.acquisition_id != acquisition_id:
        raise AcquisitionConflictError(
            "acquisition_not_linked", "This record is not linked to this acquisition"
        )
    record.acquisition_id = None
    record.updated_at = datetime.now(UTC)
    database.flush()


def attach_on_create(
    database: Session,
    kind: MaterialKind,
    record: MaterialRecord,
    *,
    acquisition_id: UUID | None,
    acquisition: AcquisitionCreate | None,
    actor_user_id: UUID | None,
) -> None:
    """Material create payloads may name an existing acquisition or describe a new one."""
    if acquisition_id is None and acquisition is None:
        return
    if is_derived(kind, record):
        raise on_derived_record()
    if acquisition is not None:
        acquisition_id = create_acquisition(database, acquisition, actor_user_id=actor_user_id).id
    assert acquisition_id is not None
    require(database, acquisition_id)
    record.acquisition_id = acquisition_id
    database.flush()


def refuse_derived_while_linked(acquisition_id: UUID | None, becomes_derived: bool) -> None:
    """Edits that give a linked record a parent are refused (unlink first)."""
    if acquisition_id is not None and becomes_derived:
        raise on_derived_record()


# ---------------------------------------------------------------------------------------------
# Inheritance through the primary lineage


# (child kind, child table, parent column, parent kind, parent table). The pollen edge of a
# cross (CROSS-001) is deliberately absent: a pollen parent's accession is not the offspring's.
# Pinned against lineage._CHILD_EDGES by tests/test_acquisitions.py.
PRIMARY_EDGES: tuple[tuple[str, str, str, str, str], ...] = (
    ("sowing", "sowings", "seed_lot_id", "seed_lot", "seed_lots"),
    ("plant", "plants", "originating_sowing_id", "sowing", "sowings"),
    ("plant_group", "plant_groups", "originating_sowing_id", "sowing", "sowings"),
    ("plant", "plants", "originating_plant_group_id", "plant_group", "plant_groups"),
    ("seed_lot", "seed_lots", "producer_plant_id", "plant", "plants"),
    ("seed_lot", "seed_lots", "producer_plant_group_id", "plant_group", "plant_groups"),
    ("vegetative_lot", "vegetative_lots", "mother_plant_id", "plant", "plants"),
    ("vegetative_lot", "vegetative_lots", "mother_plant_group_id", "plant_group", "plant_groups"),
    (
        "propagation_attempt",
        "propagation_attempts",
        "vegetative_lot_id",
        "vegetative_lot",
        "vegetative_lots",
    ),
    (
        "plant",
        "plants",
        "originating_propagation_attempt_id",
        "propagation_attempt",
        "propagation_attempts",
    ),
    (
        "plant_group",
        "plant_groups",
        "originating_propagation_attempt_id",
        "propagation_attempt",
        "propagation_attempts",
    ),
)
_HOLDS_ACQUISITION = {"plants", "plant_groups", "seed_lots", "vegetative_lots"}


def _acquisition_of(alias: str, table: str) -> str:
    return f"{alias}.acquisition_id" if table in _HOLDS_ACQUISITION else "NULL::uuid"


def _step_sql() -> str:
    branches = []
    for child_kind, child_table, column, parent_kind, parent_table in PRIMARY_EDGES:
        branches.append(
            f"SELECT '{parent_kind}'::text AS kind, parent.id, "
            f"{_acquisition_of('parent', parent_table)} AS acquisition_id "
            f"FROM {child_table} AS child JOIN {parent_table} AS parent "
            f"ON parent.id = child.{column} "
            f"WHERE walk.kind = '{child_kind}' AND child.id = walk.id"
        )
    return "\n            UNION ALL\n            ".join(branches)


def _root_sql() -> str:
    branches = [
        f"SELECT acquisition_id FROM {table} WHERE root.kind = '{kind}' AND id = root.id"
        for kind, table in (
            ("plant", "plants"),
            ("plant_group", "plant_groups"),
            ("seed_lot", "seed_lots"),
            ("vegetative_lot", "vegetative_lots"),
        )
    ]
    return " UNION ALL ".join(branches)


# One query per page: walk every requested record up its primary lineage and stop at the
# first record that holds an acquisition (the record itself when it holds one).
_RESOLVE = text(
    f"""
    WITH RECURSIVE walk(root_kind, root_id, kind, id, depth, acquisition_id, path) AS (
        SELECT root.kind, root.id, root.kind, root.id, 0, own.acquisition_id,
               ARRAY[root.kind || ':' || CAST(root.id AS text)]
        FROM unnest(CAST(:kinds AS text[]), CAST(:ids AS uuid[])) AS root(kind, id)
        LEFT JOIN LATERAL ({_root_sql()}) AS own ON true
        UNION ALL
        SELECT walk.root_kind, walk.root_id, next.kind, next.id, walk.depth + 1,
               next.acquisition_id,
               array_append(walk.path, next.kind || ':' || CAST(next.id AS text))
        FROM walk
        CROSS JOIN LATERAL (
            {_step_sql()}
        ) AS next
        WHERE walk.acquisition_id IS NULL
          AND NOT (next.kind || ':' || CAST(next.id AS text) = ANY(walk.path))
    )
    SELECT DISTINCT ON (walk.root_kind, walk.root_id)
           walk.root_kind, walk.root_id, walk.kind, walk.id, walk.depth,
           acquisition.id AS acquisition_id, acquisition.accession_number,
           acquisition.provenance_type
    FROM walk
    JOIN acquisitions AS acquisition ON acquisition.id = walk.acquisition_id
    ORDER BY walk.root_kind, walk.root_id, walk.depth, walk.kind, walk.id
    """
)

MaterialKey = tuple[MaterialKind, UUID]


def resolve(
    database: Session, keys: Iterable[MaterialKey]
) -> dict[MaterialKey, MaterialAcquisition]:
    unique = list(dict.fromkeys(keys))
    if not unique:
        return {}
    rows = database.execute(
        _RESOLVE,
        {"kinds": [kind for kind, _ in unique], "ids": [record_id for _, record_id in unique]},
    ).mappings()
    resolved: dict[MaterialKey, MaterialAcquisition] = {}
    for row in rows:
        inherited = row["depth"] > 0
        resolved[(row["root_kind"], row["root_id"])] = MaterialAcquisition(
            id=row["acquisition_id"],
            accession_number=row["accession_number"],
            provenance_type=row["provenance_type"],
            inherited=inherited,
            source_kind=row["kind"] if inherited else None,
            source_id=row["id"] if inherited else None,
        )
    return resolved


def decorate[Response: Any](
    database: Session, kind: MaterialKind, items: Sequence[Response]
) -> Sequence[Response]:
    """Fill ``acquisition`` on material responses in one query."""
    found = resolve(database, ((kind, item.id) for item in items))
    for item in items:
        item.acquisition = found.get((kind, item.id))
    return items
