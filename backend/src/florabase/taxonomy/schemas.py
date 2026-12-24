from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from florabase.explore.schemas import CollectionIdentity
from florabase.taxonomy.source import WfoMetadata, WfoTaxon

TaxonomyConfirmMethod = Literal["manual_confirm", "catalog_selection", "bulk_recheck"]


class TaxonomyRecheckAudit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    method: Literal["bulk_recheck"] = "bulk_recheck"
    at: datetime
    wfo_version: str


class TaxonomyEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: WfoMetadata
    taxon: WfoTaxon
    classification: list[WfoTaxon]
    identity_updated_at: datetime
    # Names at confirmation time (TAXONOMY-005); absent in older evidence.
    identity_scientific_name: str | None = None
    identity_cultivar_name: str | None = None
    method: TaxonomyConfirmMethod | None = None
    last_recheck: TaxonomyRecheckAudit | None = None


class TaxonomyLink(BaseModel):
    version: UUID
    evidence: TaxonomyEvidence
    confirmed_at: datetime
    stale: bool


class TaxonomyLinkWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_taxon_id: str = Field(pattern=r"^wfo-[0-9]{10}$")
    checksum: str = Field(min_length=64, max_length=64)
    expected_version: UUID | None
    identity_updated_at: datetime


class TaxonomyCover(BaseModel):
    asset_id: UUID
    thumbnail_url: str
    attribution: str | None
    licence_label: str | None
    licence_url: str | None
    source_url: str | None


class TaxonomyIdentity(CollectionIdentity):
    cover: TaxonomyCover | None = None
    source_taxon_id: str | None = None
    classification_ids: list[str] = Field(default_factory=list)
    unresolved_reason: str | None = None
    synonym_of: str | None = None


class TaxonomyCounts(BaseModel):
    represented: int = 0
    living: int = 0
    current: int = 0
    historical: int = 0


class TaxonomyNode(BaseModel):
    taxon: WfoTaxon
    parent_id: str | None
    counts: TaxonomyCounts
    identity_ids: list[UUID]


class TaxonomyTree(BaseModel):
    source: WfoMetadata | None = None
    source_available: bool
    source_preparing: bool = False
    message: str | None = None
    identities: list[TaxonomyIdentity]
    nodes: list[TaxonomyNode]
    counts: TaxonomyCounts
    unresolved: int


class TaxonomyNodeDetail(BaseModel):
    node: TaxonomyNode
    represented_genera: list[WfoTaxon]
    identities: list[TaxonomyIdentity]


class TaxonomyRelated(BaseModel):
    identity: TaxonomyIdentity
    relation: Literal["Same source taxon", "Same genus", "Same family", "Same order"]


class IdentityTaxonomy(BaseModel):
    source_available: bool
    source_preparing: bool = False
    source: WfoMetadata | None = None
    message: str | None = None
    link: TaxonomyLink | None = None
    related: list[TaxonomyRelated] = Field(default_factory=list)


RecheckScope = Literal["represented", "all"]
RecheckOutcome = Literal["ok", "refresh", "link", "wcvp", "review", "unavailable"]
RecheckActionOutcome = Literal["refresh", "link", "wcvp"]
RecheckApplyEntryStatus = Literal["applied", "skipped_changed", "failed"]


class RecheckCandidateHint(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider: Literal["wfo", "wcvp_v16"]
    external_id: str
    scientific_name: str
    authorship: str
    rank: str
    taxonomic_status: str
    accepted_scientific_name: str | None = None


class RecheckActionItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_id: UUID
    outcome: RecheckActionOutcome
    target_wfo_id: str | None = Field(default=None, pattern=r"^wfo-[0-9]{10}$")
    target_wcvp_id: str | None = Field(default=None, min_length=1, max_length=255)
    identity_updated_at: datetime
    expected_wfo_version: UUID | None = None


class RecheckReviewItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_id: UUID
    display_label: str
    scientific_name: str
    cultivar_name: str | None = None
    common_name: str | None = None
    reason_code: str
    reason_sentence: str
    candidates: list[RecheckCandidateHint] = Field(default_factory=list)


class RecheckCounts(BaseModel):
    model_config = ConfigDict(extra="forbid")
    total: int = 0
    ok: int = 0
    refresh: int = 0
    link: int = 0
    wcvp: int = 0
    review: int = 0
    # Left alone because the owner excluded WFO on the record.
    excluded: int = 0


class TaxonomyRecheckPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scope: RecheckScope = "represented"
    identity_ids: list[UUID] | None = Field(default=None, max_length=5000)


class TaxonomyRecheckPreviewResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scope: RecheckScope
    source_available: bool
    source_preparing: bool = False
    source_message: str | None = None
    wfo_version: str | None = None
    wfo_checksum: str | None = None
    wcvp_available: bool = False
    wcvp_preparing: bool = False
    wcvp_version: str | None = None
    wcvp_checksum: str | None = None
    counts: RecheckCounts
    actions: list[RecheckActionItem] = Field(default_factory=list)
    review_items: list[RecheckReviewItem] = Field(default_factory=list)
    confirmation_token: str | None = None


def _default_recheck_outcomes() -> list[RecheckActionOutcome]:
    return ["refresh", "link", "wcvp"]


class TaxonomyRecheckApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmation_token: str = Field(min_length=1, max_length=512)
    outcomes: list[RecheckActionOutcome] = Field(default_factory=_default_recheck_outcomes)
    actions: list[RecheckActionItem] = Field(default_factory=list, max_length=5000)
    identity_ids: list[UUID] | None = Field(default=None, max_length=5000)


class RecheckApplyEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_id: UUID
    outcome: RecheckActionOutcome
    status: RecheckApplyEntryStatus
    message: str | None = None
    native_range_applied: int = 0


class TaxonomyRecheckApplyResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    applied: int = 0
    skipped_changed: int = 0
    failed: int = 0
    wcvp_follow_up_count: int = 0
    results: list[RecheckApplyEntry] = Field(default_factory=list)
