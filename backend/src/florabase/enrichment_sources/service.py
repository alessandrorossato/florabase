"""Run every active source for an identity and remember the outcome (ENRICHMENT-005/006)."""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from datetime import UTC, datetime
from uuid import UUID

import httpx
from fastapi import BackgroundTasks
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.application_settings.model import ApplicationSettings
from florabase.attachments.storage import AttachmentStorage
from florabase.auth.dependencies import AuthenticatedActor
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.collection_photos.schemas import ExternalCoverWrite
from florabase.collection_photos.service import get_identity_cover, set_external_identity_cover
from florabase.core.config import Settings
from florabase.db.session import get_engine
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.online_client import DEFAULT_REQUEST_DELAY_SECONDS
from florabase.enrichment_sources.registry import SOURCE_KEYS, SOURCES, RunContext
from florabase.enrichment_sources.schemas import (
    IdentitySourcesResponse,
    IdentitySourceState,
    OnlineEnrichmentSettings,
    OnlineEnrichmentSettingsWrite,
    PhotoSuggestion,
    SourceKind,
    SourceSetting,
)
from florabase.enrichment_sources.state import (
    DEFAULT_ONLINE_LANGUAGES,
    SCHEDULED_AT_KEY,
    SourceResult,
    clear_scheduled_markers,
    disabled_keys,
    is_scheduled_pending,
    mark_sources_scheduled,
    online_enrichment_enabled,
    record_state,
)
from florabase.native_range_enrichment.source import WcvpSource
from florabase.taxonomy.source import WfoSource

logger = logging.getLogger(__name__)

SessionFactory = Callable[[], AbstractContextManager[Session]]


class SourceNotFoundError(Exception):
    pass


class PhotoSuggestionConflictError(Exception):
    pass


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
) -> None:
    """Run enabled, non-excluded sources of the requested kinds in registry order.

    Sources only fill empty values and only link deterministic matches; everything else is
    stored as needs_review with its reason. One commit per source; a failing source never stops
    the next one.
    """
    database = context.database
    disabled = disabled_keys(database)
    excluded = set(
        database.scalars(
            select(EnrichmentSourceState.source_key).where(
                EnrichmentSourceState.identity_id == identity_id,
                EnrichmentSourceState.excluded.is_(True),
            )
        )
    )
    for source in SOURCES:
        if source.kind not in kinds or source.key in disabled or source.key in excluded:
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


def run_online_sources_background(
    identity_id: UUID,
    actor: AuthenticatedActor,
    wfo: WfoSource,
    wcvp: WcvpSource,
    *,
    settings: Settings | None = None,
    online_transport: httpx.AsyncBaseTransport | None = None,
    request_delay_seconds: float = DEFAULT_REQUEST_DELAY_SECONDS,
    session_factory: SessionFactory = default_background_session,
    scheduled_keys: tuple[str, ...] = (),
) -> None:
    """Execute online enrichment in a background task with its own independent DB session."""
    keys_to_clear = scheduled_keys or tuple(
        source.key for source in SOURCES if source.kind == "online"
    )
    try:
        with session_factory() as background_session:
            try:
                bg_context = RunContext(
                    database=background_session,
                    actor=actor,
                    wfo_source=wfo,
                    wcvp_source=wcvp,
                    settings=settings,
                    online_transport=online_transport,
                    request_delay_seconds=request_delay_seconds,
                )
                run_sources(bg_context, identity_id, kinds=("online",))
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


def schedule_online_sources(
    background_tasks: BackgroundTasks | None,
    context: RunContext,
    identity_id: UUID,
    *,
    session_factory: SessionFactory = default_background_session,
) -> bool:
    """Schedule online enrichment after the HTTP response when the owner switch is on."""
    if background_tasks is None:
        return False
    runnable_keys = runnable_online_source_keys(context.database, identity_id)
    if not runnable_keys:
        return False
    mark_sources_scheduled(context.database, identity_id, runnable_keys)
    context.database.commit()
    background_tasks.add_task(
        run_online_sources_background,
        identity_id,
        context.actor,
        context.wfo_source,
        context.wcvp_source,
        settings=context.settings,
        online_transport=context.online_transport,
        request_delay_seconds=context.request_delay_seconds,
        session_factory=session_factory,
        scheduled_keys=tuple(runnable_keys),
    )
    return True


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
    source_items = []
    for setting in source_settings(context):
        state = states.get(setting.key)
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
                reason_code=state.reason_code if state else None,
                reason=state.reason if state else None,
                checked_at=state.checked_at if state else None,
                photo_suggestion=_photo_suggestion(state),
                media_asset_id=_media_asset_id(state),
            )
        )
    online_pending = online_pending_override or any(item.pending for item in source_items)
    return IdentitySourcesResponse(
        identity_id=identity_id,
        species_level=identity.cultivar_name is not None,
        online_pending=online_pending,
        sources=source_items,
    )
