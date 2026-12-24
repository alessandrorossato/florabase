import { answerDiscard, clickOutside } from "../test/discard";
import { expectInvalidField } from "../components/form/formTestHelpers";
import { pickReference } from "../test/referencePicker";
import { useState, type ComponentProps } from "react";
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
import type { GeographicPlaceResponse } from "../geographic-places/api";
import { acquireTestAuth } from "../test/auth";
import { ProvenanceSiteManager } from "./ProvenanceSiteManager";
import type { ProvenanceSiteResponse } from "./api";
import type { MapPoint } from "../provenance-map/ProvenanceMap";

let auth: AuthContextValue;
/** The page around the manager owns the create button and the phone's pane. */
function Page(props: ComponentProps<typeof ProvenanceSiteManager>) {
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState(props.mode);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setCreating(true);
        }}
      >
        New provenance site
      </button>
      <ProvenanceSiteManager
        {...props}
        mode={mode}
        onModeChange={setMode}
        startCreating={creating}
        onCreationStarted={() => {
          setCreating(false);
        }}
      />
    </>
  );
}
function siteManagerElement(
  props: ComponentProps<typeof ProvenanceSiteManager>,
) {
  return (
    <AuthContext.Provider value={auth}>
      <Page {...props} />
    </AuthContext.Provider>
  );
}
beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
});

vi.mock("../provenance-map/ProvenanceMap", () => ({
  ProvenanceMap: ({
    sites,
    onSelect,
    selectedId,
  }: {
    selectedId: string | null;
    sites: MapPoint[];
    onSelect: (id: string) => void;
  }) => (
    <div aria-label="Geography map of stored provenance sites">
      {sites.map((site) => (
        <button
          key={site.id}
          aria-pressed={site.id === selectedId}
          type="button"
          onClick={() => {
            onSelect(site.id);
          }}
        >
          Map marker {site.name}
        </button>
      ))}
    </div>
  ),
}));

vi.mock("./PointPicker", () => ({
  PointPicker: ({
    onPick,
  }: {
    onPick: (point: {
      latitude: string;
      longitude: string;
      accuracyM: number | null;
    }) => void;
  }) => (
    <button
      type="button"
      onClick={() => {
        onPick({ latitude: "38.1", longitude: "13.3", accuracyM: 5000 });
      }}
    >
      Pick on the map
    </button>
  ),
}));

const world: GeographicPlaceResponse = {
  id: "01900000-0000-7000-8000-000000000001",
  name: "World",
  parent_id: null,
  display_path: "World",
  place_kind: "canonical",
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
  source_code_type: "un_m49",
  source_code: "001",
  retired_at: null,
  created_at: "2026-09-08T00:00:00Z",
  updated_at: "2026-09-08T00:00:00Z",
};

function response(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers:
      status === 204 ? undefined : { "Content-Type": "application/json" },
  });
}

function requestPath(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.toString() : input.url;
}

function requestBody(init?: RequestInit): string {
  return typeof init?.body === "string" ? init.body : "";
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("creates, edits, and deletes a path-aware ProvenanceSite", async () => {
  let sites: ProvenanceSiteResponse[] = [];
  const requests: { path: string; init?: RequestInit }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path = requestPath(input);
    requests.push({ path, init });
    if (path === "/api/v1/provenance-sites" && init?.method === "POST") {
      const payload = JSON.parse(requestBody(init)) as Record<string, string>;
      sites = [
        {
          id: "01900000-0000-7000-8000-000000000002",
          name: payload.name,
          geographic_place_id: payload.geographic_place_id,
          geographic_place_path: "World",
          latitude: payload.latitude,
          longitude: payload.longitude,
          coordinate_accuracy_m: payload.coordinate_accuracy_m,
          notes: payload.notes,
          usage: {
            seed_lots: 0,
            plants: 0,
            plant_groups: 0,
            vegetative_lots: 0,
          },
          created_at: "2026-09-08T00:00:00Z",
          updated_at: "2026-09-08T00:00:00Z",
        },
      ];
      return Promise.resolve(response(sites[0], 201));
    }
    if (path.endsWith(sites[0]?.id ?? "missing") && init?.method === "PUT") {
      const payload = JSON.parse(requestBody(init)) as Record<string, string>;
      sites = [{ ...sites[0], name: payload.name }];
      return Promise.resolve(response(sites[0]));
    }
    if (path.endsWith(sites[0]?.id ?? "missing") && init?.method === "DELETE") {
      sites = [];
      return Promise.resolve(response(null, 204));
    }
    if (path === "/api/v1/provenance-sites")
      return Promise.resolve(response(sites));
    throw new Error(`Unexpected request: ${path}`);
  });

  const user = userEvent.setup();
  render(siteManagerElement({ places: [world], csrfToken: "csrf" }));
  await screen.findByText("No provenance sites recorded.");
  await user.click(screen.getByRole("button", { name: "New provenance site" }));
  await user.type(
    screen.getByLabelText("Provenance site name"),
    "Monte Pellegrino",
  );
  await pickReference(
    user,
    screen.getByLabelText("Geographic place"),
    world.display_path,
  );
  await user.type(
    screen.getByLabelText("Latitude (WGS84 decimal)"),
    "38.166667",
  );
  await user.type(
    screen.getByLabelText("Longitude (WGS84 decimal)"),
    "13.350000",
  );
  await user.type(
    screen.getByLabelText("Coordinate accuracy in metres"),
    "25.5",
  );
  await user.type(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "Historical label",
  );
  await user.click(
    screen.getByRole("button", { name: "Save provenance site" }),
  );
  expect(
    await screen.findByText("Monte Pellegrino was saved."),
  ).toBeInTheDocument();
  expect(screen.getAllByText("World").length).toBeGreaterThan(0);

  const post = requests.find(({ init }) => init?.method === "POST");
  expect(JSON.parse(requestBody(post?.init))).toMatchObject({
    geographic_place_id: world.id,
    latitude: "38.166667",
    longitude: "13.350000",
    coordinate_accuracy_m: "25.5",
  });
  expect(new Headers(post?.init?.headers).get("X-CSRF-Token")).toBe("csrf");

  await user.click(screen.getByRole("button", { name: "Edit" }));
  await user.clear(screen.getByLabelText("Provenance site name"));
  await user.type(
    screen.getByLabelText("Provenance site name"),
    "Monte Pellegrino ridge",
  );
  await user.click(
    screen.getByRole("button", { name: "Save provenance site" }),
  );
  expect(
    await screen.findByText("Monte Pellegrino ridge was saved."),
  ).toBeInTheDocument();
  // A click outside closes an unchanged form, and asks about a changed one.
  const edit = async () => {
    await user.click(screen.getByRole("button", { name: "Edit" }));
    return screen.getByRole("dialog", { name: "Edit provenance site" });
  };
  clickOutside(await edit());
  expect(screen.queryByRole("dialog")).toBeNull();
  const dialog = await edit();
  const name = screen.getByLabelText("Provenance site name");
  await user.type(name, " (north)");
  clickOutside(dialog);
  await answerDiscard(user, "keep");
  expect(name).toHaveValue("Monte Pellegrino ridge (north)");
  clickOutside(dialog);
  await answerDiscard(user, "discard");
  // Discarded text does not come back with the next Edit.
  clickOutside(await edit());
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByLabelText("More provenance site actions"));
  await user.click(
    screen.getByRole("button", { name: "Delete provenance site" }),
  );
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Delete provenance site",
    }),
  );
  expect(
    await screen.findByText("The provenance site was deleted."),
  ).toBeInTheDocument();
  await waitFor(() => {
    expect(
      screen.getByText("No provenance sites recorded."),
    ).toBeInTheDocument();
  });
});

test("a point picked on the map fills the typed coordinates and is saved", async () => {
  const bodies: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
    if (init?.method === "POST") bodies.push(requestBody(init));
    return Promise.resolve(response([]));
  });
  const user = userEvent.setup();
  render(siteManagerElement({ places: [world], csrfToken: "csrf" }));
  await screen.findByText("No provenance sites recorded.");
  await user.click(screen.getByRole("button", { name: "New provenance site" }));
  await user.type(screen.getByLabelText("Provenance site name"), "Ridge");
  await user.click(
    await screen.findByRole("button", { name: "Pick on the map" }),
  );
  expect(screen.getByLabelText("Latitude (WGS84 decimal)")).toHaveValue(38.1);
  await user.click(
    screen.getByRole("button", { name: "Save provenance site" }),
  );
  await waitFor(() => {
    expect(bodies).toHaveLength(1);
  });
  expect(JSON.parse(bodies[0])).toMatchObject({
    latitude: "38.1",
    longitude: "13.3",
    coordinate_accuracy_m: "5000",
  });
});

test("shows an actionable coordinate-pair validation error", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    if (
      requestPath(input) === "/api/v1/provenance-sites" &&
      init?.method === "POST"
    ) {
      return Promise.resolve(
        response(
          {
            detail: [
              {
                loc: ["body", "name"],
                msg: "Value error, Name must not contain control characters",
                type: "value_error",
              },
              {
                loc: ["body", "notes"],
                msg: "String should have at most 20000 characters",
                type: "string_too_long",
                ctx: { max_length: 20000 },
              },
            ],
          },
          422,
        ),
      );
    }
    return Promise.resolve(response([]));
  });
  const user = userEvent.setup();
  render(siteManagerElement({ places: [world], csrfToken: "csrf" }));
  await screen.findByText("No provenance sites recorded.");
  await user.click(screen.getByRole("button", { name: "New provenance site" }));
  await user.type(
    screen.getByLabelText("Provenance site name"),
    "Half coordinate",
  );
  await user.type(screen.getByLabelText("Latitude (WGS84 decimal)"), "38");
  await user.click(
    screen.getByRole("button", { name: "Save provenance site" }),
  );
  await expectInvalidField(
    screen.getByLabelText("Longitude (WGS84 decimal)"),
    "Latitude and longitude must be entered together.",
  );
  await user.clear(screen.getByLabelText("Latitude (WGS84 decimal)"));
  await user.type(screen.getByLabelText("Coordinate accuracy in metres"), "5");
  await user.click(
    screen.getByRole("button", { name: "Save provenance site" }),
  );
  await expectInvalidField(
    screen.getByLabelText("Coordinate accuracy in metres"),
    "Coordinate accuracy needs a latitude and a longitude.",
  );
  await user.clear(screen.getByLabelText("Coordinate accuracy in metres"));
  await user.click(
    screen.getByRole("button", { name: "Save provenance site" }),
  );
  await expectInvalidField(
    screen.getByLabelText("Provenance site name"),
    "Name must not contain control characters",
  );
  await expectInvalidField(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "Use at most 20000 characters.",
    { focused: false },
  );
  await user.type(screen.getByLabelText("Provenance site name"), " corrected");
  expect(screen.getByLabelText("Provenance site name")).toHaveFocus();
});

function sampleSite(
  id: string,
  name: string,
  changes: Partial<ProvenanceSiteResponse> = {},
): ProvenanceSiteResponse {
  return {
    id,
    name,
    geographic_place_id: world.id,
    geographic_place_path: "World",
    latitude: "38.1",
    longitude: "13.3",
    coordinate_accuracy_m: null,
    notes: null,
    usage: { seed_lots: 0, plants: 0, plant_groups: 0, vegetative_lots: 0 },
    created_at: "2026-09-08T00:00:00Z",
    updated_at: "2026-09-08T00:00:00Z",
    ...changes,
  };
}
const ridge = sampleSite("mapped-site", "Ridge collection", {
  usage: { seed_lots: 1, plants: 2, plant_groups: 0, vegetative_lots: 0 },
});
const valley = sampleSite("unmapped-site", "Historical valley", {
  latitude: null,
  longitude: null,
  notes: "From an old label",
});
const siteList = () => screen.getByRole("list", { name: "Provenance sites" });
const siteNames = () =>
  within(siteList())
    .queryAllByRole("button")
    .map((row) => row.querySelector(".map-panel-row__name")?.textContent);

test("the list, the map and the panel share one selection; only coordinates create markers", async () => {
  const requests: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    requests.push(requestPath(input));
    return Promise.resolve(response([ridge, valley]));
  });
  const user = userEvent.setup();
  render(siteManagerElement({ places: [world], csrfToken: "csrf" }));
  const row = await screen.findByRole("button", { name: /Historical valley/ });
  expect(row).toHaveTextContent("No coordinates recorded");
  expect(
    within(siteList()).getByRole("button", { name: /Ridge collection/ }),
  ).toHaveTextContent("3 linked items");
  expect(
    await screen.findByRole("button", { name: "Map marker Ridge collection" }),
  ).toHaveAttribute("aria-pressed", "false");
  expect(
    screen.queryByRole("button", { name: "Map marker Historical valley" }),
  ).not.toBeInTheDocument();

  await user.click(row);
  const title = screen.getByRole("heading", { name: "Historical valley" });
  await waitFor(() => {
    expect(title).toHaveFocus();
  });
  expect(screen.getByText("From an old label")).toBeInTheDocument();
  expect(screen.getByText(/so it is not on the map/)).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => {
    expect(
      within(siteList()).getByRole("button", { name: /Historical valley/ }),
    ).toHaveFocus();
  });

  await user.click(
    screen.getByRole("button", { name: "Map marker Ridge collection" }),
  );
  expect(
    screen.getByRole("button", { name: "Map marker Ridge collection" }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("38.1, 13.3")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Edit" }));
  expect(
    screen.getByRole("dialog", { name: "Edit provenance site" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("Provenance site name")).toHaveValue(
    "Ridge collection",
  );
  expect(requests).toEqual(["/api/v1/provenance-sites"]);
});

test("the number cards narrow the list and the map, and a second press shows all", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(response([ridge, valley]));
  const user = userEvent.setup();
  render(siteManagerElement({ places: [world], csrfToken: "csrf" }));
  await screen.findByRole("button", { name: /Historical valley/ });
  await screen.findByRole("button", { name: "Map marker Ridge collection" });
  const missing = screen.getByRole("button", {
    name: "Without coordinates: 1",
  });
  await user.click(missing);
  expect(missing).toHaveAttribute("aria-pressed", "true");
  expect(siteNames()).toEqual(["Historical valley"]);
  expect(
    screen.queryByRole("button", { name: /Map marker/ }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "On the map: 1" }));
  expect(siteNames()).toEqual(["Ridge collection"]);
  await user.click(screen.getByRole("button", { name: "Not used yet: 1" }));
  expect(siteNames()).toEqual(["Historical valley"]);
  await user.click(screen.getByRole("button", { name: "Not used yet: 1" }));
  expect(siteNames()).toEqual(["Ridge collection", "Historical valley"]);
  expect(
    screen.getByRole("button", { name: "Provenance sites: 2" }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("on a phone a marker brings its site in front of the map", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(response([ridge, valley]));
  const user = userEvent.setup();
  render(
    siteManagerElement({ places: [world], csrfToken: "csrf", mode: "map" }),
  );
  const pane = await screen.findByRole("button", { name: "Sites" });
  expect(pane).toHaveAttribute("aria-pressed", "false");
  await user.click(
    await screen.findByRole("button", { name: "Map marker Ridge collection" }),
  );
  expect(pane).toHaveAttribute("aria-pressed", "true");
  await waitFor(() => {
    expect(
      screen.getByRole("heading", { name: "Ridge collection" }),
    ).toHaveFocus();
  });
});

test("a failed read offers a retry and shows no numbers", async () => {
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(response({ detail: "Unavailable" }, 500))
    .mockResolvedValue(response([ridge]));
  const user = userEvent.setup();
  render(siteManagerElement({ places: [world], csrfToken: "csrf" }));
  const retry = await screen.findByRole("button", { name: "Retry sites" });
  // On a phone only one pane shows: the message must be in it.
  const workspace = retry.closest(".maps-workspace");
  expect(workspace).toHaveAttribute("data-pane", "map");
  await user.click(retry);
  expect(
    await screen.findByRole("button", { name: "Provenance sites: 1" }),
  ).toBeInTheDocument();
  expect(workspace).toHaveAttribute("data-pane", "browser");
});

test("a site that gets coordinates stays open when a card had narrowed the list", async () => {
  let sites = [ridge, valley];
  vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
    if (init?.method !== "PUT") return Promise.resolve(response(sites));
    const saved = { ...valley, latitude: "1", longitude: "2" };
    sites = [ridge, saved];
    return Promise.resolve(response(saved));
  });
  const user = userEvent.setup();
  render(siteManagerElement({ places: [world], csrfToken: "csrf" }));
  await user.click(
    await screen.findByRole("button", { name: "Without coordinates: 1" }),
  );
  await user.click(screen.getByRole("button", { name: /Historical valley/ }));
  await user.click(screen.getByRole("button", { name: "Edit" }));
  await user.type(screen.getByLabelText("Latitude (WGS84 decimal)"), "1");
  await user.type(screen.getByLabelText("Longitude (WGS84 decimal)"), "2");
  await user.click(
    screen.getByRole("button", { name: "Save provenance site" }),
  );
  await screen.findByText("Historical valley was saved.");
  expect(
    screen.getByRole("heading", { name: "Historical valley" }),
  ).toBeInTheDocument();
  expect(screen.getByText("1, 2")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Provenance sites: 2" }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Edit" })).toHaveFocus();
});

test("the page of one site shows its details and plain numbers", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
    Promise.resolve(
      response(
        requestPath(input) === "/api/v1/provenance-sites"
          ? [ridge, valley]
          : { sites: [], coordinate_less_sites: 0, total_provenance_sites: 0 },
      ),
    ),
  );
  render(
    siteManagerElement({
      places: [world],
      csrfToken: "csrf",
      initialSiteId: ridge.id,
    }),
  );
  expect(
    await screen.findByRole("heading", { name: "Ridge collection" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("group", { name: "Without coordinates: 1" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Open details" }),
  ).not.toBeInTheDocument();
});

test("shows zero accuracy and distinguishes delete conflicts from other failures", async () => {
  const site: ProvenanceSiteResponse = {
    id: "site-with-zero-accuracy",
    name: "Survey point",
    geographic_place_id: world.id,
    geographic_place_path: "World",
    latitude: "0",
    longitude: "0",
    coordinate_accuracy_m: "0",
    notes: null,
    usage: { seed_lots: 0, plants: 0, plant_groups: 0, vegetative_lots: 0 },
    created_at: "2026-09-08T00:00:00Z",
    updated_at: "2026-09-08T00:00:00Z",
  };
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path = requestPath(input);
    if (
      path === `/api/v1/provenance-sites/${site.id}` &&
      init?.method === "DELETE"
    )
      return Promise.resolve(response({ detail: "Unavailable" }, 500));
    return Promise.resolve(response([site]));
  });
  const user = userEvent.setup();
  render(siteManagerElement({ places: [world], csrfToken: "csrf" }));
  await user.click(
    within(
      await screen.findByRole("list", { name: "Provenance sites" }),
    ).getByRole("button", { name: /Survey point/ }),
  );
  expect(screen.getByText("± 0 m")).toBeInTheDocument();
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "Survey point" })).toHaveFocus();
  });
  await user.click(screen.getByLabelText("More provenance site actions"));
  await user.click(
    screen.getByRole("button", { name: "Delete provenance site" }),
  );
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Delete provenance site",
    }),
  );
  expect(
    await screen.findByText("Florabase could not delete this provenance site."),
  ).toBeInTheDocument();
  expect(
    screen.queryByText(/used by collection records/),
  ).not.toBeInTheDocument();
});

test("associated sites use exact place identity independently of matching names and search", async () => {
  const sites: ProvenanceSiteResponse[] = [
    world.id,
    "01900000-0000-7000-8000-000000000099",
  ].map((placeId, i) => ({
    id: `01900000-0000-7000-8000-00000000001${String(i)}`,
    name: `Same locality site ${String(i)}`,
    geographic_place_id: placeId,
    geographic_place_path: "World → Same locality",
    latitude: null,
    longitude: null,
    coordinate_accuracy_m: null,
    notes: null,
    usage: { seed_lots: 0, plants: 0, plant_groups: 0, vegetative_lots: 0 },
    created_at: "2026-10-24T00:00:00Z",
    updated_at: "2026-10-24T00:00:00Z",
  }));
  vi.spyOn(globalThis, "fetch").mockResolvedValue(response(sites));
  render(
    siteManagerElement({
      places: [world],
      placeId: world.id,
      csrfToken: "csrf",
      query: "Same locality",
    }),
  );
  await screen.findByRole("button", { name: /Same locality site 0/ });
  expect(
    screen.queryByRole("button", { name: /Same locality site 1/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Show all provenance sites" }),
  ).toHaveAttribute("href", "#/geography?mode=sites");
});
