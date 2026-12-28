import "fake-indexeddb/auto";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetOfflineCopies, useOfflineCopies } from "./offlineCopies";
import {
  GRACE_MS,
  cachedRead,
  clearReadCache,
  isOfflineReadable,
  markReadCacheOutdated,
  offlineRead,
  isCacheableRead,
  readCached,
  writeCached,
} from "./readCache";

const SCOPE_A = "https://garden.example|user-a";
const SCOPE_B = "https://garden.example|user-b";
const PATH = "/api/v1/plants";

beforeEach(async () => {
  await clearReadCache();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("OFFLINE-READ-001 copies for an unreachable server", () => {
  const unreachable = () => Promise.reject(new TypeError("Failed to fetch"));

  it("keeps the reads around a record, and nothing private to a task", () => {
    const record = "0193b6c2-1f00-7000-8000-000000000001";
    for (const path of [
      "/api/v1/plants",
      `/api/v1/plants/${record}/events`,
      `/api/v1/botanical-identities/${record}/usage`,
      `/api/v1/botanical-identities/${record}/about`,
      `/api/v1/botanical-identities/${record}/profile/native-ranges`,
      `/api/v1/botanical-identities/${record}/profile/enrichment/wcvp`,
      `/api/v1/botanical-identities/${record}/enrichment-sources`,
      `/api/v1/botanical-identities/${record}/reconciliation`,
      "/api/v1/suppliers?limit=50",
      "/api/v1/suppliers",
    ])
      expect(isOfflineReadable(path), path).toBe(true);
    for (const path of [
      "/api/v1/auth/session",
      "/api/v1/suppliers-export",
      "/api/v1/backups",
      `/api/v1/plants/${record}/delete-preview`,
      `/api/v1/botanical-identities/${record}/enrichment-sources/diagnostics`,
      `/api/v1/botanical-identities/${record}/about/notes`,
      `/api/v1/botanical-identities/${record}/reconciliation/correct-name`,
    ])
      expect(isOfflineReadable(path), path).toBe(false);
    expect(isOfflineReadable("/api/v1/suppliers", "POST")).toBe(false);
  });

  it("after a write waits for a slow server, but still answers without one", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await writeCached(SCOPE_A, PATH, ["before"]);
    markReadCacheOutdated();
    let answer: (value: string[]) => void = () => undefined;
    const settled = vi.fn();
    const slow = cachedRead(
      SCOPE_A,
      PATH,
      () =>
        new Promise<string[]>((resolve) => {
          answer = resolve;
        }),
    );
    void slow.then(settled);
    await vi.advanceTimersByTimeAsync(GRACE_MS * 4);
    expect(settled).not.toHaveBeenCalled();
    answer(["after"]);
    await expect(slow).resolves.toEqual(["after"]);
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
    await vi.waitFor(async () => {
      expect(await readCached(SCOPE_A, PATH)).toEqual(["after"]);
    });
    markReadCacheOutdated();
    await expect(cachedRead(SCOPE_A, PATH, unreachable)).resolves.toEqual([
      "after",
    ]);
  });

  it("does not trust an answer that was under way during a write", async () => {
    let answer: (value: string[]) => void = () => undefined;
    const read = cachedRead(
      SCOPE_A,
      PATH,
      () =>
        new Promise<string[]>((resolve) => {
          answer = resolve;
        }),
    );
    markReadCacheOutdated();
    answer(["maybe old"]);
    await read;
    await vi.waitFor(async () => {
      expect(await readCached(SCOPE_A, PATH)).toEqual(["maybe old"]);
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const settled = vi.fn();
    void cachedRead(SCOPE_A, PATH, () => new Promise(() => undefined)).then(
      settled,
    );
    await vi.advanceTimersByTimeAsync(GRACE_MS * 4);
    expect(settled).not.toHaveBeenCalled();
  });

  it("tells the page how old its copies are, or that one is missing", async () => {
    resetOfflineCopies();
    const { result } = renderHook(() => useOfflineCopies());
    await writeCached(SCOPE_A, PATH, ["a"]);
    await act(async () => {
      expect(await offlineRead(SCOPE_A, PATH)).toEqual(["a"]);
    });
    expect(result.current.oldest).toBeGreaterThan(0);
    expect(result.current.missing).toBe(false);
    await act(async () => {
      await expect(offlineRead(SCOPE_B, PATH)).rejects.toThrow(TypeError);
    });
    expect(result.current.missing).toBe(true);
  });

  it("does not mark the next page with a read of the page before", async () => {
    await writeCached(SCOPE_A, PATH, ["a"]);
    resetOfflineCopies();
    const { result } = renderHook(() => useOfflineCopies());
    await act(async () => {
      const served = cachedRead(SCOPE_A, PATH, unreachable);
      const missing = expect(offlineRead(SCOPE_B, PATH)).rejects.toThrow(
        TypeError,
      );
      resetOfflineCopies();
      await expect(served).resolves.toEqual(["a"]);
      await missing;
    });
    expect(result.current).toEqual({ oldest: null, missing: false });
  });

  it("finds the sowings of a seed lot never opened here in the saved list", async () => {
    const lot = "0193b6c2-1f00-7000-8000-00000000000a";
    const other = "0193b6c2-1f00-7000-8000-00000000000b";
    const path = `/api/v1/sowings?seed_lot_id=${lot}`;
    await expect(offlineRead(SCOPE_A, path)).rejects.toThrow(TypeError);
    await writeCached(SCOPE_A, "/api/v1/sowings", [
      { id: "1", seed_lot_id: lot },
      { id: "2", seed_lot_id: other },
      { id: "3", seed_lot_id: null },
    ]);
    await expect(offlineRead(SCOPE_A, path)).resolves.toEqual([
      { id: "1", seed_lot_id: lot },
    ]);
    await expect(cachedRead(SCOPE_A, path, unreachable)).resolves.toEqual([
      { id: "1", seed_lot_id: lot },
    ]);
    await expect(offlineRead(SCOPE_B, path)).rejects.toThrow(TypeError);
    // Its own copy, once there is one, comes first.
    await writeCached(SCOPE_A, path, [{ id: "4", seed_lot_id: lot }]);
    await expect(offlineRead(SCOPE_A, path)).resolves.toEqual([
      { id: "4", seed_lot_id: lot },
    ]);
  });

  it("answers today's question with an earlier day's copy, never a later one", async () => {
    await writeCached(SCOPE_A, "/api/v1/dashboard?today=2026-12-20", {
      today: "x",
    });
    await expect(
      offlineRead(SCOPE_A, "/api/v1/dashboard?today=2026-12-23"),
    ).resolves.toBeTruthy();
    await expect(
      offlineRead(SCOPE_A, "/api/v1/dashboard?today=2026-12-19"),
    ).rejects.toThrow(TypeError);
  });
});

describe("READ-CACHE-001 read cache", () => {
  it("caches only collection GET reads", () => {
    expect(isCacheableRead("/api/v1/plants")).toBe(true);
    expect(isCacheableRead("/api/v1/plants?x=1", "get")).toBe(true);
    expect(isCacheableRead("/api/v1/dashboard?today=2026-12-12")).toBe(true);
    expect(isCacheableRead("/api/v1/plants", "POST")).toBe(false);
    expect(isCacheableRead("/api/v1/plants/abc", "DELETE")).toBe(false);
    expect(isCacheableRead("/api/v1/plants/abc/delete-preview")).toBe(false);
    expect(isCacheableRead("/api/v1/acquisitions/accession-preview")).toBe(
      false,
    );
    expect(
      isCacheableRead("/api/v1/plants/0193b6c2-1f00-7000-8000-000000000001"),
    ).toBe(true);
    expect(isCacheableRead("/api/v1/auth/session")).toBe(false);
  });

  it("keeps each server and user apart and clears everything on demand", async () => {
    await writeCached(SCOPE_A, PATH, ["a"]);
    await writeCached(SCOPE_B, PATH, ["b"]);
    expect(await readCached(SCOPE_A, PATH)).toEqual(["a"]);
    expect(await readCached(SCOPE_B, PATH)).toEqual(["b"]);
    expect(
      await readCached("https://other.example|user-a", PATH),
    ).toBeUndefined();
    window.localStorage.setItem("unrelated", "kept");
    void clearReadCache();
    expect(await readCached(SCOPE_A, PATH)).toBeUndefined();
    expect(window.localStorage.getItem("unrelated")).toBe("kept");
  });

  it("uses the network when it answers in time and stores the answer", async () => {
    await writeCached(SCOPE_A, PATH, ["old"]);
    await expect(
      cachedRead(SCOPE_A, PATH, () => Promise.resolve(["new"])),
    ).resolves.toEqual(["new"]);
    await vi.waitFor(async () => {
      expect(await readCached(SCOPE_A, PATH)).toEqual(["new"]);
    });
  });

  it("serves the cached copy on slow signal and refreshes it in the background", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await writeCached(SCOPE_A, PATH, ["old"]);
    let answer: (value: string[]) => void = () => undefined;
    const read = cachedRead(
      SCOPE_A,
      PATH,
      () =>
        new Promise<string[]>((resolve) => {
          answer = resolve;
        }),
    );
    await vi.advanceTimersByTimeAsync(GRACE_MS);
    await expect(read).resolves.toEqual(["old"]);
    answer(["fresh"]);
    await vi.waitFor(async () => {
      expect(await readCached(SCOPE_A, PATH)).toEqual(["fresh"]);
    });
  });

  it("falls back offline but never hides an HTTP error", async () => {
    await writeCached(SCOPE_A, PATH, ["old"]);
    await expect(
      cachedRead(SCOPE_A, PATH, () =>
        Promise.reject(new TypeError("Failed to fetch")),
      ),
    ).resolves.toEqual(["old"]);
    const notFound = new Error("404");
    await expect(
      cachedRead(SCOPE_A, PATH, () => Promise.reject(notFound)),
    ).rejects.toBe(notFound);
    await expect(
      cachedRead(SCOPE_B, PATH, () =>
        Promise.reject(new TypeError("Failed to fetch")),
      ),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("keeps the cache within its size budget, oldest first", async () => {
    const big = "x".repeat(6_000_000);
    for (let index = 0; index < 8; index += 1)
      await writeCached(SCOPE_A, `${PATH}/${String(index)}`, big);
    expect(await readCached(SCOPE_A, `${PATH}/7`)).toBe(big);
    expect(await readCached(SCOPE_A, `${PATH}/0`)).toBeUndefined();
    await writeCached(SCOPE_A, `${PATH}/huge`, "x".repeat(8_000_001));
    expect(await readCached(SCOPE_A, `${PATH}/huge`)).toBeUndefined();
  });

  it("does not serve a cached copy once authorization has ended", async () => {
    await writeCached(SCOPE_A, PATH, ["old"]);
    const ended = new Error("signed out");
    await expect(
      cachedRead(
        SCOPE_A,
        PATH,
        () => Promise.reject(new TypeError("Failed to fetch")),
        () => {
          throw ended;
        },
      ),
    ).rejects.toBe(ended);
  });
  it("serves nothing after sign-out even when the new mark cannot be stored", async () => {
    await writeCached(SCOPE_A, PATH, ["old"]);
    const refuse = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    // The storage behind it stays as it was, as while it is still being emptied.
    const clear = vi
      .spyOn(IDBObjectStore.prototype, "clear")
      .mockImplementation(() => undefined as never);
    try {
      void clearReadCache();
      expect(await readCached(SCOPE_A, PATH)).toBeUndefined();
      await expect(offlineRead(SCOPE_A, PATH)).rejects.toThrow(TypeError);
    } finally {
      refuse.mockRestore();
      clear.mockRestore();
    }
  });
  it("still answers a successful read when storage is full", async () => {
    const refuse = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    const full = vi
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(refuse);
    await expect(
      cachedRead(SCOPE_A, PATH, () => Promise.resolve(["new"])),
    ).resolves.toEqual(["new"]);
    // The read saves its copy when the page is idle. Storage must refuse that one too: once
    // restored it would keep it.
    await vi.waitFor(
      () => {
        expect(full).toHaveBeenCalledTimes(1);
      },
      { timeout: 5_000 },
    );
    await writeCached(SCOPE_A, PATH, ["new"]);
    expect(full).toHaveBeenCalledTimes(2);
    full.mockRestore();
    expect(await readCached(SCOPE_A, PATH)).toBeUndefined();
  });

  it("holds the lists of a large collection together", async () => {
    // Seed lots, journal and sowings of a collection with several hundred records.
    for (const path of ["seed-lots", "events", "sowings"])
      await writeCached(SCOPE_A, `/api/v1/${path}`, "x".repeat(700_000));
    for (const path of ["seed-lots", "events", "sowings"])
      expect(await readCached(SCOPE_A, `/api/v1/${path}`)).toHaveLength(
        700_000,
      );
  });

  it("caches opened taxon reading pages for offline reading", () => {
    expect(isOfflineReadable("/api/v1/taxa/wfo-7000000561")).toBe(true);
    expect(
      isOfflineReadable("/api/v1/taxa/wfo-7000000561/article", "PUT"),
    ).toBe(false);
  });
});
