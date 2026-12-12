import { afterEach, describe, expect, it, vi } from "vitest";
import { logout, requestJson } from "../auth/AuthProvider";
import { acquireTestAuth } from "../test/auth";
import { readCached } from "./readCache";

function cachedKeys(): number {
  return Object.keys(window.localStorage).filter((name) =>
    name.startsWith("florabase.readCache.v1:"),
  ).length;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("READ-CACHE-001 wiring", () => {
  it("stores collection reads per user, and writes or sign-out clear them", async () => {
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
    expect(cachedKeys()).toBe(1);
    expect(
      readCached(
        `${window.location.origin}|00000000-0000-0000-0000-000000000001`,
        "/api/v1/plants",
      ),
    ).toEqual([{ id: "p1" }]);

    await requestJson("/api/v1/auth/whatever", { capability });
    expect(cachedKeys()).toBe(1);

    await requestJson("/api/v1/plants", {
      capability,
      method: "POST",
      body: "{}",
    });
    expect(cachedKeys()).toBe(0);

    await requestJson("/api/v1/seed-lots", { capability });
    expect(cachedKeys()).toBe(1);
    await logout("csrf").catch(() => undefined);
    expect(cachedKeys()).toBe(0);
  });
});
