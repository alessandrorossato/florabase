from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from florabase.native_range_enrichment.source import SourceMetadata, Taxon


class WcvpLinkWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    external_id: str = Field(min_length=1, max_length=255)
    checksum: str = Field(pattern=r"^[0-9a-f]{64}$")


class WcvpLinkResponse(BaseModel):
    version: UUID
    taxon: Taxon
    source: SourceMetadata
    confirmed_at: datetime
    stale: bool


class SourceStatus(BaseModel):
    available: bool
    preparing: bool = False
    source: SourceMetadata | None = None
    message: str | None = None
    link: WcvpLinkResponse | None = None


class RangeChoice(BaseModel):
    place_id: UUID
    name: str
    path: str
    code: str | None
    change: Literal["ADD", "KEEP", "CURRENT-ONLY"]
    assertions: list[str] = Field(default_factory=list)
    # "part" when the source names only some areas of this country; the areas are listed.
    coverage: Literal["whole", "part"] = "whole"
    areas: list[str] = Field(default_factory=list)


class SourceAssertion(BaseModel):
    assertion_id: str
    original: dict[str, str]
    status: Literal["native", "introduced", "qualified"]
    # "partial" only occurs in evidence frozen before crosswalk v3.
    mapping: Literal["equivalent", "part_of_country", "unresolved", "partial", "unsupported_split"]
    note: str
    place_ids: list[UUID] = Field(default_factory=list)


class ProposalEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format_version: Literal[1] = 1
    link_version: UUID
    identity_snapshot: dict[str, object]
    destination_version: int
    current_ids: list[UUID]
    source: SourceMetadata
    taxon: Taxon
    retrieved_at: datetime
    crosswalk_version: str
    choices: list[RangeChoice]
    assertions: list[SourceAssertion]


class ApplicationResponse(BaseModel):
    proposal_id: UUID
    applied_at: datetime
    added: list[UUID]
    kept: list[UUID]
    destination_version: int


class ProposalResponse(ProposalEvidence):
    id: UUID
    created_at: datetime
    applied_at: datetime | None = None
    application: ApplicationResponse | None = None


class ApplyWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    selected_place_ids: list[UUID] = Field(min_length=1, max_length=300)

    @model_validator(mode="after")
    def unique_selection(self) -> ApplyWrite:
        if len(set(self.selected_place_ids)) != len(self.selected_place_ids):
            raise ValueError("Select each proposed place only once")
        return self


class RangeAreaCountry(BaseModel):
    place_id: UUID
    name: str


class RangeArea(BaseModel):
    """A native area of the source that could not be placed on one country."""

    key: str
    name: str
    # Countries of the area that the owner can still add, and those already recorded.
    countries: list[RangeAreaCountry]
    recorded: list[str]
    # The owner said the recorded range is fine without placing this area.
    accepted: bool


class RangeAreaWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str = Field(min_length=1, max_length=200)
    accepted: bool


class KewSynonymResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str
    authorship: str | None = None


class IntroducedCountryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    geographic_place_id: UUID
    geographic_place_name: str
    geographic_place_path: str
    source_code: str
    coverage: Literal["whole", "part"]
    source_areas: list[str] = Field(default_factory=list)


class IntroducedUnplacedAreaResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str
    name: str


class KewIdentityDataResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    available: bool
    source: SourceMetadata | None = None
    taxon_name: str | None = None
    synonyms: list[KewSynonymResponse] = Field(default_factory=list)
    introduced_countries: list[IntroducedCountryResponse] = Field(default_factory=list)
    unplaced_introduced_areas: list[IntroducedUnplacedAreaResponse] = Field(default_factory=list)
