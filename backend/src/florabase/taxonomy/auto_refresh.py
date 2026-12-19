"""Keep harmlessly outdated WFO links valid without the owner (TAXONOMY-005)."""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass
from datetime import datetime
from threading import Lock
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import exists, or_, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.native_range_enrichment.source import WcvpSource
from florabase.taxonomy import recheck, service
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import TaxonomyEvidence, TaxonomyRecheckPreviewRequest
from florabase.taxonomy.source import SourceUnavailableError, WfoMetadata, WfoSource
from florabase.taxonomy.staleness import identity_changed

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
    from florabase.enrichment_sources.model import EnrichmentSourceState
    from florabase.enrichment_sources.state import disabled_keys

    if "wfo" in disabled_keys(database):
        return []
    saved_source = WfoLink.evidence["source"]
    statement = (
        select(WfoLink, BotanicalIdentity)
        .join(BotanicalIdentity, BotanicalIdentity.id == WfoLink.identity_id)
        .where(
            BotanicalIdentity.merged_into_id.is_(None),
            # Links saved with names from the installed release need nothing; skip them in SQL.
            or_(
                WfoLink.evidence["identity_scientific_name"].astext.is_(None),
                saved_source["checksum"].astext.is_distinct_from(metadata.checksum),
                saved_source["version"].astext.is_distinct_from(metadata.version),
            ),
            ~exists().where(
                EnrichmentSourceState.identity_id == WfoLink.identity_id,
                EnrichmentSourceState.source_key == "wfo",
                EnrichmentSourceState.excluded.is_(True),
            ),
        )
        .order_by(WfoLink.identity_id)
        .execution_options(populate_existing=True)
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
            backfill = (
                evidence.source.checksum == metadata.checksum
                and evidence.source.version == metadata.version
            )
        found.append(_Candidate(identity.id, identity.updated_at, link.version, backfill))
    return found


def _store_names(database: Session, item: _Candidate) -> None:
    """Add the names a still valid link was confirmed for; nothing else about it changes."""
    identity = database.scalar(
        select(BotanicalIdentity)
        .where(BotanicalIdentity.id == item.identity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    link = database.get(WfoLink, item.identity_id, populate_existing=True)
    if (
        identity is None
        or link is None
        or identity.updated_at != item.updated_at
        or link.version != item.version
    ):
        raise service.TaxonomyConflictError("Identity or taxonomy link changed.")
    link.evidence = {
        **link.evidence,
        "identity_scientific_name": identity.scientific_name,
        "identity_cultivar_name": identity.cultivar_name,
    }


def _refresh_candidates(
    database: Session,
    wfo_source: WfoSource,
    wcvp_source: WcvpSource | None,
    metadata: WfoMetadata,
    candidates: Sequence[_Candidate],
) -> tuple[int, set[_Candidate]]:
    """Return how many links changed and which ones must wait for the next run."""
    refreshable: set[UUID] = set()
    outdated = [item.identity_id for item in candidates if not item.backfill]
    for start in range(0, len(outdated), recheck.MAX_RECHECK_IDENTITIES):
        preview = recheck.preview_recheck(
            database,
            TaxonomyRecheckPreviewRequest(
                identity_ids=outdated[start : start + recheck.MAX_RECHECK_IDENTITIES]
            ),
            wfo_source,
            wcvp_source,
            None,
        )
        refreshable |= {i.identity_id for i in preview.actions if i.outcome == "refresh"}
    database.rollback()

    refreshed = 0
    retry: set[_Candidate] = set()
    for item in candidates:
        if not item.backfill and item.identity_id not in refreshable:
            continue
        try:
            if item.backfill:
                _store_names(database, item)
            else:
                link = database.get(WfoLink, item.identity_id, populate_existing=True)
                if link is None or link.version != item.version:
                    raise service.TaxonomyConflictError("Taxonomy link changed.")
                recheck.refresh_link(
                    database, link, item.updated_at, metadata, wfo_source, automatic=True
                )
            database.commit()
            refreshed += 1
        except (
            service.TaxonomyConflictError,
            service.TaxonomyNotFoundError,
            SourceUnavailableError,
            OperationalError,
        ):
            database.rollback()  # Changed or interrupted meanwhile: leave it to the next run.
            retry.add(item)
        except Exception:
            database.rollback()  # One bad link must not stop the others.
            logger.exception("Taxonomy link refresh failed for identity %s", item.identity_id)
    if refreshed:
        logger.info("Refreshed %d taxonomy links whose names did not change", refreshed)
    return refreshed, retry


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
    return _refresh_candidates(database, wfo_source, wcvp_source, metadata, candidates)[0]


_RUN_LOCK = Lock()
_Examined = tuple[_Candidate, str, str | None]
# Outdated links this process left for review: not retried on every page load, only after the
# identity, the link or an installed source release changes.
_EXAMINED: set[_Examined] = set()


def reset_examined() -> None:
    """Forget examined links (for tests)."""
    _EXAMINED.clear()


def _wcvp_checksum(wcvp_source: WcvpSource | None) -> str | None:
    metadata, available, _preparing = recheck.probe_wcvp(wcvp_source)
    return metadata.checksum if available and metadata is not None else None


def run_auto_refresh(
    session_factory: SessionFactory, wfo_source: WfoSource, wcvp_source: WcvpSource | None
) -> None:
    """Background entry point: one run at a time, and a failure never reaches a request."""
    if not _RUN_LOCK.acquire(blocking=False):
        return
    try:
        metadata = wfo_source.metadata()
        with session_factory() as database:
            found = _candidates(database, metadata, None)
            if not found:
                _EXAMINED.clear()
                return
            wcvp_checksum = _wcvp_checksum(wcvp_source)

            def examined(items: Iterable[_Candidate]) -> set[_Examined]:
                return {(item, metadata.checksum, wcvp_checksum) for item in items}

            if examined(found) <= _EXAMINED:
                return
            _refreshed, retry = _refresh_candidates(
                database, wfo_source, wcvp_source, metadata, found
            )
            _EXAMINED.clear()
            _EXAMINED.update(examined(item for item in found if item not in retry))
    except SourceUnavailableError:
        return
    except Exception:
        logger.exception("Automatic taxonomy link refresh failed")
    finally:
        _RUN_LOCK.release()
