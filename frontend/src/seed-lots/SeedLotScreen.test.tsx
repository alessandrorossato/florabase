import { browserBack, browserForward } from "../test/history";
import { expectFormSection } from "../test/formSections";
import { createMediaQueryList } from "../test/mediaQuery";
import {
  directoryControls,
  selectDirectoryFilter,
  withDirectoryControls,
} from "../test/directoryFilters";
import {
  act,
  fireEvent,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expectInvalidField } from "../components/form/formTestHelpers";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { App } from "../App";
import type { GeographicPlaceResponse } from "../geographic-places/api";
// These cases exercise SeedLot interactions; App.lazy.test.tsx owns chunk loading.
import "./SeedLotScreen";
import { openSection as openWorkspaceSection } from "../test/navigation";
import { answerDiscard, clickOutside } from "../test/discard";

async function openEditSeedLot(user: ReturnType<typeof userEvent.setup>) {
  const edit = await screen.findByRole("button", { name: "Edit seed lot" });
  await user.click(edit);
  return edit;
}

const identity = {
  id: "01900000-0000-7000-8000-000000000101",
  scientific_name: "Clitoria ternatea",
  cultivar_name: null,
  common_name: "Butterfly pea",
  display_label: "Clitoria ternatea",
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};
const secondIdentity = {
  ...identity,
  id: "01900000-0000-7000-8000-000000000102",
  scientific_name: "Solanum quitoense",
  common_name: "Naranjilla",
  display_label: "Solanum quitoense",
};
const supplier = {
  id: "01900000-0000-7000-8000-000000000201",
  name: "Rare Seed House",
  kind: "seller" as const,
  website: null,
  email: null,
  phone: null,
  notes: null,
  retired_at: null as string | null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};
const location = {
  id: "01900000-0000-7000-8000-000000000301",
  name: "Drawer A",
  parent_id: null as string | null,
  display_path: "Seed cabinet → Drawer A",
  retired_at: null as string | null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};
const place = {
  id: "01900000-0000-7000-8000-000000000401",
  name: "Thailand",
  parent_id: null as string | null,
  display_path: "World → Asia → Southeast Asia → Thailand",
  place_kind: "canonical" as const,
  place_type: null,
  provenance_site_count: 0,
  native_range_count: 0,
  direct_usage_count: 0,
  subtree_provenance_site_count: 0,
  subtree_direct_usage_count: 0,
  subtree_native_range_count: 0,
  subtree_supplier_count: 0,
  supplier_count: 0,
  source_name: "unicode_cldr",
  source_version: "48.2.1",
  source_code_type: "iso_3166_1_alpha_2",
  source_code: "TH",
  retired_at: null as string | null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};

function lot(overrides: Record<string, unknown> = {}) {
  return {
    id: "01900000-0000-7000-8000-000000000501",
    botanical_identity_id: identity.id,
    botanical_identity: {
      id: identity.id,
      display_label: identity.display_label,
    },
    label: "Blue packet",
    source_kind: "purchased",
    source_detail: null,
    supplier_id: supplier.id,
    supplier: { id: supplier.id, name: supplier.name },
    material_provenance_place_id: place.id,
    material_provenance: { id: place.id, display_path: place.display_path },
    acquisition_date: { precision: "year", year: 2024 },
    harvest_date: null,
    quantity: {
      value: "50",
      kind: "seed_count",
      unit: null,
      is_approximate: false,
    },
    expected_viability_until: null,
    location_id: location.id,
    location: { id: location.id, display_path: location.display_path },
    lifecycle: "active",
    notes: "Keep dry.",
    created_at: "2026-08-31T10:00:00Z",
    updated_at: "2026-08-31T10:00:00Z",
    ...overrides,
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Handler = (
  path: string,
  init?: RequestInit,
) => Response | Promise<Response> | undefined;

function requestBody(init?: RequestInit): string {
  if (typeof init?.body !== "string") throw new Error("Expected JSON body");
  return init.body;
}

function mockApi(handler: Handler) {
  return vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (path.endsWith("/auth/session"))
      return Promise.resolve(
        json({
          user_id: "user",
          login_name: "owner",
          display_name: "Owner",
          owner: true,
        }),
      );
    if (path.endsWith("/auth/csrf"))
      return Promise.resolve(json({ csrf_token: "csrf" }));
    if (path === "/api/v1/provenance-sites") return Promise.resolve(json([]));
    if (path.endsWith("/health"))
      return Promise.resolve(json({ status: "ok" }));
    if (path.endsWith("/moves") && (!init?.method || init.method === "GET"))
      return Promise.resolve(json({ items: [], recorded_since: null }));
    const response = handler(path, init);
    if (!response) throw new Error(`Unhandled request: ${path}`);
    return Promise.resolve(response);
  });
}

function directoryHandler(seedLots: unknown[], custom?: Handler): Handler {
  return (path, init) => {
    if (custom) {
      const result = custom(path, init);
      if (result !== undefined) return result;
    }
    if (path.startsWith("/api/v1/orders?"))
      return json({ items: [], total: 0, offset: 0, limit: 50 });
    if (
      path === "/api/v1/botanical-identities" &&
      (!init?.method || init.method === "GET")
    )
      return json([identity, secondIdentity]);
    if (
      path === "/api/v1/seed-lots" &&
      (!init?.method || init.method === "GET")
    )
      return json(seedLots);
    if (
      path === "/api/v1/suppliers" &&
      (!init?.method || init.method === "GET")
    )
      return json([supplier]);
    if (
      path === "/api/v1/locations" &&
      (!init?.method || init.method === "GET")
    )
      return json([location]);
    if (
      path === "/api/v1/geographic-places" &&
      (!init?.method || init.method === "GET")
    )
      return json([place]);
    throw new Error(`Unexpected request: ${path} ${init?.method ?? "GET"}`);
  };
}

function setViewportMatches(matches: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    createMediaQueryList(query, matches),
  );
  // Layouts that follow the viewport (MOBILE-UX-001 phone toolbar) re-read it on resize.
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

async function openSeeds() {
  // Existing interaction cases exercise the list-to-detail mobile path.
  setViewportMatches(true);
  const user = userEvent.setup();
  render(<App />);
  await openWorkspaceSection(user, "Seeds");
  await screen.findByRole("heading", { name: "Seeds", level: 1 });
  return user;
}

/** Sections are always visible; wait for the form instead of opening one. */
async function openSection(
  _user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  expect(
    await screen.findByRole("region", {
      name: name === "Essentials" ? /^(Essentials|Identity)$/ : name,
    }),
  ).toBeVisible();
}

async function chooseReference(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  option: string,
) {
  const section = label.includes("Storage")
    ? "Inventory"
    : label.includes("Supplier")
      ? "Acquisition"
      : label.includes("provenance")
        ? "Origin"
        : "Essentials";
  await openSection(user, section);
  const picker = screen.getByRole("combobox", { name: label });
  await user.click(picker);
  await user.click(
    await screen.findByRole("option", {
      name: new RegExp(option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    }),
  );
}

beforeEach(() => {
  window.history.replaceState(null, "", "#/dashboard");
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "#/dashboard");
});

test("Seeds navigation exposes the collection loading and global empty states", async () => {
  mockApi((path, init) => {
    if (
      path === "/api/v1/botanical-identities" &&
      (!init?.method || init.method === "GET")
    )
      return json([]);
    if (path === "/api/v1/seed-lots")
      return new Promise<Response>(() => undefined);
    if (
      path === "/api/v1/suppliers" ||
      path === "/api/v1/locations" ||
      path === "/api/v1/geographic-places"
    )
      return json([]);
    throw new Error(`Unexpected request: ${path}`);
  });
  await openSeeds();
  expect(
    within(
      screen.getByRole("navigation", { name: "Primary navigation" }),
    ).getByRole("link", { name: "Seeds" }),
  ).toHaveAttribute("aria-current", "page");
  expect(await screen.findByText("Loading seed inventory…")).toHaveAttribute(
    "role",
    "status",
  );

  cleanup();
  vi.restoreAllMocks();
  mockApi(directoryHandler([]));
  const user = await openSeeds();
  expect(
    await screen.findByRole("heading", { name: "No seeds recorded yet" }),
  ).toBeInTheDocument();
  const newLot = screen.getByRole("button", { name: "New seed lot" });
  expect(newLot).toHaveAttribute("aria-expanded", "false");
  expect(
    screen.queryByRole("combobox", { name: "Botanical identity" }),
  ).not.toBeInTheDocument();
  await user.click(newLot);
  expect(
    screen.queryByRole("button", { name: "New seed lot" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toHaveFocus();
  const creationPanel = screen.getByRole("region", {
    name: "Seed lot detail and editor",
  });
  expect(creationPanel).toHaveClass("seed-creation-panel");
  expect(creationPanel.parentElement).toHaveClass("ui-record-detail-workspace");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: "New seed lot" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  expect(screen.getByRole("button", { name: "New seed lot" })).toHaveFocus();
});

test("inventory preserves API ordering and composes active/history/all with useful text search", async () => {
  const exhausted = lot({
    id: "01900000-0000-7000-8000-000000000502",
    botanical_identity_id: secondIdentity.id,
    botanical_identity: {
      id: secondIdentity.id,
      display_label: secondIdentity.display_label,
    },
    label: "Old harvest",
    lifecycle: "exhausted",
    quantity: { value: "0", kind: "weight", unit: "g", is_approximate: false },
  });
  mockApi(directoryHandler([lot(), exhausted]));
  const user = await openSeeds();
  const list = await screen.findByRole("list", { name: "Seed inventory" });
  expect(within(list).getAllByRole("link")[0]).toHaveTextContent(
    "Clitoria ternatea",
  );
  expect(screen.queryByText("Solanum quitoense")).not.toBeInTheDocument();

  await selectDirectoryFilter(user, "Lifecycle", "history");
  expect(screen.getByText("Solanum quitoense")).toBeInTheDocument();
  expect(screen.queryByText("Clitoria ternatea")).not.toBeInTheDocument();
  await selectDirectoryFilter(user, "Lifecycle", "all");
  await user.type(
    screen.getByLabelText("Search seed inventory"),
    "Rare Seed House",
  );
  expect(screen.getByText("Clitoria ternatea")).toBeInTheDocument();
  await user.clear(screen.getByLabelText("Search seed inventory"));
  await user.type(
    screen.getByLabelText("Search seed inventory"),
    "does-not-exist",
  );
  expect(
    screen.getByRole("heading", { name: "No matching seed lots" }),
  ).toBeInTheDocument();
});

test("FN-02 Seeds sort by name and date survives pagination and the URL", async () => {
  // 25 lots in scrambled API order; lot n is acquired in 2000 + n, lot 7 undated.
  const order = [
    7, 3, 25, 12, 1, 18, 9, 22, 5, 14, 2, 20, 11, 24, 6, 16, 8, 23, 4, 13, 10,
    19, 15, 21, 17,
  ];
  mockApi(
    directoryHandler(
      order.map((n) =>
        lot({
          id: `01900000-0000-7000-8000-${String(n).padStart(12, "0")}`,
          label: `Lot ${String(n).padStart(2, "0")}`,
          acquisition_date:
            n === 7 ? null : { precision: "year", year: 2000 + n },
        }),
      ),
    ),
  );
  const user = await openSeeds();
  const list = await screen.findByRole("list", { name: "Seed inventory" });
  const first = () =>
    within(screen.getByRole("list", { name: "Seed inventory" })).getAllByRole(
      "listitem",
    )[0];
  expect(first()).toHaveTextContent("Lot 07");
  expect(list).toBeInTheDocument();

  const sort = (await directoryControls(user)).getByRole("combobox", {
    name: "Sort by",
  });
  await user.selectOptions(sort, "name_desc");
  expect(window.location.hash).toContain("sort=name_desc");
  expect(first()).toHaveTextContent("Lot 25");
  await user.click(screen.getByRole("button", { name: "Next page" }));
  expect(first()).toHaveTextContent("Lot 05");

  await user.selectOptions(sort, "newest");
  expect(first()).toHaveTextContent("Lot 25");
  await user.click(screen.getByRole("button", { name: "Next page" }));
  // Undated lots stay last in either direction.
  expect(
    within(screen.getByRole("list", { name: "Seed inventory" }))
      .getAllByRole("listitem")
      .at(-1),
  ).toHaveTextContent("Lot 07");

  await user.selectOptions(sort, "oldest");
  expect(first()).toHaveTextContent("Lot 01");
  await user.selectOptions(sort, "name");
  expect(first()).toHaveTextContent("Lot 01");
});

test("reselecting Seeds clears selection, search and lifecycle filter without reloading", async () => {
  mockApi(directoryHandler([lot()]));
  const user = await openSeeds();
  setViewportMatches(false);
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Blue packet/,
    }),
  );
  await assertDedicatedDetails();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  await selectDirectoryFilter(user, "Lifecycle", "all");
  await user.type(screen.getByLabelText("Search seed inventory"), "Blue");
  await openWorkspaceSection(user, "Seeds");
  expect(window.location.hash).toBe("#/seeds");
  expect(await screen.findByLabelText("Search seed inventory")).toHaveValue("");
  expect(
    screen.getByRole("button", { name: "Remove lifecycle filter" }),
  ).toHaveTextContent("Active");
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
});

test("reselecting Seeds protects an edited form until changes are discarded", async () => {
  mockApi(directoryHandler([lot()]));
  const user = await openSeeds();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Blue packet/,
    }),
  );
  await assertDedicatedDetails();
  await openEditSeedLot(user);
  await user.type(screen.getByLabelText("Lot label"), " changed");
  await openWorkspaceSection(user, "Seeds");
  await answerDiscard(user, "keep");
  expect(screen.getByLabelText("Lot label")).toHaveValue("Blue packet changed");
  await openWorkspaceSection(user, "Seeds");
  await answerDiscard(user, "discard");
  expect(window.location.hash).toBe("#/seeds");
  expect(
    screen.queryByRole("button", { name: "Save changes" }),
  ).not.toBeInTheDocument();
});

test("inventory and Details distinguish exact, approximate, unknown and exhausted quantities", async () => {
  const records = [
    lot(),
    lot({
      id: "approx",
      label: "Approximate packet",
      quantity: {
        value: "25",
        kind: "seed_count",
        unit: null,
        is_approximate: true,
      },
    }),
    lot({ id: "unknown", label: "Unknown packet", quantity: null }),
    lot({
      id: "exhausted",
      label: "Exhausted packet",
      lifecycle: "exhausted",
      quantity: {
        value: "0",
        kind: "seed_count",
        unit: null,
        is_approximate: false,
      },
    }),
  ];
  mockApi(directoryHandler(records));
  const user = await openSeeds();
  setViewportMatches(false);
  await selectDirectoryFilter(user, "Lifecycle", "all");
  const list = await screen.findByRole("list", { name: "Seed inventory" });
  expect(
    within(list).getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Blue packet/,
    }),
  ).toHaveTextContent("50 seeds remaining");
  expect(
    within(list).getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Approximate packet/,
    }),
  ).toHaveTextContent("About 25 seeds");
  expect(
    within(list).getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Unknown packet/,
    }),
  ).toHaveTextContent("Quantity unknown");
  expect(
    within(list).getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Exhausted packet/,
    }),
  ).toHaveTextContent("0 seedsRecorded quantity");
  expect(list).not.toHaveTextContent(/% used/);
  await user.click(
    within(list).getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Blue packet/,
    }),
  );
  await assertDedicatedDetails();
  expect(
    screen.getByRole("region", { name: "Seed lot detail" }),
  ).toHaveTextContent("50 seeds");
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  await user.click(
    screen.getByRole("button", { name: "Create or record for Blue packet" }),
  );
  expect(
    screen.getByRole("link", { name: "Start sowing from Blue packet" }),
  ).toHaveAttribute("href", `#/sowings?action=start&seedLot=${lot().id}`);
  await user.keyboard("{Escape}");
  await user.click(
    within(screen.getByRole("list", { name: "Seed inventory" })).getByRole(
      "link",
      {
        name: /^(?!Create or record for |Open details |Edit ).*Exhausted packet/,
      },
    ),
  );
  await assertDedicatedDetails();
  expect(
    screen.queryByRole("link", { name: "Start sowing" }),
  ).not.toBeInTheDocument();
});

test("selection shows complete details without internal identifiers and opens coherent editing", async () => {
  mockApi(directoryHandler([lot()]));
  const user = await openSeeds();
  const inventory = await screen.findByRole("region", {
    name: "Seed lot inventory",
  });
  expect(
    screen.queryByRole("region", { name: "Seed lot detail and editor" }),
  ).not.toBeInTheDocument();
  expect(inventory).toHaveClass("seed-master");
  expect(inventory.parentElement).toHaveClass("ui-directory-workspace");
  expect(screen.getByRole("button", { name: "New seed lot" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  const selectedRow = screen.getByRole("link", {
    name: /Clitoria ternatea/,
  });
  await user.click(selectedRow);
  await assertDedicatedDetails();
  expect(
    document.querySelector(".ui-directory-records"),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("region", { name: "Seed lot detail and editor" }),
  ).toHaveClass("seed-detail-pane");
  const detail = screen
    .getByRole("heading", { name: "Blue packet" })
    .closest("section");
  const header = screen
    .getByRole("heading", { name: "Blue packet" })
    .closest("header");
  if (!header) throw new Error("The record heading must belong to its header.");
  expect(
    within(header).getByRole("link", { name: "Clitoria ternatea" }),
  ).toHaveAttribute("href", `#/identities/${lot().botanical_identity.id}`);
  expect(
    screen.getByRole("navigation", { name: "Breadcrumb" }),
  ).not.toHaveTextContent("Clitoria ternatea");
  expect(detail).toHaveTextContent("Purchased");
  expect(detail).toHaveTextContent("Rare Seed House");
  expect(detail).toHaveTextContent("World → Asia");
  expect(detail).toHaveTextContent("2024");
  expect(detail).not.toHaveTextContent("01900000");
  expect(screen.getByRole("link", { name: "Start sowing" })).toHaveAttribute(
    "href",
    `#/sowings?action=start&seedLot=${lot().id}`,
  );
  await openEditSeedLot(user);
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Next" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Edit Blue packet" }).closest("header"),
  ).toHaveTextContent("Clitoria ternatea");
  expect(screen.getByLabelText("Lifecycle")).toHaveValue("active");
  expect(screen.getByRole("textbox", { name: "Notes" })).toBeVisible();
  expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  for (const label of [
    "Essentials",
    "Inventory",
    "Acquisition",
    "Origin",
    "Seed details",
  ]) {
    await openSection(user, label);
    expect(screen.getByRole("button", { name: "Save changes" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
  }
  await openSection(user, "Origin");
  expect(screen.getByLabelText("Material provenance")).toHaveValue(
    place.display_path,
  );
  await openSection(user, "Inventory");
  // MOVE-001: the edit form shows the location read-only; Move… changes it with history.
  expect(screen.queryByLabelText("Storage location")).not.toBeInTheDocument();
  expect(document.querySelector(".location-readonly")).toHaveTextContent(
    location.display_path,
  );
  expect(
    screen.getAllByRole("button", { name: "Move…" }).length,
  ).toBeGreaterThan(0);
  await user.click(screen.getByText("Correct location without history"));
  expect(screen.getByRole("note")).toHaveTextContent(/no move is recorded/);
  expect(screen.getByLabelText("Storage location")).toHaveValue(
    location.display_path,
  );
  await openSection(user, "Seed details");
  await user.type(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "Edit retained note",
  );
  await openSection(user, "Origin");
  await openSection(user, "Seed details");
  expect(screen.getByLabelText("Notes", { selector: "textarea" })).toHaveValue(
    "Keep dry.Edit retained note",
  );
});

test("authenticated SeedLot deep link opens existing detail with its label action", async () => {
  const user = userEvent.setup();
  const record = lot();
  window.location.hash = `#/seeds/${record.id}`;
  mockApi(directoryHandler([record]));
  render(<App />);
  const actionsBtn = await screen.findByRole("button", { name: "Actions" });
  expect(actionsBtn).toBeVisible();
  await user.click(actionsBtn);
  expect(screen.getByRole("button", { name: "Edit seed lot" })).toBeVisible();
  expect(
    await screen.findByRole("menuitem", { name: "Print label" }),
  ).toHaveAttribute("href", `#/labels?kind=seed-lot&record=${record.id}`);
});

test("guided sowing distinguishes no adjustment, exact partial use and use-all", async () => {
  const record = lot({
    quantity: {
      value: "10",
      kind: "seed_count",
      unit: null,
      is_approximate: false,
    },
  });
  window.location.hash = `#/sowings?action=start&seedLot=${record.id}`;
  mockApi(directoryHandler([record]));
  const user = userEvent.setup();
  render(<App />);
  expect(
    await screen.findByRole(
      "heading",
      { name: "Source seed lot" },
      { timeout: 10_000 },
    ),
  ).toBeInTheDocument();
  expect(screen.getByText("10 seeds")).toBeInTheDocument();
  expectFormSection("Material & location");
  await user.type(screen.getByLabelText("Amount"), "3");
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Review seed usage" }));
  expect(
    screen.getByRole("radio", { name: /Keep inventory unchanged/ }),
  ).toBeChecked();
  expect(
    screen.getByText("The source quantity and lifecycle will stay unchanged."),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("radio", { name: /Use part of the lot/ }));
  expect(
    screen.getByText(/7 seeds will remain in the source lot/),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("radio", { name: /Use the whole lot/ }),
  ).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Back to details" }));
  expectFormSection("Material & location");
  await user.clear(screen.getByLabelText("Amount"));
  expectFormSection("Material & location");
  await user.type(screen.getByLabelText("Amount"), "10");
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Review seed usage" }));
  await user.click(screen.getByRole("radio", { name: /Use the whole lot/ }));
  expect(screen.getByText(/source will become exhausted/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Start sowing" })).toBeEnabled();
});

test("guided sowing asks for a resulting estimate only after approximate partial use", async () => {
  const record = lot({
    quantity: {
      value: "25",
      kind: "seed_count",
      unit: null,
      is_approximate: true,
    },
  });
  window.location.hash = `#/sowings?action=start&seedLot=${record.id}`;
  mockApi(directoryHandler([record]));
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole(
    "heading",
    { name: "Source seed lot" },
    { timeout: 10_000 },
  );
  expectFormSection("Material & location");
  await user.type(screen.getByLabelText("Amount"), "3");
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Review seed usage" }));
  expect(screen.queryByLabelText("Resulting estimate")).not.toBeInTheDocument();
  await user.click(screen.getByRole("radio", { name: /Use part of the lot/ }));
  expect(screen.getByLabelText("Resulting estimate")).toHaveValue("25");
  expect(
    screen.getByText(
      /resulting source estimate must be confirmed as about 25 seeds/,
    ),
  ).toBeInTheDocument();
  expect(screen.queryByText(/% used/)).not.toBeInTheDocument();
});

test("guided sowing leaves unknown source quantity unknown", async () => {
  const record = lot({ quantity: null });
  window.location.hash = `#/sowings?action=start&seedLot=${record.id}`;
  mockApi(directoryHandler([record]));
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole(
    "heading",
    { name: "Source seed lot" },
    { timeout: 10_000 },
  );
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Review seed usage" }));
  await user.click(
    screen.getByRole("radio", {
      name: /Record partial use; quantity stays unknown/,
    }),
  );
  expect(
    screen.getByText(/source quantity will remain unknown/),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText("Resulting estimate")).not.toBeInTheDocument();
});

test("layered help explains ambiguous SeedLot fields without adding chrome to Notes", async () => {
  mockApi(directoryHandler([]));
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));

  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toHaveAccessibleDescription(/does not establish lineage/i);
  await openSection(user, "Inventory");
  expect(
    screen.getByRole("group", { name: /Quantity/ }),
  ).toHaveAccessibleDescription(
    /leave the quantity empty rather than guessing/i,
  );
  await openSection(user, "Acquisition");
  await user.click(screen.getByRole("radio", { name: "Bought" }));
  expect(
    screen.getByRole("combobox", { name: "Supplier" }),
  ).toHaveAccessibleDescription(/does not establish its biological origin/i);
  await openSection(user, "Inventory");
  expect(
    screen.getByRole("combobox", { name: "Storage location" }),
  ).toHaveAccessibleDescription(/currently kept.*not where it originated/i);

  await openSection(user, "Seed details");
  await openSection(user, "Origin");
  expect(
    screen.getByRole("combobox", { name: "Material provenance" }),
  ).toHaveAccessibleDescription(
    /not its Supplier or current storage location/i,
  );
  await openSection(user, "Acquisition");
  const acquisitionDate = screen.getByRole("group", {
    name: "Acquisition date",
  });
  expect(
    within(acquisitionDate).getByLabelText("Acquisition date precision"),
  ).toHaveAccessibleDescription(/do not invent a missing month or day/i);
  expect(
    screen.getByLabelText("Notes", { selector: "textarea" }),
  ).not.toHaveAttribute("aria-describedby");
});

test("minimal fast entry submits only known user information and uses authoritative refresh", async () => {
  let submitted: unknown;
  const created = lot({
    label: null,
    quantity: null,
    source_kind: "unknown",
    supplier_id: null,
    supplier: null,
    material_provenance_place_id: null,
    material_provenance: null,
    acquisition_date: null,
    location_id: null,
    location: null,
    notes: null,
  });
  let lots: unknown[] = [];
  mockApi(
    directoryHandler(lots, (path, init) => {
      if (path === "/api/v1/seed-lots" && init?.method === "POST") {
        submitted = JSON.parse(requestBody(init));
        lots = [created];
        return json(created, 201);
      }
      if (
        path === "/api/v1/seed-lots" &&
        (!init?.method || init.method === "GET")
      )
        return json(lots);
      return undefined;
    }),
  );
  const user = await openSeeds();
  const newLot = await screen.findByRole("button", {
    name: "New seed lot",
  });
  await user.click(newLot);
  expect(
    screen.queryByRole("button", { name: "New seed lot" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toHaveFocus();
  expect(
    screen.queryByRole("tablist", { name: "Form sections" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Next" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Back" }),
  ).not.toBeInTheDocument();
  for (const name of [
    "Identity",
    "Inventory",
    "Acquisition",
    "Origin",
    "Seed details",
  ])
    expect(screen.getByRole("heading", { name })).toBeVisible();
  expect(screen.getByLabelText("Lot label")).toBeVisible();
  expect(
    screen.getByLabelText("Notes", { selector: "textarea" }),
  ).toBeVisible();
  await chooseReference(user, "Botanical identity", "Clitoria ternatea");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await screen.findByText("Seed lot was added to the collection.");
  expect(submitted).toMatchObject({
    botanical_identity_id: identity.id,
    lifecycle: "active",
    source_kind: "unknown",
    quantity: null,
    acquisition_date: null,
  });
  expect(
    screen.queryByRole("button", { name: "New seed lot" }),
  ).not.toBeInTheDocument();
  await waitFor(() => {
    expect(
      screen.getByRole("heading", { name: "Butterfly pea" }),
    ).toHaveFocus();
  });
  expect(
    within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole(
      "link",
      { name: "Seeds" },
    ),
  ).toHaveAttribute("href", "#/seeds");
});

test("UX-ENTRY-001 Save and add another keeps the create form open with the identity", async () => {
  const submitted: Record<string, unknown>[] = [];
  let lots: unknown[] = [];
  mockApi(
    directoryHandler(lots, (path, init) => {
      if (path === "/api/v1/seed-lots" && init?.method === "POST") {
        const body = JSON.parse(requestBody(init)) as Record<string, unknown>;
        submitted.push(body);
        const created = lot({
          id: `01900000-0000-7000-8000-00000000060${String(submitted.length)}`,
          label: body.label,
        });
        lots = [...lots, created];
        return json(created, 201);
      }
      if (
        path === "/api/v1/seed-lots" &&
        (!init?.method || init.method === "GET")
      )
        return json(lots);
      return undefined;
    }),
  );
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await chooseReference(user, "Botanical identity", "Clitoria ternatea");
  await user.type(screen.getByLabelText("Lot label"), "First packet");
  await user.click(
    screen.getByRole("button", { name: "Save and add another" }),
  );
  expect(
    await screen.findByText(
      "Seed lot was added to the collection. Add the next one.",
    ),
  ).toHaveAttribute("role", "status");
  expect(screen.getByRole("heading", { name: "Add seed lot" })).toBeVisible();
  expect(screen.getByLabelText("Lot label")).toHaveValue("");
  const identityPicker = screen.getByRole("combobox", {
    name: "Botanical identity",
  });
  expect(identityPicker).toHaveValue(identity.display_label);
  await waitFor(() => {
    expect(identityPicker).toHaveFocus();
  });
  await user.type(screen.getByLabelText("Lot label"), "Second packet");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await screen.findByText("Seed lot was added to the collection.");
  expect(submitted.map((body) => body.label)).toEqual([
    "First packet",
    "Second packet",
  ]);
  expect(submitted[1]).toMatchObject({ botanical_identity_id: identity.id });
  expect(
    screen.queryByRole("button", { name: "Save and add another" }),
  ).not.toBeInTheDocument();
});

test("full entry maps count, approximate g/mg quantity, Other source, references, and every date precision", async () => {
  const payloads: Record<string, unknown>[] = [];
  let lots: unknown[] = [];
  mockApi(
    directoryHandler(lots, (path, init) => {
      if (path === "/api/v1/seed-lots" && init?.method === "POST") {
        const body = JSON.parse(requestBody(init)) as Record<string, unknown>;
        payloads.push(body);
        const created = lot({
          ...body,
          id: `lot-${String(payloads.length)}`,
        });
        lots = [created];
        return json(created, 201);
      }
      if (
        path === "/api/v1/seed-lots" &&
        (!init?.method || init.method === "GET")
      )
        return json(lots);
      return undefined;
    }),
  );
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await chooseReference(user, "Botanical identity", "Clitoria ternatea");
  await user.type(screen.getByLabelText("Lot label"), "Fresh blue");
  await openSection(user, "Inventory");
  await user.type(screen.getByLabelText("Quantity value"), "2.5");
  await openSection(user, "Inventory");
  await user.selectOptions(screen.getByLabelText("Quantity unit"), "g");
  await openSection(user, "Inventory");
  await user.click(screen.getByLabelText("Approximately"));
  await openSection(user, "Acquisition");
  await user.click(screen.getByRole("button", { name: "Something else…" }));
  await openSection(user, "Acquisition");
  await user.type(screen.getByLabelText("Source detail"), "Community swap");
  await chooseReference(user, "Supplier", "Rare Seed House");
  await chooseReference(user, "Storage location", "Seed cabinet → Drawer A");
  await openSection(user, "Seed details");
  await chooseReference(user, "Material provenance", place.display_path);
  await openSection(user, "Acquisition");
  await user.selectOptions(
    screen.getByLabelText("Acquisition date precision", {
      selector: "#acquisition-precision",
    }),
    "year",
  );
  await openSection(user, "Acquisition");
  await user.clear(
    screen.getByLabelText("Year", { selector: "#acquisition-year" }),
  );
  await openSection(user, "Acquisition");
  await user.type(
    screen.getByLabelText("Year", { selector: "#acquisition-year" }),
    "2024",
  );
  await openSection(user, "Acquisition");
  await user.selectOptions(
    screen.getByLabelText("Harvest date precision", {
      selector: "#harvest-precision",
    }),
    "month",
  );
  await openSection(user, "Seed details");
  await user.clear(
    screen.getByLabelText("Year", { selector: "#harvest-year" }),
  );
  await openSection(user, "Seed details");
  await user.type(
    screen.getByLabelText("Year", { selector: "#harvest-year" }),
    "2023",
  );
  // Month and day are typed: the field no longer fills an unknown part with 1.
  await openSection(user, "Seed details");
  await user.type(
    screen.getByLabelText("Month", { selector: "#harvest-month" }),
    "1",
  );
  await openSection(user, "Seed details");
  await user.selectOptions(
    screen.getByLabelText("Expected viability until precision", {
      selector: "#viability-precision",
    }),
    "day",
  );
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  expect(
    (await screen.findAllByText(/Expected viability until is incomplete/))
      .length,
  ).toBeGreaterThan(0);
  expect(payloads).toHaveLength(0);
  for (const [part, text] of [
    ["year", "2027"],
    ["month", "3"],
    ["day", "31"],
  ] as const) {
    await openSection(user, "Seed details");
    await user.type(
      screen.getByLabelText(part[0].toUpperCase() + part.slice(1), {
        selector: `#viability-${part}`,
      }),
      text,
    );
  }
  await openSection(user, "Seed details");
  await user.type(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "Cool dry storage",
  );
  await openSection(user, "Essentials");
  expect(
    screen.getByLabelText("Notes", { selector: "textarea" }),
  ).toBeVisible();
  await openSection(user, "Seed details");
  expect(screen.getByLabelText("Notes", { selector: "textarea" })).toHaveValue(
    "Cool dry storage",
  );
  expect(
    screen.getByLabelText("Acquisition date precision", {
      selector: "#acquisition-precision",
    }),
  ).toHaveValue("year");
  expect(
    screen.getByLabelText("Year", { selector: "#acquisition-year" }),
  ).toHaveValue(2024);
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await screen.findByText("Seed lot was added to the collection.");
  expect(screen.getByRole("link", { name: "Rare Seed House" })).toHaveAttribute(
    "href",
    `#/suppliers/${supplier.id}`,
  );
  expect(payloads[0]).toMatchObject({
    quantity: { value: "2.5", kind: "weight", unit: "g", is_approximate: true },
    source_kind: "other",
    source_detail: "Community swap",
    supplier_id: supplier.id,
    location_id: location.id,
    material_provenance_place_id: place.id,
    acquisition_date: { precision: "year", year: 2024 },
    harvest_date: { precision: "month", year: 2023, month: 1 },
    expected_viability_until: {
      precision: "day",
      year: 2027,
      month: 3,
      day: 31,
    },
  });
});

// ACQUISITION-001 payload equality: each answer sets only the source_kind the old Source
// select set; "Collected in the wild" adds a W acquisition, other answers add none.
test.each([
  { answer: "Bought", source: "purchased", detail: null, wild: false },
  {
    answer: "Gift or swap",
    source: "gift_exchange",
    detail: null,
    wild: false,
  },
  {
    answer: "My own seed or cutting",
    source: "collection_produced",
    detail: null,
    wild: false,
  },
  {
    answer: "Collected in the wild",
    source: "self_collected",
    detail: null,
    wild: true,
  },
  { answer: "Unknown", source: "unknown", detail: null, wild: false },
  { answer: "Something else…", source: "other", detail: "Swap", wild: false },
])(
  "ACQUISITION-001 $answer keeps the SeedLot source columns",
  async ({ answer, source, detail, wild }) => {
    let submitted: Record<string, unknown> | null = null;
    let lots: unknown[] = [];
    mockApi(
      directoryHandler(lots, (path, init) => {
        if (path === "/api/v1/acquisitions/accession-preview")
          return json({ template: null, next_accession_number: null });
        if (path === "/api/v1/seed-lots" && init?.method === "POST") {
          submitted = JSON.parse(requestBody(init)) as Record<string, unknown>;
          const created = lot({ ...submitted, id: "question-lot" });
          lots = [created];
          return json(created, 201);
        }
        if (
          path === "/api/v1/seed-lots" &&
          (!init?.method || init.method === "GET")
        )
          return json(lots);
        return undefined;
      }),
    );
    const user = await openSeeds();
    await user.click(
      await screen.findByRole("button", { name: "New seed lot" }),
    );
    await chooseReference(user, "Botanical identity", "Clitoria ternatea");
    await openSection(user, "Acquisition");
    if (answer === "Something else…") {
      await user.click(screen.getByRole("button", { name: answer }));
      await openSection(user, "Acquisition");
      await user.type(screen.getByLabelText("Source detail"), "Swap");
    } else {
      await user.click(screen.getByRole("radio", { name: answer }));
    }
    if (wild) {
      await openSection(user, "Acquisition");
      await user.type(screen.getByLabelText("Accession number"), "W-7");
    }
    await openSection(user, "Seed details");
    await user.click(screen.getByRole("button", { name: "Add seed lot" }));
    await screen.findByText("Seed lot was added to the collection.");
    expect(submitted).toMatchObject({
      source_kind: source,
      source_detail: detail,
      supplier_id: null,
      order_id: null,
    });
    if (wild)
      expect(submitted).toHaveProperty("acquisition", {
        accession_number: "W-7",
        provenance_type: "W",
        collector: null,
        collector_number: null,
        permit_reference: null,
      });
    else expect(submitted).not.toHaveProperty("acquisition");
  },
);

test("ACQUISITION-001 an optional accession on Bought records a U acquisition", async () => {
  let submitted: Record<string, unknown> | null = null;
  let lots: unknown[] = [];
  mockApi(
    directoryHandler(lots, (path, init) => {
      if (path === "/api/v1/acquisitions/accession-preview")
        return json({
          template: "{year}-{seq:04}",
          next_accession_number: "2026-0003",
        });
      if (path === "/api/v1/seed-lots" && init?.method === "POST") {
        submitted = JSON.parse(requestBody(init)) as Record<string, unknown>;
        const created = lot({ ...submitted, id: "accession-lot" });
        lots = [created];
        return json(created, 201);
      }
      if (
        path === "/api/v1/seed-lots" &&
        (!init?.method || init.method === "GET")
      )
        return json(lots);
      return undefined;
    }),
  );
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await chooseReference(user, "Botanical identity", "Clitoria ternatea");
  await openSection(user, "Acquisition");
  await user.click(screen.getByRole("radio", { name: "Bought" }));
  const accessionDetails = screen
    .getByText("Accession details")
    .closest("details");
  if (!accessionDetails) throw new Error("Expected Accession details");
  await user.click(screen.getByText("Accession details"));
  expect(await screen.findByPlaceholderText("Next: 2026-0003")).toBeVisible();
  await user.selectOptions(
    within(accessionDetails).getByLabelText("Origin"),
    "U",
  );
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await screen.findByText("Seed lot was added to the collection.");
  expect(submitted).toMatchObject({
    source_kind: "purchased",
    acquisition: { accession_number: null, provenance_type: "U" },
  });
});

test("milligram weight maps cleanly and leaving Other clears its detail", async () => {
  let submitted: Record<string, unknown> | null = null;
  let lots: unknown[] = [];
  mockApi(
    directoryHandler(lots, (path, init) => {
      if (path === "/api/v1/seed-lots" && init?.method === "POST") {
        submitted = JSON.parse(requestBody(init)) as Record<string, unknown>;
        const created = lot({ ...submitted, id: "mg-lot" });
        lots = [created];
        return json(created, 201);
      }
      if (
        path === "/api/v1/seed-lots" &&
        (!init?.method || init.method === "GET")
      )
        return json(lots);
      return undefined;
    }),
  );
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await chooseReference(user, "Botanical identity", "Clitoria ternatea");
  await openSection(user, "Inventory");
  await user.type(screen.getByLabelText("Quantity value"), "125");
  await openSection(user, "Inventory");
  await user.selectOptions(screen.getByLabelText("Quantity unit"), "mg");
  await openSection(user, "Acquisition");
  await user.click(screen.getByRole("button", { name: "Something else…" }));
  await openSection(user, "Acquisition");
  await user.type(screen.getByLabelText("Source detail"), "Old note");
  await openSection(user, "Acquisition");
  await user.click(screen.getByRole("radio", { name: "Bought" }));
  expect(screen.queryByLabelText("Source detail")).not.toBeInTheDocument();
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await screen.findByText("Seed lot was added to the collection.");
  expect(submitted).toMatchObject({
    quantity: {
      value: "125",
      kind: "weight",
      unit: "mg",
      is_approximate: false,
    },
    source_kind: "purchased",
    source_detail: null,
  });
});

test("historical exhausted zero is valid while active zero is explained before submission", async () => {
  let postCalls = 0;
  let lots: unknown[] = [];
  const exhausted = lot({
    lifecycle: "exhausted",
    quantity: {
      value: "0",
      kind: "seed_count",
      unit: null,
      is_approximate: false,
    },
  });
  mockApi(
    directoryHandler(lots, (path, init) => {
      if (path === "/api/v1/seed-lots" && init?.method === "POST") {
        postCalls += 1;
        lots = [exhausted];
        return json(exhausted, 201);
      }
      if (
        path === "/api/v1/seed-lots" &&
        (!init?.method || init.method === "GET")
      )
        return json(lots);
      return undefined;
    }),
  );
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await chooseReference(user, "Botanical identity", "Clitoria ternatea");
  await openSection(user, "Inventory");
  await user.type(screen.getByLabelText("Quantity value"), "0");
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await expectInvalidField(
    screen.getByLabelText("Quantity value"),
    /only valid for an exhausted lot/,
  );
  expect(
    screen.queryByRole("button", { name: "New seed lot" }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Quantity value")).toHaveValue("0");
  expect(postCalls).toBe(0);
  await openSection(user, "Seed details");
  await user.selectOptions(screen.getByLabelText("Lifecycle"), "exhausted");
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await screen.findByText("Seed lot was added to the collection.");
  expect(postCalls).toBe(1);
});

test("ACQUISITION-001 a self-collected lot with its own W acquisition reads as wild", async () => {
  const record = lot({
    source_kind: "self_collected",
    supplier_id: null,
    supplier: null,
    acquisition: {
      id: "01900000-0000-7000-8000-000000000901",
      accession_number: "W-7",
      provenance_type: "W",
      inherited: false,
      source_kind: null,
      source_id: null,
    },
  });
  window.location.hash = `#/seeds/${record.id}`;
  mockApi(directoryHandler([record]));
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByText("Collected in the wild")).toBeVisible();
  await openEditSeedLot(user);
  await openSection(user, "Acquisition");
  expect(
    screen.getByRole("option", { name: "Collected in the wild" }),
  ).toHaveValue("self_collected");
  expect(screen.queryByRole("option", { name: "Self-collected" })).toBeNull();
});

test("one PUT supports lost to active and exhausted zero to active positive corrections", async () => {
  const updates: Record<string, unknown>[] = [];
  let current = lot({ lifecycle: "lost", quantity: null });
  mockApi(
    directoryHandler([current], (path, init) => {
      if (path.includes("/api/v1/seed-lots/") && init?.method === "PUT") {
        const body = JSON.parse(requestBody(init)) as Record<string, unknown>;
        updates.push(body);
        current = lot({ ...body });
        return json(current);
      }
      if (
        path === "/api/v1/seed-lots" &&
        (!init?.method || init.method === "GET")
      )
        return json([current]);
      return undefined;
    }),
  );
  const user = await openSeeds();
  await selectDirectoryFilter(user, "Lifecycle", "history");
  await user.click(
    await screen.findByRole("link", { name: /Clitoria ternatea/ }),
  );
  await assertDedicatedDetails();
  await openEditSeedLot(user);
  await user.selectOptions(screen.getByLabelText("Lifecycle"), "active");
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Seed lot changes were saved.");
  expect(updates[0]).toMatchObject({ lifecycle: "active", quantity: null });

  await openEditSeedLot(user);
  await user.selectOptions(screen.getByLabelText("Lifecycle"), "exhausted");
  await openSection(user, "Inventory");
  await user.clear(screen.getByLabelText("Quantity value"));
  await openSection(user, "Inventory");
  await user.type(screen.getByLabelText("Quantity value"), "0");
  await user.selectOptions(screen.getByLabelText("Lifecycle"), "active");
  await openSection(user, "Inventory");
  await user.clear(screen.getByLabelText("Quantity value"));
  await openSection(user, "Inventory");
  await user.type(screen.getByLabelText("Quantity value"), "15");
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(updates[1]).toMatchObject({
    lifecycle: "active",
    quantity: { value: "15", kind: "seed_count" },
  });
});

test("contextual creators auto-select references, preserve unsaved lot data, and return focus on Escape", async () => {
  let identities = [identity, secondIdentity];
  let suppliers = [supplier];
  let locations = [location];
  let places: GeographicPlaceResponse[] = [place];
  mockApi((path, init) => {
    if (path === "/api/v1/botanical-identities" && init?.method === "POST") {
      const created = {
        ...identity,
        id: "new-identity",
        display_label: "Passiflora edulis",
        scientific_name: "Passiflora edulis",
      };
      identities = [...identities, created];
      return json(created, 201);
    }
    if (path === "/api/v1/suppliers" && init?.method === "POST") {
      const created = { ...supplier, id: "new-supplier", name: "Local swap" };
      suppliers = [...suppliers, created];
      return json(created, 201);
    }
    if (path === "/api/v1/locations" && init?.method === "POST") {
      const created = {
        ...location,
        id: "new-location",
        name: "Drawer B",
        display_path: "Seed cabinet → Drawer B",
      };
      locations = [...locations, created];
      return json(created, 201);
    }
    if (path === "/api/v1/geographic-places" && init?.method === "POST") {
      const created = {
        ...place,
        id: "new-place",
        name: "Chiang Mai",
        display_path: `${place.display_path} → Chiang Mai`,
        place_kind: "custom" as const,
      };
      places = [...places, created];
      return json(created, 201);
    }
    if (path === "/api/v1/botanical-identities") return json(identities);
    if (path === "/api/v1/seed-lots") return json([]);
    if (path === "/api/v1/suppliers") return json(suppliers);
    if (path === "/api/v1/locations") return json(locations);
    if (path === "/api/v1/geographic-places") return json(places);
    throw new Error(`Unexpected request: ${path}`);
  });
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await user.type(screen.getByLabelText("Lot label"), "Unsaved packet");

  const identityPicker = screen.getByRole("combobox", {
    name: "Botanical identity",
  });
  await user.type(identityPicker, "Passiflora edulis");
  await user.click(
    screen.getByRole("button", { name: /Create identity “Passiflora edulis”/ }),
  );
  expect(screen.getByLabelText("Scientific name")).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Create and select" }));
  await waitFor(() => {
    expect(identityPicker).toHaveValue("Passiflora edulis");
  });
  expect(screen.getByLabelText("Lot label")).toHaveValue("Unsaved packet");

  await openSection(user, "Acquisition");
  await user.click(screen.getByRole("radio", { name: "Gift or swap" }));
  const supplierPicker = screen.getByRole("combobox", {
    name: "Supplier",
  });
  await user.type(supplierPicker, "Local swap");
  await user.click(
    screen.getByRole("button", { name: /Create supplier “Local swap”/ }),
  );
  await user.click(screen.getByRole("button", { name: "Create and select" }));
  await waitFor(() => {
    expect(supplierPicker).toHaveValue("Local swap");
  });

  await openSection(user, "Inventory");
  const locationPicker = screen.getByRole("combobox", {
    name: "Storage location",
  });
  await user.type(locationPicker, "Drawer B");
  await user.click(
    screen.getByRole("button", { name: /Create location “Drawer B”/ }),
  );
  await user.click(screen.getByRole("button", { name: "Create and select" }));
  await waitFor(() => {
    expect(locationPicker).toHaveValue("Seed cabinet → Drawer B");
  });

  await openSection(user, "Seed details");
  await openSection(user, "Origin");
  const provenancePicker = screen.getByRole("combobox", {
    name: "Material provenance",
  });
  await user.type(provenancePicker, "Chiang Mai");
  await user.click(
    screen.getByRole("button", { name: /Create local place “Chiang Mai”/ }),
  );
  await chooseReference(user, "Parent", place.display_path);
  await user.click(screen.getByRole("button", { name: "Create and select" }));
  await waitFor(() => {
    expect(provenancePicker).toHaveValue(`${place.display_path} → Chiang Mai`);
  });

  await openSection(user, "Acquisition");
  await user.click(supplierPicker);
  await user.click(screen.getByRole("button", { name: /Create supplier/ }));
  const dialogInput = screen.getByRole("dialog").querySelector("input");
  expect(dialogInput).toHaveFocus();
  await user.keyboard("{Shift>}{Tab}{/Shift}");
  expect(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Create and select",
    }),
  ).toHaveFocus();
  await user.keyboard("{Tab}");
  expect(dialogInput).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(supplierPicker).toHaveFocus();
  await user.click(supplierPicker);
  await user.click(screen.getByRole("button", { name: /Create supplier/ }));
  await user.clear(screen.getByLabelText("Name"));
  await user.type(screen.getByLabelText("Name"), "Nursery");
  clickOutside(screen.getByRole("dialog"));
  await answerDiscard(user, "keep");
  expect(screen.getByLabelText("Name")).toHaveValue("Nursery");
  clickOutside(screen.getByRole("dialog"));
  await answerDiscard(user, "discard");
  expect(screen.queryByRole("dialog")).toBeNull();
}, 30_000);

test("duplicate and failed contextual creation keep the seed form intact", async () => {
  mockApi(
    directoryHandler([], (path, init) => {
      if (path === "/api/v1/botanical-identities" && init?.method === "POST")
        return json({ detail: { existing_id: identity.id } }, 409);
      if (path === `/api/v1/botanical-identities/${identity.id}`)
        return json(identity);
      if (path === "/api/v1/suppliers" && init?.method === "POST")
        throw new TypeError("network down");
      return undefined;
    }),
  );
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await user.type(screen.getByLabelText("Lot label"), "Still here");
  await user.type(
    screen.getByRole("combobox", { name: "Botanical identity" }),
    "Clitoria ternatea",
  );
  await user.click(screen.getByRole("button", { name: /Create identity/ }));
  const identityDialog = await screen.findByRole("dialog", {
    name: "Create botanical identity",
  });
  await user.click(
    within(identityDialog).getByRole("button", { name: "Create and select" }),
  );
  await waitFor(() => {
    expect(
      screen.getByRole("combobox", { name: "Botanical identity" }),
    ).toHaveValue("Clitoria ternatea");
  });
  await openSection(user, "Acquisition");
  await user.click(screen.getByRole("radio", { name: "Gift or swap" }));
  await user.type(
    screen.getByRole("combobox", { name: "Supplier" }),
    "Broken supplier",
  );
  await user.click(screen.getByRole("button", { name: /Create supplier/ }));
  const supplierDialog = await screen.findByRole("dialog", {
    name: "Create supplier",
  });
  await user.click(
    within(supplierDialog).getByRole("button", { name: "Create and select" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "seed lot details are still here",
  );
  expect(screen.getByLabelText("Lot label")).toHaveValue("Still here");
});

test("retired current references remain visible in edit while ordinary retired choices are omitted", async () => {
  const retiredSupplier = { ...supplier, retired_at: "2026-08-30T00:00:00Z" };
  const retiredLocation = { ...location, retired_at: "2026-08-30T00:00:00Z" };
  const historical = lot({ lifecycle: "discarded" });
  mockApi((path, init) => {
    if (path === "/api/v1/botanical-identities") return json([identity]);
    if (path === "/api/v1/seed-lots") return json([historical]);
    if (path === "/api/v1/suppliers") return json([retiredSupplier]);
    if (path === "/api/v1/locations") return json([retiredLocation]);
    if (path === "/api/v1/geographic-places") return json([place]);
    throw new Error(`Unexpected request: ${path} ${init?.method ?? "GET"}`);
  });
  const user = await openSeeds();
  await selectDirectoryFilter(user, "Lifecycle", "history");
  await user.click(
    await screen.findByRole("link", { name: /Clitoria ternatea/ }),
  );
  await assertDedicatedDetails();
  await openEditSeedLot(user);
  await openSection(user, "Acquisition");
  expect(screen.getByRole("combobox", { name: "Supplier" })).toHaveValue(
    supplier.name,
  );
  expect(screen.getByLabelText("Supplier")).toHaveAccessibleDescription(
    /retired/i,
  );
  await openSection(user, "Inventory");
  await user.click(screen.getByText("Correct location without history"));
  expect(screen.getByLabelText("Storage location")).toHaveAccessibleDescription(
    /retired/i,
  );
});

test("load, validation, forbidden, update, network, and session-expiry failures are explicit", async () => {
  mockApi((path) => {
    if (path === "/api/v1/botanical-identities") return json([]);
    if (path === "/api/v1/seed-lots") return json({ detail: "failed" }, 500);
    if (
      path === "/api/v1/suppliers" ||
      path === "/api/v1/locations" ||
      path === "/api/v1/geographic-places"
    )
      return json([]);
    throw new Error(`Unexpected request: ${path}`);
  });
  await openSeeds();
  expect(await screen.findByRole("alert")).toHaveTextContent("could not load");

  cleanup();
  vi.restoreAllMocks();
  let mode: "validation" | "forbidden" | "network" | "session" = "validation";
  mockApi(
    directoryHandler([], (path, init) => {
      if (path === "/api/v1/seed-lots" && init?.method === "POST") {
        if (mode === "validation")
          return json(
            {
              detail: [
                {
                  loc: ["body", "quantity"],
                  msg: "Value error, Zero quantity must be exact",
                  type: "value_error",
                },
              ],
            },
            422,
          );
        if (mode === "forbidden") return json({ detail: "forbidden" }, 403);
        if (mode === "session") return json({ detail: "expired" }, 401);
        throw new TypeError("network unavailable");
      }
      return undefined;
    }),
  );
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await chooseReference(user, "Botanical identity", "Clitoria ternatea");
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await expectInvalidField(
    screen.getByLabelText("Quantity value"),
    "Zero quantity must be exact",
  );
  mode = "forbidden";
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not authorize",
  );
  mode = "network";
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Check the connection",
  );
  mode = "session";
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  expect(
    await screen.findByRole("button", { name: "Sign in" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Your session expired. Sign in again to continue."),
  ).toBeInTheDocument();
});

test("update and stale-reference failures retain the editable lot", async () => {
  let responseKind: "stale" | "server" = "stale";
  mockApi(
    directoryHandler([lot()], (path, init) => {
      if (path.includes("/api/v1/seed-lots/") && init?.method === "PUT") {
        if (responseKind === "stale")
          return json(
            {
              detail: {
                code: "supplier_not_found",
                message: "Supplier not found",
              },
            },
            404,
          );
        return json({ detail: "server failure" }, 500);
      }
      return undefined;
    }),
  );
  const user = await openSeeds();
  await user.click(
    await screen.findByRole("link", { name: /Clitoria ternatea/ }),
  );
  await assertDedicatedDetails();
  await openEditSeedLot(user);
  await user.clear(screen.getByLabelText("Lot label"));
  await user.type(screen.getByLabelText("Lot label"), "Unsaved correction");
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await expectInvalidField(
    screen.getByRole("combobox", { name: "Supplier" }),
    "Supplier not found",
  );
  expect(screen.getByLabelText("Lot label")).toHaveValue("Unsaved correction");
  responseKind = "server";
  await openSection(user, "Seed details");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not save or refresh",
  );
});

test("reference combobox supports keyboard selection with accessible names", async () => {
  mockApi(directoryHandler([]));
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  const picker = screen.getByRole("combobox", { name: "Botanical identity" });
  expect(picker).toHaveAttribute("aria-controls");
  await user.type(picker, "Clit");
  await user.keyboard("{ArrowDown}{Enter}");
  expect(picker).toHaveValue("Clitoria ternatea");
});

test("desktop direct Details replaces the Seed directory and retains inventory and breadcrumb", async () => {
  mockApi(directoryHandler([lot()]));
  const user = await openSeeds();
  setViewportMatches(false);
  await user.click(screen.getByRole("link", { name: /Blue packet/ }));
  await assertDedicatedDetails();
  expect(
    screen.getByRole("region", { name: "Seed lot detail" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("navigation", { name: "Breadcrumb" }),
  ).toHaveTextContent("Seeds");
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
});

test("BULK-001 seed selection is transient, visible-only and reset by search", async () => {
  mockApi(
    directoryHandler([lot(), lot({ id: "second", label: "Second packet" })]),
  );
  const user = await openSeeds();
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    "2 items",
  );
  expect(
    screen.getByRole("button", { name: "Select items" }).parentElement,
  ).toBe(
    screen
      .getByLabelText("Directory results")
      .parentElement?.querySelector(".directory-pagination-controls"),
  );
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Select items" }));
  await user.click(screen.getByRole("button", { name: "Select visible" }));
  expect(screen.getByText("2 selected")).toBeVisible();
  expect(
    screen.getByRole("checkbox", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Select Seed Lot.*Blue packet/i,
    }),
  ).toBeChecked();
  await user.type(
    screen.getByRole("searchbox", { name: "Search seed inventory" }),
    "Blue",
  );
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    "1 item",
  );
  expect(screen.getByRole("button", { name: "Select items" })).toBeEnabled();
});

test("BULK-001 successful move refreshes the directory, clears preview and retains filters", async () => {
  const target = {
    ...location,
    id: "01900000-0000-7000-8000-000000000999",
    display_path: "Greenhouse → New bench",
    usage_scopes: ["seed_lots"],
  };
  const rows = [
    lot(),
    lot({
      id: "01900000-0000-7000-8000-000000000502",
      label: "Blue second packet",
      location_id: target.id,
      location: { id: target.id, display_path: target.display_path },
    }),
  ];
  let reads = 0;
  mockApi(
    directoryHandler(rows, (path, init) => {
      if (path === "/api/v1/seed-lots" && !init?.method) {
        reads += 1;
        return json(rows);
      }
      if (path === "/api/v1/locations") return json([target]);
      if (path === "/api/v1/moves/preview") {
        const payload = JSON.parse(requestBody(init)) as {
          targets: { kind: string; id: string }[];
        };
        expect(payload.targets).toEqual(
          rows.map((row) => ({ kind: "seed_lot", id: row.id })),
        );
        return json({
          target_location_id: target.id,
          target_location: target.display_path,
          target_updated_at: target.updated_at,
          selected_count: 2,
          move_count: 1,
          unchanged_count: 1,
          can_apply: true,
          rows: rows.map((row, index) => ({
            kind: "seed_lot",
            id: row.id,
            label: row.label,
            current_location_id: row.location_id,
            current_location: row.location.display_path,
            updated_at: row.updated_at,
            status: index ? "unchanged" : "move",
            code: null,
            message: null,
          })),
        });
      }
      if (path === "/api/v1/offline-actions" && init?.method === "POST") {
        expect(new Headers(init.headers).get("Idempotency-Key")).toBeTruthy();
        const payload = JSON.parse(requestBody(init)) as {
          action: {
            type: string;
            occurred_on: { precision: string };
            targets: {
              kind: string;
              id: string;
              seen_location_id: string | null;
            }[];
          };
        };
        expect(payload.action.type).toBe("move");
        expect(payload.action.occurred_on.precision).toBe("day");
        expect(payload.action.targets).toHaveLength(2);
        rows[0] = lot({
          location_id: target.id,
          location: { id: target.id, display_path: target.display_path },
        });
        return json(
          {
            id: "01900000-0000-7000-8000-000000000aaa",
            type: "move",
            outcome: "applied",
            replayed: false,
            batch_id: "01900000-0000-7000-8000-000000000aaa",
            move_records: [
              {
                kind: "seed_lot",
                id: rows[0].id,
                label: "Blue packet",
                status: "moved",
                current_location_id: target.id,
                current_location: target.display_path,
              },
              {
                kind: "seed_lot",
                id: rows[1].id,
                label: "Blue second packet",
                status: "already_there",
                current_location_id: target.id,
                current_location: target.display_path,
              },
            ],
            created_at: "2026-04-12T10:00:00Z",
          },
          201,
        );
      }
      return undefined;
    }),
  );
  const user = await openSeeds();
  await user.type(
    screen.getByRole("searchbox", { name: "Search seed inventory" }),
    "Blue",
  );
  const hash = window.location.hash;
  await user.click(screen.getByRole("button", { name: "Select items" }));
  await user.click(screen.getByRole("button", { name: "Select visible" }));
  await user.click(screen.getByRole("button", { name: "Bulk actions" }));
  await user.click(screen.getByRole("button", { name: "Move to location" }));
  const dialog = screen.getByRole("dialog", { name: "Move to location" });
  await user.click(
    await within(dialog).findByRole("combobox", { name: "Target Location" }),
  );
  await user.click(
    within(dialog).getByRole("option", { name: target.display_path }),
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Preview move" }),
  );
  await user.click(
    await within(dialog).findByRole("button", { name: "Apply move (1)" }),
  );
  await user.click(await within(dialog).findByRole("button", { name: "Done" }));
  await waitFor(() => {
    expect(reads).toBeGreaterThan(1);
  });
  expect(await screen.findByText("1 moved · 1 already there.")).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("searchbox", { name: "Search seed inventory" }),
  ).toHaveValue("Blue");
  expect(window.location.hash).toBe(hash);
  const refreshed = screen.getByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Blue packet/,
  });
  expect(refreshed).toBeVisible();
  expect(refreshed).not.toHaveTextContent("New bench");
  setViewportMatches(false);
  await user.click(refreshed);
  await assertDedicatedDetails();
  expect(
    screen.getByRole("region", { name: "Seed lot detail" }),
  ).toHaveTextContent(target.display_path);
});

const purchaseOrder = {
  id: "01900000-0000-7000-8000-000000000951",
  supplier_id: supplier.id,
  supplier: { id: supplier.id, name: supplier.name },
  order_reference: "PO-SEEDS",
  ordered_on: { precision: "year", year: 2026 },
  total_price: "18.00",
  order_total: "18.00",
  currency: "EUR",
  seed_lot_count: 0,
  notes: null,
  created_at: supplier.created_at,
  updated_at: supplier.updated_at,
  seed_lots: [],
  seed_lots_total: 0,
  seed_lots_offset: 0,
  seed_lots_limit: 50,
};

test.each([
  [409, "order_supplier_conflict", "Supplier must match the Order Supplier"],
  [409, "order_source_conflict", "Only purchased or purchased-fruit"],
  [404, "order_not_found", "selected Order no longer exists"],
])(
  "Order refusal %s %s marks the Order field and preserves the SeedLot draft",
  async (status, code, message) => {
    const linked = lot({ order_id: purchaseOrder.id });
    mockApi(
      directoryHandler([linked], (path, init) => {
        if (path.includes("/api/v1/seed-lots/") && init?.method === "PUT")
          return json({ detail: { code, message: "Domain conflict" } }, status);
        if (path.startsWith(`/api/v1/orders/${purchaseOrder.id}`))
          return json(purchaseOrder);
        if (path.startsWith("/api/v1/orders?"))
          return json({
            items: [purchaseOrder],
            total: 1,
            offset: 0,
            limit: 50,
          });
      }),
    );
    window.history.replaceState(null, "", `#/seeds/${linked.id}`);
    const user = userEvent.setup();
    render(<App />);
    await openEditSeedLot(user);
    await user.clear(screen.getByLabelText("Lot label"));
    await user.type(screen.getByLabelText("Lot label"), "Retained draft");
    await openSection(user, "Seed details");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await expectInvalidField(
      screen.getByLabelText("Order", { selector: "select" }),
      new RegExp(message),
    );
    expect(screen.getByLabelText("Order", { selector: "select" })).toHaveValue(
      purchaseOrder.id,
    );
    expect(screen.getByLabelText("Lot label")).toHaveValue("Retained draft");
  },
);

test("create from Order prefills only truthful purchase context in the normal SeedLot form", async () => {
  window.history.replaceState(
    null,
    "",
    `#/seeds?action=create&order=${purchaseOrder.id}`,
  );
  mockApi(
    directoryHandler([], (path) => {
      if (path.endsWith("/purchase-context/preview"))
        return json({
          order: purchaseOrder,
          current: {
            source_kind: "unknown",
            supplier_id: null,
            order_id: null,
            acquisition_date: null,
          },
          seed_lot_id: null,
          seed_lot_updated_at: null,
          proposed_source: "purchased",
          supplier_action: "fill",
          date_action: "copy",
          can_apply: true,
          conflict: null,
        });
      if (path.endsWith("/purchase-context/apply"))
        return json({
          order: purchaseOrder,
          context: {
            source_kind: "purchased",
            supplier_id: supplier.id,
            order_id: purchaseOrder.id,
            acquisition_date: null,
          },
          confirmation: {
            context: { source_kind: "unknown" },
            expected_order_updated_at: purchaseOrder.updated_at,
            use_order_supplier: true,
            use_order_date: false,
          },
          seed_lot: null,
        });
      if (path.startsWith(`/api/v1/orders/${purchaseOrder.id}`))
        return json(purchaseOrder);
      if (path.startsWith("/api/v1/orders?"))
        return json({ items: [purchaseOrder], total: 1, offset: 0, limit: 50 });
    }),
  );
  const user = userEvent.setup();
  render(<App />);
  expect(
    await screen.findByRole("combobox", { name: "Botanical identity" }),
  ).toHaveValue("");
  await openSection(user, "Acquisition");
  expect(screen.getByRole("radio", { name: "Bought" })).toBeChecked();
  expect(
    await screen.findByLabelText("Supplier from linked Order"),
  ).toHaveTextContent(supplier.name);
  expect(
    screen.queryByRole("combobox", { name: "Supplier" }),
  ).not.toBeInTheDocument();
  expect(
    await screen.findByLabelText("Order", { selector: "select" }),
  ).toHaveValue(purchaseOrder.id);
  expect(
    await screen.findByLabelText("Recorded seed lot knowledge"),
  ).toHaveTextContent("Acquisition date: Unknown");
  await openSection(user, "Origin");
  expect(
    screen.getByRole("combobox", { name: "Material provenance" }),
  ).toHaveValue("");
});

test("SeedLot detail keeps Order, Supplier, acquisition, provenance and Location separate", async () => {
  const linked = lot({
    order_id: purchaseOrder.id,
    order: {
      id: purchaseOrder.id,
      order_reference: "PO-SEEDS",
      ordered_on: purchaseOrder.ordered_on,
    },
  });
  mockApi(directoryHandler([linked]));
  window.history.replaceState(null, "", `#/seeds/${linked.id}`);
  render(<App />);
  expect(await screen.findByRole("link", { name: "PO-SEEDS" })).toHaveAttribute(
    "href",
    `#/orders/${purchaseOrder.id}`,
  );
  expect(
    screen.getAllByRole("link", { name: supplier.name }).length,
  ).toBeGreaterThan(0);
  expect(screen.getAllByText(place.display_path).length).toBeGreaterThan(0);
  expect(screen.getAllByText(location.display_path).length).toBeGreaterThan(0);
});

test("SeedLot selection previews without mutating; Apply updates acquisition only and preserves other drafts", async () => {
  const existing = lot({
    source_kind: "unknown",
    supplier_id: null,
    supplier: null,
    order_id: null,
    order: null,
    acquisition_date: null,
  });
  const authoritative = {
    ...existing,
    source_kind: "purchased",
    supplier_id: supplier.id,
    supplier: purchaseOrder.supplier,
    order_id: purchaseOrder.id,
    order: {
      id: purchaseOrder.id,
      order_reference: purchaseOrder.order_reference,
      ordered_on: purchaseOrder.ordered_on,
    },
    updated_at: "2026-10-08T10:00:00Z",
  };
  let applies = 0;
  mockApi(
    directoryHandler([existing], (path, init) => {
      if (path.endsWith("/purchase-context/preview"))
        return json({
          order: purchaseOrder,
          seed_lot_id: existing.id,
          seed_lot_updated_at: existing.updated_at,
          current: {
            source_kind: "unknown",
            supplier_id: null,
            order_id: null,
            acquisition_date: null,
          },
          current_supplier: null,
          proposed_source: "purchased",
          supplier_action: "fill",
          date_action: "copy",
          can_apply: true,
          conflict: null,
        });
      if (path.endsWith("/purchase-context/apply")) {
        applies++;
        return json({
          order: purchaseOrder,
          context: {
            source_kind: "purchased",
            supplier_id: supplier.id,
            order_id: purchaseOrder.id,
            acquisition_date: null,
          },
          confirmation: JSON.parse(requestBody(init)) as unknown,
          seed_lot: authoritative,
        });
      }
      if (path.startsWith(`/api/v1/orders/${purchaseOrder.id}`))
        return json(purchaseOrder);
      if (path.startsWith("/api/v1/orders?"))
        return json({ items: [purchaseOrder], total: 1, offset: 0, limit: 50 });
    }),
  );
  window.history.replaceState(null, "", `#/seeds/${existing.id}`);
  const user = userEvent.setup();
  render(<App />);
  await openEditSeedLot(user);
  await user.clear(screen.getByLabelText("Lot label"));
  await user.type(screen.getByLabelText("Lot label"), "Unsaved identity draft");
  await openSection(user, "Acquisition");
  await screen.findByRole("option", { name: /PO-SEEDS/ });
  await user.selectOptions(
    screen.getByLabelText("Order", { selector: "select" }),
    purchaseOrder.id,
  );
  const purchaseDialog = await screen.findByRole("dialog", {
    name: "Review purchase context",
  });
  expect(applies).toBe(0);
  expect(screen.getByLabelText("Source")).toHaveValue("unknown");
  await user.click(
    within(purchaseDialog).getByRole("button", { name: "Cancel" }),
  );
  expect(screen.getByLabelText("Order", { selector: "select" })).toHaveValue(
    "",
  );
  expect(applies).toBe(0);
  await user.selectOptions(
    screen.getByLabelText("Order", { selector: "select" }),
    purchaseOrder.id,
  );
  await user.click(
    await screen.findByRole("button", { name: "Apply purchase context" }),
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Review purchase context" }),
    ).not.toBeInTheDocument();
  });
  expect(applies).toBe(1);
  expect(screen.getByLabelText("Source")).toHaveValue("purchased");
  expect(screen.getByLabelText("Order", { selector: "select" })).toHaveValue(
    purchaseOrder.id,
  );
  expect(
    await screen.findByLabelText("Recorded seed lot knowledge"),
  ).toHaveTextContent("Acquisition date: Unknown");
  await openSection(user, "Essentials");
  expect(screen.getByLabelText("Lot label")).toHaveValue(
    "Unsaved identity draft",
  );
});

test("contextual edit retains Photos underneath, shows every section and restores its trigger", async () => {
  let current = lot();
  let body: unknown;
  mockApi(
    directoryHandler([], (path, init) => {
      if (path === "/api/v1/seed-lots") return json([current]);
      if (path.includes("/photos")) return json([]);
      if (path.includes("/api/v1/seed-lots/") && init?.method === "PUT") {
        body = JSON.parse(requestBody(init)) as unknown;
        current = lot({ label: "Edited packet" });
        return json(current);
      }
    }),
  );
  window.history.replaceState(null, "", `#/seeds/${current.id}?tab=photos`);
  const user = userEvent.setup();
  render(<App />);
  const trigger = await screen.findByRole("button", { name: "Actions" });
  const background = document.querySelector("#panel-photos");
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Edit seed lot" }));
  const dialog = screen.getByRole("dialog", { name: "Edit Blue packet" });
  expect(document.querySelector("#panel-photos")).toBe(background);
  expect(document.querySelector(".seed-context-page")).toHaveAttribute("inert");
  expect(document.querySelector(".seed-context-page")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  expect(window.location.hash).toBe(`#/seeds/${current.id}?tab=edit`);
  expect(dialog).toContainElement(document.activeElement as HTMLElement);
  await user.clear(within(dialog).getByLabelText("Lot label"));
  await user.type(within(dialog).getByLabelText("Lot label"), "Edited packet");
  for (const section of [
    "Essentials",
    "Inventory",
    "Acquisition",
    "Origin",
    "Seed details",
  ]) {
    expect(within(dialog).getByRole("region", { name: section })).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Save changes" }),
    ).toBeVisible();
    expect(
      within(dialog).queryByRole("button", { name: "Next" }),
    ).not.toBeInTheDocument();
  }
  await user.click(
    within(dialog).getByRole("button", { name: "Save changes" }),
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit Blue packet" }),
    ).not.toBeInTheDocument();
  });
  expect(window.location.hash).toBe(`#/seeds/${current.id}?tab=photos`);
  expect(screen.getByRole("tab", { name: "Photos" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(document.querySelector("#panel-photos")).toBe(background);
  expect(screen.getByRole("button", { name: "Edit seed lot" })).toHaveFocus();
  expect(body).toMatchObject({
    supplier_id: supplier.id,
    acquisition_date: { precision: "year", year: 2024 },
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Seed lot changes were saved",
  );
});

test("detail edit cancellation retains the detail and focus; Escape protects dirty values", async () => {
  mockApi(directoryHandler([lot()]));
  window.history.replaceState(null, "", `#/seeds/${lot().id}`);
  setViewportMatches(false);
  const user = userEvent.setup();
  render(<App />);
  const trigger = await screen.findByRole("button", { name: "Edit seed lot" });
  const oldHash = window.location.hash;
  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Edit Blue packet" });
  const first = within(dialog).getByRole("link", { name: "Seeds" });
  expect(first).toHaveFocus();
  await user.keyboard("{Shift>}{Tab}{/Shift}");
  expect(
    within(dialog).getByRole("button", { name: "Save changes" }),
  ).toHaveFocus();
  await user.keyboard("{Tab}");
  expect(first).toHaveFocus();
  await user.type(within(dialog).getByLabelText("Lot label"), " draft");
  await user.keyboard("{Escape}");
  await answerDiscard(user, "keep", "Discard unsaved seed lot changes?");
  expect(within(dialog).getByLabelText("Lot label")).toHaveValue(
    "Blue packet draft",
  );
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "discard", "Discard unsaved seed lot changes?");
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit Blue packet" }),
    ).not.toBeInTheDocument();
  });
  expect(window.location.hash).toBe(oldHash);
  expect(screen.getByRole("region", { name: "Seed lot detail" })).toBeVisible();
  await waitFor(() => {
    expect(trigger).toHaveFocus();
  });
});

test("browser Back closes a clean edit before leaving its detail context", async () => {
  mockApi(directoryHandler([lot()]));
  window.history.replaceState(null, "", `#/seeds/${lot().id}`);
  const user = userEvent.setup();
  render(<App />);
  const trigger = await openEditSeedLot(user);
  expect(
    screen.getByRole("dialog", { name: "Edit Blue packet" }),
  ).toBeVisible();
  act(() => {
    window.history.back();
  });
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit Blue packet" }),
    ).not.toBeInTheDocument();
  });
  expect(window.location.hash).toBe(`#/seeds/${lot().id}`);
  expect(screen.getByRole("region", { name: "Seed lot detail" })).toBeVisible();
  expect(trigger).toHaveFocus();
});

test.each(["tab=edit", "action=edit"])(
  "direct edit %s opens the editor dialog over the seed lot detail",
  async (query) => {
    mockApi(directoryHandler([lot()]));
    window.history.replaceState(null, "", `#/seeds/${lot().id}?${query}`);
    const user = userEvent.setup();
    render(<App />);
    const dialog = await screen.findByRole("dialog", {
      name: "Edit Blue packet",
    });
    expect(await within(dialog).findByLabelText("Lot label")).toHaveValue(
      "Blue packet",
    );
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Blue packet",
        hidden: true,
      }),
    ).toBeInTheDocument();
    expect(
      document.querySelector(".edit-workspace-fallback"),
    ).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("button", { name: "Edit seed lot" }),
    ).toBeVisible();
    expect(window.location.hash).toBe(`#/seeds/${lot().id}`);
  },
);

test.each(["known", "unknown", "no-order"])(
  "Acquisition adapts Supplier for %s Order without changing persisted knowledge or dates",
  async (mode) => {
    const order = {
      ...purchaseOrder,
      supplier_id: mode === "known" ? supplier.id : null,
      supplier: mode === "known" ? purchaseOrder.supplier : null,
      ordered_on: null,
    };
    let current = lot({ order_id: mode === "no-order" ? null : order.id });
    let body: unknown;
    mockApi(
      directoryHandler([], (path, init) => {
        if (path === "/api/v1/seed-lots") return json([current]);
        if (path.startsWith(`/api/v1/orders/${order.id}`)) return json(order);
        if (path.startsWith("/api/v1/orders?"))
          return json({ items: [order], total: 1, offset: 0, limit: 50 });
        if (path.includes("/api/v1/seed-lots/") && init?.method === "PUT") {
          body = JSON.parse(requestBody(init)) as unknown;
          current = lot({ order_id: null });
          return json(current);
        }
      }),
    );
    window.history.replaceState(null, "", `#/seeds/${current.id}?tab=edit`);
    const user = userEvent.setup();
    render(<App />);
    await screen.findByLabelText("Lot label");
    await openSection(user, "Acquisition");
    if (mode !== "no-order") {
      expect(
        await screen.findByLabelText("Supplier from linked Order"),
      ).toHaveTextContent(mode === "known" ? supplier.name : "Not recorded");
      expect(
        screen.queryByRole("combobox", { name: "Supplier" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("group", { name: "Acquisition date" }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByLabelText("Recorded seed lot knowledge"),
      ).toHaveTextContent(
        `Supplier: ${supplier.name} · Acquisition date: 2024`,
      );
    } else {
      expect(
        await screen.findByRole("combobox", { name: "Supplier" }),
      ).toHaveValue(supplier.name);
      expect(
        within(
          screen.getByRole("group", { name: "Acquisition date" }),
        ).getByLabelText("Year"),
      ).toHaveValue(2024);
    }
    if (mode !== "no-order") {
      expect(
        screen.getByRole("region", { name: "Order transaction information" }),
      ).toHaveTextContent("Date unknown");
      await user.selectOptions(
        screen.getByLabelText("Order", { selector: "select" }),
        "",
      );
      expect(screen.getByRole("combobox", { name: "Supplier" })).toHaveValue(
        supplier.name,
      );
      expect(
        within(
          screen.getByRole("group", { name: "Acquisition date" }),
        ).getByLabelText("Year"),
      ).toHaveValue(2024);
    }
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("button", { name: "Actions" });
    expect(body).toMatchObject({
      order_id: null,
      source_kind: "purchased",
      supplier_id: supplier.id,
      acquisition_date: { precision: "year", year: 2024 },
    });
  },
);

test("dirty browser Back refuses departure without losing the draft or adding a replacement entry", async () => {
  mockApi(directoryHandler([lot()]));
  window.history.replaceState(null, "", `#/seeds/${lot().id}`);
  const user = userEvent.setup();
  render(<App />);
  await openEditSeedLot(user);
  await user.type(screen.getByLabelText("Lot label"), " draft");
  const length = window.history.length;
  act(() => {
    window.history.back();
  });
  await waitFor(() => {
    expect(window.location.hash).toBe(`#/seeds/${lot().id}?tab=edit`);
  });
  await answerDiscard(user, "keep", "Discard unsaved seed lot changes?");
  expect(window.history.length).toBe(length);
  expect(screen.getByLabelText("Lot label")).toHaveValue("Blue packet draft");
  act(() => {
    window.history.back();
  });
  await answerDiscard(user, "discard", "Discard unsaved seed lot changes?");
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit Blue packet" }),
    ).not.toBeInTheDocument();
  });
  expect(window.location.hash).toBe(`#/seeds/${lot().id}`);
});

test("an Order and SeedLot with unknown Supplier retain truthful absence", async () => {
  const order = {
    ...purchaseOrder,
    supplier_id: null,
    supplier: null,
    ordered_on: null,
  };
  const current = lot({
    supplier_id: null,
    supplier: null,
    order_id: order.id,
  });
  mockApi(
    directoryHandler([current], (path) => {
      if (path.startsWith(`/api/v1/orders/${order.id}`)) return json(order);
    }),
  );
  window.history.replaceState(null, "", `#/seeds/${current.id}?tab=edit`);
  const user = userEvent.setup();
  render(<App />);
  await screen.findByLabelText("Lot label");
  await openSection(user, "Acquisition");
  expect(
    await screen.findByLabelText("Supplier from linked Order"),
  ).toHaveTextContent("Not recorded");
  expect(
    screen.queryByRole("combobox", { name: "Supplier" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("region", { name: "Order transaction information" }),
  ).toHaveTextContent("Date unknown");
  expect(
    screen.getByLabelText("Recorded seed lot knowledge"),
  ).toHaveTextContent("Supplier: Not recorded · Acquisition date: 2024");
  expect(
    screen.queryByRole("group", { name: "Acquisition date" }),
  ).not.toBeInTheDocument();
});

test("hash-route departure also closes contextual edit and dirty editor links require confirmation", async () => {
  mockApi(directoryHandler([lot()]));
  window.history.replaceState(null, "", `#/seeds/${lot().id}`);
  const user = userEvent.setup();
  render(<App />);
  const edit = await openEditSeedLot(user);
  const dialog = screen.getByRole("dialog", { name: "Edit Blue packet" });
  await user.type(within(dialog).getByLabelText("Lot label"), " draft");
  await user.click(within(dialog).getByRole("link", { name: "Seeds" }));
  await answerDiscard(user, "keep");
  expect(window.location.hash).toBe(`#/seeds/${lot().id}?tab=edit`);
  expect(dialog).toBeVisible();
  await user.clear(within(dialog).getByLabelText("Lot label"));
  await user.type(within(dialog).getByLabelText("Lot label"), "Blue packet");
  act(() => {
    window.history.replaceState(null, "", `#/seeds/${lot().id}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit Blue packet" }),
    ).not.toBeInTheDocument();
  });
  await waitFor(() => {
    expect(edit).toHaveFocus();
  });
});

test("successful edit closes immediately and restores its explicit invoker even without click focus or history events", async () => {
  const current = lot();
  mockApi(
    directoryHandler([current], (path, init) => {
      if (path.includes("/api/v1/seed-lots/") && init?.method === "PUT")
        return json(current);
    }),
  );
  window.history.replaceState(null, "", `#/seeds/${current.id}`);
  const user = userEvent.setup();
  render(<App />);
  const trigger = await screen.findByRole("button", { name: "Edit seed lot" });
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Edit Blue packet" });
  const back = vi
    .spyOn(window.history, "back")
    .mockImplementation(() => undefined);
  await user.click(
    within(dialog).getByRole("button", { name: "Save changes" }),
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit Blue packet" }),
    ).not.toBeInTheDocument();
  });
  expect(back).toHaveBeenCalledOnce();
  expect(
    document.querySelector(".edit-workspace-fallback"),
  ).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  expect(document.querySelector(".seed-context-page")).not.toHaveAttribute(
    "inert",
  );
});

test.each([false, true])(
  "backdrop uses the same dismissal guard and returns to Details (dirty=%s)",
  async (dirty) => {
    mockApi(directoryHandler([lot()]));
    window.history.replaceState(null, "", `#/seeds/${lot().id}?tab=photos`);
    const user = userEvent.setup();
    render(<App />);
    const trigger = await openEditSeedLot(user);
    const dialog = screen.getByRole("dialog", { name: "Edit Blue packet" });
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 100,
      right: 1060,
      bottom: 800,
      width: 960,
      height: 700,
      x: 100,
      y: 100,
      toJSON: () => ({}),
    });
    if (dirty)
      await user.type(within(dialog).getByLabelText("Lot label"), " draft");
    fireEvent.click(dialog, { clientX: 20, clientY: 20 });
    if (dirty) {
      await answerDiscard(user, "keep", "Discard unsaved seed lot changes?");
      expect(dialog).toBeInTheDocument();
      expect(within(dialog).getByLabelText("Lot label")).toHaveValue(
        "Blue packet draft",
      );
      fireEvent.click(dialog, { clientX: 20, clientY: 20 });
      await answerDiscard(user, "discard", "Discard unsaved seed lot changes?");
    } else
      expect(
        screen.queryByRole("dialog", {
          name: "Discard unsaved seed lot changes?",
        }),
      ).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("tab", { name: "Photos" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(trigger).toHaveFocus();
  },
);

test("Overview keeps current-state facts and Sowings has one canonical start action", async () => {
  const record = lot({
    harvest_date: { precision: "month", year: 2024, month: 6 },
    expected_viability_until: { precision: "year", year: 2027 },
    provenance_site: {
      id: "site-id",
      name: "Garden bed",
      geographic_place_path: "Thailand",
    },
  });
  mockApi(
    directoryHandler([record], (path) =>
      path === `/api/v1/sowings?seed_lot_id=${record.id}`
        ? json([
            {
              id: "sowing-id",
              seed_lot_id: record.id,
              label: "Tray A",
              lifecycle: "active",
              sowing_date: { precision: "day", year: 2026, month: 10, day: 1 },
              quantity: {
                kind: "seed_count",
                value: "12",
                unit: null,
                is_approximate: false,
              },
              germinated_count: 7,
              location: null,
            },
          ])
        : undefined,
    ),
  );
  const user = await openSeeds();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Blue packet/,
    }),
  );
  await assertDedicatedDetails();
  const detail = screen.getByRole("region", { name: "Seed lot detail" });
  // Lifecycle is stated once, in the record header.
  expect(
    screen.getByRole("heading", { name: "Blue packet" }).closest("header"),
  ).toHaveTextContent("Active");
  expect(detail).toHaveTextContent("Purchased");
  expect(detail).toHaveTextContent("Thailand");
  expect(detail).toHaveTextContent("50 seeds");
  expect(
    within(detail).getAllByRole("link", { name: location.display_path })[0],
  ).toHaveAttribute("href", `#/locations/${location.id}`);
  expect(screen.getByRole("link", { name: supplier.name })).toHaveAttribute(
    "href",
    `#/suppliers/${supplier.id}`,
  );
  expect(
    screen.getByRole("link", { name: "Thailand → Garden bed" }),
  ).toHaveAttribute("href", "#/geography/site-id");
  expect(
    screen.getByRole("link", { name: place.display_path }),
  ).toHaveAttribute("href", `#/geography?place=${place.id}`);
  expect(detail).toHaveTextContent("2024");
  expect(detail).toHaveTextContent("2024-06");
  expect(detail).toHaveTextContent("2027");
  expect(detail).toHaveTextContent("Keep dry.");
  expect(
    within(detail).getByRole("heading", { name: "Activity" }),
  ).toBeVisible();
  expect(detail).toHaveTextContent("Tray A");
  await user.click(screen.getByRole("tab", { name: "Sowings" }));
  expect(await screen.findByRole("link", { name: /Tray A/ })).toHaveAttribute(
    "href",
    "#/sowings/sowing-id",
  );
  const recordPanel = within(
    screen.getByRole("main", { name: "Workspace content" }),
  ).getByRole("tabpanel");
  expect(recordPanel).toHaveTextContent("12 seeds used");
  expect(recordPanel).toHaveTextContent("7 germinated");
  expect(screen.getAllByRole("link", { name: "Start sowing" })).toHaveLength(1);
  expect(
    screen.queryByRole("link", { name: "Start another sowing" }),
  ).not.toBeInTheDocument();
});

test("Details empty Sowings and Lineage are plain messages while Photos retains its workspace", async () => {
  mockApi(
    directoryHandler([lot()], (path) => {
      if (
        path === `/api/v1/sowings?seed_lot_id=${lot().id}` ||
        path.endsWith("/photos")
      )
        return json([]);
      if (path.endsWith("/lineage"))
        return json({
          subject: { kind: "seed_lot", id: lot().id },
          ancestors: [],
        });
      if (path.startsWith("/api/v1/lineage/"))
        return json({ items: [], total: 0, offset: 0, limit: 25 });
      return undefined;
    }),
  );
  const user = await openSeeds();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Blue packet/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(screen.getByRole("tab", { name: "Sowings" }));
  expect(
    (await screen.findByText("No sowings yet.")).closest(".empty-state"),
  ).toBeNull();
  expect(screen.getByRole("link", { name: "Start sowing" })).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "Lineage" }));
  expect(
    (await screen.findByText("No recorded lineage.")).closest(".empty-state"),
  ).toBeNull();
  await user.click(screen.getByRole("tab", { name: "Photos" }));
  expect(
    (await screen.findByText("No photos yet.")).closest(
      ".detail-empty-message",
    ),
  ).toBeInTheDocument();
  for (const name of ["Choose file", "Paste image link", "From library"])
    expect(screen.getByRole("button", { name })).toBeVisible();
});

test("Create labels expose the real required identity and keep optional acquisition facts optional", async () => {
  mockApi(directoryHandler([]));
  const user = await openSeeds();
  await user.click(screen.getByRole("button", { name: "New seed lot" }));
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toBeRequired();
  for (const label of ["Lot label", "Storage location", "Notes"])
    expect(screen.getByLabelText(label)).not.toBeRequired();
  expect(screen.queryByText(/\(optional\)/)).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  // ACQUISITION-001: the Supplier appears once the answer needs it.
  expect(screen.queryByLabelText("Supplier")).not.toBeInTheDocument();
  await user.click(screen.getByRole("radio", { name: "Bought" }));
  expect(screen.getByRole("combobox", { name: "Supplier" })).not.toBeRequired();
  expect(
    screen.getByLabelText("Acquisition date precision", {
      selector: "#acquisition-precision",
    }),
  ).not.toBeRequired();
  await user.selectOptions(
    screen.getByLabelText("Acquisition date precision", {
      selector: "#acquisition-precision",
    }),
    "month",
  );
  expect(
    screen.getByLabelText("Year", { selector: "#acquisition-year" }),
  ).toBeRequired();
  expect(
    screen.getByLabelText("Month", { selector: "#acquisition-month" }),
  ).toBeRequired();
  expect(
    screen.queryByLabelText("Day", { selector: "#acquisition-day" }),
  ).not.toBeInTheDocument();
});

test("Seed row retains quantity and full Details retains storage context", async () => {
  mockApi(directoryHandler([lot()]));
  const user = await openSeeds();
  const row = await screen.findByRole("link", {
    name: /^(?!Create or record for |Open details |Details |Edit ).*Blue packet/,
  });
  expect(row).toHaveTextContent("remaining");
  expect(row).not.toHaveTextContent(location.display_path);
  await user.click(row);
  await assertDedicatedDetails();
  expect(
    screen.getAllByText(location.display_path, { exact: false }).length,
  ).toBeGreaterThan(0);
});

test("New SeedLot Back keeps the Seeds parent and restores its create action", async () => {
  mockApi(directoryHandler([lot()]));
  const user = await openSeeds();
  await user.click(screen.getByRole("button", { name: "New seed lot" }));
  expect(window.location.hash).toBe("#/seeds?action=create");
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  expect(window.location.hash).toBe("#/seeds");
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "New seed lot" })).toHaveFocus();
  });
  expect(
    screen.queryByRole("heading", { name: "Add seed lot" }),
  ).not.toBeInTheDocument();
});

test("identity-scoped Seeds survives URL reload, composes search and clears without losing lifecycle", async () => {
  const other = lot({
    id: "01900000-0000-7000-8000-000000000502",
    label: "Other packet",
    botanical_identity_id: secondIdentity.id,
    botanical_identity: {
      id: secondIdentity.id,
      display_label: secondIdentity.display_label,
    },
  });
  mockApi(directoryHandler([lot(), other]));
  const hash = `#/seeds?identity_id=${identity.id}&lifecycle=all&q=packet`;
  window.history.replaceState(null, "", hash);
  const user = userEvent.setup();
  const view = render(<App />);
  expect(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Blue packet/,
    }),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Other packet/,
    }),
  ).toBeNull();
  expect(
    screen.getByRole("button", { name: "Remove botanical identity filter" }),
  ).toHaveTextContent(identity.display_label);
  view.unmount();
  render(<App />);
  await screen.findByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Blue packet/,
  });
  await user.click(
    screen.getByRole("button", { name: "Remove botanical identity filter" }),
  );
  expect(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Other packet/,
    }),
  ).toBeVisible();
  expect(window.location.hash).toContain("lifecycle=all");
  expect(screen.getByLabelText("Search seed inventory")).toHaveValue("packet");
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  await waitFor(() => {
    expect(
      screen.queryByRole("link", {
        name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Other packet/,
      }),
    ).toBeNull();
  });
  expect(window.location.hash).toBe(hash);
});

test("Seeds List/Gallery keeps canonical filters, Details history and bulk choices", async () => {
  mockApi(directoryHandler([lot()]));
  const user = await openSeeds();
  setViewportMatches(false);
  await withDirectoryControls(user, async (scope) => {
    expect(await scope.findByRole("button", { name: "Gallery" })).toBeVisible();
  });
  await selectDirectoryFilter(user, "Lifecycle", "all");
  await user.type(screen.getByLabelText("Search seed inventory"), "Blue");
  await user.click(
    screen.getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Blue packet/,
    }),
  );
  await assertDedicatedDetails();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  await withDirectoryControls(user, async (scope) => {
    await user.click(scope.getByRole("button", { name: "Gallery" }));
  });
  expect(screen.getByLabelText("Search seed inventory")).toHaveValue("Blue");
  expect(window.location.hash).toContain("lifecycle=all");
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Select items" }));
  await user.click(screen.getByRole("button", { name: "Select visible" }));
  await user.click(screen.getByRole("button", { name: "List" }));
  expect(
    screen.getByRole("checkbox", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Select Seed Lot.*Blue packet/i,
    }),
  ).toBeChecked();
  expect(screen.getByText("1 selected")).toBeVisible();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  expect(await screen.findByRole("button", { name: "List" })).toBeVisible();
  expect(screen.getByLabelText("Search seed inventory")).toHaveValue("Blue");
  expect(
    screen.getByRole("checkbox", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Select Seed Lot.*Blue packet/i,
    }),
  ).toBeChecked();
  await browserForward();
  expect(await screen.findByRole("button", { name: "Gallery" })).toBeVisible();
});

test.each(["list", "gallery"])(
  "%s direct commands and modifier selection preserve presentation without Preview",
  async (mode) => {
    localStorage.clear();
    mockApi(directoryHandler([lot()]));
    const user = await openSeeds();
    setViewportMatches(false);
    // Seeds opens in List; the single toggle names the view it switches to.
    if (mode === "gallery")
      await user.click(screen.getByRole("button", { name: "Gallery" }));
    const row = screen
      .getByRole("list", { name: "Seed inventory" })
      .querySelector(".ui-directory-trigger");
    if (!row) throw new Error("Expected a record trigger");
    fireEvent.click(row, { ctrlKey: true });
    expect(
      screen.getByRole("checkbox", { name: /Select Seed Lot/ }),
    ).toBeChecked();
    expect(window.location.hash).not.toContain(lot().id);
    await user.click(
      screen.getByRole("button", {
        name: mode === "list" ? "Gallery" : "List",
      }),
    );
    expect(
      screen.getByRole("checkbox", { name: /Select Seed Lot/ }),
    ).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Exit selection" }));
    expect(
      screen.queryByRole("button", { name: "Edit Blue packet" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: /Blue packet/ }));
    await assertDedicatedDetails();
    expect(screen.getByRole("button", { name: "Actions" })).toBeVisible();
  },
);

test("directory rows offer no Edit; the record menu keeps only create/record actions", async () => {
  mockApi(directoryHandler([lot()]));
  const user = await openSeeds();
  setViewportMatches(false);
  await user.click(
    screen.getByRole("button", { name: "Create or record for Blue packet" }),
  );
  expect(
    screen.queryByRole("button", { name: "Edit Blue packet" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /^Open details/ }),
  ).not.toBeInTheDocument();
});

/** Assert the dedicated route and exclusive list/detail rendering boundary. */
async function assertDedicatedDetails() {
  await waitFor(() => {
    expect(window.location.hash).toMatch(
      /^#\/(seeds|sowings|plants|plant-groups)\//,
    );
    expect(
      document.querySelector(".ui-record-detail-workspace"),
    ).toBeInTheDocument();
    expect(
      document.querySelector(".ui-directory-records"),
    ).not.toBeInTheDocument();
  });
}

test("Seed selection highlights the whole row without navigation; normal click opens dedicated Details", async () => {
  mockApi(directoryHandler([lot()]));
  const user = await openSeeds();
  const list = screen.getByRole("list", { name: "Seed inventory" });
  const trigger = within(list).getByRole("link", {
    name: /^(?!Create or record for |Open details |Details |Edit ).*Blue packet/,
  });
  const row = trigger.closest("li");
  if (!row) throw new Error("Record row missing");
  expect(
    screen.queryByRole("complementary", { name: /Quick preview|inspection/i }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Select items" }));
  // Selection mode swaps the record link for a pressed-state toggle button.
  const toggle = within(row).getByRole("button", {
    name: /^(?!Create or record for ).*Blue packet/,
  });
  expect(within(row).queryByRole("link")).not.toBeInTheDocument();
  await user.click(toggle);
  expect(row).toHaveAttribute("data-selected", "true");
  expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(window.location.hash.split("?", 1)[0]).toBe("#/seeds");
  await user.click(toggle);
  expect(row).not.toHaveAttribute("data-selected");
  await user.click(screen.getByRole("button", { name: "Exit selection" }));
  await user.click(
    within(list).getByRole("link", {
      name: /^(?!Create or record for |Open details |Details |Edit ).*Blue packet/,
    }),
  );
  await assertDedicatedDetails();
  expect(
    await screen.findByRole("heading", { name: "Blue packet" }),
  ).toBeVisible();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  expect(
    await screen.findByRole("list", { name: "Seed inventory" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("complementary", { name: /Quick preview|inspection/i }),
  ).not.toBeInTheDocument();
});

test.each(["directory", "details"])(
  "botanical cover reaches SeedLot %s without designating or copying a record photo",
  async (surface) => {
    const current = lot({ primary_photo: null });
    window.history.replaceState(
      null,
      "",
      surface === "details" ? `#/seeds/${current.id}` : "#/seeds",
    );
    const requested: string[] = [];
    mockApi(
      directoryHandler([current], (path, init) => {
        requested.push(`${init?.method ?? "GET"} ${path}`);
        if (path === "/api/v1/botanical-identities")
          return json([{ ...identity, compact_cover_kind: "local" }]);
        if (
          path ===
          `/api/v1/botanical-identities/${identity.id}/cover-image/thumbnail`
        )
          return new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          });
        return undefined;
      }),
    );
    render(<App />);
    const cover = await screen.findByRole("img", {
      name: "Botanical identity cover for Blue packet",
    });
    expect(cover.getAttribute("src")).toMatch(/^blob:/);
    expect(requested).toContain(
      `GET /api/v1/botanical-identities/${identity.id}/cover-image/thumbnail`,
    );
    expect(
      requested.filter((x) => x === "GET /api/v1/botanical-identities"),
    ).toHaveLength(1);
    expect(requested.every((x) => x.startsWith("GET "))).toBe(true);
  },
);

test.each(["not-a-uuid", "01900000-0000-7000-8000-000000009999"])(
  "unavailable Seed route %s shows Seed lot not found with directory and search recovery (UX-30)",
  async (id) => {
    mockApi(directoryHandler([lot()]));
    window.history.replaceState(null, "", `#/seeds/${id}`);
    render(<App />);
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Seed lot not found",
      }),
    ).toBeVisible();
    expect(
      screen.getByText("This seed lot no longer exists or was deleted."),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Search the collection" }),
    ).toHaveAttribute("href", "#/dashboard?kind=seed_lot");
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Seed lot not found" }),
      ).toHaveFocus();
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole("link", { name: "Back to Seeds" }));
    expect(
      await screen.findByRole("list", { name: "Seed inventory" }),
    ).toBeVisible();
  },
);

test.each(["row", "action"])(
  "Seed %s Details focuses the title and Back restores the opened row",
  async (entry) => {
    mockApi(directoryHandler([lot()]));
    const user = await openSeeds();
    const row = within(
      await screen.findByRole("list", { name: "Seed inventory" }),
    ).getByRole("link", {
      name: /^(?!Create or record for |Open details |Details |Edit ).*Blue packet/,
    });
    await user.click(
      entry === "row" ? row : screen.getByRole("link", { name: /Blue packet/ }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Blue packet" }),
      ).toHaveFocus();
    });
    await browserBack();
    await waitFor(() => {
      expect(
        within(screen.getByRole("list", { name: "Seed inventory" })).getByRole(
          "link",
          {
            name: /^(?!Create or record for |Open details |Details |Edit ).*Blue packet/,
          },
        ),
      ).toHaveFocus();
    });
    await browserForward();
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Blue packet" }),
      ).toHaveFocus();
    });
  },
);

test("a half-typed acquisition date on an unknown-date lot counts as an unsaved change", async () => {
  mockApi(directoryHandler([lot({ acquisition_date: null })]));
  const user = await openSeeds();
  await user.click(
    await screen.findByRole("link", { name: /Clitoria ternatea/ }),
  );
  await assertDedicatedDetails();
  await openEditSeedLot(user);
  await openSection(user, "Acquisition");
  const precision = () =>
    screen.getByLabelText("Acquisition date precision", {
      selector: "#acquisition-precision",
    });
  expect(precision()).toHaveValue("");
  await user.selectOptions(precision(), "month");
  await openSection(user, "Acquisition");
  await user.type(
    screen.getByLabelText("Year", { selector: "#acquisition-year" }),
    "2024",
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "keep", "Discard unsaved seed lot changes?");
  expect(
    screen.getByLabelText("Year", { selector: "#acquisition-year" }),
  ).toHaveValue(2024);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "discard", "Discard unsaved seed lot changes?");
  await openEditSeedLot(user);
  await openSection(user, "Acquisition");
  // The stored unknown date reopens as unknown, not as the discarded fragment.
  expect(precision()).toHaveValue("");
  expect(
    screen.queryByLabelText("Year", { selector: "#acquisition-year" }),
  ).not.toBeInTheDocument();
});

test("UI-POLISH-008: Seed lot header has single primary action, Actions menu with Delete last, and tab aliases using replaceState", async () => {
  const record = lot();
  mockApi(directoryHandler([record]));
  window.history.replaceState(null, "", `#/seeds/${record.id}?tab=journal`);
  const user = userEvent.setup();
  render(<App />);
  const recordTablist = await screen.findByRole("tablist", {
    name: "Sections",
  });
  expect(
    within(recordTablist).getByRole("tab", { name: "Activity" }),
  ).toHaveAttribute("aria-selected", "true");
  // Non-overview tab collapses the header (no stat cards shown).
  expect(document.querySelector(".record-header")).toBeInTheDocument();
  expect(
    document.querySelector(".record-header--collapsed"),
  ).not.toBeInTheDocument();
  expect(document.querySelector(".record-stats")).not.toBeInTheDocument();

  // Switch back to Overview using replaceState (not pushState).
  const pushSpy = vi.spyOn(window.history, "pushState");
  const replaceSpy = vi.spyOn(window.history, "replaceState");
  await user.click(
    within(recordTablist).getByRole("tab", { name: "Overview" }),
  );
  expect(pushSpy).not.toHaveBeenCalled();
  expect(replaceSpy).toHaveBeenCalled();
  expect(document.querySelector(".record-header--collapsed")).toBeNull();

  // Primary action + visible Edit; Actions menu with Move, Re-identify, Show QR code, Print label, separator, Delete last.
  expect(screen.getByRole("link", { name: "Start sowing" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Edit seed lot" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  const items = screen.getAllByRole("menuitem");
  expect(items.map((el) => el.textContent.trim())).toEqual([
    "Move…",
    "Re-identify…",
    "Show QR code",
    "Print label",
    "Delete permanently",
  ]);
  expect(screen.getByRole("separator")).toBeInTheDocument();
});

test("UI-FOUNDATIONS-001: activating a SeedLot summary card with keyboard moves focus to the new tab", async () => {
  const record = lot();
  mockApi(directoryHandler([record]));
  window.history.replaceState(null, "", `#/seeds/${record.id}`);
  const user = userEvent.setup();
  render(<App />);
  const recordTablist = await screen.findByRole("tablist", {
    name: "Sections",
  });
  const summary = await screen.findByRole("region", { name: "Summary" });
  const statCard = within(summary).getByRole("button", { name: /sowing/i });
  statCard.focus();
  expect(statCard).toHaveFocus();
  await user.keyboard("{Enter}");
  const sowingsTab = within(recordTablist).getByRole("tab", {
    name: /Sowings/,
  });
  expect(sowingsTab).toHaveAttribute("aria-selected", "true");
  expect(sowingsTab).toHaveFocus();
});

test("adding without an identity marks and focuses that field and explains it once", async () => {
  mockApi(directoryHandler([]));
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await user.type(screen.getByLabelText("Quantity value"), "1.5");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await expectInvalidField(
    screen.getByRole("combobox", { name: "Botanical identity" }),
    "Choose a botanical identity.",
  );
  await expectInvalidField(
    screen.getByLabelText("Quantity value"),
    /whole number/i,
    { focused: false },
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "2 fields need attention",
  );
});

test("every server error lands on its own field in the create form", async () => {
  mockApi(
    directoryHandler([], (path, init) =>
      path === "/api/v1/seed-lots" && init?.method === "POST"
        ? json(
            {
              detail: [
                {
                  loc: ["body", "quantity", "value"],
                  type: "less_than_equal",
                  msg: "too large",
                  ctx: { le: 1000 },
                },
                {
                  loc: ["body", "acquisition", "accession_number"],
                  type: "string_too_long",
                  msg: "too long",
                  ctx: { max_length: 64 },
                },
              ],
            },
            422,
          )
        : undefined,
    ),
  );
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await chooseReference(user, "Botanical identity", "Clitoria ternatea");
  await user.type(screen.getByLabelText("Quantity value"), "5000");
  await user.click(screen.getByRole("radio", { name: "Bought" }));
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await expectInvalidField(
    screen.getByLabelText("Quantity value"),
    "Enter a value of at most 1000.",
  );
  await expectInvalidField(
    screen.getByLabelText("Accession number"),
    "Use at most 64 characters.",
    { focused: false },
  );
  expect(screen.getByLabelText("Quantity value")).toHaveValue("5000");
});

test("a stale location answered with a code is shown on the location field", async () => {
  mockApi(
    directoryHandler([], (path, init) =>
      path === "/api/v1/seed-lots" && init?.method === "POST"
        ? json(
            {
              detail: {
                code: "location_not_found",
                message: "Location not found",
              },
            },
            404,
          )
        : undefined,
    ),
  );
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await chooseReference(user, "Botanical identity", "Clitoria ternatea");
  await user.click(screen.getByRole("button", { name: "Add seed lot" }));
  await expectInvalidField(
    screen.getByRole("combobox", { name: "Storage location" }),
    "Location not found",
  );
});

test("a small create inside the seed lot form explains its own fields", async () => {
  mockApi(
    directoryHandler([], (path, init) =>
      path === "/api/v1/geographic-places" && init?.method === "POST"
        ? json(
            {
              detail: {
                code: "geographic_place_retired_ancestor",
                message: "Retired ancestor",
              },
            },
            409,
          )
        : undefined,
    ),
  );
  const user = await openSeeds();
  await user.click(await screen.findByRole("button", { name: "New seed lot" }));
  await user.type(
    screen.getByRole("combobox", { name: "Material provenance" }),
    "Valley",
  );
  await user.click(screen.getByRole("button", { name: /Create local place/ }));
  const dialog = await screen.findByRole("dialog", {
    name: "Create local geographic place",
  });
  const create = within(dialog).getByRole("button", {
    name: "Create and select",
  });
  await user.click(create);
  const parent = within(dialog).getByRole("combobox", { name: "Parent" });
  await expectInvalidField(parent, "Enter a value.");
  await chooseReference(user, "Parent", place.display_path);
  expect(parent).not.toHaveAttribute("aria-invalid");
  await user.click(create);
  await expectInvalidField(parent, /[Rr]eactivate/);
});

test("a deleted seed lot is named in the list until the person opens another page", async () => {
  const record = lot();
  let deleted = false;
  mockApi((path, init) => {
    if (init?.method === "DELETE") {
      deleted = true;
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/delete-preview")) return json({}, 404);
    return directoryHandler(deleted ? [] : [record])(path, init);
  });
  window.history.replaceState(null, "", `#/seeds/${record.id}`);
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(
    screen.getByRole("menuitem", { name: "Delete permanently" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Delete permanently" }),
  );
  await waitFor(() => {
    expect(window.location.hash).toBe("#/seeds");
  });
  expect(screen.getByTestId("deleted-notice")).toHaveTextContent(/deleted\.$/);
  // The sidebar changes the address without any browser event.
  await user.click(
    within(
      screen.getByRole("complementary", { name: "Application sidebar" }),
    ).getByRole("link", { name: "Sowings" }),
  );
  await waitFor(() => {
    expect(screen.getByTestId("deleted-notice")).toBeEmptyDOMElement();
  });
});

test.each([false, true])(
  "Settings protects the acquisition and its seed lot (lot edited: %s)",
  async (dirty) => {
    mockApi(
      directoryHandler([lot()], (path) => {
        if (path.startsWith("/api/v1/acquisitions?"))
          return json({ items: [], total: 0, offset: 0, limit: 100 });
        if (path === "/api/v1/acquisitions/accession-preview")
          return json({ next_accession_number: null });
      }),
    );
    window.history.replaceState(null, "", `#/seeds/${lot().id}`);
    const user = userEvent.setup();
    render(<App />);
    await openEditSeedLot(user);
    const editor = screen.getByRole("dialog", { name: "Edit Blue packet" });
    if (dirty)
      await user.type(within(editor).getByLabelText("Lot label"), " draft");
    const editHash = window.location.hash;
    await user.click(
      within(editor).getByRole("button", { name: "Link acquisition…" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "New acquisition…" }),
    );
    const origin = screen.getByRole("radio", {
      name: "From a garden, nursery or grower",
    });
    await user.click(origin);
    await user.click(screen.getByText("Accession number and notes"));
    const settings = screen.getByRole("link", {
      name: "set a template in Settings",
    });
    await user.click(settings);
    await answerDiscard(user, "keep");
    expect(window.location.hash).toBe(editHash);
    expect(origin).toBeChecked();
    await user.click(settings);
    await answerDiscard(user, "discard");
    if (dirty) {
      await answerDiscard(user, "keep", "Discard unsaved seed lot changes?");
      expect(window.location.hash).toBe(editHash);
      expect(within(editor).getByLabelText("Lot label")).toHaveValue(
        "Blue packet draft",
      );
    } else {
      await waitFor(() => {
        expect(window.location.hash).toBe("#/recording-defaults");
      });
    }
  },
);
