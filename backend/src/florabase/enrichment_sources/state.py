"""Stored source outcomes and switches, kept free of source imports (no import cycles)."""

from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.application_settings.model import ApplicationSettings
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.schemas import SourceStatus


@dataclass(frozen=True, slots=True)
class SourceResult:
    status: SourceStatus
    reason_code: str | None = None
    reason: str | None = None


def disabled_keys(database: Session) -> set[str]:
    row = database.get(ApplicationSettings, 1)
    return set(row.disabled_enrichment_sources) if row is not None else set()


def record_state(database: Session, identity_id: UUID, key: str, result: SourceResult) -> None:
    values = {
        "status": result.status,
        "reason_code": result.reason_code,
        "reason": result.reason,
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
