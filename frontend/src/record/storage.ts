import {
  isPresentationRetainedState,
  isReauthenticationState,
} from "../auth/api";
import type { AuthState } from "../auth/context";
import { resolveCurrentServerUrl } from "../field-capture/outbox/types";
import type { RecordChoiceId } from "./choices";

const RECENT_PREFIX = "florabase.record.recent.v1:";
const DEFAULTS_PREFIX = "florabase.record.defaults.v1:";

export interface RecentUsage {
  counts: Partial<Record<RecordChoiceId, number>>;
  lastUsed: Partial<Record<RecordChoiceId, number>>;
}

export interface RecordSmartDefaults {
  supplierId?: string;
  seedLocationId?: string;
  plantLocationId?: string;
  cuttingLocationId?: string;
}

export function recordScopeKey(userId: string, serverUrl?: string): string {
  const resolvedServer = (serverUrl ?? resolveCurrentServerUrl())
    .trim()
    .replace(/\/+$/, "");
  return `${resolvedServer}|${userId}`;
}

export function currentRecordScope(
  authState: AuthState,
  serverUrl?: string,
): string {
  const userId = isPresentationRetainedState(authState)
    ? isReauthenticationState(authState)
      ? authState.retainedIdentity.user_id
      : authState.session.user_id
    : "anonymous";
  return recordScopeKey(userId, serverUrl);
}

function getStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function readRecentUsage(scope: string): RecentUsage {
  const store = getStorage();
  if (!store) return { counts: {}, lastUsed: {} };
  try {
    const raw = store.getItem(`${RECENT_PREFIX}${scope}`);
    if (!raw) return { counts: {}, lastUsed: {} };
    const parsed = JSON.parse(raw) as Partial<RecentUsage> | null;
    return {
      counts:
        parsed?.counts && typeof parsed.counts === "object"
          ? parsed.counts
          : {},
      lastUsed:
        parsed?.lastUsed && typeof parsed.lastUsed === "object"
          ? parsed.lastUsed
          : {},
    };
  } catch {
    return { counts: {}, lastUsed: {} };
  }
}

export function recordChoiceUsage(
  scope: string,
  choiceId: RecordChoiceId,
  now = Date.now(),
): RecentUsage {
  const current = readRecentUsage(scope);
  const next: RecentUsage = {
    counts: {
      ...current.counts,
      [choiceId]: (current.counts[choiceId] ?? 0) + 1,
    },
    lastUsed: {
      ...current.lastUsed,
      [choiceId]: now,
    },
  };
  try {
    getStorage()?.setItem(`${RECENT_PREFIX}${scope}`, JSON.stringify(next));
  } catch {
    // Storage quota or private mode failures never block recording.
  }
  return next;
}

/** Top 3 most-used choices for this server + user (ties broken by most recently used). */
export function topRecentChoiceIds(
  scope: string,
  allowedIds?: ReadonlySet<RecordChoiceId>,
  limit = 3,
): RecordChoiceId[] {
  const usage = readRecentUsage(scope);
  const entries = (Object.entries(usage.counts) as [RecordChoiceId, number][])
    .filter(
      ([id, count]) =>
        count > 0 && (allowedIds === undefined || allowedIds.has(id)),
    )
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return (usage.lastUsed[b[0]] ?? 0) - (usage.lastUsed[a[0]] ?? 0);
    });
  return entries.slice(0, limit).map(([id]) => id);
}

export function readSmartDefaults(scope: string): RecordSmartDefaults {
  const store = getStorage();
  if (!store) return {};
  try {
    const raw = store.getItem(`${DEFAULTS_PREFIX}${scope}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as RecordSmartDefaults | null;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function writeSmartDefaults(
  scope: string,
  patch: Partial<RecordSmartDefaults>,
): RecordSmartDefaults {
  const next: RecordSmartDefaults = { ...readSmartDefaults(scope), ...patch };
  try {
    getStorage()?.setItem(`${DEFAULTS_PREFIX}${scope}`, JSON.stringify(next));
  } catch {
    // Ignore storage unavailability.
  }
  return next;
}
