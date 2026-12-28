from datetime import datetime
from uuid import UUID, uuid7

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from florabase.db.base import Base

MAX_NOTES_LENGTH = 20_000


class SpeciesArticle(Base):
    """One Wikipedia article as plain text, shared by every identity that points to it."""

    __tablename__ = "species_articles"
    __table_args__ = (
        UniqueConstraint("language", "page_id", name="uq_species_articles_language_page"),
        CheckConstraint("language ~ '^[a-z]{2,3}$'", name="ck_species_articles_language"),
        CheckConstraint("page_id > 0 AND revision_id > 0", name="ck_species_articles_ids"),
        CheckConstraint("btrim(title) <> ''", name="ck_species_articles_title"),
        CheckConstraint("source_url ~ '^https://'", name="ck_species_articles_source_url"),
        CheckConstraint("jsonb_typeof(sections) = 'array'", name="ck_species_articles_sections"),
    )

    id: Mapped[UUID] = mapped_column(Uuid(), primary_key=True, default=uuid7)
    language: Mapped[str] = mapped_column(String(3), nullable=False)
    page_id: Mapped[int] = mapped_column(BigInteger(), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    revision_id: Mapped[int] = mapped_column(BigInteger(), nullable=False)
    revision_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    retrieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    source_url: Mapped[str] = mapped_column(String(2048), nullable=False)
    licence_label: Mapped[str] = mapped_column(String(120), nullable=False)
    licence_url: Mapped[str] = mapped_column(String(2048), nullable=False)
    lead: Mapped[str] = mapped_column(Text(), nullable=False)
    # Ordered [{"heading": str, "level": int, "text": str}], as the article has them.
    sections: Mapped[list[dict[str, object]]] = mapped_column(JSONB(), nullable=False)


class IdentityArticle(Base):
    """The article an identity reads in one language.

    It keeps the name and the Wikidata item it was linked for: once the identity is another species,
    the article is not shown any more. Without an item, the owner picked the article: no refresh
    replaces it with another one.
    """

    __tablename__ = "identity_articles"

    botanical_identity_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey(
            "botanical_identities.id", name="fk_identity_articles_identity", ondelete="CASCADE"
        ),
        primary_key=True,
    )
    language: Mapped[str] = mapped_column(String(3), primary_key=True)
    article_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey("species_articles.id", name="fk_identity_articles_article", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    scientific_name: Mapped[str] = mapped_column(String(255), nullable=False)
    wikidata_item: Mapped[str | None] = mapped_column(String(32))


class TaxonSummary(Base):
    """The opening of the Wikipedia article of an order, family or genus, shared by its species.

    A row without text says that Wikipedia was asked and has no article in that language.
    """

    __tablename__ = "taxon_summaries"
    __table_args__ = (
        CheckConstraint("wfo_id ~ '^wfo-[0-9]{10}$'", name="ck_taxon_summaries_wfo_id"),
        CheckConstraint("language ~ '^[a-z]{2,3}$'", name="ck_taxon_summaries_language"),
        CheckConstraint(
            "num_nulls(title, text, revision_id, source_url) IN (0, 4)",
            name="ck_taxon_summaries_complete",
        ),
        CheckConstraint("source_url ~ '^https://'", name="ck_taxon_summaries_source_url"),
    )

    wfo_id: Mapped[str] = mapped_column(String(14), primary_key=True)
    language: Mapped[str] = mapped_column(String(3), primary_key=True)
    scientific_name: Mapped[str] = mapped_column(String(1000), nullable=False)
    title: Mapped[str | None] = mapped_column(String(255))
    text: Mapped[str | None] = mapped_column(Text())
    revision_id: Mapped[int | None] = mapped_column(BigInteger())
    source_url: Mapped[str | None] = mapped_column(String(2048))
    retrieved_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class TaxonArticle(Base):
    """The full Wikipedia article of an order, family or genus in one language (TAXONOMY-007).

    ``retrieved_at`` is when this text (or confirmed "no article") was saved; NULL means only a
    failed attempt has run so far. ``checked_at`` is the last finished attempt (success, no
    article, or failure, excluding rate limits) and ``last_error`` names a failure so the round
    waits 7 days before trying again while moving on to other taxa. ``orphaned_since`` starts a
    grace window once no identity references the taxon.
    """

    __tablename__ = "taxon_articles"
    __table_args__ = (
        CheckConstraint("wfo_id ~ '^wfo-[0-9]{10}$'", name="ck_taxon_articles_wfo_id"),
        CheckConstraint("language ~ '^[a-z]{2,3}$'", name="ck_taxon_articles_language"),
        CheckConstraint("btrim(scientific_name) <> ''", name="ck_taxon_articles_scientific_name"),
        CheckConstraint(
            "retrieved_at IS NOT NULL OR last_error IS NOT NULL",
            name="ck_taxon_articles_attempt",
        ),
        CheckConstraint(
            "article_id IS NULL OR retrieved_at IS NOT NULL",
            name="ck_taxon_articles_article_retrieved",
        ),
        CheckConstraint(
            "last_error IS NULL OR btrim(last_error) <> ''",
            name="ck_taxon_articles_last_error",
        ),
    )

    wfo_id: Mapped[str] = mapped_column(String(14), primary_key=True)
    language: Mapped[str] = mapped_column(String(3), primary_key=True)
    article_id: Mapped[UUID | None] = mapped_column(
        Uuid(),
        ForeignKey("species_articles.id", name="fk_taxon_articles_article", ondelete="RESTRICT"),
        nullable=True,
        index=True,
    )
    scientific_name: Mapped[str] = mapped_column(String(1000), nullable=False)
    retrieved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_error: Mapped[str | None] = mapped_column(String(64), nullable=True)
    orphaned_since: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class IdentityNotes(Base):
    """The owner's own text about an identity. No source and no refresh ever writes it."""

    __tablename__ = "identity_notes"
    __table_args__ = (
        CheckConstraint(
            f"btrim(text) <> '' AND char_length(text) <= {MAX_NOTES_LENGTH}",
            name="ck_identity_notes_text",
        ),
    )

    botanical_identity_id: Mapped[UUID] = mapped_column(
        Uuid(),
        ForeignKey(
            "botanical_identities.id", name="fk_identity_notes_identity", ondelete="CASCADE"
        ),
        primary_key=True,
    )
    text: Mapped[str] = mapped_column(Text(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
