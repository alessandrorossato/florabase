"""ENTRY-FLOW-001: atomic acquisition endpoint for newly acquired seeds, plants, or cuttings."""

from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from florabase.acquisitions.schemas import AcquisitionCreate
from florabase.cuttings.model import MaterialType
from florabase.cuttings.schemas import Line, Notes, PositiveCuttingQuantity
from florabase.orders.schemas import Money, OrderWrite
from florabase.plants.model import DirectOriginKind
from florabase.plants.schemas import PlantGroupQuantity
from florabase.quick_add.schemas import QuickAddIdentity
from florabase.seed_lots.model import SeedLotSourceKind
from florabase.seed_lots.schemas import PartialDate, SeedQuantity, _notes, _single_line
from florabase.suppliers.schemas import SupplierCreate


class EntrySupplierChoice(BaseModel):
    """Exactly one of an existing supplier id or a new SupplierCreate payload."""

    model_config = ConfigDict(extra="forbid")
    existing_id: UUID | None = None
    new: SupplierCreate | None = None

    @model_validator(mode="after")
    def exactly_one(self) -> Self:
        if (self.existing_id is None) == (self.new is None):
            raise ValueError("supplier_choice: give either existing_id or new")
        return self


class EntryOrderCreate(BaseModel):
    """Order fields for inline creation; supplier_id is supplied by the top-level supplier."""

    model_config = ConfigDict(extra="forbid")

    ordered_on: PartialDate | None = None
    order_reference: str | None = Field(default=None, max_length=255)
    total_price: Money | None = None
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    notes: str | None = Field(default=None, max_length=20_000)

    @field_validator("order_reference", mode="before")
    @classmethod
    def reference(cls, value: object) -> object:
        return OrderWrite.reference(value)

    @field_validator("notes", mode="before")
    @classmethod
    def notes_text(cls, value: object) -> object:
        return OrderWrite.notes_text(value)

    @field_validator("total_price", mode="before")
    @classmethod
    def exact_price(cls, value: object) -> object:
        return OrderWrite.exact_price(value)

    @model_validator(mode="after")
    def price_currency(self) -> Self:
        if (self.total_price is None) != (self.currency is None):
            raise ValueError("Total price and currency must be supplied or cleared together")
        if self.total_price is not None and (
            not self.total_price.is_finite() or self.total_price < 0
        ):
            raise ValueError("Total price must be finite and non-negative")
        return self


class EntryOrderChoice(BaseModel):
    """Exactly one of an existing order id or a new inline order payload."""

    model_config = ConfigDict(extra="forbid")
    existing_id: UUID | None = None
    new: EntryOrderCreate | None = None

    @model_validator(mode="after")
    def exactly_one(self) -> Self:
        if (self.existing_id is None) == (self.new is None):
            raise ValueError("order_choice: give either existing_id or new")
        return self


class EntryAcquisitionChoice(BaseModel):
    """Exactly one of an existing acquisition id or a new AcquisitionCreate payload."""

    model_config = ConfigDict(extra="forbid")
    existing_id: UUID | None = None
    new: AcquisitionCreate | None = None

    @model_validator(mode="after")
    def exactly_one(self) -> Self:
        if (self.existing_id is None) == (self.new is None):
            raise ValueError("acquisition_choice: give either existing_id or new")
        return self


class EntrySeedLotMaterial(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["seed_lot"]
    label: str | None = Field(default=None, max_length=255)
    source_kind: SeedLotSourceKind = SeedLotSourceKind.UNKNOWN
    source_detail: str | None = Field(default=None, max_length=255)
    material_provenance_place_id: UUID | None = None
    provenance_site_id: UUID | None = None
    acquisition_date: PartialDate | None = None
    harvest_date: PartialDate | None = None
    quantity: SeedQuantity | None = None
    expected_viability_until: PartialDate | None = None
    location_id: UUID | None = None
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
    def validate_seed_lot(self) -> Self:
        if self.source_kind == SeedLotSourceKind.COLLECTION_PRODUCED:
            raise ValueError(
                "source_kind: collection-produced seed lots belong to Harvest, "
                "not acquisition entry"
            )
        if self.source_kind != SeedLotSourceKind.OTHER and self.source_detail is not None:
            raise ValueError("source_detail: only valid when source_kind is other")
        if self.quantity is not None and self.quantity.value == 0:
            raise ValueError("quantity: a new active seed lot cannot have zero quantity")
        return self


class EntryPlantMaterial(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["plant"]
    label: str | None = Field(default=None, max_length=255)
    direct_origin_kind: DirectOriginKind = DirectOriginKind.UNKNOWN
    direct_origin_detail: str | None = Field(default=None, max_length=255)
    material_provenance_place_id: UUID | None = None
    provenance_site_id: UUID | None = None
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
        if (
            self.direct_origin_kind != DirectOriginKind.OTHER
            and self.direct_origin_detail is not None
        ):
            raise ValueError("direct_origin_detail: only valid when direct_origin_kind is other")
        return self


class EntryPlantGroupMaterial(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["plant_group"]
    label: str | None = Field(default=None, max_length=255)
    direct_origin_kind: DirectOriginKind = DirectOriginKind.UNKNOWN
    direct_origin_detail: str | None = Field(default=None, max_length=255)
    material_provenance_place_id: UUID | None = None
    provenance_site_id: UUID | None = None
    collection_entry_date: PartialDate | None = None
    location_id: UUID | None = None
    quantity: PlantGroupQuantity | None = None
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
    def validate_group(self) -> Self:
        if (
            self.direct_origin_kind != DirectOriginKind.OTHER
            and self.direct_origin_detail is not None
        ):
            raise ValueError("direct_origin_detail: only valid when direct_origin_kind is other")
        if self.quantity is not None and self.quantity.value == 0:
            raise ValueError("quantity: a new active group needs at least one plant")
        return self


class EntryVegetativeLotMaterial(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["vegetative_lot"]
    label: Line = None
    material_type: MaterialType
    source_kind: Literal["purchased", "gift_exchange", "wild_collected", "other", "unknown"] = (
        "unknown"
    )
    source_detail: Line = None
    material_provenance_place_id: UUID | None = None
    provenance_site_id: UUID | None = None
    location_id: UUID | None = None
    taken_on: PartialDate | None = None
    initial_quantity: PositiveCuttingQuantity | None = None
    notes: Notes = None

    @model_validator(mode="after")
    def validate_source(self) -> Self:
        if self.source_detail is not None and self.source_kind != "other":
            raise ValueError("source_detail: only valid when source_kind is other")
        return self


EntryMaterial = Annotated[
    EntrySeedLotMaterial
    | EntryPlantMaterial
    | EntryPlantGroupMaterial
    | EntryVegetativeLotMaterial,
    Field(discriminator="kind"),
]


class EntryAcquireRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    identity: QuickAddIdentity
    supplier: EntrySupplierChoice | None = None
    order: EntryOrderChoice | None = None
    acquisition: EntryAcquisitionChoice | None = None
    material: EntryMaterial

    @model_validator(mode="after")
    def validate_order_compatibility(self) -> Self:
        if self.order is None:
            return self
        if self.material.kind in {"plant", "plant_group"}:
            raise ValueError("order: only seed lots and vegetative lots can link to an order")
        if self.material.kind == "seed_lot" and self.material.source_kind not in {
            SeedLotSourceKind.PURCHASED,
            SeedLotSourceKind.PURCHASED_FRUIT,
        }:
            raise ValueError(
                "order: only purchased or purchased-fruit seed lots can link to an order"
            )
        if self.material.kind == "vegetative_lot" and self.material.source_kind != "purchased":
            raise ValueError("order: only purchased cuttings can link to an order")
        return self


class EntryAcquireResponse(BaseModel):
    record_kind: Literal["seed_lot", "plant", "plant_group", "vegetative_lot"]
    record_id: UUID
    identity_id: UUID
    identity_display_label: str
    identity_created: bool
    wfo_linked: bool
    supplier_id: UUID | None = None
    supplier_created: bool = False
    order_id: UUID | None = None
    order_created: bool = False
    acquisition_id: UUID | None = None
    acquisition_created: bool = False
