from dataclasses import dataclass
from typing import Literal, cast, get_args
from uuid import UUID

from sqlalchemy import TextClause, select, text
from sqlalchemy.orm import Session

from florabase.attachments.model import Attachment, AttachmentState
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import BotanicalIdentityResponse
from florabase.collection_photos.model import BotanicalIdentityCoverImage, MediaAsset
from florabase.collection_photos.primary import primary_summaries
from florabase.crosses.model import Cross, ExternalParent
from florabase.cuttings.model import PropagationAttempt, SourceKind, VegetativeLot
from florabase.harvests.conversion_model import HarvestSeedLotConversion
from florabase.harvests.inventory_model import HarvestMaterialInventory as Inventory
from florabase.harvests.model import Harvest, HarvestItem
from florabase.lineage.schemas import (
    AncestryChildren,
    AncestryNode,
    AncestryResponse,
    BotanicalIdentitySummary,
    CrossEvidence,
    CrossStatusValue,
    ExternalParentSummary,
    HarvestConversionEvidence,
    IdentityLineageGraph,
    IdentityLineageNode,
    LineageEdge,
    LineageKind,
    LineageNode,
    LineagePhoto,
    LineageResponse,
    PlantGroupLineageNode,
    PlantLineageNode,
    PollenKindValue,
    PropagationAttemptLineageNode,
    SeedLotLineageNode,
    SowingLineageNode,
    VegetativeLotLineageNode,
)
from florabase.plants.model import DirectOriginKind, Plant, PlantGroup
from florabase.seed_lots.model import SeedLot, SeedLotSourceKind
from florabase.seed_lots.schemas import PartialDate
from florabase.sowings.model import Sowing

LineageKey = tuple[LineageKind, UUID]


@dataclass(frozen=True)
class LineageCycleError(Exception):
    code: str = "lineage_cycle"
    message: str = "The proposed source relationship would create a lineage cycle"


# One parent per step: the recorded upstream path (seed line).
_SEED_LINE_BRANCHES = """
            SELECT 'plant'::text AS kind, lot.producer_plant_id AS id
            FROM seed_lots AS lot
            WHERE walk.kind = 'seed_lot' AND lot.id = walk.id
              AND lot.producer_plant_id IS NOT NULL
            UNION ALL
            SELECT 'plant_group'::text, lot.producer_plant_group_id
            FROM seed_lots AS lot
            WHERE walk.kind = 'seed_lot' AND lot.id = walk.id
              AND lot.producer_plant_group_id IS NOT NULL
            UNION ALL
            SELECT 'sowing'::text, plant.originating_sowing_id
            FROM plants AS plant
            WHERE walk.kind = 'plant' AND plant.id = walk.id
              AND plant.originating_sowing_id IS NOT NULL
            UNION ALL
            SELECT 'plant_group'::text, plant.originating_plant_group_id
            FROM plants AS plant
            WHERE walk.kind = 'plant' AND plant.id = walk.id
              AND plant.originating_plant_group_id IS NOT NULL
            UNION ALL
            SELECT 'sowing'::text, plant_group.originating_sowing_id
            FROM plant_groups AS plant_group
            WHERE walk.kind = 'plant_group' AND plant_group.id = walk.id
              AND plant_group.originating_sowing_id IS NOT NULL
            UNION ALL
            SELECT 'seed_lot'::text, sowing.seed_lot_id
            FROM sowings AS sowing
            WHERE walk.kind = 'sowing' AND sowing.id = walk.id
            UNION ALL
            SELECT 'plant'::text, lot.mother_plant_id FROM vegetative_lots AS lot
            WHERE walk.kind = 'vegetative_lot' AND lot.id = walk.id
              AND lot.mother_plant_id IS NOT NULL
            UNION ALL
            SELECT 'plant_group'::text, lot.mother_plant_group_id FROM vegetative_lots AS lot
            WHERE walk.kind = 'vegetative_lot' AND lot.id = walk.id
              AND lot.mother_plant_group_id IS NOT NULL
            UNION ALL
            SELECT 'vegetative_lot'::text, attempt.vegetative_lot_id
            FROM propagation_attempts AS attempt
            WHERE walk.kind = 'propagation_attempt' AND attempt.id = walk.id
            UNION ALL
            SELECT 'propagation_attempt'::text, plant.originating_propagation_attempt_id
            FROM plants AS plant
            WHERE walk.kind = 'plant' AND plant.id = walk.id
              AND plant.originating_propagation_attempt_id IS NOT NULL
            UNION ALL
            SELECT 'propagation_attempt'::text, plant_group.originating_propagation_attempt_id
            FROM plant_groups AS plant_group
            WHERE walk.kind = 'plant_group' AND plant_group.id = walk.id
              AND plant_group.originating_propagation_attempt_id IS NOT NULL
"""
# CROSS-001: the pollen parent of a seed lot's cross, the second (pollen) edge.
_POLLEN_BRANCHES = """
            UNION ALL
            SELECT 'plant'::text, cross_record.pollen_plant_id
            FROM seed_lots AS lot
            JOIN crosses AS cross_record ON cross_record.id = lot.cross_id
            WHERE walk.kind = 'seed_lot' AND lot.id = walk.id
              AND cross_record.pollen_plant_id IS NOT NULL
            UNION ALL
            SELECT 'plant_group'::text, cross_record.pollen_plant_group_id
            FROM seed_lots AS lot
            JOIN crosses AS cross_record ON cross_record.id = lot.cross_id
            WHERE walk.kind = 'seed_lot' AND lot.id = walk.id
              AND cross_record.pollen_plant_group_id IS NOT NULL
"""


def _walk_statement(branches: str) -> TextClause:
    return text(
        f"""
    WITH RECURSIVE lineage_walk(kind, id, depth, path, is_cycle) AS (
        SELECT CAST(:kind AS text), CAST(:item_id AS uuid), 0,
               ARRAY[CAST(:kind AS text) || ':' || CAST(:item_id AS text)], false
        UNION ALL
        SELECT next.kind, next.id, walk.depth + 1,
               array_append(walk.path, next.kind || ':' || CAST(next.id AS text)),
               next.kind || ':' || CAST(next.id AS text) = ANY(walk.path)
        FROM lineage_walk AS walk
        CROSS JOIN LATERAL ({branches}
        ) AS next
        WHERE NOT walk.is_cycle
    )
    SELECT kind, id, depth, is_cycle
    FROM lineage_walk
    ORDER BY depth
    """
    )


_WALK = _walk_statement(_SEED_LINE_BRANCHES)
# Both roles: every guard against a record becoming its own ancestor asks this question. With
# two parents per seed lot, inbred lines reconverge, so the walk keeps a visited set (UNION on
# kind and id) instead of enumerating every path; it stays linear in the ancestors reached.
_REACHES_BOTH_ROLES = text(
    f"""
    WITH RECURSIVE walk(kind, id) AS (
        SELECT CAST(:kind AS text), CAST(:item_id AS uuid)
        UNION
        SELECT next.kind, next.id
        FROM walk
        CROSS JOIN LATERAL ({_SEED_LINE_BRANCHES + _POLLEN_BRANCHES}
        ) AS next
    )
    SELECT kind, id FROM walk
    """
)


def _reaches(database: Session, source: LineageKey, target: LineageKey) -> bool:
    """Whether target is source itself or one of its ancestors through either parent role."""
    rows = database.execute(
        _REACHES_BOTH_ROLES, {"kind": source[0], "item_id": source[1]}
    ).mappings()
    return any((row["kind"], row["id"]) == target for row in rows)


def _walk(database: Session, subject: LineageKey) -> list[LineageKey]:
    statement = _WALK
    rows = database.execute(statement, {"kind": subject[0], "item_id": subject[1]}).mappings()
    keys: list[LineageKey] = []
    for row in rows:
        if row["is_cycle"]:
            raise LineageCycleError(message="Persisted collection lineage contains a cycle")
        key = (cast(LineageKind, row["kind"]), cast(UUID, row["id"]))
        # Two lines may meet at one ancestor; report each record once, nearest first.
        if key not in keys:
            keys.append(key)
    return keys


def lock_lineage_writes(database: Session) -> None:
    """Serialize changes to the collection lineage, before aggregate locks.

    The migration's statement triggers use the same transaction-scoped namespace.
    Readers and operations that cannot write origin columns do not take this lock.
    """
    database.execute(text("SELECT pg_advisory_xact_lock(1179406162, 1)"))


def validate_source_assignment(
    database: Session, subject: LineageKey, source: LineageKey | None
) -> None:
    if source is not None and _reaches(database, source, subject):
        raise LineageCycleError()


def validate_producer_assignment(
    database: Session,
    seed_lot_id: UUID,
    producer_plant_id: UUID | None,
    producer_plant_group_id: UUID | None,
) -> None:
    producer: LineageKey | None = None
    if producer_plant_id is not None:
        producer = ("plant", producer_plant_id)
    elif producer_plant_group_id is not None:
        producer = ("plant_group", producer_plant_group_id)
    validate_source_assignment(database, ("seed_lot", seed_lot_id), producer)


def _direct_origin(value: str | None) -> DirectOriginKind | None:
    return None if value is None else DirectOriginKind(value)


def _identity_summary(identity: BotanicalIdentity) -> BotanicalIdentitySummary:
    response = BotanicalIdentityResponse.from_model(identity)
    return BotanicalIdentitySummary(id=response.id, display_label=response.display_label)


Origin = SeedLotSourceKind | DirectOriginKind | SourceKind | None


def _summaries(
    database: Session, keys: list[LineageKey]
) -> dict[LineageKey, tuple[LineageNode, Origin]]:
    """One batch per concrete type; each node with its own recorded origin kind."""
    grouped: dict[LineageKind, list[UUID]] = {
        "seed_lot": [],
        "sowing": [],
        "plant": [],
        "plant_group": [],
        "vegetative_lot": [],
        "propagation_attempt": [],
    }
    for kind, item_id in keys:
        grouped[kind].append(item_id)

    result: dict[LineageKey, tuple[LineageNode, Origin]] = {}
    if grouped["seed_lot"]:
        statement = (
            select(SeedLot, BotanicalIdentity)
            .join(BotanicalIdentity, BotanicalIdentity.id == SeedLot.botanical_identity_id)
            .where(SeedLot.id.in_(grouped["seed_lot"]))
        )
        for item, identity in database.execute(statement):
            result[("seed_lot", item.id)] = (
                SeedLotLineageNode(
                    id=item.id,
                    label=item.label,
                    lifecycle=item.lifecycle,
                    botanical_identity=_identity_summary(identity),
                ),
                SeedLotSourceKind(item.source_kind),
            )
    if grouped["sowing"]:
        for item in database.scalars(select(Sowing).where(Sowing.id.in_(grouped["sowing"]))):
            result[("sowing", item.id)] = (
                SowingLineageNode(id=item.id, label=item.label, lifecycle=item.lifecycle),
                None,
            )
    if grouped["plant"]:
        plant_statement = (
            select(Plant, BotanicalIdentity)
            .join(BotanicalIdentity, BotanicalIdentity.id == Plant.botanical_identity_id)
            .where(Plant.id.in_(grouped["plant"]))
        )
        for item, identity in database.execute(plant_statement):
            result[("plant", item.id)] = (
                PlantLineageNode(
                    id=item.id,
                    label=item.label,
                    lifecycle=item.lifecycle,
                    botanical_identity=_identity_summary(identity),
                ),
                _direct_origin(item.direct_origin_kind),
            )
    if grouped["plant_group"]:
        group_statement = (
            select(PlantGroup, BotanicalIdentity)
            .join(BotanicalIdentity, BotanicalIdentity.id == PlantGroup.botanical_identity_id)
            .where(PlantGroup.id.in_(grouped["plant_group"]))
        )
        for item, identity in database.execute(group_statement):
            result[("plant_group", item.id)] = (
                PlantGroupLineageNode(
                    id=item.id,
                    label=item.label,
                    lifecycle=item.lifecycle,
                    botanical_identity=_identity_summary(identity),
                ),
                _direct_origin(item.direct_origin_kind),
            )
    if grouped["vegetative_lot"]:
        lot_statement = (
            select(VegetativeLot, BotanicalIdentity)
            .join(BotanicalIdentity, BotanicalIdentity.id == VegetativeLot.botanical_identity_id)
            .where(VegetativeLot.id.in_(grouped["vegetative_lot"]))
        )
        for item, identity in database.execute(lot_statement):
            result[("vegetative_lot", item.id)] = (
                VegetativeLotLineageNode(
                    id=item.id,
                    label=item.label,
                    lifecycle=item.lifecycle,
                    botanical_identity=_identity_summary(identity),
                ),
                item.source_kind,
            )
    if grouped["propagation_attempt"]:
        for item in database.scalars(
            select(PropagationAttempt).where(
                PropagationAttempt.id.in_(grouped["propagation_attempt"])
            )
        ):
            result[("propagation_attempt", item.id)] = (
                PropagationAttemptLineageNode(
                    id=item.id,
                    label=item.label,
                    lifecycle=item.lifecycle,
                ),
                None,
            )
    return result


def lineage(database: Session, subject: LineageKey) -> LineageResponse:
    keys = _walk(database, subject)
    summaries = _summaries(database, keys)
    if any(key not in summaries for key in keys):
        raise RuntimeError("Persisted lineage references a missing concrete record")
    return LineageResponse(
        subject=summaries[keys[0]][0], ancestors=[summaries[key][0] for key in keys[1:]]
    )


# The explicit downstream edges: each child's own concrete source column. ``role`` is "seed"
# for a seed lot's producer, "pollen" for its cross's pollen parent (CROSS-001), else NULL.
# ACQUISITION-001 pins this column name and its values.
_CHILD_EDGES = """
    SELECT 'sowing'::text AS kind, id, 'seed_lot'::text AS parent_kind, seed_lot_id AS parent_id,
           NULL::text AS role
    FROM sowings
    UNION ALL
    SELECT 'plant', id, 'sowing', originating_sowing_id, NULL FROM plants
    WHERE originating_sowing_id IS NOT NULL
    UNION ALL
    SELECT 'plant_group', id, 'sowing', originating_sowing_id, NULL FROM plant_groups
    WHERE originating_sowing_id IS NOT NULL
    UNION ALL
    SELECT 'plant', id, 'plant_group', originating_plant_group_id, NULL FROM plants
    WHERE originating_plant_group_id IS NOT NULL
    UNION ALL
    SELECT 'seed_lot', id, 'plant', producer_plant_id, 'seed' FROM seed_lots
    WHERE producer_plant_id IS NOT NULL
    UNION ALL
    SELECT 'seed_lot', id, 'plant_group', producer_plant_group_id, 'seed' FROM seed_lots
    WHERE producer_plant_group_id IS NOT NULL
    UNION ALL
    SELECT 'seed_lot', lot.id, 'plant', cross_record.pollen_plant_id, 'pollen'
    FROM seed_lots AS lot JOIN crosses AS cross_record ON cross_record.id = lot.cross_id
    WHERE cross_record.pollen_plant_id IS NOT NULL
    UNION ALL
    SELECT 'seed_lot', lot.id, 'plant_group', cross_record.pollen_plant_group_id, 'pollen'
    FROM seed_lots AS lot JOIN crosses AS cross_record ON cross_record.id = lot.cross_id
    WHERE cross_record.pollen_plant_group_id IS NOT NULL
    UNION ALL
    SELECT 'vegetative_lot', id, 'plant', mother_plant_id, NULL FROM vegetative_lots
    WHERE mother_plant_id IS NOT NULL
    UNION ALL
    SELECT 'vegetative_lot', id, 'plant_group', mother_plant_group_id, NULL FROM vegetative_lots
    WHERE mother_plant_group_id IS NOT NULL
    UNION ALL
    SELECT 'propagation_attempt', id, 'vegetative_lot', vegetative_lot_id, NULL
    FROM propagation_attempts
    WHERE vegetative_lot_id IS NOT NULL
    UNION ALL
    SELECT 'plant', id, 'propagation_attempt', originating_propagation_attempt_id, NULL FROM plants
    WHERE originating_propagation_attempt_id IS NOT NULL
    UNION ALL
    SELECT 'plant_group', id, 'propagation_attempt', originating_propagation_attempt_id, NULL
    FROM plant_groups
    WHERE originating_propagation_attempt_id IS NOT NULL
"""

_CHILDREN = text(
    f"""
    SELECT edge.kind, edge.id, edge.role, count(*) OVER () AS total
    FROM ({_CHILD_EDGES}) AS edge
    WHERE edge.parent_kind = :kind AND edge.parent_id = CAST(:item_id AS uuid)
    ORDER BY array_position(
        ARRAY['sowing', 'plant_group', 'plant', 'seed_lot',
              'vegetative_lot', 'propagation_attempt'],
        edge.kind
    ), edge.id
    OFFSET :offset LIMIT :limit
    """
)

# Per-kind ID arrays keep each branch an indexable equality on its own source column.
_PARENT_COUNTS = text(
    """
    SELECT 'seed_lot' AS kind, seed_lot_id AS id, count(*) AS total FROM sowings
    WHERE seed_lot_id = ANY(CAST(:seed_lot AS uuid[]))
    GROUP BY seed_lot_id
    UNION ALL
    SELECT 'sowing', originating_sowing_id, count(*) FROM plants
    WHERE originating_sowing_id = ANY(CAST(:sowing AS uuid[]))
    GROUP BY originating_sowing_id
    UNION ALL
    SELECT 'sowing', originating_sowing_id, count(*) FROM plant_groups
    WHERE originating_sowing_id = ANY(CAST(:sowing AS uuid[]))
    GROUP BY originating_sowing_id
    UNION ALL
    SELECT 'plant_group', originating_plant_group_id, count(*) FROM plants
    WHERE originating_plant_group_id = ANY(CAST(:plant_group AS uuid[]))
    GROUP BY originating_plant_group_id
    UNION ALL
    SELECT 'plant_group', producer_plant_group_id, count(*) FROM seed_lots
    WHERE producer_plant_group_id = ANY(CAST(:plant_group AS uuid[]))
    GROUP BY producer_plant_group_id
    UNION ALL
    SELECT 'plant', producer_plant_id, count(*) FROM seed_lots
    WHERE producer_plant_id = ANY(CAST(:plant AS uuid[]))
    GROUP BY producer_plant_id
    UNION ALL
    SELECT 'plant', cross_record.pollen_plant_id, count(*)
    FROM seed_lots AS lot JOIN crosses AS cross_record ON cross_record.id = lot.cross_id
    WHERE cross_record.pollen_plant_id = ANY(CAST(:plant AS uuid[]))
    GROUP BY cross_record.pollen_plant_id
    UNION ALL
    SELECT 'plant_group', cross_record.pollen_plant_group_id, count(*)
    FROM seed_lots AS lot JOIN crosses AS cross_record ON cross_record.id = lot.cross_id
    WHERE cross_record.pollen_plant_group_id = ANY(CAST(:plant_group AS uuid[]))
    GROUP BY cross_record.pollen_plant_group_id
    UNION ALL
    SELECT 'plant', mother_plant_id, count(*) FROM vegetative_lots
    WHERE mother_plant_id = ANY(CAST(:plant AS uuid[]))
    GROUP BY mother_plant_id
    UNION ALL
    SELECT 'plant_group', mother_plant_group_id, count(*) FROM vegetative_lots
    WHERE mother_plant_group_id = ANY(CAST(:plant_group AS uuid[]))
    GROUP BY mother_plant_group_id
    UNION ALL
    SELECT 'vegetative_lot', vegetative_lot_id, count(*) FROM propagation_attempts
    WHERE vegetative_lot_id = ANY(CAST(:vegetative_lot AS uuid[]))
    GROUP BY vegetative_lot_id
    UNION ALL
    SELECT 'propagation_attempt', originating_propagation_attempt_id, count(*) FROM plants
    WHERE originating_propagation_attempt_id = ANY(CAST(:propagation_attempt AS uuid[]))
    GROUP BY originating_propagation_attempt_id
    UNION ALL
    SELECT 'propagation_attempt', originating_propagation_attempt_id, count(*) FROM plant_groups
    WHERE originating_propagation_attempt_id = ANY(CAST(:propagation_attempt AS uuid[]))
    GROUP BY originating_propagation_attempt_id
    """
)

_COUNT_CHILDREN = text(
    f"""
    SELECT count(*) FROM ({_CHILD_EDGES}) AS edge
    WHERE edge.parent_kind = :kind AND edge.parent_id = CAST(:item_id AS uuid)
    """
)

_CONVERSIONS = (
    select(HarvestSeedLotConversion, Harvest)
    .join(Inventory, Inventory.id == HarvestSeedLotConversion.inventory_id)
    .join(HarvestItem, HarvestItem.id == Inventory.harvest_item_id)
    .join(Harvest, Harvest.id == HarvestItem.harvest_id)
)

MAX_CHILDREN_PAGE = 100


def _partial(prefix: str, row: object) -> PartialDate:
    return PartialDate(
        precision=getattr(row, f"{prefix}_precision"),
        year=getattr(row, f"{prefix}_year"),
        month=getattr(row, f"{prefix}_month"),
        day=getattr(row, f"{prefix}_day"),
    )


def cross_evidence(
    database: Session,
    crosses: list[Cross],
    *,
    summaries: dict[LineageKey, tuple[LineageNode, Origin]] | None = None,
) -> dict[UUID, CrossEvidence]:
    """Typed evidence per cross: pollen-parent summaries (unless supplied) and external parents."""
    pollen_keys: list[LineageKey] = []
    for item in crosses:
        if item.pollen_plant_id is not None:
            pollen_keys.append(("plant", item.pollen_plant_id))
        elif item.pollen_plant_group_id is not None:
            pollen_keys.append(("plant_group", item.pollen_plant_group_id))
    known = summaries or {}
    missing = [key for key in pollen_keys if key not in known]
    summaries = {**known, **(_summaries(database, missing) if missing else {})}
    external_ids = [
        item.pollen_external_parent_id for item in crosses if item.pollen_external_parent_id
    ]
    externals: dict[UUID, ExternalParentSummary] = {}
    if external_ids:
        statement = (
            select(ExternalParent, BotanicalIdentity)
            .outerjoin(
                BotanicalIdentity, BotanicalIdentity.id == ExternalParent.botanical_identity_id
            )
            .where(ExternalParent.id.in_(external_ids))
        )
        for parent, identity in database.execute(statement):
            externals[parent.id] = external_parent_summary(parent, identity)
    result: dict[UUID, CrossEvidence] = {}
    for item in crosses:
        pollen = None
        if item.pollen_plant_id is not None:
            pollen = summaries[("plant", item.pollen_plant_id)][0]
        elif item.pollen_plant_group_id is not None:
            pollen = summaries[("plant_group", item.pollen_plant_group_id)][0]
        assert pollen is None or isinstance(pollen, (PlantLineageNode, PlantGroupLineageNode))
        result[item.id] = CrossEvidence(
            id=item.id,
            code=item.code,
            occurred_on=_partial("occurred_on", item),
            status=cast(CrossStatusValue, item.status),
            pollen_kind=cast(PollenKindValue, item.pollen_kind),
            pollen_parent=pollen,
            external_parent=externals.get(item.pollen_external_parent_id)
            if item.pollen_external_parent_id
            else None,
        )
    return result


def external_parent_summary(
    parent: ExternalParent, identity: BotanicalIdentity | None
) -> ExternalParentSummary:
    return ExternalParentSummary(
        id=parent.id,
        name=parent.name,
        botanical_identity=_identity_summary(identity) if identity else None,
    )


def _lot_crosses(database: Session, lot_ids: list[UUID]) -> dict[UUID, CrossEvidence]:
    if not lot_ids:
        return {}
    rows = list(
        database.execute(
            select(SeedLot.id, Cross)
            .join(Cross, Cross.id == SeedLot.cross_id)
            .where(SeedLot.id.in_(lot_ids))
        )
    )
    evidence = cross_evidence(database, [item for _, item in rows])
    return {lot_id: evidence[item.id] for lot_id, item in rows}


def _nodes(database: Session, keys: list[LineageKey]) -> dict[LineageKey, AncestryNode]:
    """Bounded batches: records, one grouped descendant count and one conversion lookup."""
    summaries = _summaries(database, keys)
    if any(key not in summaries for key in keys):
        raise RuntimeError("Persisted lineage references a missing concrete record")
    counts: dict[LineageKey, int] = {}
    if keys:
        ids: dict[str, list[UUID]] = {kind: [] for kind in _MODELS}
        for kind, item_id in keys:
            ids[kind].append(item_id)
        for row in database.execute(_PARENT_COUNTS, ids).mappings():
            key = (cast(LineageKind, row["kind"]), cast(UUID, row["id"]))
            counts[key] = counts.get(key, 0) + int(row["total"])
    lot_ids = [item_id for kind, item_id in keys if kind == "seed_lot"]
    evidence: dict[UUID, HarvestConversionEvidence] = {}
    if lot_ids:
        statement = _CONVERSIONS.where(HarvestSeedLotConversion.seed_lot_id.in_(lot_ids))
        for conversion, harvest in database.execute(statement):
            evidence[conversion.seed_lot_id] = HarvestConversionEvidence(
                conversion_id=conversion.id,
                status=cast(Literal["applied", "reversed"], conversion.status),
                harvest_id=harvest.id,
                harvest_label=harvest.label,
                harvested_on=None
                if harvest.occurred_on_precision is None
                else PartialDate(
                    precision=harvest.occurred_on_precision,
                    year=harvest.occurred_on_year,
                    month=harvest.occurred_on_month,
                    day=harvest.occurred_on_day,
                ),
            )
    crosses = _lot_crosses(database, lot_ids)
    return {
        key: AncestryNode(
            record=summaries[key][0],
            origin=summaries[key][1],
            harvest_conversion=evidence.get(key[1]) if key[0] == "seed_lot" else None,
            cross=crosses.get(key[1]) if key[0] == "seed_lot" else None,
            descendant_count=counts.get(key, 0),
        )
        for key in keys
    }


_MODELS = {
    "seed_lot": SeedLot,
    "sowing": Sowing,
    "plant": Plant,
    "plant_group": PlantGroup,
    "vegetative_lot": VegetativeLot,
    "propagation_attempt": PropagationAttempt,
}


def exists(database: Session, subject: LineageKey) -> bool:
    return database.get(_MODELS[subject[0]], subject[1]) is not None


def children(
    database: Session, parent: LineageKey, *, offset: int = 0, limit: int = 25
) -> AncestryChildren:
    limit = min(limit, MAX_CHILDREN_PAGE)
    rows = list(
        database.execute(
            _CHILDREN,
            {"kind": parent[0], "item_id": parent[1], "offset": offset, "limit": limit},
        ).mappings()
    )
    keys = [(cast(LineageKind, row["kind"]), cast(UUID, row["id"])) for row in rows]
    roles = {key: row["role"] for key, row in zip(keys, rows, strict=True)}
    if rows:
        total = int(rows[0]["total"])
    else:
        # An offset past the end returns no rows; the total still comes from the edges.
        total = int(
            database.execute(
                _COUNT_CHILDREN, {"kind": parent[0], "item_id": parent[1]}
            ).scalar_one()
        )
    nodes = _nodes(database, keys)
    return AncestryChildren(
        total=total,
        offset=offset,
        limit=limit,
        items=[nodes[key].model_copy(update={"edge_role": roles[key]}) for key in keys],
    )


def ancestry(database: Session, subject: LineageKey, *, limit: int = 25) -> AncestryResponse:
    """Recorded upstream chain (nearest first) and the first page of immediate descendants."""
    keys = _walk(database, subject)
    nodes = _nodes(database, keys)
    return AncestryResponse(
        focus=nodes[keys[0]],
        ancestors=[nodes[key] for key in keys[1:]],
        children=children(database, subject, limit=limit),
    )


# Every record of one identity. Sowings and attempts carry no identity of their own and
# belong to the identity of their own source lot.
_IDENTITY_MEMBERS = text(
    """
    SELECT 'seed_lot'::text AS kind, id FROM seed_lots
    WHERE botanical_identity_id = CAST(:identity_id AS uuid)
    UNION ALL
    SELECT 'sowing', sowing.id FROM sowings AS sowing
    JOIN seed_lots AS lot ON lot.id = sowing.seed_lot_id
    WHERE lot.botanical_identity_id = CAST(:identity_id AS uuid)
    UNION ALL
    SELECT 'plant_group', id FROM plant_groups
    WHERE botanical_identity_id = CAST(:identity_id AS uuid)
    UNION ALL
    SELECT 'plant', id FROM plants
    WHERE botanical_identity_id = CAST(:identity_id AS uuid)
    UNION ALL
    SELECT 'vegetative_lot', id FROM vegetative_lots
    WHERE botanical_identity_id = CAST(:identity_id AS uuid)
    UNION ALL
    SELECT 'propagation_attempt', attempt.id FROM propagation_attempts AS attempt
    JOIN vegetative_lots AS lot ON lot.id = attempt.vegetative_lot_id
    WHERE lot.botanical_identity_id = CAST(:identity_id AS uuid)
    """
)

_KIND_ORDER: tuple[LineageKind, ...] = (
    "seed_lot",
    "sowing",
    "plant_group",
    "plant",
    "vegetative_lot",
    "propagation_attempt",
)

# Explicit edges touching any member, from the same source columns as the explorer.
_IDENTITY_EDGES = text(
    f"""
    WITH members AS ({_IDENTITY_MEMBERS.text})
    SELECT edge.parent_kind, edge.parent_id, edge.kind AS child_kind, edge.id AS child_id,
           edge.role
    FROM ({_CHILD_EDGES}) AS edge
    WHERE EXISTS (
        SELECT 1 FROM members WHERE members.kind = edge.kind AND members.id = edge.id
    ) OR EXISTS (
        SELECT 1 FROM members
        WHERE members.kind = edge.parent_kind AND members.id = edge.parent_id
    )
    ORDER BY edge.parent_kind, edge.parent_id, edge.kind, edge.id
    """
)

MAX_IDENTITY_GRAPH = 500

# Sowings have no photo of their own in the model.
_PhotoKind = Literal["seed_lot", "plant", "plant_group", "vegetative_lot", "propagation_attempt"]
_PHOTO_KINDS: tuple[_PhotoKind, ...] = get_args(_PhotoKind)


def _stored_covers(database: Session, identity_ids: set[UUID]) -> dict[UUID, str]:
    """Covers with a copy in Florabase; a remote-only cover is never returned."""
    statement = (
        select(
            BotanicalIdentityCoverImage.botanical_identity_id,
            MediaAsset.id,
            Attachment.sha256,
        )
        .join(MediaAsset, MediaAsset.id == BotanicalIdentityCoverImage.media_asset_id)
        .join(Attachment, Attachment.id == MediaAsset.attachment_id)
        .where(
            BotanicalIdentityCoverImage.botanical_identity_id.in_(identity_ids),
            MediaAsset.state == "active",
            Attachment.state == AttachmentState.ACTIVE,
        )
    )
    return {
        identity_id: f"/api/v1/media-assets/{asset_id}/thumbnail?v={checksum}"
        for identity_id, asset_id, checksum in database.execute(statement)
    }


def _photos(
    database: Session,
    identity_id: UUID,
    nodes: dict[LineageKey, AncestryNode],
    members: set[LineageKey],
) -> dict[LineageKey, LineagePhoto]:
    """The record's primary photo, else its species' cover; the same order as RecordVisual.

    A fixed number of queries for the whole graph: at most three per kind and one for covers.
    """
    photos: dict[LineageKey, LineagePhoto] = {}
    for kind in _PHOTO_KINDS:
        ids = [item_id for node_kind, item_id in nodes if node_kind == kind]
        for item_id, summary in primary_summaries(database, kind, ids).items():
            # An external reference without a stored copy stays remote: not shown here.
            if summary.thumbnail_url and summary.thumbnail_url.startswith("/api/"):
                photos[(kind, item_id)] = LineagePhoto(
                    thumbnail_url=summary.thumbnail_url, source="record"
                )
    identities: dict[LineageKey, UUID] = {}
    for key, node in nodes.items():
        summary_identity = getattr(node.record, "botanical_identity", None)
        if summary_identity is not None:
            identities[key] = summary_identity.id
        elif key in members:
            # Sowings and attempts belong to the identity through their source.
            identities[key] = identity_id
    missing = {identities[key] for key in nodes if key not in photos and key in identities}
    covers = _stored_covers(database, missing) if missing else {}
    for key, owner in identities.items():
        if key not in photos and owner in covers:
            photos[key] = LineagePhoto(thumbnail_url=covers[owner], source="identity_cover")
    return photos


def identity_graph(
    database: Session, identity: BotanicalIdentity, *, limit: int = MAX_IDENTITY_GRAPH
) -> IdentityLineageGraph:
    """The identity's records with their explicit edges; never infers a relationship.

    A large identity is truncated to ``limit`` records (oldest first per kind); an edge is kept
    only when each end is a returned record or a record outside the identity, so truncation
    never presents a member of the identity as foreign.
    """
    limit = min(limit, MAX_IDENTITY_GRAPH)
    params = {"identity_id": identity.id}
    members = sorted(
        (
            (cast(LineageKind, row["kind"]), cast(UUID, row["id"]))
            for row in database.execute(_IDENTITY_MEMBERS, params).mappings()
        ),
        key=lambda key: (_KIND_ORDER.index(key[0]), key[1]),
    )
    member_set = set(members)
    returned = members[:limit]
    returned_set = set(returned)
    edges: list[LineageEdge] = []
    external: dict[LineageKey, None] = {}
    for row in database.execute(_IDENTITY_EDGES, params).mappings():
        parent = (cast(LineageKind, row["parent_kind"]), cast(UUID, row["parent_id"]))
        child = (cast(LineageKind, row["child_kind"]), cast(UUID, row["child_id"]))
        # The query only returns edges touching a member, so a kept edge has a returned end.
        if not all(end in returned_set or end not in member_set for end in (parent, child)):
            continue
        for end in (parent, child):
            if end not in member_set:
                external[end] = None
        edges.append(
            LineageEdge(
                parent_kind=parent[0],
                parent_id=parent[1],
                child_kind=child[0],
                child_id=child[1],
                role=row["role"],
            )
        )
    keys = [*returned, *external]
    nodes = _nodes(database, keys)
    photos = _photos(database, identity.id, nodes, returned_set)
    return IdentityLineageGraph(
        botanical_identity=_identity_summary(identity),
        total=len(members),
        limit=limit,
        truncated=len(members) > len(returned),
        nodes=[
            IdentityLineageNode(
                **nodes[key].model_dump(),
                in_identity=key in returned_set,
                photo=photos.get(key),
            )
            for key in keys
        ],
        edges=edges,
    )
