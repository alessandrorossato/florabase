import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type DashboardResponse = components["schemas"]["DashboardResponse"];
export type BotanicalIdentityCollectionResponse =
  components["schemas"]["BotanicalIdentityCollectionResponse"];
export type EventResponse = components["schemas"]["EventResponse"];

export function getDashboard(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
  today?: string,
): Promise<DashboardResponse> {
  return requestJson<DashboardResponse>(
    `/api/v1/dashboard${today ? `?today=${encodeURIComponent(today)}` : ""}`,
    { capability, signal },
  );
}

// Last summary per signed-in session: a remounted overview paints it at once and re-reads quietly.
// Keyed by the session capability, so sign-out or another account never sees it.
// The local day is kept too: after midnight the old windows (overdue, due today) are not shown.
const lastDashboard = new WeakMap<
  ProtectedRequestCapability,
  { day: string; value: DashboardResponse }
>();

export function cachedDashboard(
  capability: ProtectedRequestCapability,
  day: string,
): DashboardResponse | undefined {
  const entry = lastDashboard.get(capability);
  return entry?.day === day ? entry.value : undefined;
}

export function rememberDashboard(
  capability: ProtectedRequestCapability,
  day: string,
  value: DashboardResponse,
): void {
  if (isDashboardResponse(value)) lastDashboard.set(capability, { day, value });
}

export function isDashboardResponse(
  value: unknown,
): value is DashboardResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<DashboardResponse>;
  return (
    candidate.counts !== undefined &&
    candidate.overview !== undefined &&
    Array.isArray(candidate.overview.upcoming) &&
    Array.isArray(candidate.overview.overdue_items) &&
    Array.isArray(candidate.overview.due_today_items) &&
    Array.isArray(candidate.overview.next_seven_days_items) &&
    Array.isArray(candidate.overview.recent_activity)
  );
}

export function listGlobalEvents(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<EventResponse[]> {
  return requestJson<EventResponse[]>("/api/v1/events", { capability, signal });
}

export function getIdentityCollection(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<BotanicalIdentityCollectionResponse> {
  return requestJson<BotanicalIdentityCollectionResponse>(
    `/api/v1/botanical-identities/${id}/collection`,
    { capability, signal },
  );
}
