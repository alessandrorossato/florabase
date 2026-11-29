from datetime import datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from florabase.bulk.schemas import BulkKind, BulkPrecondition, BulkReference
from florabase.plants.schemas import LocationSummary
from florabase.seed_lots.schemas import PartialDate, _notes

MoveKind = BulkKind


def _unique(references: list[BulkReference] | list[BulkPrecondition]) -> None:
    if len({(row.kind, row.id) for row in references}) != len(references):
        raise ValueError("duplicate_reference: select each typed record only once")


class MovePreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    targets: list[BulkReference] = Field(min_length=1, max_length=100)
    to_location_id: UUID

    @model_validator(mode="after")
    def unique_references(self) -> Self:
        _unique(self.targets)
        return self


class MoveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    targets: list[BulkPrecondition] = Field(min_length=1, max_length=100)
    to_location_id: UUID
    occurred_on: PartialDate
    reason: str | None = Field(default=None, max_length=2000)
    # Optional: bulk sends the preview's target version; MoveDialog may leave it out.
    expected_target_updated_at: AwareDatetime | None = None

    @field_validator("reason", mode="before")
    @classmethod
    def normalize_reason(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _notes(value)

    @model_validator(mode="after")
    def unique_references(self) -> Self:
        _unique(self.targets)
        return self


class MoveTargetResult(BaseModel):
    kind: MoveKind
    id: UUID
    label: str
    status: Literal["moved", "unchanged"]
    from_location: LocationSummary | None
    to_location: LocationSummary
    updated_at: datetime


class MoveResult(BaseModel):
    batch_id: UUID
    moved_count: int
    unchanged_count: int
    results: list[MoveTargetResult]


class MoveHistoryEntry(BaseModel):
    id: UUID
    source: Literal["movement", "event"]
    occurred_on: PartialDate | None
    from_location: LocationSummary | None
    to_location: LocationSummary
    reason: str | None
    created_at: datetime
    created_by: str | None


class MoveHistoryResponse(BaseModel):
    items: list[MoveHistoryEntry]
    # When history recording started on this installation; earlier moves were not recorded.
    # When material movement history started; null for Plant and PlantGroup Event history.
    recorded_since: datetime | None
