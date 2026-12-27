"""Order, family and genus reading pages and their Wikipedia articles (TAXONOMY-007)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import cast
from uuid import UUID

from sqlalchemy import delete, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import format_identity_display_label
from florabase.enrichment_sources.online_client import (
    OnlineHttpClient,
    OnlineRateLimitedError,
    OnlineSourceUnavailableError,
)
from florabase.enrichment_sources.state import (
    disabled_keys,
    online_enrichment_enabled,
    online_enrichment_languages,
)
from florabase.species_articles import lineage
from florabase.species_articles.fetch import ArticleNotUsableError, FetchedArticle, fetch_article
from florabase.species_articles.lineage import WFO_ID_RE, LineageRank
from florabase.species_articles.model import SpeciesArticle, TaxonArticle, TaxonSummary
from florabase.species_articles.schemas import (
    TaxonArticleResponse,
    TaxonDetailResponse,
    TaxonGroupSummaryResponse,
    TaxonIdentitySummaryResponse,
    TaxonPathItemResponse,
    TaxonSummaryResponse,
    WikipediaAvailability,
)
from florabase.species_articles.service import (
    LICENCE_LABEL,
    LICENCE_URL,
    _delete_unread,
    lock_articles,
    taxon_article_response,
    upsert_species_article,
)
from florabase.taxonomy.service import OwnerTaxaHierarchy, owner_taxa_hierarchy
from florabase.taxonomy.source import WfoSource

# Unused taxon articles stay for a week so correcting or relinking a WFO match never forces a fresh
# download, while abandoned groups are still cleaned up by the automatic round.
ORPHAN_RETENTION = timedelta(days=7)
MAX_GROUP_PREVIEW_IDENTITIES = 5
TAXON_RATE_LIMITED_KEY = "article_round_rate_limited_at"


class TaxonNotFoundError(Exception):
    """The WFO id is not an order, family or genus of the owner's active identities."""


class TaxonArticleError(Exception):
    """The article request cannot run; ``code`` tells the page why."""

    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


@dataclass(frozen=True, slots=True)
class TaxonFetchOutcome:
    answered: bool
    rate_limited: bool = False
    unavailable_error: OnlineSourceUnavailableError | None = None
    unusable_error: ArticleNotUsableError | None = None
    saved_any: bool = False
    recorded_any: bool = False


def _unique_languages(languages: Sequence[str]) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for language in languages:
        if language not in seen:
            seen.add(language)
            ordered.append(language)
    return ordered


def _wikipedia_status(database: Session) -> WikipediaAvailability:
    if not online_enrichment_enabled(database):
        return "online_disabled"
    if not disabled_keys(database).isdisjoint({"wikipedia", "wikidata"}):
        return "source_disabled"
    return "ready"


def _identity_summary(identity: BotanicalIdentity) -> TaxonIdentitySummaryResponse:
    return TaxonIdentitySummaryResponse(
        id=identity.id,
        scientific_name=identity.scientific_name,
        cultivar_name=identity.cultivar_name,
        common_name=identity.common_name,
        display_label=format_identity_display_label(
            identity.scientific_name, identity.cultivar_name
        ),
    )


def _group_summary(hierarchy: OwnerTaxaHierarchy, wfo_id: str) -> TaxonGroupSummaryResponse:
    taxon = hierarchy.taxa[wfo_id]
    identities = hierarchy.identities_by_taxon.get(wfo_id, ())
    # Prefer identities with common names in the bounded preview while preserving botanical order.
    prioritized = sorted(identities, key=lambda item: item.common_name is None)
    return TaxonGroupSummaryResponse(
        wfo_id=wfo_id,
        scientific_name=taxon.scientific_name,
        rank=cast(LineageRank, taxon.rank.casefold()),
        identity_count=len(identities),
        identities=[_identity_summary(item) for item in prioritized[:MAX_GROUP_PREVIEW_IDENTITIES]],
    )


def get_taxon_detail(database: Session, source: WfoSource, wfo_id: str) -> TaxonDetailResponse:
    """Build the read-only page payload for one order, family or genus of the owner's collection."""
    if not WFO_ID_RE.match(wfo_id):
        raise TaxonNotFoundError("No plant in your collection belongs to this group.")
    hierarchy = owner_taxa_hierarchy(database, source)
    taxon = hierarchy.taxa.get(wfo_id)
    if taxon is None:
        raise TaxonNotFoundError("No plant in your collection belongs to this group.")

    languages = _unique_languages(online_enrichment_languages(database))
    order = {language: index for index, language in enumerate(languages)}

    rows = list(
        database.execute(
            select(TaxonArticle, SpeciesArticle)
            .outerjoin(SpeciesArticle, SpeciesArticle.id == TaxonArticle.article_id)
            .where(TaxonArticle.wfo_id == wfo_id, TaxonArticle.language.in_(languages))
        ).all()
    )
    rows.sort(key=lambda pair: order.get(pair[0].language, len(order)))
    # A failed first lookup leaves retrieved_at NULL, so it is not reported as "no article".
    asked_languages = [link.language for link, _ in rows if link.retrieved_at is not None]
    articles: list[TaxonArticleResponse] = [
        taxon_article_response(article) for _, article in rows if article is not None
    ]

    summary_rows = list(
        database.scalars(
            select(TaxonSummary).where(
                TaxonSummary.wfo_id == wfo_id,
                TaxonSummary.language.in_(languages),
                TaxonSummary.text.is_not(None),
            )
        )
    )
    summary_rows.sort(key=lambda row: order.get(row.language, len(order)))
    summaries = [
        TaxonSummaryResponse(
            language=row.language,
            title=row.title,
            text=row.text,
            source_url=row.source_url,
            licence_label=LICENCE_LABEL,
            licence_url=LICENCE_URL,
        )
        for row in summary_rows
        if row.title and row.text and row.source_url
    ]

    parent_id = hierarchy.parent.get(wfo_id)
    siblings = (
        [
            _group_summary(hierarchy, sibling_id)
            for sibling_id in hierarchy.children.get(parent_id, ())
            if sibling_id != wfo_id
        ]
        if parent_id is not None
        else []
    )
    return TaxonDetailResponse(
        wfo_id=wfo_id,
        scientific_name=taxon.scientific_name,
        authorship=taxon.authorship,
        rank=cast(LineageRank, taxon.rank.casefold()),
        path=[
            TaxonPathItemResponse(
                wfo_id=node.source_taxon_id,
                scientific_name=node.scientific_name,
                rank=cast(LineageRank, node.rank.casefold()),
            )
            for node in hierarchy.paths[wfo_id]
        ],
        in_collection_tree=wfo_id in hierarchy.represented_taxa,
        identity_count=len(hierarchy.identities_by_taxon.get(wfo_id, ())),
        children=[
            _group_summary(hierarchy, child_id) for child_id in hierarchy.children.get(wfo_id, ())
        ],
        identities=[
            _identity_summary(item) for item in hierarchy.direct_identities_by_taxon.get(wfo_id, ())
        ],
        siblings=siblings,
        article=articles[0] if articles else None,
        other_articles=articles[1:],
        languages=languages,
        asked_languages=asked_languages,
        summaries=summaries,
        wikipedia_status=_wikipedia_status(database),
        source=hierarchy.metadata,
    )


def _save_taxon_link(
    database: Session,
    wfo_id: str,
    language: str,
    article_id: UUID | None,
    scientific_name: str,
    *,
    retrieved_at: datetime,
) -> None:
    """Upsert one taxon_articles row after a clean answer; the caller holds ``lock_articles``."""
    values = {
        "article_id": article_id,
        "scientific_name": scientific_name,
        "retrieved_at": retrieved_at,
        "checked_at": retrieved_at,
        "last_error": None,
        "orphaned_since": None,
    }
    database.execute(
        insert(TaxonArticle)
        .values(wfo_id=wfo_id, language=language, **values)
        .on_conflict_do_update(
            index_elements=[TaxonArticle.wfo_id, TaxonArticle.language], set_=values
        )
    )
    _delete_unread(database)


def _record_taxon_failure(
    database: Session,
    wfo_id: str,
    language: str,
    scientific_name: str,
    error_code: str,
    *,
    checked_at: datetime,
) -> None:
    """Record a failed attempt without removing or advancing any already-saved article."""
    clean_code = (error_code or "lookup_failed").strip()[:64] or "lookup_failed"
    database.execute(
        insert(TaxonArticle)
        .values(
            wfo_id=wfo_id,
            language=language,
            article_id=None,
            scientific_name=scientific_name,
            retrieved_at=None,
            checked_at=checked_at,
            last_error=clean_code,
            orphaned_since=None,
        )
        .on_conflict_do_update(
            index_elements=[TaxonArticle.wfo_id, TaxonArticle.language],
            set_={
                "scientific_name": scientific_name,
                "checked_at": checked_at,
                "last_error": clean_code,
                "orphaned_since": None,
            },
        )
    )


def save_taxon_article(
    database: Session,
    wfo_id: str,
    scientific_name: str,
    fetched: FetchedArticle,
    *,
    retrieved_at: datetime,
) -> None:
    """Store one fetched Wikipedia article and link ``wfo_id`` to it."""
    lock_articles(database)
    article = upsert_species_article(database, fetched, retrieved_at=retrieved_at)
    _save_taxon_link(
        database, wfo_id, fetched.language, article.id, scientific_name, retrieved_at=retrieved_at
    )


def _reuse_taxon_article(
    database: Session,
    wfo_id: str,
    scientific_name: str,
    language: str,
    title: str,
    *,
    max_age: timedelta,
    retrieved_at: datetime,
) -> bool:
    lock_articles(database)
    article = database.scalar(
        select(SpeciesArticle)
        .where(
            SpeciesArticle.language == language,
            SpeciesArticle.title == title,
            SpeciesArticle.retrieved_at > retrieved_at - max_age,
        )
        .order_by(SpeciesArticle.retrieved_at.desc())
        .limit(1)
    )
    if article is None:
        return False
    _save_taxon_link(
        database, wfo_id, language, article.id, scientific_name, retrieved_at=retrieved_at
    )
    return True


def fetch_taxon_articles(
    database: Session,
    client: OnlineHttpClient,
    wfo_id: str,
    scientific_name: str,
    languages: Sequence[str],
    *,
    host_interval_seconds: float,
    max_age: timedelta | None,
    retry_after: timedelta | None = None,
    manual: bool = False,
) -> TaxonFetchOutcome:
    """Fetch full Wikipedia articles for one WFO taxon via Wikidata P7715 only.

    Never searches Wikipedia by name, holds no DB lock across HTTP calls, and never removes a
    saved article on failure. Every finished non-rate-limit attempt records ``checked_at`` (and
    ``last_error`` on failure) without moving ``retrieved_at`` forward on failure.
    """
    target_languages = _unique_languages(languages)
    if not target_languages or not WFO_ID_RE.match(wfo_id):
        return TaxonFetchOutcome(answered=True)

    existing = {
        row.language: row
        for row in database.scalars(
            select(TaxonArticle).where(
                TaxonArticle.wfo_id == wfo_id, TaxonArticle.language.in_(target_languages)
            )
        )
    }
    now = datetime.now(UTC)
    if max_age is not None and not manual:
        fresh_cutoff = now - max_age
        retry_cutoff = now - (retry_after if retry_after is not None else max_age)
        to_fetch = []
        for language in target_languages:
            row = existing.get(language)
            if row is None:
                to_fetch.append(language)
            elif row.last_error is not None:
                if row.checked_at <= retry_cutoff:
                    to_fetch.append(language)
            elif row.checked_at <= fresh_cutoff:
                to_fetch.append(language)
        if not to_fetch:
            return TaxonFetchOutcome(answered=True)
    else:
        to_fetch = list(target_languages)

    # Hold no transaction or lock while talking to Wikidata/Wikipedia.
    database.commit()
    try:
        titles_map = lineage.titles_by_taxon(client, [wfo_id], to_fetch)
    except OnlineRateLimitedError as error:
        return TaxonFetchOutcome(answered=False, rate_limited=True, unavailable_error=error)
    except OnlineSourceUnavailableError as error:
        failed_at = datetime.now(UTC)
        for language in to_fetch:
            _record_taxon_failure(
                database, wfo_id, language, scientific_name, error.code, checked_at=failed_at
            )
        database.commit()
        return TaxonFetchOutcome(answered=False, unavailable_error=error)

    found_titles = titles_map.get(wfo_id, {})
    first_unavailable: OnlineSourceUnavailableError | None = None
    first_unusable: ArticleNotUsableError | None = None
    saved_any = False
    recorded_any = False

    for language in to_fetch:
        had_article = (
            existing.get(language) is not None and existing[language].article_id is not None
        )
        title = found_titles.get(language)
        moment = datetime.now(UTC)
        if not title:
            if not had_article:
                lock_articles(database)
                _save_taxon_link(
                    database, wfo_id, language, None, scientific_name, retrieved_at=moment
                )
                database.commit()
                recorded_any = True
            else:
                # Keep the saved text and its retrieved_at; record failure so the round waits 7d.
                _record_taxon_failure(
                    database,
                    wfo_id,
                    language,
                    scientific_name,
                    "article_not_found",
                    checked_at=moment,
                )
                database.commit()
                first_unusable = first_unusable or ArticleNotUsableError(
                    "article_not_found", "Wikidata names no article in this language."
                )
            continue

        if max_age is not None and _reuse_taxon_article(
            database,
            wfo_id,
            scientific_name,
            language,
            title,
            max_age=max_age,
            retrieved_at=moment,
        ):
            database.commit()
            saved_any = True
            recorded_any = True
            continue

        try:
            fetched = fetch_article(
                client, language, title, host_interval_seconds=host_interval_seconds
            )
        except OnlineRateLimitedError as error:
            return TaxonFetchOutcome(
                answered=False,
                rate_limited=True,
                unavailable_error=error,
                saved_any=saved_any,
                recorded_any=recorded_any,
            )
        except OnlineSourceUnavailableError as error:
            _record_taxon_failure(
                database,
                wfo_id,
                language,
                scientific_name,
                error.code,
                checked_at=datetime.now(UTC),
            )
            database.commit()
            first_unavailable = first_unavailable or error
            continue
        except ArticleNotUsableError as error:
            if error.code == "invalid_response" or had_article:
                _record_taxon_failure(
                    database,
                    wfo_id,
                    language,
                    scientific_name,
                    error.code,
                    checked_at=datetime.now(UTC),
                )
                database.commit()
                first_unusable = first_unusable or error
                continue
            lock_articles(database)
            _save_taxon_link(
                database, wfo_id, language, None, scientific_name, retrieved_at=datetime.now(UTC)
            )
            database.commit()
            recorded_any = True
            continue

        save_taxon_article(
            database, wfo_id, scientific_name, fetched, retrieved_at=datetime.now(UTC)
        )
        database.commit()
        saved_any = True
        recorded_any = True

    answered = first_unavailable is None and first_unusable is None
    return TaxonFetchOutcome(
        answered=answered,
        unavailable_error=first_unavailable,
        unusable_error=first_unusable,
        saved_any=saved_any,
        recorded_any=recorded_any,
    )


def put_taxon_article(
    database: Session,
    source: WfoSource,
    client: OnlineHttpClient,
    wfo_id: str,
    language: str | None,
    *,
    host_interval_seconds: float,
) -> TaxonDetailResponse:
    """Owner-triggered synchronous fetch for a taxon's Wikipedia article."""
    if not WFO_ID_RE.match(wfo_id):
        raise TaxonNotFoundError("No plant in your collection belongs to this group.")
    hierarchy = owner_taxa_hierarchy(database, source)
    taxon = hierarchy.taxa.get(wfo_id)
    if taxon is None:
        raise TaxonNotFoundError("No plant in your collection belongs to this group.")

    if not online_enrichment_enabled(database):
        raise TaxonArticleError(
            "online_disabled", "Online enrichment is turned off in Settings, Data sources."
        )
    disabled = disabled_keys(database)
    if "wikipedia" in disabled and "wikidata" in disabled:
        raise TaxonArticleError(
            "online_disabled",
            "Wikipedia and Wikidata are turned off in Settings, Data sources.",
        )
    if "wikipedia" in disabled:
        raise TaxonArticleError(
            "online_disabled", "Wikipedia is turned off in Settings, Data sources."
        )
    if "wikidata" in disabled:
        raise TaxonArticleError(
            "online_disabled", "Wikidata is turned off in Settings, Data sources."
        )

    configured = _unique_languages(online_enrichment_languages(database))
    if language is not None:
        if language not in configured:
            raise TaxonArticleError(
                "article_language_not_configured",
                "This language is not among the languages of online enrichment.",
            )
        target_languages = [language]
    else:
        target_languages = configured

    outcome = fetch_taxon_articles(
        database,
        client,
        wfo_id,
        taxon.scientific_name,
        target_languages,
        host_interval_seconds=host_interval_seconds,
        max_age=None,
        manual=True,
    )
    if outcome.rate_limited and outcome.unavailable_error is not None:
        raise outcome.unavailable_error
    if not outcome.saved_any:
        if outcome.unavailable_error is not None:
            raise outcome.unavailable_error
        if not outcome.recorded_any and outcome.unusable_error is not None:
            raise outcome.unusable_error
    return get_taxon_detail(database, source, wfo_id)


def prune_unused_taxon_articles(database: Session, source: WfoSource, *, now: datetime) -> int:
    """Mark unused taxon_articles orphaned and delete those past ``ORPHAN_RETENTION``.

    Any taxon still present on a non-merged identity's WFO link (even if temporarily stale) is
    kept active, so correcting or relinking a WFO match never triggers a re-download.
    """
    if database.scalar(select(TaxonArticle.wfo_id).limit(1)) is None:
        return 0
    hierarchy = owner_taxa_hierarchy(database, source)
    active = set(hierarchy.taxa) | set(hierarchy.all_linked_taxa)

    if active:
        database.execute(
            update(TaxonArticle)
            .where(TaxonArticle.wfo_id.in_(active), TaxonArticle.orphaned_since.is_not(None))
            .values(orphaned_since=None)
        )
        orphaned_filter = TaxonArticle.wfo_id.not_in(active)
    else:
        orphaned_filter = TaxonArticle.wfo_id.is_not(None)

    database.execute(
        update(TaxonArticle)
        .where(orphaned_filter, TaxonArticle.orphaned_since.is_(None))
        .values(orphaned_since=now)
    )
    cutoff = now - ORPHAN_RETENTION
    lock_articles(database)
    removed = database.scalars(
        delete(TaxonArticle)
        .where(orphaned_filter, TaxonArticle.orphaned_since <= cutoff)
        .returning(TaxonArticle.wfo_id)
    ).all()
    if removed:
        _delete_unread(database)
    return len(removed)


def record_taxon_rate_limit(database: Session, *, now: datetime) -> None:
    """Persist a taxon rate-limit timestamp in app_metadata so a restart keeps the 24h rest."""
    database.execute(
        text(
            "INSERT INTO app_metadata (key, value) VALUES (:key, :value) "
            "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value"
        ),
        {"key": TAXON_RATE_LIMITED_KEY, "value": now.isoformat()},
    )


def taxon_rate_limited_recently(database: Session, *, now: datetime, pause: timedelta) -> bool:
    """True when a taxon lookup recorded a rate limit within ``pause``."""
    raw = database.scalar(
        text("SELECT value FROM app_metadata WHERE key = :key"),
        {"key": TAXON_RATE_LIMITED_KEY},
    )
    if not isinstance(raw, str):
        return False
    try:
        recorded = datetime.fromisoformat(raw)
    except ValueError:
        return False
    if recorded.tzinfo is None:
        recorded = recorded.replace(tzinfo=UTC)
    return recorded > now - pause
