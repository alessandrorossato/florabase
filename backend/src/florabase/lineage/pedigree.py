"""Two-line pedigree (CROSS-001): both parents per generation, from recorded edges only.

One recursive statement collects every recorded edge up to ``generations`` seed steps (plus one
more, to detect truncation); then the bounded per-type summaries, one cross batch and one external
parent batch. The statement count does not depend on depth.
"""

from typing import cast
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from florabase.crosses.model import Cross
from florabase.lineage.schemas import (
    CrossEvidence,
    EdgeRole,
    LineageKind,
    LineageNode,
    PedigreeLeaf,
    PedigreeLink,
    PedigreeLinkRole,
    PedigreeMember,
    PedigreeResponse,
    SeedLotLineageNode,
    SowingLineageNode,
    VegetativeLotLineageNode,
)
from florabase.lineage.service import LineageKey, Origin, _summaries, cross_evidence
from florabase.seed_lots.model import SeedLot

MIN_GENERATIONS = 2
MAX_GENERATIONS = 6
DEFAULT_GENERATIONS = 4

_EDGES = text(
    """
    WITH RECURSIVE pedigree(kind, id, generation, path, from_kind, from_id, role) AS (
        SELECT CAST(:kind AS text), CAST(:item_id AS uuid), 0,
               ARRAY[CAST(:kind AS text) || ':' || CAST(:item_id AS text)],
               NULL::text, NULL::uuid, NULL::text
        UNION ALL
        SELECT next.kind, next.id,
               walk.generation + CASE WHEN walk.kind = 'seed_lot' THEN 1 ELSE 0 END,
               array_append(walk.path, next.kind || ':' || CAST(next.id AS text)),
               walk.kind, walk.id, next.role
        FROM pedigree AS walk
        CROSS JOIN LATERAL (
            SELECT 'plant'::text AS kind, lot.producer_plant_id AS id, 'seed'::text AS role
            FROM seed_lots AS lot
            WHERE walk.kind = 'seed_lot' AND lot.id = walk.id
              AND lot.producer_plant_id IS NOT NULL
            UNION ALL
            SELECT 'plant_group', lot.producer_plant_group_id, 'seed'
            FROM seed_lots AS lot
            WHERE walk.kind = 'seed_lot' AND lot.id = walk.id
              AND lot.producer_plant_group_id IS NOT NULL
            UNION ALL
            SELECT 'plant', cross_record.pollen_plant_id, 'pollen'
            FROM seed_lots AS lot
            JOIN crosses AS cross_record ON cross_record.id = lot.cross_id
            WHERE walk.kind = 'seed_lot' AND lot.id = walk.id
              AND cross_record.pollen_plant_id IS NOT NULL
            UNION ALL
            SELECT 'plant_group', cross_record.pollen_plant_group_id, 'pollen'
            FROM seed_lots AS lot
            JOIN crosses AS cross_record ON cross_record.id = lot.cross_id
            WHERE walk.kind = 'seed_lot' AND lot.id = walk.id
              AND cross_record.pollen_plant_group_id IS NOT NULL
            UNION ALL
            SELECT 'sowing', plant.originating_sowing_id, NULL
            FROM plants AS plant
            WHERE walk.kind = 'plant' AND plant.id = walk.id
              AND plant.originating_sowing_id IS NOT NULL
            UNION ALL
            SELECT 'plant_group', plant.originating_plant_group_id, NULL
            FROM plants AS plant
            WHERE walk.kind = 'plant' AND plant.id = walk.id
              AND plant.originating_plant_group_id IS NOT NULL
            UNION ALL
            SELECT 'propagation_attempt', plant.originating_propagation_attempt_id, NULL
            FROM plants AS plant
            WHERE walk.kind = 'plant' AND plant.id = walk.id
              AND plant.originating_propagation_attempt_id IS NOT NULL
            UNION ALL
            SELECT 'sowing', plant_group.originating_sowing_id, NULL
            FROM plant_groups AS plant_group
            WHERE walk.kind = 'plant_group' AND plant_group.id = walk.id
              AND plant_group.originating_sowing_id IS NOT NULL
            UNION ALL
            SELECT 'propagation_attempt', plant_group.originating_propagation_attempt_id, NULL
            FROM plant_groups AS plant_group
            WHERE walk.kind = 'plant_group' AND plant_group.id = walk.id
              AND plant_group.originating_propagation_attempt_id IS NOT NULL
            UNION ALL
            SELECT 'seed_lot', sowing.seed_lot_id, NULL
            FROM sowings AS sowing
            WHERE walk.kind = 'sowing' AND sowing.id = walk.id
            UNION ALL
            SELECT 'vegetative_lot', attempt.vegetative_lot_id, NULL
            FROM propagation_attempts AS attempt
            WHERE walk.kind = 'propagation_attempt' AND attempt.id = walk.id
            UNION ALL
            SELECT 'plant', lot.mother_plant_id, NULL
            FROM vegetative_lots AS lot
            WHERE walk.kind = 'vegetative_lot' AND lot.id = walk.id
              AND lot.mother_plant_id IS NOT NULL
            UNION ALL
            SELECT 'plant_group', lot.mother_plant_group_id, NULL
            FROM vegetative_lots AS lot
            WHERE walk.kind = 'vegetative_lot' AND lot.id = walk.id
              AND lot.mother_plant_group_id IS NOT NULL
        ) AS next
        WHERE NOT (next.kind || ':' || CAST(next.id AS text) = ANY(walk.path))
          AND (walk.kind <> 'seed_lot' OR walk.generation <= :generations)
    )
    SELECT DISTINCT from_kind, from_id, kind, id, role
    FROM pedigree
    WHERE from_kind IS NOT NULL
    """
)

_LEAF_LABELS = {
    "open": "Open pollinated",
    "unknown": "Unknown pollen parent",
    "self": "Self-pollinated",
    "not_recorded": "Pollen parent not recorded",
}


def member_key(key: LineageKey) -> str:
    return f"{key[0]}:{key[1]}"


class _Builder:
    def __init__(
        self,
        parents: dict[LineageKey, list[tuple[LineageKey, EdgeRole | None]]],
        summaries: dict[LineageKey, tuple[LineageNode, Origin]],
        crosses: dict[UUID, CrossEvidence],
        generations: int,
    ) -> None:
        self.parents = parents
        self.summaries = summaries
        self.crosses = crosses
        self.generations = generations
        self.members: dict[LineageKey, None] = {}
        self.expanded: set[LineageKey] = set()
        self.links: list[PedigreeLink] = []
        self.truncated = False

    def _record(self, key: LineageKey) -> LineageNode:
        return self.summaries[key][0]

    def _origin(self, key: LineageKey) -> Origin:
        return self.summaries[key][1]

    def _single(self, key: LineageKey, kind: LineageKind) -> LineageKey | None:
        return next((parent for parent, _ in self.parents.get(key, []) if parent[0] == kind), None)

    def member(self, key: LineageKey, generation: int) -> None:
        self.members[key] = None
        if key in self.expanded:
            return
        self.expanded.add(key)
        if key[0] == "seed_lot":
            self._seed_lot(key, key, generation, None)
            return
        child = member_key(key)
        found = False
        for parent, _ in self.parents.get(key, []):
            if parent[0] == "plant_group" and key[0] == "plant":
                found = True
                self._link(child, "group", generation, parent=parent)
                self.member(parent, generation)
            elif parent[0] == "sowing":
                found = True
                lot = self._single(parent, "seed_lot")
                if lot is not None:
                    sowing = self._record(parent)
                    assert isinstance(sowing, SowingLineageNode)
                    self._seed_lot(key, lot, generation, sowing)
            elif parent[0] == "propagation_attempt":
                found = True
                self._clone(key, parent, generation)
        if not found:
            self._leaf(child, "origin", generation, "direct_origin", self._origin(key))

    def _clone(self, key: LineageKey, attempt: LineageKey, generation: int) -> None:
        lot = self._single(attempt, "vegetative_lot")
        if lot is None:
            return
        via = self._record(lot)
        assert isinstance(via, VegetativeLotLineageNode)
        mother = next(iter(self.parents.get(lot, [])), None)
        if mother is None:
            self._leaf(
                member_key(key),
                "clone",
                generation,
                "acquired",
                self._origin(lot),
                via={"via_vegetative_lot": via},
            )
            return
        self._link(
            member_key(key), "clone", generation, parent=mother[0], via={"via_vegetative_lot": via}
        )
        self.member(mother[0], generation)

    def _seed_lot(
        self,
        child_key: LineageKey,
        lot: LineageKey,
        generation: int,
        sowing: SowingLineageNode | None,
    ) -> None:
        child = member_key(child_key)
        via_lot = None if child_key == lot else self._record(lot)
        assert via_lot is None or isinstance(via_lot, SeedLotLineageNode)
        cross = self.crosses.get(lot[1])
        roles = {role: parent for parent, role in self.parents.get(lot, [])}
        next_generation = generation + 1
        if next_generation > self.generations:
            if roles:
                self.truncated = True
            return
        via: dict[str, object] = {"via_seed_lot": via_lot, "via_sowing": sowing, "via_cross": cross}
        seed = roles.get("seed")
        if seed is not None:
            self._link(child, "seed", next_generation, parent=seed, via=via)
            self.member(seed, next_generation)
        else:
            self._leaf(child, "seed", next_generation, "acquired", self._origin(lot), via=via)
        pollen = roles.get("pollen")
        if pollen is not None:
            self._link(child, "pollen", next_generation, parent=pollen, via=via)
            self.member(pollen, next_generation)
        elif cross is not None and cross.pollen_kind == "external":
            assert cross.external_parent is not None
            self.links.append(
                PedigreeLink(
                    child=child,
                    role="pollen",
                    generation=next_generation,
                    parent=None,
                    leaf=PedigreeLeaf(
                        kind="external",
                        label=cross.external_parent.name,
                        external_parent=cross.external_parent,
                    ),
                    **via,
                )
            )
        else:
            kind = cross.pollen_kind if cross is not None else "not_recorded"
            self._leaf(child, "pollen", next_generation, kind, None, via=via)

    def _link(
        self,
        child: str,
        role: PedigreeLinkRole,
        generation: int,
        *,
        parent: LineageKey,
        via: dict[str, object] | None = None,
    ) -> None:
        self.links.append(
            PedigreeLink.model_validate(
                {
                    "child": child,
                    "role": role,
                    "generation": generation,
                    "parent": member_key(parent),
                    "leaf": None,
                    **(via or {}),
                }
            )
        )

    def _leaf(
        self,
        child: str,
        role: PedigreeLinkRole,
        generation: int,
        kind: str,
        origin: Origin,
        via: dict[str, object] | None = None,
    ) -> None:
        label = _LEAF_LABELS.get(kind) or (
            "Recorded without a collection parent" if kind == "direct_origin" else "Acquired"
        )
        self.links.append(
            PedigreeLink.model_validate(
                {
                    "child": child,
                    "role": role,
                    "generation": generation,
                    "parent": None,
                    "leaf": PedigreeLeaf.model_validate(
                        {"kind": kind, "label": label, "origin": origin}
                    ),
                    **(via or {}),
                }
            )
        )


def pedigree(
    database: Session, subject: LineageKey, *, generations: int = DEFAULT_GENERATIONS
) -> PedigreeResponse:
    generations = max(MIN_GENERATIONS, min(MAX_GENERATIONS, generations))
    rows = database.execute(
        _EDGES, {"kind": subject[0], "item_id": subject[1], "generations": generations}
    ).mappings()
    parents: dict[LineageKey, list[tuple[LineageKey, EdgeRole | None]]] = {}
    keys: dict[LineageKey, None] = {subject: None}
    for row in rows:
        child = (cast(LineageKind, row["from_kind"]), cast(UUID, row["from_id"]))
        parent = (cast(LineageKind, row["kind"]), cast(UUID, row["id"]))
        parents.setdefault(child, []).append((parent, cast(EdgeRole | None, row["role"])))
        keys[child] = None
        keys[parent] = None
    for entries in parents.values():
        entries.sort(key=lambda entry: (entry[1] or "", entry[0][0], str(entry[0][1])))
    summaries = _summaries(database, list(keys))
    if any(key not in summaries for key in keys):
        raise RuntimeError("Persisted lineage references a missing concrete record")
    lot_ids = [item_id for kind, item_id in keys if kind == "seed_lot"]
    crosses: dict[UUID, CrossEvidence] = {}
    if lot_ids:
        lot_rows = list(
            database.execute(
                select(SeedLot.id, Cross)
                .join(Cross, Cross.id == SeedLot.cross_id)
                .where(SeedLot.id.in_(lot_ids))
            )
        )
        evidence = cross_evidence(database, [item for _, item in lot_rows], summaries=summaries)
        crosses = {lot_id: evidence[item.id] for lot_id, item in lot_rows}
    builder = _Builder(parents, summaries, crosses, generations)
    builder.member(subject, 0)
    return PedigreeResponse(
        subject=member_key(subject),
        generations=generations,
        members=[
            PedigreeMember(key=member_key(key), record=summaries[key][0]) for key in builder.members
        ],
        links=builder.links,
        truncated=builder.truncated,
    )
