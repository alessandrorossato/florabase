import { eventIcons } from "../events/eventIcons";
import { expectHeadingOrder } from "../test/headings";
import { clearReference, pickReference } from "../test/referencePicker";
import { browserBack, browserForward } from "../test/history";
import { expectFormSection } from "../test/formSections";
import { createMediaQueryList } from "../test/mediaQuery";
import {
  directoryControls,
  selectDirectoryFilter,
} from "../test/directoryFilters";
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
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { App } from "../App";
import { openSection } from "../test/navigation";
import { expectInvalidField } from "../components/form/formTestHelpers";
import { answerDiscard, clickOutside } from "../test/discard";

function activityTab() {
  return within(screen.getByRole("tablist", { name: "Sections" })).getByRole(
    "tab",
    { name: "Journal" },
  );
}

async function openRecordAction(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  // Edit is a visible header button; the other record actions live in Actions.
  if (name.startsWith("Edit ")) {
    const edit = await screen.findByRole("button", { name });
    await user.click(edit);
    return edit;
  }
  const trigger = await screen.findByRole("button", { name: "Actions" });
  await user.click(trigger);
  await user.click(screen.getByRole("menuitem", { name }));
  return trigger;
}

const identityId = "01900000-0000-7000-8000-000000000101";
const otherIdentityId = "01900000-0000-7000-8000-000000000102";
const seedLotId = "01900000-0000-7000-8000-000000000201";
const supplierId = "01900000-0000-7000-8000-000000000301";
const locationId = "01900000-0000-7000-8000-000000000401";
const placeId = "01900000-0000-7000-8000-000000000501";
const sowingId = "01900000-0000-7000-8000-000000000601";
const plantId = "01900000-0000-7000-8000-000000000701";
const groupId = "01900000-0000-7000-8000-000000000702";
const eventId = "01900000-0000-7000-8000-000000000801";

const identities = [
  {
    id: identityId,
    scientific_name: "Persea americana",
    cultivar_name: null,
    common_name: "Avocado",
    display_label: "Persea americana",
    created_at: "2026-08-31T10:00:00Z",
    updated_at: "2026-08-31T10:00:00Z",
  },
  {
    id: otherIdentityId,
    scientific_name: "Cyphomandra betacea",
    cultivar_name: null,
    common_name: "Tamarillo",
    display_label: "Cyphomandra betacea",
    created_at: "2026-08-31T10:00:00Z",
    updated_at: "2026-08-31T10:00:00Z",
  },
];

const supplier = {
  id: supplierId,
  name: "Rossi Nursery",
  kind: "nursery",
  website: null,
  email: null,
  phone: null,
  notes: null,
  retired_at: null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};
const location = {
  id: locationId,
  name: "Bench 4",
  parent_id: null,
  display_path: "Greenhouse → Bench 4",
  retired_at: null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};
const place = {
  id: placeId,
  name: "Sicily",
  parent_id: "world",
  display_path: "World → Europe → Italy → Sicily",
  place_kind: "custom",
  place_type: "other_named_area",
  provenance_site_count: 0,
  direct_usage_count: 0,
  subtree_provenance_site_count: 0,
  subtree_direct_usage_count: 0,
  subtree_native_range_count: 0,
  subtree_supplier_count: 0,
  source_name: null,
  source_version: null,
  source_code_type: null,
  source_code: null,
  retired_at: null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};
const sowing = {
  id: sowingId,
  seed_lot_id: seedLotId,
  seed_lot: {
    id: seedLotId,
    label: "Tamarillo packet",
    lifecycle: "active",
    botanical_identity_id: otherIdentityId,
    botanical_identity_display_label: "Cyphomandra betacea",
  },
  label: "Tray A",
  sowing_date: { precision: "month", year: 2026, month: 4 },
  quantity: null,
  germinated_count: 12,
  location_id: null,
  location: null,
  substrate: null,
  method_container: null,
  pretreatment: null,
  temperature_min_c: null,
  temperature_max_c: null,
  environment: null,
  lifecycle: "completed",
  notes: null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};

function plant(overrides: Record<string, unknown> = {}) {
  return {
    id: plantId,
    botanical_identity_id: identityId,
    botanical_identity: { id: identityId, display_label: "Persea americana" },
    label: "Avocado #1",
    originating_sowing_id: null,
    originating_sowing: null,
    originating_plant_group_id: null,
    originating_plant_group: null,
    direct_origin_kind: "purchased",
    direct_origin_detail: null,
    supplier_id: supplierId,
    supplier: { id: supplierId, name: supplier.name },
    material_provenance_place_id: placeId,
    material_provenance: { id: placeId, display_path: place.display_path },
    location_id: locationId,
    location: { id: locationId, display_path: location.display_path },
    collection_entry_date: { precision: "year", year: 2025 },
    lifecycle: "active",
    notes: "Grafted specimen.",
    created_at: "2026-08-31T10:00:00Z",
    updated_at: "2026-08-31T10:00:00Z",
    ...overrides,
  };
}

function group(overrides: Record<string, unknown> = {}) {
  return {
    id: groupId,
    botanical_identity_id: otherIdentityId,
    botanical_identity: {
      id: otherIdentityId,
      display_label: "Cyphomandra betacea",
    },
    label: "Seedlings 2026",
    originating_sowing_id: sowingId,
    originating_sowing: {
      id: sowingId,
      label: "Tray A",
      lifecycle: "completed",
      seed_lot_id: seedLotId,
      botanical_identity_id: otherIdentityId,
      botanical_identity_display_label: "Cyphomandra betacea",
    },
    direct_origin_kind: null,
    direct_origin_detail: null,
    supplier_id: null,
    supplier: null,
    material_provenance_place_id: null,
    material_provenance: null,
    location_id: null,
    location: null,
    collection_entry_date: null,
    lifecycle: "completed",
    quantity: { value: 0, is_approximate: false },
    notes: null,
    created_at: "2026-08-31T10:00:00Z",
    updated_at: "2026-08-31T10:00:00Z",
    ...overrides,
  };
}

function journalEvent(kind: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `${eventId.slice(0, -2)}${String(Object.keys(eventKinds).indexOf(kind) + 1).padStart(2, "0")}`,
    target: {
      type: "plant",
      id: plantId,
      label: "Avocado #1",
      lifecycle: "active",
      botanical_identity: { id: identityId, display_label: "Persea americana" },
    },
    kind,
    occurred_on: null,
    notes: null,
    destination_location_id: null,
    destination_location: null,
    recipient: null,
    resulting_plant_id: null,
    resulting_plant: null,
    measurement_corrections: [] as unknown[],
    created_at: "2026-09-02T10:00:00Z",
    updated_at: "2026-09-02T10:00:00Z",
    ...overrides,
  };
}

const eventKinds: Record<string, string> = {
  observation: "Observation",
  movement: "Movement",
  repotting: "Repotting",
  flowering: "Flowering",
  fruiting: "Fruiting",
  pruning: "Pruning",
  treatment: "Treatment",
  harvest: "Harvest",
  extraction: "Extraction",
  reintegration: "Reintegration",
  transfer: "Transfer",
  death: "Death",
  loss: "Loss",
  discarded: "Discarded",
  other: "Other",
};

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

function body(init?: RequestInit): Record<string, unknown> {
  if (typeof init?.body !== "string") throw new Error("Expected JSON body");
  return JSON.parse(init.body) as Record<string, unknown>;
}

function mockApi(handler: Handler, identityRecords = identities) {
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
    if (path.endsWith("/health"))
      return Promise.resolve(json({ status: "ok" }));
    if (path === "/api/v1/provenance-sites") return Promise.resolve(json([]));
    if (path === "/api/v1/botanical-identities")
      return Promise.resolve(json(identityRecords));
    if (
      (path === "/protected-target-thumbnail" ||
        path === "/api/v1/attachments/photo/thumbnail") &&
      (!init?.method || init.method === "GET")
    ) {
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    }
    if (path === "/api/v1/offline-actions")
      return journalEntryAction(handler, init);
    const response = handler(path, init);
    if (!response)
      throw new Error(`Unhandled request: ${path} ${init?.method ?? "GET"}`);
    return Promise.resolve(response);
  });
}

/** New journal entries come as an offline action; the handlers only know the record's journal. */
async function journalEntryAction(handler: Handler, init?: RequestInit) {
  const action = body(init).action as {
    type: string;
    target_kind: string;
    target_id: string;
    event: unknown;
  };
  expect(action.type).toBe("journal_entry");
  expect(new Headers(init?.headers).get("Idempotency-Key")).toBeTruthy();
  const records = action.target_kind === "plant" ? "plants" : "plant-groups";
  const path = `/api/v1/${records}/${action.target_id}/events`;
  const response = await handler(path, {
    ...init,
    body: JSON.stringify(action.event),
  });
  if (!response) throw new Error(`Unhandled request: ${path} POST`);
  if (!response.ok) return response;
  const { id } = (await response.json()) as { id: string };
  return json(
    {
      id: "action",
      type: "journal_entry",
      outcome: "applied",
      event_ids: [id],
      batch_id: null,
      skipped: [],
      entry_not_saved: false,
      replayed: false,
    },
    201,
  );
}

function plantHandler(
  plants: unknown[],
  groups: unknown[],
  custom?: Handler,
): Handler {
  return (path, init) => {
    const customResponse = custom?.(path, init);
    if (customResponse !== undefined) return customResponse;
    const reading = !init?.method || init.method === "GET";
    if (path === "/api/v1/plants" && reading) return json(plants);
    if (path === "/api/v1/plant-groups" && reading) return json(groups);
    if (path.endsWith("/events") && reading) return json([]);
    if (path.startsWith("/api/v1/plants/") && reading) {
      const match = plants.find(
        (item) =>
          typeof item === "object" &&
          item !== null &&
          "id" in item &&
          item.id === path.split("/").at(-1),
      );
      return match ? json(match) : json({ detail: "not found" }, 404);
    }
    if (path.startsWith("/api/v1/plant-groups/") && reading) {
      const match = groups.find(
        (item) =>
          typeof item === "object" &&
          item !== null &&
          "id" in item &&
          item.id === path.split("/").at(-1),
      );
      return match ? json(match) : json({ detail: "not found" }, 404);
    }
    if (path === "/api/v1/sowings") return json([sowing]);
    if (path === "/api/v1/suppliers") return json([supplier]);
    if (path === "/api/v1/geographic-places") return json([place]);
    if (path === "/api/v1/locations") return json([location]);
    return undefined;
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

async function openPlants(waitForReady = true) {
  // Existing interaction cases exercise the list-to-detail mobile path.
  setViewportMatches(true);
  const user = userEvent.setup();
  render(<App />);
  await openSection(user, "Plants");
  if (waitForReady) {
    await screen.findByRole(
      "heading",
      { name: "Plants", level: 1 },
      { timeout: 10_000 },
    );
    await waitFor(() => {
      expect(screen.queryByText("Loading Plants…")).not.toBeInTheDocument();
    });
  }
  return user;
}

async function chooseReference(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  option: string,
) {
  await user.click(screen.getByRole("combobox", { name: label }));
  await user.click(screen.getByRole("option", { name: new RegExp(option) }));
}

async function navigateHistory(
  event: "hashchange" | "popstate",
  navigate: () => void,
) {
  await act(async () => {
    await new Promise<void>((resolve) => {
      window.addEventListener(
        event,
        () => {
          resolve();
        },
        { once: true },
      );
      navigate();
    });
  });
}

beforeEach(() => {
  window.history.replaceState(null, "", "#/dashboard");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test.each(["plant", "plant-group"] as const)(
  "authenticated %s deep link opens existing detail with its label action",
  async (kind) => {
    const record = kind === "plant" ? plant() : group();
    window.location.hash = `#/${kind === "plant" ? "plants" : "plant-groups"}/${record.id}`;
    mockApi(plantHandler([plant()], [group()]));
    await act(async () => {
      render(<App />);
      await Promise.resolve();
    });
    // Let the real cold workspace import finish before querying its detail.
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(
      screen.getByRole("button", { name: "Add journal entry" }),
    ).toBeVisible();
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Print label" }),
    ).toHaveAttribute("href", `#/labels?kind=${kind}&record=${record.id}`);
    expect(
      screen.getByRole("menuitem", { name: "Record harvest" }),
    ).toHaveAttribute(
      "href",
      `#/harvests?action=create&sourceType=${kind === "plant" ? "plant" : "plant_group"}&source=${record.id}`,
    );
    expect(
      screen.getByRole("button", {
        name: kind === "plant" ? "Edit Plant" : "Edit Plant group",
      }),
    ).toBeVisible();
  },
);

test("Plant and PlantGroup detail hashes retain Events across navigation and browser history", async () => {
  window.history.replaceState(null, "", `#/plants/${plantId}?tab=events`);
  mockApi(plantHandler([plant()], [group()]));
  await act(async () => {
    render(<App />);
    await Promise.resolve();
  });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(
    await screen.findByRole("heading", { name: "Avocado #1" }),
  ).toBeVisible();
  expect(activityTab()).toHaveAttribute("aria-selected", "true");

  await navigateHistory("hashchange", () => {
    window.location.hash = `#/plant-groups/${groupId}?tab=events`;
  });
  expect(
    await screen.findByRole("heading", { name: "Seedlings 2026" }),
  ).toBeVisible();
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Actions" }));
  expect(screen.getByRole("menuitem", { name: "Print label" })).toHaveAttribute(
    "href",
    `#/labels?kind=plant-group&record=${groupId}`,
  );
  expect(activityTab()).toHaveAttribute("aria-selected", "true");

  await navigateHistory("popstate", () => {
    window.history.back();
  });
  expect(
    await screen.findByRole("heading", { name: "Avocado #1" }),
  ).toBeVisible();
  expect(activityTab()).toHaveAttribute("aria-selected", "true");

  await navigateHistory("popstate", () => {
    window.history.forward();
  });
  expect(
    await screen.findByRole("heading", { name: "Seedlings 2026" }),
  ).toBeVisible();
  expect(activityTab()).toHaveAttribute("aria-selected", "true");

  await navigateHistory("hashchange", () => {
    window.location.hash = "#/plants";
  });
  expect(
    await screen.findByRole("searchbox", { name: "Search Plants" }),
  ).toBeVisible();
});

test("Plants navigation exposes loading, empty, missing-identity, and failure states", async () => {
  mockApi((path) => {
    if (path === "/api/v1/plants" || path === "/api/v1/plant-groups")
      return new Promise<Response>(() => undefined);
    if (
      path === "/api/v1/sowings" ||
      path === "/api/v1/suppliers" ||
      path === "/api/v1/geographic-places" ||
      path === "/api/v1/locations"
    )
      return json([]);
    return undefined;
  });
  await openPlants(false);
  expect(screen.getByRole("status")).toHaveTextContent("Loading Plants");

  cleanup();
  vi.restoreAllMocks();
  mockApi(plantHandler([], []), []);
  await openPlants();
  expect(
    await screen.findByRole("heading", { name: "No Plants recorded yet" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "New plant or group" }),
  ).toBeDisabled();
  expect(
    screen.getByText(/Botanical identity is required/),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Open Botanical identities" }),
  ).toHaveAttribute("href", "#/identities");
  expect(screen.queryByText(/Use New plant or group/)).not.toBeInTheDocument();

  cleanup();
  vi.restoreAllMocks();
  mockApi(
    plantHandler([], [], (path) =>
      path === "/api/v1/plants" ? json({ detail: "failed" }, 500) : undefined,
    ),
  );
  await openPlants();
  expect(await screen.findByRole("alert")).toHaveTextContent("could not load");
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
});

test("Plants reads Sowings only for the form and still finds a Plant by its seed lot", async () => {
  const fetchMock = mockApi(
    plantHandler(
      [
        plant({
          originating_sowing_id: sowingId,
          originating_sowing: {
            id: sowingId,
            label: "Tray A",
            lifecycle: "active",
            seed_lot_id: "seed-lot-id",
            seed_lot_label: "Blue packet",
            botanical_identity_id: identityId,
            botanical_identity_display_label: "Persea americana",
          },
        }),
      ],
      [],
    ),
  );
  const user = await openPlants();
  await screen.findByRole("link", { name: /Avocado #1/ });
  const sowingReads = () =>
    fetchMock.mock.calls.filter(([input]) => input === "/api/v1/sowings");
  await user.type(screen.getByRole("searchbox"), "blue packet");
  expect(screen.getByRole("link", { name: /Avocado #1/ })).toBeVisible();
  await user.type(screen.getByRole("searchbox"), " missing");
  await waitFor(() => {
    expect(
      screen.queryByRole("link", { name: /Avocado #1/ }),
    ).not.toBeInTheDocument();
  });
  expect(sowingReads()).toHaveLength(0);
});

test("FN-02 Plants sort by name and collection-entry date", async () => {
  mockApi(
    plantHandler(
      [
        plant({ id: "p-b", label: "Bay", collection_entry_date: null }),
        plant({
          id: "p-c",
          label: "Cedar",
          collection_entry_date: { precision: "year", year: 2020 },
        }),
      ],
      [
        group({
          id: "g-a",
          label: "Apple seedlings",
          lifecycle: "active",
          collection_entry_date: { precision: "month", year: 2026, month: 2 },
        }),
      ],
    ),
  );
  const user = await openPlants();
  await screen.findByText("Cedar");
  const labels = () =>
    screen
      .getAllByText(/^(Bay|Cedar|Apple seedlings)$/)
      .map((node) => node.textContent);
  const sort = (await directoryControls(user)).getByRole("combobox", {
    name: "Sort by",
  });
  await user.selectOptions(sort, "name");
  expect(labels()).toEqual(["Apple seedlings", "Bay", "Cedar"]);
  await user.selectOptions(sort, "name_desc");
  expect(labels()).toEqual(["Cedar", "Bay", "Apple seedlings"]);
  await user.selectOptions(sort, "newest");
  expect(labels()).toEqual(["Apple seedlings", "Cedar", "Bay"]);
  await user.selectOptions(sort, "oldest");
  expect(labels()).toEqual(["Cedar", "Apple seedlings", "Bay"]);
});

test("unified rows, search, lifecycle and type filters, detail, and Back remain accessible", async () => {
  mockApi(plantHandler([plant()], [group()]));
  const user = await openPlants();
  const plantRow = await screen.findByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1.*Persea americana.*Plant/s,
  });
  expect(within(plantRow).getByText("Plant")).toBeInTheDocument();
  expect(screen.queryByText("Seedlings 2026")).not.toBeInTheDocument();

  await selectDirectoryFilter(user, "Lifecycle", "history");
  const groupRow = screen.getByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026.*Cyphomandra betacea.*Group.*0 plants/s,
  });
  expect(within(groupRow).getByText("Group")).toBeInTheDocument();
  await selectDirectoryFilter(user, "Lifecycle", "all");

  const search = screen.getByRole("searchbox", { name: "Search Plants" });
  for (const query of ["Persea", "Avocado #1", "Bench 4", "Rossi Nursery"]) {
    await user.clear(search);
    await user.type(search, query);
    expect(screen.getByText("Avocado #1")).toBeInTheDocument();
  }
  await user.clear(search);
  await user.type(search, "Tray A");
  expect(screen.getByText("Seedlings 2026")).toBeInTheDocument();
  await user.clear(search);

  await selectDirectoryFilter(user, "Type", "plant");
  expect(screen.getByText("Avocado #1")).toBeInTheDocument();
  expect(screen.queryByText("Seedlings 2026")).not.toBeInTheDocument();
  await selectDirectoryFilter(user, "Type", "group");
  expect(screen.getByText("Seedlings 2026")).toBeInTheDocument();
  expect(screen.queryByText("Avocado #1")).not.toBeInTheDocument();
  await selectDirectoryFilter(user, "Lifecycle", "active");
  expect(screen.getByText(/No Plants match/)).toBeInTheDocument();
  await selectDirectoryFilter(user, "Lifecycle", "all");
  await selectDirectoryFilter(user, "Type", "plant");
  const selectedRow = screen.getByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
  });
  await user.click(selectedRow);
  await assertDedicatedDetails();
  expect(
    await screen.findByRole("heading", { name: "Avocado #1" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Grafted specimen.")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "← Back to Plants" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "New plant or group" }),
  ).not.toBeInTheDocument();
  await user.click(
    within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole(
      "link",
      { name: "Plants" },
    ),
  );
  expect(screen.getByRole("list", { name: "Plants collection" })).toHaveFocus();
});

test("one New disclosure chooses type and supports BotanicalIdentity-only Plant creation", async () => {
  const payloads: Record<string, unknown>[] = [];
  let plants: unknown[] = [];
  mockApi(
    plantHandler(plants, [], (path, init) => {
      if (path === "/api/v1/plants" && init?.method === "POST") {
        const payload = body(init);
        payloads.push(payload);
        const created = plant({
          ...payload,
          id: "created-plant",
          botanical_identity: {
            id: identityId,
            display_label: "Persea americana",
          },
          direct_origin_kind: payload.direct_origin_kind ?? "unknown",
          supplier: null,
          material_provenance: null,
          location: null,
          originating_sowing: null,
        });
        plants = [created];
        expect(new Headers(init.headers).get("X-CSRF-Token")).toBe("csrf");
        return json(created, 201);
      }
      if (path === "/api/v1/plants" && (!init?.method || init.method === "GET"))
        return json(plants);
      return undefined;
    }),
  );
  const user = await openPlants();
  const trigger = await screen.findByRole("button", {
    name: "New plant or group",
  });
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  expect(trigger).toBeEnabled();
  expect(screen.getByText(/Use New plant or group/)).toBeVisible();
  await user.click(trigger);
  expect(
    screen.queryByRole("button", { name: "New plant or group" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "What are you tracking?" }),
  ).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: /Plant.*One individually/s }),
  );
  const identity = screen.getByRole("combobox", {
    name: "Botanical identity",
  });
  await user.clear(identity);
  await user.type(identity, "Persea");
  await user.click(screen.getByRole("option", { name: /Persea americana/ }));
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant" }));
  expect(
    await screen.findByText("Plant was added to the collection."),
  ).toBeInTheDocument();
  const feedbackRoute = window.location.hash;
  await browserBack();
  await browserForward();
  await waitFor(() => {
    expect(window.location.hash).toBe(feedbackRoute);
    expect(
      screen.getByText("Plant was added to the collection."),
    ).toBeVisible();
    expect(
      document.querySelector(".ui-record-detail-workspace"),
    ).toBeInTheDocument();
  });
  expect(payloads[0]).toMatchObject({
    botanical_identity_id: identityId,
    label: null,
    originating_sowing_id: null,
    direct_origin_kind: "unknown",
    location_id: null,
    collection_entry_date: null,
    lifecycle: "active",
    notes: null,
  });
  expect(
    screen.queryByRole("button", { name: "New plant or group" }),
  ).not.toBeInTheDocument();
  await user.click(
    within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole(
      "link",
      { name: "Plants" },
    ),
  );
  expect(
    await screen.findByRole("button", { name: "New plant or group" }),
  ).toHaveAttribute("aria-expanded", "false");
});

test("UX-ENTRY-001 Save and add another keeps the Plant form and identity", async () => {
  const payloads: Record<string, unknown>[] = [];
  let plants: unknown[] = [];
  mockApi(
    plantHandler(plants, [], (path, init) => {
      if (path === "/api/v1/plants" && init?.method === "POST") {
        const payload = body(init);
        payloads.push(payload);
        const created = plant({
          ...payload,
          id: `created-plant-${String(payloads.length)}`,
          supplier: null,
          material_provenance: null,
          location: null,
        });
        plants = [...plants, created];
        return json(created, 201);
      }
      if (path === "/api/v1/plants" && (!init?.method || init.method === "GET"))
        return json(plants);
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("button", { name: "New plant or group" }),
  );
  await user.click(
    screen.getByRole("button", { name: /Plant.*One individually/s }),
  );
  await chooseReference(user, "Botanical identity", "Persea americana");
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Label"), "Avocado A");
  expectFormSection("Lifecycle & notes");
  await user.click(
    screen.getByRole("button", { name: "Save and add another" }),
  );
  expect(
    await screen.findByText(
      "Plant was added to the collection. Add the next one.",
    ),
  ).toBeInTheDocument();
  expectFormSection("Essentials");
  expect(screen.getByLabelText("Label")).toHaveValue("");
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toHaveValue("Persea americana");
  await user.type(screen.getByLabelText("Label"), "Avocado B");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant" }));
  expect(
    await screen.findByText("Plant was added to the collection."),
  ).toBeInTheDocument();
  expect(
    payloads.map((item) => [item.botanical_identity_id, item.label]),
  ).toEqual([
    [identityId, "Avocado A"],
    [identityId, "Avocado B"],
  ]);
});

test("FN-04 a long Supplier list is searchable by typing and keyboard", async () => {
  const suppliers = Array.from({ length: 60 }, (_, index) => ({
    ...supplier,
    id: `supplier-${String(index)}`,
    name: `Nursery ${String(index).padStart(2, "0")}`,
  }));
  mockApi(
    plantHandler([], [], (path) =>
      path === "/api/v1/suppliers" ? json(suppliers) : undefined,
    ),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("button", { name: "New plant or group" }),
  );
  await user.click(
    screen.getByRole("button", { name: /Plant.*One individually/s }),
  );
  expectFormSection("Origin");
  await user.click(screen.getByLabelText("Bought"));
  expectFormSection("Origin");
  const picker = screen.getByRole("combobox", { name: "Supplier" });
  await user.click(picker);
  const menu = () => within(screen.getByRole("listbox")).getAllByRole("option");
  expect(menu()).toHaveLength(60);
  await user.type(picker, "nursery 4");
  expect(menu()).toHaveLength(10);
  await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
  expect(picker).toHaveValue("Nursery 42");
  expect(picker).toHaveAttribute("aria-expanded", "false");
});

test("minimal group creation keeps quantity unknown", async () => {
  const payloads: Record<string, unknown>[] = [];
  let groups: unknown[] = [];
  mockApi(
    plantHandler([], groups, (path, init) => {
      if (path === "/api/v1/plant-groups" && init?.method === "POST") {
        const payload = body(init);
        payloads.push(payload);
        const created = group({
          ...payload,
          id: "created-group",
          botanical_identity_id: identityId,
          botanical_identity: {
            id: identityId,
            display_label: "Persea americana",
          },
          quantity: null,
          originating_sowing: null,
          direct_origin_kind: "unknown",
        });
        groups = [created];
        return json(created, 201);
      }
      if (
        path === "/api/v1/plant-groups" &&
        (!init?.method || init.method === "GET")
      )
        return json(groups);
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("button", { name: "New plant or group" }),
  );
  await user.click(
    screen.getByRole("button", { name: /Plant group.*Multiple/s }),
  );
  await chooseReference(user, "Botanical identity", "Persea americana");
  expect(
    screen.getByRole("group", { name: /Quantity/ }),
  ).toHaveAccessibleDescription(
    /Exact only for a known count.*Unknown rather than guessing/i,
  );
  expect(screen.getByLabelText("Quantity kind")).toHaveValue("unknown");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant group" }));
  await screen.findByText("Plant group was added to the collection.");
  await browserBack();
  await browserForward();
  await waitFor(() => {
    expect(
      screen.getByText("Plant group was added to the collection."),
    ).toBeVisible();
  });
  expect(payloads[0]).toMatchObject({
    botanical_identity_id: identityId,
    quantity: null,
    lifecycle: "active",
  });
});

test("layered help explains Plant location, supplier and provenance", async () => {
  mockApi(plantHandler([], []));
  const user = await openPlants();
  await user.click(
    await screen.findByRole("button", { name: "New plant or group" }),
  );
  await user.click(
    screen.getByRole("button", { name: /Plant.*One individually/s }),
  );

  expectFormSection("Essentials");
  expect(screen.getByLabelText("Current location")).toHaveAccessibleDescription(
    /record movements in Journal/i,
  );
  expectFormSection("Origin");
  await user.click(screen.getByLabelText("Bought"));
  expect(screen.getByLabelText("Supplier")).toHaveAccessibleDescription(
    /does not establish biological origin/i,
  );
  expect(
    screen.getByLabelText("Material provenance"),
  ).toHaveAccessibleDescription(/originated or was collected/i);
  expectFormSection("Lifecycle & notes");
  expect(
    screen.getByLabelText("Notes", { selector: "textarea" }),
  ).not.toHaveAttribute("aria-describedby");
});

test("direct origin, references, partial date, Location, lifecycle, notes, and stale Other detail map coherently", async () => {
  const payloads: Record<string, unknown>[] = [];
  let plants: unknown[] = [];
  mockApi(
    plantHandler(plants, [], (path, init) => {
      if (path === "/api/v1/plants" && init?.method === "POST") {
        const payload = body(init);
        payloads.push(payload);
        const created = plant({
          ...payload,
          id: "full",
          botanical_identity: {
            id: identityId,
            display_label: "Persea americana",
          },
        });
        plants = [created];
        return json(created, 201);
      }
      if (path === "/api/v1/plants" && (!init?.method || init.method === "GET"))
        return json(plants);
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("button", { name: "New plant or group" }),
  );
  await user.click(
    screen.getByRole("button", { name: /Plant.*One individually/s }),
  );
  await chooseReference(user, "Botanical identity", "Persea americana");
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Label"), "Courtyard avocado");
  expectFormSection("Origin");
  expectFormSection("Origin");
  await user.click(screen.getByRole("button", { name: "Something else…" }));
  expectFormSection("Origin");
  expect(screen.getByLabelText("Other origin detail")).toBeRequired();
  expect(
    document.querySelector('label[for="plant-origin-detail"]'),
  ).toHaveAttribute("data-required", "true");
  await user.type(
    screen.getByLabelText("Other origin detail"),
    "Market rescue",
  );
  expectFormSection("Origin");
  await user.click(screen.getByLabelText("Bought"));
  expect(
    screen.queryByLabelText("Other origin detail"),
  ).not.toBeInTheDocument();
  expectFormSection("Origin");
  await pickReference(user, screen.getByLabelText("Supplier"), supplier.name);
  expectFormSection("Origin");
  await pickReference(
    user,
    screen.getByLabelText("Material provenance"),
    place.display_path,
  );
  expectFormSection("Essentials");
  await pickReference(
    user,
    screen.getByLabelText("Current location"),
    location.display_path,
  );
  expectFormSection("Origin");
  await user.selectOptions(
    screen.getByLabelText("Collection-entry date precision"),
    "year",
  );
  expectFormSection("Origin");
  await user.clear(screen.getByLabelText("Year"));
  expectFormSection("Origin");
  await user.type(screen.getByLabelText("Year"), "2024");
  expectFormSection("Lifecycle & notes");
  await user.selectOptions(screen.getByLabelText("Lifecycle"), "dead");
  expectFormSection("Lifecycle & notes");
  await user.type(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "Retained history.",
  );
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant" }));
  expect(
    await screen.findByRole("link", { name: "Rossi Nursery" }),
  ).toHaveAttribute("href", `#/suppliers/${supplierId}`);
  expect(payloads[0]).toMatchObject({
    label: "Courtyard avocado",
    direct_origin_kind: "purchased",
    direct_origin_detail: null,
    supplier_id: supplierId,
    material_provenance_place_id: placeId,
    location_id: locationId,
    collection_entry_date: { precision: "year", year: 2024 },
    lifecycle: "dead",
    notes: "Retained history.",
  });
});

test("known Sowing clears direct provenance and preserves an independently chosen identity", async () => {
  const payloads: Record<string, unknown>[] = [];
  let plants: unknown[] = [];
  mockApi(
    plantHandler(plants, [], (path, init) => {
      if (path === "/api/v1/plants" && init?.method === "POST") {
        const payload = body(init);
        payloads.push(payload);
        const created = plant({
          ...payload,
          id: "sowing-plant",
          botanical_identity: {
            id: identityId,
            display_label: "Persea americana",
          },
          originating_sowing: group().originating_sowing,
          supplier: null,
          material_provenance: null,
        });
        plants = [created];
        return json(created, 201);
      }
      if (path === "/api/v1/plants" && (!init?.method || init.method === "GET"))
        return json(plants);
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("button", { name: "New plant or group" }),
  );
  await user.click(
    screen.getByRole("button", { name: /Plant.*One individually/s }),
  );
  await chooseReference(user, "Botanical identity", "Persea americana");
  expectFormSection("Origin");
  expectFormSection("Origin");
  await user.click(screen.getByLabelText("Bought"));
  expectFormSection("Origin");
  await pickReference(user, screen.getByLabelText("Supplier"), supplier.name);
  expectFormSection("Origin");
  // ACQUISITION-001: "My own seed or cutting" offers the Sowing and hides purchase fields.
  await user.click(screen.getByLabelText("My own seed or cutting"));
  expect(screen.queryByLabelText("Supplier")).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText("Material provenance"),
  ).not.toBeInTheDocument();
  await chooseReference(user, "Originating Sowing", "Tray A");
  expectFormSection("Origin");
  expect(
    screen.getByText(
      "This item will show the acquisition of the item it comes from.",
    ),
  ).toBeVisible();
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant" }));
  expect(payloads[0]).toMatchObject({
    botanical_identity_id: identityId,
    originating_sowing_id: sowingId,
    direct_origin_kind: null,
    direct_origin_detail: null,
    supplier_id: null,
    material_provenance_place_id: null,
  });
});

// ACQUISITION-001 payload equality: each answer sends exactly the origin columns the old
// Direct origin select sent for the matching kind; only "Collected in the wild" adds a W
// acquisition (the wild plant maps to Other with no detail).
test.each([
  { answer: "Bought", kind: "purchased", detail: null, acquisition: undefined },
  {
    answer: "Gift or swap",
    kind: "gift_exchange",
    detail: null,
    acquisition: undefined,
  },
  {
    answer: "My own seed or cutting",
    kind: "collection_produced",
    detail: null,
    acquisition: undefined,
  },
  {
    answer: "Collected in the wild",
    kind: "other",
    detail: null,
    acquisition: {
      accession_number: null,
      provenance_type: "W",
      collector: "A. Collector",
      collector_number: null,
      permit_reference: null,
    },
  },
  { answer: "Unknown", kind: "unknown", detail: null, acquisition: undefined },
  {
    answer: "Something else…",
    kind: "other",
    detail: "Market rescue",
    acquisition: undefined,
  },
])(
  "ACQUISITION-001 $answer sends the same Plant payload as the old origin select",
  async ({ answer, kind, detail, acquisition }) => {
    const payloads: Record<string, unknown>[] = [];
    let plants: unknown[] = [];
    mockApi(
      plantHandler(plants, [], (path, init) => {
        if (path === "/api/v1/acquisitions/accession-preview")
          return json({ template: null, next_accession_number: null });
        if (path === "/api/v1/plants" && init?.method === "POST") {
          const payload = body(init);
          payloads.push(payload);
          const created = plant({
            ...payload,
            id: "question-plant",
            botanical_identity: {
              id: identityId,
              display_label: "Persea americana",
            },
            supplier: null,
            material_provenance: null,
            location: null,
            originating_sowing: null,
          });
          plants = [created];
          return json(created, 201);
        }
        if (
          path === "/api/v1/plants" &&
          (!init?.method || init.method === "GET")
        )
          return json(plants);
        return undefined;
      }),
    );
    const user = await openPlants();
    await user.click(
      await screen.findByRole("button", { name: "New plant or group" }),
    );
    await user.click(
      screen.getByRole("button", { name: /Plant.*One individually/s }),
    );
    await chooseReference(user, "Botanical identity", "Persea americana");
    expectFormSection("Origin");
    expect(
      screen.getByRole("group", { name: "Where did it come from?" }),
    ).toBeVisible();
    if (answer === "Something else…") {
      await user.click(screen.getByRole("button", { name: answer }));
      expectFormSection("Origin");
      await user.type(
        screen.getByLabelText("Other origin detail"),
        "Market rescue",
      );
    } else {
      await user.click(screen.getByRole("radio", { name: answer }));
    }
    if (acquisition) {
      expectFormSection("Origin");
      await user.type(screen.getByLabelText("Collector"), "A. Collector");
    }
    expectFormSection("Lifecycle & notes");
    await user.click(screen.getByRole("button", { name: "Record Plant" }));
    await screen.findByText("Plant was added to the collection.");
    expect(payloads[0]).toEqual({
      botanical_identity_id: identityId,
      label: null,
      originating_sowing_id: null,
      direct_origin_kind: kind,
      direct_origin_detail: detail,
      supplier_id: null,
      material_provenance_place_id: null,
      provenance_site_id: null,
      location_id: null,
      collection_entry_date: null,
      notes: null,
      lifecycle: "active",
      ...(acquisition ? { acquisition } : {}),
    });
  },
);

test("ACQUISITION-001 a wild Plant reads Collected in the wild with its accession", async () => {
  mockApi(
    plantHandler(
      [
        plant({
          direct_origin_kind: "other",
          direct_origin_detail: null,
          acquisition: {
            id: "acq-1",
            accession_number: "2026-0001",
            provenance_type: "W",
            inherited: false,
            source_kind: null,
            source_id: null,
          },
        }),
      ],
      [],
    ),
  );
  window.location.hash = `#/plants/${plantId}`;
  render(<App />);
  expect(await screen.findByText("Collected in the wild")).toBeVisible();
  // SHELL-A11Y-001 UX-44: the plant detail outline does not skip levels.
  expectHeadingOrder();
  expect(
    screen.getByRole("link", { name: "2026-0001 · Collected in the wild" }),
  ).toHaveAttribute("href", "#/acquisitions/acq-1");
});

test("group count validation covers exact and approximate zero before valid atomic historical saves", async () => {
  const payloads: Record<string, unknown>[] = [];
  let groups: unknown[] = [];
  mockApi(
    plantHandler([], groups, (path, init) => {
      if (path === "/api/v1/plant-groups" && init?.method === "POST") {
        const payload = body(init);
        payloads.push(payload);
        const created = group({
          ...payload,
          id: `group-${String(payloads.length)}`,
          botanical_identity: {
            id: identityId,
            display_label: "Persea americana",
          },
          originating_sowing: null,
        });
        groups = [created];
        return json(created, 201);
      }
      if (
        path === "/api/v1/plant-groups" &&
        (!init?.method || init.method === "GET")
      )
        return json(groups);
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("button", { name: "New plant or group" }),
  );
  await user.click(
    screen.getByRole("button", { name: /Plant group.*Multiple/s }),
  );
  await chooseReference(user, "Botanical identity", "Persea americana");
  expectFormSection("Essentials");
  await user.selectOptions(screen.getByLabelText("Quantity kind"), "exact");
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Count"), "0");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant group" }));
  await expectInvalidField(
    screen.getByLabelText("Count"),
    /Exact zero is only valid/,
  );
  expectFormSection("Essentials");
  await user.selectOptions(
    screen.getByLabelText("Quantity kind"),
    "approximate",
  );
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant group" }));
  await expectInvalidField(
    screen.getByLabelText("Count"),
    /Approximate group count/,
  );
  await waitFor(() => {
    expect(screen.getByLabelText("Count")).toHaveFocus();
  });
  expect(screen.getByRole("region", { name: "Essentials" })).toBeVisible();
  expectFormSection("Lifecycle & notes");
  await user.selectOptions(screen.getByLabelText("Lifecycle"), "lost");
  expectFormSection("Essentials");
  await user.selectOptions(screen.getByLabelText("Quantity kind"), "exact");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant group" }));
  await expectInvalidField(
    screen.getByLabelText("Count"),
    /Exact zero is only valid/,
  );
  expectFormSection("Lifecycle & notes");
  await user.selectOptions(screen.getByLabelText("Lifecycle"), "completed");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant group" }));
  expect(payloads[0]).toMatchObject({
    lifecycle: "completed",
    quantity: { value: 0, is_approximate: false },
  });
  await user.click(
    within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole(
      "link",
      { name: "Plants" },
    ),
  );
  await user.click(
    await screen.findByRole("button", { name: "New plant or group" }),
  );
  await user.click(
    screen.getByRole("button", { name: /Plant group.*Multiple/s }),
  );
  await chooseReference(user, "Botanical identity", "Persea americana");
  expectFormSection("Essentials");
  await user.selectOptions(
    screen.getByLabelText("Quantity kind"),
    "approximate",
  );
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Count"), "30");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant group" }));
  expect(payloads[1]).toMatchObject({
    lifecycle: "active",
    quantity: { value: 30, is_approximate: true },
  });
});

test("full Plant and group PUT edits preserve form state on failure and apply coherent corrections", async () => {
  const puts: Record<string, unknown>[] = [];
  let failPlant = true;
  let plants: unknown[] = [plant()];
  let groups: unknown[] = [group()];
  mockApi(
    plantHandler(plants, groups, (path, init) => {
      if (path === `/api/v1/plants/${plantId}` && init?.method === "PUT") {
        if (failPlant) {
          failPlant = false;
          return json({ detail: "failed" }, 500);
        }
        const payload = body(init);
        puts.push(payload);
        const updated = plant({
          ...payload,
          location: null,
          supplier: null,
          material_provenance: null,
        });
        plants = [updated];
        return json(updated);
      }
      if (
        path === `/api/v1/plant-groups/${groupId}` &&
        init?.method === "PUT"
      ) {
        const payload = body(init);
        puts.push(payload);
        const updated = group({ ...payload, quantity: payload.quantity });
        groups = [updated];
        return json(updated);
      }
      if (path === "/api/v1/plants" && (!init?.method || init.method === "GET"))
        return json(plants);
      if (
        path === "/api/v1/plant-groups" &&
        (!init?.method || init.method === "GET")
      )
        return json(groups);
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await openRecordAction(user, "Edit Plant");
  const label = screen.getByLabelText("Label");
  await user.clear(label);
  await user.type(label, "Corrected plant");
  expectFormSection("Essentials");
  // MOVE-001: clearing a location is a correction, recorded without move history.
  await user.click(screen.getByText("Correct location without history"));
  await clearReference(user, screen.getByLabelText("Current location"));
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not save");
  expect(label).toHaveValue("Corrected plant");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(
    await screen.findByText("Plant changes were saved."),
  ).toBeInTheDocument();
  expect(puts[0]).toMatchObject({
    location_id: null,
    location_correction: true,
  });

  await selectDirectoryFilter(user, "Lifecycle", "history");
  await user.click(
    screen.getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
    }),
  );
  await assertDedicatedDetails();
  await openRecordAction(user, "Edit Plant group");
  expectFormSection("Essentials");
  await user.selectOptions(screen.getByLabelText("Quantity kind"), "exact");
  expectFormSection("Essentials");
  await user.clear(screen.getByLabelText("Count"));
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Count"), "8");
  expectFormSection("Lifecycle & notes");
  await user.selectOptions(screen.getByLabelText("Lifecycle"), "active");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(
    await screen.findByText("Plant group changes were saved."),
  ).toBeInTheDocument();
  expect(puts.at(-1)).toMatchObject({
    lifecycle: "active",
    quantity: { value: 8, is_approximate: false },
  });
  // Without a correction the group's form Location is not sent (MOVE-001 review F1).
  expect(puts.at(-1)).not.toHaveProperty("location_id");
  expect(puts.at(-1)).toMatchObject({ location_correction: false });
});

test("detail loading, detail failure, authorization, and session expiry are explicit", async () => {
  mockApi(
    plantHandler([plant()], [], (path) =>
      path === `/api/v1/plants/${plantId}`
        ? json({ detail: "failed" }, 500)
        : undefined,
    ),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not load this plant.",
  );
  expect(
    screen.getByRole("button", { name: "Retry detail" }),
  ).toBeInTheDocument();

  cleanup();
  vi.restoreAllMocks();
  mockApi(
    plantHandler([], [], (path, init) =>
      path === "/api/v1/plants" && init?.method === "POST"
        ? json({ detail: "forbidden" }, 403)
        : undefined,
    ),
  );
  const forbiddenUser = await openPlants();
  await forbiddenUser.click(
    await screen.findByRole("button", { name: "New plant or group" }),
  );
  await forbiddenUser.click(
    screen.getByRole("button", { name: /Plant.*One individually/s }),
  );
  await chooseReference(
    forbiddenUser,
    "Botanical identity",
    "Persea americana",
  );
  expectFormSection("Lifecycle & notes");
  await forbiddenUser.click(
    screen.getByRole("button", { name: "Record Plant" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not authorize",
  );

  cleanup();
  vi.restoreAllMocks();
  mockApi(
    plantHandler([], [], (path) =>
      path === "/api/v1/plants"
        ? json({ detail: "Authentication required" }, 401)
        : undefined,
    ),
  );
  // Opened by its address: the expired session covers the navigation as soon as the list answers.
  setViewportMatches(true);
  window.history.replaceState(null, "", "#/plants");
  render(<App />);
  expect(
    await screen.findByText("Your session expired. Sign in again to continue."),
  ).toBeInTheDocument();
  // The text is in the page just before its dialog opens; only then can its controls be used.
  expect(
    await screen.findByRole("button", { name: "Sign in" }),
  ).toBeInTheDocument();
});

test("active group extraction is focused, updates exact quantity, opens the Plant, and keeps origin read-only", async () => {
  const activeGroup = group({
    lifecycle: "active",
    quantity: { value: 1, is_approximate: false },
    location_id: locationId,
    location: { id: locationId, display_path: location.display_path },
  });
  let plants: unknown[] = [];
  let groups: unknown[] = [activeGroup];
  let extractionPayload: Record<string, unknown> | undefined;
  mockApi(
    plantHandler(plants, groups, (path, init) => {
      if (
        path === `/api/v1/plant-groups/${groupId}/extract-plant` &&
        init?.method === "POST"
      ) {
        extractionPayload = body(init);
        const completedGroup = group({
          lifecycle: "completed",
          quantity: { value: 0, is_approximate: false },
        });
        const extracted = plant({
          id: "extracted-plant",
          botanical_identity_id: identityId,
          botanical_identity: {
            id: identityId,
            display_label: "Persea americana",
          },
          label: extractionPayload.label,
          location_id: extractionPayload.location_id,
          location: null,
          originating_plant_group_id: groupId,
          originating_plant_group: {
            id: groupId,
            label: "Seedlings 2026",
            lifecycle: "completed",
            botanical_identity: {
              id: otherIdentityId,
              display_label: "Cyphomandra betacea",
            },
            quantity: { value: 0, is_approximate: false },
          },
          direct_origin_kind: null,
          supplier_id: null,
          supplier: null,
          material_provenance_place_id: null,
          material_provenance: null,
        });
        plants = [extracted];
        groups = [completedGroup];
        return json({ plant: extracted, plant_group: completedGroup }, 201);
      }
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(
    await screen.findByRole("menuitem", { name: "Extract plant" }),
  );
  await waitFor(() => {
    expect(
      screen.getByRole("heading", { name: "Extract plant" }),
    ).toHaveFocus();
  });
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Actions" })).toHaveFocus();
  });
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Extract plant" }));
  await waitFor(() => {
    expect(
      screen.getByRole("heading", { name: "Extract plant" }),
    ).toHaveFocus();
  });
  expect(screen.getByText(/last exact member/)).toBeInTheDocument();
  expect(screen.queryByLabelText("Lifecycle")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Direct origin")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Originating Sowing")).not.toBeInTheDocument();
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toHaveValue("Cyphomandra betacea");
  expect(screen.getByLabelText("Current location")).toHaveValue(
    location.display_path,
  );
  const extractionIdentity = screen.getByRole("combobox", {
    name: "Botanical identity",
  });
  await user.clear(extractionIdentity);
  await user.type(extractionIdentity, "Persea");
  await user.click(screen.getByRole("option", { name: /Persea americana/ }));
  expectFormSection("Essentials");
  await clearReference(user, screen.getByLabelText("Current location"));
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Label"), "Chosen one");
  expectFormSection("Origin");
  await user.selectOptions(
    screen.getByLabelText("Collection-entry date precision"),
    "day",
  );
  expectFormSection("Origin");
  await user.clear(screen.getByLabelText("Year"));
  expectFormSection("Origin");
  await user.type(screen.getByLabelText("Year"), "2026");
  await user.clear(screen.getByLabelText("Month"));
  await user.type(screen.getByLabelText("Month"), "9");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Extract plant" }));
  expect(
    (await screen.findAllByText(/Collection-entry date is incomplete/)).length,
  ).toBeGreaterThan(0);
  expect(extractionPayload).toBeUndefined();
  expectFormSection("Origin");
  await user.clear(screen.getByLabelText("Day"));
  await user.type(screen.getByLabelText("Day"), "1");
  expectFormSection("Lifecycle & notes");
  await user.type(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "Chosen for vigor.",
  );
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Extract plant" }));
  expect(extractionPayload).toMatchObject({
    botanical_identity_id: identityId,
    location_id: null,
    label: "Chosen one",
    collection_entry_date: {
      precision: "day",
      year: 2026,
      month: 9,
      day: 1,
    },
    notes: "Chosen for vigor.",
  });
  expect(
    await screen.findByText("Plant was extracted from the group."),
  ).toBeInTheDocument();
  // Seed a directory entry and the completed result, then traverse Forward to
  // the retained result. Extraction itself replaces its task history entry.
  act(() => {
    window.history.pushState(null, "", "#/plants");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await screen.findByRole("list", { name: "Plants collection" });
  act(() => {
    window.history.pushState(null, "", "#/plants/extracted-plant");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await screen.findByRole("heading", { name: "Chosen one" });
  await browserBack();
  await screen.findByRole("list", { name: "Plants collection" });
  await browserForward();
  await waitFor(() => {
    expect(
      screen.getByText("Plant was extracted from the group."),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "Chosen one" })).toBeVisible();
  });
  expect(window.location.hash).toBe("#/plants/extracted-plant");
  expect(screen.getByText("Extracted from group")).toBeInTheDocument();
  // The direct source group is a fact of the record itself, so it stays reachable even when
  // recorded lineage (unmocked here) cannot load.
  expect(
    within(screen.getByRole("region", { name: "Details" })).getByRole("link", {
      name: "Seedlings 2026",
    }),
  ).toBeVisible();
  await openRecordAction(user, "Edit Plant");
  expect(screen.getByText(/Origin is read-only/)).toBeInTheDocument();
  expect(screen.queryByLabelText("Direct origin")).not.toBeInTheDocument();
});

test("group extraction availability and quantity explanations cover inactive, exact, approximate, and unknown states", async () => {
  const scenarios = [
    {
      record: group({ lifecycle: "completed" }),
      explanation: "Plants can only be extracted from an active group.",
      actionable: false,
    },
    {
      record: group({
        lifecycle: "active",
        quantity: { value: 5, is_approximate: false },
      }),
      explanation: "Group count: 5 → 4",
      actionable: true,
    },
    {
      record: group({
        lifecycle: "active",
        quantity: { value: 5, is_approximate: true },
      }),
      explanation: "Approximate group quantity will remain unchanged.",
      actionable: true,
    },
    {
      record: group({ lifecycle: "active", quantity: null }),
      explanation: "Group quantity is unknown and will remain unknown.",
      actionable: true,
    },
  ];

  for (const scenario of scenarios) {
    mockApi(plantHandler([], [scenario.record]));
    const user = await openPlants();
    if (!scenario.actionable) {
      await selectDirectoryFilter(user, "Lifecycle", "history");
    }
    await user.click(
      await screen.findByRole("link", {
        name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
      }),
    );
    await assertDedicatedDetails();
    await user.click(await screen.findByRole("button", { name: "Actions" }));
    if (scenario.actionable) {
      const action = await screen.findByRole("menuitem", {
        name: "Extract plant",
      });
      await user.click(action);
    } else {
      expect(
        screen.queryByRole("menuitem", { name: "Extract plant" }),
      ).not.toBeInTheDocument();
    }
    expect(await screen.findByText(scenario.explanation)).toBeInTheDocument();
    cleanup();
    vi.restoreAllMocks();
  }
});

test("recorded extraction reintegration explains eligibility, restores authoritative results, and keeps history", async () => {
  const source = group({
    lifecycle: "active",
    quantity: { value: 9, is_approximate: false },
  });
  const extracted = plant({
    label: "Chosen one",
    supplier_id: null,
    supplier: null,
    material_provenance_place_id: null,
    material_provenance: null,
    originating_plant_group_id: groupId,
    originating_plant_group: {
      id: groupId,
      label: "Seedlings 2026",
      lifecycle: "active",
      botanical_identity: {
        id: otherIdentityId,
        display_label: "Cyphomandra betacea",
      },
      quantity: { value: 9, is_approximate: false },
    },
    direct_origin_kind: null,
  });
  const historical = plant({
    ...extracted,
    lifecycle: "reintegrated",
    updated_at: "2026-09-05T12:00:00Z",
  });
  const restored = group({
    lifecycle: "active",
    quantity: { value: 10, is_approximate: false },
  });
  let completed = false;
  let submitted: Record<string, unknown> | undefined;
  mockApi(
    plantHandler([extracted], [source], (path, init) => {
      if (path === `/api/v1/plants/${plantId}/reintegration`)
        return json({
          status: completed ? "blocked" : "safe",
          operation_receipt_id: eventId,
          source_plant_group: extracted.originating_plant_group,
          reasons: completed
            ? [
                {
                  code: "receipt_already_reversed",
                  message: "This extraction has already been reintegrated.",
                },
              ]
            : [],
          retained_observations: [],
        });
      if (
        path === `/api/v1/plants/${plantId}/reintegrate` &&
        init?.method === "POST"
      ) {
        submitted = body(init);
        completed = true;
        return json(
          {
            plant: historical,
            plant_group: restored,
            event: journalEvent("reintegration", {
              target: {
                type: "plant_group",
                id: groupId,
                label: "Seedlings 2026",
                lifecycle: "active",
                botanical_identity: {
                  id: otherIdentityId,
                  display_label: "Cyphomandra betacea",
                },
              },
              resulting_plant_id: plantId,
              operation_kind: "plant_group_extraction",
              operation_status: "reversed",
            }),
            operation_status: "reversed",
          },
          201,
        );
      }
      if (completed && path === "/api/v1/plants") return json([historical]);
      if (completed && path === "/api/v1/plant-groups") return json([restored]);
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Chosen one/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(
    await screen.findByRole("button", { name: "Reintegrate into group" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Reintegrate into original group?",
  });
  expect(dialog).toHaveTextContent(
    "identity, lineage, notes, and recorded history",
  );
  expect(dialog).toHaveTextContent("restore the recorded pre-extraction state");
  await user.click(
    within(dialog).getByRole("button", { name: "Reintegrate Plant" }),
  );
  expect(submitted).toEqual({ confirm_retained_observations: false });
  expect(await screen.findByText(/Plant was reintegrated/)).toBeInTheDocument();
  expect(screen.getAllByText("Reintegrated").length).toBeGreaterThan(0);
  expect(
    screen.getByText(/historical extraction evidence/),
  ).toBeInTheDocument();

  cleanup();
  vi.restoreAllMocks();
  mockApi(
    plantHandler([extracted], [source], (path) =>
      path === `/api/v1/plants/${plantId}/reintegration`
        ? json({
            status: "blocked",
            operation_receipt_id: eventId,
            source_plant_group: extracted.originating_plant_group,
            reasons: [
              {
                code: "later_extraction_exists",
                message: "Reintegrate the later extracted Plant first.",
              },
            ],
            retained_observations: [],
          })
        : undefined,
    ),
  );
  const blockedUser = await openPlants();
  await blockedUser.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Chosen one/,
    }),
  );
  await assertDedicatedDetails();
  expect(
    await screen.findByText("Reintegrate the later extracted Plant first."),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Reintegrate into group" }),
  ).toBeDisabled();
});

test("extraction conflict preserves the form, refreshes the group, and does not add a Plant", async () => {
  let currentGroup = group({
    lifecycle: "active",
    quantity: { value: 1, is_approximate: false },
  });
  let postCount = 0;
  mockApi(
    plantHandler([], [currentGroup], (path, init) => {
      if (
        path === `/api/v1/plant-groups/${groupId}/extract-plant` &&
        init?.method === "POST"
      ) {
        postCount += 1;
        currentGroup = group({
          lifecycle: "completed",
          quantity: { value: 0, is_approximate: false },
        });
        return json({ detail: { code: "plant_group_not_active" } }, 409);
      }
      if (
        path === `/api/v1/plant-groups/${groupId}` &&
        (!init?.method || init.method === "GET")
      )
        return json(currentGroup);
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(
    await screen.findByRole("menuitem", { name: "Extract plant" }),
  );
  const label = screen.getByLabelText("Label");
  await user.type(label, "Keep this value");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Extract plant" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "current state has been refreshed",
  );
  expect(label).toHaveValue("Keep this value");
  expect(screen.getByText(/no longer active/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Extract plant" })).toBeDisabled();
  expect(postCount).toBe(1);
  expect(
    screen.queryByText("Plant was extracted from the group."),
  ).not.toBeInTheDocument();
});

test("source PlantGroup context is searchable for extracted Plants", async () => {
  const extracted = plant({
    originating_plant_group_id: groupId,
    originating_plant_group: {
      id: groupId,
      label: "Tamarillo extraction source",
      lifecycle: "active",
      botanical_identity: {
        id: otherIdentityId,
        display_label: "Cyphomandra betacea",
      },
      quantity: null,
    },
    direct_origin_kind: null,
    supplier_id: null,
    supplier: null,
    material_provenance_place_id: null,
    material_provenance: null,
  });
  mockApi(plantHandler([extracted], []));
  const user = await openPlants();
  await user.type(
    await screen.findByRole("searchbox", { name: "Search Plants" }),
    "Tamarillo extraction source",
  );
  const result = screen.getByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
  });
  expect(result).not.toHaveTextContent("Tamarillo extraction source");
  setViewportMatches(false);
  await user.click(result);
  await assertDedicatedDetails();
  expect(
    screen.getByRole("region", { name: "Plant detail and editor" }),
  ).toHaveTextContent("Tamarillo extraction source");
  await browserBack();
  await screen.findByRole("searchbox", { name: "Search Plants" });
  await user.clear(screen.getByRole("searchbox", { name: "Search Plants" }));
  await user.type(
    screen.getByRole("searchbox", { name: "Search Plants" }),
    "Cyphomandra betacea",
  );
  expect(
    screen.getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  ).toBeInTheDocument();
});

test("explicit Plant transfer records recipient and keeps the historical detail open", async () => {
  let plants = [plant()];
  const events: Record<string, unknown>[] = [];
  mockApi(
    plantHandler(plants, [], (path, init) => {
      if (
        path === `/api/v1/plants/${plantId}/transfer` &&
        init?.method === "POST"
      ) {
        const payload = body(init);
        expect(payload).toMatchObject({
          occurred_on: { precision: "year", year: 2026 },
          recipient: "Community garden",
          notes: "Healthy handoff.",
        });
        plants = [
          plant({
            lifecycle: "transferred",
            updated_at: "2026-09-04T12:00:00Z",
          }),
        ];
        const event = journalEvent("transfer", {
          target: {
            type: "plant",
            id: plantId,
            label: "Avocado #1",
            lifecycle: "transferred",
            botanical_identity: {
              id: identityId,
              display_label: "Persea americana",
            },
          },
          occurred_on: payload.occurred_on,
          recipient: payload.recipient,
          notes: payload.notes,
        });
        events.push(event);
        return json({ plant: plants[0], event }, 201);
      }
      if (path === "/api/v1/plants" && (!init?.method || init.method === "GET"))
        return json(plants);
      if (path === `/api/v1/plants/${plantId}/events`) return json(events);
      if (path === `/api/v1/plants/${plantId}`) return json(plants[0]);
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  expect(
    screen.queryByRole("button", { name: "Transfer" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  const transfer = screen.getByRole("menuitem", { name: "Transfer" });
  expect(screen.getByRole("button", { name: "Edit Plant" })).toBeVisible();
  await user.click(transfer);
  clickOutside(screen.getByRole("dialog", { name: "Transfer" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Transfer" }));
  expect(
    screen.getByText(/remain fully available in history/),
  ).toBeInTheDocument();
  await user.selectOptions(
    screen.getByLabelText("Transfer date precision"),
    "year",
  );
  await user.clear(screen.getByLabelText("Year"));
  await user.type(screen.getByLabelText("Year"), "2026");
  await user.type(screen.getByLabelText("Recipient"), "Community garden");
  await user.type(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "Healthy handoff.",
  );
  clickOutside(screen.getByRole("dialog", { name: "Transfer" }));
  await answerDiscard(user, "keep");
  await user.click(screen.getByRole("button", { name: "Transfer Plant" }));
  expect(
    await screen.findByText(
      "Plant was transferred and remains available in history.",
    ),
  ).toBeInTheDocument();
  expect(screen.getAllByText("Transferred").length).toBeGreaterThan(0);
  expect(
    screen.queryByRole("button", { name: "Transfer" }),
  ).not.toBeInTheDocument();
  await user.click(activityTab());
  expect(
    await screen.findByRole("heading", { name: "Transfer" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Community garden")).toBeInTheDocument();
});

test("whole-group transfer has no quantity control and extraction Events link the resulting Plant", async () => {
  const activeGroup = group({
    lifecycle: "active",
    quantity: { value: 3, is_approximate: false },
  });
  const extraction = journalEvent("extraction", {
    operation_kind: "plant_group_extraction",
    operation_status: "applied",
    target: {
      type: "plant_group",
      id: groupId,
      label: "Seedlings 2026",
      lifecycle: "active",
      botanical_identity: {
        id: otherIdentityId,
        display_label: "Cyphomandra betacea",
      },
    },
    resulting_plant_id: plantId,
    resulting_plant: {
      id: plantId,
      label: "Chosen seedling",
      botanical_identity: {
        id: otherIdentityId,
        display_label: "Cyphomandra betacea",
      },
    },
  });
  mockApi(
    plantHandler(
      [plant({ label: "Chosen seedling" })],
      [activeGroup],
      (path) =>
        path === `/api/v1/plant-groups/${groupId}/events`
          ? json([extraction])
          : undefined,
    ),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Transfer group" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByText(/entire plant group/)).toBeInTheDocument();
  expect(
    within(dialog).getByText(/extract it as a Plant first/),
  ).toBeInTheDocument();
  expect(
    within(dialog).queryByLabelText(/Quantity|Count/),
  ).not.toBeInTheDocument();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await user.click(activityTab());
  expect(
    await screen.findByRole("link", { name: "Reintegrate Plant" }),
  ).toHaveAttribute("href", `#/plants/${plantId}`);
  expect(
    screen.queryByRole("button", { name: "Delete" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Edit" }),
  ).not.toBeInTheDocument();
  const link = await screen.findByRole("link", { name: "Chosen seedling" });
  expect(link).toHaveAttribute("href", `#/plants/${plantId}`);
  await user.click(link);
  expect(
    await screen.findByRole("heading", { name: "Chosen seedling" }),
  ).toBeInTheDocument();
  await user.click(activityTab());
  await user.click(screen.getByRole("button", { name: "Add entry" }));
  expect(
    within(screen.getByRole("dialog")).queryByRole("option", {
      name: "Extraction",
    }),
  ).not.toBeInTheDocument();
});

test("Plant Journal entries preserves API order, every label and partial-date precision while filters stay predictable", async () => {
  const events = Object.keys(eventKinds).map((kind, index) =>
    journalEvent(kind, {
      target: {
        ...journalEvent(kind).target,
        primary_photo:
          index === 0
            ? {
                kind: "local",
                photo_id: "photo",
                thumbnail_url: "/protected-target-thumbnail",
              }
            : { kind: "external", photo_id: "external", thumbnail_url: null },
      },
      occurred_on:
        index === 0
          ? { precision: "year", year: 2024 }
          : index === 1
            ? { precision: "month", year: 2025, month: 3 }
            : index === 2
              ? { precision: "day", year: 2026, month: 9, day: 2 }
              : null,
      notes:
        kind === "observation"
          ? "A long observation that must remain readable."
          : null,
      destination_location:
        kind === "movement"
          ? { id: locationId, display_path: location.display_path }
          : null,
      destination_location_id: kind === "movement" ? locationId : null,
    }),
  );
  mockApi(
    plantHandler([plant()], [], (path) =>
      path === `/api/v1/plants/${plantId}/events` ? json(events) : undefined,
    ),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(activityTab());
  const timeline = await screen.findByRole("list", { name: "Journal entries" });
  const items = within(timeline).getAllByRole("listitem");
  expect(items).toHaveLength(15);
  expect(
    items.map((item) => within(item).getByRole("heading").textContent),
  ).toEqual(Object.values(eventKinds));
  expect(
    items.map((item) =>
      item.querySelector(".event-marker svg")?.getAttribute("data-icon"),
    ),
  ).toEqual(
    (Object.keys(eventKinds) as (keyof typeof eventIcons)[]).map(
      (kind) => eventIcons[kind],
    ),
  );
  expect(items[0]).toHaveTextContent("2024");
  expect(items[1]).toHaveTextContent("2025-03");
  expect(items[2]).toHaveTextContent("2026-09-02");
  expect(items[3]).toHaveTextContent("Date unknown");
  // Each recorded period opens with its precision stated (Ledger Folio grouping).
  expect(items[0].querySelector(".event-period")).toHaveTextContent(
    "2024 · month not recorded",
  );
  expect(items[1].querySelector(".event-period")).toHaveTextContent(
    "March 2025 · day not recorded",
  );
  expect(items[2].querySelector(".event-period")).toHaveTextContent(
    "September 2026",
  );
  expect(items[3].querySelector(".event-period")).toHaveTextContent(
    "Date not recorded",
  );
  expect(items[1]).toHaveTextContent("Destination: Greenhouse → Bench 4");
  expect(items[0].querySelector(".event-card")).toBeInTheDocument();
  expect(timeline).toHaveClass("event-timeline");
  expect(
    (
      await within(timeline).findByRole("img", {
        name: "Primary photo for Avocado #1",
      })
    ).getAttribute("src"),
  ).toMatch(/^blob:/);
  expect(globalThis.fetch).toHaveBeenCalledWith(
    "/protected-target-thumbnail",
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(within(timeline).getAllByRole("img")).toHaveLength(1);
  expect(
    within(timeline).queryByText("External primary photo"),
  ).not.toBeInTheDocument();

  const filters = screen.getByRole("group", { name: "Filter Journal entries" });
  await user.click(
    within(filters).getByRole("button", { name: "Observations" }),
  );
  expect(within(timeline).getAllByRole("listitem")).toHaveLength(3);
  expect(within(timeline).queryByText("Other")).not.toBeInTheDocument();
  await user.click(
    within(filters).getByRole("button", { name: "Cultivation" }),
  );
  expect(within(timeline).getAllByRole("listitem")).toHaveLength(7);
  await user.click(within(filters).getByRole("button", { name: "Status" }));
  expect(within(timeline).getAllByRole("listitem")).toHaveLength(4);
  await user.click(within(filters).getByRole("button", { name: "All" }));
  expect(within(timeline).getAllByRole("listitem")).toHaveLength(15);
});

test("PlantGroup detail has the same responsive Event journal and a useful empty state", async () => {
  let groupEvents: unknown[] = [];
  mockApi(
    plantHandler([], [group()], (path) =>
      path === `/api/v1/plant-groups/${groupId}/events`
        ? json(groupEvents)
        : undefined,
    ),
  );
  const user = await openPlants();
  await selectDirectoryFilter(user, "Lifecycle", "history");
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(activityTab());
  expect(
    await screen.findByRole("heading", { name: "No Journal entries yet" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/observations, cultivation work/),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Add the first entry" }));
  // A group value needs aggregation rules that are not decided yet.
  expect(
    within(screen.getByRole("dialog")).queryByRole("option", {
      name: "Measurement",
    }),
  ).not.toBeInTheDocument();

  cleanup();
  vi.restoreAllMocks();
  groupEvents = [
    journalEvent("flowering", {
      target: {
        type: "plant_group",
        id: groupId,
        label: "Seedlings 2026",
        lifecycle: "completed",
      },
      notes: "First group bloom.",
    }),
  ];
  mockApi(
    plantHandler([], [group()], (path) =>
      path === `/api/v1/plant-groups/${groupId}/events`
        ? json(groupEvents)
        : undefined,
    ),
  );
  const parityUser = await openPlants();
  await selectDirectoryFilter(parityUser, "Lifecycle", "history");
  await parityUser.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
    }),
  );
  await assertDedicatedDetails();
  await parityUser.click(activityTab());
  expect(
    await screen.findByRole("heading", { name: "Flowering" }),
  ).toBeInTheDocument();
  expect(screen.getByText("First group bloom.")).toBeInTheDocument();
});

test("Event creation validates movement, explains side effects and authoritatively refreshes Plant state", async () => {
  const events: Record<string, unknown>[] = [];
  const plants = [plant({ location_id: null, location: null })];
  let targetReads = 0;
  mockApi(
    plantHandler(plants, [], (path, init) => {
      if (path === `/api/v1/plants/${plantId}/events`) {
        if (init?.method === "POST") {
          const payload = body(init);
          const created = journalEvent(String(payload.kind), {
            ...payload,
            id: `${eventId}-${String(events.length)}`,
            destination_location:
              payload.kind === "movement"
                ? { id: locationId, display_path: location.display_path }
                : null,
          });
          events.push(created);
          if (payload.kind === "movement")
            plants[0] = plant({
              location_id: locationId,
              location: { id: locationId, display_path: location.display_path },
            });
          if (["death", "loss", "discarded"].includes(String(payload.kind)))
            plants[0] = plant({
              ...plants[0],
              lifecycle: payload.kind === "death" ? "dead" : payload.kind,
            });
          return json(created, 201);
        }
        return json(events);
      }
      if (
        path === `/api/v1/plants/${plantId}` &&
        (!init?.method || init.method === "GET")
      ) {
        targetReads += 1;
        return json(plants[0]);
      }
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(activityTab());
  await user.click(await screen.findByRole("button", { name: "Add entry" }));
  expect(screen.getByLabelText("Entry type")).toHaveAccessibleDescription(
    /Choose Observation for a note or phenological stage/i,
  );
  // UX-12: movement/harvest/transfer/flowering/fruiting are omitted on Create;
  // workflow shortcuts are offered instead.
  const entrySelect = screen.getByLabelText("Entry type");
  for (const hidden of [
    "Movement",
    "Harvest",
    "Transfer",
    "Flowering",
    "Fruiting",
  ]) {
    expect(
      within(entrySelect).queryByRole("option", { name: hidden }),
    ).toBeNull();
  }
  expect(screen.getByRole("button", { name: "Move" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Record harvest" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Transfer" })).toBeVisible();
  await user.type(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "New leaf.",
  );
  // Today is preselected (D1): saving works immediately with the device-local calendar day.
  expect(screen.getByRole("radio", { name: /^Today/ })).toBeChecked();
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Add entry",
    }),
  );
  expect(
    await screen.findByText("Journal entry was recorded."),
  ).toBeInTheDocument();
  expect(screen.getByText("New leaf.")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Add entry" }));
  await user.selectOptions(
    screen.getByLabelText("Phenological stage"),
    "flowering_onset",
  );
  await user.click(screen.getByRole("radio", { name: "Another date" }));
  await user.selectOptions(
    screen.getByLabelText("Occurrence date precision"),
    "month",
  );
  await user.clear(screen.getByLabelText("Year"));
  await user.type(screen.getByLabelText("Year"), "2026");
  await user.clear(screen.getByLabelText("Month"));
  await user.type(screen.getByLabelText("Month"), "8");
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Add entry",
    }),
  );
  expect(await screen.findByText("2026-08")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Add entry" }));
  for (const kind of ["death", "loss", "discarded"]) {
    await user.selectOptions(screen.getByLabelText("Entry type"), kind);
    expect(
      screen.getByText(/also changes the current status/),
    ).toHaveTextContent(kind);
  }
  await user.selectOptions(screen.getByLabelText("Entry type"), "death");
  await user.click(screen.getByRole("radio", { name: "Date unknown" }));
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Add entry",
    }),
  );
  expect(await screen.findByText("Dead")).toBeInTheDocument();
  expect(targetReads).toBeGreaterThanOrEqual(4);
});

test("historical edit and delete refresh the target without synthesizing rollback", async () => {
  let events = [
    journalEvent("movement", {
      destination_location_id: locationId,
      destination_location: {
        id: locationId,
        display_path: location.display_path,
      },
      notes: "Moved for winter.",
    }),
  ];
  let targetReads = 0;
  mockApi(
    plantHandler([plant()], [], (path, init) => {
      if (path === `/api/v1/plants/${plantId}/events`) return json(events);
      if (
        path === `/api/v1/events/${events[0]?.id}` &&
        init?.method === "PUT"
      ) {
        const payload = body(init);
        events = [
          journalEvent(String(payload.kind), { ...events[0], ...payload }),
        ];
        return json(events[0]);
      }
      if (path.startsWith("/api/v1/events/") && init?.method === "DELETE") {
        events = [];
        return new Response(null, { status: 204 });
      }
      if (
        path === `/api/v1/plants/${plantId}` &&
        (!init?.method || init.method === "GET")
      ) {
        targetReads += 1;
        return json(plant());
      }
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(activityTab());
  await screen.findByText("Moved for winter.");
  const readsAfterOpen = targetReads;
  await user.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByText(/Editing changes history only/)).toHaveTextContent(
    "does not move the plant again",
  );
  await user.selectOptions(screen.getByLabelText("Entry type"), "death");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(
    await screen.findByText("Journal entry changes were saved."),
  ).toBeInTheDocument();
  expect(
    await screen.findByRole("heading", { name: "Death" }),
  ).toBeInTheDocument();
  expect(targetReads).toBe(readsAfterOpen + 1);

  await user.click(screen.getByRole("button", { name: "Delete" }));
  expect(screen.getByRole("dialog")).toHaveTextContent(
    "does not undo changes previously made",
  );
  await user.click(screen.getByRole("button", { name: "Delete entry" }));
  expect(
    await screen.findByRole("heading", { name: "No Journal entries yet" }),
  ).toBeInTheDocument();
  expect(targetReads).toBe(readsAfterOpen + 2);
});

test("Event loading, fetch failure and mutation failure remain explicit", async () => {
  let resolveEvents: ((response: Response) => void) | undefined;
  const pendingEvents = new Promise<Response>((resolve) => {
    resolveEvents = resolve;
  });
  mockApi(
    plantHandler([plant()], [], (path) =>
      // The Overview timeline and the Journal tab each read the record's Journal.
      path === `/api/v1/plants/${plantId}/events`
        ? pendingEvents.then((response) => response.clone())
        : undefined,
    ),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(activityTab());
  expect(await screen.findByText(/Loading Journal entries/)).toBeVisible();
  resolveEvents?.(json([]));
  expect(
    await screen.findByRole("heading", { name: "No Journal entries yet" }),
  ).toBeInTheDocument();

  cleanup();
  vi.restoreAllMocks();
  mockApi(
    plantHandler([plant()], [], (path) =>
      path === `/api/v1/plants/${plantId}/events`
        ? json({ detail: "failed" }, 500)
        : undefined,
    ),
  );
  const failingUser = await openPlants();
  await failingUser.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await failingUser.click(activityTab());
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not load these Journal entries",
  );
  expect(
    screen.getByRole("button", { name: "Retry Journal" }),
  ).toBeInTheDocument();

  cleanup();
  vi.restoreAllMocks();
  mockApi(
    plantHandler([plant()], [], (path, init) => {
      if (
        path === `/api/v1/plants/${plantId}/events` &&
        init?.method === "POST"
      )
        return json({ detail: "failed" }, 500);
      if (path === `/api/v1/plants/${plantId}/events`) return json([]);
      return undefined;
    }),
  );
  const mutationUser = await openPlants();
  await mutationUser.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await mutationUser.click(activityTab());
  await mutationUser.click(
    await screen.findByRole("button", { name: "Add the first entry" }),
  );
  await mutationUser.click(screen.getByRole("radio", { name: "Date unknown" }));
  await mutationUser.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Add entry",
    }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not save or refresh this entry",
  );
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

test("desktop Plant direct Details replaces the directory and retains record tabs", async () => {
  mockApi(plantHandler([plant()], [group()]));
  const user = await openPlants();
  setViewportMatches(false);
  await user.click(screen.getByRole("link", { name: /Avocado #1/ }));
  await assertDedicatedDetails();
  expect(screen.getByRole("heading", { name: "Avocado #1" })).toBeVisible();
  expect(activityTab()).toBeVisible();
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
});

test("Plant Details stays dedicated after narrowing and reopens after Back", async () => {
  mockApi(plantHandler([plant()], [group()]));
  const user = await openPlants();
  setViewportMatches(false);
  await user.click(screen.getByRole("link", { name: /Avocado #1/ }));
  await assertDedicatedDetails();
  setViewportMatches(true);
  expect(activityTab()).toBeVisible();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  await user.click(screen.getByRole("link", { name: /Avocado #1/ }));
  await assertDedicatedDetails();
  expect(screen.queryByText(/Loading .* detail/)).not.toBeInTheDocument();
});

test.each(["plant", "group"] as const)(
  "%s entry keeps location essential and all semantic sections visible",
  async (kind) => {
    let saved: Record<string, unknown> | undefined;
    mockApi(
      plantHandler([], [], (path, init) => {
        if (
          path === `/api/v1/${kind === "plant" ? "plants" : "plant-groups"}` &&
          init?.method === "POST"
        ) {
          saved = body(init);
          return json(kind === "plant" ? plant(saved) : group(saved), 201);
        }
        return undefined;
      }),
    );
    const user = await openPlants();
    await user.click(
      screen.getByRole("button", { name: "New plant or group" }),
    );
    await user.click(
      screen.getByRole("button", {
        name:
          kind === "plant"
            ? /Plant.*One individually/
            : /Plant group.*Multiple/,
      }),
    );
    expect(
      screen.getByRole("heading", {
        name: kind === "plant" ? "Record Plant" : "Record Plant group",
      }),
    ).toHaveFocus();
    await chooseReference(user, "Botanical identity", "Persea americana");
    await pickReference(
      user,
      screen.getByRole("combobox", { name: "Current location" }),
      location.display_path,
    );
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeVisible();
    if (kind === "plant")
      expect(
        screen.queryByRole("group", { name: /Quantity/ }),
      ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("tablist", { name: "Form sections" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Origin" })).toBeVisible();
    await user.click(screen.getByRole("radio", { name: "Gift or swap" }));
    expectFormSection("Lifecycle & notes");
    await user.type(
      screen.getByRole("textbox", { name: "Notes" }),
      "Keep this observation.",
    );
    expect(
      screen.queryByRole("button", { name: "Back" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Gift or swap" })).toBeChecked();
    expect(screen.queryByRole("textbox", { name: "Notes" })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Next" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveValue(
      "Keep this observation.",
    );
    await user.click(
      screen.getByRole("button", {
        name: kind === "plant" ? "Record Plant" : "Record Plant group",
      }),
    );
    await screen.findByText(
      `${kind === "plant" ? "Plant" : "Plant group"} was added to the collection.`,
    );
    expect(saved).toMatchObject({
      location_id: locationId,
      notes: "Keep this observation.",
      direct_origin_kind: "gift_exchange",
    });
  },
);

test("closing new entry returns focus to its single creation action", async () => {
  mockApi(plantHandler([], []));
  const user = await openPlants();
  await user.click(screen.getByRole("button", { name: "New plant or group" }));
  await user.click(
    screen.getByRole("button", { name: /Plant.*One individually/ }),
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(
      screen.getByRole("button", { name: "New plant or group" }),
    ).toHaveFocus();
  });
});

test.each([
  { quantity: null, expected: "Quantity unknown" },
  { quantity: { value: 7, is_approximate: true }, expected: "About 7 plants" },
  { quantity: { value: 7, is_approximate: false }, expected: "7 plants" },
])(
  "group row and Details show $expected without member arithmetic",
  async ({ quantity, expected }) => {
    mockApi(plantHandler([], [group({ lifecycle: "active", quantity })]));
    const user = await openPlants();
    setViewportMatches(false);
    const row = screen.getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
    });
    expect(row).toHaveTextContent(expected);
    await user.click(row);
    await assertDedicatedDetails();
    expect(
      screen.getByRole("region", { name: "Plant detail and editor" }),
    ).toHaveTextContent(expected);
    expect(
      screen.queryByRole("complementary", { name: /preview|inspection/i }),
    ).not.toBeInTheDocument();
  },
);

test("sparse unlabelled Plant keeps its botanical identity primary without invented metadata", async () => {
  mockApi(
    plantHandler(
      [
        plant({
          label: null,
          location: null,
          location_id: null,
          supplier: null,
          supplier_id: null,
          direct_origin_kind: "unknown",
        }),
      ],
      [],
    ),
  );
  await openPlants();
  const row = screen.getByRole("link", {
    name: /Persea americana/,
  });
  expect(row).toHaveAccessibleName(/Persea americana/);
  expect(row).not.toHaveTextContent("Unlabelled");
  expect(row).not.toHaveTextContent(
    /Location not recorded|Origin unknown|Quantity/,
  );
});

test("group extraction history uses only recorded group origin and includes retained individuals", async () => {
  const extracted = plant({
    label: "Returned specimen",
    lifecycle: "reintegrated",
    originating_plant_group_id: groupId,
  });
  const unrelated = plant({
    id: "unrelated-plant",
    label: "Same identity, different origin",
  });
  mockApi(
    plantHandler(
      [extracted, unrelated],
      [
        group({
          lifecycle: "active",
          quantity: { value: 5, is_approximate: false },
        }),
      ],
    ),
  );
  const user = await openPlants();
  await user.click(
    screen.getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
    }),
  );
  await assertDedicatedDetails();
  expect(screen.getAllByText("5 plants").length).toBeGreaterThanOrEqual(1);
  await user.click(screen.getByRole("tab", { name: "Lineage" }));
  const history = screen.getByRole("region", { name: "Extraction history" });
  expect(
    within(history).getByRole("link", { name: "Returned specimen" }),
  ).toHaveAttribute("href", `#/plants/${plantId}?tab=lineage`);
  expect(history).toHaveTextContent("Reintegrated");
  expect(history).not.toHaveTextContent("Same identity, different origin");
});

test("transfer dialog contains keyboard focus and restores the operation trigger on escape", async () => {
  mockApi(plantHandler([plant()], []));
  const user = await openPlants();
  await user.click(
    screen.getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  const trigger = await openRecordAction(user, "Transfer");
  const dialog = screen.getByRole("dialog", { name: "Transfer" });
  expect(
    within(dialog).getByRole("textbox", { name: "Recipient" }),
  ).toHaveFocus();
  within(dialog).getByRole("button", { name: "Cancel" }).focus();
  await user.tab();
  expect(
    within(dialog).getByRole("combobox", { name: "Transfer date precision" }),
  ).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

test("a Plant header showing the identity cover names its source without a floating label", async () => {
  mockApi(
    plantHandler([plant()], [], (path) =>
      path.endsWith("/cover-image/thumbnail")
        ? new Response(new Blob(["img"], { type: "image/png" }))
        : undefined,
    ),
    identities.map((item) => ({ ...item, compact_cover_kind: "local" })),
  );
  window.history.replaceState(null, "", `#/plants/${plantId}`);
  render(<App />);
  await screen.findByRole("heading", { name: "Avocado #1", level: 1 });
  const thumb = await waitFor(() => {
    const element = document.querySelector<HTMLElement>(
      ".record-header__thumb",
    );
    if (!element) throw new Error("the header has no thumbnail yet");
    return element;
  });
  const source = await within(thumb).findByText(
    "Botanical identity cover · reference",
  );
  expect(source).toHaveClass("sr-only");
  expect(source).not.toHaveClass("record-visual__source");
});

test.each(["local", "external"] as const)(
  "Plant directory respects %s primary-photo loading",
  async (kind) => {
    const photo = {
      photo_id: "primary-photo",
      kind,
      thumbnail_url:
        kind === "local" ? "/api/v1/attachments/photo/thumbnail" : null,
    };
    mockApi(plantHandler([plant({ primary_photo: photo })], []));
    await openPlants();
    setViewportMatches(false);
    const preview = screen.getByRole("link", {
      name: /^(?!Create or record for |Open details |Edit ).*Avocado #1/,
    });
    expect(
      screen.queryByRole("complementary", { name: /preview|inspection/i }),
    ).not.toBeInTheDocument();
    if (kind === "local") {
      expect(
        (
          await within(preview).findByRole("img", {
            name: "Primary photo for Avocado #1",
          })
        ).getAttribute("src"),
      ).toMatch(/^blob:/);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        photo.thumbnail_url,
        expect.objectContaining({ credentials: "same-origin" }),
      );
    } else {
      expect(
        within(preview).queryByText("External primary photo"),
      ).not.toBeInTheDocument();
      expect(within(preview).queryByRole("img")).not.toBeInTheDocument();
    }
  },
);

test("historical group detail labels retained location and zero count without claiming current holdings", async () => {
  mockApi(
    plantHandler(
      [],
      [
        group({
          location: { id: locationId, display_path: location.display_path },
          location_id: locationId,
        }),
      ],
    ),
  );
  const user = await openPlants();
  await selectDirectoryFilter(user, "Lifecycle", "history");
  await user.click(
    screen.getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
    }),
  );
  await assertDedicatedDetails();
  const detail = screen.getByRole("region", {
    name: "Plant detail and editor",
  });
  expect(detail).toHaveTextContent("Last recorded location");
  expect(detail).toHaveTextContent("Recorded quantity0 plants");
  expect(
    screen.queryByRole("button", { name: "Extract plant" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("region", { name: "Collection operations" }),
  ).not.toBeInTheDocument();
});

test("server validation focuses the visible error and preserves field values", async () => {
  mockApi(
    plantHandler([], [], (path, init) => {
      if (path === "/api/v1/plants" && init?.method === "POST")
        return json(
          {
            detail: {
              code: "supplier_not_found",
              message: "Supplier not found",
            },
          },
          404,
        );
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(screen.getByRole("button", { name: "New plant or group" }));
  await user.click(
    screen.getByRole("button", { name: /Plant.*One individually/ }),
  );
  await chooseReference(user, "Botanical identity", "Persea americana");
  expectFormSection("Origin");
  expectFormSection("Origin");
  await user.click(screen.getByLabelText("Bought"));
  await pickReference(user, screen.getByLabelText("Supplier"), supplier.name);
  expectFormSection("Essentials");
  expectFormSection("Lifecycle & notes");
  await user.click(screen.getByRole("button", { name: "Record Plant" }));
  await expectInvalidField(
    screen.getByLabelText("Supplier"),
    "Supplier not found",
  );
  expect(screen.getByRole("region", { name: "Origin" })).toBeVisible();
  expect(screen.getByRole("combobox", { name: "Supplier" })).toHaveValue(
    supplier.name,
  );
});

test("Plant detail and correction share a clear record header and identity context", async () => {
  mockApi(plantHandler([plant()], []));
  const user = await openPlants();
  await user.click(
    screen.getByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  const heading = screen.getByRole("heading", { name: "Avocado #1" });
  const header = heading.closest("header");
  if (!header) throw new Error("The record heading must belong to its header.");
  expect(
    within(header).getByRole("link", { name: "Persea americana" }),
  ).toHaveAttribute("href", `#/identities/${identityId}`);
  const actionsBtn = within(header).getByRole("button", { name: "Actions" });
  expect(actionsBtn).toBeInTheDocument();
  await user.click(actionsBtn);
  await user.click(screen.getByRole("button", { name: "Edit Plant" }));
  expect(
    screen.getByRole("heading", { name: "Edit Plant" }).closest("header"),
  ).toHaveTextContent(
    /Plant\s*Avocado #1\s*Botanical identity\s*Persea americana/,
  );
  expect(screen.getByLabelText("Label")).toHaveValue("Avocado #1");
});

test("BULK-001 mixed Plant and Group directory selection retains concrete kind", async () => {
  mockApi(
    plantHandler(
      [plant()],
      [
        group({
          lifecycle: "active",
          quantity: { value: 12, is_approximate: false },
        }),
      ],
    ),
  );
  const user = await openPlants();
  await user.click(screen.getByRole("button", { name: "Select items" }));
  await user.click(screen.getByRole("button", { name: "Select visible" }));
  expect(screen.getByText("2 selected")).toBeVisible();
  const controls = screen.getAllByRole("checkbox");
  expect(controls).toHaveLength(2);
  expect(controls[0]).toHaveAccessibleName(/Select (Plant|Plant group)/);
  expect(controls[1]).toHaveAccessibleName(/Select (Plant|Plant group)/);
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    "2 items",
  );
  await selectDirectoryFilter(user, "Type", "group");
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    "1 item",
  );
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
});

test("Journal editor dismisses pristine forms, protects changed notes and restores focus", async () => {
  mockApi(plantHandler([plant()], []));
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(activityTab());
  const add = await screen.findByRole("button", { name: "Add entry" });
  await user.click(add);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(add).toHaveFocus();
  // A date choice, or a half-typed date that is still null, is unsaved input too.
  await user.click(add);
  await user.click(screen.getByRole("radio", { name: "Another date" }));
  await user.type(screen.getByLabelText("Year"), "2026");
  await user.keyboard("{Escape}");
  await user.click(
    within(
      screen.getByRole("dialog", { name: "Discard unsaved Journal changes?" }),
    ).getByRole("button", { name: "Continue editing" }),
  );
  expect(screen.getByLabelText("Year")).toHaveValue(2026);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await user.click(add);
  await user.type(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "Warm nights prompted this move.",
  );
  await user.keyboard("{Escape}");
  const discard = screen.getByRole("dialog", {
    name: "Discard unsaved Journal changes?",
  });
  await user.click(
    within(discard).getByRole("button", { name: "Continue editing" }),
  );
  expect(screen.getByLabelText("Notes", { selector: "textarea" })).toHaveValue(
    "Warm nights prompted this move.",
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(add).toHaveFocus();
});

test("detail Plant edit opens a dialog, guards dismissal, traps focus and returns to its trigger", async () => {
  mockApi(plantHandler([plant()], [group()]));
  window.history.replaceState(null, "", `#/plants/${plantId}`);
  setViewportMatches(false);
  const user = userEvent.setup();
  render(<App />);
  const trigger = await screen.findByRole("button", { name: "Edit Plant" });
  const oldHash = window.location.hash;
  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Edit Plant" });
  expect(document.querySelector(".collection-context-page")).toHaveAttribute(
    "inert",
  );
  const first = within(dialog).getByRole("link", {
    name: "Plants",
  });
  expect(first).toHaveFocus();
  await user.keyboard("{Shift>}{Tab}{/Shift}");
  expect(
    within(dialog).getByRole("button", { name: "Save changes" }),
  ).toHaveFocus();
  await user.keyboard("{Tab}");
  expect(first).toHaveFocus();
  const label = within(dialog).getByLabelText("Label");
  const before = (label as HTMLInputElement).value;
  await user.type(label, " draft");
  await user.keyboard("{Escape}");
  await answerDiscard(user, "keep", "Discard unsaved plant changes?");
  expect(label).toHaveValue(before + " draft");
  // Backdrop uses the same guard.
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
  fireEvent.click(dialog, { clientX: 20, clientY: 20 });
  await answerDiscard(user, "keep", "Discard unsaved plant changes?");
  expect(dialog).toBeInTheDocument();
  expect(window.location.hash).toContain("tab=edit");
  act(() => {
    window.history.back();
  });
  await answerDiscard(user, "keep", "Discard unsaved plant changes?");
  await waitFor(() => {
    expect(window.location.hash).toContain("tab=edit");
  });
  expect(label).toHaveValue(before + " draft");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "discard", "Discard unsaved plant changes?");
  await waitFor(() => {
    expect(window.location.hash).toBe(oldHash);
  });
  expect(
    screen.queryByRole("dialog", { name: /Edit/ }),
  ).not.toBeInTheDocument();
  await waitFor(() => {
    expect(trigger).toHaveFocus();
  });
});

test.each(["tab=edit", "action=edit"])(
  "direct Plant edit %s opens a dialog over the detail page with dirty Cancel",
  async (query) => {
    mockApi(plantHandler([plant()], [group()]));
    window.history.replaceState(null, "", `#/plants/${plantId}?${query}`);
    const user = userEvent.setup();
    render(<App />);
    const dialog = await screen.findByRole("dialog", { name: "Edit Plant" });
    const label = await within(dialog).findByLabelText("Label");
    expect(
      document.querySelector(".edit-workspace-fallback"),
    ).not.toBeInTheDocument();
    expect(document.querySelector("h1")).toBeInTheDocument();
    await user.type(label, " draft");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await answerDiscard(user, "keep", "Discard unsaved plant changes?");
    expect((label as HTMLInputElement).value).toContain("draft");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await answerDiscard(user, "discard", "Discard unsaved plant changes?");
    expect(
      await screen.findByRole("button", { name: "Edit Plant" }),
    ).toBeVisible();
    expect(window.location.hash).toBe(`#/plants/${plantId}`);
  },
);

test.each(["overview", "lineage"])(
  "Back from clean Plant edit retains the %s detail tab and trigger",
  async (tab) => {
    mockApi(plantHandler([plant()], [group()]));
    window.history.replaceState(null, "", `#/plants/${plantId}?tab=${tab}`);
    const user = userEvent.setup();
    render(<App />);
    const trigger = await openRecordAction(user, "Edit Plant");
    expect(screen.getByRole("dialog", { name: "Edit Plant" })).toBeVisible();
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      screen.getByRole("tab", {
        name: tab === "overview" ? "Overview" : "Lineage",
      }),
    ).toHaveAttribute("aria-selected", "true");
    expect(trigger).toHaveFocus();
  },
);

test("direct Plant edit waits for the routed record before loading its draft", async () => {
  const first = plant({ label: "First record" });
  const second = plant({ id: "second-record", label: "Second record" });
  mockApi(plantHandler([first, second], []));
  window.history.replaceState(null, "", `#/plants/${plantId}?tab=edit`);
  render(<App />);
  expect(await screen.findByLabelText("Label")).toHaveValue("First record");
  act(() => {
    window.location.hash = "/plants/second-record?tab=edit";
  });
  await waitFor(() => {
    expect(screen.getByLabelText("Label")).toHaveValue("Second record");
  });
});

test("PlantGroup direct edit alias opens the shared editor dialog", async () => {
  mockApi(plantHandler([], [group()]));
  window.history.replaceState(
    null,
    "",
    `#/plant-groups/${groupId}?action=edit`,
  );
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("navigation", { name: "Primary navigation" });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(await screen.findByLabelText("Label")).toHaveValue("Seedlings 2026");
  expect(
    screen.getByRole("dialog", { name: "Edit Plant group" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  await openRecordAction(user, "Edit Plant group");
  expect(
    screen.getByRole("dialog", { name: "Edit Plant group" }),
  ).toBeVisible();
});

test("a later route to another tab of the open Plant selects that tab (M8 capture defect)", async () => {
  mockApi(plantHandler([plant()], []));
  window.history.replaceState(null, "", `#/plants/${plantId}`);
  render(<App />);
  const overview = await screen.findByRole("tab", { name: "Overview" });
  expect(overview).toHaveAttribute("aria-selected", "true");
  act(() => {
    window.location.hash = `#/plants/${plantId}?tab=lineage`;
  });
  await waitFor(() => {
    expect(screen.getByRole("tab", { name: "Lineage" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
  act(() => {
    window.location.hash = `#/plants/${plantId}`;
  });
  await waitFor(() => {
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});

test("saving Plant edit retains its detail tab and connected focus trigger across a new revision", async () => {
  let current = plant();
  const custom: Handler = (path, init) => {
    if (path === `/api/v1/plants/${plantId}` && init?.method === "PUT") {
      current = plant({ ...body(init), updated_at: "2026-10-16T12:30:00Z" });
      return json(current);
    }
    if (path === "/api/v1/plants" && (!init?.method || init.method === "GET"))
      return json([current]);
    return undefined;
  };
  mockApi(plantHandler([current], [], custom));
  window.history.replaceState(null, "", `#/plants/${plantId}?tab=lineage`);
  const user = userEvent.setup();
  render(<App />);
  const trigger = await openRecordAction(user, "Edit Plant");
  const label = screen.getByLabelText("Label");
  await user.clear(label);
  await user.type(label, "Saved correction");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Plant changes were saved.");
  await waitFor(() => {
    expect(trigger).toHaveFocus();
  });
  expect(trigger.isConnected).toBe(true);
  expect(screen.getByRole("tab", { name: "Lineage" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(
    screen.getByRole("heading", { name: "Saved correction" }),
  ).toBeVisible();
});

test.each(["plant", "group"] as const)(
  "%s directory retains compact metrics and its eligible Record harvest command",
  async (kind) => {
    mockApi(
      plantHandler(
        [plant()],
        [
          group({
            lifecycle: "active",
            quantity: { value: 6, is_approximate: false },
            location: { id: locationId, display_path: location.display_path },
            location_id: locationId,
          }),
        ],
      ),
    );
    const user = await openPlants();
    setViewportMatches(false);
    const label = kind === "plant" ? "Avocado #1" : "Seedlings 2026";
    const row = screen.getByRole("link", {
      name: new RegExp(
        `^(?!Create or record for |Open details |Edit ).*${label}`,
      ),
    });
    expect(row).not.toHaveTextContent(location.display_path);
    expect(row).not.toHaveTextContent("Purchased");
    expect(row).not.toHaveTextContent("From sowing");
    expect(within(row).getByText("Active", { exact: true })).toBeVisible();
    expect(row).toHaveTextContent(kind === "plant" ? "Plant" : "6 plants");
    const menu = screen.getByRole("button", {
      name: `Create or record for ${label}`,
    });
    await user.click(menu);
    expect(
      screen.getByRole("link", { name: `Record harvest from ${label}` }),
    ).toHaveAttribute(
      "href",
      `#/harvests?action=create&sourceType=${kind === "plant" ? "plant" : "plant_group"}&source=${kind === "plant" ? plantId : groupId}`,
    );
    await user.keyboard("{Escape}");
    expect(menu).toHaveFocus();
    await user.click(screen.getByRole("link", { name: new RegExp(label) }));
    await assertDedicatedDetails();
    expect(screen.getByRole("tab", { name: "Overview" })).toBeVisible();
    expect(
      screen.queryByRole("complementary", { name: /preview|inspection/i }),
    ).not.toBeInTheDocument();
  },
);

async function clickAppLink(
  user: ReturnType<typeof userEvent.setup>,
  href: string,
) {
  const host = document.querySelector(".app-content") ?? document.body;
  const link = document.createElement("a");
  link.href = href;
  link.textContent = href;
  host.append(link);
  try {
    await user.click(link);
  } finally {
    link.remove();
  }
}

test.each(["plant", "group"] as const)(
  "New %s Back returns to Plants after directory and Dashboard entry",
  async (kind) => {
    mockApi(plantHandler([plant()], []));
    const user = await openPlants();
    await user.click(
      screen.getByRole("button", { name: "New plant or group" }),
    );
    await user.click(
      screen.getByRole("button", {
        name:
          kind === "plant"
            ? /Plant.*One individually/s
            : /Plant group.*Multiple/s,
      }),
    );
    await screen.findByRole("heading", {
      name: kind === "plant" ? "Record Plant" : "Record Plant group",
    });
    await browserBack();
    await waitFor(() => {
      expect(
        document.querySelector(".ui-directory-records"),
      ).toBeInTheDocument();
    });
    expect(window.location.hash).toBe("#/plants");
    expect(
      await screen.findByRole("button", { name: "New plant or group" }),
    ).toBeVisible();
    await openSection(user, "Today");
    await clickAppLink(
      user,
      kind === "plant"
        ? "#/plants?action=create&kind=plant"
        : "#/plants?action=create&kind=group",
    );
    await screen.findByRole("heading", {
      name: kind === "plant" ? "Record Plant" : "Record Plant group",
    });
    await browserBack();
    await waitFor(() => {
      expect(
        document.querySelector(".ui-directory-records"),
      ).toBeInTheDocument();
    });
    expect(window.location.hash).toBe("#/plants");
    expect(
      await screen.findByRole("button", { name: "New plant or group" }),
    ).toBeVisible();
  },
);

test("Extract Plant browser Back and direct-route Cancel return to the same source Details", async () => {
  mockApi(
    plantHandler(
      [],
      [
        group({
          lifecycle: "active",
          quantity: { value: 6, is_approximate: false },
        }),
      ],
    ),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Extract plant" }));
  expect(window.location.hash).toBe(
    `#/plants?action=extract&source=${groupId}`,
  );
  expect(
    await screen.findByRole("heading", { name: "Extract plant" }),
  ).toBeVisible();
  expect(screen.getByRole("region", { name: "Origin" })).toHaveTextContent(
    /Inherited from Seedlings 2026/,
  );
  await browserBack();
  await assertDedicatedDetails();
  expect(window.location.hash).toBe(`#/plant-groups/${groupId}`);
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Actions" })).toHaveFocus();
  });
  await navigateHistory("hashchange", () => {
    window.location.hash = `#/plants?action=extract&source=${groupId}`;
  });
  await screen.findByRole("heading", { name: "Extract plant" });
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(window.location.hash).toBe(`#/plant-groups/${groupId}`);
  });
  expect(
    await screen.findByRole("heading", { name: "Seedlings 2026" }),
  ).toBeVisible();
});

test("direct extraction link retains active-group eligibility and a safe Plants fallback", async () => {
  mockApi(plantHandler([], [group({ lifecycle: "completed" })]));
  window.history.replaceState(
    null,
    "",
    `#/plants?action=extract&source=${groupId}`,
  );
  render(<App />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Plants can only be extracted from an active group.",
  );
  expect(
    screen.queryByRole("button", { name: "Extract plant" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to Plants" })).toHaveAttribute(
    "href",
    "#/plants",
  );
});

test.each(["plant", "group"] as const)(
  "%s keeps its primary/Edit visible and maintenance operations in keyboard More",
  async (kind) => {
    mockApi(
      plantHandler(
        kind === "plant" ? [plant()] : [],
        kind === "group" ? [group({ lifecycle: "active" })] : [],
      ),
    );
    const user = await openPlants();
    await user.click(
      await screen.findByRole("link", {
        name:
          kind === "plant"
            ? /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/
            : /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Seedlings 2026/,
      }),
    );
    await assertDedicatedDetails();
    // UX-10: "Add journal entry" is always primary; Extract plant and Record harvest move to Actions.
    expect(
      screen.getByRole("button", { name: "Add journal entry" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /^Transfer/ }),
    ).not.toBeInTheDocument();
    const more = screen.getByRole("button", { name: "Actions" });
    await user.click(more);
    if (kind === "group") {
      expect(
        screen.getByRole("menuitem", { name: "Extract plant" }),
      ).toBeVisible();
    }
    expect(
      screen.getByRole("menuitem", { name: "Record harvest" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: kind === "plant" ? "Edit Plant" : "Edit Plant group",
      }),
    ).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Print label" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(more).toHaveFocus();
    expect(
      screen.queryByRole("menuitem", { name: /^Transfer/ }),
    ).not.toBeInTheDocument();
    await user.click(more);
    await user.click(
      screen.getByRole("menuitem", {
        name: kind === "plant" ? "Transfer" : "Transfer group",
      }),
    );
    const dialog = screen.getByRole("dialog", {
      name: kind === "plant" ? "Transfer" : "Transfer group",
    });
    expect(dialog).toBeVisible();
    await user.keyboard("{Escape}");
    expect(more).toHaveFocus();
  },
);

test("identity scope composes with the Plants ownership model and separate group type", async () => {
  const own = plant({ label: "Scoped plant" });
  const ownGroup = group({
    label: "Scoped group",
    botanical_identity_id: identityId,
    botanical_identity: own.botanical_identity,
  });
  const other = plant({
    id: "01900000-0000-7000-8000-000000000599",
    label: "Other plant",
    botanical_identity_id: otherIdentityId,
    botanical_identity: {
      id: otherIdentityId,
      display_label: "Other identity",
    },
  });
  mockApi(plantHandler([own, other], [ownGroup]));
  const initialHash = `#/plants?identity_id=${identityId}&lifecycle=all&type=group`;
  const scopedAllHash = `#/plants?identity_id=${identityId}&lifecycle=all`;
  window.history.replaceState(null, "", initialHash);
  const user = userEvent.setup();
  render(<App />);
  expect(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Scoped group/,
    }),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Scoped plant/,
    }),
  ).toBeNull();
  expect(
    screen.queryByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Other plant/,
    }),
  ).toBeNull();
  await selectDirectoryFilter(user, "Type", "all");
  expect(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Scoped plant/,
    }),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Other plant/,
    }),
  ).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Remove botanical identity filter" }),
  );
  expect(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Other plant/,
    }),
  ).toBeVisible();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  await waitFor(() => {
    expect(
      screen.queryByRole("link", {
        name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Other plant/,
      }),
    ).toBeNull();
  });
  expect(window.location.hash).toBe(scopedAllHash);
  expect(
    screen.getByRole("button", { name: "Remove botanical identity filter" }),
  ).toHaveTextContent(own.botanical_identity.display_label);
  await browserForward();
  expect(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Other plant/,
    }),
  ).toBeVisible();
  expect(window.location.hash).not.toContain("identity_id=");
  await browserBack();
  await waitFor(() => {
    expect(
      screen.queryByRole("link", {
        name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Other plant/,
      }),
    ).toBeNull();
  });
  expect(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Scoped plant/,
    }),
  ).toBeVisible();
  expect(window.location.hash).toBe(scopedAllHash);
});

test("Plants Gallery/List keeps group scope, search, Details history and bulk choices", async () => {
  localStorage.clear();
  mockApi(
    plantHandler(
      [plant()],
      [group({ lifecycle: "active", label: "Tamarillo cohort" })],
    ),
  );
  const user = await openPlants();
  setViewportMatches(false);
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "List" })).toBeVisible();
  await selectDirectoryFilter(user, "Type", "group");
  await user.type(screen.getByLabelText("Search Plants"), "Tamarillo");
  const row = within(
    screen.getByRole("list", { name: "Plants collection" }),
  ).getByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Tamarillo/,
  });
  await user.click(row);
  await assertDedicatedDetails();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  await user.click(screen.getByRole("button", { name: "List" }));
  expect(screen.getByLabelText("Search Plants")).toHaveValue("Tamarillo");
  expect(window.location.hash).toContain("type=group");
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Select items" }));
  await user.click(screen.getByRole("button", { name: "Select visible" }));
  await user.click(screen.getByRole("button", { name: "Gallery" }));
  expect(
    screen.getByRole("checkbox", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Select Plant group.*Tamarillo/i,
    }),
  ).toBeChecked();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  expect(await screen.findByRole("button", { name: "Gallery" })).toBeVisible();
  expect(screen.getByLabelText("Search Plants")).toHaveValue("Tamarillo");
  expect(
    screen.getByRole("checkbox", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Select Plant group.*Tamarillo/i,
    }),
  ).toBeChecked();
  localStorage.clear();
  await browserForward();
  expect(await screen.findByRole("button", { name: "List" })).toBeVisible();
});

test.each(["plant", "group"] as const)(
  "%s mobile Details and direct Edit use dedicated native workflows",
  async (kind) => {
    mockApi(plantHandler([plant()], [group({ lifecycle: "active" })]));
    const user = await openPlants();
    setViewportMatches(true);
    const label = kind === "plant" ? "Avocado #1" : "Seedlings 2026";
    await user.click(screen.getByRole("link", { name: new RegExp(label) }));
    await assertDedicatedDetails();
    expect(window.location.hash).toBe(
      `#/${kind === "plant" ? "plants" : "plant-groups"}/${kind === "plant" ? plantId : groupId}`,
    );
    expect(
      screen.queryByRole("complementary", { name: /preview|inspection/i }),
    ).not.toBeInTheDocument();
    await browserBack();
    await waitFor(() => {
      expect(
        document.querySelector(".ui-directory-records"),
      ).toBeInTheDocument();
    });
    await user.click(screen.getByRole("link", { name: new RegExp(label) }));
    await user.click(
      await screen.findByRole("button", {
        name: kind === "plant" ? "Edit Plant" : "Edit Plant group",
      }),
    );
    expect(await screen.findByLabelText("Label")).toHaveValue(label);
    expect(window.location.hash).toBe(
      `#/${kind === "plant" ? "plants" : "plant-groups"}/${kind === "plant" ? plantId : groupId}?tab=edit`,
    );
  },
);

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

test.each(["plant", "group"] as const)(
  "%s Back and Forward restore the exact Details record and title focus",
  async (kind) => {
    mockApi(plantHandler([plant()], [group({ lifecycle: "active" })]));
    const user = await openPlants();
    const label = kind === "plant" ? "Avocado #1" : "Seedlings 2026";
    const hash = `#/${kind === "plant" ? "plants" : "plant-groups"}/${kind === "plant" ? plantId : groupId}`;
    await user.click(screen.getByRole("link", { name: new RegExp(label) }));
    await assertDedicatedDetails();
    await browserBack();
    expect(
      await screen.findByRole("list", { name: "Plants collection" }),
    ).toBeVisible();
    await browserForward();
    await assertDedicatedDetails();
    expect(window.location.hash).toBe(hash);
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: label })).toHaveFocus();
    });
    await browserBack();
    await waitFor(() => {
      expect(
        within(
          screen.getByRole("list", { name: "Plants collection" }),
        ).getByRole("link", {
          name: new RegExp(
            `^(?!Create or record for |Open details |Details |Edit ).*${label}`,
          ),
        }),
      ).toHaveFocus();
    });
  },
);

test("an entry=new deep link opens the record's own Journal form once and leaves the address clean", async () => {
  window.history.replaceState(
    null,
    "",
    `#/plants/${plantId}?tab=events&entry=new`,
  );
  mockApi(plantHandler([plant()], [group()]));
  await act(async () => {
    render(<App />);
    await Promise.resolve();
  });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(
    await screen.findByRole("dialog", { name: "Add entry" }),
  ).toBeVisible();
  // The request is consumed: reload, Back or a remount will not reopen the form.
  expect(window.location.hash).toBe(`#/plants/${plantId}?tab=events`);
  expect(activityTab()).toHaveAttribute("aria-selected", "true");
});

test("height measurements are recorded, corrected and plotted without inventing day precision", async () => {
  const march = { precision: "day", year: 2026, month: 3, day: 14 };
  let events: ReturnType<typeof journalEvent>[] = [
    journalEvent("measurement", {
      id: `${eventId.slice(0, -2)}90`,
      occurred_on: march,
      measurement: {
        quantity: "height",
        value: "12.50",
        unit: "cm",
        is_approximate: false,
      },
    }),
  ];
  const writes: { method: string; payload: Record<string, unknown> }[] = [];
  mockApi(
    plantHandler([plant()], [], (path, init) => {
      if (path === `/api/v1/plants/${plantId}/events`) {
        if (init?.method === "POST") {
          const payload = body(init);
          writes.push({ method: "POST", payload });
          const created = journalEvent("measurement", {
            ...payload,
            id: `${eventId.slice(0, -2)}91`,
          });
          events = [created, ...events];
          return json(created, 201);
        }
        return json(events);
      }
      if (
        path === `/api/v1/events/${events[1]?.id}` &&
        init?.method === "PUT"
      ) {
        const payload = body(init);
        writes.push({ method: "PUT", payload });
        const replaced = {
          measurement: {
            quantity: "height",
            value: "12.50",
            unit: "cm",
            is_approximate: false,
          },
          occurred_on: march,
          replaced_at: "2026-11-09T08:00:00Z",
        };
        events = [
          events[0],
          {
            ...events[1],
            ...payload,
            measurement_corrections: [replaced],
          },
        ];
        return json(events[1]);
      }
      if (path === `/api/v1/plants/${plantId}`) return json(plant());
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(activityTab());
  const history = await screen.findByRole("region", { name: "Height history" });
  expect(within(history).getByText("12.50 cm")).toBeInTheDocument();
  // One value is not a series: the table stays, the chart does not.
  expect(within(history).queryByRole("img")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Add entry" }));
  await user.selectOptions(screen.getByLabelText("Entry type"), "measurement");
  const dialog = screen.getByRole("dialog");
  const submit = within(dialog).getByRole("button", { name: "Add entry" });
  await user.type(screen.getByLabelText(/^Value/), "0.3");
  // A height needs a date: Date unknown is unavailable, with its reason associated.
  const unknown = screen.getByRole("radio", { name: "Date unknown" });
  expect(unknown).toBeDisabled();
  expect(unknown).toHaveAccessibleDescription(/A height needs a date/);
  // Today is preselected (D1), while Another date requires a complete date of any precision.
  expect(screen.getByRole("radio", { name: /^Today/ })).toBeChecked();
  await user.click(screen.getByRole("radio", { name: "Another date" }));
  await user.click(submit);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Occurrence date is incomplete: enter a valid year (1–9999)",
  );
  await user.selectOptions(
    screen.getByLabelText("Occurrence date precision"),
    "month",
  );
  await user.clear(screen.getByLabelText("Year"));
  await user.type(screen.getByLabelText("Year"), "2026");
  await user.click(submit);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Occurrence date is incomplete: enter a valid month (1–12)",
  );
  expect(screen.getByLabelText("Month")).toHaveFocus();
  expect(writes).toHaveLength(0);
  await user.clear(screen.getByLabelText("Month"));
  await user.type(screen.getByLabelText("Month"), "6");
  await user.clear(screen.getByLabelText(/^Value/));
  await user.type(screen.getByLabelText(/^Value/), "-3");
  await user.click(submit);
  expect(screen.getByRole("alert")).toHaveTextContent("positive number");
  expect(writes).toHaveLength(0);
  await user.clear(screen.getByLabelText(/^Value/));
  await user.type(screen.getByLabelText(/^Value/), "0.3");
  await user.selectOptions(screen.getByLabelText("Unit"), "m");
  await user.click(screen.getByLabelText(/Approximate/));
  await user.click(submit);
  expect(
    await screen.findByText("Journal entry was recorded."),
  ).toBeInTheDocument();
  expect(writes[0].payload).toMatchObject({
    kind: "measurement",
    occurred_on: { precision: "month", year: 2026, month: 6 },
    measurement: {
      quantity: "height",
      value: "0.3",
      unit: "m",
      is_approximate: true,
    },
  });

  const chart = within(
    screen.getByRole("region", { name: "Height history" }),
  ).getByRole("img");
  expect(chart).toHaveAccessibleName(
    "Height in m from 2026-03-14 to 2026-06, 2 measurements",
  );
  // The day value is a dot; the month value spans its month instead of a guessed day.
  expect(chart.querySelectorAll("circle")).toHaveLength(1);
  expect(chart.querySelectorAll("line.height-span")).toHaveLength(1);
  expect(screen.getByText("Height: 0.3 m (approximate)")).toBeInTheDocument();

  const original = screen
    .getByText("Height: 12.50 cm")
    .closest("li") as HTMLElement;
  await user.click(within(original).getByRole("button", { name: "Edit" }));
  expect(screen.getByLabelText(/^Value/)).toHaveValue("12.50");
  await user.clear(screen.getByLabelText(/^Value/));
  await user.type(screen.getByLabelText(/^Value/), "125");
  await user.selectOptions(screen.getByLabelText("Unit"), "mm");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(
    await screen.findByText("Journal entry changes were saved."),
  ).toBeInTheDocument();
  expect(writes[1]).toMatchObject({
    method: "PUT",
    payload: {
      kind: "measurement",
      occurred_on: march,
      measurement: { value: "125", unit: "mm", is_approximate: false },
    },
  });
  expect(screen.getByText("Height: 125 mm")).toBeInTheDocument();
  // The chart and table show only the current value; the original stays traceable.
  const corrected = within(
    screen.getByRole("region", { name: "Height history" }),
  );
  expect(corrected.getByText("125 mm")).toBeInTheDocument();
  expect(corrected.queryByText("12.50 cm")).not.toBeInTheDocument();
  const card = screen.getByText("Height: 125 mm").closest("li") as HTMLElement;
  expect(within(card).getByText("Corrected 1 time")).toBeInTheDocument();
  expect(card.querySelector(".event-corrections li")).toHaveTextContent(
    "Originally Height: 12.50 cm on 2026-03-14; replaced 2026-11-09",
  );
});

test("phenology is recorded stage first, shown once in the Journal and compared by year", async () => {
  let events: ReturnType<typeof journalEvent>[] = [
    // A pre-existing flowering entry without a stage stays phenology evidence.
    journalEvent("flowering", {
      id: `${eventId.slice(0, -2)}80`,
      occurred_on: { precision: "day", year: 2025, month: 5, day: 14 },
    }),
  ];
  const writes: Record<string, unknown>[] = [];
  mockApi(
    plantHandler([plant()], [], (path, init) => {
      if (path === `/api/v1/plants/${plantId}/events`) {
        if (init?.method === "POST") {
          const payload = body(init);
          writes.push(payload);
          const created = journalEvent(String(payload.kind), {
            ...payload,
            id: `${eventId.slice(0, -2)}81`,
          });
          events = [created, ...events];
          return json(created, 201);
        }
        return json(events);
      }
      if (path === `/api/v1/plants/${plantId}`) return json(plant());
      return undefined;
    }),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(activityTab());
  const phenology = await screen.findByRole("region", { name: "Phenology" });
  expect(
    within(phenology).getByText(/Flowering, stage not recorded/),
  ).toBeInTheDocument();

  await user.click(
    within(phenology).getByRole("button", { name: "Record phenology" }),
  );
  const dialog = screen.getByRole("dialog");
  // Stage first: the Entry type follows from the chosen stage.
  expect(within(dialog).queryByLabelText("Entry type")).not.toBeInTheDocument();
  const submit = within(dialog).getByRole("button", { name: "Add entry" });
  await user.click(submit);
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Choose the phenological stage",
  );
  await user.selectOptions(
    within(dialog).getByLabelText(/Phenological stage/),
    "fruit_ripening",
  );
  // Today is preselected (D1); Date unknown disables Approximate date because only a recorded date can be approximate.
  expect(within(dialog).getByLabelText(/Approximate date/)).toBeEnabled();
  await user.click(screen.getByRole("radio", { name: "Date unknown" }));
  expect(within(dialog).getByLabelText(/Approximate date/)).toBeDisabled();
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole("radio", { name: "Another date" }));
  await user.selectOptions(
    screen.getByLabelText("Occurrence date precision"),
    "month",
  );
  await user.clear(screen.getByLabelText("Year"));
  await user.type(screen.getByLabelText("Year"), "2026");
  await user.clear(screen.getByLabelText("Month"));
  await user.type(screen.getByLabelText("Month"), "8");
  await user.click(within(dialog).getByLabelText(/Approximate date/));
  await user.click(submit);
  expect(
    await screen.findByText("Journal entry was recorded."),
  ).toBeInTheDocument();
  expect(writes[0]).toMatchObject({
    kind: "fruiting",
    occurred_on: { precision: "month", year: 2026, month: 8 },
    phenology: { phase: "fruit_ripening", date_is_approximate: true },
    measurement: null,
  });

  // One Journal card per Event, carrying its stage.
  expect(
    screen.getAllByText("Stage: Fruit ripening", { exact: false }),
  ).toHaveLength(1);
  const year2026 = within(
    screen.getByRole("region", { name: "Phenology" }),
  ).getByRole("group", { name: "2026" });
  expect(
    within(year2026)
      .getByText(/Fruit ripening/)
      .closest("li"),
  ).toHaveTextContent("Fruit ripening: about Aug");
  // The 2025 flowering year has no staged fruit ripening record: say so, nothing more.
  const year2025 = within(
    screen.getByRole("region", { name: "Phenology" }),
  ).getByRole("group", { name: "2025" });
  expect(
    within(year2025).getByText("No “Fruit ripening” observation recorded"),
  ).toBeInTheDocument();
  await user.click(
    within(year2026).getByRole("button", { name: /show Journal entry/ }),
  );
  expect(document.activeElement).toHaveAttribute(
    "id",
    `journal-entry-${eventId.slice(0, -2)}81`,
  );
});

test("Journal phenology stage explains recorded-only evidence", async () => {
  mockApi(plantHandler([plant()], []));
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(activityTab());
  await user.click(
    await screen.findByRole("button", { name: "Record phenology" }),
  );
  const dialog = screen.getByRole("dialog");
  expect(
    within(dialog).getByLabelText(/Phenological stage/),
  ).toHaveAccessibleDescription(/never infers a stage you did not record/i);
  expect(
    within(dialog).getByLabelText("Notes", { selector: "textarea" }),
  ).not.toHaveAttribute("aria-describedby");
});

test("switching between New plant and New plant group via + menu updates form kind, focus, and endpoint", async () => {
  const createdPlants: unknown[] = [];
  const createdGroups: unknown[] = [];
  let failNextGroup = true;
  mockApi(
    plantHandler([], [], (path, init) => {
      if (path === "/api/v1/plants" && init?.method === "POST") {
        createdPlants.push(
          JSON.parse(
            typeof init.body === "string" ? init.body : "{}",
          ) as unknown,
        );
        return json(plant({ label: "Saved Plant" }), 201);
      }
      if (path === "/api/v1/plant-groups" && init?.method === "POST") {
        if (failNextGroup) {
          failNextGroup = false;
          return json(
            {
              detail: [
                {
                  loc: ["body", "label"],
                  msg: "String should have at most 200 characters",
                  type: "string_too_long",
                  ctx: { max_length: 200 },
                },
                {
                  loc: ["body", "collection_entry_date"],
                  msg: "Value error, Day is out of range for month",
                  type: "value_error",
                },
              ],
            },
            422,
          );
        }
        createdGroups.push(
          JSON.parse(
            typeof init.body === "string" ? init.body : "{}",
          ) as unknown,
        );
        return json(group({ label: "Saved Group" }), 201);
      }
      return undefined;
    }),
  );

  setViewportMatches(true);
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: 390,
  });
  const user = userEvent.setup();
  render(<App />);

  await screen.findByRole("heading", { name: "Today" });
  await clickAppLink(user, "#/plants?action=create&kind=plant");
  const plantHeading = await screen.findByRole("heading", {
    name: "Record Plant",
  });
  expect(plantHeading).toHaveFocus();
  expect(screen.queryByLabelText("Quantity kind")).not.toBeInTheDocument();

  // Switch to New plant group while the form is open.
  await clickAppLink(user, "#/plants?action=create&kind=group");
  const groupHeading = await screen.findByRole("heading", {
    name: "Record Plant group",
  });
  expect(window.location.hash).toBe("#/plants?action=create&kind=group");
  expect(groupHeading).toHaveFocus();
  expect(screen.getByLabelText("Quantity kind")).toBeInTheDocument();

  // Failed save preserves group form and does not hit /api/v1/plants.
  await chooseReference(
    user,
    "Botanical identity",
    identities[0].scientific_name,
  );
  await user.type(screen.getByLabelText("Label"), "Bench group");
  await user.click(screen.getByRole("button", { name: "Record Plant group" }));
  await expectInvalidField(
    screen.getByLabelText("Label"),
    "Use at most 200 characters.",
  );
  await expectInvalidField(
    screen.getByLabelText("Collection-entry date precision"),
    "Day is out of range for month",
    { focused: false },
  );
  expect(createdPlants).toHaveLength(0);

  // Successful save hits /api/v1/plant-groups.
  await user.click(screen.getByRole("button", { name: "Record Plant group" }));
  expect(
    await screen.findByText("Plant group was added to the collection."),
  ).toBeInTheDocument();
  expect(createdGroups).toHaveLength(1);
  expect(createdPlants).toHaveLength(0);

  // Switch from New plant group back to New plant.
  await clickAppLink(user, "#/plants?action=create&kind=group");
  await screen.findByRole("heading", { name: "Record Plant group" });
  await clickAppLink(user, "#/plants?action=create&kind=plant");
  expect(
    await screen.findByRole("heading", { name: "Record Plant" }),
  ).toHaveFocus();
  expect(screen.queryByLabelText("Quantity kind")).not.toBeInTheDocument();

  await chooseReference(
    user,
    "Botanical identity",
    identities[0].scientific_name,
  );
  await user.type(screen.getByLabelText("Label"), "Single specimen");
  await user.click(screen.getByRole("button", { name: "Record Plant" }));
  expect(
    await screen.findByText("Plant was added to the collection."),
  ).toBeInTheDocument();
  expect(createdPlants).toHaveLength(1);
});

test("direct hashchange and Back/Forward keep creation kind synchronized and protect unsaved drafts", async () => {
  const createdGroups: unknown[] = [];
  mockApi(
    plantHandler([], [], (path, init) => {
      if (path === "/api/v1/plant-groups" && init?.method === "POST") {
        createdGroups.push(
          JSON.parse(
            typeof init.body === "string" ? init.body : "{}",
          ) as unknown,
        );
        return json(group({ label: "Direct Group" }), 201);
      }
      return undefined;
    }),
  );

  window.history.replaceState(
    null,
    "",
    `#/plants?action=create&identity=${identityId}&kind=plant`,
  );
  const user = userEvent.setup();
  render(<App />);

  await screen.findByRole("heading", { name: "Record Plant" });
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toHaveValue(identities[0].scientific_name);

  // Dirty draft is protected against direct hashchange when user cancels discard.
  await user.type(screen.getByLabelText("Label"), "Draft plant label");
  act(() => {
    window.history.pushState(null, "", "#/plants?action=create&kind=group");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await answerDiscard(user, "keep");
  expect(window.location.hash).toBe(
    `#/plants?action=create&identity=${identityId}&kind=plant`,
  );
  expect(
    screen.getByRole("heading", { name: "Record Plant" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Label")).toHaveValue("Draft plant label");

  // Dirty Cancel button also protects the draft until confirmed.
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "keep");
  expect(screen.getByLabelText("Label")).toHaveValue("Draft plant label");

  // Confirming discard on hashchange switches to clean Plant group form without carrying over Plant draft.
  // The guard holds the hashchange until the ConfirmDialog answers, so no listener sees it yet.
  act(() => {
    window.history.pushState(
      null,
      "",
      `#/plants?action=create&identity=${identityId}&kind=group`,
    );
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await answerDiscard(user, "discard");
  await screen.findByRole("heading", { name: "Record Plant group" });
  expect(screen.getByLabelText("Label")).toHaveValue("");
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toHaveValue(identities[0].scientific_name);
  expect(screen.getByLabelText("Quantity kind")).toBeInTheDocument();

  // Browser Back returns to Plant creation; Forward returns to Plant group creation.
  await navigateHistory("popstate", () => {
    window.history.back();
  });
  await screen.findByRole("heading", { name: "Record Plant" });
  expect(screen.queryByLabelText("Quantity kind")).not.toBeInTheDocument();

  await navigateHistory("popstate", () => {
    window.history.forward();
  });
  await screen.findByRole("heading", { name: "Record Plant group" });
  expect(screen.getByLabelText("Quantity kind")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Record Plant group" }));
  expect(
    await screen.findByText("Plant group was added to the collection."),
  ).toBeInTheDocument();
  expect(createdGroups).toHaveLength(1);
});

test("a half-typed entry date on an unknown-date Plant counts as an unsaved change", async () => {
  mockApi(plantHandler([plant({ collection_entry_date: null })], [group()]));
  window.history.replaceState(null, "", `#/plants/${plantId}`);
  setViewportMatches(false);
  const user = userEvent.setup();
  render(<App />);
  const trigger = await screen.findByRole("button", { name: "Edit Plant" });
  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Edit Plant" });
  expectFormSection("Origin");
  await user.selectOptions(
    within(dialog).getByLabelText("Collection-entry date precision"),
    "day",
  );
  await user.type(within(dialog).getByLabelText("Year"), "2024");
  await user.keyboard("{Escape}");
  await answerDiscard(user, "keep", "Discard unsaved plant changes?");
  expect(within(dialog).getByLabelText("Year")).toHaveValue(2024);
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "discard", "Discard unsaved plant changes?");
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit Plant" }),
    ).not.toBeInTheDocument();
  });
  await user.click(trigger);
  expectFormSection("Origin");
  expect(screen.getByLabelText("Collection-entry date precision")).toHaveValue(
    "",
  );
  expect(screen.queryByLabelText("Year")).not.toBeInTheDocument();
});

test("a Plant edit dialog asks once before switching to group creation", async () => {
  mockApi(plantHandler([plant({ collection_entry_date: null })], []));
  window.history.replaceState(null, "", `#/plants/${plantId}`);
  setViewportMatches(false);
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Edit Plant" }));
  const dialog = screen.getByRole("dialog", { name: "Edit Plant" });
  expectFormSection("Origin");
  await user.selectOptions(
    within(dialog).getByLabelText("Collection-entry date precision"),
    "day",
  );
  await user.type(within(dialog).getByLabelText("Year"), "2024");
  async function openGroup() {
    await clickAppLink(user, "#/plants?action=create&kind=group");
  }
  await openGroup();
  await answerDiscard(user, "keep");
  expect(
    screen.queryByRole("dialog", { name: /^Discard unsaved/ }),
  ).not.toBeInTheDocument();
  expect(within(dialog).getByLabelText("Year")).toHaveValue(2024);

  await openGroup();
  await answerDiscard(user, "discard");
  await screen.findByRole("heading", { name: "Record Plant group" });
  expect(
    screen.queryByRole("dialog", { name: /^Discard unsaved/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("dialog", { name: "Edit Plant" }),
  ).not.toBeInTheDocument();
  expectFormSection("Origin");
  expect(screen.getByLabelText("Collection-entry date precision")).toHaveValue(
    "",
  );
});

test("switching direct Plant edit URLs replaces the previous record's date draft", async () => {
  const secondId = `${plantId.slice(0, -1)}2`;
  mockApi(
    plantHandler(
      [
        plant({ collection_entry_date: null }),
        plant({
          id: secondId,
          label: "Second plant",
          collection_entry_date: { precision: "year", year: 2019 },
        }),
      ],
      [],
    ),
  );
  window.history.replaceState(null, "", `#/plants/${plantId}?tab=edit`);
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByLabelText("Label")).toHaveValue("Avocado #1");
  expectFormSection("Origin");
  await user.selectOptions(
    screen.getByLabelText("Collection-entry date precision"),
    "month",
  );
  await user.type(screen.getByLabelText("Year"), "2024");

  act(() => {
    window.location.hash = `#/plants/${secondId}?tab=edit`;
  });
  await answerDiscard(user, "discard");
  await waitFor(() => {
    expect(screen.getByLabelText("Label")).toHaveValue("Second plant");
  });
  expectFormSection("Origin");
  expect(screen.getByLabelText("Collection-entry date precision")).toHaveValue(
    "year",
  );
  expect(screen.getByLabelText("Year")).toHaveValue(2019);
  expect(screen.queryByLabelText("Month")).not.toBeInTheDocument();
});

test("UI-POLISH-008: Plant Actions menu puts Delete last after separator and ?tab=journal opens Activity with replaceState", async () => {
  mockApi(plantHandler([plant()], []));
  window.history.replaceState(null, "", `#/plants/${plantId}?tab=journal`);
  const user = userEvent.setup();
  render(<App />);
  expect(
    await screen.findByRole("heading", { name: "Avocado #1" }),
  ).toBeVisible();
  expect(activityTab()).toHaveAttribute("aria-selected", "true");
  expect(document.querySelector(".record-header")).toBeInTheDocument();
  expect(
    document.querySelector(".record-header--collapsed"),
  ).not.toBeInTheDocument();
  expect(document.querySelector(".record-stats")).not.toBeInTheDocument();

  const pushSpy = vi.spyOn(window.history, "pushState");
  const replaceSpy = vi.spyOn(window.history, "replaceState");
  await user.click(
    within(screen.getByRole("tablist", { name: "Sections" })).getByRole("tab", {
      name: "Overview",
    }),
  );
  expect(pushSpy).not.toHaveBeenCalled();
  expect(replaceSpy).toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Actions" }));
  const items = screen.getAllByRole("menuitem");
  expect(items[items.length - 1]).toHaveTextContent("Delete permanently");
  expect(screen.getByRole("separator")).toBeInTheDocument();
});

test("creation switches ask once about an incomplete date and reset it on confirmation", async () => {
  mockApi(plantHandler([], []));
  const plantUrl = `#/plants?action=create&kind=plant&identity=${identityId}`;
  window.history.replaceState(null, "", plantUrl);
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { name: "Record Plant" });

  async function enterDraft() {
    expectFormSection("Origin");
    await user.selectOptions(
      screen.getByLabelText("Collection-entry date precision"),
      "month",
    );
    await user.type(screen.getByLabelText("Year"), "2024");
  }

  await enterDraft();
  const equivalentUrl = `#/plants?kind=plant&identity=${identityId}&action=create`;
  await navigateHistory("hashchange", () => {
    window.history.pushState(null, "", equivalentUrl);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Year")).toHaveValue(2024);
  await clickAppLink(user, "#/plants?action=create&kind=group");
  await answerDiscard(user, "keep");
  expect(window.location.hash).toBe(equivalentUrl);
  expect(screen.getByLabelText("Year")).toHaveValue(2024);

  await clickAppLink(user, "#/plants?action=create&kind=group");
  await answerDiscard(user, "discard");
  await screen.findByRole("heading", { name: "Record Plant group" });
  expect(screen.getByLabelText("Quantity kind")).toBeInTheDocument();
  expectFormSection("Origin");
  expect(screen.getByLabelText("Collection-entry date precision")).toHaveValue(
    "",
  );

  // An identity-only change within the same creation kind also resets the date.
  await user.selectOptions(
    screen.getByLabelText("Collection-entry date precision"),
    "month",
  );
  await user.type(screen.getByLabelText("Year"), "2025");
  act(() => {
    window.history.pushState(
      null,
      "",
      `#/plants?action=create&kind=group&identity=${identityId}`,
    );
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await answerDiscard(user, "discard");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(
    screen.getByRole("combobox", { name: "Botanical identity" }),
  ).toHaveValue(identities[0].scientific_name);
  expectFormSection("Origin");
  expect(screen.getByLabelText("Collection-entry date precision")).toHaveValue(
    "",
  );
  expect(screen.queryByLabelText("Year")).not.toBeInTheDocument();
});

test.each(["plant", "group"])(
  "Cancel on a %s with an incomplete creation date asks once and returns to Plants",
  async (kind) => {
    mockApi(plantHandler([], []));
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: "Today" });
    await clickAppLink(
      user,
      kind === "plant"
        ? "#/plants?action=create&kind=plant"
        : "#/plants?action=create&kind=group",
    );
    await screen.findByRole("heading", {
      name: kind === "plant" ? "Record Plant" : "Record Plant group",
    });
    expectFormSection("Origin");
    await user.selectOptions(
      screen.getByLabelText("Collection-entry date precision"),
      "day",
    );
    await user.type(screen.getByLabelText("Year"), "2024");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await answerDiscard(user, "keep");
    expect(screen.getByLabelText("Year")).toHaveValue(2024);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await answerDiscard(user, "discard");
    await waitFor(() => {
      expect(window.location.hash).toBe("#/plants");
    });
    expect(screen.queryByLabelText("Year")).not.toBeInTheDocument();
  },
);

test("canceling browser Back from a partial date preserves the parent history entry", async () => {
  mockApi(plantHandler([], []));
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", { name: "Today" });
  await clickAppLink(user, "#/plants?action=create&kind=plant");
  await screen.findByRole("heading", { name: "Record Plant" });
  expectFormSection("Origin");
  await user.selectOptions(
    screen.getByLabelText("Collection-entry date precision"),
    "month",
  );
  await user.type(screen.getByLabelText("Year"), "2024");
  window.history.back();
  await answerDiscard(user, "keep");
  await waitFor(() => {
    expect(window.location.hash).toBe("#/plants?action=create&kind=plant");
  });
  expect(screen.getByLabelText("Year")).toHaveValue(2024);
  window.history.back();
  await answerDiscard(user, "discard");
  await waitFor(() => {
    expect(window.location.hash).toBe("#/plants");
  });
});

test("editing a Journal entry with an unknown date treats a half-typed date as unsaved", async () => {
  const events = [journalEvent("observation", { notes: "Undated note." })];
  mockApi(
    plantHandler([plant()], [], (path) =>
      path === `/api/v1/plants/${plantId}/events` ? json(events) : undefined,
    ),
  );
  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();
  await user.click(activityTab());
  await screen.findByText("Undated note.");
  await user.click(screen.getByRole("button", { name: "Edit" }));
  // The stored unknown date opens as Date unknown; closing untouched asks nothing.
  expect(screen.getByRole("radio", { name: "Date unknown" })).toBeChecked();
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("dialog", { name: "Discard unsaved Journal changes?" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Edit" }));
  await user.click(screen.getByRole("radio", { name: "Another date" }));
  await user.type(screen.getByLabelText("Year"), "2025");
  await user.keyboard("{Escape}");
  expect(
    screen.getByRole("dialog", { name: "Discard unsaved Journal changes?" }),
  ).toBeInTheDocument();
});

test("Add journal entry is one-shot across tab switches and status-change remounts, and reopens on repeat clicks", async () => {
  let currentPlant = plant();
  const events: ReturnType<typeof journalEvent>[] = [];
  mockApi(
    plantHandler([currentPlant], [], (path, init) => {
      if (path === `/api/v1/plants/${plantId}` && !init?.method) {
        return json(currentPlant);
      }
      if (path === `/api/v1/plants/${plantId}/events` && !init?.method) {
        return json(events);
      }
      if (
        path === `/api/v1/plants/${plantId}/events` &&
        init?.method === "POST"
      ) {
        const created = journalEvent("loss", { notes: "Frost damage" });
        events.push(created);
        currentPlant = plant({
          lifecycle: "lost",
          updated_at: "2026-12-13T21:30:00Z",
        });
        return json(created, 201);
      }
      return undefined;
    }),
  );

  const user = await openPlants();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Avocado #1/,
    }),
  );
  await assertDedicatedDetails();

  // First click opens the create dialog in one click.
  await user.click(screen.getByRole("button", { name: "Add journal entry" }));
  expect(
    await screen.findByRole("dialog", { name: "Add entry" }),
  ).toBeVisible();

  // Close, switch to Overview and back to Activity -> dialog must stay closed.
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("dialog", { name: "Add entry" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Overview" }));
  await user.click(activityTab());
  expect(
    screen.queryByRole("dialog", { name: "Add entry" }),
  ).not.toBeInTheDocument();

  // Repeat click still opens it.
  await user.click(screen.getByRole("button", { name: "Add journal entry" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Add entry",
  });
  // Save a status-change entry (changes updated_at, remounting EventJournal) -> must NOT reopen.
  await user.selectOptions(within(dialog).getByLabelText("Entry type"), "loss");
  await user.type(within(dialog).getByLabelText("Notes"), "Frost damage");
  await user.click(within(dialog).getByRole("button", { name: "Add entry" }));
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Add entry" }),
    ).not.toBeInTheDocument();
  });

  // Clicking Add journal entry again still opens it.
  await user.click(screen.getByRole("button", { name: "Add journal entry" }));
  expect(
    await screen.findByRole("dialog", { name: "Add entry" }),
  ).toBeVisible();
});

test.each([
  ["plants", "Plant not found", "This plant no longer exists or was deleted."],
  [
    "plant-groups",
    "Plant group not found",
    "This plant group no longer exists or was deleted.",
  ],
] as const)(
  "a deleted record's address (#/%s/<id>, e.g. its QR label) shows its not-found page (UX-30)",
  async (route, title, message) => {
    window.location.hash = `#/${route}/01900000-0000-7000-8000-000000009999`;
    mockApi(plantHandler([plant()], [group()]));
    render(<App />);
    expect(
      await screen.findByRole(
        "heading",
        { level: 1, name: title },
        { timeout: 10_000 },
      ),
    ).toBeVisible();
    expect(screen.getByText(message)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Back to Plants" }),
    ).toHaveAttribute("href", "#/plants");
    expect(
      screen.getByRole("link", { name: "Search the collection" }),
    ).toHaveAttribute(
      "href",
      `#/dashboard?kind=${route === "plants" ? "plant" : "plant_group"}`,
    );
  },
);
