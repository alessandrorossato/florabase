import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider, requestJson } from "../../auth/AuthProvider";
import { AuthContext, useAuth } from "../../auth/context";
import { HelpScreen } from "../../settings/HelpScreen";
import { acquireTestAuth } from "../../test/auth";
import { clearWhatsNewBlockers } from "../../whats-new/deferral";
import { WorkbenchShell } from "../WorkbenchShell";
import type { TourNavigate } from "../tour/types";
import { DemoExperience } from "./DemoExperience";
import {
  extractDemoReadOnlyMessage,
  notifyDemoReadOnlyBlocked,
} from "./readonlyNotice";
import {
  buildDemoTourSteps,
  DEMO_INSTALL_URL,
  DEMO_TOUR_DISMISSED_KEY,
  hasExplicitTourParam,
} from "./tourSteps";

function allowNavigate(): ReturnType<typeof vi.fn<TourNavigate>> {
  return vi.fn<TourNavigate>((_href, onProceed) => {
    onProceed?.();
  });
}

function DemoAuthProbe() {
  const { state, capability } = useAuth();
  if (state.status !== "authenticated") {
    return <p>{state.status}</p>;
  }
  return (
    <div>
      <p>{`demo:${String(state.session.demo_readonly)}`}</p>
      <p>{`csrf:${state.csrfToken}`}</p>
      <button
        type="button"
        onClick={() => {
          void requestJson("/api/v1/plants", {
            method: "POST",
            capability,
          }).catch(() => undefined);
        }}
      >
        Attempt write
      </button>
      {state.session.demo_readonly && (
        <DemoExperience onNavigate={allowNavigate()} />
      )}
    </div>
  );
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

describe("DemoExperience", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState({}, "", "/#/dashboard");
  });

  afterEach(() => {
    cleanup();
    clearWhatsNewBlockers();
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.sessionStorage.clear();
  });

  it("auto-starts the guided tour on first visit and resolves real showcase fig records without writes", async () => {
    const { auth } = await acquireTestAuth({
      session: { demo_readonly: true, owner: false },
    });
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      expect(init?.method ?? "GET").toBe("GET");
      if (url.endsWith("/api/v1/botanical-identities")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "id-olive",
                scientific_name: "Olea europaea",
                cultivar_name: null,
              },
              {
                id: "id-fig-dottato",
                scientific_name: "Ficus carica",
                cultivar_name: "Dottato",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.endsWith("/api/v1/plants")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              {
                id: "plant-fig-mother",
                label: "Fig, mother tree",
                botanical_identity_id: "id-fig-dottato",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.endsWith("/api/v1/sowings")) {
        return Promise.resolve(
          new Response(
            JSON.stringify([{ id: "sow-tom", label: "Tomatoes, first year" }]),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const onNavigate = allowNavigate();
    render(
      <AuthContext.Provider value={auth}>
        <DemoExperience onNavigate={onNavigate} />
      </AuthContext.Provider>,
    );

    const expectedSteps = buildDemoTourSteps({
      figIdentityId: "id-fig-dottato",
      figPlantId: "plant-fig-mother",
      sowingId: "sow-tom",
    });

    expect(
      screen.getByRole("region", { name: "Public demo notice" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Read-only demo")).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Interactive guided tour" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: expectedSteps[0].title }),
    ).toBeInTheDocument();
    expect(onNavigate).toHaveBeenCalledWith(
      "#/dashboard",
      expect.any(Function),
    );

    // Wait for runtime showcase lookup to settle and update steps before stepping through.
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const expectedHrefs = [
      "#/dashboard",
      "#/plants?view=gallery",
      "#/identities/id-fig-dottato",
      "#/identities/id-fig-dottato?tab=about",
      "#/plants/plant-fig-mother",
      "#/lineage/plant/plant-fig-mother",
      "#/sowings/sow-tom",
      "#/media",
      "#/geography/species-distribution?identity=id-fig-dottato",
      "#/events",
      "#/schedule",
      "#/orders",
      "#/acquisitions",
      "#/dashboard",
    ];

    for (let index = 1; index < expectedSteps.length; index += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Next" }));
      expect(
        screen.getByRole("heading", { name: expectedSteps[index].title }),
      ).toBeInTheDocument();
      expect(onNavigate).toHaveBeenLastCalledWith(
        expectedHrefs[index],
        expect.any(Function),
      );
    }

    const installLinks = screen.getAllByRole("link", {
      name: "Install Florabase",
    });
    expect(installLinks.length).toBeGreaterThanOrEqual(2);
    expect(installLinks[0]).toHaveAttribute("href", DEMO_INSTALL_URL);
    expect(DEMO_INSTALL_URL).toContain(
      "github.com/alessandrorossato/florabase",
    );
    expect(
      screen.getByRole("button", { name: "Explore freely" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(
      screen.getByRole("heading", {
        name: expectedSteps[expectedSteps.length - 2].title,
      }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: `Go to step 3: ${expectedSteps[2].title}`,
      }),
    );
    expect(
      screen.getByRole("heading", { name: expectedSteps[2].title }),
    ).toBeInTheDocument();
    expect(onNavigate).toHaveBeenLastCalledWith(
      "#/identities/id-fig-dottato",
      expect.any(Function),
    );
  });

  it("falls back to list routes when showcase lookups fail or find no matching records", async () => {
    const { auth } = await acquireTestAuth({
      session: { demo_readonly: true, owner: false },
    });
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = requestUrl(input);
      if (url.endsWith("/api/v1/botanical-identities")) {
        return Promise.resolve(new Response("error", { status: 500 }));
      }
      if (url.endsWith("/api/v1/plants")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    const onNavigate = allowNavigate();
    render(
      <AuthContext.Provider value={auth}>
        <DemoExperience onNavigate={onNavigate} />
      </AuthContext.Provider>,
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onNavigate).toHaveBeenLastCalledWith(
      "#/plants?view=gallery",
      expect.any(Function),
    );

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onNavigate).toHaveBeenLastCalledWith(
      "#/identities",
      expect.any(Function),
    );

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onNavigate).toHaveBeenLastCalledWith(
      "#/enrichment",
      expect.any(Function),
    );

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onNavigate).toHaveBeenLastCalledWith(
      "#/plants",
      expect.any(Function),
    );

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onNavigate).toHaveBeenLastCalledWith(
      "#/lineage",
      expect.any(Function),
    );
  });

  it("persists dismissal on Escape and allows restarting from the banner or Settings → Help", () => {
    const onNavigate = allowNavigate();
    render(
      <>
        <DemoExperience onNavigate={onNavigate} />
        <HelpScreen />
      </>,
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.queryByRole("region", { name: "Interactive guided tour" }),
    ).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem(DEMO_TOUR_DISMISSED_KEY)).toBe("true");

    const banner = screen.getByRole("region", { name: "Public demo notice" });
    fireEvent.click(
      within(banner).getByRole("button", { name: "Start guided tour" }),
    );
    expect(
      screen.getByRole("region", { name: "Interactive guided tour" }),
    ).toBeInTheDocument();
    expect(window.sessionStorage.getItem(DEMO_TOUR_DISMISSED_KEY)).toBeNull();

    // Dismiss again, then restart from Settings → Help.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.queryByRole("region", { name: "Interactive guided tour" }),
    ).not.toBeInTheDocument();

    const helpTourSection = screen.getByRole("region", { name: "Guided tour" });
    fireEvent.click(
      within(helpTourSection).getByRole("button", {
        name: "Start guided tour",
      }),
    );
    expect(
      screen.getByRole("region", { name: "Interactive guided tour" }),
    ).toBeInTheDocument();
  });

  it("handles private-mode sessionStorage errors gracefully", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Access denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Access denied", "SecurityError");
    });

    const onNavigate = allowNavigate();
    render(<DemoExperience onNavigate={onNavigate} />);

    expect(
      screen.getByRole("region", { name: "Interactive guided tour" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Skip tour" }));
    expect(
      screen.queryByRole("region", { name: "Interactive guided tour" }),
    ).not.toBeInTheDocument();
  });

  it("opens the tour when ?tour=1 is present even after prior dismissal", () => {
    window.sessionStorage.setItem(DEMO_TOUR_DISMISSED_KEY, "true");
    window.history.replaceState({}, "", "/?tour=1#/dashboard");

    const onNavigate = allowNavigate();
    render(<DemoExperience onNavigate={onNavigate} />);

    expect(
      screen.getByRole("region", { name: "Interactive guided tour" }),
    ).toBeInTheDocument();
    expect(hasExplicitTourParam("?tour=1", "#/dashboard")).toBe(true);
    expect(hasExplicitTourParam("", "#/dashboard?tour=1")).toBe(true);
    expect(hasExplicitTourParam("", "#/dashboard")).toBe(false);
  });

  it("displays and dismisses read-only mutation notices", () => {
    const onNavigate = allowNavigate();
    render(<DemoExperience onNavigate={onNavigate} />);

    expect(
      extractDemoReadOnlyMessage({
        detail: { code: "demo_read_only", message: "Demo is read-only." },
      }),
    ).toBe("Demo is read-only.");
    expect(extractDemoReadOnlyMessage({ detail: "Request forbidden" })).toBe(
      null,
    );

    act(() => {
      notifyDemoReadOnlyBlocked("This public demo is read-only.");
    });

    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("This public demo is read-only.");

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("hides create actions and owner-only settings in WorkbenchShell demo mode while keeping Account (#/you)", () => {
    render(
      <WorkbenchShell
        section="settings"
        hash="#/settings"
        demoReadOnly
        onNavigate={vi.fn()}
      >
        <main>Demo body</main>
      </WorkbenchShell>,
    );

    expect(
      screen.queryByRole("button", { name: /Sign out/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Record/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /New record/i }),
    ).not.toBeInTheDocument();

    const railNav = screen.getByRole("navigation", { name: "Workspaces" });
    expect(
      within(railNav).getByRole("link", { name: "Account" }),
    ).toHaveAttribute("href", "#/you");

    // Owner-only settings links are hidden in the panel while safe links remain visible.
    const panelNav = screen.getByRole("navigation", {
      name: "Primary navigation",
    });
    expect(
      within(panelNav).queryByRole("link", { name: "Account" }),
    ).not.toBeInTheDocument();
    expect(
      within(panelNav).queryByRole("link", { name: "Import / Export" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "QR destination" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Appearance" }),
    ).toBeInTheDocument();
    // No group is left empty.
    for (const group of [
      "Account",
      "Data and media",
      "Printing and labels",
      "Import and export",
    ])
      expect(within(panelNav).queryByText(group)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Help" })).toBeInTheDocument();
  });

  it("authenticates demo_readonly sessions without POST /api/v1/auth/csrf and surfaces 403 demo notices", async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = requestUrl(input);
      if (url.endsWith("/api/v1/auth/session")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user_id: "00000000-0000-0000-0000-000000000000",
              login_name: "",
              display_name: "Demo visitor",
              owner: false,
              canonical_origin: "https://demo.example.org",
              demo_readonly: true,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.endsWith("/api/v1/botanical-identities")) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (
        url.endsWith("/api/v1/plants") &&
        (!init?.method || init.method === "GET")
      ) {
        return Promise.resolve(
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.endsWith("/api/v1/plants") && init?.method === "POST") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              detail: {
                code: "demo_read_only",
                message: "This public demo is read-only.",
              },
            }),
            { status: 403, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AuthProvider>
        <DemoAuthProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("demo:true")).toBeInTheDocument();
    });
    expect(screen.getByText("csrf:")).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([input]) =>
        requestUrl(input).includes("/api/v1/auth/csrf"),
      ),
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Attempt write" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "This public demo is read-only.",
      );
    });
  });
});
