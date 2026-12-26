import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type OfflineActionRequest =
  components["schemas"]["OfflineActionRequest"];
export type OfflineAction = OfflineActionRequest["action"];
export type OfflineActionResult =
  components["schemas"]["OfflineActionResponse"];
export type JournalEntryAction = components["schemas"]["JournalEntryAction"];
export type CareAction = components["schemas"]["CareAction"];
export type ScheduleCompleteAction =
  components["schemas"]["ScheduleCompleteAction"];

/** Kinds that only add a journal line; the others have their own workflow and need the server. */
export const JOURNAL_ENTRY_KINDS = [
  "observation",
  "repotting",
  "flowering",
  "fruiting",
  "pruning",
  "treatment",
  "measurement",
  "watering",
  "feeding",
  "other",
] as const;

export function isJournalEntryKind(kind: string): boolean {
  return (JOURNAL_ENTRY_KINDS as readonly string[]).includes(kind);
}

export function submitOfflineAction(
  payload: OfflineActionRequest,
  key: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<OfflineActionResult> {
  return requestJson("/api/v1/offline-actions", {
    capability,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key,
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(payload),
    signal,
  });
}

/** The stored answer for a key; the server says 404 when nothing was accepted with it. */
export function readOfflineActionByKey(
  key: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<OfflineActionResult> {
  return requestJson(
    `/api/v1/offline-actions/by-key/${encodeURIComponent(key)}`,
    { capability, signal, fromServerOnly: true },
  );
}
