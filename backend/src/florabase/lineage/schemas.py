from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field

from florabase.cuttings.model import AttemptLifecycle, LotLifecycle, SourceKind
from florabase.plants.model import DirectOriginKind, PlantGroupLifecycle, PlantLifecycle
from florabase.seed_lots.model import SeedLotLifecycle, SeedLotSourceKind
from florabase.seed_lots.schemas import PartialDate
from florabase.sowings.model import SowingLifecycle

LineageKind = Literal[
    "seed_lot", "sowing", "plant", "plant_group", "vegetative_lot", "propagation_attempt"
]


class BotanicalIdentitySummary(BaseModel):
    id: UUID
    display_label: str


class SeedLotLineageNode(BaseModel):
    kind: Literal["seed_lot"] = "seed_lot"
    id: UUID
    label: str | None
    lifecycle: SeedLotLifecycle
    botanical_identity: BotanicalIdentitySummary


class SowingLineageNode(BaseModel):
    kind: Literal["sowing"] = "sowing"
    id: UUID
    label: str | None
    lifecycle: SowingLifecycle


class PlantLineageNode(BaseModel):
    kind: Literal["plant"] = "plant"
    id: UUID
    label: str | None
    lifecycle: PlantLifecycle
    botanical_identity: BotanicalIdentitySummary


class PlantGroupLineageNode(BaseModel):
    kind: Literal["plant_group"] = "plant_group"
    id: UUID
    label: str | None
    lifecycle: PlantGroupLifecycle
    botanical_identity: BotanicalIdentitySummary


class VegetativeLotLineageNode(BaseModel):
    kind: Literal["vegetative_lot"] = "vegetative_lot"
    id: UUID
    label: str | None
    lifecycle: LotLifecycle
    botanical_identity: BotanicalIdentitySummary


class PropagationAttemptLineageNode(BaseModel):
    kind: Literal["propagation_attempt"] = "propagation_attempt"
    id: UUID
    label: str | None
    lifecycle: AttemptLifecycle


LineageNode = Annotated[
    SeedLotLineageNode
    | SowingLineageNode
    | PlantLineageNode
    | PlantGroupLineageNode
    | VegetativeLotLineageNode
    | PropagationAttemptLineageNode,
    Field(discriminator="kind"),
]


class LineageResponse(BaseModel):
    subject: LineageNode
    ancestors: list[LineageNode]


class HarvestConversionEvidence(BaseModel):
    """The explicit HARVEST-003 conversion that recorded a SeedLot's producer."""

    conversion_id: UUID
    status: Literal["applied", "reversed"]
    harvest_id: UUID
    harvest_label: str | None
    harvested_on: PartialDate | None


# CROSS-001: a seed lot's producer is the "seed" edge, its cross's pollen parent the "pollen"
# edge; every other recorded edge has no role. ACQUISITION-001 pins these values.
EdgeRole = Literal["seed", "pollen"]
PollenKindValue = Literal["plant", "plant_group", "external", "open", "unknown", "self"]
CrossStatusValue = Literal["pollinated", "set", "failed", "harvested"]


class ExternalParentSummary(BaseModel):
    id: UUID
    name: str
    botanical_identity: BotanicalIdentitySummary | None


class CrossEvidence(BaseModel):
    """The recorded cross of a seed lot: its pollen parent is the second (pollen) edge."""

    id: UUID
    code: str | None
    occurred_on: PartialDate
    status: CrossStatusValue
    pollen_kind: PollenKindValue
    # Set for pollen kinds plant / plant_group.
    pollen_parent: PlantLineageNode | PlantGroupLineageNode | None
    # Set for pollen kind external.
    external_parent: ExternalParentSummary | None


class AncestryNode(BaseModel):
    record: LineageNode
    # The record's own recorded origin kind; absent for Sowings and records with a recorded source.
    origin: SeedLotSourceKind | DirectOriginKind | SourceKind | None
    harvest_conversion: HarvestConversionEvidence | None
    # Seed lots only: the cross whose pollen parent is this lot's second parent.
    cross: CrossEvidence | None = None
    # Descendant pages only: the role of the edge from the requested parent to this child.
    edge_role: EdgeRole | None = None
    descendant_count: int


class AncestryChildren(BaseModel):
    total: int
    offset: int
    limit: int
    items: list[AncestryNode]


class AncestryResponse(BaseModel):
    focus: AncestryNode
    # Nearest first, exactly as the recorded upstream walk.
    ancestors: list[AncestryNode]
    children: AncestryChildren


class LineagePhoto(BaseModel):
    """A stored thumbnail: the record's own photo, or its species' cover as a reference."""

    thumbnail_url: str
    source: Literal["record", "identity_cover"]


class IdentityLineageNode(AncestryNode):
    photo: LineagePhoto | None = None
    # False for a record outside the identity that one of its records is explicitly linked to.
    in_identity: bool


class LineageEdge(BaseModel):
    """One explicit recorded source relationship: the child's own source column."""

    parent_kind: LineageKind
    parent_id: UUID
    child_kind: LineageKind
    child_id: UUID
    role: EdgeRole | None = None


class IdentityLineageGraph(BaseModel):
    """Every record of one BotanicalIdentity and only its explicitly recorded relationships.

    Sharing the identity is not lineage: records without an edge stay unconnected.
    """

    botanical_identity: BotanicalIdentitySummary
    # Records belonging to the identity (Sowings and attempts through their own source lot).
    total: int
    limit: int
    truncated: bool
    nodes: list[IdentityLineageNode]
    edges: list[LineageEdge]


# origin: a member without a recorded parent (its leaf names the recorded origin).
PedigreeLinkRole = Literal["seed", "pollen", "clone", "group", "origin"]
PedigreeLeafKind = Literal[
    "external", "open", "unknown", "self", "direct_origin", "acquired", "not_recorded"
]


class PedigreeLeaf(BaseModel):
    """A parent with no recorded collection lineage of its own."""

    kind: PedigreeLeafKind
    label: str
    # external: the external parent; direct_origin / acquired: the recorded origin kind.
    external_parent: ExternalParentSummary | None = None
    origin: SeedLotSourceKind | DirectOriginKind | SourceKind | None = None


class PedigreeLink(BaseModel):
    """One parent of one pedigree member. Intermediate records collapse into ``via_*``."""

    child: str
    role: PedigreeLinkRole
    # 1 = the subject's parents. Clone and group links stay in the child's generation.
    generation: int
    parent: str | None
    leaf: PedigreeLeaf | None
    via_seed_lot: SeedLotLineageNode | None = None
    via_cross: CrossEvidence | None = None
    via_sowing: SowingLineageNode | None = None
    via_vegetative_lot: VegetativeLotLineageNode | None = None


class PedigreeMember(BaseModel):
    key: str
    record: LineageNode


class PedigreeResponse(BaseModel):
    """Both parents per generation; a member reached twice is listed once and linked by key."""

    subject: str
    generations: int
    members: list[PedigreeMember]
    links: list[PedigreeLink]
    # True when recorded ancestry continues beyond ``generations``.
    truncated: bool
