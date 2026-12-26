"""Explicit v1 contracts for existing directory controls, never component snapshots."""

from enum import StrEnum
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue, StrictBool, field_validator

from florabase.cuttings.model import AttemptLifecycle, LotLifecycle, MaterialType, SourceKind
from florabase.db.ordering import DirectorySort
from florabase.explore.schemas import CollectionRecordCategory, RepresentationScope
from florabase.harvests.model import MaterialKind
from florabase.history.schemas import HistoryCategory, HistorySubjectKind
from florabase.locations.schemas import LocationUsageScope
from florabase.media.schemas import MediaTargetFilter, MediaVisibility
from florabase.search.state import SearchViewState


class SavedViewSurface(StrEnum):
    GLOBAL_SEARCH = "global_search"
    SEED_LOTS = "seed_lots"
    SOWINGS = "sowings"
    CUTTINGS = "cuttings"
    PLANTS = "plants"
    HARVESTS = "harvests"
    STORED_MATERIAL = "stored_material"
    EVENTS = "events"
    HISTORY = "history"
    MEDIA = "media"
    BOTANICAL_IDENTITIES = "botanical_identities"
    SUPPLIERS = "suppliers"
    ORDERS = "orders"
    LOCATIONS = "locations"
    GEOGRAPHY = "geography"
    SPECIES_DISTRIBUTION = "species_distribution"
    NATIVE_RANGES = "native_ranges"
    PROVENANCE_MAP = "provenance_map"


class TextState(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    q: str = Field(default="", max_length=200)


class SpeciesDistributionState(TextState):
    scope: RepresentationScope = "all"
    identity: UUID | None = None


class IdentitySelectionState(TextState):
    identity: list[UUID] = Field(default_factory=list, max_length=20)

    @field_validator("identity", mode="before")
    @classmethod
    def normalize_selection(cls, value: object) -> object:
        # v1 originally stored one UUID. Keep those views readable without a migration.
        if isinstance(value, str):
            value = [value]
        if isinstance(value, list):
            return sorted({UUID(str(item)) for item in value}, key=str)
        return value


class NativeRangesState(IdentitySelectionState):
    scope: RepresentationScope = "all"
    record: list[CollectionRecordCategory] = Field(default_factory=list, max_length=7)

    @field_validator("record")
    @classmethod
    def normalize_categories(
        cls, value: list[CollectionRecordCategory]
    ) -> list[CollectionRecordCategory]:
        return [category for category in CollectionRecordCategory if category in value]

    mode: Literal["overview", "species"] = "overview"
    with_range: StrictBool = Field(default=False, alias="withRange")


# Directory order (FN-02, UX-SORT-001/002); absent keeps each directory's default order.
DirectoryNameSort = Literal["name", "name_desc"]


class NameSortedTextState(TextState):
    sort: DirectoryNameSort | None = None


class SeedLotState(TextState):
    identity_id: UUID | None = None
    lifecycle: Literal["active", "history", "all"] = "active"
    sort: DirectorySort | None = None


class SowingState(TextState):
    identity_id: UUID | None = None
    lifecycle: Literal["active", "completed", "all"] = "active"
    sort: DirectorySort | None = None


class CuttingsState(TextState):
    record_type: Literal["lots", "attempts"] = "lots"
    lifecycle: LotLifecycle | AttemptLifecycle | None = None
    material_type: MaterialType | None = None
    source_kind: SourceKind | None = None
    location_id: UUID | None = None
    has_known_mother: Literal["true", "false"] | None = None
    sort: DirectorySort | None = None


class PlantState(SeedLotState):
    type: Literal["all", "plant", "group"] = "all"


class HarvestState(TextState):
    material: MaterialKind | None = None
    source_type: Literal["plant", "plant_group"] | None = None
    identity_id: UUID | None = None
    sort: DirectorySort | None = None


class StoredMaterialState(TextState):
    sort: DirectoryNameSort | None = None
    state: Literal["active", "depleted", "all"] = "active"
    material: MaterialKind | None = None
    identity_id: UUID | None = None
    location_id: UUID | None = None


EventCategory = Literal["care", "observations", "cultivation", "status"]


class EventState(TextState):
    category: list[EventCategory] = Field(default_factory=list, max_length=4)

    @field_validator("category", mode="before")
    @classmethod
    def legacy_category(cls, value: object) -> object:
        return [] if value == "all" else [value] if isinstance(value, str) else value

    @field_validator("category")
    @classmethod
    def ordered_entries(cls, value: list[EventCategory]) -> list[EventCategory]:
        return [item for item in ("care", "observations", "cultivation", "status") if item in value]


class HistoryState(TextState):
    category: list[HistoryCategory] = Field(default_factory=list, max_length=6)
    subject_kind: list[HistorySubjectKind] = Field(default_factory=list, max_length=9)

    @field_validator("subject_kind", mode="before")
    @classmethod
    def legacy_subject(cls, value: object) -> object:
        return [] if value is None else [value] if isinstance(value, str) else value

    @field_validator("subject_kind")
    @classmethod
    def ordered_subjects(cls, value: list[HistorySubjectKind]) -> list[HistorySubjectKind]:
        return [item for item in HistorySubjectKind if item in value]

    year: int | None = Field(default=None, ge=1, le=9999, strict=True)

    @field_validator("category")
    @classmethod
    def ordered_categories(cls, value: list[HistoryCategory]) -> list[HistoryCategory]:
        return [item for item in HistoryCategory if item in value]


class MediaState(TextState):
    kind: Literal["local", "external"] | None = None
    association: Literal["all", "linked", "unlinked"] = "all"
    target: MediaTargetFilter | None = None
    visibility: MediaVisibility = "shown"
    sort: DirectorySort | None = None


class OrderState(TextState):
    supplier_id: UUID | None = None
    sort: DirectorySort | None = None


class LocationState(TextState):
    state: Literal["active", "retired", "all"] = "active"
    scope: LocationUsageScope | Literal["all"] = "all"


class GeographyState(TextState):
    mode: Literal["places", "sites", "map"] = "places"


class ProvenanceMapState(IdentitySelectionState):
    seed_lots: StrictBool = True
    plants: StrictBool = True
    cuttings: StrictBool = True


STATE_MODELS: dict[SavedViewSurface, type[BaseModel]] = {
    SavedViewSurface.SPECIES_DISTRIBUTION: SpeciesDistributionState,
    SavedViewSurface.NATIVE_RANGES: NativeRangesState,
    SavedViewSurface.GLOBAL_SEARCH: SearchViewState,
    SavedViewSurface.SEED_LOTS: SeedLotState,
    SavedViewSurface.SOWINGS: SowingState,
    SavedViewSurface.CUTTINGS: CuttingsState,
    SavedViewSurface.PLANTS: PlantState,
    SavedViewSurface.HARVESTS: HarvestState,
    SavedViewSurface.STORED_MATERIAL: StoredMaterialState,
    SavedViewSurface.EVENTS: EventState,
    SavedViewSurface.HISTORY: HistoryState,
    SavedViewSurface.MEDIA: MediaState,
    SavedViewSurface.BOTANICAL_IDENTITIES: NameSortedTextState,
    SavedViewSurface.SUPPLIERS: NameSortedTextState,
    SavedViewSurface.ORDERS: OrderState,
    SavedViewSurface.LOCATIONS: LocationState,
    SavedViewSurface.GEOGRAPHY: GeographyState,
    SavedViewSurface.PROVENANCE_MAP: ProvenanceMapState,
}


def canonical_state(
    surface: SavedViewSurface, version: int, state: dict[str, JsonValue]
) -> dict[str, JsonValue]:
    if version != 1:
        raise ValueError("Unsupported Saved View state version")
    parsed = STATE_MODELS[surface].model_validate(state)
    normalized: dict[str, JsonValue] = parsed.model_dump(
        mode="json", exclude_defaults=True, exclude_none=True, by_alias=True
    )
    if not normalized:
        raise ValueError("Choose a search, filter or view mode before saving")
    return normalized
