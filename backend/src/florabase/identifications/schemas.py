import unicodedata
from datetime import datetime
from typing import Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from florabase.botanical_identities.schemas import format_identity_display_label
from florabase.identifications.model import (
    IdentificationBasis,
    IdentificationQualifier,
    IdentificationTargetKind,
)
from florabase.seed_lots.schemas import PartialDate


def _contains_control_character(value: str, *, allow_multiline: bool = False) -> bool:
    allowed = {"\n", "\t"} if allow_multiline else set()
    return any(unicodedata.category(ch) == "Cc" and ch not in allowed for ch in value)


def _normalize_optional_line(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = " ".join(value.split())
    if not normalized:
        return None
    if _contains_control_character(normalized):
        raise ValueError("Value must not contain control characters")
    return normalized


def _normalize_optional_remarks(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        return None
    if _contains_control_character(normalized, allow_multiline=True):
        raise ValueError("Remarks must not contain control characters")
    return normalized


def format_qualified_display_label(
    scientific_name: str,
    cultivar_name: str | None,
    qualifier: IdentificationQualifier | str,
) -> str:
    """Format a botanical identity display label with a record-level provisional qualifier."""
    q = qualifier.value if isinstance(qualifier, IdentificationQualifier) else qualifier
    base_name = scientific_name.strip()
    if q in ("cf", "aff"):
        marker = f"{q}."
        parts = base_name.split(None, 1)
        qualified_sci = (
            f"{parts[0]} {marker} {parts[1]}" if len(parts) == 2 else f"{marker} {base_name}"
        )
        return format_identity_display_label(qualified_sci, cultivar_name)
    if q == "sp":
        lowered = base_name.lower()
        qualified_sci = (
            base_name if lowered.endswith((" sp.", " spp.", " sp")) else f"{base_name} sp."
        )
        return format_identity_display_label(qualified_sci, cultivar_name)
    display = format_identity_display_label(base_name, cultivar_name)
    if q == "provisional":
        return f"{display} (provisional)"
    return display


class IdentificationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    botanical_identity_id: UUID
    basis: IdentificationBasis = IdentificationBasis.UNKNOWN
    qualifier: IdentificationQualifier = IdentificationQualifier.NONE
    determined_by: str | None = Field(default=None, max_length=200)
    determined_on: PartialDate | None = None
    verification_level: int | None = Field(default=None, ge=0, le=4)
    remarks: str | None = Field(default=None, max_length=20000)
    received_as: bool = False

    @field_validator("determined_by", mode="before")
    @classmethod
    def normalize_determined_by(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _normalize_optional_line(value)

    @field_validator("remarks", mode="before")
    @classmethod
    def normalize_remarks(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _normalize_optional_remarks(value)


class IdentificationUpdate(BaseModel):
    """Metadata-only edit on the latest identification row (never changes taxon)."""

    model_config = ConfigDict(extra="forbid")

    basis: IdentificationBasis | None = None
    qualifier: IdentificationQualifier | None = None
    determined_by: str | None = Field(default=None, max_length=200)
    determined_on: PartialDate | None = None
    verification_level: int | None = Field(default=None, ge=0, le=4)
    remarks: str | None = Field(default=None, max_length=20000)
    received_as: bool | None = None

    @field_validator("determined_by", mode="before")
    @classmethod
    def normalize_determined_by(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _normalize_optional_line(value)

    @field_validator("remarks", mode="before")
    @classmethod
    def normalize_remarks(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _normalize_optional_remarks(value)

    @model_validator(mode="after")
    def reject_null_required_fields(self) -> Self:
        for field_name in ("basis", "qualifier", "received_as"):
            if field_name in self.model_fields_set and getattr(self, field_name) is None:
                raise ValueError(f"{field_name} cannot be null")
        return self


class IdentificationBotanicalIdentitySummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    scientific_name: str
    cultivar_name: str | None = None
    common_name: str | None = None
    display_label: str


class IdentificationResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    target_kind: IdentificationTargetKind
    target_id: UUID
    botanical_identity_id: UUID
    botanical_identity: IdentificationBotanicalIdentitySummary
    qualified_display_label: str
    determined_by: str | None
    determined_on: PartialDate | None
    basis: IdentificationBasis
    qualifier: IdentificationQualifier
    verification_level: int | None
    remarks: str | None
    received_as: bool
    is_backfilled: bool
    is_current: bool
    superseded_at: datetime | None
    created_at: datetime
    updated_at: datetime
    created_by_user_id: UUID | None
    can_edit: bool
    can_delete: bool


class IdentificationHistoryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_kind: IdentificationTargetKind
    target_id: UUID
    current: IdentificationResponse
    items: list[IdentificationResponse]
    total: int
