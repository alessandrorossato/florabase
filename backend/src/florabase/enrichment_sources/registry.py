"""Enrichment source registry (ENRICHMENT-005).

A source declares its key, whether it is local or online, what it fills and how it runs. The
orchestrator and the UI only see this interface, so a new source is one class added to SOURCES.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Protocol
from uuid import UUID

import httpx
from sqlalchemy.orm import Session

from florabase.auth.dependencies import AuthenticatedActor
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_profiles.enrichment import (
    ProfileEnrichmentConflictError,
    apply_wcvp_origin_distribution_if_empty,
)
from florabase.core.config import Settings, get_settings
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.online_client import (
    DEFAULT_REQUEST_DELAY_SECONDS,
    OnlineHttpClient,
)
from florabase.enrichment_sources.online_sources import (
    CommonsOnlineSource,
    GbifOnlineSource,
    WikidataOnlineSource,
    WikipediaOnlineSource,
)
from florabase.enrichment_sources.schemas import Availability, FillKind, SourceKind, SourceStatus
from florabase.enrichment_sources.state import (
    KEW_NAME_CHANGED_REASON,
    SourceResult,
    disabled_keys,
    record_state,
)
from florabase.native_range_enrichment import kew_data
from florabase.native_range_enrichment import service as range_service
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.schemas import ApplyWrite
from florabase.native_range_enrichment.service import (
    EnrichmentConflictError,
    EnrichmentNotFoundError,
)
from florabase.native_range_enrichment.source import SourcePreparingError as WcvpPreparing
from florabase.native_range_enrichment.source import SourceUnavailableError as WcvpUnavailable
from florabase.native_range_enrichment.source import WcvpSource, WcvpSynonym
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.recheck import apply_recheck, apply_recheck_actions, preview_recheck
from florabase.taxonomy.schemas import (
    RecheckActionOutcome,
    TaxonomyRecheckApplyRequest,
    TaxonomyRecheckPreviewRequest,
    TaxonomyRecheckPreviewResponse,
)
from florabase.taxonomy.source import SourcePreparingError as WfoPreparing
from florabase.taxonomy.source import SourceUnavailableError as WfoUnavailable
from florabase.taxonomy.source import WfoSource


@dataclass(slots=True)
class RunContext:
    database: Session
    actor: AuthenticatedActor | None
    wfo_source: WfoSource
    wcvp_source: WcvpSource
    settings: Settings | None = None
    online_transport: httpx.AsyncBaseTransport | None = None
    request_delay_seconds: float = DEFAULT_REQUEST_DELAY_SECONDS
    # How old a saved article may be and still be reused; None reuses any (nobody asked for news).
    article_max_age: timedelta | None = None
    # The age counts from this moment, so what a job saves stays new enough for its own reruns.
    asked_at: datetime | None = None
    # Save articles without filling a profile description, which the owner may have cleared.
    articles_only: bool = False
    preloaded_wcvp_synonyms: Mapping[str, Sequence[WcvpSynonym]] | None = None
    _http_client: OnlineHttpClient | None = field(default=None, init=False, repr=False)

    def articles_not_older_than(self) -> timedelta | None:
        """``article_max_age`` as of now, however long ago it was asked for."""
        if self.article_max_age is None or self.asked_at is None:
            return self.article_max_age
        return self.article_max_age + (datetime.now(UTC) - self.asked_at)

    @property
    def actor_user_id(self) -> UUID | None:
        return self.actor.user_id if self.actor is not None else None

    def wfo(self) -> WfoSource:
        return self.wfo_source

    def wcvp(self) -> WcvpSource:
        return self.wcvp_source

    def resolve_settings(self) -> Settings:
        return self.settings if self.settings is not None else get_settings()

    def http_client(self) -> OnlineHttpClient:
        if self._http_client is None:
            self._http_client = OnlineHttpClient(
                self.resolve_settings(),
                transport=self.online_transport,
                min_request_interval_seconds=self.request_delay_seconds,
            )
        return self._http_client


class EnrichmentSource(Protocol):
    key: str
    kind: SourceKind
    fills: tuple[FillKind, ...]

    def availability(self, context: RunContext) -> Availability: ...

    def run(self, context: RunContext, identity_id: UUID) -> SourceResult: ...


def _apply(
    context: RunContext,
    preview: TaxonomyRecheckPreviewResponse,
    outcomes: list[RecheckActionOutcome],
    wcvp: WcvpSource | None,
) -> SourceResult | None:
    """Apply the preview's actions of these kinds; None when there was nothing to apply."""
    if not any(action.outcome in outcomes for action in preview.actions):
        return None
    historical = WcvpSource.from_settings(context.resolve_settings(), "15") if wcvp else None
    if context.actor is not None:
        if preview.confirmation_token is None:
            return None
        result = apply_recheck(
            context.database,
            TaxonomyRecheckApplyRequest(
                confirmation_token=preview.confirmation_token,
                outcomes=outcomes,
                actions=preview.actions,
            ),
            context.wfo(),
            wcvp,
            context.actor,
            wcvp_v15_source=historical,
        )
    else:
        result = apply_recheck_actions(
            context.database,
            preview.actions,
            outcomes,
            context.wfo(),
            wcvp,
            wcvp_v15_source=historical,
        )
    failed = next((entry for entry in result.results if entry.status != "applied"), None)
    if failed is not None:
        return SourceResult("failed", "apply_failed", failed.message)
    return SourceResult("linked")


def _review(
    preview: TaxonomyRecheckPreviewResponse,
    no_match: set[str],
    prefix: str | tuple[str, ...] = "",
) -> SourceResult | None:
    item = next(
        (entry for entry in preview.review_items if entry.reason_code.startswith(prefix)), None
    )
    if item is None:
        return None
    status: SourceStatus = "not_found" if item.reason_code in no_match else "needs_review"
    return SourceResult(status, item.reason_code, item.reason_sentence[:500])


class WfoTaxonomySource:
    """World Flora Online: accepted name and classification, matched on the local index."""

    key = "wfo"
    kind: SourceKind = "local"
    fills: tuple[FillKind, ...] = ("taxonomy",)

    def availability(self, context: RunContext) -> Availability:
        try:
            context.wfo().metadata()
        except WfoPreparing:
            return "preparing"
        except WfoUnavailable:
            return "dataset_missing"
        return "ready"

    def run(self, context: RunContext, identity_id: UUID) -> SourceResult:
        preview = preview_recheck(
            context.database,
            TaxonomyRecheckPreviewRequest(identity_ids=[identity_id]),
            context.wfo(),
            None,
            context.actor,
            include_unplaced_wfo=True,
        )
        applied = _apply(context, preview, ["link", "refresh"], None)
        if applied is not None:
            return applied
        has_wfo_link = context.database.get(WfoLink, identity_id) is not None
        no_match = {"no_match_found"} if has_wfo_link else {"no_match_found", "wfo_status_unplaced"}
        review = _review(preview, no_match)
        if review is not None:
            return review
        if has_wfo_link:
            return SourceResult("linked")
        return SourceResult("not_found", "no_match_found")


class WcvpLocalSource:
    """Kew WCVP: native range and profile origin, linked via WFO or when WFO is unplaced."""

    key = "wcvp"
    kind: SourceKind = "local"
    fills: tuple[FillKind, ...] = ("native_range", "profile")

    def availability(self, context: RunContext) -> Availability:
        try:
            context.wcvp().metadata()
        except WcvpPreparing:
            return "preparing"
        except WcvpUnavailable:
            return "dataset_missing"
        return "ready"

    def run(self, context: RunContext, identity_id: UUID) -> SourceResult:
        database = context.database
        wcvp = context.wcvp()
        link = database.get(WcvpLink, identity_id)
        if link is None:
            if database.get(WfoLink, identity_id) is None:
                wfo_state = database.get(EnrichmentSourceState, (identity_id, "wfo"))
                if "wfo" in disabled_keys(database) or (
                    wfo_state is not None and wfo_state.excluded
                ):
                    return SourceResult("not_found", "taxonomy_link_missing")
            unplaced: set[UUID] = set()
            preview = preview_recheck(
                database,
                TaxonomyRecheckPreviewRequest(identity_ids=[identity_id]),
                context.wfo(),
                wcvp,
                context.actor,
                report_wcvp_review=True,
                unplaced_wfo_ids=unplaced,
                wcvp_v15_source=WcvpSource.from_settings(context.resolve_settings(), "15"),
            )
            if not preview.source_available:
                return SourceResult("not_found", "taxonomy_link_missing")
            applied = _apply(context, preview, ["wcvp"], wcvp)
            if applied is None:
                if identity_id in unplaced:
                    record_state(
                        database,
                        identity_id,
                        "wfo",
                        SourceResult("not_found", "wfo_status_unplaced"),
                    )
                wcvp_review = _review(
                    preview,
                    {"wcvp_no_match"},
                    ("wcvp_", "cross_source_", "existing_gbif_conflict"),
                )
                if wcvp_review is not None:
                    return wcvp_review
                # WFO is not linked (and not unplaced) or needs review/refresh first.
                if preview.review_items or preview.actions:
                    return SourceResult("not_found", "taxonomy_link_missing")
                return SourceResult("not_found", "wcvp_no_match")
            if applied.status != "linked":
                return applied
        else:
            identity = database.get(BotanicalIdentity, identity_id)
            if identity is None or range_service.is_identity_snapshot_stale(
                link.identity_snapshot, identity
            ):
                return SourceResult(
                    "needs_review",
                    "identity_name_changed",
                    KEW_NAME_CHANGED_REASON,
                )
            try:
                _fill_native_range(database, identity_id, wcvp)
            except (EnrichmentConflictError, EnrichmentNotFoundError) as error:
                database.rollback()
                return SourceResult("needs_review", "native_range_review", str(error)[:500])
            # A link made above already stored its Kew data; a second scan doubles the wait.
            try:
                kew_data.sync_wcvp_kew_data(
                    database,
                    identity_id,
                    wcvp,
                    preloaded_synonyms=context.preloaded_wcvp_synonyms,
                )
                database.commit()
            except WcvpUnavailable:
                database.rollback()
        try:
            with database.begin_nested():
                apply_wcvp_origin_distribution_if_empty(
                    database, identity_id, wcvp, actor_user_id=context.actor_user_id
                )
            database.commit()
        except ProfileEnrichmentConflictError:
            # The link and range stand; the profile field is simply left for manual review.
            database.rollback()
        return wcvp_linked(database, identity_id, wcvp)


def wcvp_linked(database: Session, identity_id: UUID, wcvp: WcvpSource) -> SourceResult:
    """A linked result that also says when the native range is missing or incomplete."""
    gap = range_service.range_gap(database, identity_id, wcvp)
    return SourceResult("linked", *gap) if gap else SourceResult("linked")


def _fill_native_range(database: Session, identity_id: UUID, wcvp: WcvpSource) -> None:
    """Fill an empty range, or complete one that an older crosswalk filled only in part."""
    recorded = bool(range_service.current_ids(database, identity_id))
    if recorded and not range_service.can_extend(database, identity_id):
        return
    try:
        proposal = range_service.propose(database, identity_id, wcvp)
    except EnrichmentConflictError:
        if not recorded:
            raise
        # The link is from another release or name. The recorded range stands as it is, so a new
        # dataset does not ask for a review of every plant.
        database.rollback()
        return
    add = [choice.place_id for choice in proposal.choices if choice.change == "ADD"]
    if not add:
        database.rollback()  # keep no empty proposal rows
        return
    # Commit first so apply() takes place locks before the identity lock (canonical order).
    database.commit()
    range_service.apply(database, identity_id, proposal.id, ApplyWrite(selected_place_ids=add))
    database.commit()


# Run order matters: WFO gives the accepted name every later source joins on;
# GBIF runs before Wikidata so Wikidata can fall back to its key; Wikidata stores the QID for
# Wikipedia and Commons.
SOURCES: tuple[EnrichmentSource, ...] = (
    WfoTaxonomySource(),
    WcvpLocalSource(),
    GbifOnlineSource(),
    WikidataOnlineSource(),
    WikipediaOnlineSource(),
    CommonsOnlineSource(),
)
SOURCE_KEYS = frozenset(source.key for source in SOURCES)
