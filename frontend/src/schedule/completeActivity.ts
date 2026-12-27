import type { OfflineActionResult } from "../offline-actions/api";
import { isUndecided } from "../offline-actions/answers";
import type { SaveActionInput, SavedAction } from "../offline-actions/save";
import { hasServerCapability } from "../mobile/capabilities";
import type { Activity, ScheduleEvent } from "./api";
import { notifyScheduleChanged } from "./changes";

const BETA20_OFFLINE_EVENT_KINDS = new Set([
  "watering",
  "feeding",
  "pruning",
  "treatment",
]);

/** A movement changes where the plant is, so it needs the server; beta.19 servers reject new care kinds. */
export function canQueueEvent(event: ScheduleEvent | null): boolean {
  if (!event) return true;
  if (event.kind === "movement") return false;
  if (
    !hasServerCapability("schedule-routines") &&
    BETA20_OFFLINE_EVENT_KINDS.has(event.kind)
  ) {
    return false;
  }
  return true;
}

/**
 * Asks the server directly, so that the answer carries the next date of a routine. When the
 * connection drops halfway nobody knows whether it arrived: the activity is then kept on this
 * device and sent again (OFFLINE-ACTIONS-001). The server does not complete it twice.
 */
export async function completeOrKeep<T>(
  ask: () => Promise<T>,
  keep: (() => Promise<T>) | null,
): Promise<T> {
  try {
    return await ask();
  } catch (error: unknown) {
    if (keep && isUndecided(error, false)) return keep();
    throw error;
  }
}

/** Marks an activity as done by the way that also works without a connection. */
export async function completeActivity(
  save: (input: SaveActionInput) => Promise<SavedAction>,
  key: string,
  item: Activity,
  event: ScheduleEvent | null,
  completedOn?: string,
): Promise<{ status: SavedAction["status"]; result?: OfflineActionResult }> {
  const supportsRoutines = hasServerCapability("schedule-routines");
  const safeEvent =
    event &&
    event.kind !== "movement" &&
    (supportsRoutines || !BETA20_OFFLINE_EVENT_KINDS.has(event.kind))
      ? {
          kind: event.kind,
          occurred_on: event.occurred_on,
          notes: event.notes,
        }
      : null;
  const saved = await save({
    key,
    label: item.title,
    action: {
      type: "schedule_complete",
      activity_id: item.id,
      seen_target: item.target
        ? { kind: item.target.kind, id: item.target.id }
        : null,
      ...(supportsRoutines && completedOn ? { completed_on: completedOn } : {}),
      event: safeEvent,
    },
  });
  if (saved.status !== "waiting") notifyScheduleChanged();
  return saved;
}
