"""Slowly get missing Wikipedia articles and newer versions without being asked (ENRICHMENT-002).

One species at a time goes through the serial online worker, so its pauses between requests and
every Retry-After hold, and whatever the owner asks for only waits for one species.
"""

from __future__ import annotations

import contextlib
import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session, aliased

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.enrichment_sources import service
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.online_client import cooldown_seconds
from florabase.enrichment_sources.state import (
    current_wikidata_item,
    disabled_keys,
    online_enrichment_enabled,
    online_enrichment_languages,
)
from florabase.native_range_enrichment.source import WcvpSource
from florabase.species_articles.model import IdentityArticle, SpeciesArticle, TaxonArticle
from florabase.species_articles.taxa import (
    prune_unused_taxon_articles,
    taxon_rate_limited_recently,
)
from florabase.taxonomy.service import owner_taxa_hierarchy
from florabase.taxonomy.source import SourceUnavailableError, WfoSource

logger = logging.getLogger(__name__)

SPECIES_PER_DAY = 50
CHECK_AGAIN_AFTER = timedelta(days=90)
RETRY_AFTER = timedelta(days=7)
# A service still refusing after the job's own waits. Kept in the database, so a restart cannot
# shorten it.
REFUSED_PAUSE = timedelta(days=1)

START_DELAY_SECONDS = 300.0
PAUSE_SECONDS = 60.0
# When nothing is due, the day's share is used up, or a service cannot be reached.
IDLE_SECONDS = 3600.0


@dataclass(frozen=True)
class DueSpecies:
    identity_id: UUID
    keys: tuple[str, ...]


@dataclass(frozen=True)
class DueTaxon:
    wfo_id: str
    scientific_name: str


def _daily_budget_used(database: Session, *, now: datetime) -> int:
    """Species and taxa looked up in the last 24 hours share one daily budget."""
    since = now - timedelta(days=1)
    species_checked = (
        database.scalar(
            select(func.count())
            .select_from(EnrichmentSourceState)
            .where(
                EnrichmentSourceState.source_key == "wikipedia",
                EnrichmentSourceState.checked_at > since,
            )
        )
        or 0
    )
    taxa_checked = (
        database.scalar(
            select(func.count(func.distinct(TaxonArticle.wfo_id))).where(
                TaxonArticle.checked_at > since
            )
        )
        or 0
    )
    return int(species_checked) + int(taxa_checked)


def _rate_limited_recently(database: Session, *, now: datetime) -> bool:
    """True when either species or taxon lookups hit rate_limited within ``REFUSED_PAUSE``."""
    state = EnrichmentSourceState
    refused = select(state.identity_id).where(
        state.source_key.in_(("wikidata", "wikipedia")),
        state.reason_code == "rate_limited",
        state.checked_at > now - REFUSED_PAUSE,
    )
    if database.scalar(select(refused.exists())):
        return True
    return taxon_rate_limited_recently(database, now=now, pause=REFUSED_PAUSE)


def next_due(database: Session, *, now: datetime) -> DueSpecies | None:
    """The next species to look up, or None when there is nothing to do for now."""
    if not online_enrichment_enabled(database) or "wikipedia" in disabled_keys(database):
        return None
    if _daily_budget_used(database, now=now) >= SPECIES_PER_DAY:
        return None
    if _rate_limited_recently(database, now=now):
        return None
    state = EnrichmentSourceState

    saved = (
        select(
            IdentityArticle.botanical_identity_id.label("identity_id"),
            IdentityArticle.scientific_name.label("scientific_name"),
            func.min(SpeciesArticle.retrieved_at).label("oldest"),
        )
        .join(SpeciesArticle, SpeciesArticle.id == IdentityArticle.article_id)
        .where(IdentityArticle.language.in_(online_enrichment_languages(database)))
        .group_by(IdentityArticle.botanical_identity_id, IdentityArticle.scientific_name)
        .subquery()
    )
    item = aliased(EnrichmentSourceState)
    # "No Wikidata item" says nothing about Wikipedia when Wikidata itself gave no answer.
    unanswered = and_(
        state.reason_code.is_not_distinct_from("wikidata_item_missing"),
        or_(item.status.is_(None), item.status.in_(("unavailable", "failed"))),
    )
    candidates = database.execute(
        select(BotanicalIdentity, saved.c.oldest)
        .outerjoin(
            state, and_(state.identity_id == BotanicalIdentity.id, state.source_key == "wikipedia")
        )
        .outerjoin(
            item, and_(item.identity_id == BotanicalIdentity.id, item.source_key == "wikidata")
        )
        .outerjoin(
            saved,
            and_(
                saved.c.identity_id == BotanicalIdentity.id,
                saved.c.scientific_name == BotanicalIdentity.scientific_name,
            ),
        )
        .where(
            BotanicalIdentity.merged_into_id.is_(None),
            or_(state.excluded.is_(None), state.excluded.is_(False)),
            or_(saved.c.oldest.is_(None), saved.c.oldest <= now - CHECK_AGAIN_AFTER),
            # A species without an article today rarely has one next week; a failure can pass.
            or_(
                state.checked_at.is_(None),
                state.checked_at
                <= case(
                    (
                        and_(state.status == "not_found", ~unanswered),
                        now - CHECK_AGAIN_AFTER,
                    ),
                    else_=now - RETRY_AFTER,
                ),
            ),
        )
        .order_by(
            saved.c.oldest.asc().nulls_first(),
            state.checked_at.asc().nulls_first(),
            BotanicalIdentity.id,
        )
    )
    for identity, oldest in candidates:
        if current_wikidata_item(database, identity) is not None:
            return DueSpecies(identity.id, ("wikipedia",))
        # Wikipedia starts from the Wikidata item of the present name.
        if "wikidata" in service.runnable_online_source_keys(database, identity.id):
            return DueSpecies(identity.id, ("wikidata", "wikipedia"))
        if oldest is not None:
            return DueSpecies(identity.id, ("wikipedia",))  # An article the owner picked.
    return None


def next_due_taxon(database: Session, source: WfoSource, *, now: datetime) -> DueTaxon | None:
    """The next order, family or genus to look up once no species is due."""
    if not online_enrichment_enabled(database) or not disabled_keys(database).isdisjoint(
        {"wikipedia", "wikidata"}
    ):
        return None
    if _daily_budget_used(database, now=now) >= SPECIES_PER_DAY:
        return None
    if _rate_limited_recently(database, now=now):
        return None
    try:
        hierarchy = owner_taxa_hierarchy(database, source)
    except SourceUnavailableError:
        return None
    if not hierarchy.taxa:
        return None

    languages = list(dict.fromkeys(online_enrichment_languages(database)))
    if not languages:
        return None
    rows_by_taxon: dict[str, dict[str, tuple[datetime | None, datetime, str | None]]] = {}
    for wfo_id, language, retrieved_at, checked_at, last_error in database.execute(
        select(
            TaxonArticle.wfo_id,
            TaxonArticle.language,
            TaxonArticle.retrieved_at,
            TaxonArticle.checked_at,
            TaxonArticle.last_error,
        ).where(
            TaxonArticle.wfo_id.in_(list(hierarchy.taxa)),
            TaxonArticle.language.in_(languages),
        )
    ):
        rows_by_taxon.setdefault(wfo_id, {})[language] = (retrieved_at, checked_at, last_error)

    fresh_cutoff = now - CHECK_AGAIN_AFTER
    retry_cutoff = now - RETRY_AFTER
    due: list[tuple[int, int, datetime, str, str, str]] = []
    for wfo_id, taxon in hierarchy.taxa.items():
        per_lang = rows_by_taxon.get(wfo_id, {})
        due_missing = False
        due_checked: list[datetime | None] = []
        for language in languages:
            entry = per_lang.get(language)
            if entry is None:
                due_missing = True
                due_checked.append(None)
                continue
            retrieved_at, checked_at, last_error = entry
            cutoff = retry_cutoff if last_error is not None else fresh_cutoff
            if checked_at <= cutoff:
                if retrieved_at is None:
                    due_missing = True
                due_checked.append(checked_at)
        if not due_checked:
            continue
        never_checked = any(stamp is None for stamp in due_checked)
        oldest_checked = min(
            (stamp for stamp in due_checked if stamp is not None),
            default=datetime.min.replace(tzinfo=UTC),
        )
        due.append(
            (
                0 if due_missing else 1,
                0 if never_checked else 1,
                oldest_checked,
                taxon.scientific_name.casefold(),
                wfo_id,
                taxon.scientific_name,
            )
        )
    if not due:
        return None
    due.sort()
    _, _, _, _, chosen_id, chosen_name = due[0]
    return DueTaxon(wfo_id=chosen_id, scientific_name=chosen_name)


class ArticleRound:
    """The background thread that feeds the serial online worker, one species at a time."""

    def __init__(
        self,
        session_factory: service.SessionFactory,
        sources: Callable[[], tuple[WfoSource, WcvpSource]],
    ) -> None:
        self._session_factory = session_factory
        self._sources = sources
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        service.allow_automatic_lookups()
        self._thread = threading.Thread(target=self._run, name="article-round", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        """Ask the thread to end; it never holds the shutdown back."""
        self._stop.set()

    def _run(self) -> None:
        wait = START_DELAY_SECONDS
        while not self._stop.wait(wait):
            try:
                wait = self.step()
            except Exception:
                logger.exception("The automatic article lookup failed")
                wait = IDLE_SECONDS

    def step(self) -> float:
        """Look up at most one species or taxon; returns seconds to wait before the next one."""
        if (cooldown := cooldown_seconds()) > 0:
            return max(cooldown, PAUSE_SECONDS)
        started = datetime.now(UTC)
        with self._session_factory() as database:
            due = next_due(database, now=started)
        if due is not None:
            if self._stop.is_set():
                return IDLE_SECONDS
            wfo, wcvp = self._sources()
            job = service.submit_online_sources_background(
                due.identity_id,
                None,
                wfo,
                wcvp,
                session_factory=self._session_factory,
                scheduled_keys=due.keys,
                only_keys=due.keys,
                article_max_age=CHECK_AGAIN_AFTER,
                automatic=True,
            )
            if job is None:
                return PAUSE_SECONDS
            while not job.done():
                if self._stop.wait(1.0):
                    return IDLE_SECONDS
            with self._session_factory() as database:
                answered = set(
                    database.scalars(
                        select(EnrichmentSourceState.source_key).where(
                            EnrichmentSourceState.identity_id == due.identity_id,
                            EnrichmentSourceState.checked_at >= started,
                            EnrichmentSourceState.status.not_in(("unavailable", "failed")),
                        )
                    )
                )
            # Without a connection every species would fail in turn and wait a week for nothing. One
            # without any outcome would come up again at once.
            return PAUSE_SECONDS if answered.issuperset(due.keys) else IDLE_SECONDS

        if self._stop.is_set():
            return IDLE_SECONDS
        wfo, _ = self._sources()
        with self._session_factory() as database:
            with contextlib.suppress(SourceUnavailableError):
                prune_unused_taxon_articles(database, wfo, now=started)
            due_taxon = next_due_taxon(database, wfo, now=started)
        if due_taxon is None or self._stop.is_set():
            return IDLE_SECONDS
        taxon_job = service.submit_taxon_article_background(
            due_taxon.wfo_id,
            due_taxon.scientific_name,
            session_factory=self._session_factory,
            article_max_age=CHECK_AGAIN_AFTER,
            retry_after=RETRY_AFTER,
        )
        if taxon_job is None:
            return PAUSE_SECONDS
        while not taxon_job.done():
            if self._stop.wait(1.0):
                return IDLE_SECONDS
        return PAUSE_SECONDS if taxon_job.result() else IDLE_SECONDS
