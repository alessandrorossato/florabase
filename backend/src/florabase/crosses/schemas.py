from datetime import datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from florabase.crosses.model import PollenKind
from florabase.lineage.schemas import (
    CrossStatusValue,
    ExternalParentSummary,
    PlantGroupLineageNode,
    PlantLineageNode,
    SeedLotLineageNode,
)
from florabase.seed_lots.schemas import PartialDate, _notes, _single_line

ParentKind = Literal["plant", "plant_group"]
ManualCrossStatus = Literal["pollinated", "set", "failed"]


def _text(value: object, *, multiline: bool = False) -> object:
    if value is not None and not isinstance(value, str):
        return value
    return _notes(value) if multiline else _single_line(value)


class ParentReference(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: ParentKind
    id: UUID


class ExternalParentWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=255)
    botanical_identity_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=20_000)

    @field_validator("name", mode="before")
    @classmethod
    def normalize_name(cls, value: object) -> object:
        return _text(value)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> object:
        return _text(value, multiline=True)


class ExternalParentResponse(ExternalParentSummary):
    notes: str | None
    used_by_crosses: int
    created_at: datetime
    updated_at: datetime


class PollenParentInput(BaseModel):
    """The pollen parent: a collection Plant or Plant group, an external parent, or a kind."""

    model_config = ConfigDict(extra="forbid")
    kind: PollenKind
    # kind plant / plant_group: the record.
    id: UUID | None = None
    # kind external: an existing external parent, or a new one (matched by name if it exists).
    external_parent_id: UUID | None = None
    external_parent: ExternalParentWrite | None = None

    @model_validator(mode="after")
    def matches_kind(self) -> Self:
        collection = self.kind in (PollenKind.PLANT, PollenKind.PLANT_GROUP)
        external = self.kind == PollenKind.EXTERNAL
        if collection != (self.id is not None):
            raise ValueError("A Plant or Plant group pollen parent needs its id, and only then")
        has_external = self.external_parent_id is not None or self.external_parent is not None
        if external != has_external:
            raise ValueError(
                "An external pollen parent needs external_parent_id or external_parent"
            )
        if self.external_parent_id is not None and self.external_parent is not None:
            raise ValueError("Give either external_parent_id or external_parent, not both")
        return self


class CrossWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pollen: PollenParentInput
    occurred_on: PartialDate
    code: str | None = Field(default=None, max_length=64)
    notes: str | None = Field(default=None, max_length=20_000)

    @field_validator("code", mode="before")
    @classmethod
    def normalize_code(cls, value: object) -> object:
        return _text(value)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> object:
        return _text(value, multiline=True)


class CrossCreate(CrossWrite):
    seed_parent: ParentReference
    status: ManualCrossStatus = "pollinated"


class CrossUpdate(CrossWrite):
    # The seed parent can change only while no seed lot comes from the cross.
    seed_parent: ParentReference
    # Omitted keeps the status. "harvested" is set only by linking a seed lot.
    status: ManualCrossStatus | None = None
    expected_updated_at: AwareDatetime | None = None


class CrossResponse(BaseModel):
    id: UUID
    code: str | None
    seed_parent: PlantLineageNode | PlantGroupLineageNode
    pollen_kind: PollenKind
    pollen_parent: PlantLineageNode | PlantGroupLineageNode | None
    external_parent: ExternalParentSummary | None
    occurred_on: PartialDate
    status: CrossStatusValue
    notes: str | None
    # Every seed lot recorded from this cross, reversed ones included.
    seed_lots: list[SeedLotLineageNode]
    created_at: datetime
    updated_at: datetime


class CrossList(BaseModel):
    total: int
    offset: int
    limit: int
    items: list[CrossResponse]
