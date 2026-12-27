from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from florabase.botanical_profiles.schemas import normalize_profile_text
from florabase.species_articles.lineage import LineageRank
from florabase.species_articles.model import MAX_NOTES_LENGTH
from florabase.species_articles.parser import ArticleGroupKey
from florabase.taxonomy.source import WfoMetadata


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
    # True when the owner picked this article instead of the one Wikidata names.
    chosen: bool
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


class TaxonSummaryResponse(BaseModel):
    """The first sentences of a taxon's Wikipedia article."""

    model_config = ConfigDict(extra="forbid")

    language: str
    title: str
    text: str
    source_url: str
    licence_label: str
    licence_url: str


class LineageTaxonResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    wfo_id: str
    rank: LineageRank
    scientific_name: str
    # Whether Wikipedia was asked in every configured language. If not, no summary means nothing.
    asked: bool
    summaries: list[TaxonSummaryResponse]


class IdentityAboutResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The one to open first: picked by the owner, else in the first configured language.
    article: SpeciesArticleResponse | None
    other_articles: list[SpeciesArticleResponse]
    # The configured languages, in the owner's order.
    languages: list[str]
    # Those that have an article nobody asked for yet.
    available_languages: list[str]
    # Order, family and genus from the confirmed WFO link; empty while nothing is known of them.
    lineage: list[LineageTaxonResponse]
    # True for a cultivar: the article is about its species.
    species_level: bool
    notes: IdentityNotesResponse | None


class IdentityArticlePut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: str = Field(pattern=r"^[a-z]{2,3}$")
    # A Wikipedia title or address; null for the article Wikidata names in that language.
    article: str | None = Field(max_length=2048)


class IdentityNotesPut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str | None = Field(max_length=MAX_NOTES_LENGTH)
    # `updated_at` of the notes the owner started from; null when there were none.
    expected_updated_at: datetime | None

    @field_validator("text", mode="before")
    @classmethod
    def normalize_text(cls, value: object) -> object:
        return normalize_profile_text(value) if isinstance(value, str) else value


class TaxonPathItemResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    wfo_id: str
    scientific_name: str
    rank: LineageRank


class TaxonIdentitySummaryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    scientific_name: str
    cultivar_name: str | None
    common_name: str | None
    display_label: str


class TaxonGroupSummaryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    wfo_id: str
    scientific_name: str
    rank: LineageRank
    identity_count: int
    identities: list[TaxonIdentitySummaryResponse]


class TaxonArticleResponse(BaseModel):
    """Saved Wikipedia article for a taxon; same shape as SpeciesArticleResponse without choice."""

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


WikipediaAvailability = Literal["ready", "online_disabled", "source_disabled"]


class TaxonDetailResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    wfo_id: str
    scientific_name: str
    authorship: str
    rank: LineageRank
    path: list[TaxonPathItemResponse]
    in_collection_tree: bool
    identity_count: int
    children: list[TaxonGroupSummaryResponse]
    identities: list[TaxonIdentitySummaryResponse]
    siblings: list[TaxonGroupSummaryResponse]
    article: TaxonArticleResponse | None
    other_articles: list[TaxonArticleResponse]
    languages: list[str]
    asked_languages: list[str]
    summaries: list[TaxonSummaryResponse]
    wikipedia_status: WikipediaAvailability
    source: WfoMetadata


class TaxonArticlePut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Optional configured language to fetch; null fetches every configured language.
    language: str | None = Field(default=None, pattern=r"^[a-z]{2,3}$")
