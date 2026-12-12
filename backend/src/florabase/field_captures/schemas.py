"""FIELD-CAPTURE-001: request and response contracts."""

from __future__ import annotations

import unicodedata
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from florabase.acquisitions.model import COLLECTOR_MAX, COLLECTOR_NUMBER_MAX, NOTES_MAX
from florabase.collection_photos.schemas import LocalPhotoResponse
from florabase.collection_photos.service import TargetType
from florabase.cuttings.model import MaterialType
from florabase.plants.schemas import PlantGroupQuantity
from florabase.provenance_sites.schemas import quantize_coordinate
from florabase.quick_add.schemas import QuickAddIdentity
from florabase.seed_lots.model import PartialDatePrecision
from florabase.seed_lots.schemas import PartialDate

FieldCaptureMaterial = Literal["seed_lot", "vegetative_lot", "plant", "plant_group"]
FieldCaptureDraftStatus = Literal["open", "completed", "discarded"]


def _validate_captured_on_day(captured_on: PartialDate) -> None:
    if captured_on.precision != PartialDatePrecision.DAY:
        raise ValueError("captured_on: day precision is required")
    assert captured_on.month is not None
    assert captured_on.day is not None
    captured = date(captured_on.year, captured_on.month, captured_on.day)
    max_allowed = datetime.now(UTC).date() + timedelta(days=1)
    if captured > max_allowed:
        raise ValueError("captured_on: capture date cannot be in the future")


def _validate_capture_options(
    *,
    position: object,
    provenance_site_id: UUID | None,
    material: FieldCaptureMaterial,
    material_type: MaterialType | None,
    quantity: PlantGroupQuantity | None,
) -> None:
    if position is not None and provenance_site_id is not None:
        raise ValueError("position: give either position or provenance_site_id, not both")

    if material_type is not None and material != "vegetative_lot":
        raise ValueError("material_type: only cuttings (vegetative_lot) accept material_type")

    if quantity is not None:
        if material not in {"plant_group", "vegetative_lot"}:
            raise ValueError(
                "quantity: only plant_group or vegetative_lot accepts a count quantity"
            )
        if quantity.value < 1:
            raise ValueError("quantity: must be at least 1")


def _has_control(value: str, *, allow_newlines: bool = False) -> bool:
    allowed = {"\n", "\t"} if allow_newlines else set()
    return any(unicodedata.category(c) == "Cc" and c not in allowed for c in value)


def _single_line(value: object) -> object:
    if not isinstance(value, str):
        return value
    normalized = " ".join(value.split())
    if not normalized:
        return None
    if _has_control(normalized):
        raise ValueError("Value must not contain control characters")
    return normalized


def _multiline(value: object) -> object:
    if not isinstance(value, str):
        return value
    normalized = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        return None
    if _has_control(normalized, allow_newlines=True):
        raise ValueError("Value must not contain unsupported control characters")
    return normalized


class FieldCaptureDraftPosition(BaseModel):
    """Coordinates saved on a draft (full 6-decimal precision, optional GPS accuracy)."""

    model_config = ConfigDict(extra="forbid")

    latitude: Decimal = Field(ge=-90, le=90, max_digits=9, decimal_places=6)
    longitude: Decimal = Field(ge=-180, le=180, max_digits=9, decimal_places=6)
    coordinate_accuracy_m: Decimal | None = Field(
        default=None, ge=0, max_digits=12, decimal_places=3
    )

    @field_validator("latitude", "longitude", mode="before")
    @classmethod
    def round_coordinate(cls, value: object) -> object:
        return quantize_coordinate(value)


class FieldCapturePosition(FieldCaptureDraftPosition):
    """Coordinates captured in the field plus site matching preferences."""

    site_name: str | None = Field(default=None, max_length=255)
    reuse_nearby_site: bool = True

    @field_validator("site_name", mode="before")
    @classmethod
    def normalize_site_name(cls, value: object) -> object:
        return _single_line(value)


class FieldCaptureRequest(BaseModel):
    """One atomic field capture creating material, identity, provenance site and W acquisition."""

    model_config = ConfigDict(extra="forbid")

    material: FieldCaptureMaterial
    identity: QuickAddIdentity
    captured_on: PartialDate
    position: FieldCapturePosition | None = None
    provenance_site_id: UUID | None = None
    collector: str | None = Field(default=None, max_length=COLLECTOR_MAX)
    collector_number: str | None = Field(default=None, max_length=COLLECTOR_NUMBER_MAX)
    material_type: MaterialType | None = None
    quantity: PlantGroupQuantity | None = None
    label: str | None = Field(default=None, max_length=255)
    location_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=NOTES_MAX)

    @field_validator("collector", "collector_number", "label", mode="before")
    @classmethod
    def normalize_single_line(cls, value: object) -> object:
        return _single_line(value)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> object:
        return _multiline(value)

    @model_validator(mode="after")
    def validate_capture(self) -> Self:
        _validate_captured_on_day(self.captured_on)
        _validate_capture_options(
            position=self.position,
            provenance_site_id=self.provenance_site_id,
            material=self.material,
            material_type=self.material_type,
            quantity=self.quantity,
        )
        return self


class FieldCaptureResponse(BaseModel):
    capture_id: UUID
    record_kind: FieldCaptureMaterial
    record_id: UUID
    identity_id: UUID
    identity_display_label: str
    identity_created: bool
    wfo_linked: bool
    provenance_site_id: UUID | None
    provenance_site_name: str | None
    provenance_site_created: bool
    acquisition_id: UUID
    accession_number: str | None
    replayed: bool


class FieldCaptureDraftCreate(BaseModel):
    """Save-for-later field capture holding date, optional position, notes, and later a photo."""

    model_config = ConfigDict(extra="forbid")

    captured_on: PartialDate
    position: FieldCaptureDraftPosition | None = None
    notes: str | None = Field(default=None, max_length=NOTES_MAX)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> object:
        return _multiline(value)

    @model_validator(mode="after")
    def validate_draft(self) -> Self:
        _validate_captured_on_day(self.captured_on)
        return self


class FieldCaptureDraftPhotoResponse(BaseModel):
    draft_id: UUID
    attachment_id: UUID
    media_asset_id: UUID
    original_filename: str
    media_type: Literal["image/jpeg", "image/png", "image/webp"]
    thumbnail_url: str
    content_url: str


class FieldCaptureDraftResponse(BaseModel):
    id: UUID
    status: FieldCaptureDraftStatus
    captured_on: PartialDate
    latitude: Decimal | None
    longitude: Decimal | None
    coordinate_accuracy_m: Decimal | None
    notes: str | None
    photo_attachment_id: UUID | None
    thumbnail_url: str | None
    content_url: str | None
    completed_record_kind: TargetType | None
    completed_record_id: UUID | None
    replayed: bool = False
    created_at: datetime
    updated_at: datetime


class FieldCaptureDraftListResponse(BaseModel):
    items: list[FieldCaptureDraftResponse]
    total: int


class FieldCaptureDraftCompleteNewRequest(BaseModel):
    """Complete a saved draft as a new collection item; date, position and notes are overridable."""

    model_config = ConfigDict(extra="forbid")

    material: FieldCaptureMaterial
    identity: QuickAddIdentity
    captured_on: PartialDate | None = None
    position: FieldCapturePosition | None = None
    provenance_site_id: UUID | None = None
    collector: str | None = Field(default=None, max_length=COLLECTOR_MAX)
    collector_number: str | None = Field(default=None, max_length=COLLECTOR_NUMBER_MAX)
    material_type: MaterialType | None = None
    quantity: PlantGroupQuantity | None = None
    label: str | None = Field(default=None, max_length=255)
    location_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=NOTES_MAX)

    @field_validator("collector", "collector_number", "label", mode="before")
    @classmethod
    def normalize_single_line(cls, value: object) -> object:
        return _single_line(value)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> object:
        return _multiline(value)

    @model_validator(mode="after")
    def validate_completion(self) -> Self:
        if self.captured_on is not None:
            _validate_captured_on_day(self.captured_on)
        _validate_capture_options(
            position=self.position,
            provenance_site_id=self.provenance_site_id,
            material=self.material,
            material_type=self.material_type,
            quantity=self.quantity,
        )
        return self


class FieldCaptureDraftAttachRequest(BaseModel):
    """Attach a saved draft's photo to an existing collection record."""

    model_config = ConfigDict(extra="forbid")

    target_type: TargetType
    target_id: UUID


class FieldCaptureDraftAttachResponse(BaseModel):
    draft_id: UUID
    status: Literal["completed"]
    target_type: TargetType
    target_id: UUID
    photo: LocalPhotoResponse
    is_primary: bool
