import type {
  ActionOutboxEntry,
  OutboxEntry,
} from "../field-capture/outbox/types";
import type { MoveAction } from "./api";

export function moveTargetKey(
  kind: MoveAction["targets"][number]["kind"],
  id: string,
): string {
  return `${kind}:${id}`;
}

/**
 * The records of a move whose place is still open. Until the server has answered that is all of
 * them; afterwards only the ones it did not move. A record that moved, or was already there, is
 * where a later move expects it, so it holds nothing back. This is the one place that decides it.
 */
export function unsettledMoveKeys(entry: OutboxEntry): string[] {
  if (
    entry.kind !== "action" ||
    entry.payload.action.type !== "move" ||
    entry.status === "sent"
  ) {
    return [];
  }
  const answer =
    entry.status === "needs_attention"
      ? (entry.result?.move_records ?? entry.lastError?.records ?? [])
      : [];
  const settled = new Set(
    answer
      .filter((row) => row.status === "moved" || row.status === "already_there")
      .map((row) => moveTargetKey(row.kind, row.id)),
  );
  return entry.payload.action.targets
    .map((target) => moveTargetKey(target.kind, target.id))
    .filter((key) => !settled.has(key));
}

/**
 * Earlier moves that still hold back a move of `targets`. `entries` must be sorted oldest first (as
 * returned by `listOutboxEntries`); only those before `beforeEntryId` count, when it is there.
 */
export function blockingEarlierMoves(
  entries: readonly OutboxEntry[],
  targets: readonly MoveAction["targets"][number][],
  beforeEntryId: string,
): ActionOutboxEntry[] {
  const wanted = new Set(targets.map((t) => moveTargetKey(t.kind, t.id)));
  const blockers: ActionOutboxEntry[] = [];
  for (const entry of entries) {
    if (entry.id === beforeEntryId) break;
    if (
      entry.kind === "action" &&
      unsettledMoveKeys(entry).some((key) => wanted.has(key))
    ) {
      blockers.push(entry);
    }
  }
  return blockers;
}

/**
 * Later unsent moves that depend on a record `source` did not move, directly or through another
 * later move.
 */
export function dependentLaterMoves(
  entries: readonly OutboxEntry[],
  source: ActionOutboxEntry,
): ActionOutboxEntry[] {
  const affected = new Set(unsettledMoveKeys(source));
  const dependents: ActionOutboxEntry[] = [];
  let passedSource = false;
  for (const entry of entries) {
    if (entry.id === source.id) {
      passedSource = true;
      continue;
    }
    if (!passedSource || entry.kind !== "action") continue;
    const keys = unsettledMoveKeys(entry);
    if (keys.some((key) => affected.has(key))) {
      dependents.push(entry);
      for (const key of keys) affected.add(key);
    }
  }
  return dependents;
}
