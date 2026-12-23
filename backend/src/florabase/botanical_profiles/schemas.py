import unicodedata
from datetime import datetime
from typing import TYPE_CHECKING, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from florabase.botanical_profiles.model import (
    MAX_PROFILE_SECTION_LENGTH,
    PROFILE_FIELDS,
    ProfileFieldAction,
    ProfileFieldName,
    ProfileFieldProvider,
)

if TYPE_CHECKING:
    from florabase.botanical_profiles.model import (
        BotanicalProfile,
        BotanicalProfileFieldApplication,
        BotanicalProfileNativeRange,
    )
    from florabase.geographic_places.model import GeographicPlace


def normalize_profile_text(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        return None
    if any(
        unicodedata.category(character) == "Cc" and character not in {"\n", "\t"}
        for character in normalized
    ):
        raise ValueError("Value must not contain unsupported control characters")
    return normalized


class BotanicalProfilePut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    description: str | None = Field(default=None, max_length=MAX_PROFILE_SECTION_LENGTH)
    origin_distribution: str | None = Field(default=None, max_length=MAX_PROFILE_SECTION_LENGTH)
    cultivation: str | None = Field(default=None, max_length=MAX_PROFILE_SECTION_LENGTH)
    uses: str | None = Field(default=None, max_length=MAX_PROFILE_SECTION_LENGTH)
    warnings: str | None = Field(default=None, max_length=MAX_PROFILE_SECTION_LENGTH)
    clear_attribution_fields: list[ProfileFieldName] = Field(default_factory=list, max_length=5)

    @field_validator(
        "description",
        "origin_distribution",
        "cultivation",
        "uses",
        "warnings",
        mode="before",
    )
    @classmethod
    def normalize_section(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return normalize_profile_text(value)

    @field_validator("clear_attribution_fields")
    @classmethod
    def deduplicate_clear_fields(cls, value: list[ProfileFieldName]) -> list[ProfileFieldName]:
        return list(dict.fromkeys(value))

    @property
    def is_empty(self) -> bool:
        return all(getattr(self, field) is None for field in PROFILE_FIELDS)


class ProfileFieldAttributionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field: ProfileFieldName
    application_id: UUID
    provider: ProfileFieldProvider
    source_record_id: str
    source_version: str
    source_checksum: str | None
    licence_label: str
    licence_url: str
    attribution_text: str
    source_url: str | None
    language: str | None
    applied_at: datetime
    modified: bool


class ProfileFieldApplicationResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    botanical_identity_id: UUID
    field: ProfileFieldName
    provider: ProfileFieldProvider
    source_record_id: str
    source_version: str
    source_checksum: str | None
    retrieved_at: datetime
    applied_at: datetime
    applied_value_hash: str
    previous_value_hash: str | None
    action: ProfileFieldAction
    licence_label: str
    licence_url: str
    attribution_text: str
    source_url: str | None
    language: str | None

    @classmethod
    def from_model(cls, application: BotanicalProfileFieldApplication) -> Self:
        return cls.model_validate(
            {
                "id": application.id,
                "botanical_identity_id": application.botanical_identity_id,
                "field": application.field,
                "provider": application.provider,
                "source_record_id": application.source_record_id,
                "source_version": application.source_version,
                "source_checksum": application.source_checksum,
                "retrieved_at": application.retrieved_at,
                "applied_at": application.applied_at,
                "applied_value_hash": application.applied_value_hash,
                "previous_value_hash": application.previous_value_hash,
                "action": application.action,
                "licence_label": application.licence_label,
                "licence_url": application.licence_url,
                "attribution_text": application.attribution_text,
                "source_url": application.source_url,
                "language": application.language,
            }
        )


class BotanicalProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    botanical_identity_id: UUID
    description: str | None
    origin_distribution: str | None
    cultivation: str | None
    uses: str | None
    warnings: str | None
    attributions: dict[ProfileFieldName, ProfileFieldAttributionResponse] = Field(
        default_factory=dict,
        description=(
            "Active source attribution per populated text field, keyed by profile field name."
        ),
    )

    @classmethod
    def from_model(
        cls,
        profile: BotanicalProfile,
        *,
        attributions: dict[ProfileFieldName, ProfileFieldAttributionResponse] | None = None,
    ) -> Self:
        return cls(
            botanical_identity_id=profile.botanical_identity_id,
            description=profile.description,
            origin_distribution=profile.origin_distribution,
            cultivation=profile.cultivation,
            uses=profile.uses,
            warnings=profile.warnings,
            attributions=attributions or {},
        )


class WcvpEnrichmentSourceInfo(BaseModel):
    model_config = ConfigDict(extra="forbid")

    provider: Literal["wcvp"] = "wcvp"
    version: str
    checksum: str
    retrieved_at: datetime
    licence_label: str
    licence_url: str
    attribution_text: str
    source_url: str


class WcvpResolvedTaxonInfo(BaseModel):
    model_config = ConfigDict(extra="forbid")

    external_id: str
    name: str
    powo_id: str
    resolved_via_synonym: bool


class WcvpReferenceTraitsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lifeform_description: str | None = None
    climate_description: str | None = None


class OriginDistributionProposalResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["available", "unchanged", "not_available"]
    current_value: str | None
    current_value_hash: str | None
    proposed_value: str | None
    proposed_value_hash: str | None
    action_required: ProfileFieldAction | None


class WcvpProfileEnrichmentResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    available: bool
    preparing: bool = False
    linked: bool
    link_version: UUID | None = None
    link_stale: bool = False
    message: str | None = None
    source: WcvpEnrichmentSourceInfo | None = None
    resolved_taxon: WcvpResolvedTaxonInfo | None = None
    traits: WcvpReferenceTraitsResponse | None = None
    origin_distribution: OriginDistributionProposalResponse | None = None


class ProfileFieldApplyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field: ProfileFieldName
    provider: ProfileFieldProvider
    action: ProfileFieldAction
    expected_current_hash: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    expected_link_version: UUID
    expected_source_record_id: str = Field(min_length=1, max_length=255)
    expected_source_checksum: str = Field(pattern=r"^[0-9a-f]{64}$")


class ProfileFieldApplyResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    profile: BotanicalProfileResponse
    application: ProfileFieldApplicationResponse


class BotanicalNativeRangeCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    geographic_place_id: UUID


class BotanicalNativeRangeResponse(BaseModel):
    botanical_profile_id: UUID
    geographic_place_id: UUID
    geographic_place_name: str
    geographic_place_path: str
    # Known only for ranges applied from WCVP: "part" when it names just some areas.
    coverage: Literal["whole", "part"] | None = None
    source_areas: list[str] = Field(default_factory=list)
    created_at: datetime

    @classmethod
    def from_models(
        cls,
        native_range: BotanicalProfileNativeRange,
        place: GeographicPlace,
        *,
        geographic_place_path: str,
        coverage: Literal["whole", "part"] | None = None,
        source_areas: list[str] | None = None,
    ) -> Self:
        return cls(
            botanical_profile_id=native_range.botanical_profile_id,
            geographic_place_id=native_range.geographic_place_id,
            geographic_place_name=place.name,
            geographic_place_path=geographic_place_path,
            coverage=coverage,
            source_areas=source_areas or [],
            created_at=native_range.created_at,
        )
