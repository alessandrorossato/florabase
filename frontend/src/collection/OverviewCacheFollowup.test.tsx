import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { logout, requestJson } from "../auth/AuthProvider";
import { AuthContext, type AuthContextValue } from "../auth/context";
import {
  clearDetailCountCaches,
  journalEntryCountCache,
  photoCountCache,
  plantHarvestsCache,
  seedLotSowingsCache,
  sowingGerminationCache,
  sowingSummaryCache,
} from "../cache/detailCountCaches";
import { localDay } from "../schedule/state";
import { acquireTestAuth } from "../test/auth";
import {
  cachedWorkspaceExtras,
  clearWorkspaceExtrasCache,
  rememberWorkspaceExtras,
} from "../workspaces/extrasCache";
import {
  cachedDashboard,
  clearDashboardCache,
  rememberDashboard,
  type DashboardResponse,
} from "./api";
import { emptyOverview } from "./dashboardFixtures";
import { DashboardOverview } from "./DashboardScreen";

function dashboardWithWork(label: string): DashboardResponse {
  return {
    counts: {
      active_plants: 5,
      active_plant_groups: 1,
      active_seed_lots: 3,
      active_sowings: 2,
      botanical_identities: 4,
      events: 9,
    },
    recent_events: [],
    overview: {
      ...emptyOverview,
      due_today: 1,
      due_today_items: [
        {
          id: "act-1",
          title: label,
          activity_kind: "water",
          due_on: "2026-12-12",
          status: "planned",
          version: 1,
          overdue: false,
          linked_event_id: null,
          target: {
            kind: "plant",
            id: "plant-1",
            label: "Monstera deliciosa",
            scientific_name: "Monstera deliciosa",
            lifecycle: "active",
          },
          notes: null,
          completed_at: null,
          cancelled_at: null,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
        },
      ],
    },
  };
}

afterEach(() => {
  cleanup();
  clearDashboardCache();
  clearWorkspaceExtrasCache();
  clearDetailCountCaches();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("KPI-NO-REMOUNT-001: overview cache invalidation and midnight date change", () => {
  it("clears lastDashboard, lastExtras, and detail count caches on a successful write, logout, and session expiry", async () => {
    const { auth, capability } = await acquireTestAuth({ csrfToken: "csrf" });
    const today = localDay();
    const sample = dashboardWithWork("Water Monstera");

    const seedAll = () => {
      rememberDashboard(capability, today, sample);
      rememberWorkspaceExtras(capability, "sourcing", {
        suppliers: 4,
        orders: 2,
      });
      journalEntryCountCache.set(capability, "plant:p1", 3);
      photoCountCache.set(capability, "plant:p1", 2);
      plantHarvestsCache.set(capability, "plant:p1", [{ id: "h1" }]);
      seedLotSowingsCache.set(capability, "lot-1", [{ id: "s1" }]);
      sowingSummaryCache.set(capability, "s1", {
        plants: [],
        plant_groups: [],
      });
      sowingGerminationCache.set(capability, "s1", { observations: [] });
    };

    const expectAllCleared = () => {
      expect(cachedDashboard(capability, today)).toBeUndefined();
      expect(cachedWorkspaceExtras(capability, "sourcing")).toBeUndefined();
      expect(
        journalEntryCountCache.get(capability, "plant:p1"),
      ).toBeUndefined();
      expect(photoCountCache.get(capability, "plant:p1")).toBeUndefined();
      expect(plantHarvestsCache.get(capability, "plant:p1")).toBeUndefined();
      expect(seedLotSowingsCache.get(capability, "lot-1")).toBeUndefined();
      expect(sowingSummaryCache.get(capability, "s1")).toBeUndefined();
      expect(sowingGerminationCache.get(capability, "s1")).toBeUndefined();
    };

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.includes("/auth/session")) {
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "expired" }), { status: 401 }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    // 1. Successful non-GET request clears all overview and detail count caches.
    seedAll();
    expect(cachedDashboard(capability, today)).toBeDefined();
    expect(journalEntryCountCache.get(capability, "plant:p1")).toBe(3);

    await requestJson("/api/v1/plants", {
      capability,
      method: "POST",
      body: "{}",
    });
    expectAllCleared();

    // 2. logout() clears all overview and detail count caches.
    seedAll();
    await logout("csrf").catch(() => undefined);
    expectAllCleared();

    // 3. Session expiry (unauthenticated transition) clears all overview and detail count caches.
    seedAll();
    await act(async () => {
      auth.sessionExpired();
      await Promise.resolve();
    });
    await waitFor(() => {
      expectAllCleared();
    });
  });

  it("shows the error state on Today instead of yesterday's lists when the local date changes and re-read fails", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 11, 12, 23, 59, 45));

    const auth: AuthContextValue = (await acquireTestAuth()).auth;
    const yesterdayData = dashboardWithWork("Yesterday watering task");

    let dashboardCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.includes("/api/v1/dashboard")) {
        dashboardCalls += 1;
        if (dashboardCalls === 1) {
          return Promise.resolve(
            new Response(JSON.stringify(yesterdayData), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ detail: "offline" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    render(
      <AuthContext.Provider value={auth}>
        <DashboardOverview />
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByText("Yesterday watering task"),
    ).toBeInTheDocument();

    // Advance past local midnight so the 30s calendar check detects the new day
    // and triggers a failing dashboard re-read.
    await act(async () => {
      vi.advanceTimersByTime(35_000);
      await Promise.resolve();
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /could not load/i,
    );
    expect(
      screen.queryByText("Yesterday watering task"),
    ).not.toBeInTheDocument();
  });
});
