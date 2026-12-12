import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GRACE_MS,
  cachedRead,
  clearReadCache,
  isCacheableRead,
  readCached,
  writeCached,
} from "./readCache";

const SCOPE_A = "https://garden.example|user-a";
const SCOPE_B = "https://garden.example|user-b";
const PATH = "/api/v1/plants";

beforeEach(() => {
  clearReadCache();
});
afterEach(() => {
  vi.useRealTimers();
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

  it("keeps each server and user apart and clears everything on demand", () => {
    writeCached(SCOPE_A, PATH, ["a"]);
    writeCached(SCOPE_B, PATH, ["b"]);
    expect(readCached(SCOPE_A, PATH)).toEqual(["a"]);
    expect(readCached(SCOPE_B, PATH)).toEqual(["b"]);
    expect(readCached("https://other.example|user-a", PATH)).toBeUndefined();
    window.localStorage.setItem("unrelated", "kept");
    clearReadCache();
    expect(readCached(SCOPE_A, PATH)).toBeUndefined();
    expect(window.localStorage.getItem("unrelated")).toBe("kept");
  });

  it("uses the network when it answers in time and stores the answer", async () => {
    writeCached(SCOPE_A, PATH, ["old"]);
    await expect(
      cachedRead(SCOPE_A, PATH, () => Promise.resolve(["new"])),
    ).resolves.toEqual(["new"]);
    expect(readCached(SCOPE_A, PATH)).toEqual(["new"]);
  });

  it("serves the cached copy on slow signal and refreshes it in the background", async () => {
    vi.useFakeTimers();
    writeCached(SCOPE_A, PATH, ["old"]);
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
    await vi.waitFor(() => {
      expect(readCached(SCOPE_A, PATH)).toEqual(["fresh"]);
    });
  });

  it("falls back offline but never hides an HTTP error", async () => {
    writeCached(SCOPE_A, PATH, ["old"]);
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

  it("keeps the cache within its size budget, oldest first", () => {
    const big = "x".repeat(300_000);
    for (let index = 0; index < 8; index += 1)
      writeCached(SCOPE_A, `${PATH}/${String(index)}`, big);
    expect(readCached(SCOPE_A, `${PATH}/7`)).toBe(big);
    expect(readCached(SCOPE_A, `${PATH}/0`)).toBeUndefined();
    writeCached(SCOPE_A, `${PATH}/huge`, "x".repeat(500_000));
    expect(readCached(SCOPE_A, `${PATH}/huge`)).toBeUndefined();
  });

  it("does not serve a cached copy once authorization has ended", async () => {
    writeCached(SCOPE_A, PATH, ["old"]);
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
  it("still answers a successful read when storage is full", async () => {
    const full = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    await expect(
      cachedRead(SCOPE_A, PATH, () => Promise.resolve(["new"])),
    ).resolves.toEqual(["new"]);
    full.mockRestore();
  });
});
