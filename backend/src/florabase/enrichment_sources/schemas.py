from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict

SourceKind = Literal["local", "online"]
Availability = Literal["ready", "preparing", "dataset_missing"]
FillKind = Literal["taxonomy", "native_range", "profile"]
SourceStatus = Literal["linked", "not_found", "needs_review", "unavailable", "failed"]


class SourceSetting(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str
    kind: SourceKind
    fills: list[FillKind]
    enabled: bool
    availability: Availability


class SourceSettingWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool


class IdentitySourceState(SourceSetting):
    excluded: bool
    status: SourceStatus | None
    reason_code: str | None
    reason: str | None
    checked_at: datetime | None


class IdentitySourcesResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_id: UUID
    # Cultivars are linked to their species, so every source value is species-level.
    species_level: bool
    sources: list[IdentitySourceState]


class IdentitySourceWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    excluded: bool
