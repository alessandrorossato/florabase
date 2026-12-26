import { ApiError, type ProtectedRequestCapability } from "../auth/api";
import {
  CREATE_TIMEOUT_MS,
  createTimeoutSignal,
} from "../field-capture/outbox/failures";
import {
  deleteOutboxEntry,
  enqueueOutboxEntry,
  updateOutboxEntry,
} from "../field-capture/outbox/db";
import type {
  ActionOutboxEntry,
  OutboxScope,
} from "../field-capture/outbox/types";
import { answered, isUndecided, retriedLater } from "./answers";
import {
  submitOfflineAction,
  type OfflineAction,
  type OfflineActionResult,
} from "./api";

/** Longer than a request may take: past this the form is gone and the queue takes over. */
const HELD_MS = CREATE_TIMEOUT_MS + 5_000;

export interface SaveActionInput {
  /** Made when the form opens and kept until it closes: a second press adds nothing. */
  key: string;
  action: OfflineAction;
  label: string;
}

export type SavedAction =
  | { status: "saved"; result: OfflineActionResult }
  /** Saved, but words the person wrote are waiting for a decision. */
  | { status: "attention"; result: OfflineActionResult }
  | { status: "waiting" };

export function newActionEntry(
  scope: OutboxScope,
  { key, action, label }: SaveActionInput,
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
  } | null,
): Promise<SavedAction> {
  const now = Date.now();
  const entry = newActionEntry(scope, input, now);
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
    if (stored && isUndecided(error, timeout.didTimeout())) {
      await updateOutboxEntry(retriedLater(sending, error, Date.now()));
      return { status: "waiting" };
    }
    // Refused: nothing was added, and the form has the text. After a sign-in that ended halfway
    // nobody knows, so the queue keeps it.
    if (stored)
      await (error instanceof ApiError
        ? deleteOutboxEntry(entry.id)
        : updateOutboxEntry(retriedLater(sending, error, Date.now())));
    throw error;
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
