"""Saved articles and the owner's notes behind the About tab (ENRICHMENT-009)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid7

from sqlalchemy import delete, exists, func, or_, select, update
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
RECENT = timedelta(hours=24)
ALWAYS_ASK = timedelta(0)
_ARTICLE_LOCK = (1179406162, 9)


class IdentityNotFoundError(Exception):
    pass


class NotesChangedError(Exception):
    """The notes are not the ones the owner started from."""


class NotesTooLongError(Exception):
    """Two notes do not fit in one when their identities are merged."""


@dataclass(frozen=True)
class ArticleReader:
    """The identity an article is saved for, and the species it was at that moment."""

    identity_id: UUID
    scientific_name: str
    wikidata_item: str


def lock_articles(database: Session) -> None:
    """Keep the removal of unread articles apart from new links, until the transaction ends."""
    database.execute(select(func.pg_advisory_xact_lock(*_ARTICLE_LOCK)))


def link_article(database: Session, reader: ArticleReader, article: SpeciesArticle) -> None:
    """Make the identity read this article; the caller holds the article lock."""
    # Articles of another item belong to a species this identity is not any more.
    database.execute(
        delete(IdentityArticle).where(
            IdentityArticle.botanical_identity_id == reader.identity_id,
            IdentityArticle.wikidata_item != reader.wikidata_item,
        )
    )
    values = {
        "article_id": article.id,
        "scientific_name": reader.scientific_name,
        "wikidata_item": reader.wikidata_item,
    }
    database.execute(
        insert(IdentityArticle)
        .values(botanical_identity_id=reader.identity_id, language=article.language, **values)
        .on_conflict_do_update(
            index_elements=[IdentityArticle.botanical_identity_id, IdentityArticle.language],
            set_=values,
        )
    )
    _delete_unread(database)


def reuse_article(
    database: Session,
    reader: ArticleReader,
    language: str,
    title: str,
    *,
    max_age: timedelta | None,
) -> SpeciesArticle | None:
    """Link the article already saved under this title, sparing Wikipedia a request.

    Without ``max_age`` any saved version will do: only the owner asks for a newer one.
    """
    if max_age == ALWAYS_ASK:
        return None
    lock_articles(database)
    # Wikidata can name a page that redirects: the article is then saved under its own title, and
    # found through an identity that already reads it for the same item.
    same_item = select(IdentityArticle.article_id).where(
        IdentityArticle.language == language,
        IdentityArticle.wikidata_item == reader.wikidata_item,
    )
    query = (
        select(SpeciesArticle)
        .where(
            SpeciesArticle.language == language,
            or_(SpeciesArticle.title == title, SpeciesArticle.id.in_(same_item)),
        )
        .order_by((SpeciesArticle.title == title).desc(), SpeciesArticle.retrieved_at.desc())
    )
    if max_age is not None:
        query = query.where(SpeciesArticle.retrieved_at > datetime.now(UTC) - max_age)
    article = database.scalar(query.limit(1))
    if article is not None:
        link_article(database, reader, article)
    return article


def save_article(
    database: Session, reader: ArticleReader, fetched: FetchedArticle, *, retrieved_at: datetime
) -> None:
    """Store the article, or its new version, and make the identity read it."""
    lock_articles(database)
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
    link_article(database, reader, article)


def keep_articles_after_correction(
    database: Session, identity_id: UUID, previous_name: str, name: str
) -> None:
    """An accepted-name correction renames the same species, so its articles stay.

    Articles already hidden, because they came with a name before that, stay hidden.
    """
    database.execute(
        update(IdentityArticle)
        .where(
            IdentityArticle.botanical_identity_id == identity_id,
            IdentityArticle.scientific_name == previous_name,
        )
        .values(scientific_name=name)
        .execution_options(synchronize_session=False)
    )


def drop_articles_of_other_items(database: Session, identity_id: UUID, wikidata_item: str) -> None:
    """The species has another Wikidata item now, so articles found through the old one go."""
    lock_articles(database)
    database.execute(
        delete(IdentityArticle)
        .where(
            IdentityArticle.botanical_identity_id == identity_id,
            IdentityArticle.wikidata_item != wikidata_item,
        )
        .execution_options(synchronize_session=False)
    )
    _delete_unread(database)


def delete_unread_articles(database: Session) -> None:
    """Remove articles that no identity points to any more."""
    lock_articles(database)
    _delete_unread(database)


def _delete_unread(database: Session) -> None:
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


def _article_for(database: Session, identity: BotanicalIdentity) -> SpeciesArticle | None:
    """This species' article in the first configured language that has one, else any."""
    articles = {
        article.language: article
        for article in database.scalars(
            select(SpeciesArticle)
            .join(IdentityArticle, IdentityArticle.article_id == SpeciesArticle.id)
            .where(
                IdentityArticle.botanical_identity_id == identity.id,
                IdentityArticle.scientific_name == identity.scientific_name,
            )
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
    article = _article_for(database, identity)
    return IdentityAboutResponse(
        article=_article_response(article) if article is not None else None,
        species_level=identity.cultivar_name is not None,
        notes=_notes_response(database.get(IdentityNotes, identity_id)),
    )


def put_identity_notes(
    database: Session, identity_id: UUID, text: str | None, *, expected_updated_at: datetime | None
) -> IdentityAboutResponse:
    """Save the owner's notes; an empty text removes them.

    ``expected_updated_at`` names the notes the owner started from, so that a second device never
    overwrites the first one unseen.
    """
    # Two saves, or a save and a merge, take turns on the identity.
    identity = database.get(
        BotanicalIdentity, identity_id, populate_existing=True, with_for_update=True
    )
    if identity is None or identity.merged_into_id is not None:
        raise IdentityNotFoundError
    notes = database.get(IdentityNotes, identity_id, populate_existing=True)
    if (notes.text if notes is not None else None) != text and (
        notes.updated_at if notes is not None else None
    ) != expected_updated_at:
        raise NotesChangedError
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

    lock_articles(database)
    survivor = database.get_one(BotanicalIdentity, survivor_id)
    source_name = database.get_one(BotanicalIdentity, source_id).scientific_name
    kept = set(
        database.scalars(
            select(IdentityArticle.language).where(
                IdentityArticle.botanical_identity_id == survivor_id,
                IdentityArticle.scientific_name == survivor.scientific_name,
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
        # A link from before a rename is another species: it goes with the duplicate.
        if link.scientific_name == source_name and link.language not in kept:
            # The owner says that both are one species, so the article follows the survivor's name.
            database.merge(
                IdentityArticle(
                    botanical_identity_id=survivor_id,
                    language=link.language,
                    article_id=link.article_id,
                    scientific_name=survivor.scientific_name,
                    wikidata_item=link.wikidata_item,
                )
            )
            moved += 1
        database.delete(link)
    outcome["identity_articles_moved"] = moved
    database.flush()
    _delete_unread(database)
    return outcome
