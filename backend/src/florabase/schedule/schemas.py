import re
from datetime import date, datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator, model_validator

from florabase.events.schemas import _notes, _single_line
from florabase.schedule.recurrence import RoutineCountsFrom, RoutineUnit

ActivityKind = Literal[
    "repot",
    "water",
    "fertilize",
    "prune",
    "treat",
    "move",
    "check_germination",
    "check_rooting",
    "inspect",
    "harvest",
    "follow_up",
]
ACTIVITY_KIND_DEFAULT_TITLES: dict[ActivityKind, str] = {
    "repot": "Repot",
    "water": "Water",
    "fertilize": "Fertilize",
    "prune": "Prune",
    "treat": "Treat",
    "move": "Move",
    "check_germination": "Check germination",
    "check_rooting": "Check rooting",
    "inspect": "Inspect",
    "harvest": "Harvest",
    "follow_up": "General follow-up",
}
ScheduleStatus = Literal["planned", "completed", "cancelled"]
RoutineState = Literal["active", "paused", "ended"]
RoutineEndedReason = Literal["ends_on_reached", "max_date_reached", "target_inactive"]
TargetKind = Literal[
    "botanical_identity",
    "seed_lot",
    "sowing",
    "plant",
    "plant_group",
    "location",
    "vegetative_lot",
    "propagation_attempt",
]
DateWindow = Literal["all", "overdue", "today", "next_seven_days", "later"]


def _calendar_day(value: object) -> object:
    if type(value) is date or (
        isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value)
    ):
        return value
    raise ValueError("Use a complete calendar date in YYYY-MM-DD format, without a time")


CalendarDay = Annotated[date, BeforeValidator(_calendar_day)]


class ScheduleTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: TargetKind
    id: UUID


class ScheduleTargetResponse(ScheduleTarget):
    label: str
    lifecycle: str | None
    scientific_name: str | None = None
    cultivar_name: str | None = None


class RoutineRuleWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    every: int = Field(ge=1, le=999)
    unit: RoutineUnit
    counts_from: RoutineCountsFrom = "done"
    months: list[int] | None = None
    ends_on: CalendarDay | None = None
    anchor_day: int | None = Field(default=None, ge=1, le=31)

    @field_validator("months")
    @classmethod
    def validate_months(cls, value: list[int] | None) -> list[int] | None:
        if value is None:
            return None
        if not value:
            raise ValueError("Choose at least one month or leave months unset for all year")
        unique = sorted(set(value))
        if any(month < 1 or month > 12 for month in unique):
            raise ValueError("Months must be between 1 and 12")
        if len(unique) == 12:
            return None
        return unique


class RoutineSummary(BaseModel):
    id: UUID
    every: int
    unit: RoutineUnit
    counts_from: RoutineCountsFrom
    months: list[int] | None
    ends_on: date | None
    anchor_day: int
    state: RoutineState
    version: int


class ScheduleWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    activity_kind: ActivityKind
    title: str | None = Field(default=None, min_length=1, max_length=255)
    due_on: CalendarDay
    target: ScheduleTarget | None = None
    notes: str | None = Field(default=None, max_length=20000)
    routine: RoutineRuleWrite | None = None

    @field_validator("title", mode="before")
    @classmethod
    def title_text(cls, value: object) -> object:
        if isinstance(value, str):
            normalized = _single_line(value)
            return normalized if normalized is not None else ""
        return value

    @field_validator("notes", mode="before")
    @classmethod
    def notes_text(cls, value: object) -> object:
        return _notes(value) if isinstance(value, str) else value

    @model_validator(mode="after")
    def defaults_and_bounds(self) -> Self:
        if self.title is None:
            self.title = ACTIVITY_KIND_DEFAULT_TITLES[self.activity_kind]
        if (
            self.routine is not None
            and self.routine.ends_on is not None
            and self.routine.ends_on < self.due_on
        ):
            raise ValueError("Routine end date cannot be before the due date")
        return self


class ScheduleUpdate(ScheduleWrite):
    expected_version: int = Field(ge=1)


class ScheduleVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_version: int = Field(ge=1)


class SchedulePostpone(ScheduleVersion):
    due_on: CalendarDay


class SchedulePostponeItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: UUID
    expected_version: int = Field(ge=1)


class SchedulePostponeBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[SchedulePostponeItem] = Field(min_length=1, max_length=200)
    due_on: CalendarDay

    @field_validator("items")
    @classmethod
    def unique_items(cls, value: list[SchedulePostponeItem]) -> list[SchedulePostponeItem]:
        seen: set[UUID] = set()
        for item in value:
            if item.id in seen:
                raise ValueError("Duplicate activity in postpone batch")
            seen.add(item.id)
        return value


class ScheduleEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal[
        "observation",
        "repotting",
        "movement",
        "watering",
        "feeding",
        "pruning",
        "treatment",
        "other",
    ]
    occurred_on: CalendarDay
    destination_location_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=20000)

    @field_validator("notes", mode="before")
    @classmethod
    def notes_text(cls, value: object) -> object:
        return _notes(value) if isinstance(value, str) else value

    @model_validator(mode="after")
    def destination(self) -> Self:
        if (self.kind == "movement") != (self.destination_location_id is not None):
            raise ValueError("Only Movement requires a destination Location")
        return self


class ScheduleComplete(ScheduleVersion):
    completed_on: CalendarDay | None = None
    event: ScheduleEvent | None = None


class ScheduleResponse(BaseModel):
    id: UUID
    activity_kind: ActivityKind
    title: str
    due_on: date
    planned_for: date | None = None
    completed_on: date | None = None
    target: ScheduleTargetResponse | None
    notes: str | None
    status: ScheduleStatus
    version: int
    overdue: bool
    linked_event_id: UUID | None
    linked_batch_id: UUID | None = None
    next_activity_id: UUID | None = None
    routine: RoutineSummary | None = None
    created_at: datetime
    updated_at: datetime
    completed_at: datetime | None
    cancelled_at: datetime | None


class ScheduleCompleteResponse(ScheduleResponse):
    next_activity: ScheduleResponse | None = None
    logged_event_count: int = 0
    location_empty: bool = False
    routine_ended_reason: RoutineEndedReason | None = None


class SchedulePostponeBatchResponse(BaseModel):
    items: list[ScheduleResponse]


class SchedulePage(BaseModel):
    items: list[ScheduleResponse]
    total: int
    offset: int
    limit: int
    today: date
    overdue_count: int
    today_count: int


class ScheduleTargetPage(BaseModel):
    items: list[ScheduleTargetResponse]
    total: int


class RoutineListItem(BaseModel):
    id: UUID
    every: int
    unit: RoutineUnit
    counts_from: RoutineCountsFrom
    months: list[int] | None
    ends_on: date | None
    anchor_day: int
    state: RoutineState
    version: int
    created_at: datetime
    updated_at: datetime
    activity_kind: ActivityKind
    title: str
    notes: str | None
    target: ScheduleTargetResponse | None
    last_done_on: date | None
    next_activity: ScheduleResponse | None
    completed_count: int


class RoutinePage(BaseModel):
    items: list[RoutineListItem]
    total: int
    offset: int
    limit: int
    today: date


class RoutineResume(ScheduleVersion):
    next_due_on: CalendarDay
    anchor_day: int | None = Field(default=None, ge=1, le=31)


class RoutineStop(ScheduleVersion):
    keep_open_activity: bool = False


class RoutineStopResponse(BaseModel):
    routine: RoutineListItem | None = None
    kept_activity: ScheduleResponse | None = None


class ScheduleExpectedOccurrence(BaseModel):
    routine_id: UUID
    expected_on: date
    activity_kind: ActivityKind
    title: str
    notes: str | None
    target: ScheduleTargetResponse | None
    routine: RoutineSummary


class ScheduleExpectedPage(BaseModel):
    items: list[ScheduleExpectedOccurrence]
    capped: bool
    today: date
