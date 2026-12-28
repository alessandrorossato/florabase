import type { ProtectedRequestCapability } from "../auth/api";
import {
  CREATE_TIMEOUT_MS,
  createTimeoutSignal,
} from "../field-capture/outbox/failures";
import {
  claimOutboxEntry,
  updateOutboxEntry,
} from "../field-capture/outbox/db";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import { answered, isSignInProblem, refusal, retriedLater } from "./answers";
import { submitOfflineAction } from "./api";

interface SendOptions {
  csrfToken: string;
  capability: ProtectedRequestCapability;
  now: () => number;
  random: () => number;
  onProgress: () => void;
}

/** Sends one queued action and stores what became of it. The caller holds the sender's lock. */
export async function sendQueuedAction(
  entry: ActionOutboxEntry,
  { csrfToken, capability, now, random, onProgress }: SendOptions,
): Promise<
  | "done"
  | "attention"
  | "refused"
  | "later"
  | "signed-out"
  | "no-connection"
  | "changed"
> {
  const sending: ActionOutboxEntry = {
    ...entry,
    status: "sending",
    attempted: true,
    heldUntil: null,
    updatedAt: new Date(now()).toISOString(),
  };
  // On disk before the request: from here on the server may have it.
  if (!(await claimOutboxEntry(entry, sending))) return "changed";
  onProgress();
  const timeout = createTimeoutSignal(CREATE_TIMEOUT_MS);
  try {
    const result = await submitOfflineAction(
      entry.payload,
      entry.idempotencyKey,
      csrfToken,
      capability,
      timeout.signal,
    );
    const completed = answered(sending, result, now());
    await updateOutboxEntry(completed);
    return completed.status === "needs_attention" ? "attention" : "done";
  } catch (error: unknown) {
    const lastError = refusal(error, entry.payload.action.type);
    if (lastError) {
      await updateOutboxEntry({
        ...sending,
        status: "needs_attention",
        attempts: entry.attempts + 1,
        nextAttemptAt: null,
        updatedAt: new Date(now()).toISOString(),
        lastError,
      });
      return "refused";
    }
    const waiting = retriedLater(sending, error, now(), random);
    await updateOutboxEntry(waiting);
    if (isSignInProblem(error)) return "signed-out";
    return waiting.lastError?.kind === "network" ? "no-connection" : "later";
  } finally {
    timeout.cleanup();
    onProgress();
  }
}
