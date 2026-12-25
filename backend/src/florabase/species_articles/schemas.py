from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from florabase.botanical_profiles.schemas import normalize_profile_text
from florabase.species_articles.model import MAX_NOTES_LENGTH
from florabase.species_articles.parser import ArticleGroupKey


class ArticleSectionResponse(BaseModel):
    """Plain text, one paragraph per line; ``depth`` 1 sits under the group, 2 under a depth 1."""

    model_config = ConfigDict(extra="forbid")

    heading: str | None
    depth: int = Field(ge=1, le=2)
    text: str


class ArticleGroupResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: ArticleGroupKey
    health_caution: bool
    sections: list[ArticleSectionResponse]


class SpeciesArticleResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: str
    title: str
    source_url: str
    licence_label: str
    licence_url: str
    revision_at: datetime
    retrieved_at: datetime
    introduction: str
    groups: list[ArticleGroupResponse]


class IdentityNotesResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str
    updated_at: datetime


class IdentityAboutResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    article: SpeciesArticleResponse | None
    # True for a cultivar: the article is about its species.
    species_level: bool
    notes: IdentityNotesResponse | None


class IdentityNotesPut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str | None = Field(max_length=MAX_NOTES_LENGTH)
    # `updated_at` of the notes the owner started from; null when there were none.
    expected_updated_at: datetime | None

    @field_validator("text", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        return normalize_profile_text(value) if isinstance(value, str) else value
