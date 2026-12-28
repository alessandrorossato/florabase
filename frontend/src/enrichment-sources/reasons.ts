import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import type { SourceSetting } from "./api";

const t = getT(enrichmentSourcesCatalog);

/** Canonical enrichment reason codes matching backend enrichment_sources.reasons.KNOWN_REASON_CODES. */
export const KNOWN_REASON_CODES = [
  "preparing",
  "dataset_missing",
  "online_disabled",
  "source_unavailable",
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
  "taxonomy_link_missing",
  "taxon_id_missing",
  "taxon_id_other_name",
  "wikidata_item_missing",
  "no_match_found",
  "wcvp_no_match",
  "no_sitelink",
  "article_not_found",
  "disambiguation_page",
  "empty_summary",
  "no_commons_image",
  "commons_file_missing",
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
  "native_range_not_listed",
  "native_range_unplaced",
  "review_required",
  "provider_ineligible",
  "multiple_candidates",
  "non_plantae_match",
  "fuzzy_match",
  "name_mismatch",
  "synonym_or_unaccepted",
  "multiple_wikidata_items",
  "photo_suggestion",
  "photo_added",
  "photo_dismissed",
] as const;

export type KnownReasonCode = (typeof KNOWN_REASON_CODES)[number];

const KNOWN_REASON_SET: ReadonlySet<string> = new Set(KNOWN_REASON_CODES);

export type ReasonActionKind =
  | "retry"
  | "open_data_sources"
  | "open_wfo_review"
  | "open_gbif_review"
  | "edit_name"
  | "open_native_range"
  | "open_wcvp_review"
  | "review_photo"
  | "none";

export interface ReasonAction {
  kind: Exclude<ReasonActionKind, "none">;
  label: string;
  /** Source key to pass to the retry endpoint when kind === "retry". */
  retrySourceKey?: string;
}

export interface ReasonExplanation {
  headline: string | null;
  detail: string | null;
}

export function normalizeReasonCode(
  code: string | null | undefined,
): KnownReasonCode | null {
  if (!code) return null;
  if (KNOWN_REASON_SET.has(code)) return code as KnownReasonCode;
  if (code.startsWith("wcvp_status_")) return "wcvp_status_ineligible";
  return null;
}

export function reasonText(code: string | null | undefined): string | null {
  const normalized = normalizeReasonCode(code);
  if (!normalized) return null;
  switch (normalized) {
    case "preparing":
      return t("reason.preparing");
    case "dataset_missing":
      return t("reason.dataset_missing");
    case "online_disabled":
      return t("reason.online_disabled");
    case "source_unavailable":
      return t("reason.source_unavailable");
    case "rate_limited":
      return t("reason.rate_limited");
    case "provider_rate_limited":
      return t("reason.provider_rate_limited");
    case "provider_unavailable":
      return t("reason.provider_unavailable");
    case "provider_invalid_response":
      return t("reason.provider_invalid_response");
    case "provider_taxon_not_found":
      return t("reason.provider_taxon_not_found");
    case "upstream_unavailable":
      return t("reason.upstream_unavailable");
    case "upstream_rejected":
      return t("reason.upstream_rejected");
    case "request_timeout":
      return t("reason.request_timeout");
    case "connection_error":
      return t("reason.connection_error");
    case "response_too_large":
      return t("reason.response_too_large");
    case "invalid_response":
      return t("reason.invalid_response");
    case "source_failed":
      return t("reason.source_failed");
    case "apply_failed":
      return t("reason.apply_failed");
    case "identity_not_found":
      return t("reason.identity_not_found");
    case "taxonomy_link_missing":
      return t("reason.taxonomy_link_missing");
    case "taxon_id_missing":
      return t("reason.taxon_id_missing");
    case "taxon_id_other_name":
      return t("reason.taxon_id_other_name");
    case "wikidata_item_missing":
      return t("reason.wikidata_item_missing");
    case "no_match_found":
      return t("reason.no_match_found");
    case "wcvp_no_match":
      return t("reason.wcvp_no_match");
    case "no_sitelink":
      return t("reason.no_sitelink");
    case "article_not_found":
      return t("reason.article_not_found");
    case "disambiguation_page":
      return t("reason.disambiguation_page");
    case "empty_summary":
      return t("reason.empty_summary");
    case "no_commons_image":
      return t("reason.no_commons_image");
    case "commons_file_missing":
      return t("reason.commons_file_missing");
    case "homonym_ambiguity":
      return t("reason.homonym_ambiguity");
    case "wfo_synonym_matched":
      return t("reason.wfo_synonym_matched");
    case "cultivar_species_anchor":
      return t("reason.cultivar_species_anchor");
    case "inline_cultivar_syntax":
      return t("reason.inline_cultivar_syntax");
    case "inline_authorship_advisory":
      return t("reason.inline_authorship_advisory");
    case "fuzzy_advisory_only":
      return t("reason.fuzzy_advisory_only");
    case "wfo_status_unplaced":
      return t("reason.wfo_status_unplaced");
    case "wfo_path_unresolved":
      return t("reason.wfo_path_unresolved");
    case "wfo_classification_unavailable":
      return t("reason.wfo_classification_unavailable");
    case "rank_above_species":
      return t("reason.rank_above_species");
    case "rank_mismatch":
      return t("reason.rank_mismatch");
    case "rank_token_normalized":
      return t("reason.rank_token_normalized");
    case "hybrid_marker_dropped":
      return t("reason.hybrid_marker_dropped");
    case "hybrid_notation_variant":
      return t("reason.hybrid_notation_variant");
    case "authorship_mismatch":
      return t("reason.authorship_mismatch");
    case "wfo_linked_taxon_missing":
      return t("reason.wfo_linked_taxon_missing");
    case "wfo_status_changed":
      return t("reason.wfo_status_changed");
    case "wfo_classification_changed":
      return t("reason.wfo_classification_changed");
    case "identity_name_changed":
      return t("reason.identity_name_changed");
    case "identity_name_differs":
      return t("reason.identity_name_differs");
    case "invalid_source_evidence":
      return t("reason.invalid_source_evidence");
    case "synthetic_evidence_present":
      return t("reason.synthetic_evidence_present");
    case "wcvp_homonym_ambiguity":
      return t("reason.wcvp_homonym_ambiguity");
    case "wcvp_synonym_ineligible":
      return t("reason.wcvp_synonym_ineligible");
    case "wcvp_rank_ineligible":
      return t("reason.wcvp_rank_ineligible");
    case "wcvp_accepted_id_mismatch":
      return t("reason.wcvp_accepted_id_mismatch");
    case "wcvp_status_ineligible":
      return t("reason.wcvp_status_ineligible");
    case "wcvp_review_required":
      return t("reason.wcvp_review_required");
    case "wcvp_version_conflict":
      return t("reason.wcvp_version_conflict");
    case "cross_source_accepted_name_conflict":
      return t("reason.cross_source_accepted_name_conflict");
    case "cross_source_status_divergence":
      return t("reason.cross_source_status_divergence");
    case "cross_source_formatting_difference":
      return t("reason.cross_source_formatting_difference");
    case "cross_source_conflict":
      return t("reason.cross_source_conflict");
    case "existing_gbif_conflict":
      return t("reason.existing_gbif_conflict");
    case "native_range_review":
      return t("reason.native_range_review");
    case "native_range_not_listed":
      return t("reason.native_range_not_listed");
    case "native_range_unplaced":
      return t("reason.native_range_unplaced");
    case "review_required":
      return t("reason.review_required");
    case "provider_ineligible":
      return t("reason.provider_ineligible");
    case "multiple_candidates":
      return t("reason.multiple_candidates");
    case "non_plantae_match":
      return t("reason.non_plantae_match");
    case "fuzzy_match":
      return t("reason.fuzzy_match");
    case "name_mismatch":
      return t("reason.name_mismatch");
    case "synonym_or_unaccepted":
      return t("reason.synonym_or_unaccepted");
    case "multiple_wikidata_items":
      return t("reason.multiple_wikidata_items");
    case "photo_suggestion":
      return t("reason.photo_suggestion");
    case "photo_added":
      return t("reason.photo_added");
    case "photo_dismissed":
      return t("reason.photo_dismissed");
  }
}

/** Plants added from the catalogue before beta.19 store WCVP reasons under the WFO codes. */
const STORED_WCVP_CODES: Readonly<Record<string, KnownReasonCode>> = {
  homonym_ambiguity: "wcvp_homonym_ambiguity",
  no_match_found: "wcvp_no_match",
};

function sourceReasonCode(
  sourceKey: string | undefined,
  code: string | null | undefined,
): string | null | undefined {
  if (sourceKey !== "wcvp" || !code) return code;
  return STORED_WCVP_CODES[code] ?? code;
}

export interface ReasonExplanationContext {
  status?: string | null;
  wcvpLinked?: boolean;
}

export function reasonExplanation(
  reasonCode: string | null | undefined,
  rawReason: string | null | undefined,
  sourceKey?: string,
  context?: ReasonExplanationContext,
): ReasonExplanation {
  const normalized = normalizeReasonCode(
    sourceReasonCode(sourceKey, reasonCode),
  );
  const trimmedRaw = rawReason?.trim() ?? "";
  const trimmed = trimmedRaw.length > 0 ? trimmedRaw : null;

  if (normalized === "wfo_status_unplaced") {
    if (context?.status === "needs_review") {
      const headline = t("reason.wfo_status_unplaced_linked");
      return {
        headline,
        detail:
          trimmed && trimmed.toLowerCase() !== headline.toLowerCase()
            ? trimmed
            : null,
      };
    }
    if (context?.wcvpLinked !== undefined) {
      return {
        headline: context.wcvpLinked
          ? t("reason.wfo_status_unplaced_kew")
          : t("reason.wfo_status_unplaced"),
        detail: null,
      };
    }
    if (
      trimmed === t("reason.wfo_status_unplaced_kew") ||
      trimmed === t("reason.wfo_status_unplaced")
    ) {
      return { headline: trimmed, detail: null };
    }
    return { headline: t("reason.wfo_status_unplaced"), detail: null };
  }

  const headline = reasonText(normalized);
  if (!headline) {
    return { headline: trimmed, detail: null };
  }
  if (trimmed && trimmed.toLowerCase() !== headline.toLowerCase()) {
    return { headline, detail: trimmed };
  }
  return { headline, detail: null };
}

const RETRY_CODES: ReadonlySet<KnownReasonCode> = new Set([
  "preparing",
  "source_unavailable",
  "rate_limited",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_invalid_response",
  "upstream_unavailable",
  "upstream_rejected",
  "request_timeout",
  "connection_error",
  "response_too_large",
  "invalid_response",
  "source_failed",
  "apply_failed",
  "article_not_found",
  "commons_file_missing",
  "multiple_wikidata_items",
]);

const DATA_SOURCES_CODES: ReadonlySet<KnownReasonCode> = new Set([
  "dataset_missing",
  "online_disabled",
  "no_sitelink",
]);

const EDIT_NAME_CODES: ReadonlySet<KnownReasonCode> = new Set([
  "provider_taxon_not_found",
  "inline_cultivar_syntax",
  "inline_authorship_advisory",
  "name_mismatch",
]);

const GBIF_REVIEW_CODES: ReadonlySet<KnownReasonCode> = new Set([
  "multiple_candidates",
  "non_plantae_match",
  "fuzzy_match",
  "synonym_or_unaccepted",
]);

const NO_ACTION_CODES: ReadonlySet<KnownReasonCode> = new Set([
  "identity_not_found",
  "disambiguation_page",
  "empty_summary",
  "no_commons_image",
  "photo_added",
  "photo_dismissed",
]);

/** Return the single next action in place for a source state, or null when none applies. */
export function reasonAction(params: {
  sourceKey: string;
  status: string | null | undefined;
  reasonCode: string | null | undefined;
  availability?: SourceSetting["availability"];
}): ReasonAction | null {
  const { sourceKey, status, reasonCode, availability } = params;
  const code = normalizeReasonCode(sourceReasonCode(sourceKey, reasonCode));

  // The only two reasons a linked source keeps: its native range is missing or incomplete.
  if (code === "native_range_unplaced") {
    return { kind: "open_native_range", label: t("action.reviewNativeRange") };
  }
  if (code === "native_range_not_listed") {
    return { kind: "open_native_range", label: t("action.addNativeRange") };
  }
  if (status === "linked" || status === "dismissed") return null;

  if (code === "wfo_status_unplaced" && status === "not_found") return null;

  if (code && NO_ACTION_CODES.has(code)) return null;

  if (
    code === "dataset_missing" ||
    code === "online_disabled" ||
    availability === "dataset_missing" ||
    availability === "online_disabled"
  ) {
    return { kind: "open_data_sources", label: t("action.openDataSources") };
  }

  if (code && DATA_SOURCES_CODES.has(code)) {
    return { kind: "open_data_sources", label: t("action.openDataSources") };
  }

  if (code === "native_range_review") {
    return { kind: "open_wcvp_review", label: t("action.reviewNativeRange") };
  }

  // WFO is linked; only the Kew name is missing, and only the native range editor can link it.
  if (
    sourceKey === "wcvp" &&
    (code === "wcvp_no_match" ||
      (status === "needs_review" &&
        code !== "taxonomy_link_missing" &&
        !(code && RETRY_CODES.has(code))))
  ) {
    return { kind: "open_wcvp_review", label: t("action.reviewWcvp") };
  }

  if (code === "photo_suggestion") {
    return { kind: "review_photo", label: t("action.reviewPhoto") };
  }

  if (code === "wikidata_item_missing") {
    return {
      kind: "retry",
      label: t("action.retryNow"),
      retrySourceKey: "wikidata",
    };
  }

  if (code === "no_match_found") {
    if (sourceKey === "wikidata") {
      return {
        kind: "retry",
        label: t("action.retryNow"),
        retrySourceKey: sourceKey,
      };
    }
    return { kind: "edit_name", label: t("action.editName") };
  }

  if (code && EDIT_NAME_CODES.has(code)) {
    return { kind: "edit_name", label: t("action.editName") };
  }

  if (code && GBIF_REVIEW_CODES.has(code)) {
    return { kind: "open_gbif_review", label: t("action.reviewGbif") };
  }

  if (code && RETRY_CODES.has(code)) {
    return {
      kind: "retry",
      label: t("action.retryNow"),
      retrySourceKey: sourceKey,
    };
  }

  if (
    code === "taxonomy_link_missing" ||
    code === "taxon_id_missing" ||
    code === "taxon_id_other_name" ||
    status === "needs_review"
  ) {
    if (sourceKey === "gbif") {
      return { kind: "open_gbif_review", label: t("action.reviewGbif") };
    }
    return { kind: "open_wfo_review", label: t("action.reviewWfo") };
  }

  if (
    status === "unavailable" ||
    status === "failed" ||
    status === "never_checked" ||
    !status
  ) {
    return {
      kind: "retry",
      label: t("action.retryNow"),
      retrySourceKey: sourceKey,
    };
  }

  if (status === "not_found") {
    return { kind: "edit_name", label: t("action.editName") };
  }

  return null;
}
