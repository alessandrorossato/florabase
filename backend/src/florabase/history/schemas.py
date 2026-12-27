from datetime import datetime
from enum import StrEnum
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from florabase.collection_photos.schemas import PrimaryPhotoResponse
from florabase.seed_lots.schemas import PartialDate


class HistoryCategory(StrEnum):
    EVENT = "event"
    PROPAGATION = "propagation"
    GERMINATION = "germination"
    HARVEST = "harvest"
    MATERIAL = "material"
    SCHEDULE = "schedule"


class HistorySubjectKind(StrEnum):
    PLANT = "plant"
    PLANT_GROUP = "plant_group"
    SOWING = "sowing"
    VEGETATIVE_LOT = "vegetative_lot"
    PROPAGATION_ATTEMPT = "propagation_attempt"
    HARVEST = "harvest"
    HARVEST_INVENTORY = "harvest_inventory"
    SEED_LOT = "seed_lot"
    SCHEDULED_ACTIVITY = "scheduled_activity"


class HistoryScope(StrEnum):
    ALL = "all"
    DIARY = "diary"


class HistoryEntryType(StrEnum):
    CARE = "care"
    OBSERVATIONS = "observations"
    CULTIVATION = "cultivation"
    STATUS = "status"


class HistoryReference(BaseModel):
    kind: HistorySubjectKind | Literal["location", "botanical_identity"]
    id: UUID
    label: str
    harvest_id: UUID | None = None


class HistoryEntry(BaseModel):
    key: str
    category: HistoryCategory
    source_kind: Literal[
        "event",
        "operation_receipt",
        "germination",
        "rooting_observation",
        "harvest",
        "disposition",
        "conversion",
        "scheduled_activity",
    ]
    source_id: UUID
    subtype: str
    occurred_on: PartialDate | None
    occurred_at: datetime | None
    recorded_at: datetime
    date_basis: Literal["occurred", "recorded"]
    title: str
    context: str
    primary: HistoryReference
    related: list[HistoryReference] = Field(max_length=2)
    status: Literal["applied", "reversed"] | None
    notes: str | None = None
    identity: HistoryReference | None = None
    # Whether the photo belongs to the entry itself or is the record's primary photo.
    photo: PrimaryPhotoResponse | None = None
    photo_of: Literal["entry", "record"] | None = None
    batch_id: UUID | None = None


class HistoryResponse(BaseModel):
    items: list[HistoryEntry]
    total: int
    offset: int
    limit: int
