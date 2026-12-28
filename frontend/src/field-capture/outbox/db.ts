import {
  isHeld,
  isWaitingStatus,
  makeScopeKey,
  normalizeServerUrl,
  type CachedFieldReferences,
  type CachedReferenceIdentity,
  type CachedReferenceLocation,
  type OfflineSessionMeta,
  type OutboxEntry,
  type OutboxScope,
} from "./types";

export const OUTBOX_DB_NAME = "florabase-field-outbox";
/** 2 added the rows of kind "action": a tab still running the earlier app cannot read them. */
export const OUTBOX_DB_VERSION = 2;

export const ENTRIES_STORE = "entries";
export const PHOTOS_STORE = "photos";
export const REFERENCES_STORE = "references";
export const META_STORE = "meta";

export const SENT_RETENTION_MS = 24 * 60 * 60 * 1000;
export const SENT_MAX_PER_SCOPE = 20;
/** Actions draw themselves on pages opened before they were sent, so more of them are kept. */
export const SENT_ACTIONS_MAX_PER_SCOPE = 500;
/** How long an earlier app in another tab may hold the storage before this one says so. */
export const BLOCKED_WAIT_MS = 3_000;

export class OutboxUnavailableError extends Error {
  constructor(message = "Offline storage is unavailable in this browser.") {
    super(message);
    this.name = "OutboxUnavailableError";
  }
}

export class OutboxQuotaError extends Error {
  constructor(
    message = "Device storage is full. Free up space or send waiting captures before saving another.",
  ) {
    super(message);
    this.name = "OutboxQuotaError";
  }
}

interface PhotoRecord {
  entryId: string;
  bytes: ArrayBuffer;
  mediaType: string;
}

interface LeaseMetaRecord {
  key: string;
  ownerId: string;
  expiresAt: number;
}

interface OfflineSessionMetaRecord {
  key: string;
  value: OfflineSessionMeta;
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;
/** Rejects while an earlier app holds the storage; the opening itself goes on and may still work. */
let blockedPromise: Promise<never> | null = null;
let persistRequested = false;

export function isQuotaError(error: unknown): boolean {
  if (error instanceof OutboxQuotaError) return true;
  if (error instanceof DOMException) {
    return (
      error.name === "QuotaExceededError" ||
      error.name === "NS_ERROR_DOM_QUOTA_REACHED"
    );
  }
  if (error instanceof Error) {
    return error.name === "QuotaExceededError" || /quota/i.test(error.message);
  }
  return false;
}

/** Request durable browser storage once per session when the user actually queues an item. */
export function requestPersistentStorageBestEffort(): void {
  if (persistRequested) return;
  persistRequested = true;
  try {
    if (
      typeof navigator !== "undefined" &&
      "storage" in navigator &&
      typeof navigator.storage.persist === "function"
    ) {
      void navigator.storage.persist().catch(() => undefined);
    }
  } catch {
    // Best-effort only.
  }
}

/** Test helper: close and clear the cached IndexedDB handle and persistence flag. */
export function resetOutboxDbConnectionForTests(): void {
  if (cachedDbPromise !== null) {
    void cachedDbPromise
      .then((db) => {
        db.close();
      })
      .catch(() => undefined);
    cachedDbPromise = null;
  }
  blockedPromise = null;
  persistRequested = false;
}

function getIndexedDbFactory(): IDBFactory {
  if (typeof indexedDB === "undefined") {
    throw new OutboxUnavailableError();
  }
  return indexedDB;
}

export function openOutboxDb(): Promise<IDBDatabase> {
  if (cachedDbPromise !== null) {
    return blockedPromise === null
      ? cachedDbPromise
      : Promise.race([cachedDbPromise, blockedPromise]);
  }
  let factory: IDBFactory;
  try {
    factory = getIndexedDbFactory();
  } catch (error) {
    return Promise.reject(
      error instanceof Error ? error : new OutboxUnavailableError(),
    );
  }

  let blocked: (reason: Error) => void = () => undefined;
  const whileBlocked = new Promise<never>((_resolve, reject) => {
    blocked = reject;
  });
  whileBlocked.catch(() => undefined);
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(OUTBOX_DB_NAME, OUTBOX_DB_VERSION);
    } catch (error) {
      reject(
        error instanceof Error
          ? new OutboxUnavailableError(error.message)
          : new OutboxUnavailableError(),
      );
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(ENTRIES_STORE)) {
        const entries = db.createObjectStore(ENTRIES_STORE, { keyPath: "id" });
        entries.createIndex("by_scope", ["serverUrl", "userId"], {
          unique: false,
        });
        entries.createIndex(
          "by_scope_status",
          ["serverUrl", "userId", "status"],
          { unique: false },
        );
      }
      if (!db.objectStoreNames.contains(PHOTOS_STORE)) {
        db.createObjectStore(PHOTOS_STORE, { keyPath: "entryId" });
      }
      if (!db.objectStoreNames.contains(REFERENCES_STORE)) {
        db.createObjectStore(REFERENCES_STORE, { keyPath: "scopeKey" });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: "key" });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        if (cachedDbPromise === promise) {
          cachedDbPromise = null;
        }
      };
      db.onclose = () => {
        if (cachedDbPromise === promise) {
          cachedDbPromise = null;
        }
      };
      resolve(db);
    };

    request.onerror = () => {
      reject(
        new OutboxUnavailableError(
          request.error?.message ?? "Could not open offline storage.",
        ),
      );
    };

    request.onblocked = () => {
      setTimeout(() => {
        blocked(new OutboxUnavailableError("Offline storage is blocked."));
      }, BLOCKED_WAIT_MS);
    };
  });

  cachedDbPromise = promise;
  blockedPromise = whileBlocked;
  promise.catch(() => {
    if (cachedDbPromise === promise) {
      cachedDbPromise = null;
    }
  });
  return Promise.race([promise, whileBlocked]);
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      const error = request.error ?? new Error("IndexedDB request failed.");
      reject(isQuotaError(error) ? new OutboxQuotaError() : error);
    };
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => {
      resolve();
    };
    tx.onabort = () => {
      const error = tx.error ?? new Error("IndexedDB transaction aborted.");
      reject(isQuotaError(error) ? new OutboxQuotaError() : error);
    };
    tx.onerror = () => {
      const error = tx.error ?? new Error("IndexedDB transaction failed.");
      reject(isQuotaError(error) ? new OutboxQuotaError() : error);
    };
  });
}

function normalizeScope(scope: OutboxScope): OutboxScope {
  return {
    serverUrl: normalizeServerUrl(scope.serverUrl),
    userId: scope.userId,
  };
}

/**
 * Materialize a File/Blob into a standalone Blob before writing to IndexedDB so
 * Android WebView temp files (JPEG_*.jpg) can be safely deleted right after commit.
 */
export async function materializePhotoBlob(
  file: Blob,
  mediaType: string,
): Promise<Blob> {
  const bytes = await file.arrayBuffer();
  return new Blob([bytes], { type: mediaType });
}

/** On a full device, drops retained sent rows once and tries again before failing. */
async function makingRoom<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error: unknown) {
    if (!isQuotaError(error)) throw error;
    await pruneAllSentEntries();
    try {
      return await write();
    } catch (retryError: unknown) {
      if (isQuotaError(retryError)) {
        throw new OutboxQuotaError();
      }
      throw retryError;
    }
  }
}

async function writeEntryAndPhotoAtomic(
  db: IDBDatabase,
  entry: OutboxEntry,
  photoRecord?: PhotoRecord,
): Promise<void> {
  const stores =
    photoRecord !== undefined ? [ENTRIES_STORE, PHOTOS_STORE] : [ENTRIES_STORE];
  const tx = db.transaction(stores, "readwrite");
  tx.objectStore(ENTRIES_STORE).put(entry);
  if (photoRecord !== undefined) {
    tx.objectStore(PHOTOS_STORE).put(photoRecord);
  }
  await transactionDone(tx);
}

/**
 * Atomically enqueue an outbox entry (and optional photo Blob).
 * On QuotaExceededError, prunes retained sent rows once and retries before failing.
 */
export async function enqueueOutboxEntry(
  entry: OutboxEntry,
  photoBlob?: Blob,
): Promise<void> {
  const normalizedEntry: OutboxEntry = {
    ...entry,
    serverUrl: normalizeServerUrl(entry.serverUrl),
  };
  const photoRecord: PhotoRecord | undefined =
    photoBlob !== undefined
      ? {
          entryId: normalizedEntry.id,
          bytes: await photoBlob.arrayBuffer(),
          mediaType: photoBlob.type || "image/jpeg",
        }
      : undefined;
  const db = await openOutboxDb();
  requestPersistentStorageBestEffort();
  await makingRoom(() =>
    writeEntryAndPhotoAtomic(db, normalizedEntry, photoRecord),
  );
}

/**
 * Adds an entry unless one with its key is there already: that one may have been sent, so it is
 * never put back to the start. Returns the entry that was there, or null when this one was added.
 */
export async function addOutboxEntry(
  entry: OutboxEntry,
): Promise<OutboxEntry | null> {
  const db = await openOutboxDb();
  requestPersistentStorageBestEffort();
  return makingRoom(async () => {
    const tx = db.transaction(ENTRIES_STORE, "readwrite");
    const store = tx.objectStore(ENTRIES_STORE);
    const stored = (await requestToPromise(store.get(entry.id))) as
      OutboxEntry | undefined;
    if (!stored)
      store.put({ ...entry, serverUrl: normalizeServerUrl(entry.serverUrl) });
    await transactionDone(tx);
    return stored ?? null;
  });
}

export async function getOutboxEntry(id: string): Promise<OutboxEntry | null> {
  const db = await openOutboxDb();
  const tx = db.transaction(ENTRIES_STORE, "readonly");
  const found = (await requestToPromise(
    tx.objectStore(ENTRIES_STORE).get(id),
  )) as OutboxEntry | undefined;
  return found ?? null;
}

export async function getOutboxPhotoBlob(
  entryId: string,
): Promise<Blob | null> {
  const db = await openOutboxDb();
  const tx = db.transaction(PHOTOS_STORE, "readonly");
  const found = (await requestToPromise(
    tx.objectStore(PHOTOS_STORE).get(entryId),
  )) as PhotoRecord | undefined;
  if (!found) return null;
  return new Blob([found.bytes], { type: found.mediaType });
}

export async function listOutboxEntries(
  scope: OutboxScope,
): Promise<OutboxEntry[]> {
  const normalized = normalizeScope(scope);
  const db = await openOutboxDb();
  const tx = db.transaction(ENTRIES_STORE, "readonly");
  const index = tx.objectStore(ENTRIES_STORE).index("by_scope");
  const items = (await requestToPromise(
    index.getAll(IDBKeyRange.only([normalized.serverUrl, normalized.userId])),
  )) as OutboxEntry[];
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function countWaitingOutboxEntries(
  scope: OutboxScope,
): Promise<number> {
  const entries = await listOutboxEntries(scope);
  return entries.filter((entry) => isWaitingStatus(entry.status)).length;
}

export async function countWaitingOutboxEntriesForServer(
  serverUrl: string,
): Promise<number> {
  const normalizedServer = normalizeServerUrl(serverUrl);
  const db = await openOutboxDb();
  const tx = db.transaction(ENTRIES_STORE, "readonly");
  const all = (await requestToPromise(
    tx.objectStore(ENTRIES_STORE).getAll(),
  )) as OutboxEntry[];
  return all.filter(
    (entry) =>
      entry.serverUrl === normalizedServer && isWaitingStatus(entry.status),
  ).length;
}

/**
 * Changes a row that is still there, in one step with looking at it: an entry that was discarded or
 * replaced meanwhile never comes back. Says whether it was changed.
 */
export async function updateOutboxEntry(
  entry: OutboxEntry,
  options: {
    deletePhoto?: boolean;
    replacePhoto?: Blob;
    onlyIf?: (stored: OutboxEntry) => boolean;
  } = {},
): Promise<boolean> {
  const photoRecord: PhotoRecord | undefined =
    options.replacePhoto !== undefined
      ? {
          entryId: entry.id,
          bytes: await options.replacePhoto.arrayBuffer(),
          mediaType: options.replacePhoto.type || "image/jpeg",
        }
      : undefined;
  const db = await openOutboxDb();
  const touchPhotos = options.deletePhoto === true || photoRecord !== undefined;
  const tx = db.transaction(
    touchPhotos ? [ENTRIES_STORE, PHOTOS_STORE] : [ENTRIES_STORE],
    "readwrite",
  );
  const entries = tx.objectStore(ENTRIES_STORE);
  const stored = (await requestToPromise(entries.get(entry.id))) as
    OutboxEntry | undefined;
  if (!stored || options.onlyIf?.(stored) === false) {
    await transactionDone(tx);
    return false;
  }
  entries.put({
    ...entry,
    serverUrl: normalizeServerUrl(entry.serverUrl),
  });
  if (photoRecord !== undefined) {
    tx.objectStore(PHOTOS_STORE).put(photoRecord);
  } else if (options.deletePhoto === true) {
    tx.objectStore(PHOTOS_STORE).delete(entry.id);
  }
  await transactionDone(tx);
  return true;
}

/**
 * A pass of the queue read its rows some requests ago. An entry that was discarded or changed since then is
 * left alone, and one that is marked as being sent cannot be changed any more.
 */
export function claimOutboxEntry(
  seen: OutboxEntry,
  sending: OutboxEntry,
): Promise<boolean> {
  return updateOutboxEntry(sending, {
    onlyIf: (stored) =>
      stored.status === seen.status &&
      stored.idempotencyKey === seen.idempotencyKey,
  });
}

/** Whether nobody touched the row since it was read: no attempt, no answer, no other change. */
function isUnchanged(stored: OutboxEntry, seen: OutboxEntry): boolean {
  return (
    stored.status === seen.status &&
    stored.updatedAt === seen.updatedAt &&
    stored.attempts === seen.attempts &&
    stored.idempotencyKey === seen.idempotencyKey
  );
}

/**
 * Takes an entry out of the queue, and puts another in its place, only if it is still as it was
 * seen. One step: the queue either sends the old entry or never does. Says whether it was done.
 */
export async function withdrawOutboxEntry(
  seen: OutboxEntry,
  replacement?: OutboxEntry,
): Promise<boolean> {
  const db = await openOutboxDb();
  const tx = db.transaction([ENTRIES_STORE, PHOTOS_STORE], "readwrite");
  const store = tx.objectStore(ENTRIES_STORE);
  const stored = (await requestToPromise(store.get(seen.id))) as
    OutboxEntry | undefined;
  const withdrawn = stored !== undefined && isUnchanged(stored, seen);
  if (withdrawn) {
    if (replacement) store.put(replacement);
    store.delete(seen.id);
    tx.objectStore(PHOTOS_STORE).delete(seen.id);
  }
  await transactionDone(tx);
  return withdrawn;
}

/**
 * Closes an answered entry and queues what follows from it, only if it is still as it was seen. One
 * step: when this device cannot keep the follow-up, the entry stays open. Says whether it was done.
 */
export async function closeOutboxEntry(
  seen: OutboxEntry,
  closed: OutboxEntry,
  followUp?: OutboxEntry,
): Promise<boolean> {
  const db = await openOutboxDb();
  const tx = db.transaction(ENTRIES_STORE, "readwrite");
  const store = tx.objectStore(ENTRIES_STORE);
  const stored = (await requestToPromise(store.get(seen.id))) as
    OutboxEntry | undefined;
  const unchanged = stored !== undefined && isUnchanged(stored, seen);
  if (unchanged) {
    try {
      if (followUp) store.put(followUp);
      store.put(closed);
    } catch (error: unknown) {
      tx.abort();
      throw error;
    }
  }
  await transactionDone(tx);
  return unchanged;
}

export async function deleteOutboxEntry(entryId: string): Promise<void> {
  const db = await openOutboxDb();
  const tx = db.transaction([ENTRIES_STORE, PHOTOS_STORE], "readwrite");
  tx.objectStore(ENTRIES_STORE).delete(entryId);
  tx.objectStore(PHOTOS_STORE).delete(entryId);
  await transactionDone(tx);
}

/**
 * Crash recovery: any entry left in `sending` when no sender holds the lock
 * transitions back to `pending` (step 1) or `photo_pending` (step 2).
 */
export async function recoverStuckSendingEntries(
  scope: OutboxScope,
  nowIso: string = new Date().toISOString(),
): Promise<number> {
  const normalized = normalizeScope(scope);
  const db = await openOutboxDb();
  const tx = db.transaction(ENTRIES_STORE, "readwrite");
  const store = tx.objectStore(ENTRIES_STORE);
  const index = store.index("by_scope_status");
  const stuck = (await requestToPromise(
    index.getAll(
      IDBKeyRange.only([normalized.serverUrl, normalized.userId, "sending"]),
    ),
  )) as OutboxEntry[];

  const recovered = stuck.filter((entry) => !isHeld(entry, Date.parse(nowIso)));
  for (const entry of recovered) {
    const nextStatus = entry.remoteId ? "photo_pending" : "pending";
    store.put({
      ...entry,
      status: nextStatus,
      updatedAt: nowIso,
    });
  }
  await transactionDone(tx);
  return recovered.length;
}

/**
 * Prune retained `sent` rows for a scope: keep metadata-only rows for 24h,
 * at most 20 per scope, or remove all `sent` rows (e.g. on sign-out).
 */
export async function pruneSentEntriesForScope(
  scope: OutboxScope,
  options: {
    nowMs?: number;
    maxAgeMs?: number;
    maxCount?: number;
    removeAll?: boolean;
  } = {},
): Promise<number> {
  const normalized = normalizeScope(scope);
  const nowMs = options.nowMs ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? SENT_RETENTION_MS;
  const maxCount = options.maxCount ?? SENT_MAX_PER_SCOPE;

  const db = await openOutboxDb();
  const tx = db.transaction([ENTRIES_STORE, PHOTOS_STORE], "readwrite");
  const entriesStore = tx.objectStore(ENTRIES_STORE);
  const photosStore = tx.objectStore(PHOTOS_STORE);
  const sent = (await requestToPromise(
    entriesStore
      .index("by_scope_status")
      .getAll(
        IDBKeyRange.only([normalized.serverUrl, normalized.userId, "sent"]),
      ),
  )) as OutboxEntry[];

  // Sort newest-first so we keep the most recent maxCount rows within maxAgeMs.
  sent.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  let removed = 0;
  const kept = { action: 0, capture: 0 };
  for (const item of sent) {
    const kind = item.kind === "action" ? "action" : "capture";
    const limit =
      kind === "action"
        ? (options.maxCount ?? SENT_ACTIONS_MAX_PER_SCOPE)
        : maxCount;
    const updatedMs = Date.parse(item.updatedAt);
    const expired = Number.isNaN(updatedMs) || nowMs - updatedMs > maxAgeMs;
    if (options.removeAll === true || expired || kept[kind] >= limit) {
      entriesStore.delete(item.id);
      photosStore.delete(item.id);
      removed += 1;
    } else {
      kept[kind] += 1;
    }
  }
  await transactionDone(tx);
  return removed;
}

export async function pruneAllSentEntries(): Promise<number> {
  const db = await openOutboxDb();
  const tx = db.transaction([ENTRIES_STORE, PHOTOS_STORE], "readwrite");
  const entriesStore = tx.objectStore(ENTRIES_STORE);
  const photosStore = tx.objectStore(PHOTOS_STORE);
  const all = (await requestToPromise(entriesStore.getAll())) as OutboxEntry[];
  let removed = 0;
  for (const item of all) {
    if (item.status === "sent") {
      entriesStore.delete(item.id);
      photosStore.delete(item.id);
      removed += 1;
    }
  }
  await transactionDone(tx);
  return removed;
}

export async function saveCachedReferences(
  scope: OutboxScope,
  identities: CachedReferenceIdentity[],
  locations: CachedReferenceLocation[],
  cachedAt: string = new Date().toISOString(),
): Promise<void> {
  if (!Array.isArray(identities) || !Array.isArray(locations)) {
    return;
  }
  const normalized = normalizeScope(scope);
  const record: CachedFieldReferences = {
    scopeKey: makeScopeKey(normalized),
    serverUrl: normalized.serverUrl,
    userId: normalized.userId,
    identities: identities.map((item) => ({
      id: item.id,
      scientific_name: item.scientific_name,
      cultivar_name: item.cultivar_name,
      common_name: item.common_name,
      ...(item.common_names ? { common_names: item.common_names } : {}),
      display_label: item.display_label,
    })),
    locations: locations.map((loc) => ({
      id: loc.id,
      display_path: loc.display_path,
      retired_at: loc.retired_at,
      usage_scopes: (loc as { usage_scopes?: string[] }).usage_scopes,
    })),
    cachedAt,
  };
  try {
    const db = await openOutboxDb();
    const tx = db.transaction(REFERENCES_STORE, "readwrite");
    tx.objectStore(REFERENCES_STORE).put(record);
    await transactionDone(tx);
  } catch {
    // Reference caching is best-effort; never fail online usage.
  }
}

export async function loadCachedReferences(
  scope: OutboxScope,
): Promise<CachedFieldReferences | null> {
  try {
    const db = await openOutboxDb();
    const tx = db.transaction(REFERENCES_STORE, "readonly");
    const found = (await requestToPromise(
      tx.objectStore(REFERENCES_STORE).get(makeScopeKey(scope)),
    )) as CachedFieldReferences | undefined;
    return found ?? null;
  } catch {
    return null;
  }
}

export async function clearCachedReferences(scope: OutboxScope): Promise<void> {
  try {
    const db = await openOutboxDb();
    const tx = db.transaction(REFERENCES_STORE, "readwrite");
    tx.objectStore(REFERENCES_STORE).delete(makeScopeKey(scope));
    await transactionDone(tx);
  } catch {
    // Best-effort cleanup.
  }
}

export async function clearCachedReferencesForServer(
  serverUrl: string,
): Promise<void> {
  const normalizedServer = normalizeServerUrl(serverUrl);
  try {
    const db = await openOutboxDb();
    const tx = db.transaction(REFERENCES_STORE, "readwrite");
    const store = tx.objectStore(REFERENCES_STORE);
    const all = (await requestToPromise(
      store.getAll(),
    )) as CachedFieldReferences[];
    for (const item of all) {
      if (item.serverUrl === normalizedServer) {
        store.delete(item.scopeKey);
      }
    }
    await transactionDone(tx);
  } catch {
    // Best-effort cleanup.
  }
}

function offlineSessionMetaKey(serverUrl: string): string {
  return `offlineSession:${normalizeServerUrl(serverUrl)}`;
}

export async function saveOfflineSessionMeta(
  meta: OfflineSessionMeta,
): Promise<void> {
  const normalizedServer = normalizeServerUrl(meta.serverUrl);
  const record: OfflineSessionMetaRecord = {
    key: offlineSessionMetaKey(normalizedServer),
    value: {
      ...meta,
      serverUrl: normalizedServer,
    },
  };
  try {
    const db = await openOutboxDb();
    const tx = db.transaction(META_STORE, "readwrite");
    tx.objectStore(META_STORE).put(record);
    await transactionDone(tx);
  } catch {
    // Best-effort only.
  }
}

export async function loadOfflineSessionMeta(
  serverUrl: string,
): Promise<OfflineSessionMeta | null> {
  try {
    const db = await openOutboxDb();
    const tx = db.transaction(META_STORE, "readonly");
    const found = (await requestToPromise(
      tx.objectStore(META_STORE).get(offlineSessionMetaKey(serverUrl)),
    )) as OfflineSessionMetaRecord | undefined;
    return found?.value ?? null;
  } catch {
    return null;
  }
}

export async function clearOfflineSessionMeta(
  serverUrl: string,
): Promise<void> {
  try {
    const db = await openOutboxDb();
    const tx = db.transaction(META_STORE, "readwrite");
    tx.objectStore(META_STORE).delete(offlineSessionMetaKey(serverUrl));
    await transactionDone(tx);
  } catch {
    // Best-effort cleanup.
  }
}

export async function updateOfflineSessionServerInfo(
  serverUrl: string,
  info: {
    capabilities: readonly string[];
    serverVersion: string;
    apiVersion: number;
    minClientVersion: string;
    runtimeConfig: {
      mapOnlineEnabled: boolean;
      mapSatelliteEnabled?: boolean;
      mapTileUrl?: string;
      mapAttribution?: string;
    };
  },
): Promise<void> {
  const existing = await loadOfflineSessionMeta(serverUrl);
  await saveOfflineSessionMeta({
    serverUrl: normalizeServerUrl(serverUrl),
    userId: existing?.userId ?? "",
    loginName: existing?.loginName ?? "",
    displayName: existing?.displayName ?? null,
    owner: existing?.owner ?? true,
    demoReadonly: existing?.demoReadonly ?? false,
    capabilities: [...info.capabilities],
    serverVersion: info.serverVersion,
    apiVersion: info.apiVersion,
    minClientVersion: info.minClientVersion,
    runtimeConfig: { ...info.runtimeConfig },
    cachedAt: new Date().toISOString(),
  });
}

export async function updateOfflineSessionUser(
  serverUrl: string,
  session: {
    user_id: string;
    login_name: string;
    display_name?: string | null;
    owner: boolean;
    demo_readonly: boolean;
  },
): Promise<void> {
  if (session.demo_readonly) {
    await clearOfflineSessionMeta(serverUrl);
    return;
  }
  const existing = await loadOfflineSessionMeta(serverUrl);
  await saveOfflineSessionMeta({
    serverUrl: normalizeServerUrl(serverUrl),
    userId: session.user_id,
    loginName: session.login_name,
    displayName: session.display_name ?? null,
    owner: session.owner,
    demoReadonly: false,
    capabilities: existing?.capabilities ?? [],
    serverVersion: existing?.serverVersion ?? "",
    apiVersion: existing?.apiVersion ?? 1,
    minClientVersion: existing?.minClientVersion ?? "0.0.0",
    runtimeConfig: existing?.runtimeConfig ?? {
      mapOnlineEnabled: false,
      mapSatelliteEnabled: true,
      mapTileUrl: "",
      mapAttribution: "",
    },
    cachedAt: new Date().toISOString(),
  });
}

export async function loadReadyOfflineSessionMeta(
  serverUrl: string,
): Promise<OfflineSessionMeta | null> {
  const meta = await loadOfflineSessionMeta(serverUrl);
  if (
    meta === null ||
    meta.demoReadonly ||
    meta.userId === "" ||
    meta.serverVersion === ""
  ) {
    return null;
  }
  return meta;
}

function leaseKey(scopeKey: string): string {
  return `lock:${scopeKey}`;
}

/** Atomic IndexedDB lease acquisition used when Web Locks API is unavailable. */
export async function tryAcquireIdbLease(
  scopeKey: string,
  ownerId: string,
  ttlMs: number,
  nowMs: number = Date.now(),
): Promise<boolean> {
  const db = await openOutboxDb();
  const key = leaseKey(scopeKey);
  const tx = db.transaction(META_STORE, "readwrite");
  const store = tx.objectStore(META_STORE);
  const existing = (await requestToPromise(store.get(key))) as
    LeaseMetaRecord | undefined;
  if (
    existing !== undefined &&
    existing.ownerId !== ownerId &&
    existing.expiresAt > nowMs
  ) {
    await transactionDone(tx);
    return false;
  }
  const next: LeaseMetaRecord = {
    key,
    ownerId,
    expiresAt: nowMs + ttlMs,
  };
  store.put(next);
  await transactionDone(tx);
  return true;
}

export async function renewIdbLease(
  scopeKey: string,
  ownerId: string,
  ttlMs: number,
  nowMs: number = Date.now(),
): Promise<void> {
  try {
    const db = await openOutboxDb();
    const key = leaseKey(scopeKey);
    const tx = db.transaction(META_STORE, "readwrite");
    const store = tx.objectStore(META_STORE);
    const existing = (await requestToPromise(store.get(key))) as
      LeaseMetaRecord | undefined;
    if (existing?.ownerId === ownerId) {
      store.put({ key, ownerId, expiresAt: nowMs + ttlMs });
    }
    await transactionDone(tx);
  } catch {
    // Best-effort lease renewal.
  }
}

export async function releaseIdbLease(
  scopeKey: string,
  ownerId: string,
): Promise<void> {
  try {
    const db = await openOutboxDb();
    const key = leaseKey(scopeKey);
    const tx = db.transaction(META_STORE, "readwrite");
    const store = tx.objectStore(META_STORE);
    const existing = (await requestToPromise(store.get(key))) as
      LeaseMetaRecord | undefined;
    if (existing?.ownerId === ownerId) {
      store.delete(key);
    }
    await transactionDone(tx);
  } catch {
    // Best-effort lease release.
  }
}
