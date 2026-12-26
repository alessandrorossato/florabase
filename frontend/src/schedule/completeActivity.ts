import type { OfflineActionResult } from "../offline-actions/api";
import type { SaveActionInput, SavedAction } from "../offline-actions/save";
import type { Activity, ScheduleEvent } from "./api";
import { notifyScheduleChanged } from "./changes";

/** A movement changes where the plant is, so it needs the server. */
export function canQueueEvent(event: ScheduleEvent | null): boolean {
  return event?.kind !== "movement";
}

/** Marks an activity as done by the way that also works without a connection. */
export async function completeActivity(
  save: (input: SaveActionInput) => Promise<SavedAction>,
  key: string,
  item: Activity,
  event: ScheduleEvent | null,
): Promise<{ status: SavedAction["status"]; result?: OfflineActionResult }> {
  const saved = await save({
    key,
    label: item.title,
    action: {
      type: "schedule_complete",
      activity_id: item.id,
      seen_target: item.target
        ? { kind: item.target.kind, id: item.target.id }
        : null,
      event:
        event && event.kind !== "movement"
          ? {
              kind: event.kind,
              occurred_on: event.occurred_on,
              notes: event.notes,
            }
          : null,
    },
  });
  if (saved.status !== "waiting") notifyScheduleChanged();
  return saved;
}
