"""Saved articles and the owner's notes behind the About tab (ENRICHMENT-009)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid7

from sqlalchemy import delete, exists, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.enrichment_sources.state import online_enrichment_languages
from florabase.species_articles.fetch import FetchedArticle
from florabase.species_articles.model import (
    MAX_NOTES_LENGTH,
    IdentityArticle,
    IdentityNotes,
    SpeciesArticle,
)
from florabase.species_articles.parser import ArticleSection, group_sections
from florabase.species_articles.schemas import (
    ArticleGroupResponse,
    ArticleSectionResponse,
    IdentityAboutResponse,
    IdentityNotesResponse,
    SpeciesArticleResponse,
)

LICENCE_LABEL = "CC BY-SA 4.0"
LICENCE_URL = "https://creativecommons.org/licenses/by-sa/4.0/"
# A bulk run that was interrupted continues where it stopped: recent articles are not asked again.
FRESH_FOR = timedelta(hours=24)


class IdentityNotFoundError(Exception):
    pass


class NotesTooLongError(Exception):
    """Two notes do not fit in one when their identities are merged."""


def link_article(database: Session, identity_id: UUID, article: SpeciesArticle) -> None:
    values = {"article_id": article.id}
    database.execute(
        insert(IdentityArticle)
        .values(botanical_identity_id=identity_id, language=article.language, **values)
        .on_conflict_do_update(
            index_elements=[IdentityArticle.botanical_identity_id, IdentityArticle.language],
            set_=values,
        )
    )
    delete_unread_articles(database)


def reuse_fresh_article(
    database: Session, identity_id: UUID, language: str, title: str
) -> SpeciesArticle | None:
    """Link an article saved in the last day under this title, sparing Wikipedia a request."""
    article = database.scalar(
        select(SpeciesArticle)
        .where(
            SpeciesArticle.language == language,
            SpeciesArticle.title == title,
            SpeciesArticle.retrieved_at > datetime.now(UTC) - FRESH_FOR,
        )
        .limit(1)
    )
    if article is not None:
        link_article(database, identity_id, article)
    return article


def save_article(
    database: Session, identity_id: UUID, fetched: FetchedArticle, *, retrieved_at: datetime
) -> None:
    """Store the article, or its new version, and make the identity read it."""
    values = {
        "title": fetched.title,
        "revision_id": fetched.revision_id,
        "revision_at": fetched.revision_at,
        "retrieved_at": retrieved_at,
        "source_url": fetched.source_url,
        "licence_label": LICENCE_LABEL,
        "licence_url": LICENCE_URL,
        "lead": fetched.lead,
        "sections": [
            {"heading": section.heading, "level": section.level, "text": section.text}
            for section in fetched.sections
        ],
    }
    article = database.scalars(
        insert(SpeciesArticle)
        .values(id=uuid7(), language=fetched.language, page_id=fetched.page_id, **values)
        .on_conflict_do_update(
            index_elements=[SpeciesArticle.language, SpeciesArticle.page_id], set_=values
        )
        .returning(SpeciesArticle),
        execution_options={"populate_existing": True},
    ).one()
    link_article(database, identity_id, article)


def delete_unread_articles(database: Session) -> None:
    """Remove articles that no identity points to any more."""
    database.execute(
        delete(SpeciesArticle)
        .where(~exists().where(IdentityArticle.article_id == SpeciesArticle.id))
        .execution_options(synchronize_session=False)
    )


def _stored_sections(article: SpeciesArticle) -> list[ArticleSection]:
    return [
        ArticleSection(str(item["heading"]), int(str(item["level"])), str(item["text"]))
        for item in article.sections
    ]


def _article_for(database: Session, identity_id: UUID) -> SpeciesArticle | None:
    """The saved article in the first configured language that has one, else any."""
    articles = {
        article.language: article
        for article in database.scalars(
            select(SpeciesArticle)
            .join(IdentityArticle, IdentityArticle.article_id == SpeciesArticle.id)
            .where(IdentityArticle.botanical_identity_id == identity_id)
            .order_by(SpeciesArticle.language)
        )
    }
    for language in online_enrichment_languages(database):
        if language in articles:
            return articles[language]
    return next(iter(articles.values()), None)


def _article_response(article: SpeciesArticle) -> SpeciesArticleResponse:
    return SpeciesArticleResponse(
        language=article.language,
        title=article.title,
        source_url=article.source_url,
        licence_label=article.licence_label,
        licence_url=article.licence_url,
        revision_at=article.revision_at,
        retrieved_at=article.retrieved_at,
        introduction=article.lead,
        groups=[
            ArticleGroupResponse(
                key=group.key,
                health_caution=group.health_caution,
                sections=[
                    ArticleSectionResponse(
                        heading=section.heading, depth=section.depth, text=section.text
                    )
                    for section in group.sections
                ],
            )
            for group in group_sections(_stored_sections(article))
        ],
    )


def _notes_response(notes: IdentityNotes | None) -> IdentityNotesResponse | None:
    if notes is None:
        return None
    return IdentityNotesResponse(text=notes.text, updated_at=notes.updated_at)


def get_identity_about(database: Session, identity_id: UUID) -> IdentityAboutResponse:
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None:
        raise IdentityNotFoundError
    article = _article_for(database, identity_id)
    return IdentityAboutResponse(
        article=_article_response(article) if article is not None else None,
        species_level=identity.cultivar_name is not None,
        notes=_notes_response(database.get(IdentityNotes, identity_id)),
    )


def put_identity_notes(
    database: Session, identity_id: UUID, text: str | None
) -> IdentityAboutResponse:
    """Save the owner's notes; an empty text removes them."""
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None or identity.merged_into_id is not None:
        raise IdentityNotFoundError
    notes = database.get(IdentityNotes, identity_id)
    if text is None:
        if notes is not None:
            database.delete(notes)
    elif notes is None:
        database.add(
            IdentityNotes(
                botanical_identity_id=identity_id, text=text, updated_at=datetime.now(UTC)
            )
        )
    elif notes.text != text:
        notes.text = text
        notes.updated_at = datetime.now(UTC)
    database.commit()
    return get_identity_about(database, identity_id)


def merge_identity_about(
    database: Session, source_id: UUID, survivor_id: UUID
) -> dict[str, object]:
    """Move notes and article links to the surviving identity; returns what moved."""
    outcome: dict[str, object] = {"identity_notes": "none", "identity_articles_moved": 0}
    source_notes = database.get(IdentityNotes, source_id)
    if source_notes is not None:
        survivor_notes = database.get(IdentityNotes, survivor_id)
        if survivor_notes is None:
            text = source_notes.text
            outcome["identity_notes"] = "moved"
        elif survivor_notes.text == source_notes.text:
            text = survivor_notes.text
            outcome["identity_notes"] = "same"
        else:
            text = f"{survivor_notes.text}\n\n{source_notes.text}"
            if len(text) > MAX_NOTES_LENGTH:
                raise NotesTooLongError
            outcome["identity_notes"] = "joined"
        now = datetime.now(UTC)
        if survivor_notes is None:
            database.add(
                IdentityNotes(botanical_identity_id=survivor_id, text=text, updated_at=now)
            )
        elif survivor_notes.text != text:
            survivor_notes.text = text
            survivor_notes.updated_at = now
        database.delete(source_notes)

    kept = set(
        database.scalars(
            select(IdentityArticle.language).where(
                IdentityArticle.botanical_identity_id == survivor_id
            )
        )
    )
    moved = 0
    links = list(
        database.scalars(
            select(IdentityArticle).where(IdentityArticle.botanical_identity_id == source_id)
        )
    )
    for link in links:
        if link.language not in kept:
            database.add(
                IdentityArticle(
                    botanical_identity_id=survivor_id,
                    language=link.language,
                    article_id=link.article_id,
                )
            )
            moved += 1
        database.delete(link)
    outcome["identity_articles_moved"] = moved
    database.flush()
    delete_unread_articles(database)
    return outcome
