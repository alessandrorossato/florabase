"""Owner-only enrichment diagnostics and botanical name diagnosis (ENRICHMENT-008)."""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from florabase.botanical_identities.model import BotanicalIdentity
from florabase.botanical_matching.discovery import match_collection_identities
from florabase.botanical_matching.normalizer import (
    HYBRID_SIGN,
    analyze_identity_name,
    normalize_whitespace,
)
from florabase.botanical_matching.schemas import CandidateEvidence
from florabase.enrichment_sources.model import EnrichmentSourceState
from florabase.enrichment_sources.online_sources import wikidata_gbif_statement
from florabase.enrichment_sources.registry import SOURCES, RunContext
from florabase.enrichment_sources.schemas import (
    DiagnosticCandidate,
    IdentityEnrichmentDiagnosticsResponse,
    NameDiagnosis,
    NameDiagnosisIssue,
    NameSuggestion,
    SourceDiagnosticItem,
    SourceStatus,
)
from florabase.enrichment_sources.state import disabled_keys, wfo_unplaced_reason
from florabase.external_botany import service as external_botany_service
from florabase.taxonomy.model import WfoLink

MAX_DIAGNOSTIC_CANDIDATES = 5
CLOSE_FUZZY_THRESHOLD = 0.85

_INLINE_QUOTED_CAPTURE_RE = re.compile(
    r"(?:\s+(?:cv\.?\s+)?['\u2018]([^'\u2019]+)['\u2019]"
    r"|\s+(?:cv\.?\s+)?[\"\u201c]([^\"\u201d]+)[\"\u201d])\s*$",
    flags=re.IGNORECASE,
)
_INLINE_CV_CAPTURE_RE = re.compile(r"\s+\bcv\.?\s+(.+)$", flags=re.IGNORECASE)


def _extract_inline_cultivar(normalized_scientific_name: str) -> str | None:
    quoted = _INLINE_QUOTED_CAPTURE_RE.search(normalized_scientific_name)
    if quoted is not None:
        raw = quoted.group(1) or quoted.group(2)
        cleaned = normalize_whitespace(raw) if raw else ""
        return cleaned or None
    cv_match = _INLINE_CV_CAPTURE_RE.search(normalized_scientific_name)
    if cv_match is not None:
        cleaned = normalize_whitespace(cv_match.group(1))
        return cleaned or None
    return None


def _canonical_hybrid_stem(stem: str) -> tuple[str, bool]:
    """Normalize ASCII x/X and tight hybrid sign into canonical spaced U+00D7."""
    tokens = [token for token in stem.split(" ") if token]
    if not tokens:
        return stem, False
    out: list[str] = []
    changed = False
    for index, token in enumerate(tokens):
        if (token in {"x", "X"} and index > 0) or (token == "x" and index == 0 and len(tokens) > 1):
            out.append(HYBRID_SIGN)
            changed = True
        elif (token.startswith(HYBRID_SIGN) and len(token) > 1) or (
            token.startswith(("x", "X")) and len(token) > 2 and index == 0 and token[1].isupper()
        ):
            out.extend((HYBRID_SIGN, token[1:]))
            changed = True
        else:
            out.append(token)
    result = " ".join(out)
    return result, changed and result != stem


def diagnose_botanical_name(
    scientific_name: str,
    *,
    authorship: str | None = None,
    cultivar_name: str | None = None,
    wfo_candidates: Sequence[CandidateEvidence] = (),
) -> NameDiagnosis:
    """Inspect a botanical identity name and propose a clean structured edit when fixable."""
    analysis = analyze_identity_name(scientific_name, cultivar_name)
    issues: list[NameDiagnosisIssue] = []

    if (
        scientific_name.strip() != analysis.normalized_scientific_name
        or scientific_name != scientific_name.strip()
    ):
        issues.append("extra_whitespace")

    extracted_cultivar: str | None = None
    if analysis.inline_cultivar_syntax:
        extracted_cultivar = _extract_inline_cultivar(analysis.normalized_scientific_name)
        issues.append("inline_cultivar")

    if analysis.extracted_authorship:
        issues.append("inline_authorship")

    if analysis.rank_marker_canonicalized:
        issues.append("rank_notation")

    canonical_stem = analysis.canonical_stem
    hybrid_stem, hybrid_changed = _canonical_hybrid_stem(canonical_stem)
    if hybrid_changed:
        issues.append("hybrid_notation")
        canonical_stem = hybrid_stem

    suggested_scientific = canonical_stem
    suggested_authorship = authorship or analysis.extracted_authorship
    suggested_cultivar = cultivar_name or extracted_cultivar

    has_structural_fix = bool(issues) and (
        suggested_scientific != scientific_name
        or suggested_authorship != authorship
        or suggested_cultivar != cultivar_name
    )

    suggestion: NameSuggestion | None = None
    if has_structural_fix:
        suggestion = NameSuggestion(
            scientific_name=suggested_scientific,
            authorship=suggested_authorship,
            cultivar_name=suggested_cultivar,
        )
    else:
        accepted_fuzzy = [
            cand
            for cand in wfo_candidates
            if cand.match_basis == "fuzzy_genus_fallback"
            and cand.taxonomic_status.casefold() == "accepted"
            and cand.provider_eligible
            and cand.similarity_score is not None
            and cand.similarity_score >= CLOSE_FUZZY_THRESHOLD
        ]
        if len(accepted_fuzzy) == 1:
            best = accepted_fuzzy[0]
            if best.scientific_name.casefold() != analysis.normalized_scientific_name.casefold():
                issues.append("close_match_suggestion")
                suggestion = NameSuggestion(
                    scientific_name=best.scientific_name,
                    authorship=authorship or (best.authorship or None),
                    cultivar_name=cultivar_name,
                )

    return NameDiagnosis(
        raw_scientific_name=scientific_name,
        normalized_scientific_name=analysis.normalized_scientific_name,
        canonical_stem=canonical_stem,
        extracted_authorship=analysis.extracted_authorship,
        extracted_cultivar=extracted_cultivar,
        cultivar_stripped=analysis.inline_cultivar_syntax,
        issues=issues,
        suggestion=suggestion,
    )


def _to_diagnostic_candidates(
    candidates: Sequence[CandidateEvidence],
) -> list[DiagnosticCandidate]:
    return [
        DiagnosticCandidate(
            external_id=item.external_id,
            scientific_name=item.scientific_name,
            authorship=item.authorship or None,
            taxonomic_status=item.taxonomic_status or None,
            match_basis=item.match_basis,
            similarity_score=item.similarity_score,
        )
        for item in candidates[:MAX_DIAGNOSTIC_CANDIDATES]
    ]


def _matcher_input_for_source(
    source_key: str,
    identity: BotanicalIdentity,
    *,
    canonical_stem: str,
    wfo_link: WfoLink | None,
    gbif_external_id: str | None,
    wikidata_qid: str | None,
) -> str | None:
    if source_key == "wfo":
        return canonical_stem
    if source_key == "wcvp":
        if wfo_link is not None:
            taxon = wfo_link.evidence.get("taxon") if isinstance(wfo_link.evidence, dict) else None
            if isinstance(taxon, dict):
                sci = taxon.get("scientific_name")
                if isinstance(sci, str):
                    return sci
        return canonical_stem
    if source_key == "gbif":
        return (
            f"{identity.scientific_name} {identity.authorship}".strip()
            if identity.authorship
            else identity.scientific_name
        )
    if source_key == "wikidata":
        if wfo_link is not None:
            return f"P7715={wfo_link.external_id}"
        if gbif_external_id is not None:
            return "=".join(wikidata_gbif_statement(gbif_external_id))
        return None
    if source_key in {"wikipedia", "commons"}:
        return wikidata_qid
    return None


def build_identity_diagnostics(
    context: RunContext,
    identity_id: UUID,
) -> IdentityEnrichmentDiagnosticsResponse:
    """Build owner-only read-only diagnostics for every enrichment source of an identity."""
    from florabase.enrichment_sources.service import SourceNotFoundError

    database: Session = context.database
    identity = database.get(BotanicalIdentity, identity_id)
    if identity is None or identity.merged_into_id is not None:
        raise SourceNotFoundError(str(identity_id))

    states = {
        row.source_key: row
        for row in database.scalars(
            select(EnrichmentSourceState).where(EnrichmentSourceState.identity_id == identity_id)
        )
    }
    disabled = disabled_keys(database)
    wfo_link = database.get(WfoLink, identity_id)
    gbif_link = external_botany_service.get_link(database, identity_id)
    gbif_external_id = (
        gbif_link.external_id
        if gbif_link is not None and not external_botany_service.link_outdated(gbif_link, identity)
        else None
    )
    wd_state = states.get("wikidata")
    raw_qid = (
        wd_state.details.get("qid")
        if wd_state is not None and isinstance(wd_state.details, dict)
        else None
    )
    wikidata_qid: str | None = raw_qid if isinstance(raw_qid, str) else None

    wfo_candidates: list[CandidateEvidence] = []
    wcvp_candidates: list[CandidateEvidence] = []
    match_report = match_collection_identities(
        database,
        wfo_source=context.wfo_source,
        wcvp_v16_source=context.wcvp_source,
        identity_ids=[identity_id],
        include_fuzzy_advisory=True,
        include_results=True,
    )
    if match_report.results:
        match_result = match_report.results[0]
        wfo_candidates = list(match_result.wfo.candidates)
        wcvp_candidates = list(match_result.wcvp_v16.candidates)

    diagnosis = diagnose_botanical_name(
        identity.scientific_name,
        authorship=identity.authorship,
        cultivar_name=identity.cultivar_name,
        wfo_candidates=wfo_candidates,
    )

    wcvp_state = states.get("wcvp")
    wcvp_linked_active = bool(
        wcvp_state is not None and wcvp_state.status == "linked" and not wcvp_state.excluded
    )
    items: list[SourceDiagnosticItem] = []
    for source in SOURCES:
        state = states.get(source.key)
        availability = source.availability(context)
        candidates: list[DiagnosticCandidate] = []
        if source.key == "wfo":
            candidates = _to_diagnostic_candidates(wfo_candidates)
        elif source.key == "wcvp":
            candidates = _to_diagnostic_candidates(wcvp_candidates)
        reason = state.reason if state else None
        if (
            source.key == "wfo"
            and state is not None
            and state.status == "not_found"
            and state.reason_code == "wfo_status_unplaced"
        ):
            reason = wfo_unplaced_reason(wcvp_linked_active, wcvp_enabled="wcvp" not in disabled)

        items.append(
            SourceDiagnosticItem(
                key=source.key,
                kind=source.kind,
                enabled=source.key not in disabled,
                excluded=bool(state and state.excluded),
                availability=availability,
                status=cast(SourceStatus | None, state.status) if state else None,
                reason_code=state.reason_code if state else None,
                reason=reason,
                checked_at=state.checked_at if state else None,
                matcher_input=_matcher_input_for_source(
                    source.key,
                    identity,
                    canonical_stem=diagnosis.canonical_stem,
                    wfo_link=wfo_link,
                    gbif_external_id=gbif_external_id,
                    wikidata_qid=wikidata_qid,
                ),
                top_candidates=candidates,
            )
        )

    return IdentityEnrichmentDiagnosticsResponse(
        identity_id=identity_id,
        scientific_name=identity.scientific_name,
        authorship=identity.authorship,
        cultivar_name=identity.cultivar_name,
        name_diagnosis=diagnosis,
        sources=items,
    )
