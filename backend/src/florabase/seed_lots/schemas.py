import unicodedata
from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    PlainSerializer,
    WithJsonSchema,
    field_validator,
    model_validator,
)

from florabase.acquisitions.schemas import AcquisitionOnCreate, MaterialAcquisition
from florabase.collection_photos.schemas import PrimaryPhotoResponse
from florabase.identifications.model import IdentificationQualifier
from florabase.plants.model import PlantGroupLifecycle, PlantLifecycle
from florabase.provenance_sites.schemas import ProvenanceSiteSummary
from florabase.seed_lots.model import (
    PartialDatePrecision,
    SeedLotLifecycle,
    SeedLotSourceKind,
    SeedQuantityKind,
    SeedWeightUnit,
)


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


class PartialDate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    precision: PartialDatePrecision
    year: int = Field(ge=1, le=9999)
    month: int | None = Field(default=None, ge=1, le=12)
    day: int | None = Field(default=None, ge=1, le=31)

    @model_validator(mode="after")
    def validate_precision(self) -> Self:
        if self.precision == PartialDatePrecision.YEAR:
            if self.month is not None or self.day is not None:
                raise ValueError("Year precision must not include month or day")
        elif self.precision == PartialDatePrecision.MONTH:
            if self.month is None or self.day is not None:
                raise ValueError("Month precision requires month and must not include day")
        elif self.month is None or self.day is None:
            raise ValueError("Day precision requires month and day")
        if self.precision == PartialDatePrecision.DAY:
            assert self.month is not None
            assert self.day is not None
            date(self.year, self.month, self.day)
        return self


DecimalString = Annotated[
    Decimal,
    PlainSerializer(lambda value: str(value), return_type=str, when_used="json"),
    WithJsonSchema(
        {
            "type": "string",
            "pattern": r"^(0|[1-9][0-9]*)(\.[0-9]+)?$",
            "description": "An exact non-negative decimal serialized as a JSON string.",
        },
        mode="serialization",
    ),
]


class SeedQuantity(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: SeedQuantityKind
    value: DecimalString
    unit: SeedWeightUnit | None = None
    is_approximate: bool

    @model_validator(mode="after")
    def validate_quantity(self) -> Self:
        if not self.value.is_finite() or self.value < 0:
            raise ValueError("Quantity must be a finite non-negative value")
        if self.kind == SeedQuantityKind.SEED_COUNT:
            if self.value != self.value.to_integral_value():
                raise ValueError("Seed count must be a whole number")
            if self.unit is not None:
                raise ValueError("Seed count must not include a unit")
        elif self.unit is None:
            raise ValueError("Weight requires a unit")
        if self.value == 0 and self.is_approximate:
            raise ValueError("Zero quantity must be exact")
        return self


class SeedLotWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    botanical_identity_id: UUID
    label: str | None = Field(default=None, max_length=255)
    source_kind: SeedLotSourceKind = SeedLotSourceKind.UNKNOWN
    source_detail: str | None = Field(default=None, max_length=255)
    producer_plant_id: UUID | None = None
    producer_plant_group_id: UUID | None = None
    # CROSS-001: the cross this collection-produced lot came from; its seed parent must be the
    # producer. On update, leaving the field out keeps the current cross.
    cross_id: UUID | None = None
    order_id: UUID | None = None
    supplier_id: UUID | None = None
    material_provenance_place_id: UUID | None = None
    provenance_site_id: UUID | None = None
    acquisition_date: PartialDate | None = None
    harvest_date: PartialDate | None = None
    quantity: SeedQuantity | None = None
    expected_viability_until: PartialDate | None = None
    location_id: UUID | None = None
    lifecycle: SeedLotLifecycle = SeedLotLifecycle.ACTIVE
    notes: str | None = Field(default=None, max_length=20_000)

    @field_validator("label", "source_detail", mode="before")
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
    def validate_source_and_lifecycle(self) -> Self:
        if self.source_kind != SeedLotSourceKind.OTHER and self.source_detail is not None:
            raise ValueError("Source detail is only valid when source kind is other")
        if (
            self.quantity is not None
            and self.quantity.value == 0
            and self.lifecycle != SeedLotLifecycle.EXHAUSTED
        ):
            raise ValueError("Zero quantity is only valid for an exhausted SeedLot")
        if self.producer_plant_id is not None and self.producer_plant_group_id is not None:
            raise ValueError("A SeedLot may have at most one Plant or PlantGroup producer")
        if self.source_kind != SeedLotSourceKind.COLLECTION_PRODUCED and (
            self.producer_plant_id is not None or self.producer_plant_group_id is not None
        ):
            raise ValueError("A producer is only valid for a collection-produced SeedLot")
        if self.cross_id is not None and (
            self.producer_plant_id is None and self.producer_plant_group_id is None
        ):
            raise ValueError("A cross is only valid for a SeedLot with a collection producer")
        return self


class SeedLotCreate(SeedLotWrite, AcquisitionOnCreate):
    @model_validator(mode="after")
    def reject_reversed_result(self) -> Self:
        if self.lifecycle == SeedLotLifecycle.REVERSED:
            raise ValueError("Reversed is assigned only by Harvest conversion reversal")
        return self


class SeedLotUpdate(SeedLotWrite):
    # MOVE-001: a location change through PUT is recorded as a dated move ("Edited") unless
    # this explicit correction flag asks for a plain overwrite without history.
    location_correction: bool = False


class BotanicalIdentitySummary(BaseModel):
    id: UUID
    display_label: str


class SupplierSummary(BaseModel):
    id: UUID
    name: str


class GeographicPlaceSummary(BaseModel):
    id: UUID
    display_path: str


class LocationSummary(BaseModel):
    id: UUID
    display_path: str


class ProducerPlantSummary(BaseModel):
    id: UUID
    label: str | None
    lifecycle: PlantLifecycle
    botanical_identity: BotanicalIdentitySummary


class ProducerPlantGroupSummary(BaseModel):
    id: UUID
    label: str | None
    lifecycle: PlantGroupLifecycle
    botanical_identity: BotanicalIdentitySummary


class OrderSummary(BaseModel):
    id: UUID
    order_reference: str | None
    ordered_on: PartialDate | None


class SeedLotCrossSummary(BaseModel):
    """CROSS-001: the lot's cross; its pollen parent is the lot's second (pollen) parent."""

    id: UUID
    code: str | None
    occurred_on: PartialDate
    status: Literal["pollinated", "set", "failed", "harvested"]
    pollen_kind: Literal["plant", "plant_group", "external", "open", "unknown", "self"]
    pollen_parent_kind: Literal["plant", "plant_group"] | None
    pollen_parent_id: UUID | None
    # The pollen parent's label, external name, or None (then pollen_kind describes it).
    pollen_label: str | None


class SeedLotResponse(BaseModel):
    # ACQUISITION-001: own acquisition, or the nearest ancestor's with inherited = true.
    acquisition: MaterialAcquisition | None = None
    order_id: UUID | None = None
    order: OrderSummary | None = None
    harvest_conversion_id: UUID | None = None
    id: UUID
    primary_photo: PrimaryPhotoResponse | None = None
    botanical_identity_id: UUID
    botanical_identity: BotanicalIdentitySummary
    identification_qualifier: IdentificationQualifier = IdentificationQualifier.NONE
    label: str | None
    source_kind: SeedLotSourceKind
    source_detail: str | None
    producer_plant_id: UUID | None
    producer_plant: ProducerPlantSummary | None
    producer_plant_group_id: UUID | None
    producer_plant_group: ProducerPlantGroupSummary | None
    cross_id: UUID | None = None
    cross: SeedLotCrossSummary | None = None
    supplier_id: UUID | None
    supplier: SupplierSummary | None
    material_provenance_place_id: UUID | None
    material_provenance: GeographicPlaceSummary | None
    provenance_site_id: UUID | None
    provenance_site: ProvenanceSiteSummary | None
    acquisition_date: PartialDate | None
    harvest_date: PartialDate | None
    quantity: SeedQuantity | None
    expected_viability_until: PartialDate | None
    location_id: UUID | None
    location: LocationSummary | None
    lifecycle: SeedLotLifecycle
    notes: str | None
    created_at: datetime
    updated_at: datetime
