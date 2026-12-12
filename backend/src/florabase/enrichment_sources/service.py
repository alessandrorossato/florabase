"""Run every active source for an identity and remember the outcome (ENRICHMENT-005)."""

import logging
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.application_settings.model import ApplicationSettings
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.registry import SOURCE_KEYS, SOURCES, RunContext
from florabase.enrichment_sources.schemas import (
    IdentitySourcesResponse,
    IdentitySourceState,
    SourceSetting,
)
from florabase.enrichment_sources.state import SourceResult, disabled_keys, record_state

logger = logging.getLogger(__name__)


class SourceNotFoundError(Exception):
    pass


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


def run_sources(context: RunContext, identity_id: UUID) -> None:
    """Run enabled, non-excluded sources in registry order, one commit per source.

    Sources only fill empty values and only link deterministic matches; everything else is
    stored as needs_review with its reason. A failing source never stops the next one.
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
        if source.key in disabled or source.key in excluded:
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


def identity_sources(context: RunContext, identity_id: UUID) -> IdentitySourcesResponse:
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
    return IdentitySourcesResponse(
        identity_id=identity_id,
        species_level=identity.cultivar_name is not None,
        sources=[
            IdentitySourceState(
                **setting.model_dump(),
                excluded=bool(state and state.excluded),
                status=state.status if state else None,
                reason_code=state.reason_code if state else None,
                reason=state.reason if state else None,
                checked_at=state.checked_at if state else None,
            )
            for setting in source_settings(context)
            for state in [states.get(setting.key)]
        ],
    )
