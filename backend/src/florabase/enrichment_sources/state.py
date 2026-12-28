"""Stored source outcomes and switches, kept free of source imports (no import cycles)."""

import re
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from florabase.application_settings.model import ApplicationSettings
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.reasons import normalize_reason_code
from florabase.enrichment_sources.schemas import SourceStatus

DEFAULT_ONLINE_LANGUAGES: tuple[str, ...] = ("en",)
SCHEDULED_AT_KEY = "scheduled_at"
# Owner decisions about WCVP areas; they live beside the outcome and outlast every new one.
ACCEPTED_AREAS_KEY = "accepted_areas"
# Kew WCVP introduced countries & unplaced areas; lives beside accepted_areas and outlasts
# status/schedule updates.
INTRODUCED_RANGES_KEY = "introduced_ranges"
SCHEDULED_PENDING_TTL_SECONDS = 300
WIKIDATA_ITEM_RE = re.compile(r"^Q[1-9][0-9]*$")
KEW_NAME_CHANGED_REASON = (
    "The botanical name has changed since Kew was linked. Review the link again."
)
WFO_UNPLACED_KEW_USED_REASON = (
    "World Flora Online has not decided yet if this name is accepted. "
    "Florabase uses Kew's data instead."
)
WFO_UNPLACED_NO_LINK_REASON = (
    "World Flora Online has not decided yet if this name is accepted, so there is nothing to link."
)


def wfo_unplaced_reason(wcvp_linked: bool, *, wcvp_enabled: bool) -> str:
    """Dynamic explanation for an unplaced WFO name based on whether Kew is currently linked."""
    return (
        WFO_UNPLACED_KEW_USED_REASON
        if wcvp_linked and wcvp_enabled
        else WFO_UNPLACED_NO_LINK_REASON
    )


@dataclass(frozen=True, slots=True)
class SourceResult:
    status: SourceStatus | None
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


def current_wikidata_item(
    database: Session, identity: BotanicalIdentity
) -> dict[str, object] | None:
    """The Wikidata item found for the identity's present name.

    An item found for an earlier name, or before the name was recorded, counts as missing.
    """
    return wikidata_item(database.get(EnrichmentSourceState, (identity.id, "wikidata")), identity)


def wikidata_item(
    row: EnrichmentSourceState | None, identity: BotanicalIdentity
) -> dict[str, object] | None:
    """``current_wikidata_item`` from the source's stored outcome."""
    if row is None or not isinstance(row.details, dict):
        return None
    if row.details.get("scientific_name") != identity.scientific_name:
        return None
    qid = row.details.get("qid")
    if not isinstance(qid, str) or not WIKIDATA_ITEM_RE.match(qid):
        return None
    return row.details


def item_articles(item: dict[str, object] | None) -> dict[str, str]:
    """Wikipedia titles per language of a stored Wikidata item."""
    sitelinks = item.get("sitelinks") if item is not None else None
    if not isinstance(sitelinks, dict):
        return {}
    return {
        str(language): title
        for language, title in sitelinks.items()
        if isinstance(title, str) and title.strip()
    }


def online_enrichment_prompt_needed(database: Session) -> bool:
    row = database.get(ApplicationSettings, 1)
    return row is None or row.online_enrichment_prompted_at is None


def is_scheduled_pending(
    state: EnrichmentSourceState | None, *, now: datetime | None = None
) -> bool:
    details = getattr(state, "details", None)
    if state is None or not isinstance(details, dict):
        return False
    raw = details.get(SCHEDULED_AT_KEY)
    if not isinstance(raw, str):
        return False
    try:
        scheduled_at = datetime.fromisoformat(raw)
    except ValueError:
        return False
    if scheduled_at.tzinfo is None:
        scheduled_at = scheduled_at.replace(tzinfo=UTC)
    current = now or datetime.now(UTC)
    return (current - scheduled_at).total_seconds() <= SCHEDULED_PENDING_TTL_SECONDS


def mark_sources_scheduled(
    database: Session,
    identity_id: UUID,
    keys: Iterable[str],
    *,
    scheduled_at: datetime | None = None,
) -> None:
    timestamp = (scheduled_at or datetime.now(UTC)).isoformat()
    for key in keys:
        existing = database.get(EnrichmentSourceState, (identity_id, key))
        existing_details = getattr(existing, "details", None)
        merged: dict[str, object] = (
            dict(existing_details) if isinstance(existing_details, dict) else {}
        )
        merged[SCHEDULED_AT_KEY] = timestamp
        database.execute(
            insert(EnrichmentSourceState)
            .values(identity_id=identity_id, source_key=key, details=merged)
            .on_conflict_do_update(
                index_elements=[
                    EnrichmentSourceState.identity_id,
                    EnrichmentSourceState.source_key,
                ],
                set_={"details": merged},
            )
        )


def clear_scheduled_markers(
    database: Session,
    identity_id: UUID,
    keys: Iterable[str],
) -> None:
    for key in keys:
        existing = database.get(EnrichmentSourceState, (identity_id, key))
        details = getattr(existing, "details", None)
        if existing is None or not isinstance(details, dict) or SCHEDULED_AT_KEY not in details:
            continue
        remaining = {k: v for k, v in details.items() if k != SCHEDULED_AT_KEY}
        existing.details = remaining or None


def _wcvp_details(database: Session, identity_id: UUID) -> dict[str, object]:
    row = database.get(EnrichmentSourceState, (identity_id, "wcvp"), populate_existing=True)
    details = getattr(row, "details", None)
    return dict(details) if isinstance(details, dict) else {}


def accepted_areas(database: Session, identity_id: UUID) -> dict[str, object]:
    """The WCVP areas the owner left as they are, with what each decision was based on."""
    found = _wcvp_details(database, identity_id).get(ACCEPTED_AREAS_KEY)
    return dict(found) if isinstance(found, dict) else {}


def set_accepted_areas(database: Session, identity_id: UUID, areas: dict[str, object]) -> None:
    details = _wcvp_details(database, identity_id)
    details.pop(ACCEPTED_AREAS_KEY, None)
    if areas:
        details[ACCEPTED_AREAS_KEY] = areas
    values = {"details": details or None}
    database.execute(
        insert(EnrichmentSourceState)
        .values(identity_id=identity_id, source_key="wcvp", **values)
        .on_conflict_do_update(
            index_elements=[EnrichmentSourceState.identity_id, EnrichmentSourceState.source_key],
            set_=values,
        )
    )


def introduced_ranges(database: Session, identity_id: UUID) -> dict[str, object] | None:
    """Stored Kew WCVP introduced-range snapshot for an identity, or None."""
    found = _wcvp_details(database, identity_id).get(INTRODUCED_RANGES_KEY)
    return dict(found) if isinstance(found, dict) else None


def set_introduced_ranges(
    database: Session, identity_id: UUID, payload: dict[str, object] | None
) -> None:
    details = _wcvp_details(database, identity_id)
    details.pop(INTRODUCED_RANGES_KEY, None)
    if payload is not None:
        details[INTRODUCED_RANGES_KEY] = payload
    values = {"details": details or None}
    database.execute(
        insert(EnrichmentSourceState)
        .values(identity_id=identity_id, source_key="wcvp", **values)
        .on_conflict_do_update(
            index_elements=[EnrichmentSourceState.identity_id, EnrichmentSourceState.source_key],
            set_=values,
        )
    )


def record_state(database: Session, identity_id: UUID, key: str, result: SourceResult) -> None:
    details = dict(result.details) if result.details is not None else None
    if key == "wcvp":
        existing = _wcvp_details(database, identity_id)
        if isinstance(existing.get(ACCEPTED_AREAS_KEY), dict) and existing[ACCEPTED_AREAS_KEY]:
            details = (details or {}) | {ACCEPTED_AREAS_KEY: existing[ACCEPTED_AREAS_KEY]}
        if (details is None or INTRODUCED_RANGES_KEY not in details) and isinstance(
            existing.get(INTRODUCED_RANGES_KEY), dict
        ):
            details = (details or {}) | {INTRODUCED_RANGES_KEY: existing[INTRODUCED_RANGES_KEY]}
    values: dict[str, object] = {
        "status": result.status,
        "reason_code": normalize_reason_code(result.reason_code),
        "reason": result.reason,
        "details": details,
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
