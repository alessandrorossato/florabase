import { pickReference } from "./test/referencePicker";
import { browserBack, browserForward } from "./test/history";
import { selectDirectoryFilter } from "./test/directoryFilters";
import { emptyOverview } from "./collection/dashboardFixtures";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { App } from "./App";
// Interaction tests start with the module ready; App.lazy owns deferred chunk loading.
import "./botanical-identities/BotanicalIdentityScreen";
import type { GeographicPlaceResponse } from "./geographic-places/api";
import type { LocationResponse } from "./locations/api";
import { openSection } from "./test/navigation";
import { answerDiscard } from "./test/discard";
import { notesForThisPage } from "./cache/offlineCopies";
import { expectInvalidField } from "./components/form/formTestHelpers";

const session = {
  user_id: "01900000-0000-7000-8000-000000000001",
  login_name: "owner",
  display_name: "Florabase Owner",
  owner: true,
  canonical_origin: "http://localhost:5173",
};

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function mockFetch(
  handler: (
    path: string,
    init: RequestInit | undefined,
  ) => Response | Promise<Response>,
) {
  return vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    return Promise.resolve(handler(path, init));
  });
}

function noSessionThen(
  handler: (
    path: string,
    init: RequestInit | undefined,
  ) => Response | Promise<Response>,
) {
  let restoring = true;
  return mockFetch((path, init) => {
    if (restoring && path === "/api/v1/auth/session") {
      restoring = false;
      return jsonResponse({ detail: "Authentication required" }, 401);
    }
    if (path === "/api/v1/botanical-identities") return jsonResponse([]);
    return handler(path, init);
  });
}

function authenticatedThen(
  handler: (
    path: string,
    init: RequestInit | undefined,
  ) => Response | Promise<Response>,
) {
  let created: typeof botanicalIdentity | null = null;
  return mockFetch(async (path, init) => {
    if (path.endsWith("/auth/session")) return jsonResponse(session);
    if (path.endsWith("/auth/csrf"))
      return jsonResponse({ csrf_token: "botanical-csrf" });
    if (path.endsWith("/health")) return jsonResponse({ status: "ok" });
    if (path.endsWith("/external-taxon-link") && init?.method === undefined)
      return jsonResponse(null);
    if (path === "/api/v1/provenance-sites") return jsonResponse([]);
    if (path.startsWith("/api/v1/explore/native-ranges/overview"))
      return jsonResponse({
        represented: 0,
        with_range: 0,
        without_range: 0,
        places_total: 0,
      });
    if (path.startsWith("/api/v1/explore/native-ranges/identities"))
      return jsonResponse({ items: [] });
    if (path.startsWith("/api/v1/explore/species-distribution/identities"))
      return jsonResponse({ items: [], total: 0, occurrence_ready: 0 });
    if (path === "/api/v1/provenance-sites/map")
      return jsonResponse({
        sites: [],
        coordinate_less_sites: 0,
        total_provenance_sites: 0,
      });
    if (
      path.startsWith("/api/v1/schedule") &&
      (init?.method === undefined || init.method === "GET")
    )
      return jsonResponse({
        items: [],
        total: 0,
        offset: 0,
        limit: 3,
        today: "2026-10-10",
        overdue_count: 0,
        today_count: 0,
      });
    if (
      path === "/api/v1/botanical-identities" &&
      (init?.method === undefined || init.method === "GET")
    )
      return jsonResponse(created ? [created] : []);
    const response = await handler(path, init);
    if (
      path === "/api/v1/botanical-identities" &&
      init?.method === "POST" &&
      response.status === 201
    )
      created = (await response.clone().json()) as typeof botanicalIdentity;
    return response;
  });
}

function authenticatedDirectoryThen(
  handler: (
    path: string,
    init: RequestInit | undefined,
  ) => Response | Promise<Response>,
) {
  return mockFetch((path, init) => {
    if (path.endsWith("/auth/session")) return jsonResponse(session);
    if (path.endsWith("/auth/csrf"))
      return jsonResponse({ csrf_token: "botanical-csrf" });
    if (path.endsWith("/health")) return jsonResponse({ status: "ok" });
    if (path.endsWith("/external-taxon-link") && init?.method === undefined)
      return jsonResponse(null);
    if (path.includes("/profile/native-ranges") && init?.method === undefined)
      return jsonResponse([]);
    if (
      path === "/api/v1/geographic-places" &&
      window.location.hash.startsWith("#/identities")
    )
      return jsonResponse([worldPlace, southAmericaPlace, brazilPlace]);
    if (path === "/api/v1/provenance-sites/map")
      return jsonResponse({
        sites: [],
        coordinate_less_sites: 0,
        total_provenance_sites: 0,
      });
    return handler(path, init);
  });
}

const botanicalIdentity = {
  id: "01900000-0000-7000-8000-000000000099",
  scientific_name: "Acer palmatum",
  cultivar_name: "Bloodgood",
  common_name: "Japanese maple",
  created_at: "2026-08-29T10:00:00Z",
  updated_at: "2026-08-29T10:00:00Z",
  display_label: "Acer palmatum ‘Bloodgood’",
};

const botanicalProfile = {
  botanical_identity_id: botanicalIdentity.id,
  description: "A small deciduous tree.\n\nKnown for autumn colour.",
  origin_distribution: null,
  cultivation: "General guidance only.",
  uses: null,
  warnings: null,
};

function createIdentityThenProfile(
  profileHandler: (
    init: RequestInit | undefined,
  ) => Response | Promise<Response>,
) {
  // Model persisted profile state across the read page and newly mounted contextual editor.
  let persisted: Response | undefined;
  return authenticatedThen(async (path, init) => {
    if (path === "/api/v1/botanical-identities")
      return jsonResponse(botanicalIdentity, 201);
    if (
      path === `/api/v1/botanical-identities/${botanicalIdentity.id}/profile`
    ) {
      if (!init?.method && persisted) return persisted.clone();
      const response = await profileHandler(init);
      if (response.ok || response.status === 404)
        persisted =
          response.status === 204
            ? jsonResponse(
                { detail: { code: "botanical_profile_not_found" } },
                404,
              )
            : response.clone();
      return response;
    }
    if (
      path ===
      `/api/v1/botanical-identities/${botanicalIdentity.id}/external-taxon-link`
    )
      return jsonResponse(
        { detail: { code: "external_taxon_link_not_found" } },
        404,
      );
    if (
      path ===
      `/api/v1/botanical-identities/${botanicalIdentity.id}/profile/native-ranges`
    )
      return jsonResponse([]);
    if (path === "/api/v1/geographic-places")
      return jsonResponse([worldPlace, southAmericaPlace, brazilPlace]);
    throw new Error(`unexpected request: ${path}`);
  });
}

async function createSelectedIdentity() {
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("button", { name: "New botanical identity" }),
  );
  await user.type(
    await screen.findByLabelText("Scientific name"),
    "Acer palmatum{Enter}",
  );
  await screen.findByRole("heading", {
    name: "Acer palmatum ‘Bloodgood’",
  });
  act(() => {
    window.history.pushState(
      null,
      "",
      `#/identities/${botanicalIdentity.id}?tab=reference`,
    );
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await screen.findByRole("tab", { name: "Reference" });
  return user;
}

beforeEach(() => {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 1440,
  });
  window.history.replaceState(null, "", "#/identities");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

test.each([
  ["identities", "Create a botanical identity"],
  ["locations", "New location"],
  ["geography", "New local place"],
])(
  "direct creation route opens the canonical %s form",
  async (section, dialogName) => {
    mockFetch((path) => {
      if (path.endsWith("/auth/session")) return jsonResponse(session);
      if (path.endsWith("/auth/csrf"))
        return jsonResponse({ csrf_token: "csrf" });
      if (path.endsWith("/health")) return jsonResponse({ status: "ok" });
      return jsonResponse([]);
    });
    window.history.replaceState(null, "", `#/${section}?action=create`);
    await act(async () => {
      render(<App />);
      await Promise.resolve();
    });
    // Direct routes exercise real lazy workspaces, including a cold import.
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(
      await screen.findByRole(
        "dialog",
        { name: dialogName },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
  },
);

test("direct supplier creation route opens the full-width supplier form", async () => {
  mockFetch((path) => {
    if (path.endsWith("/auth/session")) return jsonResponse(session);
    if (path.endsWith("/auth/csrf"))
      return jsonResponse({ csrf_token: "csrf" });
    if (path.endsWith("/health")) return jsonResponse({ status: "ok" });
    return jsonResponse([]);
  });
  window.history.replaceState(null, "", "#/suppliers?action=create");
  await act(async () => {
    render(<App />);
    await Promise.resolve();
  });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(
    await screen.findByRole("heading", { name: "Add supplier", level: 2 }),
  ).toBeVisible();
  expect(screen.getByLabelText("Name")).toBeRequired();
  expect(
    screen.getByLabelText("Name", { selector: "#supplier-name" }),
  ).toHaveFocus();
});

const supplier = {
  id: "01900000-0000-7000-8000-000000000200",
  name: "Rare Palm Seeds",
  kind: "seller" as const,
  website: "https://example.com/catalog",
  email: "sales@example.com",
  phone: "+39 123",
  notes: "International seller.\nShips seasonally.",
  retired_at: null as string | null,
  created_at: "2026-08-30T10:00:00Z",
  updated_at: "2026-08-30T10:00:00Z",
  usage_counts: {
    seed_lots_active: 0,
    seed_lots_total: 0,
    plants_active: 0,
    plants_total: 0,
    plant_groups_active: 0,
    plant_groups_total: 0,
    direct_records_active: 0,
    direct_records_total: 0,
  },
};

const supplierDetail = {
  ...supplier,
  seed_lots: [],
  plants: [],
  plant_groups: [],
  recent_acquisitions: [],
};

async function openSuppliers() {
  const user = userEvent.setup();
  render(<App />);
  await openSection(user, "Suppliers");
  return user;
}

const houseLocation: LocationResponse = {
  id: "01900000-0000-7000-8000-000000000300",
  name: "House",
  parent_id: null as string | null,
  display_path: "House",
  usage_scopes: ["plants", "sowings", "seed_lots"],
  usage: {
    plants: { active: 1, total: 2 },
    sowings: { active: 0, total: 1 },
    seed_lots: { active: 1, total: 1 },
  },
  direct_usage: {
    plants: { active: 1, total: 2 },
    plant_groups: { active: 0, total: 0 },
    sowings: { active: 0, total: 1 },
    seed_lots: { active: 1, total: 1 },
  },
  usage_including_descendants: {
    plants: { active: 1, total: 2 },
    plant_groups: { active: 0, total: 0 },
    sowings: { active: 0, total: 1 },
    seed_lots: { active: 1, total: 1 },
  },
  retired_at: null as string | null,
  created_at: "2026-08-30T10:00:00Z",
  updated_at: "2026-08-30T10:00:00Z",
};

const cabinetLocation = {
  ...houseLocation,
  id: "01900000-0000-7000-8000-000000000301",
  name: "Seed cabinet",
  parent_id: houseLocation.id,
  display_path: "House → Seed cabinet",
};

const drawerLocation = {
  ...houseLocation,
  id: "01900000-0000-7000-8000-000000000302",
  name: "Drawer A",
  parent_id: cabinetLocation.id,
  display_path: "House → Seed cabinet → Drawer A",
};

async function openLocations() {
  const user = userEvent.setup();
  render(<App />);
  await openSection(user, "Locations");
  return user;
}

const worldPlace = {
  id: "019f3f06-3800-7149-bc3f-19b47997fade",
  name: "World",
  parent_id: null as string | null,
  display_path: "World",
  place_kind: "canonical" as const,
  place_type: null,
  provenance_site_count: 0,
  direct_usage_count: 0,
  subtree_provenance_site_count: 0,
  subtree_direct_usage_count: 0,
  subtree_native_range_count: 0,
  subtree_supplier_count: 0,
  native_range_count: 0,
  supplier_count: 0,
  source_name: "unicode_cldr" as string | null,
  source_version: "48.2.1" as string | null,
  source_code_type: "un_m49" as string | null,
  source_code: "001" as string | null,
  retired_at: null as string | null,
  created_at: "2026-07-08T00:00:00Z",
  updated_at: "2026-07-08T00:00:00Z",
};

const southAmericaPlace = {
  ...worldPlace,
  id: "019f3f06-3800-7fdd-a7a9-3d1562a38c53",
  name: "South America",
  parent_id: worldPlace.id,
  display_path:
    "World → Americas → Latin America and the Caribbean → South America",
  source_code: "005",
};

const brazilPlace = {
  ...worldPlace,
  id: "019f3f06-3800-7b32-a097-ed9760b28022",
  name: "Brazil",
  parent_id: southAmericaPlace.id,
  display_path: `${southAmericaPlace.display_path} → Brazil`,
  source_code_type: "iso_3166_1_alpha_2",
  source_code: "BR",
};

const thailandPlace = {
  ...worldPlace,
  id: "019f3f06-3800-7e69-9448-015e33fba60b",
  name: "Thailand",
  parent_id: worldPlace.id,
  display_path: "World → Asia → Southeast Asia → Thailand",
  source_code_type: "iso_3166_1_alpha_2",
  source_code: "TH",
};

async function openGeography() {
  const user = userEvent.setup();
  window.history.replaceState(null, "", "#/geography/places");
  render(<App />);
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await screen.findByRole(
    "button",
    { name: "New local place" },
    { timeout: 5000 },
  );
  return user;
}

test("shows only the explicit restoration state while the session request is pending", () => {
  mockFetch(() => new Promise<Response>(() => undefined));
  render(<App />);

  expect(screen.getByText(/restoring your session/i)).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /sign in/i }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/signed in as/i)).not.toBeInTheDocument();
});

test("a missing session shows an accessible login form", async () => {
  mockFetch(() => jsonResponse({ detail: "Authentication required" }, 401));
  render(<App />);

  expect(await screen.findByRole("button", { name: "Sign in" })).toBeEnabled();
  expect(screen.getByLabelText("Login name")).toHaveAttribute(
    "autocomplete",
    "username",
  );
  expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
  expect(
    screen.queryByRole("heading", { name: "Botanical identities" }),
  ).not.toBeInTheDocument();
});

test("restores an existing session and recovers CSRF without a password", async () => {
  const calls: string[] = [];
  mockFetch((path, init) => {
    calls.push(`${init?.method ?? "GET"} ${path}`);
    if (path.endsWith("/session")) return jsonResponse(session);
    if (path.endsWith("/csrf"))
      return jsonResponse({ csrf_token: "fresh-csrf" });
    return jsonResponse({ status: "ok" });
  });
  const user = userEvent.setup();
  render(<App />);

  const sidebar = await screen.findByRole("complementary", {
    name: "Application sidebar",
  });
  expect(within(sidebar).getByText("Florabase")).toBeInTheDocument();
  expect(
    within(sidebar).queryByRole("heading", { name: "Florabase" }),
  ).not.toBeInTheDocument();
  expect(sidebar.querySelector(".wb-panel__footer")).toBeNull();
  const rail = within(sidebar).getByRole("navigation", { name: "Workspaces" });
  const accountLink = within(rail).getByRole("link", { name: "Account" });
  expect(accountLink).toHaveAttribute("href", "#/you");
  expect(within(rail).getByRole("link", { name: "Settings" })).toHaveAttribute(
    "href",
    "#/settings-overview",
  );
  expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  expect(calls.slice(0, 2)).toEqual([
    "GET /api/v1/auth/session",
    "POST /api/v1/auth/csrf",
  ]);
  // Signed-in name, theme and sign-out are reached via Account in the rail (#/you).
  await user.click(accountLink);
  expect(
    await screen.findByText("Signed in as Florabase Owner"),
  ).toBeInTheDocument();
  const main = screen.getByRole("main", { name: "Workspace content" });
  expect(
    within(main).getByRole("radiogroup", { name: "Appearance" }),
  ).toBeInTheDocument();
  expect(
    within(main).getByRole("button", { name: "Sign out" }),
  ).toBeInTheDocument();
  await user.click(within(main).getByRole("radio", { name: "Dark" }));
  expect(document.documentElement).toHaveAttribute("data-appearance", "dark");
});

test("desktop rail opens workspaces; the panel hides and reopens on inner pages without remounting the workspace", async () => {
  window.history.replaceState(null, "", "#/dashboard");
  mockFetch((path) => {
    if (path.endsWith("/session")) return jsonResponse(session);
    if (path.endsWith("/csrf"))
      return jsonResponse({ csrf_token: "fresh-csrf" });
    return jsonResponse({ status: "ok" });
  });
  const user = userEvent.setup();
  const { unmount } = render(<App />);
  try {
    const sidebar = await screen.findByRole("complementary", {
      name: "Application sidebar",
    });
    const shell = sidebar.parentElement;
    const workspace = screen.getByRole("main", { name: "Workspace content" });
    const dashboard = await screen.findByRole("heading", { name: "Today" });
    const rail = within(sidebar).getByRole("navigation", {
      name: "Workspaces",
    });
    expect(within(rail).getByRole("link", { name: "Today" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // A rail item opens that workspace's overview, which has no side panel.
    const explore = within(rail).getByRole("link", { name: "Explore" });
    await user.click(explore);
    expect(window.location.hash).toBe("#/explore");
    await screen.findByRole("heading", {
      name: "Explore",
      level: 1,
    });
    expect(dashboard).not.toBeInTheDocument();
    expect(explore).toHaveAttribute("aria-current", "page");
    expect(shell).toHaveClass("wb-shell--collapsed");
    expect(
      within(sidebar).queryByRole("button", { name: "Show panel" }),
    ).toBeNull();
    // Opening an inner page shows the side panel.
    await user.click(
      within(workspace).getAllByRole("link", {
        name: /^Botanical identities/,
      })[0],
    );
    expect(window.location.hash).toBe("#/identities");
    const identitiesHeading = await screen.findByRole("heading", {
      name: "Botanical identities",
      level: 1,
    });
    expect(shell).not.toHaveClass("wb-shell--collapsed");
    // Hiding the panel keeps the workspace mounted and returns focus to the rail item.
    await user.click(
      within(sidebar).getByRole("button", { name: "Hide panel" }),
    );
    expect(shell).toHaveClass("wb-shell--collapsed");
    await waitFor(() => {
      expect(explore).toHaveFocus();
    });
    expect(screen.getByRole("main", { name: "Workspace content" })).toBe(
      workspace,
    );
    expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
      "true",
    );
    // Show panel in the rail reopens the panel on the same, still mounted page.
    await user.click(
      within(sidebar).getByRole("button", { name: "Show panel" }),
    );
    await waitFor(() => {
      expect(shell).not.toHaveClass("wb-shell--collapsed");
    });
    expect(window.location.hash).toBe("#/identities");
    expect(
      screen.getByRole("heading", { name: "Botanical identities", level: 1 }),
    ).toBe(identitiesHeading);
    await user.click(
      within(sidebar).getByRole("button", { name: "Hide panel" }),
    );
    unmount();
    render(<App />);
    const reloadedShell = await screen.findByRole("complementary", {
      name: "Application sidebar",
    });
    expect(reloadedShell.parentElement).toHaveClass("wb-shell--collapsed");
  } finally {
    localStorage.removeItem("florabase.workbench.panel-collapsed.v1");
  }
});

test("a restoration service failure is explicit and retryable", async () => {
  let attempts = 0;
  mockFetch((path) => {
    if (path.endsWith("/session")) {
      attempts += 1;
      if (attempts === 1) throw new TypeError("network unavailable");
      return jsonResponse({ detail: "Authentication required" }, 401);
    }
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not reach the authentication service/i,
  );
  await user.click(
    screen.getByRole("button", { name: /retry session restoration/i }),
  );
  expect(
    await screen.findByRole("button", { name: "Sign in" }),
  ).toBeInTheDocument();
});

test("keyboard login succeeds, clears the password, and stores no token", async () => {
  const storageWrite = vi.spyOn(Storage.prototype, "setItem");
  const requests: { path: string; init?: RequestInit }[] = [];
  noSessionThen((path, init) => {
    requests.push({ path, init });
    if (path.endsWith("/login"))
      return jsonResponse({ csrf_token: "login-csrf" });
    if (path.endsWith("/session")) return jsonResponse(session);
    return jsonResponse({ status: "ok" });
  });
  const user = userEvent.setup();
  render(<App />);

  await user.type(await screen.findByLabelText("Login name"), "owner");
  const password = screen.getByLabelText("Password");
  await user.type(password, "correct horse battery staple{Enter}");

  expect(
    await screen.findByRole("complementary", { name: "Application sidebar" }),
  ).toBeInTheDocument();
  const storedKeys = Array.from(
    { length: localStorage.length },
    (_, i) => localStorage.key(i) ?? "",
  ).sort();
  // Only non-secret UI preferences are stored (Workbench panel state and What's New version); no credential.
  expect(storedKeys).toEqual([
    "florabase.whatsNew.lastSeenVersion.v1",
    "florabase.workbench.panel-collapsed.v1",
    "florabase.workbench.tablet-panel-open.v1",
  ]);
  expect(localStorage.getItem("florabase.workbench.panel-collapsed.v1")).toBe(
    "false",
  );
  expect(sessionStorage.length).toBe(0);
  expect(storageWrite.mock.calls.length).toBeGreaterThan(0);
  for (const [key] of storageWrite.mock.calls) {
    expect([
      "florabase.workbench.panel-collapsed.v1",
      "florabase.workbench.tablet-panel-open.v1",
      "florabase.whatsNew.lastSeenVersion.v1",
    ]).toContain(key);
  }
  const loginRequest = requests.find(({ path }) => path.endsWith("/login"));
  expect(loginRequest?.init?.credentials).toBe("same-origin");
  expect(loginRequest?.init?.body).toBe(
    JSON.stringify({
      login_name: "owner",
      password: "correct horse battery staple",
    }),
  );
});

test("login exposes a busy state and prevents duplicate submission", async () => {
  let loginCalls = 0;
  let releaseLogin: ((response: Response) => void) | undefined;
  noSessionThen((path) => {
    if (path.endsWith("/login")) {
      loginCalls += 1;
      return new Promise<Response>((resolve) => {
        releaseLogin = resolve;
      });
    }
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);

  try {
    await user.type(await screen.findByLabelText("Login name"), "owner");
    await user.type(screen.getByLabelText("Password"), "a-password{Enter}");
    const button = screen.getByRole("button", { name: "Signing in…" });
    expect(button).toBeDisabled();
    expect(button.closest("form")).toHaveAttribute("aria-busy", "true");
    await user.click(button);
    expect(loginCalls).toBe(1);
  } finally {
    releaseLogin?.(jsonResponse({ detail: "aborted" }, 500));
    await Promise.resolve();
  }
});

test("invalid credentials stay generic, clear password, and focus feedback", async () => {
  noSessionThen((path) => {
    if (path.endsWith("/login"))
      return jsonResponse({ detail: "Invalid login credentials" }, 401);
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);

  await user.type(await screen.findByLabelText("Login name"), "unknown-owner");
  await user.type(screen.getByLabelText("Password"), "wrong-password{Enter}");

  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("login name or password was not accepted");
  expect(alert).toHaveFocus();
  expect(screen.getByLabelText("Password")).toHaveValue("");
  expect(alert).not.toHaveTextContent("unknown-owner");
});

test("throttled login shows useful generic retry information", async () => {
  noSessionThen((path) => {
    if (path.endsWith("/login"))
      return jsonResponse({ detail: "Too many login attempts" }, 429, {
        "Retry-After": "7",
      });
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);

  await user.type(await screen.findByLabelText("Login name"), "owner");
  await user.type(screen.getByLabelText("Password"), "wrong-password{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Too many login attempts. Try again in 7 seconds.",
  );
});

test("login network failure is distinct from credential failure", async () => {
  noSessionThen((path) => {
    if (path.endsWith("/login")) throw new TypeError("network unavailable");
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);

  await user.type(await screen.findByLabelText("Login name"), "owner");
  await user.type(screen.getByLabelText("Password"), "a-password{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not reach the authentication service/i,
  );
});

test("logout sends in-memory CSRF and clears authenticated UI", async () => {
  window.florabaseAppearance.setPalette("mineral");
  window.florabaseAppearance.setAppearance("dark");
  const requests: { path: string; init?: RequestInit }[] = [];
  mockFetch((path, init) => {
    requests.push({ path, init });
    if (path.endsWith("/session")) return jsonResponse(session);
    if (path.endsWith("/csrf"))
      return jsonResponse({ csrf_token: "fresh-csrf" });
    if (path.endsWith("/logout")) return jsonResponse({ status: "ok" });
    return jsonResponse({ status: "ok" });
  });
  const user = userEvent.setup();
  render(<App />);

  await user.click(
    within(
      await screen.findByRole("navigation", { name: "Workspaces" }),
    ).getByRole("link", { name: "Account" }),
  );
  await user.click(await screen.findByRole("button", { name: "Sign out" }));
  expect(
    await screen.findByRole("button", { name: "Sign in" }),
  ).toBeInTheDocument();
  expect(document.documentElement).toHaveAttribute("data-palette", "mineral");
  expect(document.documentElement).toHaveAttribute("data-appearance", "dark");
  expect(window.florabaseAppearance.getSnapshot().appearance).toBe("dark");
  const logout = requests.find(({ path }) => path.endsWith("/logout"));
  expect(new Headers(logout?.init?.headers).get("X-CSRF-Token")).toBe(
    "fresh-csrf",
  );
});

test("an already-expired logout safely clears local authenticated state", async () => {
  let restored = false;
  mockFetch((path) => {
    if (path.endsWith("/session")) {
      if (restored)
        return jsonResponse({ detail: "Authentication required" }, 401);
      restored = true;
      return jsonResponse(session);
    }
    if (path.endsWith("/csrf"))
      return jsonResponse({ csrf_token: "fresh-csrf" });
    if (path.endsWith("/logout"))
      return jsonResponse({ detail: "Authentication required" }, 401);
    return jsonResponse({ status: "ok" });
  });
  const user = userEvent.setup();
  render(<App />);

  await user.click(
    within(
      await screen.findByRole("navigation", { name: "Workspaces" }),
    ).getByRole("link", { name: "Account" }),
  );
  await user.click(await screen.findByRole("button", { name: "Sign out" }));
  expect(
    await screen.findByRole("button", { name: "Sign in" }),
  ).toBeInTheDocument();
});

test("logout network failure retains explicit session state and actions", async () => {
  mockFetch((path) => {
    if (path.endsWith("/session")) return jsonResponse(session);
    if (path.endsWith("/csrf"))
      return jsonResponse({ csrf_token: "fresh-csrf" });
    if (path.endsWith("/logout")) throw new TypeError("network unavailable");
    if (path === "/api/v1/botanical-identities") return jsonResponse([]);
    return jsonResponse({ status: "ok" });
  });
  const user = userEvent.setup();
  render(<App />);

  await user.click(
    within(
      await screen.findByRole("navigation", { name: "Workspaces" }),
    ).getByRole("link", { name: "Account" }),
  );
  await user.click(await screen.findByRole("button", { name: "Sign out" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /server session may still be active/i,
  );
  expect(screen.getByRole("button", { name: "Retry sign out" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Stay signed in" }));
  await waitFor(() => {
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  expect(screen.getByText("Signed in as Florabase Owner")).toBeInTheDocument();
});

test("authenticated owners see the labelled create form and truthful empty state", async () => {
  authenticatedThen(() => {
    throw new Error("unexpected request");
  });
  render(<App />);

  expect(
    await screen.findByRole("heading", { name: "Botanical identities" }),
  ).toBeInTheDocument();
  const user = userEvent.setup();
  const newIdentity = await screen.findByRole("button", {
    name: "New botanical identity",
  });
  expect(newIdentity).toHaveAttribute("aria-expanded", "false");
  expect(newIdentity).toHaveAttribute("aria-haspopup", "dialog");
  expect(screen.queryByLabelText("Scientific name")).not.toBeInTheDocument();
  await user.click(newIdentity);
  expect(newIdentity).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByLabelText("Scientific name")).toHaveFocus();
  expect(
    screen.getByLabelText("Scientific name").closest(".identity-create-dialog"),
  ).not.toBeNull();
  expect(screen.getByLabelText("Scientific name")).toBeRequired();
  expect(screen.getByLabelText("Scientific name")).toHaveAttribute(
    "maxlength",
    "255",
  );
  expect(screen.getByLabelText("Cultivar")).toHaveAccessibleDescription(
    /without quotation marks/i,
  );
  expect(screen.getByLabelText("Common name")).toBeInTheDocument();
  expect(newIdentity.closest("header")).not.toBeNull();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(newIdentity).toHaveAttribute("aria-expanded", "false");
  expect(newIdentity).toHaveFocus();
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
  expect(
    await screen.findByText("No botanical identities yet."),
  ).toBeInTheDocument();
});

test("directory loading is explicit before the collection request resolves", async () => {
  authenticatedDirectoryThen((path) => {
    if (path === "/api/v1/botanical-identities")
      return new Promise<Response>(() => undefined);
    throw new Error(`unexpected request: ${path}`);
  });
  render(<App />);

  expect(
    await screen.findByText("Loading botanical identities…"),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Search botanical identities")).toBeDisabled();
});

test("directory records are keyboard-selectable and reuse the existing profile panel", async () => {
  const annona = {
    ...botanicalIdentity,
    id: "01900000-0000-7000-8000-000000000100",
    scientific_name: "Annona cherimola",
    cultivar_name: null,
    common_name: "Cherimoya",
    display_label: "Annona cherimola",
  };
  authenticatedDirectoryThen((path) => {
    if (path === "/api/v1/botanical-identities")
      return jsonResponse([annona, botanicalIdentity]);
    if (path === `/api/v1/botanical-identities/${annona.id}/profile`)
      return jsonResponse(
        { detail: { code: "botanical_profile_not_found" } },
        404,
      );
    if (
      path === `/api/v1/botanical-identities/${annona.id}/external-taxon-link`
    )
      return jsonResponse(
        { detail: { code: "external_taxon_link_not_found" } },
        404,
      );
    throw new Error(`unexpected request: ${path}`);
  });
  const user = userEvent.setup();
  render(<App />);

  const annonaButton = await screen.findByRole("link", {
    name: /Annona cherimola.*Cherimoya/i,
  });
  expect(annonaButton).not.toHaveAttribute("aria-pressed");
  annonaButton.focus();
  await user.keyboard("{Enter}");
  await waitFor(() => {
    expect(window.location.hash).toContain(annona.id);
  });
  expect(
    screen.getByRole("heading", { name: "Annona cherimola" }),
  ).toBeInTheDocument();
  await user.click(await screen.findByRole("tab", { name: "Reference" }));
  expect(
    await screen.findByText("No botanical profile yet."),
  ).toBeInTheDocument();
});

test("client-side filter matches loaded common names and distinguishes zero matches", async () => {
  const annona = {
    ...botanicalIdentity,
    id: "01900000-0000-7000-8000-000000000100",
    scientific_name: "Annona cherimola",
    cultivar_name: null,
    common_name: "Cherimoya",
    display_label: "Annona cherimola",
  };
  authenticatedDirectoryThen((path) => {
    if (path === "/api/v1/botanical-identities")
      return jsonResponse([annona, botanicalIdentity]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = userEvent.setup();
  render(<App />);
  const filter = await screen.findByLabelText("Search botanical identities");
  await waitFor(() => {
    expect(filter).toBeEnabled();
  });

  await user.type(filter, "cherimoya");
  expect(
    screen.getByRole("link", { name: /Annona cherimola/i }),
  ).toBeInTheDocument();
  await waitFor(() => {
    expect(
      screen.queryByRole("link", { name: /Acer palmatum/i }),
    ).not.toBeInTheDocument();
  });
  await user.clear(filter);
  await user.type(filter, "no such identity");
  expect(screen.getByRole("status")).toHaveTextContent(
    "No botanical identities match this filter.",
  );
  expect(
    screen.queryByText("No botanical identities yet."),
  ).not.toBeInTheDocument();
});

test("directory failure is distinct and retryable", async () => {
  authenticatedDirectoryThen((path) => {
    if (path === "/api/v1/botanical-identities")
      return jsonResponse({ detail: "Internal Server Error" }, 500);
    throw new Error(`unexpected request: ${path}`);
  });
  render(<App />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not load.*directory/i,
  );
  expect(
    screen.getByRole("button", { name: "Retry directory" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByText("No botanical identities yet."),
  ).not.toBeInTheDocument();
});

test("directory session expiry returns to the shared login boundary", async () => {
  authenticatedDirectoryThen((path) => {
    if (path === "/api/v1/botanical-identities")
      return jsonResponse({ detail: "Authentication required" }, 401);
    throw new Error(`unexpected request: ${path}`);
  });
  render(<App />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /session expired.*sign in again/i,
  );
  expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
});

test("keyboard creation sends generated-contract fields with CSRF and renders the response", async () => {
  let createRequest: RequestInit | undefined;
  let directoryCalls = 0;
  authenticatedDirectoryThen((path, init) => {
    if (path === "/api/v1/botanical-identities") {
      if (init?.method === undefined) {
        directoryCalls += 1;
        return jsonResponse(directoryCalls === 1 ? [] : [botanicalIdentity]);
      }
      createRequest = init;
      return jsonResponse(botanicalIdentity, 201);
    }
    if (path === `/api/v1/botanical-identities/${botanicalIdentity.id}/profile`)
      return jsonResponse(
        { detail: { code: "botanical_profile_not_found" } },
        404,
      );
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);
  const newIdentity = await screen.findByRole("button", {
    name: "New botanical identity",
  });
  await user.click(newIdentity);

  await user.type(
    await screen.findByLabelText("Scientific name"),
    "Acer palmatum",
  );
  await user.type(screen.getByLabelText("Cultivar"), "Bloodgood");
  await user.type(
    screen.getByLabelText("Common name"),
    "Japanese maple{Enter}",
  );

  expect(
    await screen.findByRole("heading", {
      name: "Acer palmatum ‘Bloodgood’",
    }),
  ).toBeInTheDocument();
  expect(screen.getAllByText("Japanese maple")).toHaveLength(1);
  expect(screen.queryByText(botanicalIdentity.id)).not.toBeInTheDocument();
  expect(window.location.hash).toBe(`#/identities/${botanicalIdentity.id}`);
  expect(
    screen.queryByRole("region", { name: "Identity directory" }),
  ).not.toBeInTheDocument();
  expect(directoryCalls).toBe(2);
  expect(createRequest?.method).toBe("POST");
  expect(new Headers(createRequest?.headers).get("X-CSRF-Token")).toBe(
    "botanical-csrf",
  );
  expect(createRequest?.body).toBe(
    JSON.stringify({
      scientific_name: "Acer palmatum",
      cultivar_name: "Bloodgood",
      common_names: [
        { name: "Japanese maple", language: null, is_preferred: true },
      ],
    }),
  );
  expect(screen.queryByLabelText("Scientific name")).not.toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: botanicalIdentity.display_label }),
  ).toHaveFocus();
});

test("creation exposes a busy state and prevents duplicate submissions", async () => {
  let createCalls = 0;
  authenticatedThen((path) => {
    if (path === "/api/v1/botanical-identities") {
      createCalls += 1;
      return new Promise<Response>(() => undefined);
    }
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("button", { name: "New botanical identity" }),
  );

  await user.type(
    await screen.findByLabelText("Scientific name"),
    "Acer palmatum{Enter}",
  );
  const button = screen.getByRole("button", {
    name: "Creating botanical identity…",
  });
  expect(button).toBeDisabled();
  expect(button.closest("form")).toHaveAttribute("aria-busy", "true");
  expect(
    screen.getByText("Saving the botanical identity…"),
  ).toBeInTheDocument();
  await user.click(button);
  expect(createCalls).toBe(1);
});

test("backend validation is announced in useful language and receives focus", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/botanical-identities") {
      return jsonResponse(
        {
          detail: [
            {
              type: "value_error",
              loc: ["body", "scientific_name"],
              msg: "Value error, Value must not be blank",
              input: " ",
            },
          ],
        },
        422,
      );
    }
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("button", { name: "New botanical identity" }),
  );

  const name = await screen.findByLabelText("Scientific name");
  await user.type(name, " {Enter}");
  await expectInvalidField(name, "Enter a value.");
  expect(name).toHaveValue(" ");
  await user.type(name, "Acer{Enter}");
  await expectInvalidField(name, "Value must not be blank");
});

test("a duplicate offers an accessible action that loads the existing record without CSRF", async () => {
  const existingId = botanicalIdentity.id;
  let getRequest: RequestInit | undefined;
  let resolveGet: ((response: Response) => void) | undefined;
  authenticatedThen((path, init) => {
    if (path === "/api/v1/botanical-identities") {
      return jsonResponse(
        {
          detail: {
            code: "botanical_identity_conflict",
            message: "Botanical identity already exists",
            existing_id: existingId,
          },
        },
        409,
      );
    }
    if (path === `/api/v1/botanical-identities/${existingId}`) {
      getRequest = init;
      return new Promise<Response>((resolve) => {
        resolveGet = resolve;
      });
    }
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("button", { name: "New botanical identity" }),
  );

  await user.type(
    await screen.findByLabelText("Scientific name"),
    "Acer palmatum{Enter}",
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "This botanical identity already exists",
  );
  await user.click(
    screen.getByRole("button", { name: "Select existing botanical identity" }),
  );
  expect(
    screen.getByText("Loading the existing botanical identity…"),
  ).toBeInTheDocument();
  resolveGet?.(jsonResponse(botanicalIdentity));
  expect(
    await screen.findByRole("heading", {
      name: "Acer palmatum ‘Bloodgood’",
    }),
  ).toBeInTheDocument();
  expect(getRequest?.method).toBeUndefined();
  expect(new Headers(getRequest?.headers).has("X-CSRF-Token")).toBe(false);
});

test("server failure is explicit and distinct from duplicate or validation feedback", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/botanical-identities") {
      return jsonResponse({ detail: "Internal Server Error" }, 500);
    }
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("button", { name: "New botanical identity" }),
  );

  await user.type(
    await screen.findByLabelText("Scientific name"),
    "Acer palmatum{Enter}",
  );
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(/could not save.*check the connection/i);
  expect(alert).not.toHaveTextContent(/already exists|cannot be blank/i);
});

test("forbidden creation is explicit and does not retry with a stale CSRF token", async () => {
  let createCalls = 0;
  authenticatedThen((path) => {
    if (path === "/api/v1/botanical-identities") {
      createCalls += 1;
      return jsonResponse({ detail: "Request forbidden" }, 403);
    }
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("button", { name: "New botanical identity" }),
  );

  await user.type(
    await screen.findByLabelText("Scientific name"),
    "Acer palmatum{Enter}",
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not authorize this change.*refresh/i,
  );
  expect(createCalls).toBe(1);
});

test("botanical authentication expiry returns to the existing login boundary", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/botanical-identities") {
      return jsonResponse({ detail: "Authentication required" }, 401);
    }
    throw new Error("unexpected request");
  });
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("button", { name: "New botanical identity" }),
  );

  await user.type(
    await screen.findByLabelText("Scientific name"),
    "Acer palmatum{Enter}",
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /session expired.*sign in again/i,
  );
  expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Botanical identities" }),
  ).not.toBeInTheDocument();
});

test("profile loading is explicit and GET sends neither CSRF nor a mutation method", async () => {
  let profileRequest: RequestInit | undefined;
  createIdentityThenProfile((init) => {
    profileRequest = init;
    return new Promise<Response>(() => undefined);
  });

  await createSelectedIdentity();

  expect(screen.getByText("Loading botanical profile…")).toBeInTheDocument();
  expect(profileRequest?.method).toBeUndefined();
  expect(new Headers(profileRequest?.headers).has("X-CSRF-Token")).toBe(false);
});

test("no-profile state explains reference knowledge and exposes accessible optional fields", async () => {
  createIdentityThenProfile(() =>
    jsonResponse(
      {
        detail: {
          code: "botanical_profile_not_found",
          message: "Botanical profile not found",
        },
      },
      404,
    ),
  );

  await createSelectedIdentity();

  expect(
    await screen.findByText("No botanical profile yet."),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText("Description")).not.toBeInTheDocument();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Add profile" }));
  for (const label of [
    "Description",
    "Origin & distribution",
    "Cultivation",
    "Uses",
    "Warnings",
  ]) {
    expect(
      screen.getByLabelText(label, { selector: "textarea" }),
    ).not.toBeRequired();
    expect(screen.getByLabelText(label, { selector: "textarea" }).tagName).toBe(
      "TEXTAREA",
    );
  }
  expect(
    screen.getByLabelText("Cultivation", { selector: "textarea" }),
  ).toHaveAccessibleDescription(
    /general cultivation guidance, not measurements or outcomes/i,
  );
});

test("partial profile display and editor preserve multiline plain text", async () => {
  createIdentityThenProfile(() => jsonResponse(botanicalProfile));

  await createSelectedIdentity();

  expect(
    await screen.findByRole("region", { name: "What we know" }),
  ).toHaveTextContent(/small deciduous tree.*known for autumn colour/i);
  expect(screen.queryByLabelText("Description")).not.toBeInTheDocument();
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Edit profile" }));
  expect(screen.getByLabelText("Description")).toHaveValue(
    botanicalProfile.description,
  );
  expect(screen.getByLabelText("Origin & distribution")).toHaveValue("");
  expect(
    screen.queryByText("Origin & distribution", { selector: "h4" }),
  ).not.toBeInTheDocument();
});

test("profile creation uses PUT with CSRF and announces a multiline save", async () => {
  let profileCalls = 0;
  let putRequest: RequestInit | undefined;
  createIdentityThenProfile((init) => {
    profileCalls += 1;
    if (profileCalls === 1)
      return jsonResponse(
        { detail: { code: "botanical_profile_not_found" } },
        404,
      );
    putRequest = init;
    return jsonResponse(
      {
        ...botanicalProfile,
        description: "First paragraph.\n\nSecond paragraph.",
      },
      201,
    );
  });
  const user = await createSelectedIdentity();
  await user.click(await screen.findByRole("button", { name: "Add profile" }));
  const description = await screen.findByLabelText("Description");

  await user.type(
    description,
    "First paragraph.{Enter}{Enter}Second paragraph.",
  );
  await user.click(screen.getByRole("button", { name: "Save profile" }));

  expect(await screen.findByRole("status")).toHaveTextContent(
    "Botanical profile saved.",
  );
  expect(putRequest?.method).toBe("PUT");
  expect(new Headers(putRequest?.headers).get("X-CSRF-Token")).toBe(
    "botanical-csrf",
  );
  if (typeof putRequest?.body !== "string")
    throw new Error("Expected a JSON request body");
  expect(JSON.parse(putRequest.body)).toMatchObject({
    description: "First paragraph.\n\nSecond paragraph.",
    origin_distribution: "",
  });
});

test("clearing one section updates the profile and clearing the final section returns to no profile", async () => {
  let profileCalls = 0;
  createIdentityThenProfile(() => {
    profileCalls += 1;
    if (profileCalls === 1)
      return jsonResponse({
        ...botanicalProfile,
        description: "Description",
        cultivation: null,
        uses: "Ornamental",
      });
    if (profileCalls === 2)
      return jsonResponse({
        ...botanicalProfile,
        description: null,
        cultivation: null,
        uses: "Ornamental",
      });
    return new Response(undefined, { status: 204 });
  });
  const user = await createSelectedIdentity();

  await user.click(await screen.findByRole("button", { name: "Edit profile" }));
  const description = await screen.findByLabelText("Description");
  await user.clear(description);
  await user.click(screen.getByRole("button", { name: "Save profile" }));
  expect(await screen.findByRole("status")).toHaveTextContent(/profile saved/i);
  await user.click(screen.getByRole("button", { name: "Edit profile" }));
  expect(screen.getByLabelText("Uses")).toHaveValue("Ornamental");

  await user.clear(screen.getByLabelText("Uses"));
  await user.click(screen.getByRole("button", { name: "Save profile" }));
  expect(await screen.findByRole("status")).toHaveTextContent(
    /profile cleared/i,
  );
  expect(screen.getByText("No botanical profile yet.")).toBeInTheDocument();
});

test("profile validation and network failures are announced without duplicate saves", async () => {
  let profileCalls = 0;
  createIdentityThenProfile(() => {
    profileCalls += 1;
    if (profileCalls === 1)
      return jsonResponse(
        { detail: { code: "botanical_profile_not_found" } },
        404,
      );
    if (profileCalls === 2)
      return jsonResponse({ detail: { code: "botanical_profile_empty" } }, 422);
    throw new TypeError("network unavailable");
  });
  const user = await createSelectedIdentity();

  await user.click(await screen.findByRole("button", { name: "Add profile" }));
  await user.click(await screen.findByRole("button", { name: "Save profile" }));
  const validation = await within(
    screen.getByRole("region", { name: "What we know" }),
  ).findByRole("alert");
  expect(validation).toHaveTextContent(
    /add profile text or a structured native range/i,
  );
  await waitFor(() => {
    expect(validation).toHaveFocus();
  });
  await user.type(screen.getByLabelText("Warnings"), "Handle carefully.");
  await user.click(screen.getByRole("button", { name: "Save profile" }));
  expect(
    await within(
      screen.getByRole("region", { name: "What we know" }),
    ).findByRole("alert"),
  ).toHaveTextContent(
    /could not save this botanical profile.*check the connection/i,
  );
  expect(profileCalls).toBe(3);
});

test("profile session expiry returns to the shared login boundary", async () => {
  let profileCalls = 0;
  createIdentityThenProfile(() => {
    profileCalls += 1;
    if (profileCalls === 1)
      return jsonResponse(
        { detail: { code: "botanical_profile_not_found" } },
        404,
      );
    return jsonResponse({ detail: "Authentication required" }, 401);
  });
  const user = await createSelectedIdentity();

  await user.click(await screen.findByRole("button", { name: "Add profile" }));
  await user.type(
    await screen.findByLabelText("Description"),
    "Reference text",
  );
  await user.click(screen.getByRole("button", { name: "Save profile" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    /session expired.*sign in again/i,
  );
  expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
});

test("structured native ranges distinguish paths and support add and remove with focus", async () => {
  Object.defineProperties(window, {
    innerWidth: { configurable: true, value: 390 },
    innerHeight: { configurable: true, value: 844 },
  });
  const georgiaUs = {
    ...worldPlace,
    id: "georgia-us",
    name: "Georgia",
    parent_id: worldPlace.id,
    display_path: "World → North America → United States → Georgia",
    place_kind: "custom" as const,
    source_name: null,
    source_version: null,
    source_code_type: null,
    source_code: null,
  };
  const georgiaAsia = {
    ...georgiaUs,
    id: "georgia-asia",
    display_path: "World → Asia → Georgia",
  };
  let ranges: {
    botanical_profile_id: string;
    geographic_place_id: string;
    geographic_place_name: string;
    geographic_place_path: string;
    created_at: string;
  }[] = [];
  let firstAdd = true;
  const mutations: { path: string; init?: RequestInit }[] = [];
  authenticatedThen((path, init) => {
    if (path === "/api/v1/botanical-identities" && init?.method === "POST")
      return jsonResponse(botanicalIdentity, 201);
    if (path === `/api/v1/botanical-identities/${botanicalIdentity.id}/profile`)
      return jsonResponse(
        { detail: { code: "botanical_profile_not_found" } },
        404,
      );
    if (path === "/api/v1/geographic-places")
      return jsonResponse([worldPlace, georgiaUs, georgiaAsia]);
    if (
      path ===
      `/api/v1/botanical-identities/${botanicalIdentity.id}/profile/native-ranges`
    ) {
      if (init?.method === "POST") {
        mutations.push({ path, init });
        if (firstAdd) {
          firstAdd = false;
          return jsonResponse(
            { detail: { code: "botanical_native_range_exists" } },
            409,
          );
        }
        if (typeof init.body !== "string") throw new Error("expected body");
        const placeId = (
          JSON.parse(init.body) as { geographic_place_id: string }
        ).geographic_place_id;
        const place = [georgiaUs, georgiaAsia].find(({ id }) => id === placeId);
        if (!place) throw new Error("place missing");
        const added = {
          botanical_profile_id: botanicalIdentity.id,
          geographic_place_id: place.id,
          geographic_place_name: place.name,
          geographic_place_path: place.display_path,
          created_at: "2026-09-09T12:00:00Z",
        };
        ranges = [...ranges, added];
        return jsonResponse(added, 201);
      }
      return jsonResponse(ranges);
    }
    if (
      path.endsWith("/profile/native-ranges/georgia-us") &&
      init?.method === "DELETE"
    ) {
      mutations.push({ path, init });
      ranges = ranges.filter(
        ({ geographic_place_id }) => geographic_place_id !== "georgia-us",
      );
      return new Response(undefined, { status: 204 });
    }
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await createSelectedIdentity();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(
    screen.getByRole("button", { name: "Edit botanical identity" }),
  );
  const editor = await screen.findByRole("dialog", {
    name: "Edit botanical identity",
  });
  await user.click(
    within(editor).getByRole("button", { name: "Native range" }),
  );
  await within(editor).findByRole("heading", { name: "Native range" });

  expect(
    await screen.findByText("No structured native range recorded."),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Manage native range" }));
  const selector = screen.getByLabelText("Geographic place");
  await user.click(selector);
  expect(
    screen.getByRole("option", {
      name: "Georgia — World → North America → United States → Georgia",
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("option", { name: "Georgia — World → Asia → Georgia" }),
  ).toBeInTheDocument();

  await user.click(
    screen.getByRole("option", {
      name: "Georgia — World → North America → United States → Georgia",
    }),
  );
  await user.click(screen.getByRole("button", { name: "Add place" }));
  await expectInvalidField(selector, /already in this native range/i);
  await user.click(screen.getByRole("button", { name: "Add place" }));
  const remove = await screen.findByRole("button", {
    name: "Remove Georgia from native range",
  });
  expect(remove).toHaveFocus();
  expect(screen.getByText(georgiaUs.display_path)).toBeInTheDocument();
  expect(
    screen.queryByRole("option", {
      name: "Georgia — World → North America → United States → Georgia",
    }),
  ).not.toBeInTheDocument();
  await user.click(remove);
  await waitFor(() => {
    expect(selector).toHaveFocus();
  });
  expect(
    screen.getByText(/was removed from the native range/i),
  ).toBeInTheDocument();
  expect(
    mutations.every(({ init }) => {
      return (
        new Headers(init?.headers).get("X-CSRF-Token") === "botanical-csrf"
      );
    }),
  ).toBe(true);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
    document.documentElement.clientWidth,
  );
});

test("native-range loading failure is explicit and retryable", async () => {
  let failNativeRange = true;
  authenticatedThen((path, init) => {
    if (path === "/api/v1/botanical-identities" && init?.method === "POST")
      return jsonResponse(botanicalIdentity, 201);
    if (path === `/api/v1/botanical-identities/${botanicalIdentity.id}/profile`)
      return jsonResponse(botanicalProfile);
    if (path === "/api/v1/geographic-places") return jsonResponse([worldPlace]);
    if (path.endsWith("/profile/native-ranges")) {
      return failNativeRange
        ? jsonResponse({ detail: "failure" }, 500)
        : jsonResponse([]);
    }
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await createSelectedIdentity();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(
    screen.getByRole("button", { name: "Edit botanical identity" }),
  );
  const editor = await screen.findByRole("dialog", {
    name: "Edit botanical identity",
  });
  await user.click(
    within(editor).getByRole("button", { name: "Native range" }),
  );
  await within(editor).findByRole("heading", { name: "Native range" });
  expect(
    await within(
      screen.getByRole("region", { name: "Native range" }),
    ).findByRole("alert"),
  ).toHaveTextContent(/could not load this native range/i);
  failNativeRange = false;
  await user.click(screen.getByRole("button", { name: "Retry native range" }));
  expect(
    await screen.findByText("No structured native range recorded."),
  ).toBeInTheDocument();
});

test("primary navigation switches accessibly to the empty supplier directory", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/suppliers") return jsonResponse([]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openSuppliers();
  expect(
    within(
      screen.getByRole("navigation", { name: "Primary navigation" }),
    ).getByRole("link", { name: "Suppliers" }),
  ).toHaveAttribute("aria-current", "page");
  expect(
    await screen.findByRole("heading", { name: "Suppliers" }),
  ).toBeInTheDocument();
  expect(
    await screen.findByRole("heading", { name: "No suppliers yet" }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "New supplier" }));
  expect(
    screen.getByLabelText("Name", { selector: "#supplier-name" }),
  ).toHaveFocus();
  expect(
    screen.queryByRole("dialog", { name: "Add supplier" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Add supplier", level: 2 }),
  ).toBeVisible();
  expect(screen.getByLabelText("Name")).toBeRequired();
  expect(screen.getByLabelText("Kind").tagName).toBe("SELECT");
  for (const kind of [
    "Seller",
    "Nursery",
    "Supermarket",
    "Person",
    "Exchange",
    "Other",
  ])
    expect(screen.getByRole("option", { name: kind })).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(
    screen.queryByRole("heading", { name: "Add supplier" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "New supplier" })).toHaveFocus();
  await openSection(user, "Botanical identities");
  expect(
    await screen.findByRole("heading", { name: "Botanical identities" }),
  ).toBeInTheDocument();
});

test("supplier directory loading, failure, and retry controls are explicit", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/suppliers")
      return new Promise<Response>(() => undefined);
    throw new Error(`unexpected request: ${path}`);
  });
  await openSuppliers();
  expect(await screen.findByText("Loading suppliers…")).toBeInTheDocument();
  expect(screen.getByLabelText("Filter suppliers")).toBeDisabled();
  cleanup();
  vi.restoreAllMocks();
  authenticatedThen((path) => {
    if (path === "/api/v1/suppliers")
      return jsonResponse({ detail: "error" }, 500);
    throw new Error(`unexpected request: ${path}`);
  });
  await openSuppliers();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not load the supplier directory/i,
  );
  expect(screen.getByRole("button", { name: "Retry directory" })).toBeEnabled();
});

test("keyboard supplier creation needs only name and kind and sends CSRF", async () => {
  const requests: { path: string; init?: RequestInit }[] = [];
  let suppliers: (typeof supplier)[] = [];
  authenticatedThen((path, init) => {
    requests.push({ path, init });
    if (path === "/api/v1/suppliers" && init?.method === "POST") {
      suppliers = [supplier];
      return jsonResponse(supplier, 201);
    }
    if (path === "/api/v1/suppliers") return jsonResponse(suppliers);
    if (path === `/api/v1/suppliers/${supplier.id}`)
      return jsonResponse(supplierDetail);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openSuppliers();
  const newSupplier = await screen.findByRole("button", {
    name: "New supplier",
  });
  expect(
    screen.queryByRole("heading", { name: "Add supplier" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText("Name", { selector: "#supplier-name" }),
  ).not.toBeInTheDocument();
  await user.click(newSupplier);
  await user.type(await screen.findByLabelText("Name"), "Rare Palm Seeds");
  await user.keyboard("{Enter}");
  const heading = await screen.findByRole("heading", {
    name: "Rare Palm Seeds",
  });
  expect(heading).toBeInTheDocument();
  await waitFor(() => {
    expect(heading).toHaveFocus();
  });
  const create = requests.find(
    ({ path, init }) => path === "/api/v1/suppliers" && init?.method === "POST",
  );
  expect(create?.init?.body).toBe(
    JSON.stringify({ name: "Rare Palm Seeds", kind: "seller" }),
  );
  expect(new Headers(create?.init?.headers).get("X-CSRF-Token")).toBe(
    "botanical-csrf",
  );
  expect(
    screen.queryByRole("heading", { name: "Add supplier" }),
  ).not.toBeInTheDocument();
  expect(window.location.hash).toBe(`#/suppliers/${supplier.id}`);
});

test("supplier filtering, keyboard selection, optional details, editing, and lifecycle work", async () => {
  const nursery = {
    ...supplier,
    id: "01900000-0000-7000-8000-000000000201",
    name: "Local nursery",
    kind: "nursery" as const,
    website: null,
    email: "local@example.com",
    phone: null,
    notes: null,
  };
  let suppliers = [nursery, supplier];
  let detail = supplierDetail;
  authenticatedThen((path, init) => {
    if (path === "/api/v1/suppliers" && !init?.method)
      return jsonResponse(suppliers);
    if (path === `/api/v1/suppliers/${supplier.id}` && init?.method === "PUT") {
      if (typeof init.body !== "string") throw new Error("expected JSON body");
      const body = JSON.parse(init.body) as Record<string, string>;
      suppliers = [
        { ...supplier, ...body, updated_at: "2026-08-30T11:00:00Z" },
        nursery,
      ];
      detail = { ...detail, ...body, updated_at: "2026-08-30T11:00:00Z" };
      return jsonResponse(suppliers[0]);
    }
    if (path === `/api/v1/suppliers/${supplier.id}`)
      return jsonResponse(detail);
    if (path === `/api/v1/suppliers/${supplier.id}/retire`) {
      suppliers = [
        { ...suppliers[0], retired_at: "2026-08-30T12:00:00Z" },
        nursery,
      ];
      detail = { ...detail, retired_at: "2026-08-30T12:00:00Z" };
      return jsonResponse(suppliers[0]);
    }
    if (path === `/api/v1/suppliers/${supplier.id}/reactivate`) {
      suppliers = [{ ...suppliers[0], retired_at: null }, nursery];
      detail = { ...detail, retired_at: null };
      return jsonResponse(suppliers[0]);
    }
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openSuppliers();
  await screen.findByRole("link", { name: "Rare Palm Seeds" });
  const filter = await screen.findByLabelText("Filter suppliers");
  await user.type(filter, "sales@example.com");
  expect(screen.queryByText("Local nursery")).not.toBeInTheDocument();
  const record = screen.getByRole("link", {
    name: /^(?!Create or record for |Open details |Details |Edit ).*Rare Palm Seeds/,
  });
  record.focus();
  await user.keyboard("{Enter}");
  expect(window.location.hash).toBe(`#/suppliers/${supplier.id}`);
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
  expect(
    await screen.findByRole("link", { name: "Visit supplier website" }),
  ).toHaveAttribute("href", supplier.website);
  expect(screen.getByRole("link", { name: supplier.email })).toHaveAttribute(
    "href",
    `mailto:${supplier.email}`,
  );
  expect(
    screen.getAllByText(/International seller\.\s+Ships seasonally\./),
  ).toHaveLength(1);
  await user.click(screen.getByRole("button", { name: "Edit supplier" }));
  const editName = screen.getByLabelText("Name", {
    selector: "#supplier-name",
  });
  await user.clear(editName);
  await user.type(editName, "Rare Palm Seeds Europe");
  await user.click(screen.getByRole("button", { name: "Save supplier" }));
  expect(await screen.findByText(/was updated/i)).toBeInTheDocument();
  await user.click(screen.getByLabelText("Actions"));
  await user.click(screen.getByRole("menuitem", { name: "Retire supplier" }));
  expect(
    await screen.findByText(
      /This supplier is retired.*history remains available/i,
    ),
  ).toBeInTheDocument();
  await user.click(screen.getByLabelText("Actions"));
  await user.click(
    screen.getByRole("menuitem", { name: "Reactivate supplier" }),
  );
  await waitFor(() => {
    expect(
      screen.queryByText(
        /This supplier is retired.*history remains available/i,
      ),
    ).not.toBeInTheDocument();
  });
});

test("Supplier detail edit saves and focuses the updated record heading", async () => {
  let updated = false;
  authenticatedThen((path, init) => {
    if (path === "/api/v1/suppliers" && !init?.method)
      return jsonResponse([
        updated ? { ...supplier, name: "Rare Palm Seeds Europe" } : supplier,
      ]);
    if (path === `/api/v1/suppliers/${supplier.id}` && init?.method === "PUT") {
      if (typeof init.body !== "string") throw new Error("expected JSON body");
      updated = true;
      return jsonResponse({ ...supplier, name: "Rare Palm Seeds Europe" });
    }
    if (path === `/api/v1/suppliers/${supplier.id}`)
      return jsonResponse({
        ...supplierDetail,
        name: updated ? "Rare Palm Seeds Europe" : supplier.name,
      });
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openSuppliers();
  await user.click(
    await screen.findByRole("link", { name: "Rare Palm Seeds" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Edit supplier" }),
  );
  expect(window.location.hash).toBe(`#/suppliers/${supplier.id}?tab=edit`);
  const dialog = await screen.findByRole("dialog", {
    name: "Edit Rare Palm Seeds",
  });
  const name = within(dialog).getByLabelText("Name");
  await user.clear(name);
  await user.type(name, "Rare Palm Seeds Europe");
  await user.click(
    within(dialog).getByRole("button", { name: "Save supplier" }),
  );
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  await waitFor(() => {
    expect(window.location.hash).toBe(`#/suppliers/${supplier.id}`);
  });
  await waitFor(() => {
    expect(
      screen.getByRole("heading", { name: "Rare Palm Seeds Europe" }),
    ).toHaveFocus();
  });
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
});

test("supplier hub links direct material, identity context, counts, dates, and history", async () => {
  const identity = {
    id: "01900000-0000-7000-8000-000000000210",
    display_label: "Clitoria ternatea",
  };
  const detail = {
    ...supplierDetail,
    usage_counts: {
      seed_lots_active: 1,
      seed_lots_total: 2,
      plants_active: 0,
      plants_total: 1,
      plant_groups_active: 1,
      plant_groups_total: 1,
      direct_records_active: 2,
      direct_records_total: 4,
    },
    seed_lots: [
      {
        id: "01900000-0000-7000-8000-000000000211",
        label: "Thai blue seeds",
        botanical_identity: identity,
        lifecycle: "active",
        acquisition_date: { precision: "day", year: 2026, month: 8, day: 30 },
      },
      {
        id: "01900000-0000-7000-8000-000000000212",
        label: null,
        botanical_identity: identity,
        lifecycle: "lost",
        acquisition_date: null,
      },
    ],
    plants: [
      {
        id: "01900000-0000-7000-8000-000000000213",
        label: "Purchased vine",
        botanical_identity: identity,
        lifecycle: "transferred",
        collection_entry_date: { precision: "year", year: 2025 },
      },
    ],
    plant_groups: [
      {
        id: "01900000-0000-7000-8000-000000000214",
        label: "Blue group",
        botanical_identity: identity,
        lifecycle: "active",
        collection_entry_date: { precision: "month", year: 2026, month: 7 },
      },
    ],
    recent_acquisitions: [
      {
        record_type: "seed_lot",
        id: "01900000-0000-7000-8000-000000000211",
        label: "Thai blue seeds",
        botanical_identity: identity,
        lifecycle: "active",
        acquired_on: { precision: "day", year: 2026, month: 8, day: 30 },
      },
      {
        record_type: "plant_group",
        id: "01900000-0000-7000-8000-000000000214",
        label: "Blue group",
        botanical_identity: identity,
        lifecycle: "active",
        acquired_on: { precision: "month", year: 2026, month: 7 },
      },
    ],
  };
  authenticatedThen((path) => {
    if (path === "/api/v1/suppliers")
      return jsonResponse([{ ...supplier, usage_counts: detail.usage_counts }]);
    if (path === `/api/v1/suppliers/${supplier.id}`)
      return jsonResponse(detail);
    throw new Error(`unexpected request: ${path}`);
  });
  window.history.replaceState(null, "", `#/suppliers/${supplier.id}`);
  const user = userEvent.setup();
  render(<App />);

  expect(
    await screen.findByRole("heading", { name: supplier.name }),
  ).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Summary" })).toHaveTextContent(
    "4Direct items",
  );
  expect(
    screen.getByRole("heading", { name: "Recent acquisitions" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Thai blue seeds" })).toHaveAttribute(
    "href",
    "#/seeds/01900000-0000-7000-8000-000000000211",
  );
  expect(screen.queryByText(/Date not recorded/i)).not.toBeInTheDocument();

  await user.click(screen.getByRole("tab", { name: "Linked material (4)" }));
  expect(
    screen.getByRole("heading", { name: "Seed lots (2)" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Plants (2)" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Purchased vine" })).toHaveAttribute(
    "href",
    "#/plants/01900000-0000-7000-8000-000000000213",
  );
  expect(
    screen.getByText(/collection entry 2025 · transferred/i),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/acquired Date not recorded · lost/i),
  ).toBeInTheDocument();
  expect(
    screen.getAllByRole("link", { name: "Clitoria ternatea" }).length,
  ).toBeGreaterThan(1);
});

test("supplier validation, forbidden saves, and session expiry are explicit", async () => {
  let status = 422;
  authenticatedThen((path, init) => {
    if (path === "/api/v1/suppliers" && init?.method === "POST") {
      if (status === 422)
        return jsonResponse(
          {
            detail: [
              {
                loc: ["body", "website"],
                msg: "Value error, Website must be an HTTP or HTTPS URL",
                type: "value_error",
                input: "bad",
              },
            ],
          },
          422,
        );
      if (status === 403)
        return jsonResponse({ detail: "Request forbidden" }, 403);
      return jsonResponse({ detail: "Authentication required" }, 401);
    }
    if (path === "/api/v1/suppliers") return jsonResponse([]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openSuppliers();
  await user.click(await screen.findByRole("button", { name: "New supplier" }));
  await user.type(await screen.findByLabelText("Name"), "Source");
  await user.click(screen.getByRole("button", { name: "Add supplier" }));
  await expectInvalidField(
    screen.getByLabelText("Website"),
    "Website must be an HTTP or HTTPS URL",
  );
  expect(screen.getByLabelText("Name")).toHaveValue("Source");
  expect(
    screen.getByRole("heading", { name: "Add supplier", level: 2 }),
  ).toBeVisible();
  status = 403;
  await user.click(screen.getByRole("button", { name: "Add supplier" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not authorize/i,
  );
  status = 401;
  await user.click(screen.getByRole("button", { name: "Add supplier" }));
  expect(
    await screen.findByRole("button", { name: "Sign in" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(/session expired/i);
});

test("primary navigation opens an empty accessible location directory", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/locations") return jsonResponse([]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  expect(
    within(
      screen.getByRole("navigation", { name: "Primary navigation" }),
    ).getByRole("link", { name: "Locations" }),
  ).toHaveAttribute("aria-current", "page");
  expect(
    await screen.findByRole("heading", { name: "Locations" }),
  ).toBeInTheDocument();
  expect(await screen.findByText("No locations yet.")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "New location" }));
  expect(
    screen.getByLabelText("Name", { selector: "#new-location-name" }),
  ).toHaveFocus();
  expect(screen.getByLabelText("Name")).toBeRequired();
  expect(screen.getByLabelText("Parent location")).toHaveAttribute(
    "placeholder",
    "No parent (root location)",
  );
  const newLocation = screen.getByRole("button", { name: "New location" });
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(
    screen.queryByRole("dialog", { name: "New location" }),
  ).not.toBeInTheDocument();
  expect(newLocation).toHaveFocus();

  // A click outside closes an untouched form and asks about a changed one.
  const outside = { clientX: -10, clientY: -10 };
  const dialog = () => screen.getByRole("dialog", { name: "New location" });
  await user.click(newLocation);
  fireEvent.click(dialog(), outside);
  expect(
    screen.queryByRole("dialog", { name: "New location" }),
  ).not.toBeInTheDocument();
  await user.click(newLocation);
  await user.type(screen.getByLabelText("Name"), "Shed");
  fireEvent.click(dialog(), outside);
  await answerDiscard(user, "keep");
  expect(screen.getByLabelText("Name")).toHaveValue("Shed");
});

test("location hierarchy renders paths and supports keyboard selection", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/locations")
      return jsonResponse([houseLocation, cabinetLocation, drawerLocation]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  // The hierarchy renders once the locations request resolves; wait for it rather
  // than relying on an earlier test having loaded the lazy section chunk already.
  expect(
    await screen.findByRole("list", { name: "Location hierarchy" }),
  ).toHaveAttribute("tabindex", "0");
  expect(
    screen.queryByRole("button", { name: /Seed cabinet/ }),
  ).not.toBeInTheDocument();
  const expandHouse = await screen.findByRole("button", {
    name: "Expand House",
  });
  expect(expandHouse.querySelector("svg")).toHaveAttribute(
    "data-icon",
    "chevron-down",
  );
  expect(expandHouse).toHaveAttribute("aria-expanded", "false");
  await user.click(await screen.findByRole("button", { name: "Expand House" }));
  await user.click(screen.getByRole("button", { name: "Expand Seed cabinet" }));
  const drawer = await screen.findByRole("link", {
    name: /^Drawer A/i,
  });
  drawer.focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("heading", { name: "Drawer A" });
  expect(
    screen.queryByRole("list", { name: "Location hierarchy" }),
  ).not.toBeInTheDocument();
  expect(window.location.hash).toBe(`#/locations/${drawerLocation.id}`);
  expect(
    await screen.findByRole("heading", { name: "Drawer A" }),
  ).toBeInTheDocument();
  expect(
    screen.getAllByText("House → Seed cabinet → Drawer A")[0],
  ).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Details" })).toHaveTextContent(
    "Seed lots",
  );
  await user.click(screen.getByRole("tab", { name: "Contents" }));
  expect(
    screen
      .getAllByRole("link", { name: "Plants" })
      .some((link) => link.getAttribute("href") === "#/plants"),
  ).toBe(true);
  expect(screen.getAllByText("2 total (1 active)")).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("button", { name: "Edit location" }));
  const parent = screen.getByRole("combobox", { name: "Parent location" });
  await user.clear(parent);
  const parentOptions = screen.getByRole("listbox");
  expect(
    within(parentOptions).queryByRole("option", { name: /Drawer A/ }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: "House" }));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "discard");
  await user.click(
    within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole(
      "link",
      { name: "Locations" },
    ),
  );
  await user.click(await screen.findByRole("link", { name: /^House/i }));
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("button", { name: "Edit location" }));
  const rootParent = screen.getByRole("combobox", { name: "Parent location" });
  await user.clear(rootParent);
  expect(
    within(screen.getByRole("listbox"))
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["No parent (root location)"]);
});

test("location search keeps ancestors and scope filtering uses explicit scopes", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/locations")
      return jsonResponse([
        houseLocation,
        { ...cabinetLocation, usage_scopes: ["plants"] },
        { ...drawerLocation, usage_scopes: ["seed_lots"] },
      ]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  await screen.findByRole("link", { name: /^House/i });
  await user.type(
    screen.getByRole("searchbox", { name: "Search locations" }),
    "Drawer A",
  );
  expect(screen.getByRole("link", { name: /^House/i })).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: /^Seed cabinet/i }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /^Drawer A/i })).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Collapse Seed cabinet" }),
  );
  expect(
    screen.queryByRole("link", { name: /^Drawer A/i }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Expand Seed cabinet" }),
  ).toHaveAttribute("aria-expanded", "false");
  await user.click(screen.getByRole("button", { name: "Expand Seed cabinet" }));
  expect(screen.getByRole("link", { name: /^Drawer A/i })).toBeInTheDocument();
  await user.clear(screen.getByRole("searchbox", { name: "Search locations" }));
  await selectDirectoryFilter(user, "Usage scope", "plants");
  expect(
    screen.getByRole("link", { name: /^Seed cabinet/i }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: /^Drawer A/i }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Collapse House" }));
  expect(
    screen.queryByRole("link", { name: /^Seed cabinet/i }),
  ).not.toBeInTheDocument();
  await selectDirectoryFilter(user, "Usage scope", "seed_lots");
  expect(screen.getByRole("link", { name: /^Drawer A/i })).toBeInTheDocument();
});

test("Location detail deep links stay synchronized with hash navigation", async () => {
  window.history.replaceState(null, "", `#/locations/${drawerLocation.id}`);
  authenticatedThen((path) => {
    if (path === "/api/v1/locations")
      return jsonResponse([houseLocation, cabinetLocation, drawerLocation]);
    throw new Error(`unexpected request: ${path}`);
  });
  render(<App />);

  expect(
    await screen.findByRole("heading", { name: "Drawer A" }),
  ).toBeInTheDocument();

  window.history.pushState(null, "", `#/locations/${houseLocation.id}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  expect(
    await screen.findByRole("heading", { name: "House" }),
  ).toBeInTheDocument();

  window.history.pushState(null, "", "#/locations/missing-location");
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  // UX-30: the shared not-found state, focused after the navigation.
  const missing = await screen.findByRole("heading", {
    level: 1,
    name: "Location not found",
  });
  expect(
    screen.getByText("This location no longer exists or was deleted."),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Back to Locations" }),
  ).toHaveAttribute("href", "#/locations");
  await waitFor(() => {
    expect(missing).toHaveFocus();
  });
});

test("Botanical identity detail deep links stay synchronized with hash navigation", async () => {
  const secondIdentity = {
    ...botanicalIdentity,
    id: "01900000-0000-7000-8000-000000000098",
    scientific_name: "Acer rubrum",
    cultivar_name: null,
    display_label: "Acer rubrum",
  };
  window.history.replaceState(null, "", `#/identities/${botanicalIdentity.id}`);
  authenticatedDirectoryThen((path) => {
    if (path === "/api/v1/botanical-identities")
      return jsonResponse([botanicalIdentity, secondIdentity]);
    if (
      path === `/api/v1/botanical-identities/${botanicalIdentity.id}/usage` ||
      path === `/api/v1/botanical-identities/${secondIdentity.id}/usage`
    )
      return jsonResponse({
        identity_id: botanicalIdentity.id,
        can_delete: true,
        can_delete_if_cover_removed: false,
        can_merge: true,
        merged_into: null,
        groups: [],
        merge_candidates: [],
      });
    if (
      path === `/api/v1/botanical-identities/${botanicalIdentity.id}/collection`
    )
      return jsonResponse({
        identity: botanicalIdentity,
        seed_lots: [],
        sowings: [],
        plants: [],
        plant_groups: [],
        harvests: [],
        events: [],
      });
    if (path === `/api/v1/botanical-identities/${secondIdentity.id}/collection`)
      return jsonResponse({
        identity: secondIdentity,
        seed_lots: [],
        sowings: [],
        plants: [],
        plant_groups: [],
        harvests: [],
        events: [],
      });
    if (path === `/api/v1/botanical-identities/${secondIdentity.id}/profile`)
      return jsonResponse(
        { detail: { code: "botanical_profile_not_found" } },
        404,
      );
    if (
      path ===
      `/api/v1/botanical-identities/${secondIdentity.id}/external-taxon-link`
    )
      return jsonResponse(
        { detail: { code: "external_taxon_link_not_found" } },
        404,
      );
    throw new Error(`unexpected request: ${path}`);
  });
  render(<App />);

  expect(
    await screen.findByRole("heading", {
      name: botanicalIdentity.display_label,
    }),
  ).toBeInTheDocument();

  window.history.pushState(
    null,
    "",
    `#/identities/${secondIdentity.id}?tab=reference`,
  );
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  expect(
    await screen.findByRole("heading", { name: secondIdentity.display_label }),
  ).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Reference" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("location creation supports roots and the selected create-child shortcut", async () => {
  const requests: { path: string; init?: RequestInit }[] = [];
  let locations: (typeof houseLocation)[] = [];
  authenticatedThen((path, init) => {
    requests.push({ path, init });
    if (path === "/api/v1/locations" && init?.method === "POST") {
      if (typeof init.body !== "string") throw new Error("expected JSON body");
      const body = JSON.parse(init.body) as {
        name: string;
        parent_id?: string;
      };
      const created = body.parent_id
        ? {
            ...cabinetLocation,
            name: body.name,
            parent_id: body.parent_id,
            display_path: `House → ${body.name}`,
          }
        : { ...houseLocation, name: body.name, display_path: body.name };
      locations = [...locations, created];
      return jsonResponse(created, 201);
    }
    if (path === "/api/v1/locations") return jsonResponse(locations);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  await user.click(await screen.findByRole("button", { name: "New location" }));
  const scopesGroup = screen.getByRole("group", { name: "Used for" });
  expect(scopesGroup).toHaveAccessibleDescription(/Choose at least one/);
  expect(scopesGroup.querySelector(".required-mark")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  for (const checkbox of within(scopesGroup).getAllByRole("checkbox")) {
    expect(checkbox).not.toBeRequired();
  }
  await user.type(await screen.findByLabelText("Name"), "House{Enter}");
  expect(
    await screen.findByRole("heading", { name: "House" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("list", { name: "Location hierarchy" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Create child" }));
  expect(
    screen.getByLabelText("Parent location", {
      selector: "#new-location-parent",
    }),
  ).toHaveValue(houseLocation.display_path);
  await user.type(
    screen.getByLabelText("Name", { selector: "#new-location-name" }),
    "Seed cabinet{Enter}",
  );
  expect(
    await screen.findByRole("heading", { name: "Seed cabinet" }),
  ).toBeInTheDocument();
  const posts = requests.filter(({ init }) => init?.method === "POST");
  expect(posts).toHaveLength(2);
  const scopes = [
    "plants",
    "sowings",
    "seed_lots",
    "harvest_inventory",
    "vegetative_lots",
    "propagation_attempts",
  ];
  expect(posts[0]?.init?.body).toBe(
    JSON.stringify({ name: "House", usage_scopes: scopes }),
  );
  expect(posts[1]?.init?.body).toBe(
    JSON.stringify({
      name: "Seed cabinet",
      parent_id: houseLocation.id,
      usage_scopes: scopes,
    }),
  );
  expect(new Headers(posts[1]?.init?.headers).get("X-CSRF-Token")).toBe(
    "botanical-csrf",
  );
});

test("location rename reparent retire and reactivate use hierarchy-aware controls", async () => {
  const garden = {
    ...houseLocation,
    id: "01900000-0000-7000-8000-000000000303",
    name: "Garden",
    display_path: "Garden",
  };
  const cabinetForEdit = {
    ...cabinetLocation,
    usage: {
      ...cabinetLocation.usage,
      sowings: { active: 0, total: 0 },
    },
  };
  let updateBody: Record<string, unknown> | undefined;
  let locations: LocationResponse[] = [
    garden,
    houseLocation,
    cabinetForEdit,
    drawerLocation,
  ];
  authenticatedThen((path, init) => {
    if (path === "/api/v1/locations" && !init?.method)
      return jsonResponse(locations);
    if (
      path === `/api/v1/locations/${cabinetLocation.id}` &&
      init?.method === "PUT"
    ) {
      if (typeof init.body !== "string") throw new Error("expected JSON body");
      updateBody = JSON.parse(init.body) as Record<string, unknown>;
      locations = locations.map((item) =>
        item.id === cabinetLocation.id
          ? {
              ...item,
              name: "Seed cupboard",
              parent_id: garden.id,
              display_path: "Garden → Seed cupboard",
              usage_scopes: [
                "plants",
                "seed_lots",
              ] as LocationResponse["usage_scopes"],
              updated_at: "2026-08-30T11:00:00Z",
            }
          : item,
      );
      return jsonResponse(
        locations.find(({ id }) => id === cabinetLocation.id),
      );
    }
    if (path === `/api/v1/locations/${cabinetLocation.id}/retire`) {
      locations = locations.map((item) =>
        item.id === cabinetLocation.id
          ? { ...item, retired_at: "2026-08-30T12:00:00Z" }
          : item,
      );
      return jsonResponse(
        locations.find(({ id }) => id === cabinetLocation.id),
      );
    }
    if (path === `/api/v1/locations/${cabinetLocation.id}/reactivate`) {
      locations = locations.map((item) =>
        item.id === cabinetLocation.id ? { ...item, retired_at: null } : item,
      );
      return jsonResponse(
        locations.find(({ id }) => id === cabinetLocation.id),
      );
    }
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  await user.click(await screen.findByRole("button", { name: "Expand House" }));
  await user.click(await screen.findByRole("link", { name: /^Seed cabinet/i }));
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("button", { name: "Edit location" }));
  const name = screen.getByLabelText("Name", {
    selector: "#edit-location-name",
  });
  await user.clear(name);
  await user.type(name, "Seed cupboard");
  const parentPicker = screen.getByRole("combobox", {
    name: "Parent location",
  });
  await user.clear(parentPicker);
  await user.type(parentPicker, "Garden");
  await user.click(screen.getByRole("option", { name: "Garden" }));
  await user.click(screen.getByRole("checkbox", { name: "Sowings" }));
  await user.click(screen.getByRole("button", { name: "Save location" }));
  expect(
    await screen.findByText(/Garden → Seed cupboard was updated/),
  ).toBeInTheDocument();
  expect(updateBody).toMatchObject({
    name: "Seed cupboard",
    parent_id: garden.id,
    usage_scopes: ["plants", "seed_lots"],
  });
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Retire location" }));
  expect(
    await screen.findByText(/remains available for historical items/i),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(
    screen.getByRole("menuitem", { name: "Reactivate location" }),
  );
  await waitFor(() => {
    expect(
      screen.queryByText(/remains available for historical items/i),
    ).not.toBeInTheDocument();
  });
});

test("location deletion confirms safe leaves and explains blocked parents", async () => {
  const garden = {
    ...houseLocation,
    id: "01900000-0000-7000-8000-000000000303",
    name: "Garden",
    display_path: "Garden",
    usage: {
      plants: { active: 0, total: 0 },
      sowings: { active: 0, total: 0 },
      seed_lots: { active: 0, total: 0 },
    },
  };
  let locations = [garden, houseLocation, cabinetLocation];
  authenticatedThen((path, init) => {
    if (path === "/api/v1/locations" && !init?.method)
      return jsonResponse(locations);
    if (
      path === `/api/v1/locations/${houseLocation.id}` &&
      init?.method === "DELETE"
    )
      return jsonResponse(
        {
          detail: {
            code: "location_has_children",
            message: "Move or delete child Locations first",
          },
        },
        409,
      );
    if (
      path === `/api/v1/locations/${garden.id}` &&
      init?.method === "DELETE"
    ) {
      locations = locations.filter(({ id }) => id !== garden.id);
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  await user.click(await screen.findByRole("link", { name: /^House/i }));
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Delete location" }));
  const blockedDialog = screen.getByRole("dialog", { name: "Delete location" });
  await user.click(
    within(blockedDialog).getByRole("button", { name: "Delete location" }),
  );
  expect(await within(blockedDialog).findByRole("alert")).toHaveTextContent(
    /move or delete child locations/i,
  );
  await user.click(
    within(blockedDialog).getByRole("button", { name: "Cancel" }),
  );

  await user.click(
    within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole(
      "link",
      { name: "Locations" },
    ),
  );
  await user.click(await screen.findByRole("link", { name: /^Garden/i }));
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Delete location" }));
  const confirmDialog = screen.getByRole("dialog", { name: "Delete location" });
  await user.click(
    within(confirmDialog).getByRole("button", { name: "Delete location" }),
  );
  expect(await screen.findByText(/Garden was deleted/)).toBeInTheDocument();
  await openSection(user, "Locations");
  expect(
    screen.queryByRole("link", { name: /^Garden/i }),
  ).not.toBeInTheDocument();
});

test("location loading failures hierarchy conflicts authorization and expiry are explicit", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/locations")
      return new Promise<Response>(() => undefined);
    throw new Error(`unexpected request: ${path}`);
  });
  await openLocations();
  expect(await screen.findByText("Loading locations…")).toBeInTheDocument();
  cleanup();
  vi.restoreAllMocks();

  let status = 500;
  authenticatedThen((path, init) => {
    if (path === "/api/v1/locations" && init?.method === "POST") {
      if (status === 409)
        return jsonResponse(
          { detail: { code: "location_cycle", message: "Cycle" } },
          409,
        );
      if (status === 403)
        return jsonResponse({ detail: "Request forbidden" }, 403);
      return jsonResponse({ detail: "Authentication required" }, 401);
    }
    if (path === "/api/v1/locations") {
      if (status === 500) return jsonResponse({ detail: "error" }, 500);
      return jsonResponse([]);
    }
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not load the location directory/i,
  );
  status = 409;
  await user.click(screen.getByRole("button", { name: "Retry directory" }));
  await user.click(await screen.findByRole("button", { name: "New location" }));
  await user.type(await screen.findByLabelText("Name"), "Shelf");
  await user.click(screen.getByRole("button", { name: "Create location" }));
  await expectInvalidField(
    screen.getByRole("combobox", { name: "Parent location" }),
    /hierarchy cycle/i,
  );
  expect(screen.getByLabelText("Name")).toHaveValue("Shelf");
  expect(screen.getByRole("button", { name: "New location" })).toHaveAttribute(
    "aria-haspopup",
    "dialog",
  );
  status = 403;
  await user.click(screen.getByRole("button", { name: "Create location" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not authorize/i,
  );
  status = 401;
  await user.click(screen.getByRole("button", { name: "Create location" }));
  expect(
    await screen.findByRole("button", { name: "Sign in" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(/session expired/i);
});

test("Geography navigation loads, filters, and selects broad and country canonical nodes", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/geographic-places")
      return jsonResponse([
        worldPlace,
        southAmericaPlace,
        brazilPlace,
        thailandPlace,
      ]);
    if (path === "/api/v1/provenance-sites") return jsonResponse([]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openGeography();
  expect(
    within(
      screen.getByRole("navigation", { name: "Primary navigation" }),
    ).getByRole("link", { name: "Geography" }),
  ).toHaveAttribute("aria-current", "page");
  expect(
    await screen.findByRole("heading", { name: "Places", level: 1 }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("navigation", { name: "Geography views" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("navigation", { name: "Breadcrumb" }),
  ).toHaveTextContent("Places");
  expect(
    screen.getByRole("button", { name: "Collapse World" }),
  ).toHaveAttribute("aria-expanded", "true");
  expect(
    screen.getByRole("button", { name: "Expand South America" }),
  ).toHaveAttribute("aria-expanded", "false");
  await user.click(screen.getByRole("button", { name: "Collapse World" }));
  act(() => {
    window.location.hash = "#/geography/sites";
  });
  await screen.findByRole("searchbox", { name: "Search provenance sites" });
  expect(
    screen.getByRole("navigation", { name: "Breadcrumb" }),
  ).toHaveTextContent("Provenance sites");
  expect(screen.getByLabelText("Search provenance sites")).toBeInTheDocument();
  // Without any site the message takes the place of the map, also in the phone's pane.
  expect(
    await screen.findByText("No provenance sites recorded."),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Map & evidence", pressed: true }),
  ).toBeInTheDocument();
  act(() => {
    window.location.hash = "#/geography/places";
  });
  await screen.findByRole("button", { name: "Expand World" });
  expect(screen.getByRole("button", { name: "Expand World" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await user.click(screen.getByRole("button", { name: "New local place" }));
  expect(
    screen.getByLabelText("Name", {
      selector: "#new-geographic-place-name",
    }),
  ).toHaveFocus();
  const newPlace = screen.getByRole("button", {
    name: "New local place",
  });
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(
    screen.queryByRole("dialog", { name: "New local place" }),
  ).not.toBeInTheDocument();
  expect(newPlace).toHaveFocus();
  const filter = screen.getByLabelText("Search places");
  await user.type(filter, "Brazil");
  const brazil = screen.getByRole("link", {
    name: /Brazil.*World.*South America.*Brazil/i,
  });
  brazil.focus();
  await user.keyboard("{Enter}");
  await screen.findByRole("heading", { name: "Brazil" });
  expect(window.location.hash).toContain(`place=${brazilPlace.id}`);
  expect(screen.getByText(brazilPlace.display_path)).toBeVisible();
  expect(screen.getByText(/Canonical CLDR place/)).toBeInTheDocument();
  expect(
    screen.getByLabelText("Linked here and in the places beneath"),
  ).toHaveTextContent("Native ranges");
  expect(
    screen.queryByRole("heading", { name: "Edit local place" }),
  ).not.toBeInTheDocument();
  await browserBack();
  await user.clear(screen.getByLabelText("Search places"));
  await user.type(screen.getByLabelText("Search places"), "South America");
  await user.click(screen.getByRole("link", { name: /South America.*World/i }));
  expect(
    screen.getByRole("heading", { name: "South America" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "South America" }),
  ).toBeInTheDocument();
});

test("local geography creation supports Thailand to Chiang Mai to Doi Suthep and custom editing", async () => {
  const requests: { path: string; init?: RequestInit }[] = [];
  let places: GeographicPlaceResponse[] = [worldPlace, thailandPlace];
  authenticatedThen((path, init) => {
    requests.push({ path, init });
    if (path === "/api/v1/geographic-places" && init?.method === "POST") {
      if (typeof init.body !== "string") throw new Error("expected JSON body");
      const body = JSON.parse(init.body) as { name: string; parent_id: string };
      const parent = places.find(({ id }) => id === body.parent_id);
      if (!parent) throw new Error("parent missing");
      const created = {
        ...worldPlace,
        id:
          body.name === "Chiang Mai" ? "local-chiang-mai" : "local-doi-suthep",
        name: body.name,
        parent_id: body.parent_id,
        display_path: `${parent.display_path} → ${body.name}`,
        place_kind: "custom" as const,
        source_name: null,
        source_version: null,
        source_code_type: null,
        source_code: null,
      };
      places = [...places, created];
      return jsonResponse(created, 201);
    }
    if (
      path === "/api/v1/geographic-places/local-chiang-mai" &&
      init?.method === "PUT"
    ) {
      places = places.map((place) =>
        place.id === "local-chiang-mai"
          ? {
              ...place,
              name: "Chiang Mai Province",
              parent_id: worldPlace.id,
              display_path: "World → Chiang Mai Province",
              updated_at: "2026-08-30T12:00:00Z",
            }
          : place,
      );
      return jsonResponse(places.find(({ id }) => id === "local-chiang-mai"));
    }
    if (
      path === "/api/v1/geographic-places/local-chiang-mai/retire" &&
      init?.method === "POST"
    ) {
      places = places.map((place) =>
        place.id === "local-chiang-mai"
          ? { ...place, retired_at: "2026-08-30T12:05:00Z" }
          : place,
      );
      return jsonResponse(places.find(({ id }) => id === "local-chiang-mai"));
    }
    if (
      path === "/api/v1/geographic-places/local-chiang-mai/reactivate" &&
      init?.method === "POST"
    ) {
      places = places.map((place) =>
        place.id === "local-chiang-mai"
          ? { ...place, retired_at: null }
          : place,
      );
      return jsonResponse(places.find(({ id }) => id === "local-chiang-mai"));
    }
    if (path === "/api/v1/geographic-places") return jsonResponse(places);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openGeography();
  await user.type(await screen.findByLabelText("Search places"), "Thailand");
  expect(
    screen.getByRole("button", { name: "New local place" }),
  ).toHaveAttribute("aria-haspopup", "dialog");
  await user.click(screen.getByRole("link", { name: /Thailand.*World/i }));
  await user.click(screen.getByRole("button", { name: "Create local child" }));
  await user.type(
    screen.getByLabelText("Name", {
      selector: "#new-geographic-place-name",
    }),
    "Chiang Mai{Enter}",
  );
  expect(
    await screen.findByRole("heading", { name: "Chiang Mai" }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Create local child" }));
  await user.type(
    screen.getByLabelText("Name", {
      selector: "#new-geographic-place-name",
    }),
    "Doi Suthep{Enter}",
  );
  expect(
    await screen.findByRole("heading", { name: "Doi Suthep" }),
  ).toBeVisible();
  expect(window.location.hash).toContain("place=local-doi-suthep");
  await user.click(screen.getByRole("link", { name: "Places" }));
  await screen.findByRole("region", { name: "Geography directory" });
  await screen.findByLabelText("Search places");
  await user.clear(screen.getByLabelText("Search places"));
  await user.type(screen.getByLabelText("Search places"), "Chiang Mai");
  await user.click(
    await screen.findByRole("link", { name: /Chiang Mai.*Local/i }),
  );
  await user.click(
    screen.getByRole("button", { name: "Edit geographic place" }),
  );
  const editName = screen.getByLabelText("Name", {
    selector: "#edit-geographic-place-name",
  });
  await user.clear(editName);
  await user.type(editName, "Chiang Mai Province");
  await pickReference(
    user,
    screen.getByLabelText("Parent geographic place", {
      selector: "#edit-geographic-place-parent",
    }),
    worldPlace.display_path,
  );
  await user.click(screen.getByRole("button", { name: "Save local place" }));
  expect(
    await screen.findByText(/World → Chiang Mai Province was updated/i),
  ).toBeInTheDocument();
  await user.click(screen.getByLabelText("Actions"));
  await user.click(
    screen.getByRole("menuitem", { name: "Retire local place" }),
  );
  expect(
    await screen.findByText(/retained for historical provenance/i),
  ).toBeInTheDocument();
  await user.click(screen.getByLabelText("Actions"));
  await user.click(
    screen.getByRole("menuitem", { name: "Reactivate local place" }),
  );
  await waitFor(() => {
    expect(
      screen.queryByText(/retained for historical provenance/i),
    ).not.toBeInTheDocument();
  });
  const post = requests.find(({ init }) => init?.method === "POST");
  expect(new Headers(post?.init?.headers).get("X-CSRF-Token")).toBe(
    "botanical-csrf",
  );
});

test("geography loading, failure, validation, authorization, and session expiry are explicit", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/geographic-places")
      return new Promise<Response>(() => undefined);
    throw new Error(`unexpected request: ${path}`);
  });
  await openGeography();
  expect(await screen.findByText("Loading geography…")).toBeInTheDocument();
  cleanup();
  vi.restoreAllMocks();

  let status = 500;
  authenticatedThen((path, init) => {
    if (path === "/api/v1/geographic-places" && init?.method === "POST") {
      if (status === 422)
        return jsonResponse(
          {
            detail: [
              {
                loc: ["body", "name"],
                msg: "Value error, Name must not be blank",
                type: "value_error",
                input: " ",
              },
            ],
          },
          422,
        );
      if (status === 403)
        return jsonResponse({ detail: "Request forbidden" }, 403);
      return jsonResponse({ detail: "Authentication required" }, 401);
    }
    if (path === "/api/v1/geographic-places") {
      if (status === 500) return jsonResponse({ detail: "error" }, 500);
      return jsonResponse([worldPlace]);
    }
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openGeography();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not load the geography directory/i,
  );
  status = 422;
  await user.click(screen.getByRole("button", { name: "Retry directory" }));
  await user.click(
    await screen.findByRole("button", { name: "New local place" }),
  );
  await pickReference(
    user,
    await screen.findByLabelText("Parent geographic place"),
    worldPlace.display_path,
  );
  await user.type(screen.getByLabelText("Name"), " {Enter}");
  await expectInvalidField(screen.getByLabelText("Name"), "Enter a value.");
  expect(
    screen.getByRole("button", { name: "New local place" }),
  ).toHaveAttribute("aria-haspopup", "dialog");
  expect(screen.getByLabelText("Name")).toHaveValue(" ");
  status = 403;
  await user.type(screen.getByLabelText("Name"), "Local{Enter}");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not authorize/i,
  );
  status = 401;
  await user.type(screen.getByLabelText("Name"), "{Enter}");
  expect(
    await screen.findByRole("button", { name: "Sign in" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent(/session expired/i);
});

test("UX-005 create and edit dialogs remain open under the production StrictMode root", async () => {
  const localPlace = {
    ...worldPlace,
    id: "local-garden-place",
    name: "Garden hill",
    parent_id: worldPlace.id,
    display_path: "World → Garden hill",
    place_kind: "custom" as const,
    place_type: "locality" as const,
    source_name: null,
    source_version: null,
    source_code_type: null,
    source_code: null,
  };
  authenticatedThen((path) => {
    if (path === "/api/v1/locations") return jsonResponse([houseLocation]);
    if (path === "/api/v1/suppliers") return jsonResponse([supplier]);
    if (path === `/api/v1/suppliers/${supplier.id}`)
      return jsonResponse(supplierDetail);
    if (path === "/api/v1/geographic-places")
      return jsonResponse([worldPlace, localPlace]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = userEvent.setup();
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

  await openSection(user, "Locations");
  const newLocation = await screen.findByRole("button", {
    name: "New location",
  });
  await user.click(newLocation);
  await user.keyboard("{Tab}");
  expect(
    screen.getByRole("dialog", { name: "New location" }),
  ).toBeInTheDocument();
  expect(
    screen.getByLabelText("Name", { selector: "#new-location-name" }),
  ).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("dialog", { name: "New location" }),
  ).not.toBeInTheDocument();
  expect(newLocation).toHaveFocus();
  await user.click(await screen.findByRole("link", { name: /^House/i }));
  const editLocation = await screen.findByRole("button", {
    name: "Edit location",
  });
  await user.click(editLocation);
  await user.keyboard("{Tab}");
  expect(
    screen.getByRole("dialog", { name: "Edit location" }),
  ).toBeInTheDocument();
  await user.keyboard("{ArrowDown}");
  await user.keyboard("{Escape}");
  expect(
    screen.getByRole("combobox", { name: "Parent location" }),
  ).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("dialog", { name: "Edit location" })).toBeVisible();
  await user.keyboard("{Escape}");
  expect(editLocation).toHaveFocus();

  await openSection(user, "Suppliers");
  const newSupplier = await screen.findByRole("button", {
    name: "New supplier",
  });
  await user.click(newSupplier);
  expect(
    screen.getByRole("heading", { name: "Add supplier", level: 2 }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "New supplier" })).toHaveFocus();
  });
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Open details |Details |Edit ).*Rare Palm Seeds/,
    }),
  );
  const editSupplier = await screen.findByRole("button", {
    name: "Edit supplier",
  });
  await user.click(editSupplier);
  await user.keyboard("{Tab}");
  expect(
    screen.getByRole("dialog", { name: "Edit Rare Palm Seeds" }),
  ).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(editSupplier).toHaveFocus();

  await openSection(user, "Geography");
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await user.click(await screen.findByRole("link", { name: "Places" }));
  const newPlace = await screen.findByRole("button", {
    name: "New local place",
  });
  await user.click(newPlace);
  await user.keyboard("{Tab}");
  expect(
    screen.getByRole("dialog", { name: "New local place" }),
  ).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(newPlace).toHaveFocus();
  await user.type(screen.getByLabelText("Search places"), "Garden hill");
  await user.click(screen.getByRole("link", { name: /Garden hill.*World/i }));
  const editPlace = screen.getByRole("button", {
    name: "Edit geographic place",
  });
  await user.click(editPlace);
  await user.keyboard("{Tab}");
  expect(
    screen.getByRole("dialog", { name: "Edit local place" }),
  ).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(editPlace).toHaveFocus();
});

test("Botanical identity editor keeps name and profile drafts across its separate edit sections", async () => {
  window.history.replaceState(
    null,
    "",
    `#/identities/${botanicalIdentity.id}?tab=edit`,
  );
  const writes: RequestInit[] = [];
  authenticatedDirectoryThen((path, init) => {
    if (init?.method === "PUT") {
      writes.push(init);
      return jsonResponse(botanicalIdentity);
    }
    if (path === "/api/v1/botanical-identities")
      return jsonResponse([botanicalIdentity]);
    if (path.endsWith("/collection"))
      return jsonResponse({
        identity: botanicalIdentity,
        seed_lots: [],
        sowings: [],
        plants: [],
        plant_groups: [],
        harvests: [],
        events: [],
      });
    if (path.endsWith("/profile")) return jsonResponse(botanicalProfile);
    if (path.endsWith("/cover")) return jsonResponse(null);
    throw new Error(`unexpected request ${path}`);
  });
  const user = userEvent.setup();
  render(<App />);
  await screen.findByLabelText("Scientific name");
  const editor = screen.getByRole("navigation", {
    name: "Botanical identity edit sections",
  });
  await user.clear(screen.getByLabelText("Common name"));
  await user.type(screen.getByLabelText("Common name"), "Draft maple");
  await user.click(within(editor).getByRole("button", { name: /^Reference/ }));
  const description = await screen.findByLabelText("Description");
  await user.type(description, " Draft profile");
  expect(
    screen.queryByLabelText("Saved botanical profile"),
  ).not.toBeInTheDocument();
  await user.click(
    within(editor).getByRole("button", { name: "Native range" }),
  );
  await screen.findByRole("heading", { name: /Native range/ });
  await user.click(within(editor).getByRole("button", { name: /^Identity/ }));
  expect(screen.getByLabelText("Common name")).toHaveValue("Draft maple");
  await user.click(within(editor).getByRole("button", { name: /^Reference/ }));
  expect(screen.getByLabelText("Description")).toHaveValue(
    `${botanicalProfile.description} Draft profile`,
  );
  expect(writes).toHaveLength(0);
  expect(
    screen.queryByRole("button", { name: "Next" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("tablist", { name: "Sections" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Close" }));
  await answerDiscard(user, "keep");
  expect(screen.getByLabelText("Description")).toHaveValue(
    `${botanicalProfile.description} Draft profile`,
  );
  await user.click(screen.getByRole("button", { name: "Close" }));
  await answerDiscard(user, "discard");
  expect(
    screen.queryByRole("navigation", {
      name: "Botanical identity edit sections",
    }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("tablist", { name: "Sections" })).not.toHaveAttribute(
    "inert",
  );
});

test.each([
  { direct: 2, inclusive: 2, text: "Plants: 2 directly here" },
  {
    direct: 0,
    inclusive: 5,
    text: "Plants: 5 including sublocations · 0 directly here",
  },
  {
    direct: 2,
    inclusive: 7,
    text: "Plants: 7 including sublocations · 2 directly here",
  },
])(
  "Location directory, preview and detail distinguish $direct direct from $inclusive inclusive Plants",
  async ({ direct, inclusive }) => {
    const location = {
      ...houseLocation,
      direct_usage: { plants: { active: direct, total: direct } },
      usage_including_descendants: {
        plants: { active: inclusive, total: inclusive },
      },
    };
    authenticatedThen((path) => {
      if (path === "/api/v1/locations") return jsonResponse([location]);
      throw new Error(`unexpected request: ${path}`);
    });
    const user = await openLocations();
    const row = await screen.findByRole("link", { name: /^House/ });
    expect(
      within(row).getByLabelText(
        `Plants: ${String(inclusive)} including sublocations, ${String(direct)} directly here`,
      ),
    ).toBeInTheDocument();
    expect(row).toHaveAccessibleName(
      new RegExp(`Plants: ${String(inclusive)} `),
    );
    if (direct === inclusive)
      expect(
        within(row).queryByText(/including sublocations/),
      ).not.toBeInTheDocument();
    row.focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("tab", { name: "Contents" }));
    await screen.findByRole("table");
    expect(
      screen.queryByRole("list", { name: "Location hierarchy" }),
    ).not.toBeInTheDocument();
    const table = await screen.findByRole("table");
    expect(
      within(table).getByRole("columnheader", { name: "Directly here" }),
    ).toBeInTheDocument();
    expect(
      within(table).getByRole("columnheader", {
        name: "Including sublocations",
      }),
    ).toBeInTheDocument();
    const plantRow = within(table)
      .getByRole("rowheader", { name: "Plants" })
      .closest("tr");
    if (!plantRow) throw new Error("Expected a Plants table row");
    expect(
      within(plantRow)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual([
      `${String(direct)} total (${String(direct)} active)`,
      `${String(inclusive)} total (${String(inclusive)} active)`,
    ]);
  },
);

test("Location empty usage avoids repeated zeroes in directory and preview, detail retains explicit counts", async () => {
  const location = {
    ...houseLocation,
    direct_usage: {},
    usage_including_descendants: {},
  };
  authenticatedThen((path) => {
    if (path === "/api/v1/locations") return jsonResponse([location]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  const row = await screen.findByRole("link", { name: /^House/ });
  expect(within(row).getByText("No collection items")).toBeInTheDocument();
  await user.click(row);
  await user.click(await screen.findByRole("tab", { name: "Contents" }));
  await screen.findByRole("table");
  expect(
    screen.queryByRole("list", { name: "Location hierarchy" }),
  ).not.toBeInTheDocument();
  const table = await screen.findByRole("table");
  expect(
    within(table)
      .getAllByRole("rowheader")
      .map((cell) => cell.textContent),
  ).toEqual([
    "Plants",
    "Plant groups",
    "Sowings",
    "Seed lots",
    "Stored material",
    "Vegetative lots",
    "Rooting attempts",
  ]);
  expect(within(table).getAllByRole("cell")).toHaveLength(14);
  for (const cell of within(table).getAllByRole("cell"))
    expect(cell).toHaveTextContent("0 total (0 active)");
});

test("Location aggregates show separate Plant groups and descendant content beyond the parent's enabled scopes", async () => {
  const parent = {
    ...houseLocation,
    usage_scopes: ["seed_lots"] as LocationResponse["usage_scopes"],
    direct_usage: {},
    usage_including_descendants: {
      plant_groups: { active: 1, total: 3 },
      sowings: { active: 1, total: 1 },
      seed_lots: { active: 0, total: 2 },
    },
  };
  authenticatedThen((path) => {
    if (path === "/api/v1/locations")
      return jsonResponse([parent, cabinetLocation]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  await selectDirectoryFilter(user, "Usage scope", "plants");
  const row = await screen.findByRole("link", { name: /^House/ });
  expect(
    within(row).getByLabelText(
      "Plant groups: 3 including sublocations, 0 directly here",
    ),
  ).toBeInTheDocument();
  expect(
    within(row).getByLabelText(
      "Sowings: 1 including sublocations, 0 directly here",
    ),
  ).toBeInTheDocument();
  await user.click(row);
  await user.click(await screen.findByRole("tab", { name: "Contents" }));
  expect(
    await screen.findByRole("columnheader", { name: "Including sublocations" }),
  ).toBeInTheDocument();
});

test("Deep Location hierarchy retains parent context and the full current path when indentation is bounded", async () => {
  let parent = houseLocation;
  const chain: LocationResponse[] = [parent];
  for (let depth = 1; depth <= 12; depth++) {
    const child: LocationResponse = {
      ...houseLocation,
      id: `deep-${String(depth)}`,
      name: `Level ${String(depth)}`,
      parent_id: parent.id,
      display_path: `${parent.display_path} → Level ${String(depth)}`,
      direct_usage: depth === 12 ? { plants: { active: 1, total: 1 } } : {},
      usage_including_descendants: { plants: { active: 1, total: 1 } },
    };
    chain.push(child);
    parent = child;
  }
  authenticatedThen((path) => {
    if (path === "/api/v1/locations") return jsonResponse(chain);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  await user.type(screen.getByLabelText("Search locations"), "Level 12");
  const row = await screen.findByRole("link", { name: /^Level 12/ });
  expect(within(row).getByText("Within Level 11")).toBeInTheDocument();
  expect(row).toHaveAttribute("title", parent.display_path);
  expect(
    within(row).getByLabelText(
      "Plants: 1 including sublocations, 1 directly here",
    ),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Collapse Level 10" }));
  expect(
    screen.queryByRole("link", { name: /^Level 12/ }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Expand Level 10" }));
  expect(screen.getByRole("link", { name: /^Level 12/ })).toBeInTheDocument();
});

test("Saved Stored material view opens the actual peer directory and survives refresh", async () => {
  window.history.replaceState(null, "", "#/harvests?tab=stored-material");
  authenticatedThen((path) => {
    if (path.startsWith("/api/v1/harvest-inventory")) return jsonResponse([]);
    if (path === "/api/v1/saved-views?surface=stored_material")
      return jsonResponse([
        {
          id: "01900000-0000-7000-8000-000000000099",
          name: "Coffee storage",
          surface: "stored_material",
          state_version: 1,
          state: { q: "coffee", state: "all" },
          compatibility: "supported",
          created_at: "2026-10-06T00:00:00Z",
          updated_at: "2026-10-06T00:00:00Z",
        },
      ]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = userEvent.setup();
  const view = render(<App />);
  // This focused test starts with the Harvest workspace's cold lazy import.
  await screen.findByLabelText("Search stored material", {}, { timeout: 5000 });
  await user.click(await screen.findByRole("link", { name: "Coffee storage" }));
  expect(await screen.findByLabelText("Search stored material")).toHaveValue(
    "coffee",
  );
  expect(window.location.hash).toBe(
    "#/harvests?tab=stored-material&q=coffee&state=all",
  );
  expect(
    within(screen.getByRole("navigation", { name: "Harvest views" })).getByRole(
      "button",
      { name: "Stored material", pressed: true },
    ),
  ).toBeVisible();
  expect(screen.queryByLabelText("Search Harvests")).not.toBeInTheDocument();
  view.unmount();
  render(<App />);
  expect(await screen.findByLabelText("Search stored material")).toHaveValue(
    "coffee",
  );
});

test.each([1440, 390])(
  "Harvest workspace peer views preserve deep links and keyboard navigation at %ipx",
  async (width) => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: width,
    });
    window.history.replaceState(null, "", "#/harvests?tab=stored-material");
    authenticatedThen((path) => {
      if (path === "/api/v1/harvests" || path === "/api/v1/harvest-inventory")
        return jsonResponse([]);
      throw new Error(`unexpected request: ${path}`);
    });
    const user = userEvent.setup();
    const view = render(<App />);
    const peers = await screen.findByRole("navigation", {
      name: "Harvest views",
    });
    expect(
      within(peers).getByRole("button", {
        name: "Stored material",
        pressed: true,
      }),
    ).toBeVisible();
    const harvests = within(peers).getByRole("button", {
      name: "Harvests",
      pressed: false,
    });
    expect(harvests).not.toHaveAttribute("aria-controls");
    expect(within(peers).queryByRole("tab")).not.toBeInTheDocument();
    harvests.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(window.location.hash).toBe("#/harvests");
    });
    expect(await screen.findByLabelText("Search Harvests")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Filters" }));
    expect(
      screen.getByRole("combobox", { name: "Botanical identity" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Done" }));
    const currentPeers = screen.getByRole("navigation", {
      name: "Harvest views",
    });
    within(currentPeers)
      .getByRole("button", { name: "Harvests", pressed: true })
      .focus();
    await user.tab();
    expect(
      within(currentPeers).getByRole("button", {
        name: "Stored material",
        pressed: false,
      }),
    ).toHaveFocus();
    await user.keyboard(" ");
    expect(
      await screen.findByLabelText("Search stored material"),
    ).toBeVisible();
    expect(window.location.hash).toBe("#/harvests?tab=stored-material");
    view.unmount();
    render(<App />);
    expect(
      await screen.findByLabelText("Search stored material"),
    ).toBeVisible();
    expect(
      within(
        screen.getByRole("navigation", { name: "Harvest views" }),
      ).getByRole("button", { name: "Stored material", pressed: true }),
    ).toBeVisible();
  },
);

test("Workbench workspaces, panels and mobile sheets retain every destination and route", async () => {
  window.history.replaceState(null, "", "#/dashboard");
  mockFetch((path) => {
    if (path.endsWith("/session")) return jsonResponse(session);
    if (path.endsWith("/csrf")) return jsonResponse({ csrf_token: "csrf" });
    if (path.endsWith("/health")) return jsonResponse({ status: "ok" });
    if (path.startsWith("/api/v1/orders?"))
      return jsonResponse({ items: [], total: 0, offset: 0, limit: 50 });
    if (path.startsWith("/api/v1/schedule/routines"))
      return jsonResponse({
        items: [],
        total: 0,
        offset: 0,
        limit: 100,
        today: "2026-10-10",
      });
    if (path.startsWith("/api/v1/schedule/expected"))
      return jsonResponse({ items: [], capped: false, today: "2026-10-10" });
    if (path.startsWith("/api/v1/schedule?"))
      return jsonResponse({
        items: [],
        total: 0,
        offset: 0,
        limit: 50,
        today: "2026-10-10",
        overdue_count: 0,
        today_count: 0,
      });
    if (path.startsWith("/api/v1/history?"))
      return jsonResponse({ items: [], total: 0, offset: 0, limit: 50 });
    if (path.startsWith("/api/v1/acquisitions?"))
      return jsonResponse({ items: [], total: 0 });
    if (path.startsWith("/api/v1/media-assets?"))
      return jsonResponse({ items: [], total: 0, limit: 24, offset: 0 });
    if (path === "/api/v1/provenance-sites/map")
      return jsonResponse({
        sites: [],
        coordinate_less_sites: 0,
        total_provenance_sites: 0,
      });
    if (path.startsWith("/api/v1/dashboard"))
      return jsonResponse({
        counts: {
          active_seed_lots: 0,
          active_sowings: 0,
          active_plants: 0,
          active_plant_groups: 0,
        },
        overview: emptyOverview,
        recent_events: [],
      });
    if (path.startsWith("/api/v1/explore/native-ranges/identities"))
      return jsonResponse({ items: [], total: 0, offset: 0, limit: 50 });
    if (path.startsWith("/api/v1/explore/native-ranges/overview"))
      return jsonResponse({
        represented: 0,
        with_range: 0,
        without_range: 0,
        territories: [],
        places: [],
        places_total: 0,
        offset: 0,
        limit: 50,
      });
    if (path.startsWith("/api/v1/explore/taxonomy/tree"))
      return jsonResponse({
        source_available: false,
        source: null,
        message: "Not installed",
        nodes: [],
        identities: [],
        counts: { represented: 0, living: 0, current: 0, historical: 0 },
        unresolved: 0,
      });
    if (path.startsWith("/api/v1/explore/species-distribution/identities"))
      return jsonResponse({
        items: [],
        total: 0,
        occurrence_ready: 0,
        offset: 0,
        limit: 50,
      });
    if (path === "/api/v1/application-settings")
      return jsonResponse({
        public_qr_base_url: null,
        default_label_preset: "medium",
      });
    return jsonResponse([]);
  });
  const user = userEvent.setup();
  render(<App />);
  const sidebar = await screen.findByRole("complementary", {
    name: "Application sidebar",
  });
  const nav = within(sidebar).getByRole("navigation", {
    name: "Primary navigation",
  });
  const rail = within(sidebar).getByRole("navigation", { name: "Workspaces" });
  expect(
    within(rail)
      .getAllByRole("link")
      .map((tab) => tab.querySelector(".wb-tab__label")?.textContent),
  ).toEqual([
    "Today",
    "Collection",
    "Activity",
    "Explore",
    "Account",
    "Settings",
  ]);
  expect(within(nav).queryByText("Maps")).not.toBeInTheDocument();
  const destinations = [
    "Today",
    "Seeds",
    "Sowings",
    "Cuttings",
    "Plants",
    "Harvests",
    "Locations",
    "Print labels",
    "Suppliers",
    "Orders",
    "Acquisitions",
    "Spending",
    "Journal",
    "Schedule",
    "Routines",
    "Botanical identities",
    "Taxonomy",
    "Enrichment",
    "Lineage",
    "Media",
    "Geography",
  ];
  // Every destination appears exactly once across the workspace panels.
  const reachable: string[] = [];
  for (const tab of within(rail).getAllByRole("link").slice(0, 4)) {
    await user.click(tab);
    reachable.push(
      ...within(nav)
        .getAllByRole("link")
        .filter((link) => link.classList.contains("navigation-link"))
        .map((link) => link.textContent),
    );
  }
  // Each workspace but Today opens with its Overview home.
  const panelLinks = [
    ...destinations.slice(0, 1),
    "Overview",
    ...destinations.slice(1, 12),
    "Overview",
    ...destinations.slice(12, 15),
    "Overview",
    ...destinations.slice(15),
  ];
  expect(reachable).toEqual(panelLinks);
  await user.click(within(rail).getByRole("link", { name: "Today" }));
  expect(within(nav).getByRole("link", { name: "Today" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // Mobile: each workspace button navigates straight to its overview and updates the section strip.
  const mobile = screen.getByRole("navigation", {
    name: "Mobile primary navigation",
  });
  const mobileReachable: string[] = [];
  // Workspaces are links, Record is an action.
  for (const button of Array.from(
    mobile.querySelectorAll<HTMLElement>("a, button"),
  )) {
    await user.click(button);
    if (button.textContent === "Record") {
      expect(window.location.hash).toBe("#/record");
      expect(
        await screen.findByRole("heading", {
          name: "What do you want to record?",
          level: 1,
        }),
      ).toBeVisible();
      continue;
    }
    if (button.textContent === "Today") {
      expect(window.location.hash).toBe("#/dashboard");
      mobileReachable.push("Today");
      continue;
    }
    const workspaceSlug = button.textContent.toLowerCase();
    expect(window.location.hash).toBe(`#/${workspaceSlug}`);
    expect(
      screen.queryByRole("dialog", { name: button.textContent }),
    ).toBeNull();
    await waitFor(() => {
      expect(
        within(nav).getByRole("link", { name: "Overview" }),
      ).toHaveAttribute("href", `#/${workspaceSlug}`);
    });
    mobileReachable.push(
      ...within(nav)
        .getAllByRole("link")
        .filter((link) => link.classList.contains("navigation-link"))
        .map((link) => link.textContent),
    );
  }
  expect(mobileReachable).toEqual(panelLinks);
  const routes = [
    "dashboard",
    "seeds",
    "sowings",
    "cuttings",
    "plants",
    "harvests",
    "locations",
    "labels",
    "suppliers",
    "orders",
    "acquisitions",
    "sourcing",
    "events",
    "schedule",
    "routines",
    "identities",
    "taxonomy",
    "enrichment",
    "lineage",
    "media",
    "geography",
  ];
  const categories = [
    "Overview",
    "Collection",
    "Collection",
    "Collection",
    "Collection",
    "Collection",
    "Collection",
    "Collection",
    "Collection",
    "Collection",
    "Collection",
    "Collection",
    "Activity",
    "Activity",
    "Activity",
    "Explore",
    "Explore",
    "Explore",
    "Explore",
    "Explore",
    "Explore",
  ];
  for (const [index, destination] of destinations.entries()) {
    await openSection(user, destination);
    await vi.dynamicImportSettled();
    await waitFor(() => {
      expect(window.location.hash).toBe(`#/${routes[index]}`);
    });
    expect(
      within(nav).getByRole("link", { name: destination }),
    ).toHaveAttribute("aria-current", "page");
    await screen.findByRole("heading", {
      name: destination,
      level: 1,
    });
    if (destination === "Taxonomy") {
      expect(
        screen.getByRole("navigation", { name: "Breadcrumb" }),
      ).toHaveTextContent("ExploreTaxonomy");
    } else if (destination === "Geography") {
      expect(
        within(screen.getByRole("navigation", { name: "Breadcrumb" }))
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual(["Explore", "Geography", "Overview"]);
    } else if (destination !== "Today") {
      expect(
        screen.getByRole("navigation", { name: "Breadcrumb" }),
      ).toHaveTextContent(categories[index]);
    }
    expect(screen.getByRole("link", { name: "Florabase" })).toBeVisible();
  }
});

test("workspace rail links are plain tab stops and the panel follows activated routes", async () => {
  window.history.replaceState(null, "", "#/history");
  mockFetch((path) => {
    if (path.endsWith("/session")) return jsonResponse(session);
    if (path.endsWith("/csrf")) return jsonResponse({ csrf_token: "csrf" });
    if (path.endsWith("/health")) return jsonResponse({ status: "ok" });
    if (path.startsWith("/api/v1/history?"))
      return jsonResponse({ items: [], total: 0, offset: 0, limit: 50 });
    return jsonResponse([]);
  });
  const user = userEvent.setup();
  const view = render(<App />);
  const rail = await screen.findByRole("navigation", { name: "Workspaces" });
  const activity = within(rail).getByRole("link", { name: "Activity" });
  // Off the workspace home the rail item is current, but not the current page.
  expect(activity).toHaveAttribute("aria-current", "true");
  const nav = screen.getByRole("navigation", { name: "Primary navigation" });
  expect(within(nav).getByRole("link", { name: "Journal" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // Rail items are ordinary links in the tab order: no roving focus, no hidden activation.
  for (const link of within(rail).getAllByRole("link")) {
    expect(link).not.toHaveAttribute("tabindex");
  }
  activity.focus();
  await user.tab();
  expect(within(rail).getByRole("link", { name: "Explore" })).toHaveFocus();
  expect(window.location.hash).toBe("#/history");
  act(() => {
    window.history.pushState(null, "", "#/events?category=status");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(
    await screen.findByRole("heading", { name: "Journal", level: 1 }),
  ).toBeVisible();
  expect(activity).toHaveAttribute("aria-current", "true");
  expect(within(nav).getByRole("link", { name: "Journal" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  view.unmount();
});

test.each(["invalid", "{}", "null"])(
  "Workbench tolerates a malformed panel preference %s",
  async (stored) => {
    localStorage.setItem("florabase.workbench.panel-collapsed.v1", stored);
    // Today and overview pages never show the panel, so the preference is read on an inner page.
    window.history.replaceState(null, "", "#/identities");
    try {
      mockFetch((path) =>
        path.endsWith("/session")
          ? jsonResponse(session)
          : path.endsWith("/csrf")
            ? jsonResponse({ csrf_token: "csrf" })
            : jsonResponse([]),
      );
      render(<App />);
      const sidebar = await screen.findByRole("complementary", {
        name: "Application sidebar",
      });
      expect(sidebar.parentElement).not.toHaveClass("wb-shell--collapsed");
      expect(
        screen.getByRole("navigation", { name: "Primary navigation" }),
      ).toBeInTheDocument();
    } finally {
      localStorage.removeItem("florabase.workbench.panel-collapsed.v1");
    }
  },
);

test("Native ranges edit link opens the existing native-range Reference module directly", async () => {
  window.history.replaceState(
    null,
    "",
    `#/identities/${botanicalIdentity.id}?tab=native-range`,
  );
  authenticatedDirectoryThen((path) => {
    if (path === "/api/v1/botanical-identities")
      return jsonResponse([botanicalIdentity]);
    return jsonResponse([]);
  });
  render(<App />);
  expect(
    await screen.findByRole("button", { name: "Add range" }),
  ).toBeVisible();
  expect(
    screen.getByRole("tab", { name: "Maps", selected: true }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Native range", pressed: true }),
  ).toBeVisible();
  expect(
    await screen.findByText("0 structured entries recorded"),
  ).toBeVisible();
});

test("Botanical source deep link opens Reference source locally and survives reload", async () => {
  const target = `#/identities/${botanicalIdentity.id}?tab=source`;
  window.history.replaceState(null, "", target);
  const requests: string[] = [];
  mockFetch((path, init) => {
    requests.push(path);
    if (path.endsWith("/auth/session")) return jsonResponse(session);
    if (path.endsWith("/auth/csrf"))
      return jsonResponse({ csrf_token: "botanical-csrf" });
    if (path.endsWith("/health")) return jsonResponse({ status: "ok" });
    if (path === "/api/v1/botanical-identities")
      return jsonResponse([botanicalIdentity]);
    if (path.endsWith("/external-taxon-link")) return jsonResponse(null);
    if (path.endsWith("/profile/native-ranges")) return jsonResponse([]);
    if (path.endsWith("/profile"))
      return jsonResponse({ detail: "not found" }, 404);
    if (path.endsWith("/taxonomy")) return jsonResponse(null);
    if (path.endsWith("/reconciliation")) return jsonResponse(null, 404);
    if (path.endsWith("/collection")) return jsonResponse({});
    throw new Error(`Unexpected request: ${path} ${init?.method ?? "GET"}`);
  });

  const renderIdentity = async () => {
    render(<App />);
    await screen.findByRole(
      "button",
      { name: "Search GBIF" },
      { timeout: 10000 },
    );
    expect(
      await screen.findByRole("tab", { name: "Reference" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("heading", { name: "External botanical source" }),
    ).toBeVisible();
  };

  await renderIdentity();
  expect(screen.getByRole("button", { name: "Search GBIF" })).toBeVisible();
  expect(window.location.hash).toBe(target);
  expect(requests.some((path) => path.includes("external-taxa/search"))).toBe(
    false,
  );

  cleanup();
  await renderIdentity();
  expect(screen.getByRole("button", { name: "Search GBIF" })).toBeVisible();
  expect(requests.some((path) => path.includes("external-taxa/search"))).toBe(
    false,
  );
});

test("Location preview edits the complete location and guards dirty Escape and Cancel", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/locations") return jsonResponse([houseLocation]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  await user.click(await screen.findByRole("link", { name: /^House/ }));
  const editLocation = await screen.findByRole("button", {
    name: "Edit location",
  });
  await user.click(editLocation);
  const dialog = screen.getByRole("dialog", { name: "Edit location" });
  expect(within(dialog).getByLabelText("Parent location")).toBeVisible();
  const group = within(dialog).getByRole("group", { name: /Used for/ });
  expect(group).toHaveTextContent("Choose at least one");
  for (const checkbox of within(group).getAllByRole("checkbox"))
    expect(checkbox).not.toBeRequired();
  await user.type(within(dialog).getByLabelText("Name"), " revised");
  await user.keyboard("{Escape}");
  await answerDiscard(user, "keep");
  expect(dialog).toBeVisible();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "keep");
  expect(dialog).toBeVisible();
  await user.keyboard("{Escape}");
  await answerDiscard(user, "discard");
  expect(
    screen.queryByRole("dialog", { name: "Edit location" }),
  ).not.toBeInTheDocument();
  await waitFor(() => {
    expect(editLocation).toHaveFocus();
  });
});

test.each([
  {
    route: "seeds",
    toolbar: "Seeds",
    labels: ["Botanical identity", "Lifecycle"],
  },
  {
    route: "sowings",
    toolbar: "Sowings",
    labels: ["Botanical identity", "Lifecycle"],
  },
  {
    route: "plants",
    toolbar: "Plants",
    labels: ["Botanical identity", "Lifecycle", "Type"],
  },
  {
    route: "harvests",
    toolbar: "Harvests",
    labels: ["Botanical identity", "Material", "Source type"],
  },
])(
  "$toolbar filters expose only supported categories in shared tools",
  async ({ route, toolbar, labels }) => {
    authenticatedThen(() => jsonResponse([]));
    window.history.replaceState(null, "", `#/${route}`);
    render(<App />);
    const user = userEvent.setup();
    const tools = await screen.findByRole("group", {
      name: `${toolbar} toolbar`,
    });
    expect(within(tools).getByRole("searchbox")).toBeVisible();
    expect(
      screen.queryByRole("navigation", { name: `Saved views: ${toolbar}` }),
    ).toBeNull();
    await user.click(within(tools).getByRole("button", { name: /^Filters/ }));
    const drawer = screen.getByRole("dialog", { name: `${toolbar} filters` });
    expect(within(drawer).getAllByRole("combobox")).toHaveLength(labels.length);
    for (const label of labels)
      expect(within(drawer).getByLabelText(label)).toBeVisible();
    expect(within(drawer).queryByLabelText("Location")).not.toBeInTheDocument();
    await user.click(within(drawer).getByRole("button", { name: "Done" }));
    if (route !== "harvests") {
      await user.type(within(tools).getByRole("searchbox"), "basil");
      await user.click(
        screen.getByRole("button", { name: "Remove lifecycle filter" }),
      );
      expect(within(tools).getByRole("searchbox")).toHaveValue("basil");
      expect(
        screen.queryByRole("group", { name: "Active filters" }),
      ).not.toBeInTheDocument();
    }
  },
);

test("Location state defaults to Active, composes with search/scope and keeps retired details reachable", async () => {
  const retired = {
    ...cabinetLocation,
    usage_scopes: ["seed_lots"] as LocationResponse["usage_scopes"],
    retired_at: "2026-10-01T12:00:00Z",
  };
  const garden = {
    ...houseLocation,
    id: "01900000-0000-7000-8000-000000000399",
    name: "Garden",
    display_path: "Garden",
  };
  const livingShelf = {
    ...cabinetLocation,
    id: "01900000-0000-7000-8000-000000000398",
    name: "Living shelf",
    display_path: "House → Living shelf",
  };
  authenticatedThen((path) => {
    if (path === "/api/v1/locations")
      return jsonResponse([houseLocation, retired, garden, livingShelf]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  expect(await screen.findByText("3 items")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Remove state filter" }),
  ).toHaveTextContent("State: Active");
  expect(
    screen.queryByRole("link", { name: /^Seed cabinet/ }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Expand House" }));
  await user.click(screen.getByRole("link", { name: /^Garden/ }));
  expect(window.location.hash).toBe(`#/locations/${garden.id}`);
  await browserBack();
  await selectDirectoryFilter(user, "State", "retired");
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
  expect(window.location.hash).toContain("state=retired");
  await selectDirectoryFilter(user, "State", "active");
  // Back remounts the hierarchy with its collapsed root; filtering remains independent.
  await user.click(screen.getByRole("button", { name: "Expand House" }));
  expect(screen.getByRole("button", { name: "Collapse House" })).toBeVisible();
  await selectDirectoryFilter(user, "State", "retired");
  const row = await screen.findByRole("link", { name: /^Seed cabinet/ });
  expect(row).toHaveTextContent("Retired");
  expect(screen.getByRole("link", { name: /^House/ })).toBeVisible();
  await user.type(screen.getByLabelText("Search locations"), "Seed");
  expect(screen.getByText("1 item")).toBeVisible();
  await selectDirectoryFilter(user, "Usage scope", "sowings");
  expect(
    screen.getByText("No locations match this search and scope."),
  ).toBeVisible();
  await selectDirectoryFilter(user, "Usage scope", "all");
  await user.click(await screen.findByRole("link", { name: /^Seed cabinet/ }));
  expect(
    await screen.findByRole("heading", { name: "Seed cabinet" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Actions" })).toBeVisible();
});

test("Location parent search cannot silently reparent to root and explicit root remains selectable", async () => {
  let updates = 0;
  authenticatedThen((path, init) => {
    if (path === "/api/v1/locations")
      return jsonResponse([houseLocation, cabinetLocation]);
    if (
      path === `/api/v1/locations/${cabinetLocation.id}` &&
      init?.method === "PUT"
    ) {
      updates++;
      return jsonResponse(cabinetLocation);
    }
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  await user.click(await screen.findByRole("button", { name: "Expand House" }));
  await user.click(await screen.findByRole("link", { name: /^Seed cabinet/ }));
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("button", { name: "Edit location" }));
  const picker = screen.getByRole("combobox", { name: "Parent location" });
  await user.clear(picker);
  await user.type(picker, "Missing location");
  await user.click(screen.getByRole("button", { name: "Save location" }));
  await expectInvalidField(picker, /^Choose a Parent location/);
  expect(updates).toBe(0);
  await user.clear(picker);
  await user.click(
    screen.getByRole("option", { name: "No parent (root location)" }),
  );
  expect(document.querySelector('input[name="parent_id"]')).toHaveValue("");
  await user.click(screen.getByRole("button", { name: "Save location" }));
  await waitFor(() => {
    expect(updates).toBe(1);
  });
});

test("Geography overview is an internal route, preserving the legacy management entry", async () => {
  authenticatedThen((path) => {
    if (path.includes("native-ranges/overview"))
      return jsonResponse({
        represented: 0,
        with_range: 0,
        without_range: 0,
        places_total: 0,
      });
    if (path.includes("native-ranges/identities"))
      return jsonResponse({ items: [] });
    if (path.includes("species-distribution/identities"))
      return jsonResponse({ total: 0, occurrence_ready: 0, items: [] });
    if (path === "/api/v1/provenance-sites/map")
      return jsonResponse({
        sites: [],
        coordinate_less_sites: 0,
        total_provenance_sites: 0,
      });
    if (path === "/api/v1/geographic-places") return jsonResponse([worldPlace]);
    throw new Error(`unexpected request: ${path}`);
  });
  window.history.replaceState(null, "", "#/geography/overview");
  render(<App />);
  await screen.findByText(/No structured native ranges recorded/);
  expect(
    screen.queryByRole("navigation", { name: "Geography views" }),
  ).not.toBeInTheDocument();
  expect(
    within(
      screen.getByRole("navigation", { name: "Primary navigation" }),
    ).getByRole("link", { name: "Geography" }),
  ).toHaveAttribute("href", "#/geography");
  const user = userEvent.setup();
  await user.click(screen.getByRole("link", { name: "Places" }));
  await screen.findByRole("button", { name: "New local place" });
  expect(
    screen.getByRole("navigation", { name: "Breadcrumb" }),
  ).toHaveTextContent("Places");
  act(() => {
    window.location.hash = "#/geography?mode=sites&q=site&future=keep";
  });
  await waitFor(() => {
    expect(
      screen.getByRole("navigation", { name: "Breadcrumb" }),
    ).toHaveTextContent("Provenance sites");
  });
  expect(screen.getByLabelText("Search provenance sites")).toHaveValue("site");
  await user.click(
    await screen.findByRole("button", { name: "Map & evidence" }),
  );
  expect(window.location.hash).toContain("future=keep");
  expect(window.location.hash).toContain("q=site");
});

test.each(["backdrop", "Escape", "Cancel"])(
  "clean New local place dismisses with %s and restores the actual trigger",
  async (dismissal) => {
    authenticatedThen((path) =>
      jsonResponse(path === "/api/v1/geographic-places" ? [worldPlace] : []),
    );
    const user = await openGeography();
    await user.click(await screen.findByRole("link", { name: /^World/ }));
    const trigger = screen.getByRole("button", { name: "Create local child" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "New local place" });
    expect(screen.getByLabelText("Parent geographic place")).toHaveValue(
      worldPlace.display_path,
    );
    await user.click(
      within(dialog).getByRole("heading", { name: "Create a local place" }),
    );
    expect(dialog).toBeInTheDocument();
    if (dismissal === "backdrop")
      fireEvent.click(dialog, { clientX: -10, clientY: -10 });
    else if (dismissal === "Escape")
      fireEvent(dialog, new Event("cancel", { cancelable: true }));
    else
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByRole("dialog", { name: "New local place" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: /^Discard unsaved/ }),
    ).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  },
);

test("all New local place dismissal paths protect changes and retain the draft when declined", async () => {
  authenticatedThen((path) =>
    jsonResponse(path === "/api/v1/geographic-places" ? [worldPlace] : []),
  );
  const user = await openGeography();
  const trigger = screen.getByRole("button", { name: "New local place" });
  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "New local place" });
  const name = within(dialog).getByRole("textbox", { name: "Name" });
  await user.type(name, "Unsaved locality");
  await user.selectOptions(
    within(dialog).getByRole("combobox", { name: "Local place type" }),
    "locality",
  );
  await pickReference(
    user,
    within(dialog).getByRole("combobox", { name: "Parent geographic place" }),
    worldPlace.display_path,
  );
  fireEvent.click(dialog, { clientX: -10, clientY: -10 });
  await answerDiscard(user, "keep");
  await user.keyboard("{Escape}");
  await answerDiscard(user, "keep");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "keep");
  expect(name).toHaveValue("Unsaved locality");
  expect(dialog).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await answerDiscard(user, "discard");
  expect(
    screen.queryByRole("dialog", { name: "New local place" }),
  ).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("");
});

test("submitting New local place retains the dialog and blocks every dismissal while pending", async () => {
  authenticatedThen((path, init) => {
    if (path === "/api/v1/geographic-places" && init?.method === "POST")
      return new Promise<Response>(() => undefined);
    return jsonResponse(
      path === "/api/v1/geographic-places" ? [worldPlace] : [],
    );
  });
  const user = await openGeography();
  await user.click(screen.getByRole("button", { name: "New local place" }));
  const dialog = screen.getByRole("dialog", { name: "New local place" });
  await user.type(
    within(dialog).getByRole("textbox", { name: "Name" }),
    "Pending locality",
  );
  await pickReference(
    user,
    within(dialog).getByRole("combobox", { name: "Parent geographic place" }),
    worldPlace.display_path,
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Create local place" }),
  );
  expect(
    within(dialog).getByRole("button", { name: "Saving local place…" }),
  ).toBeDisabled();
  fireEvent.click(dialog, { clientX: -10, clientY: -10 });
  fireEvent(dialog, new Event("cancel", { cancelable: true }));
  expect(dialog).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
});

function identityVisualFixture({ deleteStatus = 409, saveStatus = 200 } = {}) {
  let current = { ...botanicalIdentity };
  const writes: string[] = [];
  authenticatedDirectoryThen((path, init) => {
    if (init?.method === "DELETE") {
      writes.push("delete");
      return jsonResponse({ detail: "Identity is in use" }, deleteStatus);
    }
    if (init?.method === "PUT") {
      writes.push("save");
      if (saveStatus === 200)
        current = {
          ...current,
          ...(JSON.parse(
            typeof init.body === "string" ? init.body : "{}",
          ) as typeof current),
        };
      return jsonResponse(
        saveStatus === 200
          ? current
          : {
              detail: {
                code: "botanical_identity_conflict",
                message: "Botanical identity already exists",
              },
            },
        saveStatus,
      );
    }
    if (path === "/api/v1/botanical-identities") return jsonResponse([current]);
    if (path.endsWith("/usage"))
      return jsonResponse({
        identity_id: current.id,
        can_delete: true,
        can_delete_if_cover_removed: false,
        can_merge: true,
        merged_into: null,
        groups: [],
        merge_candidates: [],
      });
    if (path.endsWith("/collection"))
      return jsonResponse({
        identity: current,
        seed_lots: [],
        sowings: [],
        plants: [],
        plant_groups: [],
        harvests: [],
        events: [],
      });
    if (path.endsWith("/profile")) return jsonResponse(botanicalProfile);
    if (path.endsWith("/cover")) return jsonResponse(null);
    throw new Error(`unexpected identity visual request ${path}`);
  });
  return writes;
}

test("identity edit opens a contextual native workspace, saves without losing another section draft and restores focus/context", async () => {
  window.history.replaceState(
    null,
    "",
    `#/identities/${botanicalIdentity.id}?tab=plants`,
  );
  identityVisualFixture();
  const user = userEvent.setup();
  render(<App />);
  const trigger = await screen.findByRole("button", {
    name: "Edit botanical identity",
  });
  await user.click(trigger);
  const dialog = await screen.findByRole("dialog", {
    name: "Edit botanical identity",
  });
  await waitFor(() => {
    expect(within(dialog).getByLabelText("Scientific name")).toHaveFocus();
  });
  expect(
    within(dialog).queryByRole("button", { name: "Next" }),
  ).not.toBeInTheDocument();
  const tabs = within(dialog).getByRole("navigation", {
    name: "Botanical identity edit sections",
  });
  await user.click(within(tabs).getByRole("button", { name: /^Reference/ }));
  await user.type(
    await within(dialog).findByLabelText("Description"),
    " Other section draft",
  );
  await user.click(within(tabs).getByRole("button", { name: /^Identity/ }));
  await user.clear(within(dialog).getByLabelText("Common name"));
  await user.type(within(dialog).getByLabelText("Common name"), "Saved maple");
  await user.click(
    within(dialog).getByRole("button", { name: "Save changes" }),
  );
  await within(dialog).findByText("Botanical identity saved.");
  await user.click(within(tabs).getByRole("button", { name: /^Reference/ }));
  expect(within(dialog).getByLabelText("Description")).toHaveValue(
    `${botanicalProfile.description} Other section draft`,
  );
  await user.keyboard("{Escape}");
  await answerDiscard(user, "keep");
  expect(dialog).toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: "Close" }));
  await answerDiscard(user, "discard");
  await waitFor(() => {
    expect(window.location.hash).toBe(
      `#/identities/${botanicalIdentity.id}?tab=plants`,
    );
  });
  await waitFor(() => {
    expect(trigger).toHaveFocus();
  });
  const sectionTabs = screen.getByRole("tablist", { name: "Sections" });
  expect(
    within(sectionTabs).getByRole("tab", { name: "Collection" }),
  ).toHaveAttribute("aria-selected", "true");
});

test("Taxonomy return context survives identity tabs and contextual editing", async () => {
  const taxonomyReturn =
    "#/taxonomy?scope=current&record=plant&taxon=wfo-9000000008";
  window.history.replaceState(
    null,
    "",
    `#/identities/${botanicalIdentity.id}?taxonomy_return=${encodeURIComponent(taxonomyReturn)}`,
  );
  identityVisualFixture();
  const user = userEvent.setup();
  render(<App />);
  expect(
    await screen.findByRole("link", { name: "← Return to Taxonomy" }),
  ).toHaveAttribute("href", taxonomyReturn);
  await user.click(screen.getByRole("tab", { name: "Reference" }));
  expect(
    new URLSearchParams(window.location.hash.split("?")[1]).get(
      "taxonomy_return",
    ),
  ).toBe(taxonomyReturn);
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(
    screen.getByRole("button", { name: "Edit botanical identity" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Edit botanical identity",
  });
  await user.click(within(dialog).getByRole("button", { name: "Close" }));
  expect(
    screen.getByRole("link", { name: "← Return to Taxonomy" }),
  ).toHaveAttribute("href", taxonomyReturn);
  expect(
    screen.getByRole("tab", { name: "Reference", selected: true }),
  ).toBeVisible();
});

test("identity name save conflict preserves the editor and field values", async () => {
  window.history.replaceState(
    null,
    "",
    `#/identities/${botanicalIdentity.id}?tab=edit`,
  );
  identityVisualFixture({ saveStatus: 409 });
  const user = userEvent.setup();
  render(<App />);
  const commonName = await screen.findByLabelText("Common name");
  await user.type(commonName, " conflict draft");
  await waitFor(() => {
    expect(commonName).toHaveValue("Japanese maple conflict draft");
  });
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText(
    "Another botanical identity already uses that scientific name and cultivar.",
  );
  expect(commonName).toHaveValue("Japanese maple conflict draft");
  await user.click(
    screen.getByRole("button", { name: "Reset identity changes" }),
  );
  expect(screen.getByLabelText("Common name")).toHaveValue("Japanese maple");
});

test("identity delete lives last in Actions menu, requires confirmation, and reports retained relationships", async () => {
  window.history.replaceState(null, "", `#/identities/${botanicalIdentity.id}`);
  const writes = identityVisualFixture();
  const user = userEvent.setup();
  render(<App />);
  const actionsButton = await screen.findByRole("button", { name: "Actions" });
  expect(screen.queryByText("Danger zone")).not.toBeInTheDocument();
  await user.click(actionsButton);
  const deleteItem = screen.getByRole("menuitem", {
    name: "Delete botanical identity",
  });
  await user.click(deleteItem);
  const dialog = screen.getByRole("dialog", {
    name: `Delete ${botanicalIdentity.display_label}?`,
  });
  expect(writes).toEqual([]);
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(writes).toEqual([]);
  await user.click(actionsButton);
  await user.click(
    screen.getByRole("menuitem", { name: "Delete botanical identity" }),
  );
  const confirmButton = within(screen.getByRole("dialog")).getByRole("button", {
    name: "Delete botanical identity",
  });
  await waitFor(() => {
    expect(confirmButton).toBeEnabled();
  });
  await user.click(confirmButton);
  await screen.findByText(/still referenced and cannot be deleted/);
  expect(writes).toEqual(["delete"]);
});

test("legacy native-range URLs restore the Maps page across reload", async () => {
  const target = `#/identities/${botanicalIdentity.id}?tab=native-range`;
  window.history.replaceState(null, "", target);
  identityVisualFixture();
  const view = render(<App />);
  expect(
    await screen.findByRole("button", { name: "Native range", pressed: true }),
  ).toBeVisible();
  expect(
    screen.queryByRole("tablist", { name: "Reference sections" }),
  ).not.toBeInTheDocument();
  expect(window.location.hash).toBe(target);
  view.unmount();
  render(<App />);
  expect(
    await screen.findByRole("button", { name: "Native range", pressed: true }),
  ).toBeVisible();
  expect(screen.getByRole("tab", { name: "Maps" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test.each(["seeds", "sowings", "plants", "harvests", "events"])(
  "identity %s mode retains labelled navigation and a truthful empty state",
  async (tab) => {
    window.history.replaceState(
      null,
      "",
      `#/identities/${botanicalIdentity.id}?tab=${tab}`,
    );
    identityVisualFixture();
    render(<App />);
    await screen.findByRole("button", { name: "Actions" });
    if (tab === "events") {
      expect(
        screen.getByRole("tab", { name: "Journal", selected: true }),
      ).toBeVisible();
      await screen.findByText(
        /No Journal entries belong to plants or plant groups/,
      );
    } else {
      expect(
        screen.getByRole("tab", { name: "Collection", selected: true }),
      ).toBeVisible();
      expect(
        await screen.findByText("No matching collection items."),
      ).toBeVisible();
      expect(
        screen.getByRole("link", { name: "Open in directory" }),
      ).toHaveAttribute("href", expect.stringContaining("identity_id="));
      await waitFor(() => {
        expect(
          screen.queryByText("Loading collection context…"),
        ).not.toBeInTheDocument();
      });
    }
  },
);

test("narrow identity activation opens dedicated Details and Back restores row focus", async () => {
  window.history.replaceState(null, "", "#/identities");
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: true,
  } as MediaQueryList);
  identityVisualFixture();
  const user = userEvent.setup();
  render(<App />);
  await vi.dynamicImportSettled();
  const row = await screen.findByRole("link", {
    name: /Acer palmatum.*Bloodgood/,
  });
  await user.click(row);
  expect(window.location.hash).toBe(`#/identities/${botanicalIdentity.id}`);
  expect(await screen.findByRole("tab", { name: "Overview" })).toBeVisible();
  expect(
    screen.queryByRole("region", { name: "Identity directory" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
  await browserBack();
  await waitFor(() => {
    expect(
      screen.getByRole("link", {
        name: /Acer palmatum.*Bloodgood/,
      }),
    ).toHaveFocus();
  });
});

test.each([
  ["collection", "Collection"],
  ["seeds", "Collection"],
  ["sowings", "Collection"],
  ["plants", "Collection"],
  ["harvests", "Collection"],
  ["events", "Journal"],
  ["profile", "Reference"],
  ["source", "Reference"],
  ["native-range", "Maps"],
  ["occurrences", "Maps"],
  ["overview", "Overview"],
  ["reference", "Reference"],
  ["taxonomy", "Reference"],
  ["maps", "Maps"],
  ["media", "Photos"],
  ["photos", "Photos"],
  ["history", "Journal"],
  ["activity", "Journal"],
])(
  "identity section URL %s resolves to %s without changing the legacy address",
  async (route, selected) => {
    const target = `#/identities/${botanicalIdentity.id}?tab=${route}`;
    window.history.replaceState(null, "", target);
    identityVisualFixture();
    const view = render(<App />);
    const main = await screen.findByRole("tablist", {
      name: "Sections",
    });
    expect(
      within(main)
        .getAllByRole("tab")
        .map((t) => t.getAttribute("id")),
    ).toEqual([
      "tab-overview",
      "tab-about",
      "tab-collection",
      "tab-reference",
      "tab-maps",
      "tab-photos",
      "tab-activity",
    ]);
    expect(
      within(main).getByRole("tab", { name: selected, selected: true }),
    ).toBeVisible();
    expect(window.location.hash).toBe(target);
    view.unmount();
    render(<App />);
    expect(
      await screen.findByRole("tab", { name: selected, selected: true }),
    ).toBeVisible();
  },
);

test("identity section keyboard navigation uses roving focus and replaceState history (R6)", async () => {
  const overviewHash = `#/identities/${botanicalIdentity.id}`;
  const activityHash = `${overviewHash}?tab=activity`;
  window.history.replaceState(null, "", overviewHash);
  const replaceSpy = vi.spyOn(window.history, "replaceState");
  const pushSpy = vi.spyOn(window.history, "pushState");
  identityVisualFixture();
  const user = userEvent.setup();
  render(<App />);
  await vi.dynamicImportSettled();
  const overview = await screen.findByRole("tab", {
    name: "Overview",
    selected: true,
  });
  replaceSpy.mockClear();
  pushSpy.mockClear();
  overview.focus();
  await user.keyboard("{End}");
  await waitFor(() => {
    expect(window.location.hash).toBe(activityHash);
  });
  expect(replaceSpy).toHaveBeenCalledWith(null, "", activityHash);
  expect(pushSpy).not.toHaveBeenCalled();
  expect(
    await screen.findByRole("tab", { name: "Journal", selected: true }),
  ).toHaveFocus();
  await user.keyboard("{Home}");
  await waitFor(() => {
    expect(window.location.hash).toBe(overviewHash);
  });
  expect(
    await screen.findByRole("tab", { name: "Overview", selected: true }),
  ).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Add to collection" }));
  const menu = screen.getByRole("group", { name: "Add to collection menu" });
  const first = within(menu).getByRole("link", { name: "Add seed lot" });
  first.focus();
  await user.keyboard("{End}");
  expect(
    within(menu).getByRole("button", { name: "Record harvest" }),
  ).toHaveFocus();
  await user.keyboard("{Home}");
  expect(first).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("group", { name: "Add to collection menu" }),
  ).toBeNull();
  expect(
    screen.getByRole("button", { name: "Add to collection" }),
  ).toHaveFocus();
  replaceSpy.mockRestore();
  pushSpy.mockRestore();
});

test("Workbench + Record hub lists all approved choices and removes the duplicate New menu (ENTRY-FLOW-001)", async () => {
  window.history.replaceState(null, "", "#/dashboard");
  authenticatedThen(() => jsonResponse({ status: "ok" }));
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { name: "Today" });
  expect(screen.queryByRole("button", { name: "New record" })).toBeNull();
  const railRecord = screen.getAllByRole("button", { name: "Record" })[0];
  await user.click(railRecord);
  expect(window.location.hash).toBe("#/record");
  expect(
    await screen.findByRole("heading", {
      name: "What do you want to record?",
      level: 1,
    }),
  ).toBeVisible();
  const list = screen.getByRole("list", { name: "All choices" });
  const expected = [
    ["I got seeds", "#/record?flow=got-seeds"],
    ["I got a plant", "#/record?flow=got-plant"],
    ["I got cuttings / plant material", "#/record?flow=got-cuttings"],
    ["I collected in the wild", "#/field-capture"],
    ["I sowed", "#/record?flow=sowed"],
    ["I took cuttings", "#/record?flow=took-cuttings"],
    ["I harvested seeds / fruit from my plant", "#/record?flow=harvested"],
    ["I made a cross", "#/record?flow=cross"],
    ["Something happened to my plants", "#/record?flow=journal"],
    ["I moved something", "#/record?flow=moved"],
    ["Just add a species", "#/record?flow=add-species"],
    ["A new supplier / order", "#/record?flow=supplier-order"],
    ["Open a label", "#/record?flow=scan-label"],
  ];
  for (const [label, href] of expected) {
    const link = within(list).getByRole("link", { name: new RegExp(label) });
    expect(link).toHaveAttribute("href", href);
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  }
});

test("Location creation protects changed names and scopes on Escape and Cancel", async () => {
  authenticatedThen((path) => {
    if (path === "/api/v1/locations") return jsonResponse([houseLocation]);
    throw new Error(`unexpected request: ${path}`);
  });
  const user = await openLocations();
  const trigger = screen.getByRole("button", { name: "New location" });
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(
    screen.queryByRole("dialog", { name: /^Discard unsaved/ }),
  ).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  await user.type(screen.getByLabelText("Name"), "Keep this shelf");
  await user.keyboard("{Escape}");
  await answerDiscard(user, "keep");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "keep");
  expect(screen.getByLabelText("Name")).toHaveValue("Keep this shelf");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "discard");
  await waitFor(() => {
    expect(trigger).toHaveFocus();
  });
  await user.click(trigger);
  await user.click(screen.getByRole("checkbox", { name: "Plants" }));
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "keep");
  expect(screen.getByRole("dialog", { name: "New location" })).toBeVisible();
});

test.each([1024, 390])(
  "Location expansion stays independent from dedicated Details at %ipx",
  async (width) => {
    const previousWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      value: width,
    });
    try {
      authenticatedThen((path) => {
        if (path === "/api/v1/locations")
          return jsonResponse([houseLocation, cabinetLocation, drawerLocation]);
        throw new Error(`unexpected request: ${path}`);
      });
      const user = await openLocations();
      await user.click(
        await screen.findByRole("button", { name: "Expand House" }),
      );
      expect(
        screen.getByRole("button", { name: "Collapse House" }),
      ).toBeVisible();
      await user.click(await screen.findByRole("link", { name: /^House/ }));
      expect(window.location.hash).toBe(`#/locations/${houseLocation.id}`);
      expect(
        await screen.findByRole("heading", { name: "House" }),
      ).toBeVisible();
      expect(
        screen.queryByRole("list", { name: "Location hierarchy" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("complementary", { name: /preview|inspection/i }),
      ).not.toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: previousWidth,
      });
    }
  },
);

test("Geography dedicated record exposes loading, retryable error and missing-record states without a directory placeholder", async () => {
  window.history.replaceState(
    null,
    "",
    "#/geography/places?place=missing-place",
  );
  let finish: ((response: Response) => void) | undefined;
  let retry = false;
  authenticatedThen((path) => {
    if (path === "/api/v1/geographic-places") {
      if (retry) return jsonResponse([]);
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    }
    throw new Error(`unexpected request: ${path}`);
  });
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByText("Loading geographic place…")).toHaveAttribute(
    "role",
    "status",
  );
  // The loading state renders before authorization settles; fail the request only once it exists.
  await waitFor(() => {
    expect(finish).toBeDefined();
  });
  act(() => {
    finish?.(jsonResponse({ detail: "failure" }, 500));
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not load geographic place",
  );
  retry = true;
  await user.click(screen.getByRole("button", { name: "Retry place" }));
  expect(
    await screen.findByRole("heading", { name: "Geographic place not found" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("region", { name: "Geography directory" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText("Select a geographic place"),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Places" })).toHaveAttribute(
    "href",
    "#/geography/places",
  );
});

test.each([false, true])(
  "Supplier real history restores title and directory focus (empty=%s)",
  async (empty) => {
    let directoryEmpty = false;
    authenticatedThen((path) => {
      if (path === "/api/v1/suppliers")
        return jsonResponse(directoryEmpty ? [] : [supplier]);
      if (path === `/api/v1/suppliers/${supplier.id}`)
        return jsonResponse(supplierDetail);
      if (path.startsWith("/api/v1/orders"))
        return jsonResponse({ items: [], total: 0, offset: 0, limit: 50 });
      if (
        [
          "/api/v1/seed-lots",
          "/api/v1/locations",
          "/api/v1/geographic-places",
        ].includes(path)
      )
        return jsonResponse([]);
      throw new Error(`unexpected request: ${path}`);
    });
    window.history.replaceState(null, "", "#/suppliers");
    const user = userEvent.setup();
    render(<App />);
    await user.click(
      await screen.findByRole("link", {
        name: new RegExp(supplier.name),
      }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: supplier.name }),
      ).toHaveFocus();
    });
    await browserBack();
    await waitFor(() => {
      expect(screen.getByRole("link", { name: supplier.name })).toHaveFocus();
    });
    await browserForward();
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: supplier.name }),
      ).toHaveFocus();
    });
    // A fresh authoritative directory read after another record change may be empty.
    // Navigate away and back to exercise that state without mutating application records.
    if (empty) {
      directoryEmpty = true;
      await openSection(user, "Seeds");
      // Seeds and Suppliers are both Collection pages: one step back.
      await browserBack();
      // Preserve sidebar focus on cross-workspace history; explicitly enter the
      // loaded record before testing its directory return.
      const title = await screen.findByRole("heading", { name: supplier.name });
      title.focus();
    }
    await browserBack();
    await waitFor(() => {
      expect(
        empty
          ? screen.getByRole("searchbox", { name: "Filter suppliers" })
          : screen.getByRole("link", { name: supplier.name }),
      ).toHaveFocus();
    });
  },
);

test("SHELL-A11Y-001 UX-42/43: a skip link leads into the one main landmark", async () => {
  window.history.replaceState(null, "", "#/history");
  mockFetch((path) => {
    if (path.endsWith("/session")) return jsonResponse(session);
    if (path.endsWith("/csrf")) return jsonResponse({ csrf_token: "csrf" });
    if (path.endsWith("/health")) return jsonResponse({ status: "ok" });
    if (path.startsWith("/api/v1/history?"))
      return jsonResponse({ items: [], total: 0, offset: 0, limit: 50 });
    return jsonResponse([]);
  });
  const user = userEvent.setup();
  render(<App />);
  expect(
    await screen.findByRole("heading", { name: "Journal", level: 1 }),
  ).toBeVisible();
  expect(screen.getAllByRole("main")).toHaveLength(1);
  const main = screen.getByRole("main", { name: "Workspace content" });
  await user.tab();
  const skip = screen.getByRole("link", { name: "Skip to content" });
  expect(skip).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(main).toHaveFocus();
  expect(window.location.hash).toBe("#/history");
  expect(document.title).toBe("Journal · Activity · Florabase");
});

test("SHELL-A11Y-001 UX-31: an unknown address shows Page not found and no current workspace", async () => {
  window.history.replaceState(null, "", "#/nowhere/at-all");
  mockFetch((path) => {
    if (path.endsWith("/session")) return jsonResponse(session);
    if (path.endsWith("/csrf")) return jsonResponse({ csrf_token: "csrf" });
    if (path.endsWith("/health")) return jsonResponse({ status: "ok" });
    return jsonResponse([]);
  });
  render(<App />);
  expect(
    await screen.findByRole("heading", { name: "Page not found", level: 1 }),
  ).toBeVisible();
  const rail = screen.getByRole("navigation", { name: "Workspaces" });
  for (const link of within(rail).getAllByRole("link"))
    expect(link).not.toHaveAttribute("aria-current");
  const main = screen.getByRole("main", { name: "Workspace content" });
  expect(
    within(main).getByRole("link", { name: "Go to Today" }),
  ).toHaveAttribute("href", "#/dashboard");
  expect(
    within(main).getByRole("link", { name: "Open Collection" }),
  ).toHaveAttribute("href", "#/collection");
  expect(within(main).getByRole("link", { name: "Open Help" })).toHaveAttribute(
    "href",
    "#/help",
  );
  expect(window.location.hash).toBe("#/nowhere/at-all");
  await waitFor(() => {
    expect(document.title).toBe("Page not found · Florabase");
  });
});

test.each([
  ["a page with its own guard", "#/plants?action=create&kind=plant", "Label"],
  ["any other form", "#/suppliers?action=create", "Name"],
])(
  "Try again on an offline copy keeps what was typed: %s",
  async (_kind, hash, field) => {
    authenticatedThen((path) =>
      jsonResponse(
        path === "/api/v1/botanical-identities" ? [botanicalIdentity] : [],
      ),
    );
    window.location.hash = hash;
    const user = userEvent.setup();
    render(<App />);
    const input = await screen.findByRole("textbox", {
      name: new RegExp(`^${field}`),
    });
    await user.type(input, "Unsaved draft");
    act(() => {
      notesForThisPage().served(Date.now());
    });
    const retry = await screen.findByRole("button", { name: "Try again" });
    await user.click(retry);
    await answerDiscard(user, "keep");
    expect(input).toBeInTheDocument();
    expect(input).toHaveValue("Unsaved draft");
    await user.click(retry);
    await answerDiscard(user, "discard");
    await waitFor(() => {
      expect(input).not.toBeInTheDocument();
    });
  },
);
