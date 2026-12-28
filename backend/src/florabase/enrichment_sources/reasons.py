"""Canonical enrichment source reason codes (ENRICHMENT-008).

Every ``SourceResult.reason_code`` emitted by an enrichment source, taxonomy recheck,
or online HTTP client must belong to ``KNOWN_REASON_CODES`` so the UI can always render
a translated explanation and a single next action in place.
"""

from __future__ import annotations

KNOWN_REASON_CODES: frozenset[str] = frozenset(
    {
        # Availability / infrastructure
        "preparing",
        "dataset_missing",
        "online_disabled",
        "source_unavailable",
        # Transient / failure
        "rate_limited",
        "provider_rate_limited",
        "provider_unavailable",
        "provider_invalid_response",
        "provider_taxon_not_found",
        "upstream_unavailable",
        "upstream_rejected",
        "request_timeout",
        "connection_error",
        "response_too_large",
        "invalid_response",
        "source_failed",
        "apply_failed",
        "identity_not_found",
        # Prerequisite / dependency missing
        "taxonomy_link_missing",
        "taxon_id_missing",
        "taxon_id_other_name",
        "wikidata_item_missing",
        # No match
        "no_match_found",
        "wcvp_no_match",
        "no_sitelink",
        "article_not_found",
        "disambiguation_page",
        "empty_summary",
        "no_commons_image",
        "commons_file_missing",
        # Taxonomy / WFO / WCVP needs_review
        "homonym_ambiguity",
        "wfo_synonym_matched",
        "cultivar_species_anchor",
        "inline_cultivar_syntax",
        "inline_authorship_advisory",
        "fuzzy_advisory_only",
        "wfo_status_unplaced",
        "wfo_path_unresolved",
        "wfo_classification_unavailable",
        "rank_above_species",
        "rank_mismatch",
        "rank_token_normalized",
        "hybrid_marker_dropped",
        "hybrid_notation_variant",
        "authorship_mismatch",
        "wfo_linked_taxon_missing",
        "wfo_status_changed",
        "wfo_classification_changed",
        "identity_name_changed",
        "identity_name_differs",
        "invalid_source_evidence",
        "synthetic_evidence_present",
        "wcvp_homonym_ambiguity",
        "wcvp_synonym_ineligible",
        "wcvp_rank_ineligible",
        "wcvp_accepted_id_mismatch",
        "wcvp_status_ineligible",
        "wcvp_review_required",
        "wcvp_version_conflict",
        "cross_source_accepted_name_conflict",
        "cross_source_status_divergence",
        "cross_source_formatting_difference",
        "cross_source_conflict",
        "existing_gbif_conflict",
        "native_range_review",
        # Linked, but the native range is missing or incomplete
        "native_range_not_listed",
        "native_range_unplaced",
        "review_required",
        "provider_ineligible",
        # GBIF / Wikidata / Commons review & terminal states
        "multiple_candidates",
        "non_plantae_match",
        "fuzzy_match",
        "name_mismatch",
        "synonym_or_unaccepted",
        "multiple_wikidata_items",
        "photo_suggestion",
        "photo_added",
        "photo_dismissed",
    }
)


def normalize_reason_code(code: str | None) -> str | None:
    """Normalize dynamic provider codes (such as wcvp_status_<status>) to canonical keys."""
    if code is None:
        return None
    if code.startswith("wcvp_status_") and code not in KNOWN_REASON_CODES:
        return "wcvp_status_ineligible"
    return code
