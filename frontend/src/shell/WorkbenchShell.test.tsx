import { readFileSync } from "node:fs";

import {
  act,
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
import {
  allDestinations,
  phoneBarWorkspaces,
  workspaceOf,
  workspaceOfHash,
  workspaces,
} from "./navigation";
import { opensOffline } from "./offlinePages";
import type { Connection } from "./useConnectionState";
import {
  FieldOutboxContext,
  type OutboxContextValue,
} from "../field-capture/outbox/context";

let auth: AuthContextValue;
beforeEach(async () => {
  auth = (await acquireTestAuth()).auth;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("florabase.workbench.panel-collapsed.v1");
  localStorage.removeItem("florabase.workbench.tablet-panel-open.v1");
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
  const view = render(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell
        section="dashboard"
        hash="#/dashboard"
        onNavigate={onNavigate}
        {...overrides}
      >
        <section aria-label="Workspace content" className="app-content">
          <button type="button">Page action</button>
        </section>
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  return { ...view, onNavigate };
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
      "schedule",
      "routines",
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
  expect(hrefs).toContain("#/you");
  const names = allDestinations().map((item) => item.label);
  expect(new Set(names).size).toBe(names.length);
});

test("Collection holds the former Sourcing pages, by group (SHELL-NAV-001)", () => {
  expect(workspaces.map((workspace) => workspace.label)).toEqual([
    "Today",
    "Collection",
    "Activity",
    "Explore",
    "Settings",
  ]);
  const collection = workspaces.find((item) => item.id === "collection");
  expect(
    collection?.groups?.map((group) => [
      group.label,
      group.destinations.map((item) => item.label),
    ]),
  ).toEqual([
    ["What you have", ["Seeds", "Sowings", "Cuttings", "Plants", "Harvests"]],
    ["Where it is", ["Locations", "Print labels"]],
    ["Where it came from", ["Suppliers", "Orders", "Acquisitions", "Spending"]],
  ]);
  for (const section of [
    "suppliers",
    "orders",
    "acquisitions",
    "sourcing",
  ] as const) {
    expect(workspaceOf(section).id).toBe("collection");
    expect(workspaceOfHash(`#/${section}`)?.id).toBe("collection");
  }
  expect(workspaceOf("you").id).toBe("settings");
  expect(phoneBarWorkspaces).toEqual([
    "today",
    "collection",
    "activity",
    "explore",
  ]);
  // Explore opens without the server so its readable page can be reached; Spending does not.
  expect(opensOffline("explore")).toBe(true);
  expect(opensOffline("sourcing")).toBe(false);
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

test("the three maps are found in the palette, not in the side panel", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const user = userEvent.setup();
  const { onNavigate } = renderShell();
  await user.keyboard("{Control>}k{/Control}");
  const dialog = screen.getByRole("dialog", { name: "Search and commands" });
  for (const name of [
    /Collection origins/,
    /Species distribution/,
    /Native ranges/,
  ])
    expect(within(dialog).getByRole("option", { name })).toBeVisible();
  await user.type(
    within(dialog).getByRole("combobox", {
      name: "Search your collection, sections and actions",
    }),
    "native ranges",
  );
  await user.keyboard("{Enter}");
  expect(onNavigate).toHaveBeenCalledWith("#/native-ranges");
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

const phoneBar = () =>
  screen.getByRole("navigation", { name: "Mobile primary navigation" });

test("phone bar: Today, Collection, Record, Activity and Explore; the demo has no Record", async () => {
  const user = userEvent.setup();
  const { onNavigate, unmount } = renderShell({
    section: "orders",
    hash: "#/orders",
  });
  const items = () =>
    [...phoneBar().querySelectorAll("a, button")].map(
      (control) => `${control.tagName.toLowerCase()}:${control.textContent}`,
    );
  // Workspaces are links (they navigate); Record is an action.
  expect(items()).toEqual([
    "a:Today",
    "a:Collection",
    "button:Record",
    "a:Activity",
    "a:Explore",
  ]);
  expect(
    within(phoneBar()).getByRole("link", { name: "Collection" }),
  ).toHaveAttribute("aria-current", "true");
  await user.click(within(phoneBar()).getByRole("link", { name: "Explore" }));
  expect(onNavigate).toHaveBeenCalledWith("#/explore");
  expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  unmount();

  renderShell({ demoReadOnly: true });
  expect(items()).toEqual([
    "a:Today",
    "a:Collection",
    "a:Activity",
    "a:Explore",
  ]);
  expect(screen.queryByRole("button", { name: "More" })).toBeNull();
});

const connected: Connection = {
  problem: null,
  checking: false,
  onRetry: vi.fn(),
};
const away: Connection = { ...connected, problem: "server" };

function personButton(
  connection: Connection,
  waitingCount = 0,
  at: { section: "plants" | "you" | "help"; hash: string } = {
    section: "plants",
    hash: "#/plants",
  },
) {
  const onNavigate = vi.fn();
  render(
    <AuthContext.Provider value={auth}>
      <FieldOutboxContext.Provider
        value={
          {
            waitingCount,
            flushing: false,
            pausedForAuth: false,
          } as OutboxContextValue
        }
      >
        <WorkbenchShell {...at} onNavigate={onNavigate} connection={connection}>
          <main />
        </WorkbenchShell>
      </FieldOutboxContext.Provider>
    </AuthContext.Provider>,
  );
  return {
    onNavigate,
    button: screen.getByRole("link", { name: /^You and this app/ }),
  };
}

test.each([
  ["connected", connected, 0, "You and this app", "", false],
  ["offline", away, 0, "You and this app, offline", "", true],
  ["waiting", connected, 3, "You and this app, 3 waiting to send", "3", false],
  [
    "offline and waiting",
    away,
    120,
    "You and this app, offline, 120 waiting to send",
    "99+",
    false,
  ],
] as const)(
  "the person button says it when the app is %s",
  (_state, connection, waiting, name, badge, offlineIcon) => {
    const { button } = personButton(connection, waiting);
    expect(button).toHaveAccessibleName(name);
    expect(button).toHaveTextContent(
      new RegExp(`^${badge.replace("+", "\\+")}$`),
    );
    expect(button.querySelector(".wb-person__badge--offline") !== null).toBe(
      offlineIcon,
    );
    expect(button).not.toHaveAttribute("aria-current");
  },
);

test("the person button opens #/you through the guard and marks it and the Settings pages", async () => {
  const user = userEvent.setup();
  const { button, onNavigate } = personButton(connected);
  await user.click(button);
  expect(onNavigate).toHaveBeenCalledWith("#/you");
  cleanup();
  expect(
    personButton(connected, 0, { section: "you", hash: "#/you" }).button,
  ).toHaveAttribute("aria-current", "page");
  cleanup();
  expect(
    personButton(connected, 0, { section: "help", hash: "#/help" }).button,
  ).toHaveAttribute("aria-current", "true");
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
  for (const section of ["plants", "orders", "sourcing", "about"] as const) {
    const page = renderShell({ section, hash: `#/${section}` });
    expect(page.container.querySelector(".wb-shell")).not.toHaveClass(
      "wb-shell--no-strip",
    );
    page.unmount();
  }
  // These pages are the list themselves (SHELL-NAV-001).
  for (const section of [
    "collection",
    "activity",
    "explore",
    "settings-overview",
    "you",
  ] as const) {
    const page = renderShell({ section, hash: `#/${section}` });
    expect(page.container.querySelector(".wb-shell")).toHaveClass(
      "wb-shell--no-strip",
    );
    page.unmount();
  }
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
      <WorkbenchShell section="plants" hash="#/plants" onNavigate={vi.fn()}>
        <main />
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  expect(scrollTo).toHaveBeenCalledWith(0, 640);
  scrollTo.mockRestore();
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
});

test("the panel keeps only search, workspace name with Hide panel, and workspace links", () => {
  const { container } = renderShell({ section: "seeds", hash: "#/seeds" });
  const panel = container.querySelector<HTMLElement>("#wb-panel");
  if (!panel) throw new Error("panel missing");
  expect(within(panel).getByRole("button", { name: "Search" })).toBeVisible();
  expect(within(panel).getByText("Collection")).toBeVisible();
  expect(
    within(panel).getByRole("button", { name: "Hide panel" }),
  ).toBeVisible();
  expect(
    within(panel).getByRole("navigation", { name: "Primary navigation" }),
  ).toBeVisible();
  expect(within(panel).queryByText("You are in")).toBeNull();
  expect(
    within(panel).queryByRole("navigation", { name: "Recent" }),
  ).toBeNull();
  expect(panel.querySelector(".wb-panel__footer")).toBeNull();
  expect(panel.querySelector(".wb-panel__summary")).toBeNull();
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

test("Saved Views stay out of the menu and open from the palette as ordinary directory URLs", async () => {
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
  await waitFor(() => {
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  await user.click(
    within(screen.getByRole("navigation", { name: "Workspaces" })).getByRole(
      "link",
      { name: "Collection" },
    ),
  );
  expect(onNavigate).toHaveBeenLastCalledWith("#/collection");
  await user.keyboard("{Control>}k{/Control}");
  const palette = screen.getByRole("dialog", { name: "Search and commands" });
  const option = await within(palette).findByRole("option", {
    name: /Basil lots/,
  });
  expect(option).toHaveTextContent("Saved view · Seed lots");
  // Neither the menu nor the palette offers a view this version cannot open.
  expect(screen.queryByText("Broken")).toBeNull();
  expect(screen.getAllByText(/Basil lots/)).toHaveLength(1);
  await user.click(option);
  expect(onNavigate).toHaveBeenLastCalledWith("#/seeds?q=basil");
  expect(fetch).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new Event("florabase:saved-views-changed"));
  await waitFor(() => {
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

test.each([
  ["collection", "#/collection"],
  ["activity", "#/activity"],
  ["explore", "#/explore"],
  ["settings-overview", "#/settings-overview"],
  ["you", "#/you"],
] as const)(
  "overview and Account pages (%s) have no side panel and no Show panel button",
  (section, hash) => {
    vi.stubGlobal("fetch", savedViewsFetch([]));
    const { container } = renderShell({ section, hash });
    expect(container.querySelector(".wb-shell")).toHaveClass(
      "wb-shell--collapsed",
    );
    expect(screen.queryByRole("button", { name: "Show panel" })).toBeNull();
  },
);

test.each([
  ["seeds", "#/seeds"],
  ["events", "#/events"],
  ["identities", "#/identities"],
  ["help", "#/help"],
] as const)(
  "inner page (%s) shows the side panel on desktop",
  (section, hash) => {
    vi.stubGlobal("fetch", savedViewsFetch([]));
    const { container } = renderShell({ section, hash });
    expect(container.querySelector(".wb-shell")).not.toHaveClass(
      "wb-shell--collapsed",
    );
    expect(screen.queryByRole("button", { name: "Show panel" })).toBeNull();
  },
);

test("many Saved Views never fill the menu and stay reachable in the palette", async () => {
  const views = Array.from({ length: 12 }, (_, index) =>
    view(
      `0190d2a8-0000-7000-8000-0000000001${String(index).padStart(2, "0")}`,
      `Lots view ${String(index + 1)}`,
      "seed_lots",
      { q: `q${String(index)}` },
    ),
  );
  const fetch = savedViewsFetch(views);
  vi.stubGlobal("fetch", fetch);
  const user = userEvent.setup();
  renderShell({ section: "seeds", hash: "#/seeds" });
  await user.keyboard("{Control>}k{/Control}");
  await user.keyboard("view 12");
  expect(
    await screen.findByRole("option", { name: /Lots view 12/ }),
  ).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(screen.queryByText(/Lots view/)).toBeNull();
});

test("collapsing the panel removes it from layout and focus, and Show panel reopens it on desktop", async () => {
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
    expect(screen.queryByRole("button", { name: "Show panel" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Hide panel" }));
    expect(getComputedStyle(panel).display).toBe("none");
    expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
      "true",
    );
    await waitFor(() => {
      expect(link).toHaveFocus();
    });

    // Clicking the workspace rail link navigates to its overview without overwriting the preference.
    await user.click(link);
    expect(onNavigate).toHaveBeenCalledWith("#/collection");
    expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
      "true",
    );

    // Show panel in the rail reopens the panel on desktop and focuses the current link.
    await user.click(screen.getByRole("button", { name: "Show panel" }));
    expect(getComputedStyle(panel).display).toBe("flex");
    expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
      "false",
    );
    const seedsLink = within(panel).getByRole("link", { name: "Seeds" });
    expect(seedsLink).toBeVisible();
    await waitFor(() => {
      expect(seedsLink).toHaveFocus();
    });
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

test.each([
  ["record", "false", false],
  ["record", "true", true],
  ["quick-add", "false", false],
  ["quick-add", "true", true],
] as const)(
  "#/%s hides the panel and keeps the stored preference %s for the next section",
  async (task, stored, hiddenElsewhere) => {
    localStorage.setItem("florabase.workbench.panel-collapsed.v1", stored);
    vi.stubGlobal("fetch", savedViewsFetch([]));
    const user = userEvent.setup();
    const props = {
      onNavigate: vi.fn(),
    };
    const at = (
      section: "plants" | "record" | "quick-add",
      page?: { section: "plants"; hash: string },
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

    const record = within(
      screen.getByRole("complementary", { name: "Application sidebar" }),
    ).getByRole("button", { name: "Record" });
    await user.click(record);
    expect(props.onNavigate).toHaveBeenCalledWith("#/record");
    // The panel goes with the page it belongs to, not before Record is drawn.
    rerender(at(task, { section: "plants", hash: "#/plants" }));
    expectHidden(hiddenElsewhere);
    rerender(at(task));
    expectHidden(true);
    expect(record).toHaveAttribute("aria-current", "page");
    expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
      stored,
    );

    // A link on Record, or Back, finds the panel as it was left.
    rerender(at("plants"));
    expectHidden(hiddenElsewhere);
  },
);

test.each([
  ["false", false],
  ["true", true],
])(
  "visiting an overview hides the panel and preserves the stored preference %s for the next inner page",
  async (stored, hiddenElsewhere) => {
    localStorage.setItem("florabase.workbench.panel-collapsed.v1", stored);
    vi.stubGlobal("fetch", savedViewsFetch([]));
    const user = userEvent.setup();
    const props = { onNavigate: vi.fn() };
    const at = (
      section: "seeds" | "collection",
      page?: { section: "seeds" | "collection"; hash: string },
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
    const { container, rerender } = render(at("seeds"));
    const shell = container.querySelector(".wb-shell");
    const expectHidden = (hidden: boolean) => {
      expect(shell?.classList.contains("wb-shell--collapsed")).toBe(hidden);
    };
    expectHidden(hiddenElsewhere);

    await user.click(within(rail()).getByRole("link", { name: "Collection" }));
    expect(props.onNavigate).toHaveBeenCalledWith("#/collection");
    // Panel state follows the drawn page, not the in-flight address.
    rerender(at("collection", { section: "seeds", hash: "#/seeds" }));
    expectHidden(hiddenElsewhere);
    rerender(at("collection"));
    expectHidden(true);
    expect(screen.queryByRole("button", { name: "Show panel" })).toBeNull();
    expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
      stored,
    );

    // Opening Seeds again restores the stored choice without flashing.
    rerender(at("seeds", { section: "collection", hash: "#/collection" }));
    expectHidden(true);
    rerender(at("seeds"));
    expectHidden(hiddenElsewhere);
    expect(screen.queryByRole("button", { name: "Show panel" }) !== null).toBe(
      hiddenElsewhere,
    );
  },
);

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
  ["orders", "#/orders", "Collection", "true"],
  ["sourcing", "#/sourcing", "Collection", "true"],
  ["you", "#/you", "Account", "page"],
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

test("every rail item navigates to its page; Account sits just above Settings", async () => {
  vi.stubGlobal("fetch", savedViewsFetch([]));
  const user = userEvent.setup();
  const { onNavigate } = renderShell({ section: "seeds", hash: "#/seeds" });
  const expected = [
    ["Today", "#/dashboard"],
    ["Collection", "#/collection"],
    ["Activity", "#/activity"],
    ["Explore", "#/explore"],
    ["Account", "#/you"],
    ["Settings", "#/settings-overview"],
  ] as const;
  expect(
    within(rail())
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]),
  ).toEqual(expected);
  for (const [name, href] of expected) {
    const link = within(rail()).getByRole("link", { name });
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
  ["Explore", "geography", "#/map", "#/explore"],
  ["Collection", "orders", "#/orders", "#/collection"],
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

/** The width of the window, as the layout queries see it. */
function setWidth(width: number) {
  window.matchMedia = vi.fn((query: string) => {
    const min = /min-width: ([\d.]+)rem/.exec(query);
    const max = /max-width: ([\d.]+)rem/.exec(query);
    return {
      matches:
        (min !== null || max !== null) &&
        width >= Number(min?.[1] ?? 0) * 16 &&
        width <= Number(max?.[1] ?? Infinity) * 16,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MediaQueryList;
  });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

test("on a tablet the panel starts closed, whatever the computer's preference says, and only Show panel opens it", async () => {
  localStorage.setItem("florabase.workbench.panel-collapsed.v1", "false");
  vi.stubGlobal("fetch", savedViewsFetch([]));
  setWidth(820);
  const user = userEvent.setup();
  const { container, onNavigate } = renderShell({
    section: "seeds",
    hash: "#/seeds",
  });
  const shell = container.querySelector(".wb-shell");
  expect(shell).toHaveClass("wb-shell--collapsed");
  const collection = within(rail()).getByRole("link", { name: "Collection" });
  await user.click(collection);
  expect(onNavigate).toHaveBeenCalledWith("#/collection");
  expect(shell).toHaveClass("wb-shell--collapsed");

  await user.click(screen.getByRole("button", { name: "Show panel" }));
  expect(shell).not.toHaveClass("wb-shell--collapsed");
  expect(screen.queryByRole("button", { name: "Show panel" })).toBeNull();
  await waitFor(() => {
    expect(
      within(
        screen.getByRole("navigation", { name: "Primary navigation" }),
      ).getByRole("link", { name: "Seeds" }),
    ).toHaveFocus();
  });
  await user.click(screen.getByRole("button", { name: "Hide panel" }));
  expect(shell).toHaveClass("wb-shell--collapsed");
  await waitFor(() => {
    expect(collection).toHaveFocus();
  });
  // The computer's own preference is untouched.
  expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
    "false",
  );
});

test("each width keeps its own panel preference, and what was typed stays", async () => {
  vi.stubGlobal("fetch", savedViewsFetch([]));
  setWidth(1440);
  const user = userEvent.setup();
  const { container } = render(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell section="seeds" hash="#/seeds" onNavigate={vi.fn()}>
        <label>
          Notes <input />
        </label>
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
  const shell = container.querySelector(".wb-shell");
  await user.type(screen.getByLabelText("Notes"), "half a sentence");
  expect(shell).not.toHaveClass("wb-shell--collapsed");
  expect(screen.queryByRole("button", { name: "Show panel" })).toBeNull();
  setWidth(1000);
  expect(shell).toHaveClass("wb-shell--collapsed");
  await user.click(screen.getByRole("button", { name: "Show panel" }));
  setWidth(1440);
  await user.click(screen.getByRole("button", { name: "Hide panel" }));
  expect(shell).toHaveClass("wb-shell--collapsed");
  setWidth(820);
  expect(shell).not.toHaveClass("wb-shell--collapsed");
  expect(screen.getByLabelText("Notes")).toHaveValue("half a sentence");
});

test.each([
  ["dashboard", "#/dashboard"],
  ["collection", "#/collection"],
  ["activity", "#/activity"],
  ["explore", "#/explore"],
  ["settings-overview", "#/settings-overview"],
  ["you", "#/you"],
  ["record", "#/record"],
  ["plants", "#/plants/0190d2a8-0000-7000-8000-000000000002"],
] as const)(
  "a tablet page without a panel (%s) offers none",
  (section, hash) => {
    vi.stubGlobal("fetch", savedViewsFetch([]));
    setWidth(820);
    renderShell({ section, hash });
    expect(screen.queryByRole("button", { name: "Show panel" })).toBeNull();
  },
);

test("the strip shows the current page's link once the new page is drawn", () => {
  const drawn = { section: "collection" as const, hash: "#/collection" };
  const shell = (page: { section: "collection" | "plants"; hash: string }) => (
    <AuthContext.Provider value={auth}>
      <WorkbenchShell
        section="plants"
        hash="#/plants"
        page={page}
        onNavigate={vi.fn()}
      >
        <p>Page</p>
      </WorkbenchShell>
    </AuthContext.Provider>
  );
  const { container, rerender } = render(shell(drawn));
  const strip = container.querySelector<HTMLElement>(".wb-sections");
  const pill = strip?.querySelector<HTMLElement>('[aria-current="page"]');
  if (!strip || !pill) throw new Error("expected the strip and its link");
  expect(pill).toHaveTextContent("Plants");
  // Hidden until now, so it had no size and could not scroll.
  expect(strip.scrollLeft).toBe(0);
  Object.defineProperty(strip, "scrollWidth", { value: 1200 });
  Object.defineProperty(strip, "clientWidth", { value: 360 });
  vi.spyOn(strip, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 360, 60),
  );
  vi.spyOn(pill, "getBoundingClientRect").mockReturnValue(
    new DOMRect(400, 8, 100, 44),
  );
  rerender(shell({ section: "plants", hash: "#/plants" }));
  expect(strip.scrollLeft).toBe(270);
});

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

test("UI-FOUNDATIONS-001: phone app bar title matches clipped PageFrame h1 including Taxonomy inline TaskDialog", async () => {
  vi.stubGlobal("fetch", savedViewsFetch([]));
  const props = {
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

test("the guided tour finds Record and the workspaces in the rail and in the phone bar", () => {
  const { container } = renderShell();
  for (const target of ["record-button", "workspace-nav"])
    for (const bar of [".wb-rail", ".wb-bottombar"]) {
      const found = container.querySelectorAll(
        `${bar} [data-tour-target="${target}"], ${bar}[data-tour-target="${target}"]`,
      );
      expect(found, `${target} in ${bar}`).toHaveLength(1);
    }
});

test("UI-POLISH-010: phone header starts with the decorative Florabase mark", () => {
  const { container } = renderShell();
  const brand = container.querySelector(".wb-brand");
  const mark = brand?.firstElementChild;
  expect(mark?.tagName).toBe("IMG");
  expect(mark).toHaveClass("wb-mobile-mark");
  expect(mark).toHaveAttribute("src", "/icons/florabase-192.png");
  expect(mark).toHaveAttribute("alt", "");
  expect(mark).toHaveAttribute("width", "28");
  expect(mark).toHaveAttribute("height", "28");
  expect(mark?.closest("a, button")).toBeNull();
  expect(mark?.nextElementSibling?.tagName).toBe("A");
  expect(brand?.querySelector(".wb-mobile-title")).not.toBeNull();
  expect(container.querySelector(".wb-mobilebar .wb-person")).not.toBeNull();
});

test("UI-SCROLL-001: narrow command palette stacks detail under label so action names stay readable", () => {
  const css = readFileSync("src/shell/workbench.css", "utf8");
  const narrowBlock =
    /@media\s*\(max-width:\s*36rem\)\s*\{[\s\S]*?\n {2}\}/.exec(css)?.[0];
  expect(narrowBlock).toBeDefined();
  expect(narrowBlock).toMatch(
    /\.wb-palette\s+\.wb-palette__option\s*\{[^}]*grid-template-columns:\s*1\.25rem\s+minmax\(0,\s*1fr\)/,
  );
  expect(narrowBlock).toMatch(
    /\.wb-palette\s+\.wb-palette__label\s*\{[^}]*white-space:\s*normal/,
  );
  expect(narrowBlock).toMatch(
    /\.wb-palette\s+\.wb-palette__detail\s*\{[^}]*grid-column:\s*2/,
  );
});
