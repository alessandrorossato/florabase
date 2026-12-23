import "fake-indexeddb/auto";
import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logout, requestJson } from "../auth/AuthProvider";
import { acquireTestAuth } from "../test/auth";
import { readCached } from "./readCache";

const SCOPE = `${window.location.origin}|00000000-0000-0000-0000-000000000001`;
const saved = (path: string) => readCached(SCOPE, path);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("READ-CACHE-001 wiring", () => {
  it("stores collection reads per user, and writes mark them outdated and sign-out clears them", async () => {
    const { capability } = await acquireTestAuth({ csrfToken: "csrf" });
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify([{ id: "p1" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await requestJson("/api/v1/plants", { capability });
    await vi.waitFor(async () => {
      expect(await saved("/api/v1/plants")).toEqual([{ id: "p1" }]);
    });
    await requestJson("/api/v1/auth/whatever", { capability });
    await requestJson("/api/v1/seed-lots", { capability });
    await vi.waitFor(async () => {
      expect(await saved("/api/v1/seed-lots")).toBeDefined();
    });
    expect(await saved("/api/v1/auth/whatever")).toBeUndefined();

    const writes = () =>
      Number(window.localStorage.getItem("florabase.readCache.writes"));
    const before = writes();
    await requestJson("/api/v1/plants", {
      capability,
      method: "POST",
      body: "{}",
    });
    // Kept for reading offline, marked so that a slow server never hides the change.
    expect(writes()).toBe(before + 1);
    expect(await saved("/api/v1/plants")).toBeDefined();

    await logout("csrf").catch(() => undefined);
    expect(await saved("/api/v1/plants")).toBeUndefined();
    expect(await saved("/api/v1/seed-lots")).toBeUndefined();
  });

  it("clears cached reads when the session ends without an explicit sign-out", async () => {
    const { auth, capability } = await acquireTestAuth({ csrfToken: "csrf" });
    vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
      Promise.resolve(
        (input instanceof Request ? input.url : input.toString()).includes(
          "/auth/session",
        )
          ? new Response(JSON.stringify({ detail: "expired" }), { status: 401 })
          : new Response(JSON.stringify([{ id: "p1" }]), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
      ),
    );
    await requestJson("/api/v1/plants", { capability });
    await vi.waitFor(async () => {
      expect(await saved("/api/v1/plants")).toBeDefined();
    });
    await act(async () => {
      auth.sessionExpired();
      await Promise.resolve();
    });
    await vi.waitFor(async () => {
      expect(await saved("/api/v1/plants")).toBeUndefined();
    });
  });
});
