import { readFileSync } from "node:fs";

import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { WorkbenchShell } from "./WorkbenchShell";
import { PageFrame } from "../components/PageFrame";
import { TaskDialog } from "../components/TaskDialog";
import { allDestinations, workspaces } from "./navigation";

let auth: AuthContextValue;
beforeEach(async () => {
  auth = (await acquireTestAuth()).auth;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("florabase.workbench.panel-collapsed.v1");
});

function searchResponse(q: string) {
  return {
    query: q,
    total: 2,
    offset: 0,
    limit: 5,
    groups: [
      {
        kind: "seed_lot",
        total: 1,
        items: [
          {
            kind: "seed_lot",
            id: "0190d2a8-0000-7000-8000-000000000001",
            title: "Basil counted packet",
            context: "Ocimum basilicum",
            href: "#/seeds/0190d2a8-0000-7000-8000-000000000001",
          },
        ],
      },
      {
        kind: "plant",
        total: 1,
        items: [
          {
            kind: "plant",
            id: "0190d2a8-0000-7000-8000-000000000002",
            title: "Basil mother plant",
            context: "Ocimum basilicum",
            href: "#/plants/0190d2a8-0000-7000-8000-000000000002",
          },
        ],
      },
    ],
  };
}

function renderShell(
  overrides: Partial<Parameters<typeof WorkbenchShell>[0]> = {},
) {
  const onNavigate = vi.fn();
  const onSignOut = vi.fn();
  const view = render(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell
        section="dashboard"
        hash="#/dashboard"
        signedInAs="Test Owner"
        signingOut={false}
        onSignOut={onSignOut}
        onNavigate={onNavigate}
        {...overrides}
      >
        <section aria-label="Workspace content" className="app-content">
          <button type="button">Page action</button>
        </section>
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  return { ...view, onNavigate, onSignOut };
}

test("the navigation model lists every page exactly once", () => {
  const sections = workspaces.flatMap((workspace) =>
    workspace.destinations.map((item) => item.section),
  );
  expect(new Set(sections).size).toBe(sections.length);
  expect([...sections].sort()).toEqual(
    [
      "dashboard",
      "collection",
      "activity",
      "explore",
      "sourcing",
      "seeds",
      "sowings",
      "cuttings",
      "plants",
      "harvests",
      "locations",
      "events",
      "history",
      "schedule",
      "identities",
      "taxonomy",
      "enrichment",
      "lineage",
      "media",
      "geography",
      "suppliers",
      "orders",
      "acquisitions",
      "settings-overview",
      "account",
      "settings",
      "media-settings",
      "label-settings",
      "recording-defaults",
      "labels",
      "import-export",
      "data-sources",
      "help",
      "about",
    ].sort(),
  );
  const hrefs = allDestinations().map((item) => item.href);
  for (const href of [
    "#/schedule?view=calendar",
    "#/map",
    "#/species-distribution",
    "#/native-ranges",
  ])
    expect(hrefs).toContain(href);
  // Views of Plants and Harvests are reached from those pages, not from the menu.
  expect(hrefs).not.toContain("#/plants?type=group");
  expect(hrefs).not.toContain("#/harvests?tab=stored-material");
});

test("section links navigate through the guard; modified clicks keep native behaviour", async () => {
  const user = userEvent.setup();
  const { onNavigate } = renderShell({ section: "seeds", hash: "#/seeds" });
  const nav = screen.getByRole("navigation", { name: "Primary navigation" });
  expect(within(nav).getByRole("link", { name: "Seeds" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await user.click(within(nav).getByRole("link", { name: "Plants" }));
  expect(onNavigate).toHaveBeenCalledWith("#/plants");
  onNavigate.mockClear();
  await user.keyboard("{Control>}");
  await user.click(within(nav).getByRole("link", { name: "Sowings" }));
  await user.keyboard("{/Control}");
  expect(onNavigate).not.toHaveBeenCalled();
});

test("sub-destinations, not their parent, are current on their own view", () => {
  renderShell({ section: "schedule", hash: "#/schedule?view=calendar" });
  const nav = screen.getByRole("navigation", { name: "Primary navigation" });
  expect(within(nav).getByRole("link", { name: "Calendar" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(
    within(nav).getByRole("link", { name: "Schedule" }),
  ).not.toHaveAttribute("aria-current");
});

test("the removed panel New menu is absent and + Record / N open #/record (ENTRY-FLOW-001)", async () => {
  const user = userEvent.setup();
  const { onNavigate } = renderShell();
  expect(screen.queryByRole("button", { name: "New record" })).toBeNull();
  const railRecord = screen.getAllByRole("button", { name: "Record" })[0];
  await user.click(railRecord);
  expect(onNavigate).toHaveBeenCalledWith("#/record");
  onNavigate.mockClear();

  await user.keyboard("n");
  expect(onNavigate).toHaveBeenCalledWith("#/record");
  onNavigate.mockClear();

  // Ignored inside contenteditable and aria-modal="true" (R7).
  const editable = document.createElement("div");
  editable.setAttribute("contenteditable", "true");
  editable.tabIndex = 0;
  document.body.append(editable);
  editable.focus();
  await user.keyboard("n");
  expect(onNavigate).not.toHaveBeenCalled();
  editable.remove();

  const modal = document.createElement("div");
  modal.setAttribute("aria-modal", "true");
  document.body.append(modal);
  await user.keyboard("n");
  expect(onNavigate).not.toHaveBeenCalled();
  modal.remove();
});

test("Ctrl+K opens the palette; sections and actions need no network", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  const { onNavigate } = renderShell();
  screen.getByRole("button", { name: "Page action" }).focus();
  await user.keyboard("{Control>}k{/Control}");
  const dialog = screen.getByRole("dialog", { name: "Search and commands" });
  const input = within(dialog).getByRole("combobox", {
    name: "Search your collection, sections and actions",
  });
  expect(input).toHaveFocus();
  expect(within(dialog).getByRole("option", { name: /Orders/ })).toBeVisible();
  expect(
    within(dialog).getByRole("option", { name: /I got seeds/ }),
  ).toBeVisible();
  expect(dialog).toHaveTextContent(
    "Jump to any section or record something new.",
  );
  await user.type(input, "ord");
  const first = within(dialog).getAllByRole("option")[0];
  expect(input).toHaveAttribute("aria-activedescendant", first.id);
  await user.keyboard("{Enter}");
  expect(onNavigate).toHaveBeenCalledWith("#/orders");
  expect(
    screen.queryByRole("dialog", { name: "Search and commands" }),
  ).not.toBeInTheDocument();
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Page action" })).toHaveFocus();
  });
});

test("palette record search shows loading, results, keyboard choice, exact Record ranking and full search", async () => {
  const fetch = vi.fn((path: string) =>
    Promise.resolve(
      new Response(
        JSON.stringify(
          searchResponse(
            new URL(path, "http://test").searchParams.get("q") ?? "",
          ),
        ),
        { headers: { "Content-Type": "application/json" } },
      ),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  const { onNavigate } = renderShell();
  await user.click(screen.getByRole("button", { name: "Search" }));
  const dialog = screen.getByRole("dialog", { name: "Search and commands" });
  await user.type(within(dialog).getByRole("combobox"), "basil");
  expect(within(dialog).getByRole("status")).toHaveTextContent(
    "Searching your collection…",
  );
  expect(
    await within(dialog).findByRole("option", { name: /Basil counted packet/ }),
  ).toHaveTextContent("Seed lot · Ocimum basilicum");
  expect(within(dialog).getByRole("status")).toHaveTextContent(
    "2 matching items.",
  );
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/search?q=basil&limit=5",
    expect.objectContaining({ credentials: "same-origin" }),
  );
  await user.keyboard("{ArrowDown}");
  const options = within(dialog).getAllByRole("option");
  expect(options[1]).toHaveAttribute("aria-selected", "true");
  expect(
    within(dialog).getByRole("option", { name: /All results for “basil”/ }),
  ).toBeInTheDocument();
  await user.keyboard("{Enter}");
  expect(onNavigate).toHaveBeenCalledWith(
    "#/plants/0190d2a8-0000-7000-8000-000000000002",
  );
});

test("palette exact Record label match ranks above collection search hits (Q5)", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(searchResponse("I got seeds")), {
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
  );
  const user = userEvent.setup();
  renderShell();
  await user.click(screen.getByRole("button", { name: "Search" }));
  const dialog = screen.getByRole("dialog", { name: "Search and commands" });
  await user.type(within(dialog).getByRole("combobox"), "I got seeds");
  await within(dialog).findByRole("option", { name: /Basil counted packet/ });
  const options = within(dialog).getAllByRole("option");
  expect(options[0]).toHaveTextContent("I got seeds");
});

test("palette ranks a section named by the query above records and saved views (UX-03)", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            path.startsWith("/api/v1/saved-views")
              ? []
              : searchResponse("sowing"),
          ),
          { headers: { "Content-Type": "application/json" } },
        ),
      ),
    ),
  );
  const user = userEvent.setup();
  renderShell();
  await user.click(screen.getByRole("button", { name: "Search" }));
  const dialog = screen.getByRole("dialog", { name: "Search and commands" });
  await user.type(within(dialog).getByRole("combobox"), "sowing");
  await within(dialog).findByRole("option", { name: /Basil counted packet/ });
  const options = within(dialog).getAllByRole("option");
  expect(options[0]).toHaveTextContent(/^Sowings/);
  expect(
    options.findIndex((option) =>
      option.textContent.includes("Basil counted packet"),
    ),
  ).toBeGreaterThan(0);
});

test("palette search failure keeps sections and actions usable", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("{}", { status: 500 }))),
  );
  const user = userEvent.setup();
  renderShell();
  await user.keyboard("/");
  const dialog = screen.getByRole("dialog", { name: "Search and commands" });
  await user.type(within(dialog).getByRole("combobox"), "seed");
  expect(
    await within(dialog).findByText(
      "Collection search is unavailable right now. Sections and actions still work.",
    ),
  ).toBeInTheDocument();
  expect(within(dialog).getByRole("option", { name: /Seeds/ })).toBeVisible();
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("dialog", { name: "Search and commands" }),
  ).not.toBeInTheDocument();
});

test("slash does not open the palette while typing in a field", async () => {
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell
        section="dashboard"
        hash="#/dashboard"
        signedInAs="Test Owner"
        signingOut={false}
        onSignOut={vi.fn()}
        onNavigate={vi.fn()}
      >
        <section aria-label="Workspace content">
          <label>
            Notes <input />
          </label>
        </section>
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  await user.click(screen.getByLabelText("Notes"));
  await user.keyboard("a/b");
  expect(screen.getByLabelText("Notes")).toHaveValue("a/b");
  expect(
    screen.queryByRole("dialog", { name: "Search and commands" }),
  ).not.toBeInTheDocument();
});

test("phone bar: Today, Collection, Record, Activity and More; More holds the rest, theme and sign out", async () => {
  const user = userEvent.setup();
  const { onNavigate, onSignOut } = renderShell({
    section: "orders",
    hash: "#/orders",
  });
  const mobile = screen.getByRole("navigation", {
    name: "Mobile primary navigation",
  });
  // Workspaces are links (they navigate); Record and More are actions.
  expect(
    [...mobile.querySelectorAll("a, button")].map(
      (control) => `${control.tagName.toLowerCase()}:${control.textContent}`,
    ),
  ).toEqual([
    "a:Today",
    "a:Collection",
    "button:Record",
    "a:Activity",
    "button:More",
  ]);
  // Sourcing lives behind More, so More marks where you are.
  expect(within(mobile).getByRole("button", { name: "More" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(
    within(mobile).getByRole("link", { name: "Collection" }),
  ).not.toHaveAttribute("aria-haspopup");
  await user.click(within(mobile).getByRole("link", { name: "Collection" }));
  expect(onNavigate).toHaveBeenCalledWith("#/collection");

  await user.click(within(mobile).getByRole("button", { name: "More" }));
  const more = screen.getByRole("dialog", { name: "More" });
  expect(
    within(more).getByRole("heading", { level: 2, name: "More" }),
  ).toBeInTheDocument();
  expect(more).toHaveTextContent("Signed in as Test Owner");
  expect(
    within(more).getByRole("radiogroup", { name: "Appearance" }),
  ).toBeInTheDocument();
  for (const group of ["Explore", "Sourcing", "Settings"])
    expect(
      within(more).getByRole("navigation", { name: group }),
    ).toBeInTheDocument();
  expect(
    within(
      within(more).getByRole("navigation", { name: "Sourcing" }),
    ).getByRole("link", { name: "Orders" }),
  ).toHaveAttribute("aria-current", "page");
  const settings = within(more).getByRole("navigation", { name: "Settings" });
  expect(
    within(settings).getByRole("link", { name: "All settings" }),
  ).toHaveAttribute("href", "#/settings-overview");
  expect(within(settings).getAllByRole("list")).toHaveLength(1);
  await user.click(within(more).getByRole("button", { name: "Sign out" }));
  expect(onSignOut).toHaveBeenCalledTimes(1);
  await user.click(within(more).getByRole("link", { name: "Import / Export" }));
  expect(onNavigate).toHaveBeenCalledWith("#/import-export");
  expect(screen.queryByRole("dialog", { name: "More" })).toBeNull();
});

test("the phone header has Search and Scan; on the web Scan opens #/record?flow=scan-label (R6)", async () => {
  const user = userEvent.setup();
  const { onNavigate } = renderShell();
  const header = screen.getByRole("complementary", {
    name: "Application sidebar",
  });
  await user.click(within(header).getByRole("button", { name: "Scan label" }));
  expect(onNavigate).toHaveBeenCalledWith("#/record?flow=scan-label");
});

test("#/record and #/quick-add highlight + Record (not Collection or Today), while field capture belongs to Collection (R8)", () => {
  const { unmount } = renderShell({ section: "record", hash: "#/record" });
  const mobile = screen.getByRole("navigation", {
    name: "Mobile primary navigation",
  });
  expect(
    within(mobile).getByRole("button", { name: "Record" }),
  ).toHaveAttribute("aria-current", "page");
  expect(
    within(mobile).getByRole("link", { name: "Collection" }),
  ).not.toHaveAttribute("aria-current");
  expect(
    within(mobile).getByRole("link", { name: "Today" }),
  ).not.toHaveAttribute("aria-current");
  unmount();

  const quickAdd = renderShell({ section: "quick-add", hash: "#/quick-add" });
  const qaMobile = screen.getByRole("navigation", {
    name: "Mobile primary navigation",
  });
  expect(
    within(qaMobile).getByRole("button", { name: "Record" }),
  ).toHaveAttribute("aria-current", "page");
  expect(
    within(qaMobile).getByRole("link", { name: "Collection" }),
  ).not.toHaveAttribute("aria-current");
  quickAdd.unmount();

  renderShell({ section: "field-capture", hash: "#/field-capture" });
  const fcMobile = screen.getByRole("navigation", {
    name: "Mobile primary navigation",
  });
  expect(
    within(fcMobile).getByRole("link", { name: "Collection" }),
  ).toHaveAttribute("aria-current", "true");
});

test("Today and record pages drop the phone section strip; directories keep it", () => {
  const { container, unmount } = renderShell();
  expect(container.querySelector(".wb-shell")).toHaveClass(
    "wb-shell--no-strip",
  );
  unmount();
  const record = renderShell({
    section: "plants",
    hash: "#/plants/0190d2a8-0000-7000-8000-000000000002",
  });
  expect(record.container.querySelector(".wb-shell")).toHaveClass(
    "wb-shell--no-strip",
  );
  record.unmount();
  const directory = renderShell({ section: "plants", hash: "#/plants" });
  expect(directory.container.querySelector(".wb-shell")).not.toHaveClass(
    "wb-shell--no-strip",
  );
});

test("Back in history restores the scroll position the page was left at", () => {
  const view = renderShell({ section: "plants", hash: "#/plants" });
  Object.defineProperty(window, "scrollY", { configurable: true, value: 640 });
  window.dispatchEvent(new Event("scroll"));
  view.rerender(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell
        section="plants"
        hash="#/plants/0190d2a8-0000-7000-8000-000000000002"
        signedInAs="Test Owner"
        signingOut={false}
        onSignOut={vi.fn()}
        onNavigate={vi.fn()}
      >
        <main />
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  const scrollTo = vi.spyOn(window, "scrollTo");
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    value: 5000,
  });
  window.dispatchEvent(new PopStateEvent("popstate"));
  view.rerender(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell
        section="plants"
        hash="#/plants"
        signedInAs="Test Owner"
        signingOut={false}
        onSignOut={vi.fn()}
        onNavigate={vi.fn()}
      >
        <main />
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  expect(scrollTo).toHaveBeenCalledWith(0, 640);
  scrollTo.mockRestore();
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
});

test("signing out disables the panel action with a visible busy label", () => {
  renderShell({ signingOut: true });
  expect(screen.getByRole("button", { name: "Signing out…" })).toBeDisabled();
});

function savedViewsFetch(views: unknown[]) {
  return vi.fn((path: string) =>
    Promise.resolve(
      new Response(
        JSON.stringify(path.startsWith("/api/v1/saved-views") ? views : []),
        { headers: { "Content-Type": "application/json" } },
      ),
    ),
  );
}
const view = (
  id: string,
  name: string,
  surface: string,
  state: object,
  compatibility = "supported",
) => ({
  id,
  name,
  surface,
  state,
  state_version: 1,
  compatibility,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
});

test("supported Saved Views are sub-items of their owning section and open as ordinary directory URLs", async () => {
  const fetch = savedViewsFetch([
    view("0190d2a8-0000-7000-8000-00000000000a", "Basil lots", "seed_lots", {
      q: "basil",
    }),
    view(
      "0190d2a8-0000-7000-8000-00000000000b",
      "Broken",
      "plants",
      { q: "x" },
      "invalid_state",
    ),
  ]);
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  const { onNavigate } = renderShell({ section: "seeds", hash: "#/seeds" });
  const saved = await screen.findByRole("list", { name: "Seeds saved views" });
  expect(
    within(saved).getByRole("link", { name: /Basil lots/ }),
  ).toHaveAttribute("href", "#/seeds?q=basil");
  expect(screen.queryByText("Broken")).toBeNull();
  await user.click(within(saved).getByRole("link", { name: /Basil lots/ }));
  expect(onNavigate).toHaveBeenCalledWith("#/seeds?q=basil");
  await user.click(
    within(screen.getByRole("navigation", { name: "Workspaces" })).getByRole(
      "link",
      { name: "Sourcing" },
    ),
  );
  expect(onNavigate).toHaveBeenLastCalledWith("#/sourcing");
  await user.keyboard("{Control>}k{/Control}");
  expect(
    within(
      screen.getByRole("dialog", { name: "Search and commands" }),
    ).getByRole("option", { name: /Basil lots/ }),
  ).toHaveTextContent("Saved view · Seed lots");
  expect(fetch).toHaveBeenCalledTimes(1);
  await user.keyboard("{Escape}");
  window.dispatchEvent(new Event("florabase:saved-views-changed"));
  await waitFor(() => {
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

test("a Saved View is removed from the menu only after confirmation", async () => {
  let views = [
    view("0190d2a8-0000-7000-8000-00000000000a", "Basil lots", "seed_lots", {
      q: "basil",
    }),
  ];
  const fetch = vi.fn((path: string, init?: RequestInit) => {
    if (init?.method === "DELETE") {
      views = [];
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    return Promise.resolve(
      new Response(
        JSON.stringify(path.startsWith("/api/v1/saved-views") ? views : []),
        { headers: { "Content-Type": "application/json" } },
      ),
    );
  });
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  renderShell({ section: "seeds", hash: "#/seeds" });
  const remove = await screen.findByRole("button", {
    name: "Remove saved view Basil lots",
  });
  await user.click(remove);
  const dialog = screen.getByRole("dialog", { name: "Remove saved view" });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(fetch).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ method: "DELETE" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Remove saved view Basil lots" }),
  );
  await user.click(
    within(screen.getByRole("dialog", { name: "Remove saved view" })).getByRole(
      "button",
      { name: "Remove saved view" },
    ),
  );
  await waitFor(() => {
    expect(screen.queryByRole("link", { name: /Basil lots/ })).toBeNull();
  });
  // Focus does not fall to <body> when the removed row disappears.
  expect(
    within(
      screen.getByRole("navigation", { name: "Primary navigation" }),
    ).getByRole("link", { name: "Seeds" }),
  ).toHaveFocus();
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/saved-views/0190d2a8-0000-7000-8000-00000000000a",
    expect.objectContaining({ method: "DELETE" }),
  );
});

test("Saved View listing failure leaves the panel usable without the group", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response("{}", { status: 500 }))),
  );
  renderShell({ section: "seeds", hash: "#/seeds" });
  expect(
    screen.getByRole("navigation", { name: "Primary navigation" }),
  ).toBeInTheDocument();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(screen.queryByRole("list", { name: "Seeds saved views" })).toBeNull();
});

test("Recent lists previously opened sections, not records or the current page", () => {
  vi.stubGlobal("fetch", savedViewsFetch([]));
  const props = {
    signedInAs: "Test Owner",
    signingOut: false,
    onSignOut: vi.fn(),
    onNavigate: vi.fn(),
  };
  const content = <section aria-label="Workspace content" />;
  const { rerender } = render(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell section="seeds" hash="#/seeds" {...props}>
        {content}
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  rerender(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell
        section="plants"
        hash="#/plants/0190d2a8-0000-7000-8000-000000000001"
        {...props}
      >
        {content}
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  rerender(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell section="orders" hash="#/orders" {...props}>
        {content}
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  const recent = screen.getByRole("navigation", { name: "Recent" });
  expect(
    within(recent)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href")),
  ).toEqual(["#/seeds"]);
});

test("many Saved Views in one section stay reachable: five shown, the rest behind a disclosure and in the palette", async () => {
  const views = Array.from({ length: 12 }, (_, index) =>
    view(
      `0190d2a8-0000-7000-8000-0000000001${String(index).padStart(2, "0")}`,
      `Lots view ${String(index + 1)}`,
      "seed_lots",
      { q: `q${String(index)}` },
    ),
  );
  vi.stubGlobal("fetch", savedViewsFetch(views));
  const user = userEvent.setup();
  renderShell({ section: "seeds", hash: "#/seeds" });
  const saved = await screen.findByRole("list", { name: "Seeds saved views" });
  expect(within(saved).getAllByRole("link")).toHaveLength(5);
  const more = within(saved).getByRole("button", {
    name: "Show all 12 saved views",
  });
  expect(more).toHaveAttribute("aria-expanded", "false");
  await user.click(more);
  expect(within(saved).getAllByRole("link")).toHaveLength(12);
  expect(more).toHaveAttribute("aria-expanded", "true");
  await user.click(within(saved).getByRole("button", { name: "Show fewer" }));
  expect(within(saved).getAllByRole("link")).toHaveLength(5);
  await user.keyboard("{Control>}k{/Control}");
  await user.keyboard("view 12");
  expect(
    screen.getByRole("option", { name: /Lots view 12/ }),
  ).toBeInTheDocument();
});

test("collapsing the panel removes it from layout and focus, and the rail reopens it", async () => {
  vi.stubGlobal("fetch", savedViewsFetch([]));
  // Load the real shell stylesheet so the cascade, not a class name, is under test (M8 P1:
  // a same-specificity base rule after the collapsed rule kept the panel displayed). jsdom
  // ignores media conditions, so only the unconditional (desktop) rules are loaded; the phone
  // strip is covered by browser captures.
  const style = document.createElement("style");
  style.textContent = unwrapLayerBlocks(
    withoutMediaBlocks(readFileSync("src/shell/workbench.css", "utf8")),
  );
  document.head.append(style);
  try {
    const user = userEvent.setup();
    const { container, onNavigate } = renderShell({
      section: "seeds",
      hash: "#/seeds",
    });
    const link = within(rail()).getByRole("link", { name: "Collection" });
    const panel = container.querySelector<HTMLElement>("#wb-panel");
    if (!panel) throw new Error("panel missing");
    expect(getComputedStyle(panel).display).toBe("flex");

    await user.click(screen.getByRole("button", { name: "Hide panel" }));
    expect(getComputedStyle(panel).display).toBe("none");
    expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
      "true",
    );
    await waitFor(() => {
      expect(link).toHaveFocus();
    });

    await user.click(link);
    expect(onNavigate).toHaveBeenCalledWith("#/collection");
    expect(getComputedStyle(panel).display).toBe("flex");
    expect(within(panel).getByRole("link", { name: "Seeds" })).toBeVisible();
  } finally {
    style.remove();
  }
});

/** The rail of workspaces (SHELL-A11Y-001 UX-01: navigation links, not tabs). */
function rail() {
  return screen.getByRole("navigation", { name: "Workspaces" });
}

function withoutMediaBlocks(css: string) {
  let out = "";
  let index = 0;
  while (index < css.length) {
    const start = css.indexOf("@media", index);
    if (start === -1) return out + css.slice(index);
    out += css.slice(index, start);
    let depth = 0;
    let cursor = css.indexOf("{", start);
    for (; cursor < css.length; cursor += 1) {
      if (css[cursor] === "{") depth += 1;
      if (css[cursor] === "}") depth -= 1;
      if (depth === 0) break;
    }
    index = cursor + 1;
  }
  return out;
}

/** jsdom's CSSOM parser ignores `@layer` blocks; unwrap them while keeping exact source order. */
function unwrapLayerBlocks(css: string) {
  let out = "";
  let index = 0;
  while (index < css.length) {
    const start = css.indexOf("@layer", index);
    if (start === -1) return out + css.slice(index);
    out += css.slice(index, start);
    const open = css.indexOf("{", start);
    if (open === -1) return out + css.slice(start);
    let depth = 0;
    let cursor = open;
    for (; cursor < css.length; cursor += 1) {
      if (css[cursor] === "{") depth += 1;
      if (css[cursor] === "}") depth -= 1;
      if (depth === 0) break;
    }
    out += css.slice(open + 1, cursor);
    index = cursor + 1;
  }
  return out;
}

test("record pages start with the panel collapsed; the rail leads to the workspace page", async () => {
  vi.stubGlobal("fetch", savedViewsFetch([]));
  const user = userEvent.setup();
  const record = "#/plants/0190d2a8-0000-7000-8000-000000000002";
  const { container, rerender, onNavigate } = renderShell({
    section: "plants",
    hash: record,
  });
  const shell = container.querySelector(".wb-shell");
  expect(shell).toHaveClass("wb-shell--collapsed");
  const link = within(rail()).getByRole("link", { name: "Collection" });
  expect(link).toHaveAttribute("aria-current", "true");

  await user.click(link);
  expect(onNavigate).toHaveBeenCalledWith("#/collection");
  expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
    "false",
  );

  const props = {
    signedInAs: "Test Owner",
    signingOut: false,
    onSignOut: vi.fn(),
    onNavigate: vi.fn(),
  };
  rerender(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell
        section="plants"
        hash="#/plants/0190d2a8-0000-7000-8000-000000000003"
        {...props}
      >
        <section aria-label="Workspace content" className="app-content" />
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  expect(shell).toHaveClass("wb-shell--collapsed");
  rerender(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell section="plants" hash="#/plants" {...props}>
        <section aria-label="Workspace content" className="app-content" />
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  expect(shell).not.toHaveClass("wb-shell--collapsed");
});

test.each([
  ["false", false],
  ["true", true],
])(
  "Today hides the panel and keeps the stored preference %s for the next section",
  async (stored, hiddenElsewhere) => {
    localStorage.setItem("florabase.workbench.panel-collapsed.v1", stored);
    vi.stubGlobal("fetch", savedViewsFetch([]));
    const user = userEvent.setup();
    const props = {
      signedInAs: "Test Owner",
      signingOut: false,
      onSignOut: vi.fn(),
      onNavigate: vi.fn(),
    };
    const at = (
      section: "plants" | "dashboard",
      page?: { section: "plants" | "dashboard"; hash: string },
    ) => (
      <AuthContext.Provider value={auth}>
        <WorkbenchShell
          section={section}
          hash={`#/${section}`}
          page={page}
          {...props}
        >
          <section aria-label="Workspace content" className="app-content" />
        </WorkbenchShell>
      </AuthContext.Provider>
    );
    const { container, rerender } = render(at("plants"));
    const shell = container.querySelector(".wb-shell");
    const expectHidden = (hidden: boolean) => {
      expect(shell?.classList.contains("wb-shell--collapsed")).toBe(hidden);
    };
    expectHidden(hiddenElsewhere);

    const today = within(rail()).getByRole("link", { name: "Today" });
    await user.click(today);
    expect(props.onNavigate).toHaveBeenCalledWith("#/dashboard");
    // The panel goes with the page it belongs to, not before Today is drawn.
    rerender(at("dashboard", { section: "plants", hash: "#/plants" }));
    expectHidden(hiddenElsewhere);
    rerender(at("dashboard"));
    expectHidden(true);
    expect(today).toHaveAttribute("aria-current", "page");
    expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
      stored,
    );

    // A link on Today, or Back, finds the panel as it was left.
    rerender(at("plants"));
    expectHidden(hiddenElsewhere);
  },
);

test("the rail opens the panel again when leaving Today", async () => {
  localStorage.setItem("florabase.workbench.panel-collapsed.v1", "true");
  vi.stubGlobal("fetch", savedViewsFetch([]));
  const user = userEvent.setup();
  const { container, onNavigate } = renderShell();
  expect(container.querySelector(".wb-shell")).toHaveClass(
    "wb-shell--collapsed",
  );
  await user.click(within(rail()).getByRole("link", { name: "Collection" }));
  expect(onNavigate).toHaveBeenCalledWith("#/collection");
  expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
    "false",
  );
});

/** Lays out the shell as a browser would; jsdom has no layout. */
function layout(
  viewport: { innerWidth: number; clientWidth: number; clientHeight: number },
  sidebar: Partial<DOMRect>,
  bottombar: Partial<DOMRect> | null,
) {
  vi.stubGlobal("innerWidth", viewport.innerWidth);
  const root = document.documentElement;
  Object.defineProperty(root, "clientWidth", {
    configurable: true,
    value: viewport.clientWidth,
  });
  Object.defineProperty(root, "clientHeight", {
    configurable: true,
    value: viewport.clientHeight,
  });
  const original = window.getComputedStyle.bind(window);
  const pinned = (style: CSSStyleDeclaration, position: string) =>
    new Proxy(style, {
      get: (target, key): unknown =>
        key === "position" ? position : Reflect.get(target, key, target),
    });
  vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
    const style = original(element);
    if (element.classList.contains("wb-sidebar"))
      return pinned(style, "sticky");
    if (element.classList.contains("wb-bottombar"))
      return pinned(style, bottombar ? "fixed" : "static");
    return style;
  });
  const box = (rect: Partial<DOMRect>) =>
    ({
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      ...rect,
    }) as DOMRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      if (this.classList.contains("wb-sidebar")) return box(sidebar);
      if (this.classList.contains("wb-bottombar") && bottombar)
        return box(bottombar);
      return box({});
    },
  );
}

test.each([
  ["a classic scrollbar (layout viewport 375 of a 390 window)", 390, 375],
  ["overlay scrollbars (layout viewport equals the window)", 390, 390],
])(
  "pinned phone header and bottom bar are published as scroll-padding with %s",
  (_mode, innerWidth, clientWidth) => {
    layout(
      { innerWidth, clientWidth, clientHeight: 844 },
      { right: clientWidth, width: clientWidth, bottom: 116.6, height: 116.6 },
      { top: 779.6, bottom: 844, height: 64.4, right: clientWidth },
    );
    try {
      renderShell();
      const root = document.documentElement.style;
      expect(root.getPropertyValue("--wb-obscured-top")).toBe("117px");
      expect(root.getPropertyValue("--wb-obscured-bottom")).toBe("65px");
    } finally {
      vi.restoreAllMocks();
    }
  },
);

test("a desktop side rail is not published as a pinned top header", () => {
  layout(
    { innerWidth: 1440, clientWidth: 1425, clientHeight: 844 },
    { right: 80, width: 80, bottom: 844, height: 844 },
    null,
  );
  try {
    renderShell();
    const root = document.documentElement.style;
    expect(root.getPropertyValue("--wb-obscured-top")).toBe("0px");
    expect(root.getPropertyValue("--wb-obscured-bottom")).toBe("0px");
  } finally {
    vi.restoreAllMocks();
  }
});

test.each([
  ["seeds", "#/seeds", "Collection", "true"],
  ["collection", "#/collection", "Collection", "page"],
  ["dashboard", "#/dashboard", "Today", "page"],
  ["settings-overview", "#/settings-overview", "Settings", "page"],
  ["account", "#/account", "Settings", "true"],
  ["label-settings", "#/label-settings", "Settings", "true"],
  ["recording-defaults", "#/recording-defaults", "Settings", "true"],
  ["labels", "#/labels", "Collection", "true"],
] as const)(
  "the rail is a navigation of links: on %s exactly one item is current",
  (section, hash, current, value) => {
    vi.stubGlobal("fetch", savedViewsFetch([]));
    renderShell({ section, hash });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    const marked = within(rail())
      .getAllByRole("link")
      .filter((link) => link.hasAttribute("aria-current"));
    expect(marked.map((link) => link.textContent)).toEqual([current]);
    expect(marked[0]).toHaveAttribute("aria-current", value);
  },
);

test("every rail item navigates to its workspace page; Settings opens the Settings overview", async () => {
  vi.stubGlobal("fetch", savedViewsFetch([]));
  const user = userEvent.setup();
  const { onNavigate } = renderShell({ section: "seeds", hash: "#/seeds" });
  const expected = {
    Today: "#/dashboard",
    Collection: "#/collection",
    Activity: "#/activity",
    Explore: "#/explore",
    Sourcing: "#/sourcing",
    Settings: "#/settings-overview",
  };
  for (const [name, href] of Object.entries(expected)) {
    const link = within(rail()).getByRole("link", { name });
    expect(link).toHaveAttribute("href", href);
    onNavigate.mockClear();
    await user.click(link);
    expect(onNavigate).toHaveBeenCalledWith(href);
  }
  // A modified click keeps the browser's own behaviour (new tab).
  onNavigate.mockClear();
  await user.keyboard("{Control>}");
  await user.click(within(rail()).getByRole("link", { name: "Explore" }));
  await user.keyboard("{/Control}");
  expect(onNavigate).not.toHaveBeenCalled();
});

test("record pages and unknown addresses mark no rail item", () => {
  vi.stubGlobal("fetch", savedViewsFetch([]));
  const { unmount } = renderShell({ section: "record", hash: "#/record" });
  expect(
    within(rail())
      .getAllByRole("link")
      .filter((link) => link.hasAttribute("aria-current")),
  ).toEqual([]);
  unmount();
  renderShell({ section: "not-found", hash: "#/nowhere" });
  expect(
    within(rail())
      .getAllByRole("link")
      .filter((link) => link.hasAttribute("aria-current")),
  ).toEqual([]);
});

test("the mobile Today button opens Today directly instead of a one-link sheet", async () => {
  const user = userEvent.setup();
  const { onNavigate } = renderShell({ section: "seeds", hash: "#/seeds" });
  const mobile = screen.getByRole("navigation", {
    name: "Mobile primary navigation",
  });
  await user.click(within(mobile).getByRole("link", { name: "Today" }));
  expect(onNavigate).toHaveBeenCalledWith("#/dashboard");
  expect(screen.queryByRole("dialog", { name: "Today" })).toBeNull();
});

test.each([
  [
    "Collection",
    "plants",
    "#/plants/0190d2a8-0000-7000-8000-000000000002",
    "#/collection",
  ],
  ["Activity", "schedule", "#/schedule?view=calendar", "#/activity"],
] as const)(
  "tapping %s in the mobile bottom bar from a deep route navigates straight to its overview",
  async (workspaceLabel, section, hash, expectedOverview) => {
    const user = userEvent.setup();
    const { onNavigate } = renderShell({ section, hash });
    const mobile = screen.getByRole("navigation", {
      name: "Mobile primary navigation",
    });
    const button = within(mobile).getByRole("link", { name: workspaceLabel });
    expect(button).toHaveAttribute("aria-current", "true");
    expect(button).not.toHaveAttribute("aria-haspopup");
    await user.click(button);
    expect(onNavigate).toHaveBeenCalledWith(expectedOverview);
  },
);

test.each([
  ["Explore", "geography", "#/map", "#/explore"],
  ["Sourcing", "orders", "#/orders", "#/sourcing"],
] as const)(
  "from a deep %s route, More marks where you are and its Overview link opens the workspace home",
  async (workspaceLabel, section, hash, expectedOverview) => {
    const user = userEvent.setup();
    const { onNavigate } = renderShell({ section, hash });
    const mobile = screen.getByRole("navigation", {
      name: "Mobile primary navigation",
    });
    const more = within(mobile).getByRole("button", { name: "More" });
    expect(more).toHaveAttribute("aria-current", "page");
    await user.click(more);
    const group = within(
      screen.getByRole("dialog", { name: "More" }),
    ).getByRole("navigation", { name: workspaceLabel });
    await user.click(within(group).getByRole("link", { name: "Overview" }));
    expect(onNavigate).toHaveBeenCalledWith(expectedOverview);
  },
);

test("phone section strip links keep their label width instead of shrinking", () => {
  const css = readFileSync("src/shell/workbench.css", "utf8");
  // The panel lets `.wb-links > li` shrink (min-inline-size: 0); in the phone flex strip that squeezed labels over icons.
  expect(css).toMatch(
    /@media \(max-width: 48rem\) \{[^@]*\.wb-shell \.wb-sections \.wb-links > li \{\s*flex: none;/,
  );
});

test("bottom-bar CSS removes Android tap-highlight flash while keeping keyboard focus-visible", () => {
  const css = readFileSync("src/shell/workbench.css", "utf8");
  expect(css).toContain("-webkit-tap-highlight-color: transparent");
  expect(css).toContain("touch-action: manipulation");
  expect(css).toContain(".wb-shell .wb-bottombar :is(a, button):focus-visible");
  expect(css).toContain(".wb-bottombar :is(a, button)[aria-current]");
});

test.each([
  [
    "Today",
    "dashboard",
    "#/dashboard",
    "global_search",
    "Saved global search",
    { q: "salvia" },
  ],
  [
    "Collection",
    "collection",
    "#/collection",
    "seed_lots",
    "Basil seed lots",
    { q: "basil" },
  ],
  [
    "Activity",
    "activity",
    "#/activity",
    "events",
    "Spring watering",
    { q: "water" },
  ],
  [
    "Explore",
    "explore",
    "#/explore",
    "botanical_identities",
    "Lamiaceae list",
    { q: "Lamiaceae" },
  ],
  [
    "Sourcing",
    "sourcing",
    "#/sourcing",
    "orders",
    "Autumn orders",
    { q: "autumn" },
  ],
] as const)(
  "at 390px, %s saved views are reachable in <=2 taps and can be opened or removed",
  async (workspaceLabel, section, hash, surface, viewName, state) => {
    const viewId = "0190d2a8-0000-7000-8000-0000000000f1";
    let views = [view(viewId, viewName, surface, state)];
    const fetch = vi.fn((path: string, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        views = [];
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(
        new Response(
          JSON.stringify(path.startsWith("/api/v1/saved-views") ? views : []),
          { headers: { "Content-Type": "application/json" } },
        ),
      );
    });
    vi.stubGlobal("fetch", fetch);
    layout(
      { innerWidth: 390, clientWidth: 390, clientHeight: 844 },
      { right: 390, width: 390, bottom: 116, height: 116 },
      { top: 780, bottom: 844, height: 64, right: 390 },
    );
    try {
      const user = userEvent.setup();
      const { onNavigate } = renderShell({ section, hash });
      // Tap 1: open Saved views sheet from the phone header section strip.
      const trigger = await screen.findByRole("button", {
        name: "Saved views",
      });
      await user.click(trigger);
      const sheet = screen.getByRole("dialog", {
        name: `${workspaceLabel} saved views`,
      });
      // Tap 2: open the saved view link.
      const link = within(sheet).getByRole("link", { name: viewName });
      await user.click(link);
      expect(onNavigate).toHaveBeenCalledTimes(1);
      expect(
        screen.queryByRole("dialog", { name: `${workspaceLabel} saved views` }),
      ).toBeNull();

      // Reopen and remove the saved view through confirmation.
      await user.click(screen.getByRole("button", { name: "Saved views" }));
      const reopened = screen.getByRole("dialog", {
        name: `${workspaceLabel} saved views`,
      });
      await user.click(
        within(reopened).getByRole("button", {
          name: `Remove saved view ${viewName}`,
        }),
      );
      const confirm = screen.getByRole("dialog", {
        name: "Remove saved view",
      });
      await user.click(
        within(confirm).getByRole("button", { name: "Remove saved view" }),
      );
      await waitFor(() => {
        expect(fetch).toHaveBeenCalledWith(
          `/api/v1/saved-views/${viewId}`,
          expect.objectContaining({ method: "DELETE" }),
        );
      });
    } finally {
      vi.restoreAllMocks();
    }
  },
);

test("UI-FOUNDATIONS-001: phone app bar title matches clipped PageFrame h1 including Taxonomy inline TaskDialog", async () => {
  vi.stubGlobal("fetch", savedViewsFetch([]));
  const props = {
    signedInAs: "Test Owner",
    signingOut: false,
    onSignOut: vi.fn(),
    onNavigate: vi.fn(),
  };
  const { container, rerender } = render(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell section="taxonomy" hash="#/taxonomy" {...props}>
        <main>
          <TaskDialog
            title="Collection taxonomy workspace"
            modal={false}
            onClose={vi.fn()}
          >
            <PageFrame title="Taxonomy" titleId="taxonomy-title" directory />
          </TaskDialog>
        </main>
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  const mobileTitle = () =>
    container.querySelector(".wb-mobile-title")?.textContent.trim();
  const clippedHeader = () =>
    container.querySelector(".page-frame__header--clip-mobile-title");
  await waitFor(() => {
    expect(mobileTitle()).toBe("Taxonomy");
  });
  expect(clippedHeader()).not.toBeNull();
  expect(mobileTitle()).toBe(
    screen.getByRole("heading", { level: 1 }).textContent.trim(),
  );

  rerender(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell section="seeds" hash="#/seeds" {...props}>
        <main>
          <PageFrame title="Seeds" titleId="seeds-title" directory />
        </main>
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  await waitFor(() => {
    expect(mobileTitle()).toBe("Seeds");
  });
  expect(clippedHeader()).not.toBeNull();
  expect(mobileTitle()).toBe(
    screen.getByRole("heading", { level: 1 }).textContent.trim(),
  );
});
