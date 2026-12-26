import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearCachedReferences,
  clearOfflineSessionMeta,
  countWaitingOutboxEntries,
  countWaitingOutboxEntriesForServer,
  deleteOutboxEntry,
  enqueueOutboxEntry,
  getOutboxEntry,
  getOutboxPhotoBlob,
  listOutboxEntries,
  loadCachedReferences,
  loadReadyOfflineSessionMeta,
  OUTBOX_DB_NAME,
  OutboxQuotaError,
  pruneSentEntriesForScope,
  recoverStuckSendingEntries,
  resetOutboxDbConnectionForTests,
  saveCachedReferences,
  tryAcquireIdbLease,
  releaseIdbLease,
  updateOfflineSessionServerInfo,
  updateOfflineSessionUser,
  updateOutboxEntry,
} from "./db";
import type { CaptureOutboxEntry, DraftOutboxEntry } from "./types";

const SCOPE_A1 = { serverUrl: "https://a.example.test", userId: "user-1" };
const SCOPE_A2 = { serverUrl: "https://a.example.test", userId: "user-2" };
const SCOPE_B1 = { serverUrl: "https://b.example.test", userId: "user-1" };

function makeCaptureEntry(
  overrides: Partial<CaptureOutboxEntry> = {},
): CaptureOutboxEntry {
  return {
    id: overrides.id ?? "entry-1",
    serverUrl: overrides.serverUrl ?? SCOPE_A1.serverUrl,
    userId: overrides.userId ?? SCOPE_A1.userId,
    kind: "capture",
    idempotencyKey: overrides.idempotencyKey ?? "idem-1",
    payload: {
      material: "seed_lot",
      identity: {
        new: {
          scientific_name: "Aloe vera",
          cultivar_name: null,
          common_name: null,
          wfo: null,
        },
      },
      captured_on: { precision: "day", year: 2026, month: 12, day: 6 },
      position: null,
      collector: null,
      collector_number: null,
      material_type: null,
      quantity: null,
      label: null,
      location_id: null,
      notes: null,
    },
    displaySpeciesName: "Aloe vera",
    status: "pending",
    createdAt: "2026-12-06T10:00:00.000Z",
    updatedAt: "2026-12-06T10:00:00.000Z",
    attempts: 0,
    nextAttemptAt: null,
    lastError: null,
    ...overrides,
  };
}

function makeDraftEntry(
  overrides: Partial<DraftOutboxEntry> = {},
): DraftOutboxEntry {
  return {
    id: overrides.id ?? "draft-1",
    serverUrl: overrides.serverUrl ?? SCOPE_A1.serverUrl,
    userId: overrides.userId ?? SCOPE_A1.userId,
    kind: "draft",
    idempotencyKey: overrides.idempotencyKey ?? "idem-draft-1",
    payload: {
      captured_on: { precision: "day", year: 2026, month: 12, day: 6 },
      position: null,
      notes: "Field note",
    },
    status: "pending",
    createdAt: "2026-12-06T10:05:00.000Z",
    updatedAt: "2026-12-06T10:05:00.000Z",
    attempts: 0,
    nextAttemptAt: null,
    lastError: null,
    ...overrides,
  };
}

async function deleteTestDb(): Promise<void> {
  resetOutboxDbConnectionForTests();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(OUTBOX_DB_NAME);
    req.onsuccess = () => {
      resolve();
    };
    req.onerror = () => {
      resolve();
    };
    req.onblocked = () => {
      resolve();
    };
  });
}

describe("outboxStore (IndexedDB)", () => {
  beforeEach(async () => {
    await deleteTestDb();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await deleteTestDb();
  });

  it("atomically stores and reads entries and photo Blobs, and requests persistent storage once", async () => {
    const persistMock = vi.fn(() => Promise.resolve(true));
    Object.defineProperty(navigator, "storage", {
      value: { persist: persistMock },
      configurable: true,
    });

    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const photoBlob = new Blob([bytes], { type: "image/jpeg" });
    const entry = makeCaptureEntry({
      id: "cap-with-photo",
      photo: {
        filename: "specimen.jpg",
        mediaType: "image/jpeg",
        sizeBytes: bytes.byteLength,
      },
    });

    await enqueueOutboxEntry(entry, photoBlob);
    await enqueueOutboxEntry(makeDraftEntry({ id: "draft-2" }));

    expect(persistMock).toHaveBeenCalledTimes(1);

    const loaded = await getOutboxEntry("cap-with-photo");
    expect(loaded).toEqual(entry);

    const loadedBlob = await getOutboxPhotoBlob("cap-with-photo");
    expect(loadedBlob).not.toBeNull();
    expect(loadedBlob?.size).toBe(bytes.byteLength);

    // Deleting photo on update removes blob while keeping entry metadata.
    await updateOutboxEntry(
      { ...entry, status: "sent" },
      { deletePhoto: true },
    );
    expect(await getOutboxPhotoBlob("cap-with-photo")).toBeNull();
    expect((await getOutboxEntry("cap-with-photo"))?.status).toBe("sent");

    await deleteOutboxEntry("draft-2");
    expect(await getOutboxEntry("draft-2")).toBeNull();
  });

  it("strictly isolates entries by (serverUrl, userId) scope", async () => {
    await enqueueOutboxEntry(makeCaptureEntry({ id: "a1", ...SCOPE_A1 }));
    await enqueueOutboxEntry(makeCaptureEntry({ id: "a2", ...SCOPE_A2 }));
    await enqueueOutboxEntry(makeCaptureEntry({ id: "b1", ...SCOPE_B1 }));
    await enqueueOutboxEntry(
      makeCaptureEntry({ id: "a1-sent", ...SCOPE_A1, status: "sent" }),
    );

    expect((await listOutboxEntries(SCOPE_A1)).map((e) => e.id)).toEqual([
      "a1",
      "a1-sent",
    ]);
    expect((await listOutboxEntries(SCOPE_A2)).map((e) => e.id)).toEqual([
      "a2",
    ]);
    expect((await listOutboxEntries(SCOPE_B1)).map((e) => e.id)).toEqual([
      "b1",
    ]);

    expect(await countWaitingOutboxEntries(SCOPE_A1)).toBe(1);
    expect(await countWaitingOutboxEntriesForServer(SCOPE_A1.serverUrl)).toBe(
      2,
    );
    expect(await countWaitingOutboxEntriesForServer(SCOPE_B1.serverUrl)).toBe(
      1,
    );
  });

  it("recovers stuck sending entries back to pending (no remoteId) or photo_pending (with remoteId)", async () => {
    await enqueueOutboxEntry(
      makeCaptureEntry({ id: "stuck-1", status: "sending" }),
    );
    await enqueueOutboxEntry(
      makeCaptureEntry({
        id: "stuck-2",
        status: "sending",
        remoteId: "remote-cap-1",
      }),
    );
    await enqueueOutboxEntry(
      makeCaptureEntry({ id: "attention-1", status: "needs_attention" }),
    );

    const recovered = await recoverStuckSendingEntries(
      SCOPE_A1,
      "2026-12-06T12:00:00.000Z",
    );
    expect(recovered).toBe(2);
    expect((await getOutboxEntry("stuck-1"))?.status).toBe("pending");
    expect((await getOutboxEntry("stuck-2"))?.status).toBe("photo_pending");
    expect((await getOutboxEntry("attention-1"))?.status).toBe(
      "needs_attention",
    );
  });

  it("prunes sent entries older than 24h or exceeding 20 per scope, and removes all sent when requested", async () => {
    const baseMs = Date.parse("2026-12-06T12:00:00.000Z");
    // 22 recent sent entries + 1 expired sent entry
    for (let i = 0; i < 22; i += 1) {
      const ts = new Date(baseMs - i * 60_000).toISOString();
      await enqueueOutboxEntry(
        makeCaptureEntry({
          id: `sent-${String(i)}`,
          status: "sent",
          createdAt: ts,
          updatedAt: ts,
        }),
      );
    }
    const expiredTs = new Date(baseMs - 25 * 60 * 60 * 1000).toISOString();
    await enqueueOutboxEntry(
      makeCaptureEntry({
        id: "sent-expired",
        status: "sent",
        createdAt: expiredTs,
        updatedAt: expiredTs,
      }),
    );

    const removed = await pruneSentEntriesForScope(SCOPE_A1, {
      nowMs: baseMs,
    });
    expect(removed).toBe(3);
    const remaining = await listOutboxEntries(SCOPE_A1);
    expect(remaining).toHaveLength(20);
    expect(remaining.some((e) => e.id === "sent-expired")).toBe(false);

    const removedAll = await pruneSentEntriesForScope(SCOPE_A1, {
      removeAll: true,
    });
    expect(removedAll).toBe(20);
    expect(await listOutboxEntries(SCOPE_A1)).toHaveLength(0);
  });

  it("prunes sent rows and retries once on QuotaExceededError, or throws OutboxQuotaError when still full", async () => {
    await enqueueOutboxEntry(
      makeCaptureEntry({ id: "old-sent", status: "sent" }),
    );

    const origPutDescriptor = Object.getOwnPropertyDescriptor(
      IDBObjectStore.prototype,
      "put",
    );
    const origPut = origPutDescriptor?.value as IDBObjectStore["put"];
    let failCount = 0;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore["put"]>
    ) {
      if (this.name === "entries" && failCount < 1) {
        failCount += 1;
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return origPut.apply(this, args);
    });

    await enqueueOutboxEntry(makeCaptureEntry({ id: "new-cap" }));
    expect(await getOutboxEntry("old-sent")).toBeNull();
    expect(await getOutboxEntry("new-cap")).not.toBeNull();

    // Persistent quota failure throws OutboxQuotaError.
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
      this: IDBObjectStore,
    ) {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    await expect(
      enqueueOutboxEntry(makeCaptureEntry({ id: "will-fail" })),
    ).rejects.toBeInstanceOf(OutboxQuotaError);
  });

  it("caches and clears scoped references and non-secret offline session metadata", async () => {
    await saveCachedReferences(
      SCOPE_A1,
      [
        {
          id: "id-1",
          scientific_name: "Aloe vera",
          cultivar_name: null,
          common_name: "Aloe",
          display_label: "Aloe vera",
        },
      ],
      [
        {
          id: "loc-1",
          display_path: "Greenhouse",
          retired_at: null,
          usage_scopes: ["plants", "seed_lots"],
        },
      ],
    );
    const loadedRefs = await loadCachedReferences(SCOPE_A1);
    expect(loadedRefs?.identities).toHaveLength(1);
    expect(await loadCachedReferences(SCOPE_A2)).toBeNull();
    await clearCachedReferences(SCOPE_A1);
    expect(await loadCachedReferences(SCOPE_A1)).toBeNull();

    await updateOfflineSessionServerInfo(SCOPE_A1.serverUrl, {
      capabilities: ["device-auth", "field-capture", "field-capture-drafts"],
      serverVersion: "0.1.0-beta.13",
      apiVersion: 1,
      minClientVersion: "0.1.0-beta.8",
      runtimeConfig: {
        mapOnlineEnabled: false,
        mapTileUrl: "",
        mapAttribution: "",
      },
    });
    // Not ready until user session is also cached.
    expect(await loadReadyOfflineSessionMeta(SCOPE_A1.serverUrl)).toBeNull();

    await updateOfflineSessionUser(SCOPE_A1.serverUrl, {
      user_id: "user-1",
      login_name: "owner",
      display_name: "Owner",
      owner: true,
      demo_readonly: false,
    });
    const ready = await loadReadyOfflineSessionMeta(SCOPE_A1.serverUrl);
    expect(ready?.userId).toBe("user-1");
    expect(ready?.capabilities).toContain("field-capture");
    // Verify no secret fields exist on the cached record.
    expect("token" in (ready ?? {})).toBe(false);
    expect("csrfToken" in (ready ?? {})).toBe(false);

    await clearOfflineSessionMeta(SCOPE_A1.serverUrl);
    expect(await loadReadyOfflineSessionMeta(SCOPE_A1.serverUrl)).toBeNull();
  });

  it("enforces exclusive atomic IDB leases for the fallback sender lock", async () => {
    const now = 1_000_000;
    expect(await tryAcquireIdbLease("scope-1", "tab-A", 45_000, now)).toBe(
      true,
    );
    expect(
      await tryAcquireIdbLease("scope-1", "tab-B", 45_000, now + 10_000),
    ).toBe(false);
    // After TTL expiry, tab-B can take over.
    expect(
      await tryAcquireIdbLease("scope-1", "tab-B", 45_000, now + 50_000),
    ).toBe(true);
    await releaseIdbLease("scope-1", "tab-B");
    expect(
      await tryAcquireIdbLease("scope-1", "tab-A", 45_000, now + 51_000),
    ).toBe(true);
  });
});

describe("a queue written by the app before actions existed", () => {
  it("keeps its waiting captures, drafts and photos", async () => {
    resetOutboxDbConnectionForTests();
    await new Promise((resolve) => {
      const gone = indexedDB.deleteDatabase(OUTBOX_DB_NAME);
      gone.onsuccess = resolve;
    });
    // Version 1 exactly as v0.1.0-beta.18 creates it.
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(OUTBOX_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const entries = request.result.createObjectStore("entries", {
          keyPath: "id",
        });
        entries.createIndex("by_scope", ["serverUrl", "userId"]);
        entries.createIndex("by_scope_status", [
          "serverUrl",
          "userId",
          "status",
        ]);
        request.result.createObjectStore("photos", { keyPath: "entryId" });
        request.result.createObjectStore("references", { keyPath: "scopeKey" });
        request.result.createObjectStore("meta", { keyPath: "key" });
      };
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(new Error("open"));
      };
    });
    const write = old.transaction(["entries", "photos"], "readwrite");
    write.objectStore("entries").put(makeCaptureEntry());
    write.objectStore("entries").put(makeDraftEntry());
    write.objectStore("photos").put({
      entryId: "entry-1",
      bytes: new TextEncoder().encode("picture").buffer,
      mediaType: "image/jpeg",
    });
    await new Promise((resolve) => {
      write.oncomplete = resolve;
    });
    old.close();

    expect(await listOutboxEntries(SCOPE_A1)).toEqual([
      makeCaptureEntry(),
      makeDraftEntry(),
    ]);
    expect((await getOutboxPhotoBlob("entry-1"))?.size).toBe(7);
  });

  it("waits for a tab with the earlier app, and works once that tab lets go", async () => {
    resetOutboxDbConnectionForTests();
    await new Promise((resolve) => {
      const gone = indexedDB.deleteDatabase(OUTBOX_DB_NAME);
      gone.onsuccess = resolve;
    });
    const old = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open(OUTBOX_DB_NAME, 1);
      request.onsuccess = () => {
        resolve(request.result);
      };
    });
    old.onversionchange = () => undefined;
    await expect(listOutboxEntries(SCOPE_A1)).rejects.toThrow("blocked");
    old.close();
    await vi.waitFor(async () => {
      expect(await listOutboxEntries(SCOPE_A1)).toEqual([]);
    });
  });
});
