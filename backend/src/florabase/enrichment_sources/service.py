"""Run every active source for an identity and remember the outcome (ENRICHMENT-005/006)."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import AbstractContextManager, contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import cast
from uuid import UUID, uuid5

import httpx
from fastapi import BackgroundTasks
from pydantic import ValidationError
from sqlalchemy import exists, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, aliased

from florabase.application_settings.model import ApplicationSettings
from florabase.attachments.storage import AttachmentStorage
from florabase.auth.dependencies import AuthenticatedActor
from florabase.botanical_identities.model import (
    BotanicalIdentity,
    BotanicalIdentityCommonName,
    BotanicalIdentityName,
)
from florabase.botanical_identities.schemas import format_identity_display_label
from florabase.collection_photos.schemas import ExternalCoverWrite
from florabase.collection_photos.service import get_identity_cover, set_external_identity_cover
from florabase.core.config import Settings, get_settings
from florabase.db.session import get_engine
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.online_client import (
    DEFAULT_REQUEST_DELAY_SECONDS,
    WIKIPEDIA_DELAY_FACTOR,
    OnlineHttpClient,
    cooldown_seconds,
)
from florabase.enrichment_sources.registry import SOURCE_KEYS, SOURCES, RunContext
from florabase.enrichment_sources.schemas import (
    BulkEnrichmentIdentityResult,
    BulkEnrichmentRunResponse,
    BulkIdentityOutcome,
    EnrichmentCellStatus,
    EnrichmentFilterStatus,
    EnrichmentIdentityRow,
    EnrichmentReviewItem,
    EnrichmentSort,
    EnrichmentSourceCell,
    IdentitySourcesResponse,
    IdentitySourceState,
    OnlineEnrichmentSettings,
    OnlineEnrichmentSettingsWrite,
    PhotoSuggestion,
    SourceKind,
    SourceSetting,
    SourceStatus,
)
from florabase.enrichment_sources.state import (
    ACCEPTED_AREAS_KEY,
    DEFAULT_ONLINE_LANGUAGES,
    SCHEDULED_AT_KEY,
    SCHEDULED_PENDING_TTL_SECONDS,
    SourceResult,
    clear_scheduled_markers,
    current_wikidata_item,
    disabled_keys,
    is_scheduled_pending,
    mark_sources_scheduled,
    online_enrichment_enabled,
    online_enrichment_languages,
    record_state,
    wfo_unplaced_reason,
)
from florabase.native_range_enrichment.kew_data import (
    active_wcvp_synonym_sql_clause,
    preload_synonyms_for_identities,
)
from florabase.native_range_enrichment.service import empty_on_purpose, range_gap
from florabase.native_range_enrichment.source import SourceUnavailableError as WcvpUnavailable
from florabase.native_range_enrichment.source import WcvpSource
from florabase.species_articles.service import ALWAYS_ASK, RECENT
from florabase.species_articles.taxa import fetch_taxon_articles, record_taxon_rate_limit
from florabase.taxonomy.auto_refresh import auto_refresh_safe_links
from florabase.taxonomy.source import WfoSource

logger = logging.getLogger(__name__)

SessionFactory = Callable[[], AbstractContextManager[Session]]

# One serial queue per process; each uvicorn worker has its own (default 1; demo is read-only).
_ONLINE_WORKER: ThreadPoolExecutor | None = None
_ONLINE_QUEUE_LOCK = threading.Lock()
_PENDING_ONLINE_IDS: set[UUID] = set()
_PENDING_TAXON_IDS: set[str] = set()


@dataclass
class _Asked:
    """What was asked for an identity whose job was already queued or running."""

    keys: set[str] = field(default_factory=set)
    max_age: timedelta | None = None


_ASKED_MEANWHILE: dict[UUID, _Asked] = {}
# Set at shutdown, so a worker waiting for a rate limit to end stops at once.
_ONLINE_STOP = threading.Event()
# The sources behind the shared online client, which knows how long each service asked to wait.
_WAITING_SOURCES = frozenset({"wikidata", "wikipedia", "commons"})
MAX_RATE_LIMIT_RETRIES = 3
# A longer Retry-After is still honoured, but the queue does not stand still for it.
MAX_RATE_LIMIT_WAIT_SECONDS = 900.0


class SourceNotFoundError(Exception):
    pass


class InvalidSourceError(Exception):
    pass


class PhotoSuggestionConflictError(Exception):
    pass


class SourceRetryBlockedError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


@contextmanager
def default_background_session() -> Iterator[Session]:
    """Open an independent PostgreSQL session for background online enrichment."""
    with Session(get_engine()) as session:
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise


def online_transport_dependency() -> httpx.AsyncBaseTransport | None:
    """Overridable online enrichment HTTP transport (None uses live httpx in production)."""
    return None


def background_session_factory_dependency() -> SessionFactory:
    """Overridable background session factory (production opens a new Session(get_engine()))."""
    return default_background_session


def request_delay_dependency() -> float:
    """Overridable polite delay between online enrichment requests."""
    return DEFAULT_REQUEST_DELAY_SECONDS


def source_settings(context: RunContext) -> list[SourceSetting]:
    disabled = disabled_keys(context.database)
    return [
        SourceSetting(
            key=source.key,
            kind=source.kind,
            fills=list(source.fills),
            enabled=source.key not in disabled,
            availability=source.availability(context),
        )
        for source in SOURCES
    ]


def online_enrichment_settings(database: Session) -> OnlineEnrichmentSettings:
    row = database.get(ApplicationSettings, 1)
    languages = (
        list(row.online_enrichment_languages)
        if row is not None and row.online_enrichment_languages
        else list(DEFAULT_ONLINE_LANGUAGES)
    )
    return OnlineEnrichmentSettings(
        enabled=bool(row.online_enrichment_enabled) if row is not None else False,
        prompted_at=row.online_enrichment_prompted_at if row is not None else None,
        languages=languages,
    )


def update_online_enrichment_settings(
    database: Session, payload: OnlineEnrichmentSettingsWrite
) -> OnlineEnrichmentSettings:
    database.execute(
        select(ApplicationSettings.id).where(ApplicationSettings.id == 1).with_for_update()
    )
    row = database.get(ApplicationSettings, 1, populate_existing=True)
    current_enabled = bool(row.online_enrichment_enabled) if row is not None else False
    current_prompted = row.online_enrichment_prompted_at if row is not None else None
    current_languages = (
        list(row.online_enrichment_languages)
        if row is not None and row.online_enrichment_languages
        else list(DEFAULT_ONLINE_LANGUAGES)
    )

    next_enabled = payload.enabled if payload.enabled is not None else current_enabled
    next_languages = payload.languages if payload.languages is not None else current_languages
    next_prompted = current_prompted
    if payload.enabled is not None and next_prompted is None:
        next_prompted = datetime.now(UTC)

    database.execute(
        insert(ApplicationSettings)
        .values(
            id=1,
            default_label_preset="medium",
            online_enrichment_enabled=next_enabled,
            online_enrichment_prompted_at=next_prompted,
            online_enrichment_languages=next_languages,
        )
        .on_conflict_do_update(
            index_elements=[ApplicationSettings.id],
            set_={
                "online_enrichment_enabled": next_enabled,
                "online_enrichment_prompted_at": next_prompted,
                "online_enrichment_languages": next_languages,
            },
        )
    )
    database.flush()
    database.expire_all()
    return online_enrichment_settings(database)


def answer_online_enrichment_prompt(database: Session, enabled: bool) -> OnlineEnrichmentSettings:
    database.execute(
        select(ApplicationSettings.id).where(ApplicationSettings.id == 1).with_for_update()
    )
    now = datetime.now(UTC)
    database.execute(
        insert(ApplicationSettings)
        .values(
            id=1,
            default_label_preset="medium",
            online_enrichment_enabled=enabled,
            online_enrichment_prompted_at=now,
        )
        .on_conflict_do_update(
            index_elements=[ApplicationSettings.id],
            set_={
                "online_enrichment_enabled": enabled,
                "online_enrichment_prompted_at": now,
            },
        )
    )
    database.flush()
    database.expire_all()
    return online_enrichment_settings(database)


def set_source_enabled(database: Session, key: str, enabled: bool) -> None:
    if key not in SOURCE_KEYS:
        raise SourceNotFoundError(key)
    # Serialize concurrent toggles on the single settings row (read-modify-write below).
    database.execute(
        select(ApplicationSettings.id).where(ApplicationSettings.id == 1).with_for_update()
    )
    disabled = disabled_keys(database)
    disabled = disabled - {key} if enabled else disabled | {key}
    value = sorted(disabled)
    database.execute(
        insert(ApplicationSettings)
        .values(id=1, default_label_preset="medium", disabled_enrichment_sources=value)
        .on_conflict_do_update(
            index_elements=[ApplicationSettings.id],
            set_={"disabled_enrichment_sources": value},
        )
    )


def set_excluded(database: Session, identity_id: UUID, key: str, excluded: bool) -> None:
    if key not in SOURCE_KEYS:
        raise SourceNotFoundError(key)
    database.execute(
        insert(EnrichmentSourceState)
        .values(identity_id=identity_id, source_key=key, excluded=excluded)
        .on_conflict_do_update(
            index_elements=[EnrichmentSourceState.identity_id, EnrichmentSourceState.source_key],
            set_={"excluded": excluded},
        )
    )
    if excluded:
        clear_scheduled_markers(database, identity_id, (key,))


def runnable_online_source_keys(database: Session, identity_id: UUID) -> list[str]:
    """Return online source keys eligible to run when the owner switch is on."""
    if not online_enrichment_enabled(database):
        return []
    disabled = disabled_keys(database)
    excluded = set(
        database.scalars(
            select(EnrichmentSourceState.source_key).where(
                EnrichmentSourceState.identity_id == identity_id,
                EnrichmentSourceState.excluded.is_(True),
            )
        )
    )
    return [
        source.key
        for source in SOURCES
        if source.kind == "online" and source.key not in disabled and source.key not in excluded
    ]


def has_runnable_online_sources(database: Session, identity_id: UUID) -> bool:
    """Return True when the owner switch is on and at least one online source is active."""
    return bool(runnable_online_source_keys(database, identity_id))


def run_sources(
    context: RunContext,
    identity_id: UUID,
    *,
    kinds: tuple[SourceKind, ...] = ("local", "online"),
    only_keys: Sequence[str] | None = None,
) -> dict[str, SourceResult]:
    """Run enabled, non-excluded sources of the requested kinds in registry order.

    Sources only fill empty values and only link deterministic matches; everything else is
    stored as needs_review with its reason. One commit per source; a failing source never stops
    the next one.
    """
    database = context.database
    allowed_keys = set(only_keys) if only_keys is not None else None
    if "local" in kinds and (allowed_keys is None or bool(allowed_keys & {"wfo", "wcvp"})):
        try:
            auto_refresh_safe_links(
                database, context.wfo_source, context.wcvp_source, identity_ids=[identity_id]
            )
        except Exception:
            database.rollback()
            logger.exception("Taxonomy link refresh failed for identity %s", identity_id)

    disabled = disabled_keys(database)
    excluded = set(
        database.scalars(
            select(EnrichmentSourceState.source_key).where(
                EnrichmentSourceState.identity_id == identity_id,
                EnrichmentSourceState.excluded.is_(True),
            )
        )
    )
    outcomes: dict[str, SourceResult] = {}
    for source in SOURCES:
        if source.kind not in kinds or source.key in disabled or source.key in excluded:
            continue
        if allowed_keys is not None and source.key not in allowed_keys:
            continue
        try:
            availability = source.availability(context)
            result = (
                source.run(context, identity_id)
                if availability == "ready"
                else SourceResult("unavailable", availability)
            )
        except Exception:
            database.rollback()
            logger.exception("Enrichment source %s failed for identity %s", source.key, identity_id)
            result = SourceResult("failed", "source_failed")
        record_state(database, identity_id, source.key, result)
        database.commit()
        outcomes[source.key] = result
    return outcomes


def run_online_sources_background(
    identity_id: UUID,
    actor: AuthenticatedActor | None,
    wfo: WfoSource,
    wcvp: WcvpSource,
    *,
    settings: Settings | None = None,
    online_transport: httpx.AsyncBaseTransport | None = None,
    request_delay_seconds: float = DEFAULT_REQUEST_DELAY_SECONDS,
    session_factory: SessionFactory = default_background_session,
    scheduled_keys: tuple[str, ...] = (),
    only_keys: tuple[str, ...] | None = None,
    article_max_age: timedelta | None = None,
    articles_only: bool = False,
    asked_at: datetime | None = None,
) -> dict[str, SourceResult]:
    """Execute online enrichment in a background task with its own independent DB session."""
    keys_to_clear = (
        scheduled_keys
        or only_keys
        or tuple(source.key for source in SOURCES if source.kind == "online")
    )
    outcomes: dict[str, SourceResult] = {}
    try:
        with session_factory() as background_session:
            try:
                mark_sources_scheduled(background_session, identity_id, keys_to_clear)
                background_session.commit()
                bg_context = RunContext(
                    database=background_session,
                    actor=actor,
                    wfo_source=wfo,
                    wcvp_source=wcvp,
                    settings=settings,
                    online_transport=online_transport,
                    request_delay_seconds=request_delay_seconds,
                    article_max_age=article_max_age,
                    asked_at=asked_at,
                    articles_only=articles_only,
                )
                if only_keys is not None:
                    outcomes = run_sources(
                        bg_context,
                        identity_id,
                        kinds=("online",),
                        only_keys=only_keys,
                    )
                else:
                    outcomes = run_sources(bg_context, identity_id, kinds=("online",))
            finally:
                try:
                    clear_scheduled_markers(background_session, identity_id, keys_to_clear)
                    background_session.commit()
                except Exception:
                    background_session.rollback()
                    logger.exception(
                        "Failed to clear scheduled online markers for identity %s", identity_id
                    )
    except Exception:
        logger.exception("Background online enrichment failed for identity %s", identity_id)
    return outcomes


def _get_online_worker_locked() -> ThreadPoolExecutor:
    global _ONLINE_WORKER
    if _ONLINE_WORKER is None:
        _ONLINE_STOP.clear()
        _ONLINE_WORKER = ThreadPoolExecutor(max_workers=1, thread_name_prefix="enrichment-online")
    return _ONLINE_WORKER


def allow_automatic_lookups() -> None:
    """The server is starting: forget the shutdown of an earlier one in this process."""
    with _ONLINE_QUEUE_LOCK:
        _ONLINE_STOP.clear()


def shutdown_online_worker() -> None:
    """Cancel queued online enrichment jobs without blocking process shutdown."""
    global _ONLINE_WORKER
    with _ONLINE_QUEUE_LOCK:
        worker = _ONLINE_WORKER
        _ONLINE_WORKER = None
        _ONLINE_STOP.set()
        _PENDING_ONLINE_IDS.clear()
        _PENDING_TAXON_IDS.clear()
        _ASKED_MEANWHILE.clear()
    if worker is not None:
        worker.shutdown(wait=False, cancel_futures=True)


def wait_for_online_worker_idle(timeout: float | None = 30.0) -> None:
    """Block until all currently queued online enrichment jobs finish (for tests)."""
    with _ONLINE_QUEUE_LOCK:
        worker = _ONLINE_WORKER
    if worker is None:
        return
    barrier = worker.submit(lambda: None)
    barrier.result(timeout=timeout)


def _in_order(keys: set[str]) -> tuple[str, ...]:
    return tuple(source.key for source in SOURCES if source.key in keys)


def _strictest(*ages: timedelta | None) -> timedelta | None:
    """The youngest saved article that satisfies everybody; None accepts any age."""
    return min((age for age in ages if age is not None), default=None)


def _take_asked(
    worker: ThreadPoolExecutor, identity_id: UUID, *, done: bool = False
) -> _Asked | None:
    """What was asked for this identity since its job was submitted, or last looked.

    With ``done`` the job ends when nothing is left, in the same step: a request that comes a
    moment later starts a job of its own instead of getting lost.
    """
    with _ONLINE_QUEUE_LOCK:
        if _ONLINE_WORKER is not worker:
            return None
        asked = _ASKED_MEANWHILE.pop(identity_id, None)
        if done and asked is None:
            _PENDING_ONLINE_IDS.discard(identity_id)
        return asked


def _with_dependants(
    limited: tuple[str, ...], only_keys: tuple[str, ...] | None
) -> tuple[str, ...]:
    """Wikipedia and Commons start from the Wikidata item, so they follow its second try."""
    if "wikidata" not in limited:
        return limited
    allowed = only_keys if only_keys is not None else SOURCE_KEYS
    return tuple(key for key in allowed if key in {*limited, "wikipedia", "commons"})


def _run_serialized_online_job(
    worker: ThreadPoolExecutor,
    identity_id: UUID,
    actor: AuthenticatedActor | None,
    wfo: WfoSource,
    wcvp: WcvpSource,
    *,
    settings: Settings | None = None,
    online_transport: httpx.AsyncBaseTransport | None = None,
    request_delay_seconds: float = DEFAULT_REQUEST_DELAY_SECONDS,
    session_factory: SessionFactory = default_background_session,
    scheduled_keys: tuple[str, ...] = (),
    only_keys: tuple[str, ...] | None = None,
    article_max_age: timedelta | None = None,
    articles_only: bool = False,
) -> None:
    """Run one identity; when a service asks to wait, wait and try that source again.

    Waiting here holds the whole queue, which is the point: the next identity would ask the same
    service. A source still limited after the last try keeps its reason and can be run again.
    What is asked for this identity meanwhile joins the job, before it starts or as one more run.
    """
    keys = only_keys
    scheduled = scheduled_keys
    max_age = article_max_age
    asked_at = datetime.now(UTC)
    retries = 0
    try:
        if asked := _take_asked(worker, identity_id):
            keys = None if keys is None else _in_order({*keys, *asked.keys})
            scheduled = _in_order({*scheduled, *asked.keys})
            max_age = _strictest(max_age, asked.max_age)
            articles_only = articles_only and "wikipedia" not in asked.keys
            asked_at = asked_at if asked.max_age is None else datetime.now(UTC)
        while True:
            outcomes = run_online_sources_background(
                identity_id,
                actor,
                wfo,
                wcvp,
                settings=settings,
                online_transport=online_transport,
                request_delay_seconds=request_delay_seconds,
                session_factory=session_factory,
                scheduled_keys=scheduled,
                only_keys=keys,
                article_max_age=max_age,
                asked_at=asked_at,
                articles_only=articles_only,
            )
            limited = tuple(
                key
                for key, result in outcomes.items()
                if key in _WAITING_SOURCES and result.reason_code == "rate_limited"
            )
            due: set[str] = set()
            wait = cooldown_seconds()
            if limited and retries < MAX_RATE_LIMIT_RETRIES and wait <= MAX_RATE_LIMIT_WAIT_SECONDS:
                retries += 1
                if _ONLINE_STOP.wait(wait):
                    break
                due.update(_with_dependants(limited, keys))
            if asked := _take_asked(worker, identity_id, done=not due):
                due.update(asked.keys)
                max_age = _strictest(max_age, asked.max_age)
                articles_only = articles_only and "wikipedia" not in asked.keys
                asked_at = asked_at if asked.max_age is None else datetime.now(UTC)
            if not due:
                break
            keys = scheduled = _in_order(due)
    finally:
        with _ONLINE_QUEUE_LOCK:
            if _ONLINE_WORKER is worker:
                _PENDING_ONLINE_IDS.discard(identity_id)
                _ASKED_MEANWHILE.pop(identity_id, None)


def submit_online_sources_background(
    identity_id: UUID,
    actor: AuthenticatedActor | None,
    wfo: WfoSource,
    wcvp: WcvpSource,
    *,
    settings: Settings | None = None,
    online_transport: httpx.AsyncBaseTransport | None = None,
    request_delay_seconds: float = DEFAULT_REQUEST_DELAY_SECONDS,
    session_factory: SessionFactory = default_background_session,
    scheduled_keys: tuple[str, ...] = (),
    only_keys: tuple[str, ...] | None = None,
    article_max_age: timedelta | None = None,
    automatic: bool = False,
) -> Future[None] | None:
    """Submit one online enrichment run to the process-wide serial worker.

    An ``automatic`` run only saves articles, never joins what the owner asked for, and does not
    start once the server is shutting down.
    """
    with _ONLINE_QUEUE_LOCK:
        if automatic and (_ONLINE_STOP.is_set() or identity_id in _PENDING_ONLINE_IDS):
            return None
        if identity_id in _PENDING_ONLINE_IDS:
            # One job per identity: the one queued or running takes this request over.
            asked = _ASKED_MEANWHILE.setdefault(identity_id, _Asked())
            asked.keys.update(scheduled_keys)
            asked.max_age = _strictest(asked.max_age, article_max_age)
            return None
        _PENDING_ONLINE_IDS.add(identity_id)
        try:
            worker = _get_online_worker_locked()
            return worker.submit(
                _run_serialized_online_job,
                worker,
                identity_id,
                actor,
                wfo,
                wcvp,
                settings=settings,
                online_transport=online_transport,
                request_delay_seconds=request_delay_seconds,
                session_factory=session_factory,
                scheduled_keys=scheduled_keys,
                only_keys=only_keys,
                article_max_age=article_max_age,
                articles_only=automatic,
            )
        except Exception:
            _PENDING_ONLINE_IDS.discard(identity_id)
            raise


def _run_serialized_taxon_job(
    worker: ThreadPoolExecutor,
    wfo_id: str,
    scientific_name: str,
    *,
    settings: Settings | None = None,
    online_transport: httpx.AsyncBaseTransport | None = None,
    request_delay_seconds: float = DEFAULT_REQUEST_DELAY_SECONDS,
    session_factory: SessionFactory = default_background_session,
    article_max_age: timedelta | None = None,
    retry_after: timedelta | None = None,
) -> bool:
    """Fetch one taxon's articles on the shared serial online worker; honour Retry-After."""
    resolved_settings = settings or get_settings()
    retries = 0
    try:
        while True:
            try:
                with session_factory() as background_session:
                    if not online_enrichment_enabled(background_session) or not disabled_keys(
                        background_session
                    ).isdisjoint({"wikipedia", "wikidata"}):
                        return False
                    languages = online_enrichment_languages(background_session)
                    client = OnlineHttpClient(
                        resolved_settings,
                        transport=online_transport,
                        min_request_interval_seconds=request_delay_seconds,
                    )
                    outcome = fetch_taxon_articles(
                        background_session,
                        client,
                        wfo_id,
                        scientific_name,
                        languages,
                        host_interval_seconds=request_delay_seconds * WIKIPEDIA_DELAY_FACTOR,
                        max_age=article_max_age,
                        retry_after=retry_after,
                        manual=False,
                    )
                    if not outcome.rate_limited:
                        return outcome.answered
                    wait = cooldown_seconds()
                    if retries < MAX_RATE_LIMIT_RETRIES and wait <= MAX_RATE_LIMIT_WAIT_SECONDS:
                        retries += 1
                    else:
                        record_taxon_rate_limit(background_session, now=datetime.now(UTC))
                        background_session.commit()
                        return False
            except Exception:
                logger.exception("Background taxon article lookup failed for %s", wfo_id)
                return False
            if _ONLINE_STOP.wait(wait):
                return False
    finally:
        with _ONLINE_QUEUE_LOCK:
            if _ONLINE_WORKER is worker:
                _PENDING_TAXON_IDS.discard(wfo_id)


def submit_taxon_article_background(
    wfo_id: str,
    scientific_name: str,
    *,
    settings: Settings | None = None,
    online_transport: httpx.AsyncBaseTransport | None = None,
    request_delay_seconds: float = DEFAULT_REQUEST_DELAY_SECONDS,
    session_factory: SessionFactory = default_background_session,
    article_max_age: timedelta | None = None,
    retry_after: timedelta | None = None,
) -> Future[bool] | None:
    """Submit one automatic taxon article lookup to the process-wide serial online worker."""
    with _ONLINE_QUEUE_LOCK:
        if _ONLINE_STOP.is_set() or wfo_id in _PENDING_TAXON_IDS:
            return None
        _PENDING_TAXON_IDS.add(wfo_id)
        try:
            worker = _get_online_worker_locked()
            return worker.submit(
                _run_serialized_taxon_job,
                worker,
                wfo_id,
                scientific_name,
                settings=settings,
                online_transport=online_transport,
                request_delay_seconds=request_delay_seconds,
                session_factory=session_factory,
                article_max_age=article_max_age,
                retry_after=retry_after,
            )
        except Exception:
            _PENDING_TAXON_IDS.discard(wfo_id)
            raise


def schedule_online_sources(
    background_tasks: BackgroundTasks | None,
    context: RunContext,
    identity_id: UUID,
    *,
    session_factory: SessionFactory = default_background_session,
    only_keys: tuple[str, ...] | None = None,
    article_max_age: timedelta | None = None,
) -> bool:
    """Schedule online enrichment after the HTTP response on the process-wide serial worker."""
    if background_tasks is None:
        return False
    runnable_keys = runnable_online_source_keys(context.database, identity_id)
    if only_keys is not None:
        allowed = set(only_keys)
        runnable_keys = [key for key in runnable_keys if key in allowed]
    if not runnable_keys:
        return False
    mark_sources_scheduled(context.database, identity_id, runnable_keys)
    context.database.commit()
    background_tasks.add_task(
        submit_online_sources_background,
        identity_id,
        context.actor,
        context.wfo_source,
        context.wcvp_source,
        settings=context.settings,
        online_transport=context.online_transport,
        request_delay_seconds=context.request_delay_seconds,
        session_factory=session_factory,
        scheduled_keys=tuple(runnable_keys),
        only_keys=tuple(runnable_keys) if only_keys is not None else None,
        article_max_age=article_max_age,
    )
    return True


def cascade_after_wfo_link(
    context: RunContext,
    identity_id: UUID,
    *,
    background_tasks: BackgroundTasks | None = None,
    session_factory: SessionFactory = default_background_session,
) -> bool:
    """Run WCVP synchronously and schedule online sources after WFO links (ENRICHMENT-008 Q1)."""
    run_sources(context, identity_id, kinds=("local",), only_keys=("wcvp",))
    return schedule_online_sources(
        background_tasks,
        context,
        identity_id,
        session_factory=session_factory,
    )


def retry_identity_source(
    context: RunContext,
    identity_id: UUID,
    key: str,
    *,
    background_tasks: BackgroundTasks | None = None,
    session_factory: SessionFactory = default_background_session,
) -> IdentitySourcesResponse:
    """Retry a single enrichment source for one identity (ENRICHMENT-008)."""
    source = next((item for item in SOURCES if item.key == key), None)
    if source is None:
        raise SourceNotFoundError(key)

    database = context.database
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None or identity.merged_into_id is not None:
        raise SourceNotFoundError(str(identity_id))

    if key in disabled_keys(database):
        raise SourceRetryBlockedError(
            "enrichment_source_disabled",
            f"Enrichment source '{key}' is disabled in Settings.",
        )

    existing = database.get(EnrichmentSourceState, (identity_id, key))
    if existing is not None and existing.excluded:
        raise SourceRetryBlockedError(
            "enrichment_source_excluded",
            f"Enrichment source '{key}' is excluded for this identity.",
        )

    scheduled = False
    if source.kind == "local":
        outcomes = run_sources(context, identity_id, kinds=("local",), only_keys=(key,))
        wfo_outcome = outcomes.get("wfo") if key == "wfo" else None
        if wfo_outcome is not None and wfo_outcome.status == "linked":
            scheduled = cascade_after_wfo_link(
                context,
                identity_id,
                background_tasks=background_tasks,
                session_factory=session_factory,
            )
        elif (
            wfo_outcome is not None
            and wfo_outcome.status == "not_found"
            and wfo_outcome.reason_code == "wfo_status_unplaced"
        ):
            run_sources(context, identity_id, kinds=("local",), only_keys=("wcvp",))
    else:
        if not online_enrichment_enabled(database):
            record_state(database, identity_id, key, SourceResult("unavailable", "online_disabled"))
            database.commit()
        else:
            # Wikipedia and Commons start from the Wikidata item: without the one of the present
            # name (renamed while the switch was off), look for it first.
            needs_item = key in {"wikipedia", "commons"} and (
                current_wikidata_item(database, identity) is None
            )
            cascade_keys: tuple[str, ...] = (
                ("wikidata", "wikipedia", "commons") if key == "wikidata" or needs_item else (key,)
            )
            scheduled = schedule_online_sources(
                background_tasks,
                context,
                identity_id,
                session_factory=session_factory,
                only_keys=cascade_keys,
                article_max_age=ALWAYS_ASK,
            )
    return identity_sources(context, identity_id, online_pending_override=scheduled)


_DATASET_TO_SOURCE_KEY: dict[str, str] = {
    "wfo": "wfo",
    "wcvp_v16": "wcvp",
}
_UNAVAILABLE_RERUN_REASONS: tuple[str, ...] = ("preparing", "dataset_missing")
_UNAVAILABLE_RERUN_BATCH_SIZE = 100


def rerun_unavailable_for_dataset(
    dataset_key: str,
    session_factory: SessionFactory,
    wfo: WfoSource,
    wcvp: WcvpSource,
    *,
    settings: Settings | None = None,
    online_transport: httpx.AsyncBaseTransport | None = None,
    request_delay_seconds: float = DEFAULT_REQUEST_DELAY_SECONDS,
) -> int:
    """Re-run local sources stuck on preparing/dataset_missing once their dataset is ready.

    Uses a system RunContext (actor=None, user_id=None) so no HTTP request actor is required
    (ENRICHMENT-008 Q2). Returns the number of identities processed.
    """
    source_key = _DATASET_TO_SOURCE_KEY.get(dataset_key)
    if source_key is None:
        return 0

    with session_factory() as database:
        if source_key in disabled_keys(database):
            return 0
        identity_ids = list(
            database.scalars(
                select(EnrichmentSourceState.identity_id)
                .join(BotanicalIdentity, BotanicalIdentity.id == EnrichmentSourceState.identity_id)
                .where(
                    BotanicalIdentity.merged_into_id.is_(None),
                    EnrichmentSourceState.source_key == source_key,
                    EnrichmentSourceState.status == "unavailable",
                    EnrichmentSourceState.reason_code.in_(_UNAVAILABLE_RERUN_REASONS),
                    EnrichmentSourceState.excluded.is_(False),
                )
                .order_by(EnrichmentSourceState.identity_id)
            )
        )
    if not identity_ids:
        return 0

    processed = 0
    for start in range(0, len(identity_ids), _UNAVAILABLE_RERUN_BATCH_SIZE):
        batch = identity_ids[start : start + _UNAVAILABLE_RERUN_BATCH_SIZE]
        with session_factory() as database:
            preloaded_synonyms = (
                preload_synonyms_for_identities(database, batch, wcvp)
                if source_key == "wcvp"
                else None
            )
            bg_context = RunContext(
                database=database,
                actor=None,
                wfo_source=wfo,
                wcvp_source=wcvp,
                settings=settings,
                online_transport=online_transport,
                request_delay_seconds=request_delay_seconds,
                preloaded_wcvp_synonyms=preloaded_synonyms,
            )
            for identity_id in batch:
                try:
                    outcomes = run_sources(
                        bg_context, identity_id, kinds=("local",), only_keys=(source_key,)
                    )
                    wfo_outcome = outcomes.get("wfo") if source_key == "wfo" else None
                    if wfo_outcome is not None and wfo_outcome.status == "linked":
                        run_sources(bg_context, identity_id, kinds=("local",), only_keys=("wcvp",))
                        runnable_online = runnable_online_source_keys(database, identity_id)
                        if runnable_online:
                            mark_sources_scheduled(database, identity_id, runnable_online)
                            database.commit()
                            submit_online_sources_background(
                                identity_id,
                                None,
                                wfo,
                                wcvp,
                                settings=settings,
                                online_transport=online_transport,
                                request_delay_seconds=request_delay_seconds,
                                session_factory=session_factory,
                                scheduled_keys=tuple(runnable_online),
                            )
                    elif (
                        wfo_outcome is not None
                        and wfo_outcome.status == "not_found"
                        and wfo_outcome.reason_code == "wfo_status_unplaced"
                    ):
                        run_sources(bg_context, identity_id, kinds=("local",), only_keys=("wcvp",))
                    processed += 1
                except Exception:
                    database.rollback()
                    logger.exception(
                        "Dataset-ready re-run of %s failed for identity %s",
                        source_key,
                        identity_id,
                    )
    if processed:
        logger.info(
            "Re-ran %s enrichment for %d identities after %s became ready",
            source_key,
            processed,
            dataset_key,
        )
    return processed


def schedule_unavailable_dataset_rerun(
    dataset_key: str,
    session_factory: SessionFactory,
    wfo: WfoSource,
    wcvp: WcvpSource,
    *,
    settings: Settings | None = None,
    online_transport: httpx.AsyncBaseTransport | None = None,
    request_delay_seconds: float = DEFAULT_REQUEST_DELAY_SECONDS,
) -> Future[int] | None:
    """Queue a dataset-ready unavailable re-run on the process-wide serial enrichment worker."""
    if dataset_key not in _DATASET_TO_SOURCE_KEY:
        return None
    with _ONLINE_QUEUE_LOCK:
        worker = _get_online_worker_locked()
        return worker.submit(
            rerun_unavailable_for_dataset,
            dataset_key,
            session_factory,
            wfo,
            wcvp,
            settings=settings,
            online_transport=online_transport,
            request_delay_seconds=request_delay_seconds,
        )


def _strip_scheduled_marker(details: dict[str, object]) -> dict[str, object]:
    if SCHEDULED_AT_KEY not in details:
        return details
    return {key: value for key, value in details.items() if key != SCHEDULED_AT_KEY}


def accept_commons_photo_suggestion(
    database: Session,
    storage: AttachmentStorage,
    identity_id: UUID,
) -> UUID:
    identity = database.scalar(
        select(BotanicalIdentity).where(BotanicalIdentity.id == identity_id).with_for_update()
    )
    if identity is None or identity.merged_into_id is not None:
        raise SourceNotFoundError(str(identity_id))
    if get_identity_cover(database, identity_id) is not None:
        raise PhotoSuggestionConflictError(
            "This botanical identity already has a cover photo. Remove it before adding a "
            "suggested photo."
        )
    state = database.get(EnrichmentSourceState, (identity_id, "commons"))
    if (
        state is None
        or state.status != "needs_review"
        or state.reason_code != "photo_suggestion"
        or not isinstance(state.details, dict)
    ):
        raise PhotoSuggestionConflictError("No photo suggestion is waiting for this identity.")
    try:
        suggestion = PhotoSuggestion.model_validate(_strip_scheduled_marker(state.details))
    except ValidationError as error:
        raise PhotoSuggestionConflictError("The stored photo suggestion is incomplete.") from error

    cover = set_external_identity_cover(
        database,
        storage,
        identity_id,
        ExternalCoverWrite(
            image_url=suggestion.image_url,
            source_url=suggestion.file_page_url,
            attribution=suggestion.attribution,
            licence_label=suggestion.licence_label,
            licence_url=suggestion.licence_url,
            privacy_acknowledged=True,
        ),
    )
    assert cover.media_asset_id is not None
    record_state(
        database,
        identity_id,
        "commons",
        SourceResult(
            "linked",
            "photo_added",
            details={"media_asset_id": str(cover.media_asset_id)},
        ),
    )
    database.commit()
    return cover.media_asset_id


def dismiss_commons_photo_suggestion(database: Session, identity_id: UUID) -> None:
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None or identity.merged_into_id is not None:
        raise SourceNotFoundError(str(identity_id))
    existing = database.get(EnrichmentSourceState, (identity_id, "commons"))
    dismissed_details: dict[str, object] | None = None
    if existing is not None and isinstance(existing.details, dict):
        file_title = existing.details.get("file_title")
        if isinstance(file_title, str) and file_title.strip():
            dismissed_details = {"file_title": file_title.strip()}
    values: dict[str, object] = {
        "status": None,
        "reason_code": "photo_dismissed",
        "reason": None,
        "details": dismissed_details,
        "checked_at": datetime.now(UTC),
    }
    database.execute(
        insert(EnrichmentSourceState)
        .values(identity_id=identity_id, source_key="commons", **values)
        .on_conflict_do_update(
            index_elements=[EnrichmentSourceState.identity_id, EnrichmentSourceState.source_key],
            set_=values,
        )
    )
    database.commit()


def _photo_suggestion(state: EnrichmentSourceState | None) -> PhotoSuggestion | None:
    if (
        state is None
        or state.source_key != "commons"
        or state.status != "needs_review"
        or state.reason_code != "photo_suggestion"
        or not isinstance(state.details, dict)
    ):
        return None
    try:
        return PhotoSuggestion.model_validate(_strip_scheduled_marker(state.details))
    except ValidationError:
        return None


def _media_asset_id(state: EnrichmentSourceState | None) -> UUID | None:
    if (
        state is None
        or state.source_key != "commons"
        or state.status != "linked"
        or not isinstance(state.details, dict)
    ):
        return None
    raw = state.details.get("media_asset_id")
    if not isinstance(raw, str):
        return None
    try:
        return UUID(raw)
    except ValueError:
        return None


def _current_range_gap(
    context: RunContext, identity_id: UUID, stored: str | None
) -> tuple[str | None, str | None]:
    try:
        gap = range_gap(context.database, identity_id, context.wcvp())
    except WcvpUnavailable:
        return "native_range_unplaced", stored
    return gap or (None, None)


def _range_accepted(
    context: RunContext, identity_id: UUID, state: EnrichmentSourceState | None
) -> bool:
    if ACCEPTED_AREAS_KEY not in (getattr(state, "details", None) or {}):
        return False
    try:
        return empty_on_purpose(context.database, identity_id, context.wcvp())
    except WcvpUnavailable:
        return False


def identity_sources(
    context: RunContext,
    identity_id: UUID,
    *,
    online_pending_override: bool = False,
) -> IdentitySourcesResponse:
    database = context.database
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None or identity.merged_into_id is not None:
        raise SourceNotFoundError(str(identity_id))
    states = {
        row.source_key: row
        for row in database.scalars(
            select(EnrichmentSourceState).where(EnrichmentSourceState.identity_id == identity_id)
        )
    }
    now = datetime.now(UTC)
    wcvp_state = states.get("wcvp")
    wcvp_linked_active = bool(
        wcvp_state is not None and wcvp_state.status == "linked" and not wcvp_state.excluded
    )
    disabled = disabled_keys(database)
    source_items = []
    for setting in source_settings(context):
        state = states.get(setting.key)
        reason_code = state.reason_code if state else None
        reason = state.reason if state else None
        if reason_code == "native_range_unplaced" and setting.availability == "ready":
            # The owner may have recorded the missing countries since the last refresh.
            reason_code, reason = _current_range_gap(context, identity_id, reason)
        elif (
            setting.key == "wfo"
            and state is not None
            and state.status == "not_found"
            and reason_code == "wfo_status_unplaced"
        ):
            reason = wfo_unplaced_reason(wcvp_linked_active, wcvp_enabled="wcvp" not in disabled)
        excluded = bool(state and state.excluded)
        pending = (
            setting.kind == "online"
            and setting.enabled
            and not excluded
            and setting.availability == "ready"
            and is_scheduled_pending(state, now=now)
        )
        source_items.append(
            IdentitySourceState(
                **setting.model_dump(),
                excluded=excluded,
                pending=pending,
                status=state.status if state else None,
                reason_code=reason_code,
                reason=reason,
                checked_at=state.checked_at if state else None,
                photo_suggestion=_photo_suggestion(state),
                media_asset_id=_media_asset_id(state),
                range_accepted=setting.availability == "ready"
                and _range_accepted(context, identity_id, state),
            )
        )
    online_pending = online_pending_override or any(item.pending for item in source_items)
    return IdentitySourcesResponse(
        identity_id=identity_id,
        species_level=identity.cultivar_name is not None,
        online_pending=online_pending,
        sources=source_items,
    )


def _validate_source_filter(source: str | None) -> str | None:
    if source is None:
        return None
    if source not in SOURCE_KEYS:
        raise InvalidSourceError(source)
    return source


def _parse_iso_datetime(value: object) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            return None
        return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)
    return None


def _is_scheduled_at_pending(raw: object, *, now: datetime) -> bool:
    scheduled_at = _parse_iso_datetime(raw)
    if scheduled_at is None:
        return False
    return (now - scheduled_at).total_seconds() <= SCHEDULED_PENDING_TTL_SECONDS


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _active_source_keys(disabled: set[str], online_on: bool) -> list[str]:
    return [
        source.key
        for source in SOURCES
        if source.key not in disabled and (source.kind == "local" or online_on)
    ]


def _cell_from_raw(
    raw: dict[str, object] | None,
    *,
    is_online: bool,
    enabled: bool,
    online_on: bool,
    now: datetime,
) -> EnrichmentSourceCell:
    if raw is None:
        return EnrichmentSourceCell(status="never_checked")
    excluded = bool(raw.get("excluded", False))
    raw_status = raw.get("status")
    reason_code = raw.get("reason_code") if isinstance(raw.get("reason_code"), str) else None
    reason = raw.get("reason") if isinstance(raw.get("reason"), str) else None
    checked_at = _parse_iso_datetime(raw.get("checked_at"))
    cell_status: EnrichmentCellStatus
    if isinstance(raw_status, str) and raw_status in {
        "linked",
        "not_found",
        "needs_review",
        "unavailable",
        "failed",
    }:
        cell_status = cast(EnrichmentCellStatus, raw_status)
    elif reason_code == "photo_dismissed":
        cell_status = "dismissed"
    else:
        cell_status = "never_checked"
    pending = (
        is_online
        and online_on
        and enabled
        and not excluded
        and _is_scheduled_at_pending(raw.get("scheduled_at"), now=now)
    )
    return EnrichmentSourceCell(
        status=cell_status,
        reason_code=reason_code,
        reason=reason,
        excluded=excluded,
        pending=pending,
        checked_at=checked_at,
    )


def list_enrichment_identities(
    database: Session,
    *,
    source: str | None = None,
    status: EnrichmentFilterStatus | None = None,
    q: str | None = None,
    sort: EnrichmentSort = "name",
) -> list[EnrichmentIdentityRow]:
    """List active botanical identities with their per-source enrichment states in one query."""
    source_filter = _validate_source_filter(source)
    settings_row = database.get(ApplicationSettings, 1)
    disabled = set(settings_row.disabled_enrichment_sources) if settings_row is not None else set()
    online_on = bool(settings_row.online_enrichment_enabled) if settings_row is not None else False

    last_checked_expr = func.max(EnrichmentSourceState.checked_at)
    states_agg = func.jsonb_agg(
        func.jsonb_build_object(
            "source_key",
            EnrichmentSourceState.source_key,
            "status",
            EnrichmentSourceState.status,
            "reason_code",
            EnrichmentSourceState.reason_code,
            "reason",
            EnrichmentSourceState.reason,
            "excluded",
            EnrichmentSourceState.excluded,
            "checked_at",
            EnrichmentSourceState.checked_at,
            "scheduled_at",
            EnrichmentSourceState.details[SCHEDULED_AT_KEY].astext,
        )
    ).filter(EnrichmentSourceState.source_key.is_not(None))

    statement = (
        select(
            BotanicalIdentity.id,
            BotanicalIdentity.scientific_name,
            BotanicalIdentity.cultivar_name,
            BotanicalIdentity.created_at,
            last_checked_expr.label("last_checked_at"),
            states_agg.label("states_json"),
        )
        .select_from(BotanicalIdentity)
        .outerjoin(
            EnrichmentSourceState,
            EnrichmentSourceState.identity_id == BotanicalIdentity.id,
        )
        .where(BotanicalIdentity.merged_into_id.is_(None))
        .group_by(
            BotanicalIdentity.id,
            BotanicalIdentity.scientific_name,
            BotanicalIdentity.cultivar_name,
            BotanicalIdentity.created_at,
        )
    )

    query_text = (q or "").strip()
    if query_text:
        pattern = f"%{_escape_like(query_text)}%"
        statement = statement.where(
            or_(
                BotanicalIdentity.scientific_name.ilike(pattern, escape="\\"),
                BotanicalIdentity.cultivar_name.ilike(pattern, escape="\\"),
                BotanicalIdentity.cultivar_group.ilike(pattern, escape="\\"),
                BotanicalIdentity.trade_name.ilike(pattern, escape="\\"),
                BotanicalIdentity.common_name.ilike(pattern, escape="\\"),
                exists(
                    select(1).where(
                        BotanicalIdentityCommonName.botanical_identity_id == BotanicalIdentity.id,
                        BotanicalIdentityCommonName.name.ilike(pattern, escape="\\"),
                    )
                ),
                exists(
                    select(1).where(
                        BotanicalIdentityName.botanical_identity_id == BotanicalIdentity.id,
                        or_(
                            BotanicalIdentityName.status_kind != "source_synonym",
                            active_wcvp_synonym_sql_clause(),
                        ),
                        or_(
                            BotanicalIdentityName.scientific_name.ilike(pattern, escape="\\"),
                            BotanicalIdentityName.cultivar_name.ilike(pattern, escape="\\"),
                        ),
                    )
                ),
            )
        )

    if status is not None:
        state_filter = aliased(EnrichmentSourceState)
        if status == "excluded":
            predicates = [
                state_filter.identity_id == BotanicalIdentity.id,
                state_filter.excluded.is_(True),
            ]
            if source_filter is not None:
                predicates.append(state_filter.source_key == source_filter)
            statement = statement.where(
                exists(select(1).where(*predicates).correlate(BotanicalIdentity))
            )
        elif status == "never_checked":
            if source_filter is not None:
                target_keys = [source_filter]
            else:
                target_keys = _active_source_keys(disabled, online_on) or [
                    item.key for item in SOURCES
                ]
            never_checked_clauses = [
                ~exists(
                    select(1)
                    .where(
                        state_filter.identity_id == BotanicalIdentity.id,
                        state_filter.source_key == key,
                        or_(
                            state_filter.excluded.is_(True),
                            state_filter.status.is_not(None),
                            state_filter.reason_code == "photo_dismissed",
                        ),
                    )
                    .correlate(BotanicalIdentity)
                )
                for key in target_keys
            ]
            statement = statement.where(or_(*never_checked_clauses))
        else:
            predicates = [
                state_filter.identity_id == BotanicalIdentity.id,
                state_filter.excluded.is_(False),
                state_filter.status == status,
            ]
            if source_filter is not None:
                predicates.append(state_filter.source_key == source_filter)
            statement = statement.where(
                exists(select(1).where(*predicates).correlate(BotanicalIdentity))
            )

    if sort == "name_desc":
        statement = statement.order_by(
            func.lower(BotanicalIdentity.scientific_name).desc(),
            func.lower(BotanicalIdentity.cultivar_name).desc().nulls_last(),
            BotanicalIdentity.id.desc(),
        )
    elif sort == "last_checked":
        statement = statement.order_by(
            last_checked_expr.desc().nulls_last(),
            func.lower(BotanicalIdentity.scientific_name).asc(),
            func.lower(BotanicalIdentity.cultivar_name).asc().nulls_first(),
            BotanicalIdentity.id.asc(),
        )
    elif sort == "last_checked_asc":
        statement = statement.order_by(
            last_checked_expr.asc().nulls_first(),
            func.lower(BotanicalIdentity.scientific_name).asc(),
            func.lower(BotanicalIdentity.cultivar_name).asc().nulls_first(),
            BotanicalIdentity.id.asc(),
        )
    else:
        statement = statement.order_by(
            func.lower(BotanicalIdentity.scientific_name).asc(),
            func.lower(BotanicalIdentity.cultivar_name).asc().nulls_first(),
            BotanicalIdentity.id.asc(),
        )

    now = datetime.now(UTC)
    raw_rows = database.execute(statement).all()
    rows: list[EnrichmentIdentityRow] = []
    for (
        identity_id,
        scientific_name,
        cultivar_name,
        created_at,
        last_checked_at,
        states_raw,
    ) in raw_rows:
        by_key: dict[str, dict[str, object]] = {}
        if isinstance(states_raw, list):
            for entry in states_raw:
                if isinstance(entry, dict) and isinstance(entry.get("source_key"), str):
                    by_key[cast(str, entry["source_key"])] = entry
        cells = {
            registered.key: _cell_from_raw(
                by_key.get(registered.key),
                is_online=registered.kind == "online",
                enabled=registered.key not in disabled,
                online_on=online_on,
                now=now,
            )
            for registered in SOURCES
        }
        wfo_cell = cells.get("wfo")
        wcvp_cell = cells.get("wcvp")
        if (
            wfo_cell is not None
            and wfo_cell.status == "not_found"
            and wfo_cell.reason_code == "wfo_status_unplaced"
        ):
            wcvp_linked_active = bool(
                wcvp_cell is not None and wcvp_cell.status == "linked" and not wcvp_cell.excluded
            )
            cells["wfo"] = wfo_cell.model_copy(
                update={
                    "reason": wfo_unplaced_reason(
                        wcvp_linked_active, wcvp_enabled="wcvp" not in disabled
                    )
                }
            )
        rows.append(
            EnrichmentIdentityRow(
                id=identity_id,
                display_label=format_identity_display_label(scientific_name, cultivar_name),
                scientific_name=scientific_name,
                created_at=created_at,
                last_checked_at=last_checked_at,
                sources=cells,
            )
        )
    return rows


def _classify_identity_outcome(
    local_statuses: dict[str, SourceStatus],
    *,
    online_scheduled: bool,
) -> BulkIdentityOutcome:
    values = set(local_statuses.values())
    if "failed" in values:
        return "failed"
    if "needs_review" in values:
        return "needs_review"
    if "linked" in values:
        return "linked"
    if "unavailable" in values:
        return "unavailable"
    if "not_found" in values:
        return "not_found"
    if online_scheduled:
        return "scheduled"
    return "skipped"


def run_bulk_enrichment(
    context: RunContext,
    identity_ids: Sequence[UUID],
    *,
    background_tasks: BackgroundTasks | None = None,
    session_factory: SessionFactory = default_background_session,
) -> BulkEnrichmentRunResponse:
    """Run active local sources and schedule online sources for up to 100 identities."""
    unique_ids: list[UUID] = []
    seen: set[UUID] = set()
    for identity_id in identity_ids:
        if identity_id not in seen:
            seen.add(identity_id)
            unique_ids.append(identity_id)

    database = context.database
    disabled = disabled_keys(database)
    online_on = online_enrichment_enabled(database)
    enabled_local = [s.key for s in SOURCES if s.kind == "local" and s.key not in disabled]
    enabled_online = [
        s.key for s in SOURCES if s.kind == "online" and online_on and s.key not in disabled
    ]
    enabled_all = enabled_local + enabled_online

    if "wcvp" in enabled_local and context.preloaded_wcvp_synonyms is None and unique_ids:
        context.preloaded_wcvp_synonyms = preload_synonyms_for_identities(
            database, unique_ids, context.wcvp_source
        )

    counts: dict[str, int] = {
        "linked": 0,
        "needs_review": 0,
        "not_found": 0,
        "unavailable": 0,
        "failed": 0,
        "skipped": 0,
        "online_scheduled": 0,
    }
    results: list[BulkEnrichmentIdentityResult] = []

    for identity_id in unique_ids:
        try:
            identity = database.get(BotanicalIdentity, identity_id)
            if identity is None:
                counts["skipped"] += 1
                results.append(
                    BulkEnrichmentIdentityResult(
                        identity_id=identity_id,
                        outcome="skipped",
                        skip_reason="missing",
                    )
                )
                continue
            if identity.merged_into_id is not None:
                counts["skipped"] += 1
                results.append(
                    BulkEnrichmentIdentityResult(
                        identity_id=identity_id,
                        outcome="skipped",
                        skip_reason="merged",
                    )
                )
                continue
            if not enabled_all:
                counts["skipped"] += 1
                results.append(
                    BulkEnrichmentIdentityResult(
                        identity_id=identity_id,
                        outcome="skipped",
                        skip_reason="no_active_sources",
                    )
                )
                continue

            excluded = set(
                database.scalars(
                    select(EnrichmentSourceState.source_key).where(
                        EnrichmentSourceState.identity_id == identity_id,
                        EnrichmentSourceState.excluded.is_(True),
                    )
                )
            )
            runnable_local = [key for key in enabled_local if key not in excluded]
            runnable_online = [key for key in enabled_online if key not in excluded]

            if not runnable_local and not runnable_online:
                counts["skipped"] += 1
                results.append(
                    BulkEnrichmentIdentityResult(
                        identity_id=identity_id,
                        outcome="skipped",
                        skip_reason="excluded",
                    )
                )
                continue

            if runnable_local:
                run_sources(context, identity_id, kinds=("local",))

            online_scheduled = False
            if runnable_online:
                online_scheduled = schedule_online_sources(
                    background_tasks,
                    context,
                    identity_id,
                    session_factory=session_factory,
                    article_max_age=RECENT,
                )

            local_statuses: dict[str, SourceStatus] = {}
            if runnable_local:
                rows = database.scalars(
                    select(EnrichmentSourceState).where(
                        EnrichmentSourceState.identity_id == identity_id,
                        EnrichmentSourceState.source_key.in_(runnable_local),
                    )
                )
                for row in rows:
                    if row.status is not None:
                        local_statuses[row.source_key] = cast(SourceStatus, row.status)

            outcome = _classify_identity_outcome(local_statuses, online_scheduled=online_scheduled)
            if outcome in counts:
                counts[outcome] += 1
            if online_scheduled:
                counts["online_scheduled"] += 1
            results.append(
                BulkEnrichmentIdentityResult(
                    identity_id=identity_id,
                    outcome=outcome,
                    online_scheduled=online_scheduled,
                    sources=local_statuses,
                )
            )
        except Exception:
            database.rollback()
            logger.exception("Bulk enrichment failed for identity %s", identity_id)
            counts["failed"] += 1
            results.append(
                BulkEnrichmentIdentityResult(
                    identity_id=identity_id,
                    outcome="failed",
                )
            )

    return BulkEnrichmentRunResponse(
        requested=len(unique_ids),
        linked=counts["linked"],
        needs_review=counts["needs_review"],
        not_found=counts["not_found"],
        unavailable=counts["unavailable"],
        failed=counts["failed"],
        skipped=counts["skipped"],
        online_scheduled=counts["online_scheduled"],
        results=results,
    )


def list_enrichment_review(
    database: Session,
    *,
    source: str | None = None,
) -> list[EnrichmentReviewItem]:
    """List every active non-excluded needs_review state with identity and Commons metadata."""
    source_filter = _validate_source_filter(source)
    statement = (
        select(EnrichmentSourceState, BotanicalIdentity)
        .join(BotanicalIdentity, BotanicalIdentity.id == EnrichmentSourceState.identity_id)
        .where(
            BotanicalIdentity.merged_into_id.is_(None),
            EnrichmentSourceState.status == "needs_review",
            EnrichmentSourceState.excluded.is_(False),
        )
        .order_by(
            EnrichmentSourceState.checked_at.desc().nulls_last(),
            func.lower(BotanicalIdentity.scientific_name).asc(),
            EnrichmentSourceState.source_key.asc(),
            BotanicalIdentity.id.asc(),
        )
    )
    if source_filter is not None:
        statement = statement.where(EnrichmentSourceState.source_key == source_filter)

    items: list[EnrichmentReviewItem] = []
    for state, identity in database.execute(statement).all():
        items.append(
            EnrichmentReviewItem(
                id=uuid5(identity.id, state.source_key),
                identity_id=identity.id,
                display_label=format_identity_display_label(
                    identity.scientific_name, identity.cultivar_name
                ),
                scientific_name=identity.scientific_name,
                source_key=state.source_key,
                reason_code=state.reason_code,
                reason=state.reason,
                checked_at=state.checked_at,
                photo_suggestion=_photo_suggestion(state),
            )
        )
    return items
