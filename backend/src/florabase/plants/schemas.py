import unicodedata
from datetime import datetime
from enum import StrEnum
from typing import Literal, Self
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from florabase.acquisitions.schemas import AcquisitionOnCreate, MaterialAcquisition
from florabase.collection_photos.schemas import PrimaryPhotoResponse
from florabase.identifications.model import IdentificationQualifier
from florabase.plants.model import DirectOriginKind, PlantGroupLifecycle, PlantLifecycle
from florabase.propagation.labels import MAX_BATCH_COUNT, expand_label_pattern
from florabase.provenance_sites.schemas import ProvenanceSiteSummary
from florabase.seed_lots.model import PartialDatePrecision
from florabase.seed_lots.schemas import PartialDate
from florabase.sowings.model import SowingLifecycle


def _contains_control(value: str, *, allow_newlines: bool = False) -> bool:
    allowed = {"\n", "\t"} if allow_newlines else set()
    return any(
        unicodedata.category(character) == "Cc" and character not in allowed for character in value
    )


def _single_line(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = " ".join(value.split())
    if not normalized:
        return None
    if _contains_control(normalized):
        raise ValueError("Value must not contain control characters")
    return normalized


def _notes(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        return None
    if _contains_control(normalized, allow_newlines=True):
        raise ValueError("Value must not contain unsupported control characters")
    return normalized


class PlantCommonWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    botanical_identity_id: UUID
    originating_sowing_id: UUID | None = None
    direct_origin_kind: DirectOriginKind | None = None
    direct_origin_detail: str | None = Field(default=None, max_length=255)
    supplier_id: UUID | None = None
    material_provenance_place_id: UUID | None = None
    provenance_site_id: UUID | None = None
    label: str | None = Field(default=None, max_length=255)
    collection_entry_date: PartialDate | None = None
    location_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=20_000)

    @field_validator("label", "direct_origin_detail", mode="before")
    @classmethod
    def normalize_single_line(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _single_line(value)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _notes(value)

    @model_validator(mode="after")
    def validate_origin(self) -> Self:
        if self.originating_sowing_id is not None:
            if any(
                value is not None
                for value in (
                    self.direct_origin_kind,
                    self.direct_origin_detail,
                    self.supplier_id,
                    self.material_provenance_place_id,
                    self.provenance_site_id,
                )
            ):
                raise ValueError("Sowing origin and direct-origin data are mutually exclusive")
        else:
            if (
                self.direct_origin_kind != DirectOriginKind.OTHER
                and self.direct_origin_detail is not None
            ):
                raise ValueError("Direct-origin detail is only valid when origin kind is other")
        return self


class PlantWrite(PlantCommonWrite):
    lifecycle: PlantLifecycle = PlantLifecycle.ACTIVE


class PlantCreate(PlantWrite, AcquisitionOnCreate):
    @model_validator(mode="after")
    def default_direct_origin(self) -> Self:
        if self.lifecycle in {PlantLifecycle.REINTEGRATED, PlantLifecycle.REVERSED}:
            raise ValueError("Historical lifecycles are assigned only by their owning operation")
        if self.originating_sowing_id is None and self.direct_origin_kind is None:
            self.direct_origin_kind = DirectOriginKind.UNKNOWN
        return self


class PlantUpdate(PlantWrite):
    # MOVE-001: a location change through PUT is recorded as a dated move ("Edited") unless
    # this explicit correction flag asks for a plain overwrite without history.
    location_correction: bool = False


class PlantExtractionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    botanical_identity_id: UUID | None = None
    location_id: UUID | None = None
    label: str | None = Field(default=None, max_length=255)
    collection_entry_date: PartialDate | None = None
    notes: str | None = Field(default=None, max_length=20_000)

    @field_validator("label", mode="before")
    @classmethod
    def normalize_label(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _single_line(value)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_extraction_notes(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _notes(value)


class PlantGroupQuantity(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: int = Field(ge=0)
    is_approximate: bool

    @model_validator(mode="after")
    def reject_approximate_zero(self) -> Self:
        if self.value == 0 and self.is_approximate:
            raise ValueError("Zero quantity must be exact")
        return self


class PlantGroupWrite(PlantCommonWrite):
    quantity: PlantGroupQuantity | None = None
    lifecycle: PlantGroupLifecycle = PlantGroupLifecycle.ACTIVE

    @model_validator(mode="after")
    def validate_quantity_lifecycle(self) -> Self:
        if (
            self.quantity is not None
            and self.quantity.value == 0
            and self.lifecycle
            not in {
                PlantGroupLifecycle.REVERSED,
                PlantGroupLifecycle.COMPLETED,
                PlantGroupLifecycle.DEAD,
                PlantGroupLifecycle.DISCARDED,
            }
        ):
            raise ValueError("Exact zero is only valid for a completed, dead, or discarded group")
        return self


class PlantGroupCreate(PlantGroupWrite, AcquisitionOnCreate):
    @model_validator(mode="after")
    def default_direct_origin(self) -> Self:
        if self.originating_sowing_id is None and self.direct_origin_kind is None:
            self.direct_origin_kind = DirectOriginKind.UNKNOWN
        return self

    @model_validator(mode="after")
    def reject_reversed(self) -> Self:
        if self.lifecycle == PlantGroupLifecycle.REVERSED:
            raise ValueError("Reversed is assigned only by propagation reversal")
        return self


class PlantGroupUpdate(PlantGroupWrite):
    # MOVE-001: a location change through PUT is recorded as a dated move ("Edited") unless
    # this explicit correction flag asks for a plain overwrite without history.
    location_correction: bool = False


class BotanicalIdentitySummary(BaseModel):
    id: UUID
    display_label: str


class OriginatingSowingSummary(BaseModel):
    id: UUID
    label: str | None
    lifecycle: SowingLifecycle
    seed_lot_id: UUID
    seed_lot_label: str | None = None
    botanical_identity_id: UUID
    botanical_identity_display_label: str


class SupplierSummary(BaseModel):
    id: UUID
    name: str


class GeographicPlaceSummary(BaseModel):
    id: UUID
    display_path: str


class LocationSummary(BaseModel):
    id: UUID
    display_path: str


class PlantCommonResponse(BaseModel):
    id: UUID
    primary_photo: PrimaryPhotoResponse | None = None
    botanical_identity_id: UUID
    botanical_identity: BotanicalIdentitySummary
    identification_qualifier: IdentificationQualifier = IdentificationQualifier.NONE
    originating_sowing_id: UUID | None
    originating_propagation_attempt_id: UUID | None = None
    originating_sowing: OriginatingSowingSummary | None
    direct_origin_kind: DirectOriginKind | None
    direct_origin_detail: str | None
    supplier_id: UUID | None
    supplier: SupplierSummary | None
    material_provenance_place_id: UUID | None
    material_provenance: GeographicPlaceSummary | None
    provenance_site_id: UUID | None
    provenance_site: ProvenanceSiteSummary | None
    label: str | None
    collection_entry_date: PartialDate | None
    location_id: UUID | None
    location: LocationSummary | None
    notes: str | None
    created_at: datetime
    updated_at: datetime
    # ACQUISITION-001: own acquisition, or the nearest ancestor's with inherited = true.
    acquisition: MaterialAcquisition | None = None


class OriginatingPlantGroupSummary(BaseModel):
    id: UUID
    label: str | None
    lifecycle: PlantGroupLifecycle
    botanical_identity: BotanicalIdentitySummary
    quantity: PlantGroupQuantity | None


class ReintegrationEligibilityStatus(StrEnum):
    SAFE = "safe"
    CONFIRMATION_REQUIRED = "confirmation_required"
    BLOCKED = "blocked"


class ReintegrationReason(BaseModel):
    code: str
    message: str


class RetainedObservation(BaseModel):
    id: UUID
    kind: Literal["observation", "flowering", "fruiting", "measurement", "watering", "feeding"]
    occurred_on: PartialDate | None
    notes: str | None


class PlantReintegrationEligibility(BaseModel):
    status: ReintegrationEligibilityStatus
    operation_receipt_id: UUID | None
    source_plant_group: OriginatingPlantGroupSummary | None
    reasons: list[ReintegrationReason]
    retained_observations: list[RetainedObservation]


class PlantReintegrationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm_retained_observations: bool = False


class PlantResponse(PlantCommonResponse):
    lifecycle: PlantLifecycle
    originating_plant_group_id: UUID | None
    originating_plant_group: OriginatingPlantGroupSummary | None


class PlantGroupResponse(PlantCommonResponse):
    quantity: PlantGroupQuantity | None
    lifecycle: PlantGroupLifecycle


assert {item.value for item in PartialDatePrecision} == {"year", "month", "day"}


class PlantGroupExtractBatchCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    count: int = Field(ge=1, le=MAX_BATCH_COUNT)
    label_pattern: str | None = Field(default=None, max_length=255)
    counter_start: int = Field(default=1, ge=0, le=1_000_000)
    counter_padding: int | None = Field(default=None, ge=0, le=255)
    botanical_identity_id: UUID | None = None
    location_id: UUID | None = None
    collection_entry_date: PartialDate | None = None
    notes: str | None = Field(default=None, max_length=20_000)
    expected_plant_group_updated_at: AwareDatetime | None = None

    @field_validator("label_pattern", mode="before")
    @classmethod
    def normalize_batch_label_pattern(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _single_line(value)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_batch_extraction_notes(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _notes(value)

    @model_validator(mode="after")
    def validate_batch_labels(self) -> Self:
        expand_label_pattern(
            self.label_pattern,
            count=self.count,
            counter_start=self.counter_start,
            counter_padding=self.counter_padding,
        )
        return self


class PlantGroupExtractBatchResponse(BaseModel):
    plant_group: PlantGroupResponse
    plants: list[PlantResponse]
    event_ids: list[UUID]
