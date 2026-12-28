import { ApiError, type ProtectedRequestCapability } from "../auth/api";
import {
  CREATE_TIMEOUT_MS,
  createTimeoutSignal,
} from "../field-capture/outbox/failures";
import {
  deleteOutboxEntry,
  enqueueOutboxEntry,
  listOutboxEntries,
  updateOutboxEntry,
} from "../field-capture/outbox/db";
import {
  HELD_MS,
  type ActionOutboxEntry,
  type OutboxScope,
} from "../field-capture/outbox/types";
import { getT } from "../i18n";
import { offlineActionsCatalog } from "../i18n/catalogs/offlineActions";
import {
  answered,
  isSignInProblem,
  isUndecided,
  retriedLater,
} from "./answers";
import {
  submitOfflineAction,
  type OfflineAction,
  type OfflineActionResult,
} from "./api";
import { blockingEarlierMoves } from "./moveOrder";

const t = getT(offlineActionsCatalog);

export interface SaveActionInput {
  /** Made when the form opens and kept until it closes: a second press adds nothing. */
  key: string;
  action: OfflineAction;
  label: string;
  destinationLabel?: string;
}

export type SavedAction =
  | { status: "saved"; result: OfflineActionResult }
  /** Saved, but words the person wrote are waiting for a decision. */
  | { status: "attention"; result: OfflineActionResult }
  | { status: "waiting" };

export function newActionEntry(
  scope: OutboxScope,
  { key, action, label, destinationLabel }: SaveActionInput,
  now: number,
): ActionOutboxEntry {
  const at = new Date(now).toISOString();
  return {
    id: key,
    idempotencyKey: key,
    kind: "action",
    payloadVersion: 1,
    serverUrl: scope.serverUrl,
    userId: scope.userId,
    payload: { recorded_at: at, action },
    label,
    ...(destinationLabel !== undefined ? { destinationLabel } : {}),
    status: "pending",
    attempted: false,
    heldUntil: null,
    savedDirectly: false,
    createdAt: at,
    updatedAt: at,
    attempts: 0,
    nextAttemptAt: null,
    lastError: null,
  };
}

/**
 * The one way an action is saved, connected or not (OFFLINE-ACTIONS-001). It is on this device
 * before it is sent, so an app that is closed halfway sends it again under the same key, and the
 * server adds it once. A refusal goes back to the form, which still has everything.
 */
export async function saveAction(
  scope: OutboxScope,
  input: SaveActionInput,
  connected: {
    csrfToken: string;
    capability: ProtectedRequestCapability;
    onUnauthorized: () => void;
  } | null,
): Promise<SavedAction> {
  const now = Date.now();
  const entry = newActionEntry(scope, input, now);
  if (input.action.type === "move") {
    const existing = await listOutboxEntries(scope).catch(() => []);
    const blockers = blockingEarlierMoves(existing, input.action.targets);
    if (blockers.length > 0) {
      const hasRefusedBlocker = blockers.some(
        (item) => item.status === "needs_attention",
      );
      await enqueueOutboxEntry(
        hasRefusedBlocker
          ? {
              ...entry,
              status: "needs_attention",
              lastError: {
                kind: "conflict",
                status: null,
                code: "earlier_move_failed",
                message: t("queue.earlierMoveFailed"),
              },
            }
          : entry,
      );
      return { status: "waiting" };
    }
  }
  if (!connected) {
    await enqueueOutboxEntry(entry);
    return { status: "waiting" };
  }
  const sending: ActionOutboxEntry = {
    ...entry,
    status: "sending",
    attempted: true,
    heldUntil: now + HELD_MS,
  };
  // A browser without storage still saves while it is connected, as it always did.
  const stored = await enqueueOutboxEntry(sending).then(
    () => true,
    () => false,
  );
  const timeout = createTimeoutSignal(CREATE_TIMEOUT_MS);
  let result: OfflineActionResult;
  try {
    result = await submitOfflineAction(
      entry.payload,
      input.key,
      connected.csrfToken,
      connected.capability,
      timeout.signal,
    );
  } catch (error: unknown) {
    if (!stored) throw error;
    // Refused: nothing was added, and the form has the text.
    if (
      error instanceof ApiError &&
      !isSignInProblem(error) &&
      !isUndecided(error, timeout.didTimeout())
    ) {
      await deleteOutboxEntry(entry.id);
      throw error;
    }
    // Otherwise nobody knows, or a sign-in is needed first: the queue keeps it and asks again.
    await updateOutboxEntry(retriedLater(sending, error, Date.now()));
    if (error instanceof ApiError && error.status === 401)
      connected.onUnauthorized();
    return { status: "waiting" };
  } finally {
    timeout.cleanup();
  }
  const done = answered(sending, result, Date.now());
  // The server has it. Without this row the queue would only send it once more, for nothing.
  if (stored)
    await updateOutboxEntry({
      ...done,
      savedDirectly: done.status === "sent",
    }).catch(() => undefined);
  return {
    status: stored && done.status === "needs_attention" ? "attention" : "saved",
    result,
  };
}
