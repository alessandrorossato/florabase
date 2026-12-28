import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  AuthContext,
  type AuthContextValue,
  type AuthState,
} from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { IdentityNativeRange } from "./IdentityNativeRange";
import { getNativeSelection } from "../native-ranges/api";
import { loadGeometry, type Geometry } from "../native-ranges/geometry";
import { getWcvpKewData } from "../botanical-profiles/enrichment-api";

const territoryLayerCalls = vi.hoisted(() => [] as { wheelZoom?: boolean }[]);

vi.mock("../native-ranges/api", () => ({
  getNativeSelection: vi.fn(),
}));
vi.mock("../native-ranges/geometry", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../native-ranges/geometry")>();
  return {
    ...actual,
    loadGeometry: vi.fn(),
  };
});
vi.mock("../botanical-profiles/enrichment-api", () => ({
  getWcvpKewData: vi.fn(),
}));
vi.mock("../maps/TerritoryLayer", () => ({
  TerritoryLayer: (props: {
    wheelZoom?: boolean;
    children: (unitsPerPixel: number) => React.ReactNode;
  }) => {
    territoryLayerCalls.push({ wheelZoom: props.wheelZoom });
    return (
      <div
        className="territory-map"
        role="region"
        aria-label="native-range map"
      >
        {props.children(1)}
      </div>
    );
  },
}));

const geometry: Geometry = {
  source: "test",
  version: "1",
  license: "public-domain",
  scale: "1:50m",
  world: 100,
  units: {
    IT: "M0,0 L10,0 L10,10 L0,10 Z",
    GR: "M20,0 L30,0 L30,10 L20,10 Z",
    ES: "M40,0 L50,0 L50,10 L40,10 Z",
    AT: "M60,0 L70,0 L70,10 L60,10 Z",
  },
  frames: {
    IT: [0, 0, 10, 10],
    GR: [20, 0, 30, 10],
    ES: [40, 0, 50, 10],
    AT: [60, 0, 70, 10],
  },
  regions: {},
};

let auth: AuthContextValue;
let authState: AuthState;

beforeEach(async () => {
  const acquired = await acquireTestAuth({ csrfToken: "csrf" });
  auth = acquired.auth;
  authState = acquired.auth.state;
  territoryLayerCalls.length = 0;
  vi.mocked(loadGeometry).mockResolvedValue(geometry);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("MAPS-IDENTITY-001 native range enables wheel zoom, unifies lists in one panel, and drops redundant chrome", async () => {
  vi.mocked(getNativeSelection).mockResolvedValue({
    identity: {
      id: "id-1",
      scientific_name: "Aloe vera",
      display_label: "Aloe vera",
      common_name: null,
      representation: "living",
      native_range_count: 3,
      matches_filters: true,
    },
    territories: [
      { id: "t-it", source_code: "IT", name: "Italy", identity_count: 1 },
      { id: "t-gr", source_code: "GR", name: "Greece", identity_count: 1 },
    ],
    ranges: [
      {
        id: "r-it",
        name: "Italy",
        display_path: "World › Europe › Italy",
        place_kind: "canonical",
        source_code: "IT",
        source_code_type: "iso_3166_1_alpha_2",
      },
      {
        id: "r-gr",
        name: "Greece",
        display_path: "World › Europe › Greece",
        place_kind: "canonical",
        source_code: "GR",
        source_code_type: "iso_3166_1_alpha_2",
      },
      {
        id: "r-med",
        name: "Mediterranean Basin",
        display_path: "World › Europe › Mediterranean Basin",
        place_kind: "custom",
        source_code: null,
        source_code_type: null,
      },
    ],
    total: 3,
    offset: 0,
    limit: 50,
  } as never);

  vi.mocked(getWcvpKewData).mockResolvedValue({
    available: true,
    source: {
      provider: "kew_wcvp",
      version: "16",
      archive_url: "https://example.org",
      checksum: "a".repeat(64),
      license: "https://creativecommons.org/licenses/by/3.0/",
      citation: "Govaerts R (ed.). 2026.",
      retrieved_at: "2026-06-04T00:00:00Z",
      coverage: "complete",
    },
    taxon_name: "Aloe vera",
    synonyms: [],
    introduced_countries: [
      {
        geographic_place_id: "p-at",
        geographic_place_name: "Austria",
        geographic_place_path: "World › Europe › Austria",
        source_code: "AT",
        coverage: "whole",
        source_areas: [],
      },
      {
        geographic_place_id: "p-es",
        geographic_place_name: "Spain",
        geographic_place_path: "World › Europe › Spain",
        source_code: "ES",
        coverage: "part",
        source_areas: ["Canary Is."],
      },
    ],
    unplaced_introduced_areas: [{ code: "YUG", name: "Yugoslavia" }],
  } as never);

  const user = userEvent.setup();
  const { container } = render(
    <AuthContext.Provider value={{ ...auth, state: authState }}>
      <IdentityNativeRange id="id-1" />
    </AuthContext.Provider>,
  );

  // Side panel has grouped Native and Introduced (Kew) counts.
  expect(
    await screen.findByRole("heading", { name: "Native (2)" }),
  ).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "Introduced (Kew) (2)" }),
  ).toBeVisible();

  // Wheel zoom is enabled on the identity Native range map.
  expect(territoryLayerCalls.some((call) => call.wheelZoom === true)).toBe(
    true,
  );

  // Redundant chrome is gone, and no nested scroll list exists.
  expect(screen.queryByText("Current botanical identity")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Species" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Recorded areas" })).toBeNull();
  expect(container.querySelector(".map-panel-list--scroll")).toBeNull();

  // All information is preserved inside the side panel.
  const panel = screen.getByRole("complementary", { name: "Inspector" });
  expect(within(panel).getByText("(Canary Is.)")).toBeVisible();
  expect(
    within(panel).getByText("World › Europe › Mediterranean Basin"),
  ).toBeVisible();
  expect(
    within(panel).getByText(/Also listed by Kew.*Yugoslavia/),
  ).toBeVisible();
  expect(
    within(panel).getByText(/Royal Botanic Gardens, Kew \(WCVP v16/),
  ).toBeVisible();

  // Choosing a country in the panel selects it and shows the selected chip.
  const spainRow = within(panel).getByRole("button", { name: /Spain/ });
  await user.click(spainRow);
  expect(spainRow).toHaveAttribute("aria-pressed", "true");
  expect(
    within(panel).getByRole("button", { name: "Remove Spain" }),
  ).toBeVisible();

  // Filtering by partial area narrows the list.
  const search = within(panel).getByRole("searchbox", {
    name: "Find a territory",
  });
  await user.type(search, "Canary");
  expect(within(panel).getByRole("button", { name: /^Spain/ })).toBeVisible();
  expect(within(panel).queryByRole("button", { name: /Austria/ })).toBeNull();
});

const italyRange = {
  identity: {
    id: "id-1",
    scientific_name: "Aloe vera",
    display_label: "Aloe vera",
    common_name: null,
    representation: "living",
    native_range_count: 1,
    matches_filters: true,
  },
  territories: [
    { id: "t-it", source_code: "IT", name: "Italy", identity_count: 1 },
  ],
  ranges: [
    {
      id: "r-it",
      name: "Italy",
      display_path: "World › Europe › Italy",
      place_kind: "canonical",
      source_code: "IT",
      source_code_type: "iso_3166_1_alpha_2",
    },
  ],
  total: 1,
  offset: 0,
  limit: 50,
};

test("the recorded countries stay listed when the map boundaries cannot load", async () => {
  vi.mocked(loadGeometry).mockRejectedValue(new Error("offline"));
  vi.mocked(getNativeSelection).mockResolvedValue(italyRange as never);
  vi.mocked(getWcvpKewData).mockResolvedValue({ available: false });
  render(
    <AuthContext.Provider value={{ ...auth, state: authState }}>
      <IdentityNativeRange id="id-1" />
    </AuthContext.Provider>,
  );
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Native (1)" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Italy" })).toBeVisible();
});

test.each([
  { total: 2, shown: false },
  { total: 3, shown: true },
])(
  "the partial-list notice appears only when an area is missing from the panel ($total recorded)",
  async ({ total, shown }) => {
    vi.mocked(getNativeSelection).mockResolvedValue({
      ...italyRange,
      territories: [
        ...italyRange.territories,
        { id: "t-gr", source_code: "GR", name: "Greece", identity_count: 1 },
      ],
      total,
    } as never);
    vi.mocked(getWcvpKewData).mockResolvedValue({ available: false });
    render(
      <AuthContext.Provider value={{ ...auth, state: authState }}>
        <IdentityNativeRange id="id-1" />
      </AuthContext.Provider>,
    );
    expect(await screen.findByRole("button", { name: "Greece" })).toBeVisible();
    expect(screen.queryAllByText(/^Showing 1 of/)).toHaveLength(shown ? 1 : 0);
  },
);
