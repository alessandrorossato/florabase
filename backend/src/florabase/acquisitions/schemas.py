"""Acquisition contracts (ACQUISITION-001).

This module imports no material schema module: the four material schemas import it for their
create payloads and responses.
"""

import unicodedata
from datetime import date, datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from florabase.acquisitions.model import (
    ACCESSION_MAX,
    COLLECTOR_MAX,
    COLLECTOR_NUMBER_MAX,
    NOTES_MAX,
    PERMIT_MAX,
)

ProvenanceTypeValue = Literal["W", "Z", "G", "U"]
MaterialKind = Literal["plant", "plant_group", "seed_lot", "vegetative_lot"]
SourceKind = Literal[
    "plant", "plant_group", "seed_lot", "vegetative_lot", "sowing", "propagation_attempt"
]


def _has_control(value: str, *, allow_newlines: bool = False) -> bool:
    allowed = {"\n", "\t"} if allow_newlines else set()
    return any(unicodedata.category(c) == "Cc" and c not in allowed for c in value)


def single_line(value: object) -> object:
    if not isinstance(value, str):
        return value
    normalized = " ".join(value.split())
    if not normalized:
        return None
    if _has_control(normalized):
        raise ValueError("Value must not contain control characters")
    return normalized


def multiline(value: object) -> object:
    if not isinstance(value, str):
        return value
    normalized = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        return None
    if _has_control(normalized, allow_newlines=True):
        raise ValueError("Value must not contain unsupported control characters")
    return normalized


class ReceivedOn(BaseModel):
    """A partial date (year, month or day precision), like the material dates."""

    model_config = ConfigDict(extra="forbid")

    precision: Literal["year", "month", "day"]
    year: int = Field(ge=1, le=9999)
    month: int | None = Field(default=None, ge=1, le=12)
    day: int | None = Field(default=None, ge=1, le=31)

    @model_validator(mode="after")
    def validate_precision(self) -> Self:
        if self.precision == "year":
            if self.month is not None or self.day is not None:
                raise ValueError("Year precision must not include month or day")
        elif self.precision == "month":
            if self.month is None or self.day is not None:
                raise ValueError("Month precision requires month and must not include day")
        else:
            if self.month is None or self.day is None:
                raise ValueError("Day precision requires month and day")
            date(self.year, self.month, self.day)
        return self


class AcquisitionWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Blank on create with an accession template set: the next number is allocated.
    accession_number: str | None = Field(default=None, max_length=ACCESSION_MAX)
    provenance_type: ProvenanceTypeValue = "U"
    received_on: ReceivedOn | None = None
    collector: str | None = Field(default=None, max_length=COLLECTOR_MAX)
    collector_number: str | None = Field(default=None, max_length=COLLECTOR_NUMBER_MAX)
    permit_reference: str | None = Field(default=None, max_length=PERMIT_MAX)
    notes: str | None = Field(default=None, max_length=NOTES_MAX)

    @field_validator(
        "accession_number", "collector", "collector_number", "permit_reference", mode="before"
    )
    @classmethod
    def normalize_line(cls, value: object) -> object:
        return single_line(value)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> object:
        return multiline(value)


class AcquisitionCreate(AcquisitionWrite):
    pass


class AcquisitionUpdate(AcquisitionWrite):
    pass


class AcquisitionOnCreate(BaseModel):
    """Mixin for the four material create payloads: link an existing or a new acquisition."""

    acquisition_id: UUID | None = None
    acquisition: AcquisitionCreate | None = None

    @model_validator(mode="after")
    def one_acquisition(self) -> Self:
        if self.acquisition_id is not None and self.acquisition is not None:
            raise ValueError("Give either acquisition_id or acquisition, not both")
        return self


class MaterialAcquisition(BaseModel):
    """The acquisition shown on a material: its own, or the nearest ancestor's (inherited)."""

    id: UUID
    accession_number: str | None
    provenance_type: ProvenanceTypeValue
    inherited: bool
    # Set when inherited: the ancestor record that holds the acquisition.
    source_kind: MaterialKind | None = None
    source_id: UUID | None = None


class AcquisitionResponse(BaseModel):
    id: UUID
    accession_number: str | None
    provenance_type: ProvenanceTypeValue
    received_on: ReceivedOn | None
    collector: str | None
    collector_number: str | None
    permit_reference: str | None
    notes: str | None
    material_count: int
    # List summaries, so a page of rows needs no per-row query. Optional for older payloads.
    material_counts: dict[MaterialKind, int] | None = None
    material_names: list[str] | None = None
    created_at: datetime
    updated_at: datetime


class AcquisitionMaterial(BaseModel):
    kind: MaterialKind
    id: UUID
    label: str | None
    botanical_identity_id: UUID
    botanical_identity_label: str
    lifecycle: str


class AcquisitionDetail(AcquisitionResponse):
    materials: list[AcquisitionMaterial]


class AcquisitionList(BaseModel):
    items: list[AcquisitionResponse]
    total: int


class AccessionPreview(BaseModel):
    template: str | None
    # The number the next acquisition would get this year (not reserved).
    next_accession_number: str | None
