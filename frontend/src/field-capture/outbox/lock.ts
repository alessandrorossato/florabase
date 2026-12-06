import { releaseIdbLease, renewIdbLease, tryAcquireIdbLease } from "./db";
import { newIdempotencyKey } from "../api";

export const LEASE_TTL_MS = 45_000;
const OUTBOX_BROADCAST_CHANNEL = "florabase-field-outbox";

interface WebLockLike {
  readonly name: string;
}

interface NavigatorLocksLike {
  request<T>(
    name: string,
    options: { mode: "exclusive"; ifAvailable: true },
    callback: (lock: WebLockLike | null) => Promise<T>,
  ): Promise<T>;
}

export interface LockResult<T> {
  acquired: boolean;
  value?: T;
}

const activeInProcessScopes = new Set<string>();

function getWebLocks(): NavigatorLocksLike | null {
  if (typeof navigator === "undefined") return null;
  const candidate = (navigator as { locks?: unknown }).locks;
  if (
    candidate !== null &&
    typeof candidate === "object" &&
    "request" in candidate &&
    typeof (candidate as { request?: unknown }).request === "function"
  ) {
    return candidate as NavigatorLocksLike;
  }
  return null;
}

/**
 * Acquire an exclusive, non-blocking single-sender lock for `scopeKey`.
 *
 * Uses the Web Locks API (`ifAvailable: true`) when available, and falls back to
 * an in-process mutex + atomic IndexedDB `meta` lease (45s TTL) otherwise.
 */
export async function withOutboxSenderLock<T>(
  scopeKey: string,
  fn: (renewLease: () => Promise<void>) => Promise<T>,
  options: {
    now?: () => number;
    ttlMs?: number;
    ownerId?: string;
    forceFallback?: boolean;
  } = {},
): Promise<LockResult<T>> {
  const webLocks = options.forceFallback ? null : getWebLocks();
  if (webLocks !== null) {
    return webLocks.request<LockResult<T>>(
      `florabase-field-outbox:${scopeKey}`,
      { mode: "exclusive", ifAvailable: true },
      async (lock) => {
        if (lock === null) {
          return { acquired: false };
        }
        const value = await fn(() => Promise.resolve());
        return { acquired: true, value };
      },
    );
  }

  if (activeInProcessScopes.has(scopeKey)) {
    return { acquired: false };
  }
  activeInProcessScopes.add(scopeKey);
  const ownerId = options.ownerId ?? newIdempotencyKey();
  const ttlMs = options.ttlMs ?? LEASE_TTL_MS;
  const now = options.now ?? (() => Date.now());
  let leased = false;
  try {
    leased = await tryAcquireIdbLease(scopeKey, ownerId, ttlMs, now());
    if (!leased) {
      return { acquired: false };
    }
    const value = await fn(() =>
      renewIdbLease(scopeKey, ownerId, ttlMs, now()),
    );
    return { acquired: true, value };
  } finally {
    if (leased) {
      await releaseIdbLease(scopeKey, ownerId);
    }
    activeInProcessScopes.delete(scopeKey);
  }
}

export interface OutboxChangeMessage {
  type: "changed";
  scopeKey: string;
}

export function notifyOutboxChanged(scopeKey: string): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(OUTBOX_BROADCAST_CHANNEL);
    const message: OutboxChangeMessage = { type: "changed", scopeKey };
    channel.postMessage(message);
    channel.close();
  } catch {
    // Best-effort cross-tab notification.
  }
}

export function subscribeOutboxChanges(
  onChange: (scopeKey: string) => void,
): () => void {
  if (typeof BroadcastChannel === "undefined") {
    return () => undefined;
  }
  let channel: BroadcastChannel;
  try {
    channel = new BroadcastChannel(OUTBOX_BROADCAST_CHANNEL);
  } catch {
    return () => undefined;
  }
  const handler = (event: MessageEvent<unknown>) => {
    const data = event.data as Partial<OutboxChangeMessage> | null;
    if (data?.type === "changed" && typeof data.scopeKey === "string") {
      onChange(data.scopeKey);
    }
  };
  channel.addEventListener("message", handler);
  return () => {
    channel.removeEventListener("message", handler);
    channel.close();
  };
}
