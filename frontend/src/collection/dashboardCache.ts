import type { components } from "../api/schema";
import type { ProtectedRequestCapability } from "../auth/api";

export type DashboardResponse = components["schemas"]["DashboardResponse"];

// Last summary per signed-in session: a remounted overview paints it at once and re-reads quietly.
// Keyed by the session capability, so sign-out or another account never sees it.
// The local day is kept too: after midnight the old windows (overdue, due today) are not shown.
let lastDashboard = new WeakMap<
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

export function clearDashboardCache(): void {
  lastDashboard = new WeakMap();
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
