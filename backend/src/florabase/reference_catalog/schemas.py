"""Pydantic schemas for the browsable local WFO catalogue and bulk add endpoint."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from florabase.botanical_matching.schemas import ProviderOutcomeKind
from florabase.taxonomy.source import WfoMetadata

WfoTaxonId = Annotated[str, StringConstraints(strip_whitespace=True, pattern=r"^wfo-[0-9]{10}$")]

CatalogTaxonStatus = Literal["accepted", "synonym", "unplaced"]
CatalogUnselectableReason = Literal["unplaced_no_accepted_target"]
BulkEntryStatus = Literal[
    "created",
    "needs_review",
    "already_in_collection",
    "conflict",
    "failed",
]
BulkWfoStatus = Literal["linked", "already_linked", "skipped", "failed"]
BulkWcvpStatus = Literal[
    "linked",
    "needs_review",
    "unavailable",
    "preparing",
    "skipped",
    "failed",
]
BulkNativeRangeStatus = Literal[
    "applied",
    "skipped_by_option",
    "skipped_non_empty",
    "no_mappable_ranges",
    "not_applicable",
    "failed",
]
BulkOriginDistributionStatus = Literal[
    "applied",
    "skipped_by_option",
    "skipped_non_empty",
    "not_available",
    "not_applicable",
    "failed",
]


class CatalogTaxonRow(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    scientific_name: str
    authorship: str
    rank: str
    status: CatalogTaxonStatus
    accepted_id: str | None = None
    accepted_name: str | None = None
    family: str | None = None
    selectable: bool
    unselectable_reason: CatalogUnselectableReason | None = None
    in_collection_identity_id: UUID | None = None


class CatalogPageResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[CatalogTaxonRow]
    next_cursor: str | None = None
    partial: bool = False
    source: WfoMetadata
    wcvp_available: bool
    wcvp_preparing: bool


class BulkCatalogAddRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    wfo_ids: list[WfoTaxonId] = Field(min_length=1, max_length=200)
    apply_native_range: bool = True


class BulkCatalogAddSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requested: int
    created: int
    needs_review: int
    already_in_collection: int
    conflict: int
    failed: int


class BulkCatalogAddEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requested_wfo_id: str
    resolved_wfo_id: str | None = None
    scientific_name: str | None = None
    status: BulkEntryStatus
    identity_id: UUID | None = None
    existing_identity_id: UUID | None = None
    existing_identity_updated_at: datetime | None = None
    wfo_status: BulkWfoStatus
    wcvp_status: BulkWcvpStatus
    wcvp_classifier_outcome: ProviderOutcomeKind | Literal["source_disabled"] | None = None
    wcvp_reason_codes: list[str] = Field(default_factory=list)
    native_range_status: BulkNativeRangeStatus
    origin_distribution_status: BulkOriginDistributionStatus = "not_applicable"
    applied_place_count: int = 0
    error_code: str | None = None
    message: str | None = None


class BulkCatalogAddResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    summary: BulkCatalogAddSummary
    wfo_version: str
    wfo_checksum: str
    wcvp_available: bool
    results: list[BulkCatalogAddEntry]
