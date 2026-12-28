"""Payloads and answers of the offline actions (OFFLINE-ACTIONS-001)."""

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
from florabase.events.model import EventKind
from florabase.events.schemas import EventCreate, _notes
from florabase.schedule.schemas import CalendarDay, ScheduleTarget
from florabase.seed_lots.schemas import PartialDate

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

ActionType = Literal["journal_entry", "care", "schedule_complete"]
Outcome = Literal["applied", "partly_applied", "already_done"]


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


OfflineActionPayload = Annotated[
    JournalEntryAction | CareAction | ScheduleCompleteAction, Field(discriminator="type")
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


class OfflineActionResponse(BaseModel):
    id: UUID
    type: ActionType
    outcome: Outcome
    event_ids: list[UUID] = Field(description="Journal entries this action added.")
    batch_id: UUID | None = Field(default=None, description="Undo handle of a care action.")
    skipped: list[SkippedRecord] = []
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
