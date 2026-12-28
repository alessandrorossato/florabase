"""Payloads and answers of the offline actions (OFFLINE-ACTIONS-001, OFFLINE-ACTIONS-002)."""

from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from florabase.bulk.care_schemas import (
    BulkCareEventKind,
    BulkCareRecordReference,
    BulkCareRecordTargets,
    BulkCareRow,
    BulkCareTargetKind,
)
from florabase.bulk.schemas import BulkReference
from florabase.events.model import EventKind
from florabase.events.schemas import EventCreate, _notes
from florabase.schedule.schemas import CalendarDay, ScheduleTarget
from florabase.seed_lots.schemas import PartialDate
from florabase.seed_lots.schemas import _notes as _reason_notes
from florabase.sowings.schemas import SowingCreate

# Kinds that only add a journal line. The others change the record or have their own workflow.
JOURNAL_KINDS = frozenset(
    {
        EventKind.OBSERVATION,
        EventKind.REPOTTING,
        EventKind.FLOWERING,
        EventKind.FRUITING,
        EventKind.PRUNING,
        EventKind.TREATMENT,
        EventKind.MEASUREMENT,
        EventKind.WATERING,
        EventKind.FEEDING,
        EventKind.OTHER,
    }
)

ActionType = Literal[
    "journal_entry",
    "care",
    "schedule_complete",
    "move",
    "sowing_create",
    "germination_add",
]
Outcome = Literal["applied", "partly_applied", "already_done"]
MoveRecordStatus = Literal["moved", "already_there", "location_changed", "missing", "inactive"]


class JournalEntryAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["journal_entry"]
    target_kind: BulkCareTargetKind
    target_id: UUID
    event: EventCreate

    @model_validator(mode="after")
    def adds_a_line_only(self) -> Self:
        if self.event.kind not in JOURNAL_KINDS:
            raise ValueError("This kind of entry changes the record and needs its own workflow")
        if self.event.kind == EventKind.MEASUREMENT and self.target_kind != "plant":
            raise ValueError("Measurements are recorded for individual Plants, not PlantGroups")
        return self


class CareAction(BulkCareRecordTargets):
    """Care for the records the phone showed, never for whatever is in a place by now."""

    type: Literal["care"]
    kind: BulkCareEventKind
    occurred_on: PartialDate | None = None
    notes: str | None = Field(default=None, max_length=20_000)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> object:
        return _notes(value) if isinstance(value, str) else value


class OfflineScheduleEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal[
        "observation",
        "repotting",
        "watering",
        "feeding",
        "pruning",
        "treatment",
        "other",
    ]
    occurred_on: CalendarDay
    notes: str | None = Field(default=None, max_length=20_000)

    @field_validator("notes", mode="before")
    @classmethod
    def normalize_notes(cls, value: object) -> object:
        return _notes(value) if isinstance(value, str) else value


class ScheduleCompleteAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["schedule_complete"]
    activity_id: UUID
    # What the phone showed. A new date or title does not matter, another record does.
    seen_target: ScheduleTarget | None
    completed_on: CalendarDay | None = None
    event: OfflineScheduleEvent | None = None


class MoveTarget(BulkReference):
    # What the phone showed when the move was recorded; null means unplaced.
    seen_location_id: UUID | None


class MoveAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["move"]
    targets: list[MoveTarget] = Field(min_length=1, max_length=100)
    to_location_id: UUID
    occurred_on: PartialDate
    reason: str | None = Field(default=None, max_length=2000)

    @field_validator("reason", mode="before")
    @classmethod
    def normalize_reason(cls, value: object) -> object:
        if value is not None and not isinstance(value, str):
            return value
        return _reason_notes(value)

    @model_validator(mode="after")
    def unique_references(self) -> Self:
        if len({(row.kind, row.id) for row in self.targets}) != len(self.targets):
            raise ValueError("duplicate_reference: select each typed record only once")
        return self


class SowingCreateAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["sowing_create"]
    sowing: SowingCreate


class GerminationAddAction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    type: Literal["germination_add"]
    sowing_id: UUID
    observed_on: CalendarDay
    newly_germinated_count: int = Field(ge=0)
    expected_existing_count: int | None = Field(default=None, ge=0)


OfflineActionPayload = Annotated[
    JournalEntryAction
    | CareAction
    | ScheduleCompleteAction
    | MoveAction
    | SowingCreateAction
    | GerminationAddAction,
    Field(discriminator="type"),
]


class OfflineActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    recorded_at: AwareDatetime = Field(
        description="When the person saved the action, by the clock of the device."
    )
    action: OfflineActionPayload


class SkippedRecord(BulkCareRecordReference):
    label: str
    reason: Literal["missing", "inactive"]

    @classmethod
    def from_row(cls, row: BulkCareRow) -> Self:
        return cls(
            kind=row.kind,
            id=row.id,
            label=row.label,
            reason="missing" if row.lifecycle is None else "inactive",
        )


class MoveActionRecord(BulkReference):
    label: str
    status: MoveRecordStatus
    current_location_id: UUID | None = None
    current_location: str | None = None


class OfflineActionResponse(BaseModel):
    id: UUID
    type: ActionType
    outcome: Outcome
    event_ids: list[UUID] = Field(description="Journal entries this action added.")
    batch_id: UUID | None = Field(
        default=None, description="Undo handle of a care action, or batch handle of a move action."
    )
    skipped: list[SkippedRecord] = []
    move_records: list[MoveActionRecord] = []
    sowing_id: UUID | None = Field(
        default=None, description="Sowing created by a sowing_create action."
    )
    observation_id: UUID | None = Field(
        default=None, description="Germination observation added by a germination_add action."
    )
    entry_not_saved: bool = Field(
        default=False,
        description=(
            "True when the activity was already completed elsewhere and the journal entry sent "
            "with this action was therefore not added."
        ),
    )
    replayed: bool = Field(
        default=False, description="True when this key was already accepted earlier."
    )
