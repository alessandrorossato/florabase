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

export function moveTargetKeys(entry: OutboxEntry): string[] {
  if (entry.kind !== "action" || entry.payload.action.type !== "move") {
    return [];
  }
  return entry.payload.action.targets.map((target) =>
    moveTargetKey(target.kind, target.id),
  );
}

/**
 * Earlier unsent move entries (any non-`sent` status) that touch at least one record of `targets`.
 * `entries` must be sorted oldest-first (as returned by `listOutboxEntries`).
 */
export function blockingEarlierMoves(
  entries: readonly OutboxEntry[],
  targets: readonly MoveAction["targets"][number][],
  beforeEntryId?: string,
): ActionOutboxEntry[] {
  const wanted = new Set(targets.map((t) => moveTargetKey(t.kind, t.id)));
  const blockers: ActionOutboxEntry[] = [];
  for (const entry of entries) {
    if (beforeEntryId !== undefined && entry.id === beforeEntryId) break;
    if (
      entry.kind !== "action" ||
      entry.payload.action.type !== "move" ||
      entry.status === "sent"
    ) {
      continue;
    }
    if (
      entry.payload.action.targets.some((t) =>
        wanted.has(moveTargetKey(t.kind, t.id)),
      )
    ) {
      blockers.push(entry);
    }
  }
  return blockers;
}

/**
 * Transitive later unsent `move` entries after `sourceEntryId` that depend on at least one record
 * moved by `sourceTargets` (directly or through an intermediate later move).
 */
export function dependentLaterMoves(
  entries: readonly OutboxEntry[],
  sourceEntryId: string,
  sourceTargets: readonly MoveAction["targets"][number][],
): ActionOutboxEntry[] {
  const affected = new Set(
    sourceTargets.map((t) => moveTargetKey(t.kind, t.id)),
  );
  const dependents: ActionOutboxEntry[] = [];
  let passedSource = false;
  for (const entry of entries) {
    if (entry.id === sourceEntryId) {
      passedSource = true;
      continue;
    }
    if (!passedSource) continue;
    if (
      entry.kind !== "action" ||
      entry.payload.action.type !== "move" ||
      entry.status === "sent"
    ) {
      continue;
    }
    const keys = moveTargetKeys(entry);
    if (keys.some((key) => affected.has(key))) {
      dependents.push(entry);
      for (const key of keys) affected.add(key);
    }
  }
  return dependents;
}
