import re
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, field_validator

SourceKind = Literal["local", "online"]
Availability = Literal["ready", "preparing", "dataset_missing", "online_disabled"]
FillKind = Literal["taxonomy", "native_range", "profile", "occurrence", "common_names", "photo"]
SourceStatus = Literal["linked", "not_found", "needs_review", "unavailable", "failed"]

LANGUAGE_CODE_RE = re.compile(r"^[a-z]{2,3}$")
MAX_ONLINE_LANGUAGES = 10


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


class PhotoSuggestion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    file_title: str
    image_url: str
    file_page_url: str
    thumbnail_url: str | None = None
    author: str | None = None
    licence_label: str | None = None
    licence_url: str | None = None
    attribution: str


class IdentitySourceState(SourceSetting):
    excluded: bool
    pending: bool = False
    status: SourceStatus | None
    reason_code: str | None
    reason: str | None
    checked_at: datetime | None
    photo_suggestion: PhotoSuggestion | None = None
    media_asset_id: UUID | None = None


class IdentitySourcesResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity_id: UUID
    # Cultivars are linked to their species, so every source value is species-level.
    species_level: bool
    online_pending: bool = False
    sources: list[IdentitySourceState]


class IdentitySourceWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    excluded: bool


class OnlineEnrichmentSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool
    prompted_at: datetime | None
    languages: list[str]


class OnlineEnrichmentSettingsWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool | None = None
    languages: list[str] | None = None

    @field_validator("languages")
    @classmethod
    def validate_languages(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        normalized: list[str] = []
        seen: set[str] = set()
        for raw in value:
            code = raw.strip().lower()
            if not LANGUAGE_CODE_RE.match(code):
                raise ValueError(
                    "Each language must be a 2- or 3-letter lowercase ISO 639 code "
                    "(e.g. en, de, it)"
                )
            if code not in seen:
                seen.add(code)
                normalized.append(code)
        if not normalized or len(normalized) > MAX_ONLINE_LANGUAGES:
            raise ValueError(f"Choose between 1 and {MAX_ONLINE_LANGUAGES} language codes")
        return normalized


class OnlineEnrichmentPromptWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: bool
