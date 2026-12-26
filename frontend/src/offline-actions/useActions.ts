import { useMemo } from "react";

import { useOfflineCopies } from "../cache/offlineCopies";
import { useOptionalFieldOutbox } from "../field-capture/outbox/context";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import { useServerCapability } from "../mobile/capabilities";
import type { SaveActionInput, SavedAction } from "./save";

/**
 * Saves a journal entry, care or a completed activity, connected or not. Null in the demo and
 * with a server that does not know these actions: forms then use the earlier endpoints.
 */
export function useActionSaver():
  ((input: SaveActionInput) => Promise<SavedAction>) | null {
  const outbox = useOptionalFieldOutbox();
  const available = useServerCapability("offline-actions");
  return outbox?.scope && available ? outbox.saveAction : null;
}

/**
 * The actions the page has to draw itself, because what it shows does not have them yet: the
 * waiting ones, and the ones sent after the copy on screen was made.
 */
export function useActionsToDraw(): readonly ActionOutboxEntry[] {
  const entries = useOptionalFieldOutbox()?.entries;
  const { oldest } = useOfflineCopies();
  return useMemo(
    () =>
      (entries ?? []).filter(
        (entry): entry is ActionOutboxEntry =>
          entry.kind === "action" &&
          (entry.status !== "sent" ||
            (oldest !== null && Date.parse(entry.updatedAt) > oldest)),
      ),
    [entries, oldest],
  );
}

/** Activities done on this device that the page still shows as planned; refused ones are not. */
export function useCompletionsToDraw(): ReadonlyMap<
  string,
  "waiting" | "sent"
> {
  const actions = useActionsToDraw();
  return useMemo(() => {
    const found = new Map<string, "waiting" | "sent">();
    for (const { payload, status } of actions)
      if (
        payload.action.type === "schedule_complete" &&
        status !== "needs_attention"
      )
        found.set(
          payload.action.activity_id,
          status === "sent" ? "sent" : "waiting",
        );
    return found;
  }, [actions]);
}
