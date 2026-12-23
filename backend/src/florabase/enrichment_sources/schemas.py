import re
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

SourceKind = Literal["local", "online"]
Availability = Literal["ready", "preparing", "dataset_missing", "online_disabled"]
FillKind = Literal["taxonomy", "native_range", "profile", "occurrence", "common_names", "photo"]
SourceStatus = Literal["linked", "not_found", "needs_review", "unavailable", "failed"]
EnrichmentCellStatus = Literal[
    "linked",
    "not_found",
    "needs_review",
    "unavailable",
    "failed",
    "never_checked",
    "dismissed",
]
EnrichmentFilterStatus = Literal[
    "linked",
    "not_found",
    "needs_review",
    "unavailable",
    "failed",
    "never_checked",
    "excluded",
]
EnrichmentSort = Literal["name", "name_desc", "last_checked", "last_checked_asc"]
BulkIdentityOutcome = Literal[
    "linked",
    "needs_review",
    "not_found",
    "unavailable",
    "failed",
    "scheduled",
    "skipped",
]
BulkSkipReason = Literal["missing", "merged", "excluded", "no_active_sources"]

LANGUAGE_CODE_RE = re.compile(r"^[a-z]{2,3}$")
MAX_ONLINE_LANGUAGES = 10
MAX_BULK_ENRICHMENT_IDS = 100


class SourceSetting(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str
    kind: SourceKind
    fills: list[FillKind]
    enabled: bool
    availability: Availability


class SourceSettingWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool


class PhotoSuggestion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_title: str
    image_url: str
    file_page_url: str
    thumbnail_url: str | None = None
    author: str | None = None
    licence_label: str | None = None
    licence_url: str | None = None
    attribution: str


class IdentitySourceState(SourceSetting):
    excluded: bool
    pending: bool = False
    status: SourceStatus | None
    reason_code: str | None
    reason: str | None
    checked_at: datetime | None
    photo_suggestion: PhotoSuggestion | None = None
    media_asset_id: UUID | None = None
    # The owner left at least one WCVP area as it is, so an empty range can be on purpose.
    range_accepted: bool = False


class IdentitySourcesResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_id: UUID
    # Cultivars are linked to their species, so every source value is species-level.
    species_level: bool
    online_pending: bool = False
    sources: list[IdentitySourceState]


class IdentitySourceWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    excluded: bool


class OnlineEnrichmentSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool
    prompted_at: datetime | None
    languages: list[str]


class OnlineEnrichmentSettingsWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool | None = None
    languages: list[str] | None = None

    @field_validator("languages")
    @classmethod
    def validate_languages(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        normalized: list[str] = []
        seen: set[str] = set()
        for raw in value:
            code = raw.strip().lower()
            if not LANGUAGE_CODE_RE.match(code):
                raise ValueError(
                    "Each language must be a 2- or 3-letter lowercase ISO 639 code "
                    "(e.g. en, de, it)"
                )
            if code not in seen:
                seen.add(code)
                normalized.append(code)
        if not normalized or len(normalized) > MAX_ONLINE_LANGUAGES:
            raise ValueError(f"Choose between 1 and {MAX_ONLINE_LANGUAGES} language codes")
        return normalized


class OnlineEnrichmentPromptWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool


class EnrichmentSourceCell(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: EnrichmentCellStatus
    reason_code: str | None = None
    reason: str | None = None
    excluded: bool = False
    pending: bool = False
    checked_at: datetime | None = None


class EnrichmentIdentityRow(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    display_label: str
    scientific_name: str
    created_at: datetime
    last_checked_at: datetime | None = None
    sources: dict[str, EnrichmentSourceCell]


class BulkEnrichmentRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_ids: list[UUID] = Field(min_length=1, max_length=MAX_BULK_ENRICHMENT_IDS)


class BulkEnrichmentIdentityResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_id: UUID
    outcome: BulkIdentityOutcome
    skip_reason: BulkSkipReason | None = None
    online_scheduled: bool = False
    sources: dict[str, SourceStatus] = Field(default_factory=dict)


class BulkEnrichmentRunResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    requested: int
    linked: int = 0
    needs_review: int = 0
    not_found: int = 0
    unavailable: int = 0
    failed: int = 0
    skipped: int = 0
    online_scheduled: int = 0
    results: list[BulkEnrichmentIdentityResult]


class EnrichmentReviewItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    identity_id: UUID
    display_label: str
    scientific_name: str
    source_key: str
    reason_code: str | None = None
    reason: str | None = None
    checked_at: datetime | None = None
    photo_suggestion: PhotoSuggestion | None = None


NameDiagnosisIssue = Literal[
    "inline_authorship",
    "inline_cultivar",
    "extra_whitespace",
    "hybrid_notation",
    "rank_notation",
    "close_match_suggestion",
]


class NameSuggestion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    scientific_name: str
    authorship: str | None = None
    cultivar_name: str | None = None


class NameDiagnosis(BaseModel):
    model_config = ConfigDict(extra="forbid")
    raw_scientific_name: str
    normalized_scientific_name: str
    canonical_stem: str
    extracted_authorship: str | None = None
    extracted_cultivar: str | None = None
    cultivar_stripped: bool = False
    issues: list[NameDiagnosisIssue] = Field(default_factory=list)
    suggestion: NameSuggestion | None = None


class DiagnosticCandidate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    external_id: str
    scientific_name: str
    authorship: str | None = None
    taxonomic_status: str | None = None
    match_basis: str | None = None
    similarity_score: float | None = None


class SourceDiagnosticItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str
    kind: SourceKind
    enabled: bool
    excluded: bool
    availability: Availability
    status: SourceStatus | None = None
    reason_code: str | None = None
    reason: str | None = None
    checked_at: datetime | None = None
    matcher_input: str | None = None
    top_candidates: list[DiagnosticCandidate] = Field(default_factory=list)


class IdentityEnrichmentDiagnosticsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_id: UUID
    scientific_name: str
    authorship: str | None = None
    cultivar_name: str | None = None
    name_diagnosis: NameDiagnosis
    sources: list[SourceDiagnosticItem]
