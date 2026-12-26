import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../../auth/context";
import { clearDashboardCache } from "../../collection/dashboardCache";
import { OnlineEnrichmentPromptLayer } from "../../enrichment-sources/OnlineEnrichmentPromptLayer";
import { HelpScreen } from "../../settings/HelpScreen";
import { acquireTestAuth } from "../../test/auth";
import { clearWhatsNewBlockers } from "../../whats-new/deferral";
import { createWhatsNewStore } from "../../whats-new/storage";
import { WhatsNewLayer } from "../../whats-new/WhatsNewLayer";
import { FirstSignInTourTrigger } from "./FirstSignInTourTrigger";
import { FIRST_SIGN_IN_TOUR_STATE_KEY } from "./storage";
import type { TourNavigate } from "./types";

function allowNavigate(): ReturnType<typeof vi.fn<TourNavigate>> {
  return vi.fn<TourNavigate>((_href, onProceed) => {
    onProceed?.();
  });
}

function dashboardResponse(botanicalIdentities: number) {
  return {
    counts: {
      active_plants: 0,
      active_plant_groups: 0,
      active_seed_lots: 0,
      active_sowings: 0,
      botanical_identities: botanicalIdentities,
      unreviewed_identities: 0,
      stalled_sowings: 0,
      unplanted_seed_lots: 0,
    },
    overview: {
      overdue: 0,
      due_today: 0,
      next_seven_days: 0,
      upcoming: [],
      overdue_items: [],
      due_today_items: [],
      next_seven_days_items: [],
      recent_activity: [],
    },
    photos: [],
  };
}

function mockDashboardFetch(botanicalIdentities: number) {
  return vi.fn((input: RequestInfo | URL) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.includes("/api/v1/dashboard")) {
      return Promise.resolve(
        new Response(JSON.stringify(dashboardResponse(botanicalIdentities)), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.includes("/api/v1/enrichment-sources/online/prompt")) {
      return Promise.resolve(
        new Response(JSON.stringify({ enabled: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.reject(new Error(`Unexpected fetch: ${url}`));
  });
}

describe("FirstSignInTourTrigger", () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearDashboardCache();
    clearWhatsNewBlockers();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    clearDashboardCache();
    clearWhatsNewBlockers();
    vi.restoreAllMocks();
  });

  it("starts automatically on an empty server and walks through all 11 steps", async () => {
    const { auth } = await acquireTestAuth({
      session: { owner: true, demo_readonly: false },
    });
    const fetchMock = mockDashboardFetch(0);
    vi.stubGlobal("fetch", fetchMock);
    const onNavigate = allowNavigate();

    render(
      <AuthContext.Provider value={auth}>
        <FirstSignInTourTrigger isOnToday onNavigate={onNavigate} />
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Interactive guided tour" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Welcome to Florabase" }),
    ).toBeInTheDocument();

    const expectedRoutes = [
      "#/dashboard",
      "#/record",
      "#/collection",
      "#/plants",
      "#/enrichment",
      "#/data-sources",
      "#/sourcing",
      "#/schedule",
      "#/labels",
      "#/import-export",
      "#/dashboard",
    ];
    expect(onNavigate).toHaveBeenCalledWith(
      expectedRoutes[0],
      expect.any(Function),
    );

    for (let i = 1; i < expectedRoutes.length; i += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      expect(onNavigate).toHaveBeenLastCalledWith(
        expectedRoutes[i],
        expect.any(Function),
      );
    }

    expect(
      screen.getByRole("heading", { name: "You are ready" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add your first species" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Import a spreadsheet" }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Add your first species" }),
    );
    expect(onNavigate).toHaveBeenLastCalledWith(
      "#/record?flow=add-species",
      expect.any(Function),
    );
    await waitFor(() => {
      expect(
        screen.queryByRole("region", { name: "Interactive guided tour" }),
      ).not.toBeInTheDocument();
    });
    expect(window.localStorage.getItem(FIRST_SIGN_IN_TOUR_STATE_KEY)).toBe(
      "completed",
    );
  });

  it("does not start when the server already has a botanical identity and remembers not-empty", async () => {
    const { auth } = await acquireTestAuth({
      session: { owner: true, demo_readonly: false },
    });
    const fetchMock = mockDashboardFetch(1);
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AuthContext.Provider value={auth}>
        <FirstSignInTourTrigger isOnToday onNavigate={allowNavigate()} />
      </AuthContext.Provider>,
    );

    await waitFor(() => {
      expect(window.localStorage.getItem(FIRST_SIGN_IN_TOUR_STATE_KEY)).toBe(
        "not-empty",
      );
    });
    expect(
      screen.queryByRole("region", { name: "Interactive guided tour" }),
    ).not.toBeInTheDocument();
  });

  it("does not start in demo mode, offline, during re-authentication, or after dismissal", async () => {
    const fetchMock = mockDashboardFetch(0);
    vi.stubGlobal("fetch", fetchMock);

    // 1. Demo mode
    const { auth: demoAuth } = await acquireTestAuth({
      session: {
        owner: false,
        demo_readonly: true,
      },
    });
    const { unmount: unmountDemo } = render(
      <AuthContext.Provider value={demoAuth}>
        <FirstSignInTourTrigger isOnToday onNavigate={allowNavigate()} />
      </AuthContext.Provider>,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    unmountDemo();

    // 2. Offline mode
    const { auth: baseAuth } = await acquireTestAuth({
      session: {
        owner: true,
        demo_readonly: false,
      },
    });
    const offlineAuth: AuthContextValue = {
      ...baseAuth,
      state: {
        status: "offline",
        session:
          baseAuth.state.status === "authenticated"
            ? baseAuth.state.session
            : (undefined as never),
      },
    };
    const { unmount: unmountOffline } = render(
      <AuthContext.Provider value={offlineAuth}>
        <FirstSignInTourTrigger isOnToday onNavigate={allowNavigate()} />
      </AuthContext.Provider>,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    unmountOffline();

    // 3. Re-authentication
    const reauthAuth: AuthContextValue = {
      ...baseAuth,
      state: {
        status: "unauthenticated",
        retainedIdentity:
          baseAuth.state.status === "authenticated"
            ? baseAuth.state.session
            : undefined,
      },
    };
    const { unmount: unmountReauth } = render(
      <AuthContext.Provider value={reauthAuth}>
        <FirstSignInTourTrigger isOnToday onNavigate={allowNavigate()} />
      </AuthContext.Provider>,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    unmountReauth();

    // 4. Already dismissed
    window.localStorage.setItem(FIRST_SIGN_IN_TOUR_STATE_KEY, "skipped");
    render(
      <AuthContext.Provider value={baseAuth}>
        <FirstSignInTourTrigger isOnToday onNavigate={allowNavigate()} />
      </AuthContext.Provider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("region", { name: "Interactive guided tour" }),
    ).not.toBeInTheDocument();
  });

  function PromptAndTour({ isOnToday = true }: { isOnToday?: boolean }) {
    const [held, setHeld] = useState(true);
    return (
      <>
        <OnlineEnrichmentPromptLayer deferred={held} />
        <FirstSignInTourTrigger
          isOnToday={isOnToday}
          onNavigate={allowNavigate()}
          onHoldChange={setHeld}
        />
      </>
    );
  }

  async function renderPromptAndTour(isOnToday = true) {
    const { auth } = await acquireTestAuth({
      session: {
        owner: true,
        demo_readonly: false,
        online_enrichment_prompt_needed: true,
      },
    });
    render(
      <AuthContext.Provider value={auth}>
        <PromptAndTour isOnToday={isOnToday} />
      </AuthContext.Provider>,
    );
  }

  it("asks about online enrichment only after the tour is closed", async () => {
    vi.stubGlobal("fetch", mockDashboardFetch(0));
    await renderPromptAndTour();

    expect(screen.queryByRole("button", { name: /not now/i })).toBeNull();
    await screen.findByRole("region", { name: "Interactive guided tour" });
    expect(screen.queryByRole("button", { name: /not now/i })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Skip tour" }));
    fireEvent.click(await screen.findByRole("button", { name: /not now/i }));
    expect(
      screen.queryByRole("region", { name: "Interactive guided tour" }),
    ).not.toBeInTheDocument();
  });

  it("asks at once when the tour does not start: collection in use, failed check, another page", async () => {
    vi.stubGlobal("fetch", mockDashboardFetch(3));
    await renderPromptAndTour();
    await screen.findByRole("button", { name: /not now/i });
    cleanup();
    window.localStorage.clear();

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("down")));
    await renderPromptAndTour();
    await screen.findByRole("button", { name: /not now/i });
    cleanup();

    await renderPromptAndTour(false);
    await screen.findByRole("button", { name: /not now/i });
    expect(
      screen.queryByRole("region", { name: "Interactive guided tour" }),
    ).not.toBeInTheDocument();
  });

  it("starts the tour before the question when an offline session comes back on Today", async () => {
    vi.stubGlobal("fetch", mockDashboardFetch(0));
    const { auth } = await acquireTestAuth({
      session: {
        owner: true,
        demo_readonly: false,
        online_enrichment_prompt_needed: true,
      },
    });
    const offline = {
      ...auth,
      state: { ...auth.state, status: "offline" },
    } as AuthContextValue;
    const view = render(
      <AuthContext.Provider value={offline}>
        <PromptAndTour />
      </AuthContext.Provider>,
    );
    expect(
      screen.queryByRole("region", { name: "Interactive guided tour" }),
    ).toBeNull();

    view.rerender(
      <AuthContext.Provider value={auth}>
        <PromptAndTour />
      </AuthContext.Provider>,
    );
    await screen.findByRole("region", { name: "Interactive guided tour" });
    expect(screen.queryByRole("button", { name: /not now/i })).toBeNull();
  });

  it.each([
    ["a collection", 3],
    ["an empty collection", 0],
  ])(
    "lets the prompts follow one another after an update with %s",
    async (_with, identities) => {
      // What's New opens while the tour is still checking.
      const answer = mockDashboardFetch(identities);
      let finishCheck: () => void = () => undefined;
      const checking = new Promise<void>((resolve) => {
        finishCheck = resolve;
      });
      vi.stubGlobal(
        "fetch",
        async (input: RequestInfo | URL, init?: RequestInit) => {
          await Promise.race([
            checking,
            new Promise((_resolve, reject) => {
              // A cancelled request ends at once, as in a browser.
              init?.signal?.addEventListener("abort", () => {
                reject(new DOMException("Aborted", "AbortError"));
              });
            }),
          ]);
          return answer(input);
        },
      );
      // Used before the update, but never asked about the tour or about online enrichment.
      window.localStorage.setItem("florabase.appearance", "dark");
      const { auth } = await acquireTestAuth({
        session: {
          owner: true,
          demo_readonly: false,
          online_enrichment_prompt_needed: true,
        },
      });
      render(
        <AuthContext.Provider value={auth}>
          <WhatsNewLayer
            demoReadOnly={false}
            runningVersion="0.1.0-beta.18"
            releases={[
              {
                version: "0.1.0-beta.18",
                date: "2026-12-25",
                highlights: [
                  { title: "Guided tour", body: "New guided tour." },
                ],
              },
            ]}
          />
          <PromptAndTour />
        </AuthContext.Provider>,
      );

      await screen.findByText("New guided tour.");
      expect(screen.queryByRole("button", { name: /not now/i })).toBeNull();

      finishCheck();
      fireEvent.click(screen.getByRole("button", { name: "Got it" }));
      if (identities === 0) {
        const tour = await screen.findByRole("region", {
          name: "Interactive guided tour",
        });
        expect(screen.queryByRole("button", { name: /not now/i })).toBeNull();
        fireEvent.click(within(tour).getByRole("button", { name: /skip/i }));
      }
      await screen.findByRole("button", { name: /not now/i });
      expect(screen.queryByText("New guided tour.")).toBeNull();
    },
  );

  it("does not trigger What's New on a fresh install that finished the tour", async () => {
    const { auth } = await acquireTestAuth({
      session: { owner: true, demo_readonly: false },
    });
    vi.stubGlobal("fetch", mockDashboardFetch(0));

    render(
      <AuthContext.Provider value={auth}>
        <WhatsNewLayer
          demoReadOnly={false}
          runningVersion="0.1.0-beta.18"
          releases={[
            {
              version: "0.1.0-beta.18",
              date: "2026-12-25",
              highlights: [{ title: "Guided tour", body: "New guided tour." }],
            },
          ]}
        />
        <FirstSignInTourTrigger isOnToday onNavigate={allowNavigate()} />
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Interactive guided tour" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Skip tour" }));
    await waitFor(() => {
      expect(window.localStorage.getItem(FIRST_SIGN_IN_TOUR_STATE_KEY)).toBe(
        "skipped",
      );
    });

    const whatsNewStore = createWhatsNewStore();
    expect(await whatsNewStore.hasPriorDeviceUse()).toBe(false);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("handles storage errors gracefully without breaking", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Access denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Access denied", "SecurityError");
    });

    const { auth } = await acquireTestAuth({
      session: { owner: true, demo_readonly: false },
    });
    vi.stubGlobal("fetch", mockDashboardFetch(0));

    render(
      <AuthContext.Provider value={auth}>
        <FirstSignInTourTrigger isOnToday onNavigate={allowNavigate()} />
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByRole("region", { name: "Interactive guided tour" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Skip tour" }));
    expect(
      screen.queryByRole("region", { name: "Interactive guided tour" }),
    ).not.toBeInTheDocument();
  });

  it("restarts from Settings → Help even when the collection is non-empty and already ruled out", async () => {
    window.localStorage.setItem(FIRST_SIGN_IN_TOUR_STATE_KEY, "not-empty");
    const { auth } = await acquireTestAuth({
      session: { owner: true, demo_readonly: false },
    });
    const onNavigate = allowNavigate();

    render(
      <AuthContext.Provider value={auth}>
        <HelpScreen />
        <FirstSignInTourTrigger isOnToday={false} onNavigate={onNavigate} />
      </AuthContext.Provider>,
    );

    expect(
      screen.queryByRole("region", { name: "Interactive guided tour" }),
    ).not.toBeInTheDocument();

    const guidedTourSection = screen.getByRole("region", {
      name: "Guided tour",
    });
    fireEvent.click(
      within(guidedTourSection).getByRole("button", {
        name: "Start guided tour",
      }),
    );

    expect(
      await screen.findByRole("region", { name: "Interactive guided tour" }),
    ).toBeInTheDocument();
    expect(onNavigate).toHaveBeenCalledWith(
      "#/dashboard",
      expect.any(Function),
    );
  });
});
