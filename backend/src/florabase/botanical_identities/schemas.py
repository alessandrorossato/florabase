import re
import unicodedata
from collections.abc import Sequence
from datetime import datetime
from typing import TYPE_CHECKING, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

if TYPE_CHECKING:
    from florabase.botanical_identities.model import BotanicalIdentity, BotanicalIdentityCommonName

LANGUAGE_TAG_PATTERN = re.compile(r"^[a-z]{2,3}$")


def _collapse_whitespace(value: str) -> str:
    return " ".join(value.split())


def _contains_control_character(value: str) -> bool:
    return any(unicodedata.category(character) == "Cc" for character in value)


def _normalize_required(value: str) -> str:
    normalized = _collapse_whitespace(value)
    if not normalized:
        raise ValueError("Value must not be blank")
    if _contains_control_character(normalized):
        raise ValueError("Value must not contain control characters")
    return normalized


def normalize_optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = _collapse_whitespace(value)
    if not normalized:
        return None
    if _contains_control_character(normalized):
        raise ValueError("Value must not contain control characters")
    return normalized


def _normalize_cultivar(value: str | None) -> str | None:
    normalized = normalize_optional_text(value)
    if normalized is None or len(normalized) < 2:
        return normalized
    quote_pairs = {
        ("'", "'"),
        ('"', '"'),
        ("\u2018", "\u2019"),
        ("\u201c", "\u201d"),
    }
    if (normalized[0], normalized[-1]) in quote_pairs:
        return normalize_optional_text(normalized[1:-1])
    return normalized


def _normalize_language(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.strip().lower()
    if not normalized:
        return None
    if not LANGUAGE_TAG_PATTERN.fullmatch(normalized):
        raise ValueError("Language must be a 2- or 3-letter lowercase BCP 47 primary tag")
    return normalized


class BotanicalIdentityCommonNameWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(max_length=160)
    language: str | None = Field(default=None, max_length=3)
    is_preferred: bool = False

    @field_validator("name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> object:
        if not isinstance(value, str):
            return value
        return _normalize_required(value)

    @field_validator("language", mode="before")
    @classmethod
    def normalize_language(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _normalize_language(value)


class BotanicalIdentityCommonNameResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    name: str
    language: str | None
    is_preferred: bool


class UnlabelledCommonNamesPreview(BaseModel):
    model_config = ConfigDict(extra="forbid")

    unlabelled_count: int = Field(ge=0)
    affected_identities: int = Field(ge=0)


class AssignUnlabelledLanguageWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: str = Field(max_length=3)

    @field_validator("language", mode="before")
    @classmethod
    def normalize_language(cls, value: object) -> object:
        if not isinstance(value, str):
            return value
        normalized = _normalize_language(value)
        if normalized is None:
            raise ValueError("Language must not be blank")
        return normalized


class AssignUnlabelledLanguageResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: str
    updated_count: int = Field(ge=0)
    deduplicated_count: int = Field(ge=0)
    affected_identities: int = Field(ge=0)


class BotanicalIdentityCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scientific_name: str = Field(max_length=255)
    cultivar_name: str | None = Field(default=None, max_length=120)
    common_name: str | None = Field(
        default=None,
        max_length=160,
        description=(
            "Display cache common name. Legacy write: when common_names is omitted on update, "
            "replaces the current cache-source preferred entry's name (or inserts one preferred "
            "NULL-language entry if none) without deleting other common names."
        ),
    )
    common_names: list[BotanicalIdentityCommonNameWrite] | None = Field(
        default=None,
        max_length=100,
        description=(
            "Multilingual common names. When provided, replaces the identity's common names "
            "and recomputes the common_name display cache."
        ),
    )
    authorship: str | None = Field(default=None, max_length=255)
    trade_name: str | None = Field(default=None, max_length=120)
    cultivar_group: str | None = Field(default=None, max_length=120)

    @field_validator("scientific_name", mode="before")
    @classmethod
    def normalize_scientific_name(cls, value: object) -> object:
        if not isinstance(value, str):
            return value
        return _normalize_required(value)

    @field_validator("cultivar_name", mode="before")
    @classmethod
    def normalize_cultivar_name(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _normalize_cultivar(value)

    @field_validator("common_name", "authorship", "trade_name", "cultivar_group", mode="before")
    @classmethod
    def normalize_optional_text(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return normalize_optional_text(value)

    @model_validator(mode="after")
    def validate_common_names(self) -> Self:
        if self.common_names is None:
            return self
        seen_names: set[tuple[str, str | None]] = set()
        seen_preferred_langs: set[str | None] = set()
        for entry in self.common_names:
            key = (entry.name.lower(), entry.language)
            if key in seen_names:
                raise ValueError("Duplicate common name for the same language")
            seen_names.add(key)
            if entry.is_preferred:
                if entry.language in seen_preferred_langs:
                    raise ValueError("At most one preferred common name per language is allowed")
                seen_preferred_langs.add(entry.language)
        return self


class BotanicalIdentityUpdate(BotanicalIdentityCreate):
    pass


class IdentityCollectionCounts(BaseModel):
    """Active collection records, never quantities or inferred lineage."""

    seed_lots: int = Field(ge=0)
    sowings: int = Field(ge=0)
    plants: int = Field(ge=0)
    plant_groups: int = Field(ge=0)
    vegetative_lots: int = Field(default=0, ge=0)
    propagation_attempts: int = Field(default=0, ge=0)


class BotanicalIdentityResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    scientific_name: str
    cultivar_name: str | None
    common_name: str | None
    common_names: list[BotanicalIdentityCommonNameResponse] = Field(default_factory=list)
    authorship: str | None = None
    trade_name: str | None = None
    cultivar_group: str | None = None
    created_at: datetime
    updated_at: datetime
    display_label: str
    merged_into_id: UUID | None = None
    merged_at: datetime | None = None
    compact_cover_kind: Literal["local", "external"] | None = None
    compact_external_cover_url: str | None = None

    collection_counts: IdentityCollectionCounts | None = None
    synonyms: list[str] = Field(default_factory=list)
    needs_enrichment_review: bool = Field(default_factory=bool)

    @classmethod
    def from_model(
        cls,
        botanical_identity: BotanicalIdentity,
        *,
        compact_cover_kind: Literal["local", "external"] | None = None,
        compact_external_cover_url: str | None = None,
        collection_counts: IdentityCollectionCounts | None = None,
        synonyms: list[str] | None = None,
        common_names: Sequence[BotanicalIdentityCommonName] | None = None,
        needs_enrichment_review: bool = False,
    ) -> Self:
        display_label = format_identity_display_label(
            botanical_identity.scientific_name,
            botanical_identity.cultivar_name,
            botanical_identity.cultivar_group,
        )
        return cls.model_validate(
            {
                "id": botanical_identity.id,
                "scientific_name": botanical_identity.scientific_name,
                "cultivar_name": botanical_identity.cultivar_name,
                "common_name": botanical_identity.common_name,
                "common_names": [
                    BotanicalIdentityCommonNameResponse.model_validate(item)
                    for item in (common_names or ())
                ],
                "authorship": botanical_identity.authorship,
                "trade_name": botanical_identity.trade_name,
                "cultivar_group": botanical_identity.cultivar_group,
                "created_at": botanical_identity.created_at,
                "updated_at": botanical_identity.updated_at,
                "display_label": display_label,
                "merged_into_id": getattr(botanical_identity, "merged_into_id", None),
                "merged_at": getattr(botanical_identity, "merged_at", None),
                "compact_cover_kind": compact_cover_kind,
                "compact_external_cover_url": compact_external_cover_url,
                "collection_counts": collection_counts,
                "synonyms": synonyms or [],
                "needs_enrichment_review": needs_enrichment_review,
            }
        )


def format_identity_display_label(
    scientific_name: str,
    cultivar_name: str | None,
    cultivar_group: str | None = None,
) -> str:
    parts = [scientific_name]
    if cultivar_group is not None:
        parts.append(cultivar_group)
    if cultivar_name is not None:
        parts.append(f"\u2018{cultivar_name}\u2019")
    return " ".join(parts)


HistoricalNameStatusKind = Literal[
    "initial_recorded",
    "former_accepted",
    "merged_duplicate",
    "source_synonym",
    "operator_synonym",
]
ReconciliationSourceProvider = Literal["wfo", "wcvp", "gbif", "operator"]
AdvisorySourceProvider = Literal["wfo", "wcvp", "gbif"]
ReconciliationConflictKind = Literal[
    "wcvp_version_conflict",
    "cross_source_conflict",
    "duplicate_identity_collision",
]


class IdentityHistoricalNameResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    scientific_name: str
    cultivar_name: str | None = None
    common_name: str | None = None
    display_label: str
    authorship: str | None = None
    status_kind: HistoricalNameStatusKind
    source_provider: ReconciliationSourceProvider
    source_version: str | None = None
    source_taxon_id: str | None = None
    accepted_source_taxon_id: str | None = None
    origin_identity_id: UUID | None = None
    effective_from: datetime
    superseded_at: datetime | None = None


class OperatorSynonymCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scientific_name: str = Field(max_length=255)
    cultivar_name: str | None = Field(default=None, max_length=120)
    common_name: str | None = Field(default=None, max_length=160)
    authorship: str | None = Field(default=None, max_length=255)
    source_citation: str | None = Field(default=None, max_length=64)

    @field_validator("scientific_name", mode="before")
    @classmethod
    def normalize_scientific_name(cls, value: object) -> object:
        if not isinstance(value, str):
            return value
        return _normalize_required(value)

    @field_validator("cultivar_name", mode="before")
    @classmethod
    def normalize_cultivar_name(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _normalize_cultivar(value)

    @field_validator("common_name", "authorship", "source_citation", mode="before")
    @classmethod
    def normalize_optional_fields(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return normalize_optional_text(value)


class OperatorSynonymUpdate(OperatorSynonymCreate):
    pass


class CollidingIdentitySummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    scientific_name: str
    cultivar_name: str | None = None
    common_name: str | None = None
    display_label: str
    updated_at: datetime
    collection_counts: IdentityCollectionCounts
    has_conflicting_profile_fields: bool = False
    conflicting_profile_fields: list[str] = Field(default_factory=list)


class AcceptedNameSuggestionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    suggestion_id: str
    source_provider: AdvisorySourceProvider
    source_label: str
    source_version: str | None = None
    source_checksum: str | None = None
    link_version: UUID | None = None
    matched_taxon_id: str
    matched_scientific_name: str
    matched_authorship: str | None = None
    matched_status: str
    accepted_taxon_id: str
    accepted_scientific_name: str
    accepted_authorship: str | None = None
    accepted_rank: str | None = None
    stale: bool = False
    advisory_note: str | None = None
    colliding_identity: CollidingIdentitySummary | None = None


class SourceTaxonomicAssessmentResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_provider: AdvisorySourceProvider
    source_label: str
    source_version: str | None = None
    source_checksum: str | None = None
    linked: bool
    link_version: UUID | None = None
    stale: bool = False
    taxon_id: str | None = None
    scientific_name: str | None = None
    authorship: str | None = None
    status: str | None = None
    accepted_taxon_id: str | None = None
    accepted_scientific_name: str | None = None
    accepted_authorship: str | None = None
    message: str | None = None


class ReconciliationConflictResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: ReconciliationConflictKind
    message: str
    sources: list[str]
    colliding_identity_id: UUID | None = None


class IdentityReconciliationEventResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    kind: Literal["accepted_name_correction", "duplicate_identity_merge"]
    previous_scientific_name: str
    previous_cultivar_name: str | None = None
    previous_common_name: str | None = None
    applied_scientific_name: str
    applied_cultivar_name: str | None = None
    applied_common_name: str | None = None
    source_provider: ReconciliationSourceProvider
    duplicate_identity_id: UUID | None = None
    evidence: dict[str, object]
    created_at: datetime


class IdentityReconciliationResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    identity: BotanicalIdentityResponse
    original_scientific_name: str
    original_cultivar_name: str | None = None
    original_common_name: str | None = None
    original_display_label: str
    former_names: list[IdentityHistoricalNameResponse]
    suggestions: list[AcceptedNameSuggestionResponse]
    source_assessments: list[SourceTaxonomicAssessmentResponse]
    conflicts: list[ReconciliationConflictResponse]
    has_source_conflict: bool
    reconciliations: list[IdentityReconciliationEventResponse]


class KewSynonymMatchResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    identity_id: UUID
    matched_name: str


class AcceptedNameCorrectionWrite(BotanicalIdentityCreate):
    model_config = ConfigDict(extra="forbid")

    identity_updated_at: datetime
    source_provider: ReconciliationSourceProvider = "operator"
    source_version: str | None = Field(default=None, max_length=64)
    source_checksum: str | None = Field(default=None, max_length=128)
    link_version: UUID | None = None
    matched_taxon_id: str | None = Field(default=None, max_length=255)
    accepted_taxon_id: str | None = Field(default=None, max_length=255)
    accepted_authorship: str | None = Field(default=None, max_length=255)
    acknowledge_conflict: bool = False
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator(
        "source_version",
        "source_checksum",
        "matched_taxon_id",
        "accepted_taxon_id",
        "accepted_authorship",
        "notes",
        mode="before",
    )
    @classmethod
    def normalize_optional_fields(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return normalize_optional_text(value)


class DuplicateIdentityMergeWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    survivor_identity_id: UUID
    duplicate_updated_at: datetime
    survivor_updated_at: datetime
    profile_resolution: Literal["fail_on_conflict", "keep_survivor"] = "fail_on_conflict"
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return normalize_optional_text(value)


IdentityUsageKind = Literal[
    "seed_lots",
    "plants",
    "plant_groups",
    "vegetative_lots",
    "identifications",
    "scheduled_activities",
    "external_parents",
    "cover_image",
    "merged_into",
    "merged_identities",
    "reconciliation_history",
    "historical_names_origin",
    "enrichment_evidence",
    "identity_notes",
]
IdentityUsageCategory = Literal["collection", "media", "history", "enrichment"]
IdentityUsageDisposition = Literal["blocks", "remove_on_confirm", "auto_purge"]
IdentityMergeCandidateRank = Literal["exact_name_and_cultivar", "same_scientific_name", "other"]


class IdentityUsageItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: IdentityUsageKind
    id: UUID
    display_label: str
    link_path: str | None = None


class IdentityUsageGroup(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: IdentityUsageKind
    category: IdentityUsageCategory
    disposition: IdentityUsageDisposition
    count: int = Field(ge=1)
    truncated: bool = False
    items: list[IdentityUsageItem] = Field(default_factory=list)


class IdentityUsageBlocker(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: IdentityUsageKind
    category: IdentityUsageCategory
    count: int = Field(ge=1)


class IdentityMergeCandidate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    scientific_name: str
    cultivar_name: str | None = None
    common_name: str | None = None
    display_label: str
    updated_at: datetime
    match_rank: IdentityMergeCandidateRank


class BotanicalIdentityUsageResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    identity_id: UUID
    can_delete: bool
    can_delete_if_cover_removed: bool
    can_merge: bool
    merged_into: IdentityUsageItem | None = None
    groups: list[IdentityUsageGroup] = Field(default_factory=list)
    merge_candidates: list[IdentityMergeCandidate] = Field(default_factory=list)
