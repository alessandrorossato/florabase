"""Saved articles and the owner's notes behind the About tab (ENRICHMENT-009)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid7

from sqlalchemy import delete, exists, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.state import (
    item_articles,
    online_enrichment_languages,
    wikidata_item,
)
from florabase.species_articles.fetch import FetchedArticle
from florabase.species_articles.lineage import LineageSummary, lineages_with_summaries
from florabase.species_articles.model import (
    MAX_NOTES_LENGTH,
    IdentityArticle,
    IdentityNotes,
    SpeciesArticle,
    TaxonArticle,
)
from florabase.species_articles.parser import ArticleSection, clean_text, group_sections
from florabase.species_articles.schemas import (
    ArticleGroupResponse,
    ArticleSectionResponse,
    IdentityAboutResponse,
    IdentityNotesResponse,
    LineageTaxonResponse,
    SpeciesArticleResponse,
    TaxonArticleResponse,
    TaxonSummaryResponse,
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
    # None when the owner picked the article.
    wikidata_item: str | None


@dataclass(frozen=True)
class ReadArticle:
    title: str
    chosen: bool


def still_reads(database: Session, reader: ArticleReader) -> bool:
    """Lock the identity and check that it is still the species the article was looked up for."""
    identity = database.scalar(
        select(BotanicalIdentity)
        .where(BotanicalIdentity.id == reader.identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    return (
        identity is not None
        and identity.merged_into_id is None
        and identity.scientific_name == reader.scientific_name
    )


def articles_read(database: Session, identity: BotanicalIdentity) -> dict[str, ReadArticle]:
    """The articles the identity reads under its present name, per language."""
    return {
        language: ReadArticle(title, item is None)
        for language, title, item in database.execute(
            select(IdentityArticle.language, SpeciesArticle.title, IdentityArticle.wikidata_item)
            .join(SpeciesArticle, SpeciesArticle.id == IdentityArticle.article_id)
            .where(
                IdentityArticle.botanical_identity_id == identity.id,
                IdentityArticle.scientific_name == identity.scientific_name,
            )
        )
    }


def picked_title(database: Session, reader: ArticleReader, language: str) -> str | None:
    """The article the owner picked in this language, if any."""
    return database.scalar(
        select(SpeciesArticle.title)
        .join(IdentityArticle, IdentityArticle.article_id == SpeciesArticle.id)
        .where(
            IdentityArticle.botanical_identity_id == reader.identity_id,
            IdentityArticle.scientific_name == reader.scientific_name,
            IdentityArticle.language == language,
            IdentityArticle.wikidata_item.is_(None),
        )
    )


def reads_page(database: Session, reader: ArticleReader, language: str, page_id: int) -> bool:
    """Whether this is the page the identity reads; a renamed page keeps its number."""
    return (
        database.scalar(
            select(SpeciesArticle.page_id)
            .join(IdentityArticle, IdentityArticle.article_id == SpeciesArticle.id)
            .where(
                IdentityArticle.botanical_identity_id == reader.identity_id,
                IdentityArticle.language == language,
            )
        )
        == page_id
    )


def lock_articles(database: Session) -> None:
    """Keep the removal of unread articles apart from new links, until the transaction ends."""
    database.execute(select(func.pg_advisory_xact_lock(*_ARTICLE_LOCK)))


def link_article(database: Session, reader: ArticleReader, article: SpeciesArticle) -> None:
    """Make the identity read this article; the caller holds the article lock."""
    if reader.wikidata_item is not None:
        # Articles of another item belong to a species this identity is not any more. One the
        # owner picked has no item and stays.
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
    found = SpeciesArticle.title == title
    if reader.wikidata_item is not None:
        # Wikidata can name a page that redirects: the article is then saved under its own title,
        # and found through an identity that already reads it for the same item.
        found = or_(
            found,
            SpeciesArticle.id.in_(
                select(IdentityArticle.article_id).where(
                    IdentityArticle.language == language,
                    IdentityArticle.wikidata_item == reader.wikidata_item,
                )
            ),
        )
    query = (
        select(SpeciesArticle)
        .where(SpeciesArticle.language == language, found)
        .order_by((SpeciesArticle.title == title).desc(), SpeciesArticle.retrieved_at.desc())
    )
    if max_age is not None:
        query = query.where(SpeciesArticle.retrieved_at > datetime.now(UTC) - max_age)
    article = database.scalar(query.limit(1))
    if article is not None:
        link_article(database, reader, article)
    return article


def upsert_species_article(
    database: Session, fetched: FetchedArticle, *, retrieved_at: datetime
) -> SpeciesArticle:
    """Insert or update one Wikipedia article; the caller holds the article lock."""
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
    return database.scalars(
        insert(SpeciesArticle)
        .values(id=uuid7(), language=fetched.language, page_id=fetched.page_id, **values)
        .on_conflict_do_update(
            index_elements=[SpeciesArticle.language, SpeciesArticle.page_id], set_=values
        )
        .returning(SpeciesArticle),
        execution_options={"populate_existing": True},
    ).one()


def save_article(
    database: Session, reader: ArticleReader, fetched: FetchedArticle, *, retrieved_at: datetime
) -> None:
    """Store the article, or its new version, and make the identity read it."""
    lock_articles(database)
    article = upsert_species_article(database, fetched, retrieved_at=retrieved_at)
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


def remove_chosen_article(database: Session, identity_id: UUID, language: str) -> bool:
    """Forget the article the owner picked in this language."""
    # The identity first, as a running lookup does: it must not link the picked article again.
    database.execute(
        select(BotanicalIdentity.id).where(BotanicalIdentity.id == identity_id).with_for_update()
    )
    lock_articles(database)
    removed = database.scalars(
        delete(IdentityArticle)
        .where(
            IdentityArticle.botanical_identity_id == identity_id,
            IdentityArticle.language == language,
            IdentityArticle.wikidata_item.is_(None),
        )
        .returning(IdentityArticle.language)
    ).all()
    _delete_unread(database)
    return bool(removed)


def delete_unread_articles(database: Session) -> None:
    """Remove articles that neither an identity nor a taxon points to any more."""
    lock_articles(database)
    _delete_unread(database)


def _delete_unread(database: Session) -> None:
    database.execute(
        delete(SpeciesArticle)
        .where(
            ~exists().where(IdentityArticle.article_id == SpeciesArticle.id),
            ~exists().where(TaxonArticle.article_id == SpeciesArticle.id),
        )
        .execution_options(synchronize_session=False)
    )


def _stored_sections(article: SpeciesArticle) -> list[ArticleSection]:
    return [
        ArticleSection(
            str(item["heading"]),
            int(str(item["level"])),
            clean_text(str(item["text"])),
        )
        for item in article.sections
    ]


def _articles_for(
    database: Session, identities: Sequence[BotanicalIdentity], languages: Sequence[str]
) -> dict[UUID, list[tuple[SpeciesArticle, bool]]]:
    """Each species' articles and whether the owner picked them: picked ones first, then in the
    order of the configured languages. Automatic articles of languages taken out of the setting
    are hidden while another article remains to show."""
    order = {language: index for index, language in enumerate(languages)}
    names = {identity.id: identity.scientific_name for identity in identities}
    rows: dict[UUID, list[tuple[SpeciesArticle, bool]]] = {identity_id: [] for identity_id in names}
    for article, identity_id, name, item in database.execute(
        select(
            SpeciesArticle,
            IdentityArticle.botanical_identity_id,
            IdentityArticle.scientific_name,
            IdentityArticle.wikidata_item,
        )
        .join(IdentityArticle, IdentityArticle.article_id == SpeciesArticle.id)
        .where(IdentityArticle.botanical_identity_id.in_(list(names)))
    ):
        if name == names[identity_id]:
            rows[identity_id].append((article, item is None))
    return {
        identity_id: sorted(
            [row for row in found if row[1] or row[0].language in order] or found,
            key=lambda row: (not row[1], order.get(row[0].language, len(order)), row[0].language),
        )
        for identity_id, found in rows.items()
    }


def _article_groups(article: SpeciesArticle) -> list[ArticleGroupResponse]:
    return [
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
        for group in group_sections(_stored_sections(article), language=article.language)
    ]


def taxon_article_response(article: SpeciesArticle) -> TaxonArticleResponse:
    return TaxonArticleResponse(
        language=article.language,
        title=article.title,
        source_url=article.source_url,
        licence_label=article.licence_label,
        licence_url=article.licence_url,
        revision_at=article.revision_at,
        retrieved_at=article.retrieved_at,
        introduction=clean_text(article.lead),
        groups=_article_groups(article),
    )


def _article_response(article: SpeciesArticle, chosen: bool) -> SpeciesArticleResponse:
    return SpeciesArticleResponse(
        language=article.language,
        title=article.title,
        chosen=chosen,
        source_url=article.source_url,
        licence_label=article.licence_label,
        licence_url=article.licence_url,
        revision_at=article.revision_at,
        retrieved_at=article.retrieved_at,
        introduction=clean_text(article.lead),
        groups=_article_groups(article),
    )


def _notes_response(notes: IdentityNotes | None) -> IdentityNotesResponse | None:
    if notes is None:
        return None
    return IdentityNotesResponse(text=notes.text, updated_at=notes.updated_at)


def get_identity_about(database: Session, identity_id: UUID) -> IdentityAboutResponse:
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None:
        raise IdentityNotFoundError
    return identity_abouts(database, [identity])[identity_id]


def identity_abouts(
    database: Session, identities: Sequence[BotanicalIdentity]
) -> dict[UUID, IdentityAboutResponse]:
    """The About tab of several identities."""
    identity_ids = [identity.id for identity in identities]
    languages = online_enrichment_languages(database)
    articles = _articles_for(database, identities, languages)
    lineages = lineages_with_summaries(database, identities, languages)
    items = {
        row.identity_id: row
        for row in database.scalars(
            select(EnrichmentSourceState).where(
                EnrichmentSourceState.identity_id.in_(identity_ids),
                EnrichmentSourceState.source_key == "wikidata",
            )
        )
    }
    notes = {
        row.botanical_identity_id: row
        for row in database.scalars(
            select(IdentityNotes).where(IdentityNotes.botanical_identity_id.in_(identity_ids))
        )
    }
    return {
        identity.id: _about(
            identity,
            languages=languages,
            articles=[
                _article_response(article, chosen) for article, chosen in articles[identity.id]
            ],
            # An identity merged into another one is only read.
            titles=item_articles(wikidata_item(items.get(identity.id), identity))
            if identity.merged_into_id is None
            else {},
            lineage=lineages[identity.id],
            notes=notes.get(identity.id),
        )
        for identity in identities
    }


def _about(
    identity: BotanicalIdentity,
    *,
    languages: list[str],
    articles: list[SpeciesArticleResponse],
    titles: dict[str, str],
    lineage: Sequence[LineageSummary],
    notes: IdentityNotes | None,
) -> IdentityAboutResponse:
    saved = {article.language for article in articles}
    return IdentityAboutResponse(
        article=articles[0] if articles else None,
        other_articles=articles[1:],
        languages=languages,
        available_languages=[
            language for language in languages if language in titles and language not in saved
        ],
        lineage=[
            LineageTaxonResponse(
                wfo_id=wfo_id,
                rank=rank,
                scientific_name=name,
                asked=asked,
                summaries=[
                    TaxonSummaryResponse(
                        language=row.language,
                        title=row.title,
                        text=row.text,
                        source_url=row.source_url,
                        licence_label=LICENCE_LABEL,
                        licence_url=LICENCE_URL,
                    )
                    for row in summaries
                    if row.title and row.text and row.source_url
                ],
            )
            for wfo_id, rank, name, asked, summaries in lineage
        ],
        species_level=identity.cultivar_name is not None,
        notes=_notes_response(notes),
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
    # Language and whether the owner picked the survivor's article.
    kept = {
        language: item is None
        for language, item in database.execute(
            select(IdentityArticle.language, IdentityArticle.wikidata_item).where(
                IdentityArticle.botanical_identity_id == survivor_id,
                IdentityArticle.scientific_name == survivor.scientific_name,
            )
        )
    }
    moved = 0
    links = list(
        database.scalars(
            select(IdentityArticle).where(IdentityArticle.botanical_identity_id == source_id)
        )
    )
    for link in links:
        # A link from before a rename is another species: it goes with the duplicate.
        # The survivor's article stays, unless only the duplicate's was the owner's own choice.
        wins = link.language not in kept or (link.wikidata_item is None and not kept[link.language])
        if link.scientific_name == source_name and wins:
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
