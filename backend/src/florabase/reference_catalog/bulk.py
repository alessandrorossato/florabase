"""Bulk creation and strictly gated local enrichment of botanical identities from WFO catalogue."""

import logging
from dataclasses import dataclass
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_identities.schemas import BotanicalIdentityCreate
from florabase.botanical_identities.service import (
    BotanicalIdentityConflictError,
    create_botanical_identity,
)
from florabase.botanical_matching.classifier import (
    accepted_wcvp_homonym,
    classify_provider_candidates,
    combine_identity_outcomes,
    is_synthetic_golden_candidate,
    wcvp_record_to_evidence,
    wfo_candidate_to_evidence,
)
from florabase.botanical_matching.normalizer import analyze_identity_name
from florabase.botanical_matching.schemas import (
    CandidateEvidence,
    IdentityMatchInput,
    IdentityMatchResult,
    NormalizedNameAnalysis,
)
from florabase.botanical_profiles.enrichment import (
    ProfileEnrichmentConflictError,
    apply_wcvp_origin_distribution_if_empty,
)
from florabase.enrichment_sources.state import SourceResult, disabled_keys, record_state
from florabase.native_range_enrichment import kew_data
from florabase.native_range_enrichment import service as enrichment_service
from florabase.native_range_enrichment.schemas import ApplyWrite
from florabase.native_range_enrichment.service import EnrichmentConflictError
from florabase.native_range_enrichment.source import (
    SourceMetadata as WcvpSourceMetadata,
)
from florabase.native_range_enrichment.source import (
    SourcePreparingError as WcvpSourcePreparingError,
)
from florabase.native_range_enrichment.source import (
    SourceUnavailableError as WcvpSourceUnavailableError,
)
from florabase.native_range_enrichment.source import (
    WcvpExactBatchResult,
    WcvpSource,
)
from florabase.reference_catalog.schemas import (
    BulkCatalogAddEntry,
    BulkCatalogAddRequest,
    BulkCatalogAddResponse,
    BulkCatalogAddSummary,
    BulkEntryStatus,
    BulkNativeRangeStatus,
    BulkOriginDistributionStatus,
    BulkWcvpStatus,
)
from florabase.taxonomy import service as taxonomy_service
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import TaxonomyLinkWrite
from florabase.taxonomy.source import (
    WfoCandidate,
    WfoMetadata,
    WfoSource,
    WfoTaxon,
    safe_path,
)

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class _ResolvedSelection:
    requested_wfo_id: str
    accepted: WfoTaxon | None
    classification: list[WfoTaxon]
    error_code: str | None = None
    error_message: str | None = None


def _select_wcvp_exact_candidates(
    normalized: NormalizedNameAnalysis,
    exact_batch: WcvpExactBatchResult,
) -> tuple[list[CandidateEvidence], bool]:
    for variant in normalized.lookup_variants:
        hits = exact_batch.matches.get(variant.query_key)
        if hits:
            truncated = variant.query_key in exact_batch.truncated_keys
            evidence = [
                wcvp_record_to_evidence(
                    hit,
                    provider="wcvp_v16",
                    match_basis=variant.match_basis,
                    normalized=normalized,
                )
                for hit in hits
            ]
            return evidence, truncated
    return [], False


def _is_synthetic_golden(candidate: CandidateEvidence) -> bool:
    return is_synthetic_golden_candidate(candidate)


def _linkable_wcvp_candidate(
    match: IdentityMatchResult, accepted: WfoTaxon
) -> CandidateEvidence | None:
    """The WCVP record that may be linked without asking the owner."""
    v16 = match.wcvp_v16
    candidate = v16.selected_candidate
    if (
        v16.outcome == "auto_eligible"
        and v16.auto_confirm_eligible
        and candidate is not None
        and not _is_synthetic_golden(candidate)
    ):
        return candidate
    return accepted_wcvp_homonym(match, accepted)


def _classify_resolved_against_wcvp(
    unique_resolved: dict[str, tuple[WfoTaxon, list[WfoTaxon]]],
    wfo_metadata: WfoMetadata,
    wcvp_source: WcvpSource,
    wcvp_metadata: WcvpSourceMetadata,
) -> dict[str, IdentityMatchResult]:
    if not unique_resolved:
        return {}

    analyses: dict[str, tuple[IdentityMatchInput, NormalizedNameAnalysis]] = {}
    all_keys: list[str] = []
    for accepted_id, (accepted, _classification) in unique_resolved.items():
        match_input = IdentityMatchInput(scientific_name=accepted.scientific_name)
        normalized = analyze_identity_name(accepted.scientific_name, None)
        analyses[accepted_id] = (match_input, normalized)
        all_keys.extend(variant.query_key for variant in normalized.lookup_variants)

    wcvp_batch = wcvp_source.exact_matches_with_context(all_keys)
    outcomes: dict[str, IdentityMatchResult] = {}

    for accepted_id, (accepted, classification) in unique_resolved.items():
        match_input, normalized = analyses[accepted_id]
        wfo_evidence = wfo_candidate_to_evidence(
            WfoCandidate(taxon=accepted, classification=classification),
            match_basis="exact_literal",
            normalized=normalized,
        )
        wfo_outcome = classify_provider_candidates(
            provider="wfo",
            source_available=True,
            source_version=wfo_metadata.version,
            source_checksum=wfo_metadata.checksum,
            identity=match_input,
            normalized=normalized,
            existing_link=None,
            candidates=[wfo_evidence],
        )
        v16_candidates, v16_truncated = _select_wcvp_exact_candidates(normalized, wcvp_batch)
        v16_outcome = classify_provider_candidates(
            provider="wcvp_v16",
            source_available=True,
            source_version=wcvp_metadata.version,
            source_checksum=wcvp_metadata.checksum,
            identity=match_input,
            normalized=normalized,
            existing_link=None,
            candidates=v16_candidates,
            truncated=v16_truncated,
        )
        outcomes[accepted_id] = combine_identity_outcomes(
            identity=match_input,
            normalized=normalized,
            wfo=wfo_outcome,
            wcvp_v16=v16_outcome,
        )
    return outcomes


def bulk_add_from_catalog(
    database: Session,
    payload: BulkCatalogAddRequest,
    wfo_source: WfoSource,
    wcvp_source: WcvpSource,
    *,
    actor_user_id: UUID | None = None,
) -> BulkCatalogAddResponse:
    """Create and enrich botanical identities from selected local WFO catalogue taxa.

    Commits after each entry so `pg_advisory_xact_lock` is held only per entry and
    completed entries survive worker timeout/restart.
    """
    # 1. Pre-flight (read-only, before DB writes): verify WFO and resolve all IDs in one pass.
    wfo_metadata = wfo_source.metadata()
    nodes = wfo_source.hierarchy(payload.wfo_ids)

    selections: list[_ResolvedSelection] = []
    unique_resolved: dict[str, tuple[WfoTaxon, list[WfoTaxon]]] = {}

    for requested_id in payload.wfo_ids:
        taxon = nodes.get(requested_id)
        if taxon is None:
            selections.append(
                _ResolvedSelection(
                    requested_wfo_id=requested_id,
                    accepted=None,
                    classification=[],
                    error_code="wfo_taxon_not_found",
                    error_message="Taxon was not found in the installed WFO release.",
                )
            )
            continue
        if taxon.taxonomic_status == "unplaced":
            selections.append(
                _ResolvedSelection(
                    requested_wfo_id=requested_id,
                    accepted=None,
                    classification=[],
                    error_code="wfo_taxon_unplaced",
                    error_message=(
                        "Unplaced WFO names have no accepted taxon target and cannot be added "
                        "from the catalogue."
                    ),
                )
            )
            continue
        classification, path_error = safe_path(nodes, requested_id)
        if path_error is not None or not classification:
            selections.append(
                _ResolvedSelection(
                    requested_wfo_id=requested_id,
                    accepted=None,
                    classification=[],
                    error_code="wfo_path_unresolved",
                    error_message=path_error or "WFO classification path could not be resolved.",
                )
            )
            continue
        accepted = classification[-1]
        selections.append(
            _ResolvedSelection(
                requested_wfo_id=requested_id,
                accepted=accepted,
                classification=classification,
            )
        )
        unique_resolved.setdefault(accepted.source_taxon_id, (accepted, classification))

    # Probe WCVP v16 once and run batched deterministic matching if available.
    wcvp_metadata: WcvpSourceMetadata | None = None
    wcvp_available = False
    wcvp_preparing = False
    # ENRICHMENT-005: a WCVP source the owner switched off is not consulted.
    wcvp_disabled = "wcvp" in disabled_keys(database)
    try:
        if not wcvp_disabled:
            wcvp_metadata = wcvp_source.metadata()
            wcvp_available = True
    except WcvpSourcePreparingError:
        wcvp_preparing = True
    except WcvpSourceUnavailableError:
        wcvp_available = False

    wcvp_outcomes: dict[str, IdentityMatchResult] = {}
    if wcvp_available and wcvp_metadata is not None:
        try:
            wcvp_outcomes = _classify_resolved_against_wcvp(
                unique_resolved, wfo_metadata, wcvp_source, wcvp_metadata
            )
        except WcvpSourcePreparingError:
            wcvp_available = False
            wcvp_preparing = True
            wcvp_metadata = None
        except WcvpSourceUnavailableError:
            wcvp_available = False
            wcvp_metadata = None

    preloaded_wcvp_synonyms = None
    if wcvp_available and wcvp_metadata is not None and wcvp_outcomes:
        target_wcvp_ids = [
            candidate.external_id
            for accepted_id, combined in wcvp_outcomes.items()
            if (candidate := _linkable_wcvp_candidate(combined, unique_resolved[accepted_id][0]))
            is not None
        ]
        if target_wcvp_ids:
            try:
                preloaded_wcvp_synonyms = wcvp_source.synonyms_by_accepted_ids(target_wcvp_ids)
            except WcvpSourceUnavailableError:
                preloaded_wcvp_synonyms = None

    # 2. Per-entry transaction loop with per-entry commit / rollback.
    results: list[BulkCatalogAddEntry] = []

    for item in selections:
        # Step A — Pre-flight invalid
        if item.accepted is None:
            results.append(
                BulkCatalogAddEntry(
                    requested_wfo_id=item.requested_wfo_id,
                    resolved_wfo_id=None,
                    scientific_name=None,
                    status="failed",
                    wfo_status="failed",
                    wcvp_status="skipped",
                    native_range_status="not_applicable",
                    error_code=item.error_code,
                    message=item.error_message,
                )
            )
            continue

        accepted = item.accepted

        # Step B — Existing WFO link (also handles in-batch synonym/duplicate dedupe)
        existing_link_identity_id = database.scalar(
            select(WfoLink.identity_id)
            .join(BotanicalIdentity, BotanicalIdentity.id == WfoLink.identity_id)
            .where(
                BotanicalIdentity.merged_into_id.is_(None),
                WfoLink.external_id == accepted.source_taxon_id,
            )
            .order_by(BotanicalIdentity.created_at.asc(), BotanicalIdentity.id.asc())
            .limit(1)
        )
        if existing_link_identity_id is not None:
            results.append(
                BulkCatalogAddEntry(
                    requested_wfo_id=item.requested_wfo_id,
                    resolved_wfo_id=accepted.source_taxon_id,
                    scientific_name=accepted.scientific_name,
                    status="already_in_collection",
                    identity_id=existing_link_identity_id,
                    wfo_status="already_linked",
                    wcvp_status="skipped",
                    native_range_status="not_applicable",
                )
            )
            continue

        # Steps C..F — Per-entry write transaction
        try:
            # Step C — Create BotanicalIdentity (never sets cultivar_name)
            try:
                identity_create = BotanicalIdentityCreate(scientific_name=accepted.scientific_name)
            except ValidationError:
                database.rollback()
                results.append(
                    BulkCatalogAddEntry(
                        requested_wfo_id=item.requested_wfo_id,
                        resolved_wfo_id=accepted.source_taxon_id,
                        scientific_name=accepted.scientific_name,
                        status="failed",
                        wfo_status="failed",
                        wcvp_status="skipped",
                        native_range_status="not_applicable",
                        error_code="invalid_scientific_name",
                        message="Taxon scientific name cannot be stored as a botanical identity.",
                    )
                )
                continue

            try:
                identity = create_botanical_identity(database, identity_create)
            except BotanicalIdentityConflictError as conflict:
                database.rollback()
                existing_identity = (
                    database.get(BotanicalIdentity, conflict.existing_id)
                    if conflict.existing_id is not None
                    else None
                )
                results.append(
                    BulkCatalogAddEntry(
                        requested_wfo_id=item.requested_wfo_id,
                        resolved_wfo_id=accepted.source_taxon_id,
                        scientific_name=accepted.scientific_name,
                        status="conflict",
                        existing_identity_id=conflict.existing_id,
                        existing_identity_updated_at=(
                            existing_identity.updated_at if existing_identity is not None else None
                        ),
                        wfo_status="skipped",
                        wcvp_status="skipped",
                        native_range_status="not_applicable",
                        error_code="botanical_identity_conflict",
                        message=(
                            "An active botanical identity with this scientific name already exists "
                            "in your collection."
                        ),
                    )
                )
                continue

            identity_id = identity.id

            # Step D — Confirm WFO link with catalog_selection method
            taxonomy_service.confirm(
                database,
                identity_id,
                TaxonomyLinkWrite(
                    source_taxon_id=accepted.source_taxon_id,
                    checksum=wfo_metadata.checksum,
                    expected_version=None,
                    identity_updated_at=identity.updated_at,
                ),
                wfo_source,
                method="catalog_selection",
            )

            # Step E — WCVP link, proposal & optional empty-only range + origin_distribution apply
            entry_status: BulkEntryStatus
            wcvp_status: BulkWcvpStatus
            native_range_status: BulkNativeRangeStatus = "not_applicable"
            origin_distribution_status: BulkOriginDistributionStatus = "not_applicable"
            applied_place_count = 0
            wcvp_reason_codes: list[str] = []

            wcvp_state: SourceResult | None
            if not wcvp_available or wcvp_metadata is None:
                entry_status = "created"
                wcvp_status = (
                    "skipped" if wcvp_disabled else "preparing" if wcvp_preparing else "unavailable"
                )
                wcvp_outcome_kind = "source_disabled" if wcvp_disabled else "source_unavailable"
                wcvp_reason_codes = [wcvp_outcome_kind]
                wcvp_state = (
                    None
                    if wcvp_disabled
                    else SourceResult(
                        "unavailable", "preparing" if wcvp_preparing else "dataset_missing"
                    )
                )
            else:
                combined = wcvp_outcomes[accepted.source_taxon_id]
                v16 = combined.wcvp_v16
                wcvp_outcome_kind = v16.outcome
                wcvp_reason_codes = list(v16.reason_codes)

                candidate = _linkable_wcvp_candidate(combined, accepted)
                if candidate is not None:
                    enrichment_service.confirm_link(
                        database,
                        identity_id,
                        candidate.external_id,
                        wcvp_metadata.checksum,
                        wcvp_source,
                    )
                    kew_data.sync_wcvp_kew_data(
                        database,
                        identity_id,
                        wcvp_source,
                        preloaded_synonyms=preloaded_wcvp_synonyms,
                    )
                    proposal = enrichment_service.propose(database, identity_id, wcvp_source)
                    wcvp_status = "linked"
                    entry_status = "created"
                    wcvp_state = SourceResult("linked")

                    if not payload.apply_native_range:
                        native_range_status = "skipped_by_option"
                        origin_distribution_status = "skipped_by_option"
                    else:
                        if enrichment_service.current_ids(database, identity_id):
                            native_range_status = "skipped_non_empty"
                        else:
                            add_place_ids = [
                                choice.place_id
                                for choice in proposal.choices
                                if choice.change == "ADD"
                            ]
                            if not add_place_ids:
                                native_range_status = "no_mappable_ranges"
                            else:
                                try:
                                    with database.begin_nested():
                                        application = enrichment_service.apply(
                                            database,
                                            identity_id,
                                            proposal.id,
                                            ApplyWrite(selected_place_ids=add_place_ids),
                                        )
                                    native_range_status = "applied"
                                    applied_place_count = len(application.added)
                                except EnrichmentConflictError:
                                    native_range_status = "failed"
                                    applied_place_count = 0
                        try:
                            with database.begin_nested():
                                origin_distribution_status = (
                                    apply_wcvp_origin_distribution_if_empty(
                                        database,
                                        identity_id,
                                        wcvp_source,
                                        actor_user_id=actor_user_id,
                                    )
                                )
                        except (
                            WcvpSourceUnavailableError,
                            ProfileEnrichmentConflictError,
                            SQLAlchemyError,
                        ):
                            logger.exception(
                                "Bulk catalogue origin_distribution fill failed for identity %s",
                                identity_id,
                            )
                            origin_distribution_status = "failed"
                else:
                    entry_status = "needs_review"
                    wcvp_status = "needs_review"
                    wcvp_state = SourceResult(
                        "not_found" if v16.outcome == "no_match" else "needs_review",
                        wcvp_reason_codes[0] if wcvp_reason_codes else None,
                        v16.explanation[:500],
                    )
                    native_range_status = "not_applicable"
                    origin_distribution_status = "not_applicable"

                if wcvp_status == "linked":
                    gap = enrichment_service.range_gap(database, identity_id, wcvp_source)
                    if gap:
                        wcvp_state = SourceResult("linked", *gap)

            # Step F — Remember source outcomes, then commit so pg_advisory_xact_lock is
            # released immediately.
            record_state(database, identity_id, "wfo", SourceResult("linked"))
            if wcvp_state is not None:
                record_state(database, identity_id, "wcvp", wcvp_state)
            database.commit()

            results.append(
                BulkCatalogAddEntry(
                    requested_wfo_id=item.requested_wfo_id,
                    resolved_wfo_id=accepted.source_taxon_id,
                    scientific_name=accepted.scientific_name,
                    status=entry_status,
                    identity_id=identity_id,
                    wfo_status="linked",
                    wcvp_status=wcvp_status,
                    wcvp_classifier_outcome=wcvp_outcome_kind,
                    wcvp_reason_codes=wcvp_reason_codes,
                    native_range_status=native_range_status,
                    origin_distribution_status=origin_distribution_status,
                    applied_place_count=applied_place_count,
                )
            )
        except Exception:
            database.rollback()
            logger.exception("Bulk catalogue add failed for taxon %s", item.requested_wfo_id)
            results.append(
                BulkCatalogAddEntry(
                    requested_wfo_id=item.requested_wfo_id,
                    resolved_wfo_id=accepted.source_taxon_id,
                    scientific_name=accepted.scientific_name,
                    status="failed",
                    wfo_status="failed",
                    wcvp_status="skipped",
                    native_range_status="not_applicable",
                    error_code="catalog_add_failed",
                    message="Could not add this taxon to the collection.",
                )
            )

    summary = BulkCatalogAddSummary(
        requested=len(results),
        created=sum(1 for entry in results if entry.status == "created"),
        needs_review=sum(1 for entry in results if entry.status == "needs_review"),
        already_in_collection=sum(
            1 for entry in results if entry.status == "already_in_collection"
        ),
        conflict=sum(1 for entry in results if entry.status == "conflict"),
        failed=sum(1 for entry in results if entry.status == "failed"),
    )
    return BulkCatalogAddResponse(
        summary=summary,
        wfo_version=wfo_metadata.version,
        wfo_checksum=wfo_metadata.checksum,
        wcvp_available=wcvp_available,
        results=results,
    )
