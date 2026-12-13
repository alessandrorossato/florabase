"""Stored source outcomes and switches, kept free of source imports (no import cycles)."""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.application_settings.model import ApplicationSettings
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.schemas import SourceStatus

DEFAULT_ONLINE_LANGUAGES: tuple[str, ...] = ("en",)


@dataclass(frozen=True, slots=True)
class SourceResult:
    status: SourceStatus
    reason_code: str | None = None
    reason: str | None = None
    details: dict[str, object] | None = None


def disabled_keys(database: Session) -> set[str]:
    row = database.get(ApplicationSettings, 1)
    return set(row.disabled_enrichment_sources) if row is not None else set()


def online_enrichment_enabled(database: Session) -> bool:
    row = database.get(ApplicationSettings, 1)
    return bool(row.online_enrichment_enabled) if row is not None else False


def online_enrichment_languages(database: Session) -> list[str]:
    row = database.get(ApplicationSettings, 1)
    if row is not None and row.online_enrichment_languages:
        return list(row.online_enrichment_languages)
    return list(DEFAULT_ONLINE_LANGUAGES)


def online_enrichment_prompt_needed(database: Session) -> bool:
    row = database.get(ApplicationSettings, 1)
    return row is None or row.online_enrichment_prompted_at is None


def record_state(database: Session, identity_id: UUID, key: str, result: SourceResult) -> None:
    values: dict[str, object] = {
        "status": result.status,
        "reason_code": result.reason_code,
        "reason": result.reason,
        "details": result.details,
        "checked_at": datetime.now(UTC),
    }
    database.execute(
        insert(EnrichmentSourceState)
        .values(identity_id=identity_id, source_key=key, **values)
        .on_conflict_do_update(
            index_elements=[EnrichmentSourceState.identity_id, EnrichmentSourceState.source_key],
            set_=values,
        )
    )
