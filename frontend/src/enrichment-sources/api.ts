import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type SourceSetting = components["schemas"]["SourceSetting"];
export type IdentitySources = components["schemas"]["IdentitySourcesResponse"];
export type IdentitySource = components["schemas"]["IdentitySourceState"];
export type PhotoSuggestion = components["schemas"]["PhotoSuggestion"];
export type OnlineEnrichmentSettings =
  components["schemas"]["OnlineEnrichmentSettings"];
export type OnlineEnrichmentSettingsWrite =
  components["schemas"]["OnlineEnrichmentSettingsWrite"];
export type EnrichmentSourceCell =
  components["schemas"]["EnrichmentSourceCell"];
export type EnrichmentIdentityRow =
  components["schemas"]["EnrichmentIdentityRow"];
export type BulkEnrichmentRunResponse =
  components["schemas"]["BulkEnrichmentRunResponse"];
export type BulkEnrichmentIdentityResult =
  components["schemas"]["BulkEnrichmentIdentityResult"];
export type EnrichmentReviewItem =
  components["schemas"]["EnrichmentReviewItem"];
export type IdentityEnrichmentDiagnostics =
  components["schemas"]["IdentityEnrichmentDiagnosticsResponse"];
export type SourceDiagnosticItem =
  components["schemas"]["SourceDiagnosticItem"];
export type NameDiagnosis = components["schemas"]["NameDiagnosis"];
export type NameSuggestion = components["schemas"]["NameSuggestion"];
export type DiagnosticCandidate = components["schemas"]["DiagnosticCandidate"];

export type EnrichmentFilterStatus =
  | "linked"
  | "not_found"
  | "needs_review"
  | "unavailable"
  | "failed"
  | "never_checked"
  | "excluded";

export type EnrichmentSort =
  "name" | "name_desc" | "last_checked" | "last_checked_asc";

export interface PaginatedEnrichmentResult<T> {
  items: T[];
  nextCursor: string | null;
  totalCount: number | null;
}

export interface ListEnrichmentIdentitiesParams {
  source?: string;
  status?: EnrichmentFilterStatus;
  q?: string;
  sort?: EnrichmentSort;
  limit?: number;
  cursor?: string | null;
}

export interface ListEnrichmentReviewParams {
  source?: string;
  limit?: number;
  cursor?: string | null;
}

const json = (csrfToken: string) => ({
  "Content-Type": "application/json",
  "X-CSRF-Token": csrfToken,
});
const identityPath = (id: string) =>
  `/api/v1/botanical-identities/${encodeURIComponent(id)}/enrichment-sources`;

export function listEnrichmentSources(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SourceSetting[]> {
  return requestJson("/api/v1/enrichment-sources", { capability, signal });
}

export function setEnrichmentSourceEnabled(
  key: string,
  enabled: boolean,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SourceSetting[]> {
  return requestJson(`/api/v1/enrichment-sources/${encodeURIComponent(key)}`, {
    capability,
    method: "PUT",
    headers: json(csrfToken),
    body: JSON.stringify({ enabled }),
  });
}

export function getOnlineEnrichmentSettings(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<OnlineEnrichmentSettings> {
  return requestJson("/api/v1/enrichment-sources/online", {
    capability,
    signal,
  });
}

export function updateOnlineEnrichmentSettings(
  payload: OnlineEnrichmentSettingsWrite,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<OnlineEnrichmentSettings> {
  return requestJson("/api/v1/enrichment-sources/online", {
    capability,
    method: "PUT",
    headers: json(csrfToken),
    body: JSON.stringify(payload),
  });
}

export function answerOnlineEnrichmentPrompt(
  enabled: boolean,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<OnlineEnrichmentSettings> {
  return requestJson("/api/v1/enrichment-sources/online/prompt", {
    capability,
    method: "POST",
    headers: json(csrfToken),
    body: JSON.stringify({ enabled }),
  });
}

export function getIdentitySources(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<IdentitySources> {
  return requestJson(identityPath(id), { capability, signal });
}

export function refreshIdentitySources(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentitySources> {
  return requestJson(`${identityPath(id)}/refresh`, {
    capability,
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

export function retryIdentitySource(
  id: string,
  key: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentitySources> {
  return requestJson(`${identityPath(id)}/${encodeURIComponent(key)}/retry`, {
    capability,
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

export function getIdentityDiagnostics(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<IdentityEnrichmentDiagnostics> {
  return requestJson(`${identityPath(id)}/diagnostics`, { capability, signal });
}

export function setIdentitySourceExcluded(
  id: string,
  key: string,
  excluded: boolean,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentitySources> {
  return requestJson(`${identityPath(id)}/${encodeURIComponent(key)}`, {
    capability,
    method: "PUT",
    headers: json(csrfToken),
    body: JSON.stringify({ excluded }),
  });
}

export function acceptCommonsPhotoSuggestion(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentitySources> {
  return requestJson(`${identityPath(id)}/commons/accept`, {
    capability,
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

export function dismissCommonsPhotoSuggestion(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentitySources> {
  return requestJson(`${identityPath(id)}/commons/dismiss`, {
    capability,
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

function parseTotalCount(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function buildIdentitiesQuery(params: ListEnrichmentIdentitiesParams): string {
  const query = new URLSearchParams();
  if (params.source) query.set("source", params.source);
  if (params.status) query.set("status", params.status);
  if (params.q?.trim()) query.set("q", params.q.trim());
  if (params.sort && params.sort !== "name") query.set("sort", params.sort);
  if (params.limit !== undefined) query.set("limit", String(params.limit));
  if (params.cursor) query.set("cursor", params.cursor);
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

export async function listEnrichmentIdentities(
  params: ListEnrichmentIdentitiesParams,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<PaginatedEnrichmentResult<EnrichmentIdentityRow>> {
  const meta: { nextCursor: string | null; totalCount: number | null } = {
    nextCursor: null,
    totalCount: null,
  };
  const items = await requestJson<EnrichmentIdentityRow[]>(
    `/api/v1/enrichment/identities${buildIdentitiesQuery(params)}`,
    {
      capability,
      signal,
      onResponseHeaders: (headers) => {
        meta.nextCursor = headers.get("X-Next-Cursor");
        meta.totalCount = parseTotalCount(headers.get("X-Total-Count"));
      },
    },
  );
  return {
    items,
    nextCursor: meta.nextCursor,
    totalCount: meta.totalCount ?? items.length,
  };
}

export async function listAllMatchingEnrichmentIdentityIds(
  params: Omit<ListEnrichmentIdentitiesParams, "limit" | "cursor">,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 500; page += 1) {
    const result = await listEnrichmentIdentities(
      { ...params, limit: 200, cursor },
      capability,
      signal,
    );
    for (const row of result.items) ids.push(row.id);
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return ids;
}

export function runBulkEnrichment(
  identityIds: readonly string[],
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<BulkEnrichmentRunResponse> {
  return requestJson("/api/v1/enrichment/run", {
    capability,
    method: "POST",
    headers: json(csrfToken),
    body: JSON.stringify({ identity_ids: identityIds }),
  });
}

export async function listEnrichmentReview(
  params: ListEnrichmentReviewParams,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<PaginatedEnrichmentResult<EnrichmentReviewItem>> {
  const query = new URLSearchParams();
  if (params.source) query.set("source", params.source);
  if (params.limit !== undefined) query.set("limit", String(params.limit));
  if (params.cursor) query.set("cursor", params.cursor);
  const encoded = query.toString();
  const meta: { nextCursor: string | null; totalCount: number | null } = {
    nextCursor: null,
    totalCount: null,
  };
  const items = await requestJson<EnrichmentReviewItem[]>(
    `/api/v1/enrichment/review${encoded ? `?${encoded}` : ""}`,
    {
      capability,
      signal,
      onResponseHeaders: (headers) => {
        meta.nextCursor = headers.get("X-Next-Cursor");
        meta.totalCount = parseTotalCount(headers.get("X-Total-Count"));
      },
    },
  );
  return {
    items,
    nextCursor: meta.nextCursor,
    totalCount: meta.totalCount ?? items.length,
  };
}
