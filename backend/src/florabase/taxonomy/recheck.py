"""Bulk taxonomy recheck preview and commit-per-identity apply (TAXONOMY-004)."""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import time
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Literal, cast
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from florabase.auth.dependencies import AuthenticatedActor
from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_matching import discover_and_classify
from florabase.botanical_matching.classifier import (
    auto_linkable_wcvp_candidate,
    is_synthetic_golden_candidate,
    wcvp_review_code,
    wfo_all_exact_unplaced,
)
from florabase.botanical_matching.discovery import (
    _gbif_link_input,
    _wcvp_link_input,
    _wfo_link_input,
)
from florabase.botanical_matching.normalizer import normalize_whitespace
from florabase.botanical_matching.schemas import (
    CandidateEvidence,
    CrossSourceDisagreement,
    ExistingLinkInput,
    IdentityMatchInput,
    IdentityMatchResult,
    ProviderMatchOutcome,
)
from florabase.botanical_profiles.enrichment import (
    ProfileEnrichmentConflictError,
    apply_wcvp_origin_distribution_if_empty,
)
from florabase.enrichment_sources.state import KEW_NAME_CHANGED_REASON, SourceResult, record_state
from florabase.explore.service import collection_records
from florabase.external_botany.model import ExternalTaxonLink
from florabase.native_range_enrichment import kew_data
from florabase.native_range_enrichment import service as enrichment_service
from florabase.native_range_enrichment.model import WcvpLink
from florabase.native_range_enrichment.schemas import ApplyWrite
from florabase.native_range_enrichment.service import (
    EnrichmentConflictError,
    EnrichmentNotFoundError,
)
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
    WcvpSource,
)
from florabase.reference_catalog.bulk import _classify_resolved_against_wcvp
from florabase.taxonomy import service as taxonomy_service
from florabase.taxonomy.model import WfoLink
from florabase.taxonomy.schemas import (
    RecheckActionItem,
    RecheckActionOutcome,
    RecheckApplyEntry,
    RecheckCandidateHint,
    RecheckCounts,
    RecheckReviewItem,
    TaxonomyConfirmMethod,
    TaxonomyLinkWrite,
    TaxonomyRecheckApplyRequest,
    TaxonomyRecheckApplyResponse,
    TaxonomyRecheckAudit,
    TaxonomyRecheckPreviewRequest,
    TaxonomyRecheckPreviewResponse,
)
from florabase.taxonomy.source import (
    SourcePreparingError as WfoSourcePreparingError,
)
from florabase.taxonomy.source import (
    SourceUnavailableError as WfoSourceUnavailableError,
)
from florabase.taxonomy.source import (
    WfoMetadata,
    WfoSource,
    WfoTaxon,
    safe_path,
)

logger = logging.getLogger(__name__)

MAX_RECHECK_IDENTITIES = 5000
_TOKEN_TTL_SECONDS = 900
_MAX_REVIEW_CANDIDATES = 3
_VALID_CONFIRM_METHODS: frozenset[str] = frozenset(
    {"manual_confirm", "catalog_selection", "bulk_recheck"}
)


def _display_label(scientific_name: str, cultivar_name: str | None) -> str:
    if cultivar_name:
        return f"{scientific_name} '{cultivar_name}'"
    return scientific_name


def _canonical_actions_digest(
    wfo_checksum: str,
    wcvp_checksum: str | None,
    actions: Sequence[RecheckActionItem],
) -> str:
    payload = {
        "wfo_checksum": wfo_checksum,
        "wcvp_checksum": wcvp_checksum,
        "actions": [item.model_dump(mode="json") for item in actions],
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode(
        "utf-8"
    )
    return hashlib.sha256(encoded).hexdigest()


def _sign_token(actor: AuthenticatedActor, digest: str, issued: int) -> str:
    message = f"{actor.session.id}:taxonomy-recheck:{digest}:{issued}".encode()
    return hmac.new(actor.session.token_digest, message, hashlib.sha256).hexdigest()


def build_confirmation_token(
    actor: AuthenticatedActor,
    wfo_checksum: str,
    wcvp_checksum: str | None,
    actions: Sequence[RecheckActionItem],
    *,
    now: int | None = None,
) -> str:
    issued = int(time.time()) if now is None else now
    digest = _canonical_actions_digest(wfo_checksum, wcvp_checksum, actions)
    return f"{issued}.{digest}.{_sign_token(actor, digest, issued)}"


def verify_confirmation_token(
    actor: AuthenticatedActor,
    wfo_checksum: str,
    wcvp_checksum: str | None,
    actions: Sequence[RecheckActionItem],
    token: str,
    *,
    now: int | None = None,
) -> bool:
    parts = token.split(".")
    if len(parts) != 3 or not parts[0].isdigit() or len(parts[1]) != 64:
        return False
    issued = int(parts[0])
    current = int(time.time()) if now is None else now
    if not (current - _TOKEN_TTL_SECONDS <= issued <= current):
        return False
    expected_digest = _canonical_actions_digest(wfo_checksum, wcvp_checksum, actions)
    if not hmac.compare_digest(parts[1], expected_digest):
        return False
    expected_sig = _sign_token(actor, expected_digest, issued)
    return hmac.compare_digest(parts[2], expected_sig)


def probe_wcvp(
    wcvp_source: WcvpSource | None,
) -> tuple[WcvpSourceMetadata | None, bool, bool]:
    if wcvp_source is None:
        return None, False, False
    try:
        return wcvp_source.metadata(), True, False
    except WcvpSourcePreparingError:
        return None, False, True
    except WcvpSourceUnavailableError:
        return None, False, False


def _load_target_identities(
    database: Session,
    payload: TaxonomyRecheckPreviewRequest,
) -> list[tuple[BotanicalIdentity, int]]:
    records = collection_records()
    counts = (
        select(
            records.c.identity_id,
            func.count().label("retained"),
        )
        .group_by(records.c.identity_id)
        .subquery()
    )
    retained_col = func.coalesce(counts.c.retained, 0)

    statement = (
        select(BotanicalIdentity, retained_col.label("retained"))
        .outerjoin(counts, counts.c.identity_id == BotanicalIdentity.id)
        .where(BotanicalIdentity.merged_into_id.is_(None))
        .order_by(
            func.lower(BotanicalIdentity.scientific_name),
            func.lower(BotanicalIdentity.cultivar_name),
            BotanicalIdentity.id,
        )
    )
    if payload.identity_ids is not None:
        ids = list(dict.fromkeys(payload.identity_ids))
        if not ids:
            return []
        statement = statement.where(BotanicalIdentity.id.in_(ids))
    else:
        if payload.scope == "represented":
            statement = statement.where(retained_col > 0)
        statement = statement.limit(MAX_RECHECK_IDENTITIES + 1)

    rows = [(row[0], int(row[1])) for row in database.execute(statement).all()]
    if len(rows) > MAX_RECHECK_IDENTITIES:
        if payload.scope == "all":
            total = database.scalar(
                select(func.count())
                .select_from(BotanicalIdentity)
                .where(BotanicalIdentity.merged_into_id.is_(None))
            ) or len(rows)
            raise taxonomy_service.TaxonomyConflictError(
                f"Bulk taxonomy recheck supports up to 5,000 identities ({total:,} active "
                "identities found). Switch to the represented identities scope or recheck in "
                "smaller batches."
            )
        total_represented = database.scalar(
            select(func.count())
            .select_from(BotanicalIdentity)
            .outerjoin(counts, counts.c.identity_id == BotanicalIdentity.id)
            .where(BotanicalIdentity.merged_into_id.is_(None), retained_col > 0)
        ) or len(rows)
        raise taxonomy_service.TaxonomyConflictError(
            f"Collection taxonomy recheck supports up to 5,000 represented identities "
            f"({total_represented:,} found). Recheck in smaller batches."
        )
    return rows


def _candidate_hints(
    candidates: Sequence[CandidateEvidence],
    *,
    provider: str,
) -> list[RecheckCandidateHint]:
    provider_id: str = "wcvp_v16" if provider == "wcvp_v16" else "wfo"
    hints: list[RecheckCandidateHint] = []
    for cand in candidates[:_MAX_REVIEW_CANDIDATES]:
        if is_synthetic_golden_candidate(cand):
            continue
        hints.append(
            RecheckCandidateHint(
                provider="wcvp_v16" if provider_id == "wcvp_v16" else "wfo",
                external_id=cand.external_id,
                scientific_name=cand.scientific_name,
                authorship=cand.authorship,
                rank=cand.rank,
                taxonomic_status=cand.taxonomic_status,
                accepted_scientific_name=(
                    cand.accepted_scientific_name
                    if cand.accepted_scientific_name != cand.scientific_name
                    else None
                ),
            )
        )
    return hints


def _wfo_review_reason(
    match: IdentityMatchResult,
    wfo_version: str,
) -> tuple[str, str, list[RecheckCandidateHint]]:
    wfo = match.wfo
    codes = set(wfo.reason_codes) | set(match.reason_codes)
    hints = _candidate_hints(wfo.candidates, provider="wfo")

    if "synthetic_evidence_present" in codes:
        return (
            "synthetic_evidence_present",
            "Synthetic Golden fixture evidence is preserved and skipped by bulk recheck.",
            [],
        )
    if wfo_all_exact_unplaced(wfo):
        return (
            "wfo_status_unplaced",
            f"World Flora Online ({wfo_version}) has not decided yet if this name is accepted.",
            hints,
        )
    if match.disagreements:
        return (
            match.disagreements[0].kind,
            match.disagreements[0].message,
            hints,
        )
    if "homonym_ambiguity" in codes:
        count = len(wfo.candidates)
        return (
            "homonym_ambiguity",
            f"{count} homonyms match this name in WFO {wfo_version}; select the intended taxon.",
            hints,
        )
    if "wfo_synonym_matched" in codes and wfo.selected_candidate is not None:
        acc = wfo.selected_candidate.accepted_scientific_name
        return (
            "wfo_synonym_matched",
            f"WFO {wfo_version} treats this name as a synonym of {acc}.",
            hints,
        )
    if "cultivar_species_anchor" in codes or "inline_cultivar_syntax" in codes:
        return (
            "cultivar_species_anchor",
            "Cultivar identities are not linked automatically; confirm the species link manually.",
            hints,
        )
    if "fuzzy_advisory_only" in codes:
        return (
            "fuzzy_advisory_only",
            f"No exact match in WFO {wfo_version}; review close spelling candidates.",
            hints,
        )
    if "no_match_found" in codes or wfo.outcome == "no_match":
        return (
            "no_match_found",
            f"No match in WFO {wfo_version}.",
            hints,
        )
    if "wfo_status_unplaced" in codes:
        return (
            "wfo_status_unplaced",
            f"Matched name is unplaced in WFO {wfo_version} and cannot be linked.",
            hints,
        )
    if "rank_above_species" in codes or "rank_mismatch" in codes:
        code = "rank_above_species" if "rank_above_species" in codes else "rank_mismatch"
        return (
            code,
            "Matched taxon rank does not qualify for automatic linking; review manually.",
            hints,
        )
    if "authorship_mismatch" in codes:
        return (
            "authorship_mismatch",
            "Authorship differs from the WFO record; review before confirming.",
            hints,
        )
    primary_code = wfo.reason_codes[0] if wfo.reason_codes else "review_required"
    return primary_code, wfo.explanation, hints


def _wcvp_review_reason(
    match: IdentityMatchResult,
    wcvp_version: str,
    *,
    wfo_linked: bool = True,
) -> tuple[str, str, list[RecheckCandidateHint]]:
    v16 = match.wcvp_v16
    code = wcvp_review_code(match)
    hints = _candidate_hints(v16.candidates, provider="wcvp_v16")
    prefix = "WFO is linked, but " if wfo_linked else ""
    if code == "synthetic_evidence_present":
        return (
            code,
            "Synthetic Golden fixture evidence is preserved and skipped by bulk recheck.",
            [],
        )
    if match.disagreements:
        return code, match.disagreements[0].message, hints
    if code == "wcvp_homonym_ambiguity":
        return (
            code,
            f"{prefix}{len(v16.candidates)} homonyms match in WCVP v{wcvp_version}.",
            hints,
        )
    if code == "wcvp_synonym_ineligible" and v16.selected_candidate is not None:
        acc = v16.selected_candidate.accepted_scientific_name
        return (
            code,
            f"{prefix}WCVP v{wcvp_version} treats this name as a synonym of {acc}.",
            hints,
        )
    if code == "wcvp_no_match":
        sentence = (
            f"WFO is linked, but no matching record was found in WCVP v{wcvp_version}."
            if wfo_linked
            else f"No matching record was found in WCVP v{wcvp_version}."
        )
        return code, sentence, hints
    return (
        code,
        f"{prefix}WCVP v{wcvp_version} requires manual review: {v16.explanation}",
        hints,
    )


def _blocking_disagreement(match: IdentityMatchResult) -> CrossSourceDisagreement | None:
    """Formatting alone (hybrid or rank notation) never needs the owner's review."""
    return next(
        (item for item in match.disagreements if item.kind != "cross_source_formatting_difference"),
        None,
    )


def _evaluate_existing_wfo_link(
    identity: BotanicalIdentity,
    link: WfoLink,
    wfo_metadata: WfoMetadata,
    wfo_nodes: dict[str, WfoTaxon],
    match: IdentityMatchResult,
) -> tuple[str, str | None, str | None]:
    """Return (state, reason_code, reason_sentence) for an identity with an existing WfoLink.

    state is one of: "resolved", "refresh", "review".
    """
    if match.wfo.existing_link_posture == "synthetic_golden":
        # Check if already resolved as-is; never auto-refresh synthetic Golden links.
        try:
            saved = taxonomy_service.link_response(link, identity)
        except ValidationError:
            return (
                "review",
                "synthetic_evidence_present",
                "Synthetic Golden fixture evidence is preserved and skipped by bulk recheck.",
            )
        current_path, path_err = safe_path(wfo_nodes, link.external_id)
        if (
            not saved.stale
            and saved.evidence.source.checksum == wfo_metadata.checksum
            and saved.evidence.source.version == wfo_metadata.version
            and path_err is None
            and current_path == saved.evidence.classification
            and wfo_nodes.get(link.external_id) == saved.evidence.taxon
        ):
            return "resolved", None, None
        return (
            "review",
            "synthetic_evidence_present",
            "Synthetic Golden fixture evidence is preserved and skipped by bulk recheck.",
        )

    saved_link = None
    evidence_valid = True
    try:
        saved_link = taxonomy_service.link_response(link, identity)
    except ValidationError:
        evidence_valid = False

    current_taxon = wfo_nodes.get(link.external_id)
    current_path, path_err = (
        safe_path(wfo_nodes, link.external_id) if current_taxon is not None else ([], "missing")
    )

    if (
        evidence_valid
        and saved_link is not None
        and not saved_link.stale
        and saved_link.evidence.source.checksum == wfo_metadata.checksum
        and saved_link.evidence.source.version == wfo_metadata.version
        and path_err is None
        and bool(current_path)
        and current_path == saved_link.evidence.classification
        and current_taxon == saved_link.evidence.taxon
    ):
        return "resolved", None, None

    # Unresolved cases 2/3/4/5: verify whether safe refresh is possible.
    if current_taxon is None or path_err is not None or not current_path:
        return (
            "review",
            "wfo_linked_taxon_missing",
            f"Linked taxon {link.external_id} is no longer classified in WFO "
            f"{wfo_metadata.version}.",
        )
    if current_taxon.taxonomic_status not in {"accepted", "synonym"}:
        return (
            "review",
            "wfo_status_unplaced",
            f"Linked taxon is now {current_taxon.taxonomic_status} in WFO {wfo_metadata.version}.",
        )

    identity_name_matches = (
        normalize_whitespace(identity.scientific_name).casefold()
        == normalize_whitespace(current_taxon.scientific_name).casefold()
    )

    conflict = _blocking_disagreement(match)
    if not evidence_valid or saved_link is None:
        # Case 2: stored evidence JSON invalid; refresh only if name still matches exactly.
        if identity_name_matches and conflict is None:
            return "refresh", None, None
        return (
            "review",
            "invalid_source_evidence",
            "Stored source evidence is invalid and the identity name does not match "
            "the linked taxon.",
        )

    saved_ev = saved_link.evidence
    if saved_link.stale and not identity_name_matches:
        # Case 3: identity changed since confirmation; refresh only if scientific name matches.
        return (
            "review",
            "identity_name_changed",
            f"Name changed since confirmation (linked to {current_taxon.scientific_name}).",
        )

    if not identity_name_matches:
        return (
            "review",
            "identity_name_differs",
            f"WFO {wfo_metadata.version} now names the linked taxon "
            f"{current_taxon.scientific_name}; review the link.",
        )

    # Check status and classification agreement against the confirmed evidence.
    if current_taxon.taxonomic_status != saved_ev.taxon.taxonomic_status:
        if current_taxon.taxonomic_status == "synonym":
            accepted_name = current_path[-1].scientific_name
            return (
                "review",
                "wfo_status_changed",
                f"WFO {wfo_metadata.version} now treats this taxon as a synonym of "
                f"{accepted_name}.",
            )
        return (
            "review",
            "wfo_status_changed",
            f"WFO {wfo_metadata.version} changed the linked taxon status to "
            f"{current_taxon.taxonomic_status}.",
        )

    saved_path_ids = [node.source_taxon_id for node in saved_ev.classification]
    current_path_ids = [node.source_taxon_id for node in current_path]
    if current_path_ids != saved_path_ids:
        return (
            "review",
            "wfo_classification_changed",
            f"WFO {wfo_metadata.version} classification for the linked taxon changed; "
            "review the link.",
        )

    if conflict is not None:
        return "review", conflict.kind, conflict.message
    return "refresh", None, None


def _relaxed_wfo_candidate(match: IdentityMatchResult) -> CandidateEvidence | None:
    """ENRICHMENT-005 rules: a cultivar links to its exact accepted species, and among exact
    homonyms the single accepted name wins. Anything else still needs review."""
    wfo = match.wfo
    if match.disagreements:
        return None
    codes = set(wfo.reason_codes)
    candidate: CandidateEvidence | None = None
    if wfo.outcome == "review_required" and codes == {"cultivar_species_anchor"}:
        candidate = wfo.selected_candidate
    elif wfo.outcome == "ambiguous" and codes <= {
        "homonym_ambiguity",
        "authorship_advisory_disambiguation",
    }:
        # A mixture of unplaced and other exact names still needs an owner decision.
        if any(item.taxonomic_status.casefold() == "unplaced" for item in wfo.candidates):
            return None
        accepted = [
            item
            for item in wfo.candidates
            if item.taxonomic_status.casefold() == "accepted" and item.provider_eligible
        ]
        candidate = accepted[0] if len(accepted) == 1 else None
        # The user's authorship pointed at a different homonym: never relink silently.
        advisory = wfo.advisory_authorship_candidate_id
        if candidate is not None and advisory is not None and advisory != candidate.external_id:
            candidate = None
    if (
        candidate is None
        or candidate.authorship_relation == "mismatch"
        or candidate.taxonomic_status.casefold() != "accepted"
        or candidate.match_basis != "exact_literal"
        or not candidate.provider_eligible
        or is_synthetic_golden_candidate(candidate)
    ):
        return None
    return candidate


def _excluded_sources(database: Session, identity_ids: Sequence[UUID]) -> set[tuple[UUID, str]]:
    from florabase.enrichment_sources.model import EnrichmentSourceState

    if not identity_ids:
        return set()
    return {
        (row.identity_id, row.source_key)
        for row in database.execute(
            select(EnrichmentSourceState.identity_id, EnrichmentSourceState.source_key).where(
                EnrichmentSourceState.identity_id.in_(identity_ids),
                EnrichmentSourceState.excluded.is_(True),
            )
        )
    }


def _disabled_sources(database: Session) -> set[str]:
    from florabase.enrichment_sources.state import disabled_keys

    return disabled_keys(database)


def preview_recheck(
    database: Session,
    payload: TaxonomyRecheckPreviewRequest,
    wfo_source: WfoSource,
    wcvp_source: WcvpSource | None,
    actor: AuthenticatedActor | None,
    *,
    wcvp_v15_source: WcvpSource | None = None,
    report_wcvp_review: bool = False,
    include_unplaced_wfo: bool = False,
    unplaced_wfo_ids: set[UUID] | None = None,
) -> TaxonomyRecheckPreviewResponse:
    """Compute read-only recheck outcomes and a stateless HMAC confirmation token.

    Without an actor (automatic refresh) there is no token, so nothing can be applied from it.

    Sources the owner excluded on a record (ENRICHMENT-005) are left alone.
    """
    try:
        wfo_metadata = wfo_source.metadata()
    except WfoSourcePreparingError as error:
        return TaxonomyRecheckPreviewResponse(
            scope=payload.scope,
            source_available=False,
            source_preparing=True,
            source_message=str(error),
            counts=RecheckCounts(),
        )
    except WfoSourceUnavailableError as error:
        return TaxonomyRecheckPreviewResponse(
            scope=payload.scope,
            source_available=False,
            source_preparing=False,
            source_message=str(error),
            counts=RecheckCounts(),
        )

    wcvp_metadata, wcvp_available, wcvp_preparing = probe_wcvp(wcvp_source)
    target_rows = _load_target_identities(database, payload)
    if not target_rows:
        token = (
            build_confirmation_token(
                actor,
                wfo_metadata.checksum,
                wcvp_metadata.checksum if wcvp_metadata else None,
                [],
            )
            if actor is not None
            else None
        )
        return TaxonomyRecheckPreviewResponse(
            scope=payload.scope,
            source_available=True,
            wfo_version=wfo_metadata.version,
            wfo_checksum=wfo_metadata.checksum,
            wcvp_available=wcvp_available,
            wcvp_preparing=wcvp_preparing,
            wcvp_version=wcvp_metadata.version if wcvp_metadata else None,
            wcvp_checksum=wcvp_metadata.checksum if wcvp_metadata else None,
            counts=RecheckCounts(),
            confirmation_token=token,
        )

    selected_ids = [identity.id for identity, _ in target_rows]
    wfo_links = {
        link.identity_id: link
        for link in database.scalars(select(WfoLink).where(WfoLink.identity_id.in_(selected_ids)))
    }
    wcvp_links = {
        link.identity_id: link
        for link in database.scalars(select(WcvpLink).where(WcvpLink.identity_id.in_(selected_ids)))
    }
    gbif_links = {
        link.botanical_identity_id: link
        for link in database.scalars(
            select(ExternalTaxonLink)
            .where(
                ExternalTaxonLink.botanical_identity_id.in_(selected_ids),
                ExternalTaxonLink.provider == "gbif",
            )
            .execution_options(populate_existing=True)
        )
    }

    excluded = _excluded_sources(database, selected_ids)
    disabled = _disabled_sources(database)
    match_inputs: list[IdentityMatchInput] = []
    for identity, retained in target_rows:
        links: dict[Literal["wfo", "wcvp", "gbif"], ExistingLinkInput] = {}
        wfo_row = wfo_links.get(identity.id)
        if wfo_row is not None:
            links["wfo"] = _wfo_link_input(wfo_row, identity)
        wcvp_row = wcvp_links.get(identity.id)
        if (
            wcvp_row is not None
            and "wcvp" not in disabled
            and (identity.id, "wcvp") not in excluded
        ):
            links["wcvp"] = _wcvp_link_input(wcvp_row, identity)
        gbif_row = gbif_links.get(identity.id)
        if gbif_row is not None:
            links["gbif"] = _gbif_link_input(gbif_row, identity)
        match_inputs.append(
            IdentityMatchInput(
                identity_id=identity.id,
                scientific_name=identity.scientific_name,
                cultivar_name=identity.cultivar_name,
                common_name=identity.common_name,
                authorship=identity.authorship,
                updated_at=identity.updated_at,
                represented=retained > 0,
                retained_records=retained,
                existing_links=links,
            )
        )

    wfo_nodes = (
        wfo_source.hierarchy([link.external_id for link in wfo_links.values()]) if wfo_links else {}
    )
    # Inactive Kew evidence must not influence WFO decisions for this identity.
    active_inputs = []
    inactive_inputs = []
    for item in match_inputs:
        if "wcvp" in disabled or (item.identity_id, "wcvp") in excluded:
            inactive_inputs.append(item)
        else:
            active_inputs.append(item)
    results_by_id: dict[UUID, IdentityMatchResult] = {}
    for inputs, source in (
        (active_inputs, wcvp_source if wcvp_available else None),
        (inactive_inputs, None),
    ):
        if not inputs:
            continue
        batch_report = discover_and_classify(
            inputs,
            wfo_source=wfo_source,
            wcvp_v16_source=source,
            wcvp_v15_source=wcvp_v15_source if source is not None else None,
            include_fuzzy_advisory=True,
            include_results=True,
        )
        results_by_id.update(
            (res.identity.identity_id, res)
            for res in batch_report.results
            if res.identity.identity_id is not None
        )

    counts = RecheckCounts(total=len(target_rows))
    actions: list[RecheckActionItem] = []
    review_items: list[RecheckReviewItem] = []

    def _add_review(
        identity: BotanicalIdentity,
        reason_code: str,
        reason_sentence: str,
        candidates: list[RecheckCandidateHint],
    ) -> None:
        counts.review += 1
        review_items.append(
            RecheckReviewItem(
                identity_id=identity.id,
                display_label=_display_label(identity.scientific_name, identity.cultivar_name),
                scientific_name=identity.scientific_name,
                cultivar_name=identity.cultivar_name,
                common_name=identity.common_name,
                reason_code=reason_code,
                reason_sentence=reason_sentence,
                candidates=candidates,
            )
        )

    for identity, _retained in target_rows:
        match = results_by_id[identity.id]
        if (identity.id, "wfo") in excluded:
            counts.excluded += 1
            continue
        wfo_link = wfo_links.get(identity.id)
        wcvp_link = (
            wcvp_links.get(identity.id)
            if "wcvp" not in disabled and (identity.id, "wcvp") not in excluded
            else None
        )

        if wfo_link is None and "wfo" in disabled:
            counts.excluded += 1
            continue
        if wfo_link is not None:
            wfo_state, reason_code, reason_sentence = _evaluate_existing_wfo_link(
                identity, wfo_link, wfo_metadata, wfo_nodes, match
            )
            if "wfo" in disabled and wfo_state != "resolved":
                counts.excluded += 1
                continue
            if wfo_state == "refresh":
                counts.refresh += 1
                actions.append(
                    RecheckActionItem(
                        identity_id=identity.id,
                        outcome="refresh",
                        target_wfo_id=wfo_link.external_id,
                        identity_updated_at=identity.updated_at,
                        expected_wfo_version=wfo_link.version,
                    )
                )
                continue
            if wfo_state == "review":
                _add_review(
                    identity,
                    reason_code or "review_required",
                    reason_sentence or "Linked taxon requires manual review.",
                    _candidate_hints(match.wfo.candidates, provider="wfo"),
                )
                continue

            # WFO is resolved; check WCVP if absent and WCVP v16 is available.
            if (
                wcvp_link is None
                and wcvp_available
                and wcvp_metadata is not None
                and (identity.id, "wcvp") not in excluded
                and "wcvp" not in disabled
            ):
                cand = auto_linkable_wcvp_candidate(match, wfo_nodes.get(wfo_link.external_id))
                if cand is not None:
                    counts.wcvp += 1
                    actions.append(
                        RecheckActionItem(
                            identity_id=identity.id,
                            outcome="wcvp",
                            target_wcvp_id=cand.external_id,
                            identity_updated_at=identity.updated_at,
                            expected_wfo_version=wfo_link.version,
                        )
                    )
                    continue
                is_catalog_badge = (
                    isinstance(wfo_link.evidence, dict)
                    and wfo_link.evidence.get("method") == "catalog_selection"
                )
                if is_catalog_badge or report_wcvp_review:
                    wcvp_code, wcvp_sentence, wcvp_hints = _wcvp_review_reason(
                        match, wcvp_metadata.version
                    )
                    _add_review(identity, wcvp_code, wcvp_sentence, wcvp_hints)
                    continue

            counts.ok += 1
            continue

        # No existing WfoLink (case 1).
        wfo_out: ProviderMatchOutcome = match.wfo
        wfo_cand = wfo_out.selected_candidate
        can_auto_link = (
            wfo_out.outcome == "auto_eligible"
            and wfo_out.auto_confirm_eligible
            and wfo_cand is not None
            and wfo_cand.taxonomic_status.casefold() == "accepted"
            and not is_synthetic_golden_candidate(wfo_cand)
            and not match.disagreements
        )
        if not can_auto_link:
            wfo_cand = _relaxed_wfo_candidate(match)
            can_auto_link = wfo_cand is not None
        if can_auto_link and wfo_cand is not None:
            counts.link += 1
            actions.append(
                RecheckActionItem(
                    identity_id=identity.id,
                    outcome="link",
                    target_wfo_id=wfo_cand.external_id,
                    identity_updated_at=identity.updated_at,
                    expected_wfo_version=None,
                )
            )
        elif wfo_all_exact_unplaced(wfo_out) and "wfo" not in disabled:
            # A Kew-only retry also needs the WFO outcome, without counting the name twice.
            if unplaced_wfo_ids is not None:
                unplaced_wfo_ids.add(identity.id)
            if wcvp_link is not None:
                if include_unplaced_wfo:
                    code, sentence, hints = _wfo_review_reason(match, wfo_metadata.version)
                    _add_review(identity, code, sentence, hints)
                elif enrichment_service.is_identity_snapshot_stale(
                    wcvp_link.identity_snapshot, identity
                ):
                    _add_review(
                        identity,
                        "identity_name_changed",
                        KEW_NAME_CHANGED_REASON,
                        [],
                    )
                else:
                    counts.ok += 1
            elif (
                wcvp_available
                and wcvp_metadata is not None
                and (identity.id, "wcvp") not in excluded
                and "wcvp" not in disabled
            ):
                cand = auto_linkable_wcvp_candidate(match, None)
                if cand is not None:
                    counts.wcvp += 1
                    actions.append(
                        RecheckActionItem(
                            identity_id=identity.id,
                            outcome="wcvp",
                            target_wcvp_id=cand.external_id,
                            identity_updated_at=identity.updated_at,
                            expected_wfo_version=None,
                        )
                    )
                else:
                    wcvp_code, wcvp_sentence, wcvp_hints = _wcvp_review_reason(
                        match, wcvp_metadata.version, wfo_linked=False
                    )
                    if report_wcvp_review or wcvp_code != "wcvp_no_match":
                        _add_review(identity, wcvp_code, wcvp_sentence, wcvp_hints)
                    elif include_unplaced_wfo:
                        code, sentence, hints = _wfo_review_reason(match, wfo_metadata.version)
                        _add_review(identity, code, sentence, hints)
                    else:
                        counts.ok += 1
            elif include_unplaced_wfo:
                code, sentence, hints = _wfo_review_reason(match, wfo_metadata.version)
                _add_review(identity, code, sentence, hints)
            else:
                counts.ok += 1
        else:
            code, sentence, hints = _wfo_review_reason(match, wfo_metadata.version)
            _add_review(identity, code, sentence, hints)

    token = (
        build_confirmation_token(
            actor,
            wfo_metadata.checksum,
            wcvp_metadata.checksum if wcvp_metadata else None,
            actions,
        )
        if actor is not None
        else None
    )
    return TaxonomyRecheckPreviewResponse(
        scope=payload.scope,
        source_available=True,
        wfo_version=wfo_metadata.version,
        wfo_checksum=wfo_metadata.checksum,
        wcvp_available=wcvp_available,
        wcvp_preparing=wcvp_preparing,
        wcvp_version=wcvp_metadata.version if wcvp_metadata else None,
        wcvp_checksum=wcvp_metadata.checksum if wcvp_metadata else None,
        counts=counts,
        actions=actions,
        review_items=review_items,
        confirmation_token=token,
    )


def _preserved_method(link: WfoLink) -> TaxonomyConfirmMethod | None:
    raw = link.evidence.get("method") if isinstance(link.evidence, dict) else None
    if isinstance(raw, str) and raw in _VALID_CONFIRM_METHODS:
        return cast(TaxonomyConfirmMethod, raw)
    return None


def refresh_link(
    database: Session,
    link: WfoLink,
    identity_updated_at: datetime,
    wfo_metadata: WfoMetadata,
    wfo_source: WfoSource,
    *,
    automatic: bool = False,
) -> None:
    """Rewrite the evidence of the same linked taxon; ``confirm`` locks and revalidates.

    An automatic refresh never edits the identity itself: bumping it would outdate its WCVP link.
    """
    taxonomy_service.confirm(
        database,
        link.identity_id,
        TaxonomyLinkWrite(
            source_taxon_id=link.external_id,
            checksum=wfo_metadata.checksum,
            expected_version=link.version,
            identity_updated_at=identity_updated_at,
        ),
        wfo_source,
        method=_preserved_method(link),
        last_recheck=TaxonomyRecheckAudit(
            method="bulk_recheck",
            at=datetime.now(UTC),
            wfo_version=wfo_metadata.version,
        ),
        fill_authorship=not automatic,
    )


def _count_wcvp_follow_ups(
    database: Session,
    linked_pairs: Sequence[tuple[UUID, str]],
    wfo_metadata: WfoMetadata,
    wfo_source: WfoSource,
    wcvp_source: WcvpSource | None,
    wcvp_metadata: WcvpSourceMetadata | None,
) -> int:
    if not linked_pairs or wcvp_source is None or wcvp_metadata is None:
        return 0
    if "wcvp" in _disabled_sources(database):
        return 0
    identity_ids = [identity_id for identity_id, _ in linked_pairs]
    excluded = _excluded_sources(database, identity_ids)
    existing_wcvp = set(
        database.scalars(select(WcvpLink.identity_id).where(WcvpLink.identity_id.in_(identity_ids)))
    )
    candidates = [
        (iid, wid)
        for iid, wid in linked_pairs
        if iid not in existing_wcvp
        and (iid, "wcvp") not in excluded
        and (iid, "wfo") not in excluded
    ]
    if not candidates:
        return 0
    wfo_ids = list(dict.fromkeys(wid for _, wid in candidates))
    nodes = wfo_source.hierarchy(wfo_ids)
    unique_resolved: dict[str, tuple[WfoTaxon, list[WfoTaxon]]] = {}
    for wid in wfo_ids:
        taxon = nodes.get(wid)
        if taxon is None or taxon.taxonomic_status != "accepted":
            continue
        classification, err = safe_path(nodes, wid)
        if err is None and classification:
            unique_resolved[wid] = (taxon, classification)
    if not unique_resolved:
        return 0
    outcomes = _classify_resolved_against_wcvp(
        unique_resolved, wfo_metadata, wcvp_source, wcvp_metadata
    )
    count = 0
    for _iid, wid in candidates:
        res = outcomes.get(wid)
        if res is None:
            continue
        if auto_linkable_wcvp_candidate(res, unique_resolved[wid][0]) is not None:
            count += 1
    return count


def apply_recheck(
    database: Session,
    payload: TaxonomyRecheckApplyRequest,
    wfo_source: WfoSource,
    wcvp_source: WcvpSource | None,
    actor: AuthenticatedActor,
    *,
    wcvp_v15_source: WcvpSource | None = None,
) -> TaxonomyRecheckApplyResponse:
    """Revalidate token and commit each selected recheck action per identity."""
    wfo_metadata = wfo_source.metadata()
    wcvp_metadata, _wcvp_available, _ = probe_wcvp(wcvp_source)
    wcvp_checksum = wcvp_metadata.checksum if wcvp_metadata else None

    if not verify_confirmation_token(
        actor,
        wfo_metadata.checksum,
        wcvp_checksum,
        payload.actions,
        payload.confirmation_token,
    ):
        raise taxonomy_service.TaxonomyConflictError(
            "Recheck preview expired, was modified, or the reference snapshot changed. "
            "Run preview again."
        )

    return apply_recheck_actions(
        database,
        payload.actions,
        payload.outcomes,
        wfo_source,
        wcvp_source,
        wcvp_v15_source=wcvp_v15_source,
        identity_ids=payload.identity_ids,
        actor_user_id=actor.user_id,
    )


def apply_recheck_actions(
    database: Session,
    actions: Sequence[RecheckActionItem],
    outcomes: Sequence[RecheckActionOutcome],
    wfo_source: WfoSource,
    wcvp_source: WcvpSource | None,
    *,
    wcvp_v15_source: WcvpSource | None = None,
    identity_ids: Sequence[UUID] | None = None,
    actor_user_id: UUID | None = None,
) -> TaxonomyRecheckApplyResponse:
    """Commit pre-computed recheck actions per identity (internal; HTTP uses apply_recheck)."""
    wfo_metadata = wfo_source.metadata()
    wcvp_metadata, wcvp_available, _ = probe_wcvp(wcvp_source)

    selected_outcomes = set(outcomes)
    selected_ids = set(identity_ids) if identity_ids is not None else None
    # A signed preview can outlive a change to the owner's source preferences.
    disabled = _disabled_sources(database)
    excluded = _excluded_sources(database, [action.identity_id for action in actions])

    def inactive(action: RecheckActionItem) -> bool:
        if (action.identity_id, "wfo") in excluded:
            return True
        if action.outcome != "wcvp":
            return "wfo" in disabled
        # A resolved WFO link remains usable when automatic WFO lookup is off.
        return (
            "wcvp" in disabled
            or (action.identity_id, "wcvp") in excluded
            or (action.expected_wfo_version is None and "wfo" in disabled)
        )

    preloaded_wcvp_synonyms = None
    if wcvp_available and wcvp_source is not None and "wcvp" in selected_outcomes:
        target_wcvp_ids = [
            action.target_wcvp_id
            for action in actions
            if action.outcome == "wcvp"
            and action.target_wcvp_id is not None
            and not inactive(action)
            and (selected_ids is None or action.identity_id in selected_ids)
        ]
        if target_wcvp_ids:
            try:
                preloaded_wcvp_synonyms = wcvp_source.synonyms_by_accepted_ids(target_wcvp_ids)
            except WcvpSourceUnavailableError:
                preloaded_wcvp_synonyms = None
    results: list[RecheckApplyEntry] = []
    newly_linked: list[tuple[UUID, str]] = []

    for action in actions:
        if action.outcome not in selected_outcomes:
            continue
        if selected_ids is not None and action.identity_id not in selected_ids:
            continue
        if inactive(action):
            results.append(
                RecheckApplyEntry(
                    identity_id=action.identity_id,
                    outcome=action.outcome,
                    status="skipped_changed",
                    message="Source disabled or excluded since preview.",
                )
            )
            continue

        try:
            identity = database.scalar(
                select(BotanicalIdentity)
                .where(BotanicalIdentity.id == action.identity_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if (
                identity is None
                or identity.merged_into_id is not None
                or identity.updated_at != action.identity_updated_at
            ):
                database.rollback()
                results.append(
                    RecheckApplyEntry(
                        identity_id=action.identity_id,
                        outcome=action.outcome,
                        status="skipped_changed",
                        message="Identity changed since preview.",
                    )
                )
                continue

            link = database.get(WfoLink, action.identity_id, populate_existing=True)
            current_wfo_version = link.version if link is not None else None
            if current_wfo_version != action.expected_wfo_version:
                database.rollback()
                results.append(
                    RecheckApplyEntry(
                        identity_id=action.identity_id,
                        outcome=action.outcome,
                        status="skipped_changed",
                        message="Taxonomy link changed since preview.",
                    )
                )
                continue

            if action.outcome == "refresh":
                if (
                    link is None
                    or action.target_wfo_id is None
                    or link.external_id != action.target_wfo_id
                ):
                    database.rollback()
                    results.append(
                        RecheckApplyEntry(
                            identity_id=action.identity_id,
                            outcome=action.outcome,
                            status="skipped_changed",
                            message="Taxonomy link changed since preview.",
                        )
                    )
                    continue
                refresh_link(database, link, action.identity_updated_at, wfo_metadata, wfo_source)
                database.commit()
                results.append(
                    RecheckApplyEntry(
                        identity_id=action.identity_id,
                        outcome="refresh",
                        status="applied",
                    )
                )
            elif action.outcome == "link":
                if link is not None or action.target_wfo_id is None:
                    database.rollback()
                    results.append(
                        RecheckApplyEntry(
                            identity_id=action.identity_id,
                            outcome=action.outcome,
                            status="skipped_changed",
                            message="Taxonomy link already exists.",
                        )
                    )
                    continue
                taxonomy_service.confirm(
                    database,
                    action.identity_id,
                    TaxonomyLinkWrite(
                        source_taxon_id=action.target_wfo_id,
                        checksum=wfo_metadata.checksum,
                        expected_version=None,
                        identity_updated_at=action.identity_updated_at,
                    ),
                    wfo_source,
                    method="bulk_recheck",
                )
                record_state(database, action.identity_id, "wfo", SourceResult("linked"))
                database.commit()
                newly_linked.append((action.identity_id, action.target_wfo_id))
                results.append(
                    RecheckApplyEntry(
                        identity_id=action.identity_id,
                        outcome="link",
                        status="applied",
                    )
                )
            else:  # wcvp
                existing_wcvp = database.get(WcvpLink, action.identity_id, populate_existing=True)
                if existing_wcvp is not None:
                    database.rollback()
                    results.append(
                        RecheckApplyEntry(
                            identity_id=action.identity_id,
                            outcome="wcvp",
                            status="skipped_changed",
                            message="WCVP link already exists.",
                        )
                    )
                    continue
                if (
                    not wcvp_available
                    or wcvp_source is None
                    or wcvp_metadata is None
                    or action.target_wcvp_id is None
                ):
                    database.rollback()
                    results.append(
                        RecheckApplyEntry(
                            identity_id=action.identity_id,
                            outcome="wcvp",
                            status="failed",
                            message="WCVP reference source is unavailable.",
                        )
                    )
                    continue
                if link is None:
                    # GBIF evidence and the optional historical index can change without
                    # changing the identity. Repeat the decision under the identity lock.
                    current = preview_recheck(
                        database,
                        TaxonomyRecheckPreviewRequest(identity_ids=[action.identity_id]),
                        wfo_source,
                        wcvp_source,
                        None,
                        wcvp_v15_source=wcvp_v15_source,
                    )
                    if current.actions != [action]:
                        database.rollback()
                        results.append(
                            RecheckApplyEntry(
                                identity_id=action.identity_id,
                                outcome="wcvp",
                                status="skipped_changed",
                                message="The Kew match changed since preview. Run preview again.",
                            )
                        )
                        continue
                enrichment_service.confirm_link(
                    database,
                    action.identity_id,
                    action.target_wcvp_id,
                    wcvp_metadata.checksum,
                    wcvp_source,
                )
                kew_data.sync_wcvp_kew_data(
                    database,
                    action.identity_id,
                    wcvp_source,
                    preloaded_synonyms=preloaded_wcvp_synonyms,
                )
                proposal_id: UUID | None = None
                add_place_ids: list[UUID] = []
                if not enrichment_service.current_ids(database, action.identity_id):
                    proposal = enrichment_service.propose(database, action.identity_id, wcvp_source)
                    add_place_ids = [
                        choice.place_id for choice in proposal.choices if choice.change == "ADD"
                    ]
                    if add_place_ids:
                        proposal_id = proposal.id
                if link is None:
                    # Recheck and Retry Kew can bypass the WFO source runner. Replace the
                    # previous release's review task in the same transaction as the new link.
                    record_state(
                        database,
                        action.identity_id,
                        "wfo",
                        SourceResult("not_found", "wfo_status_unplaced"),
                    )
                    record_state(database, action.identity_id, "wcvp", SourceResult("linked"))
                # Commit the link/proposal first so apply() acquires GeographicPlace locks
                # before BotanicalIdentity in the canonical lock order (R2).
                database.commit()

                applied_places = 0
                wcvp_message: str | None = None
                if proposal_id is not None and add_place_ids:
                    try:
                        application = enrichment_service.apply(
                            database,
                            action.identity_id,
                            proposal_id,
                            ApplyWrite(selected_place_ids=add_place_ids),
                        )
                        database.commit()
                        applied_places = len(application.added)
                    except EnrichmentConflictError:
                        database.rollback()
                        applied_places = 0
                        wcvp_message = (
                            "WCVP link confirmed; native range proposal was skipped due to a "
                            "concurrent change."
                        )
                    except Exception:
                        database.rollback()
                        logger.exception(
                            "WCVP link confirmed for identity %s, but native range apply failed",
                            action.identity_id,
                        )
                        applied_places = 0
                        wcvp_message = (
                            "WCVP link confirmed, but native range could not be applied "
                            "automatically."
                        )
                try:
                    with database.begin_nested():
                        apply_wcvp_origin_distribution_if_empty(
                            database,
                            action.identity_id,
                            wcvp_source,
                            actor_user_id=actor_user_id,
                        )
                    database.commit()
                except ProfileEnrichmentConflictError:
                    database.rollback()
                if link is None:
                    gap = enrichment_service.range_gap(database, action.identity_id, wcvp_source)
                    if gap:
                        record_state(
                            database, action.identity_id, "wcvp", SourceResult("linked", *gap)
                        )
                        database.commit()
                results.append(
                    RecheckApplyEntry(
                        identity_id=action.identity_id,
                        outcome="wcvp",
                        status="applied",
                        message=wcvp_message,
                        native_range_applied=applied_places,
                    )
                )
        except (
            taxonomy_service.TaxonomyConflictError,
            taxonomy_service.TaxonomyNotFoundError,
            EnrichmentConflictError,
            EnrichmentNotFoundError,
            WfoSourceUnavailableError,
            WcvpSourceUnavailableError,
        ) as error:
            database.rollback()
            results.append(
                RecheckApplyEntry(
                    identity_id=action.identity_id,
                    outcome=action.outcome,
                    status="failed",
                    message=str(error),
                )
            )
        except Exception:
            database.rollback()
            logger.exception("Bulk taxonomy recheck failed for identity %s", action.identity_id)
            results.append(
                RecheckApplyEntry(
                    identity_id=action.identity_id,
                    outcome=action.outcome,
                    status="failed",
                    message="Could not apply taxonomy recheck change.",
                )
            )

    follow_up_count = _count_wcvp_follow_ups(
        database, newly_linked, wfo_metadata, wfo_source, wcvp_source, wcvp_metadata
    )
    return TaxonomyRecheckApplyResponse(
        applied=sum(1 for entry in results if entry.status == "applied"),
        skipped_changed=sum(1 for entry in results if entry.status == "skipped_changed"),
        failed=sum(1 for entry in results if entry.status == "failed"),
        wcvp_follow_up_count=follow_up_count,
        results=results,
    )
