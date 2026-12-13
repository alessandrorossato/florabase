import type {
  EnrichmentFilterStatus,
  EnrichmentSort,
} from "../../enrichment-sources/api";

export type EnrichmentTab = "overview" | "review";

export interface EnrichmentPageState {
  tab: EnrichmentTab;
  source: string;
  status: EnrichmentFilterStatus | "";
  q: string;
  sort: EnrichmentSort;
}

const VALID_STATUSES = new Set<string>([
  "linked",
  "not_found",
  "needs_review",
  "unavailable",
  "failed",
  "never_checked",
  "excluded",
]);

const VALID_SORTS = new Set<string>([
  "name",
  "name_desc",
  "last_checked",
  "last_checked_asc",
]);

export function readEnrichmentState(
  hash = window.location.hash,
): EnrichmentPageState {
  const query = hash.split("?", 2)[1] ?? "";
  const params = new URLSearchParams(query);
  const rawTab = params.get("tab");
  const rawSource = (params.get("source") ?? "").trim().slice(0, 32);
  const rawStatus = params.get("status") ?? "";
  const rawSort = params.get("sort") ?? "";
  return {
    tab: rawTab === "review" ? "review" : "overview",
    source: /^[a-z][a-z0-9_]{1,31}$/.test(rawSource) ? rawSource : "",
    status: VALID_STATUSES.has(rawStatus)
      ? (rawStatus as EnrichmentFilterStatus)
      : "",
    q: (params.get("q") ?? "").slice(0, 200),
    sort: VALID_SORTS.has(rawSort) ? (rawSort as EnrichmentSort) : "name",
  };
}

export function enrichmentHash(state: EnrichmentPageState): string {
  const params = new URLSearchParams();
  if (state.tab === "review") params.set("tab", "review");
  if (state.source) params.set("source", state.source);
  if (state.tab === "overview" && state.status)
    params.set("status", state.status);
  if (state.tab === "overview" && state.q.trim())
    params.set("q", state.q.trim());
  if (state.tab === "overview" && state.sort !== "name")
    params.set("sort", state.sort);
  const encoded = params.toString();
  return encoded ? `#/enrichment?${encoded}` : "#/enrichment";
}
