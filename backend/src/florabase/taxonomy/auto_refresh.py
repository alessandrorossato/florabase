"""Keep harmlessly outdated WFO links valid without the owner (TAXONOMY-005)."""

from __future__ import annotations

import logging
from collections.abc import Callable, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass
from datetime import datetime
from threading import Lock
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.native_range_enrichment.source import WcvpSource
from florabase.taxonomy import recheck, service
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import TaxonomyEvidence, TaxonomyRecheckPreviewRequest
from florabase.taxonomy.source import SourceUnavailableError, WfoMetadata, WfoSource
from florabase.taxonomy.staleness import has_name_snapshot, identity_changed

logger = logging.getLogger(__name__)

SessionFactory = Callable[[], AbstractContextManager[Session]]


@dataclass(frozen=True)
class _Candidate:
    identity_id: UUID
    updated_at: datetime
    version: UUID
    backfill: bool  # Valid link from before TAXONOMY-005: only the name snapshot is missing.


def _candidates(
    database: Session, metadata: WfoMetadata, identity_ids: Sequence[UUID] | None
) -> list[_Candidate]:
    """Links whose evidence is outdated although the botanical name did not change."""
    from florabase.enrichment_sources.state import disabled_keys

    if "wfo" in disabled_keys(database):
        return []
    statement = (
        select(WfoLink, BotanicalIdentity)
        .join(BotanicalIdentity, BotanicalIdentity.id == WfoLink.identity_id)
        .where(BotanicalIdentity.merged_into_id.is_(None))
        .order_by(WfoLink.identity_id)
    )
    if identity_ids is not None:
        statement = statement.where(WfoLink.identity_id.in_(identity_ids))
    found: list[_Candidate] = []
    for link, identity in database.execute(statement).tuples():
        backfill = False
        try:
            evidence = TaxonomyEvidence.model_validate(link.evidence)
        except ValidationError:
            pass  # The recheck refreshes it only when the name still matches.
        else:
            if evidence.taxon.authorship.strip() == "Golden" or identity_changed(
                evidence, identity
            ):
                continue
            current_release = (
                evidence.source.checksum == metadata.checksum
                and evidence.source.version == metadata.version
            )
            if current_release and has_name_snapshot(evidence):
                continue
            backfill = current_release
        found.append(_Candidate(identity.id, identity.updated_at, link.version, backfill))
        if len(found) == recheck.MAX_RECHECK_IDENTITIES:
            break
    return found


def auto_refresh_safe_links(
    database: Session,
    wfo_source: WfoSource,
    wcvp_source: WcvpSource | None,
    *,
    identity_ids: Sequence[UUID] | None = None,
) -> int:
    """Refresh links the recheck calls safe; never link, relink or touch review cases.

    One commit per identity, with the same lock and version checks as an owner's confirmation,
    so a concurrent edit always wins. Running it again changes nothing.
    """
    try:
        metadata = wfo_source.metadata()
    except SourceUnavailableError:
        return 0
    candidates = _candidates(database, metadata, identity_ids)
    if not candidates:
        database.rollback()
        return 0
    preview = recheck.preview_recheck(
        database,
        TaxonomyRecheckPreviewRequest(identity_ids=[item.identity_id for item in candidates]),
        wfo_source,
        wcvp_source,
        None,
    )
    refreshable = {item.identity_id for item in preview.actions if item.outcome == "refresh"}
    in_review = {item.identity_id for item in preview.review_items}
    excluded = {
        identity_id
        for identity_id, key in recheck.excluded_sources(
            database, [item.identity_id for item in candidates]
        )
        if key == "wfo"
    }
    database.rollback()

    refreshed = 0
    for item in candidates:
        if item.identity_id in excluded or not (
            item.identity_id in refreshable or (item.backfill and item.identity_id not in in_review)
        ):
            continue
        try:
            link = database.get(WfoLink, item.identity_id, populate_existing=True)
            if link is None or link.version != item.version:
                database.rollback()
                continue
            recheck.refresh_link(database, link, item.updated_at, metadata, wfo_source)
            database.commit()
            refreshed += 1
        except (
            service.TaxonomyConflictError,
            service.TaxonomyNotFoundError,
            SourceUnavailableError,
        ):
            database.rollback()  # Changed meanwhile: leave it to the next run.
    if refreshed:
        logger.info("Refreshed %d taxonomy links whose names did not change", refreshed)
    return refreshed


_RUN_LOCK = Lock()
# Outdated links this process already examined: those left for review are not retried on every
# page load, only after the identity, the link or the source release changes.
_EXAMINED: set[tuple[_Candidate, str]] = set()


def reset_examined() -> None:
    """Forget examined links (for tests)."""
    _EXAMINED.clear()


def run_auto_refresh(
    session_factory: SessionFactory, wfo_source: WfoSource, wcvp_source: WcvpSource | None
) -> None:
    """Background entry point: one run at a time, and a failure never reaches a request."""
    if not _RUN_LOCK.acquire(blocking=False):
        return
    try:
        metadata = wfo_source.metadata()
        with session_factory() as database:
            pending = {(item, metadata.checksum) for item in _candidates(database, metadata, None)}
            if pending <= _EXAMINED:
                return
            auto_refresh_safe_links(database, wfo_source, wcvp_source)
            _EXAMINED.clear()
            _EXAMINED.update(
                (item, metadata.checksum) for item in _candidates(database, metadata, None)
            )
    except SourceUnavailableError:
        return
    except Exception:
        logger.exception("Automatic taxonomy link refresh failed")
    finally:
        _RUN_LOCK.release()
