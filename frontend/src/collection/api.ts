import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import {
  cachedDashboard,
  rememberDashboard,
  type DashboardResponse,
} from "./dashboardCache";

export {
  cachedDashboard,
  clearDashboardCache,
  isDashboardResponse,
  rememberDashboard,
  type DashboardResponse,
} from "./dashboardCache";
export type BotanicalIdentityCollectionResponse =
  components["schemas"]["BotanicalIdentityCollectionResponse"];
export type EventResponse = components["schemas"]["EventResponse"];

const inFlightDashboard = new WeakMap<
  ProtectedRequestCapability,
  Map<string, Promise<DashboardResponse>>
>();

export function getDashboard(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
  today?: string,
): Promise<DashboardResponse> {
  const key = today ?? "";
  const promise = requestJson<DashboardResponse>(
    `/api/v1/dashboard${today ? `?today=${encodeURIComponent(today)}` : ""}`,
    { capability, signal },
  );
  let byDay = inFlightDashboard.get(capability);
  if (!byDay) {
    byDay = new Map();
    inFlightDashboard.set(capability, byDay);
  }
  byDay.set(key, promise);
  void promise
    .catch(() => undefined)
    .finally(() => {
      if (byDay.get(key) === promise) {
        byDay.delete(key);
      }
    });
  return promise;
}

/**
 * Reads the dashboard summary for `today`, reusing Today's cached or in-flight
 * read when available so callers (such as the first sign-in tour check) avoid a
 * duplicate HTTP request.
 */
export async function readDashboardShared(
  capability: ProtectedRequestCapability,
  today: string,
  signal?: AbortSignal,
): Promise<DashboardResponse> {
  const cached = cachedDashboard(capability, today);
  if (cached) return cached;
  const inFlight = inFlightDashboard.get(capability)?.get(today);
  if (inFlight) return await inFlight;
  const value = await getDashboard(capability, signal, today);
  if (!signal?.aborted) rememberDashboard(capability, today, value);
  return value;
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
