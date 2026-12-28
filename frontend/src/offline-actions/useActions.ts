import { useMemo, useState } from "react";

import { useOfflineCopies } from "../cache/offlineCopies";
import { useOptionalFieldOutbox } from "../field-capture/outbox/context";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import { useServerCapability } from "../mobile/capabilities";
import type { MoveKind } from "../move/api";
import type { GerminationObservationResponse } from "../sowings/api";
import type { WaitingCount } from "./germination";
import { moveTargetKey } from "./moveOrder";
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
 * Saves moves, new sowings and germination counts, connected or not (OFFLINE-ACTIONS-002).
 * Null in the demo and with a server that does not announce `offline-actions-material`.
 */
export function useMaterialActionSaver():
  ((input: SaveActionInput) => Promise<SavedAction>) | null {
  const outbox = useOptionalFieldOutbox();
  const available = useServerCapability("offline-actions-material");
  return outbox?.scope && available ? outbox.saveAction : null;
}

export interface WaitingMove {
  readonly locationId: string;
  readonly locationLabel: string | null;
  readonly status: "waiting" | "sent";
}

export function effectiveMoveLocation(
  waitingMoves: ReadonlyMap<string, WaitingMove>,
  kind: MoveKind,
  id: string,
  locationId: string | null,
  locationLabel: string | null,
): {
  locationId: string | null;
  locationLabel: string | null;
  waitingStatus: "waiting" | "sent" | null;
} {
  const pending = waitingMoves.get(moveTargetKey(kind, id));
  if (!pending) {
    return { locationId, locationLabel, waitingStatus: null };
  }
  return {
    locationId: pending.locationId,
    locationLabel: pending.locationLabel ?? locationLabel,
    waitingStatus: pending.status,
  };
}

/**
 * Latest effective waiting (or newly-sent) move per record (`kind:id`), in chronological order.
 * Refused moves do not overlay the record's location; partial moves overlay only moved targets.
 */
export function useWaitingMoves(): ReadonlyMap<string, WaitingMove> {
  const actions = useActionsToDraw();
  return useMemo(() => {
    const found = new Map<string, WaitingMove>();
    for (const entry of actions) {
      const { action } = entry.payload;
      if (action.type !== "move") continue;
      if (entry.status === "needs_attention" && !entry.result) continue;
      const moveRecords = entry.result?.move_records;
      const resolved = moveRecords
        ? new Map(moveRecords.map((r) => [moveTargetKey(r.kind, r.id), r]))
        : null;
      for (const target of action.targets) {
        const key = moveTargetKey(target.kind, target.id);
        if (resolved) {
          const row = resolved.get(key);
          if (
            !row ||
            (row.status !== "moved" && row.status !== "already_there")
          )
            continue;
          found.set(key, {
            locationId: row.current_location_id ?? action.to_location_id,
            locationLabel:
              row.current_location ?? entry.destinationLabel ?? null,
            status: "sent",
          });
        } else {
          found.set(key, {
            locationId: action.to_location_id,
            locationLabel: entry.destinationLabel ?? null,
            status: entry.status === "sent" ? "sent" : "waiting",
          });
        }
      }
    }
    return found;
  }, [actions]);
}

/** Whether a record has a place to show: a recorded one, or the destination of a waiting move. */
export function useHasPlace(
  kind: MoveKind,
  id: string,
  locationId: string | null,
): boolean {
  const waitingMoves = useWaitingMoves();
  return (
    effectiveMoveLocation(waitingMoves, kind, id, locationId, null)
      .locationId !== null
  );
}

/**
 * The actions the page has to draw itself, because what it shows does not have them yet: the
 * waiting ones, and the ones the queue sent after the page, or the copy on it, was loaded.
 */
export function useActionsToDraw(): readonly ActionOutboxEntry[] {
  const entries = useOptionalFieldOutbox()?.entries;
  const { oldest } = useOfflineCopies();
  const [openedAt] = useState(() => Date.now());
  return useMemo(
    () =>
      (entries ?? []).filter(
        (entry): entry is ActionOutboxEntry =>
          entry.kind === "action" &&
          (entry.status !== "sent" ||
            // What was sent at once is on the page already: the form reloads it.
            ((oldest !== null || !entry.savedDirectly) &&
              Date.parse(entry.updatedAt) > (oldest ?? openedAt))),
      ),
    [entries, oldest, openedAt],
  );
}

/**
 * These ids and all earlier ones: what the page has shown once is no longer waited for, also when it
 * is deleted or changed there afterwards.
 */
function useEverShown(ids: readonly string[]): ReadonlySet<string> {
  const [shown, setShown] = useState<ReadonlySet<string>>(() => new Set(ids));
  const added = ids.filter((id) => !shown.has(id));
  if (added.length === 0) return shown;
  const next = new Set([...shown, ...added]);
  setShown(next);
  return next;
}

/** New sowings on this device that a list of sowings does not have yet, oldest first. */
export function useWaitingSowings(
  shownIds: ReadonlySet<string>,
): readonly ActionOutboxEntry[] {
  const actions = useActionsToDraw();
  const inList = useEverShown(
    actions.flatMap(({ id, result }) =>
      result?.sowing_id && shownIds.has(result.sowing_id) ? [id] : [],
    ),
  );
  return useMemo(
    () =>
      actions.filter(
        ({ id, payload }) =>
          payload.action.type === "sowing_create" && !inList.has(id),
      ),
    [actions, inList],
  );
}

/** Counts of a sowing on this device that its history does not have yet, oldest first. */
export function useWaitingCounts(
  sowingId: string,
  shown: readonly GerminationObservationResponse[],
): readonly WaitingCount[] {
  const actions = useActionsToDraw();
  const inHistory = useEverShown(
    actions.flatMap(({ id, payload, result }) => {
      const { action } = payload;
      const row = shown.find((item) => item.id === result?.observation_id);
      // Added to a count that was there: the history has it only once its number has changed.
      return action.type === "germination_add" &&
        row &&
        (typeof action.expected_existing_count !== "number" ||
          action.newly_germinated_count === 0 ||
          row.newly_germinated_count !== action.expected_existing_count)
        ? [id]
        : [];
    }),
  );
  return useMemo(
    () =>
      actions.flatMap(({ id, status, payload: { action } }) =>
        action.type === "germination_add" &&
        action.sowing_id === sowingId &&
        !inHistory.has(id)
          ? [{ id, status, action }]
          : [],
      ),
    [actions, inHistory, sowingId],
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
