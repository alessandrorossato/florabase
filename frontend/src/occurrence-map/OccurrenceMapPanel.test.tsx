import {
  cleanup,
  render as rtlRender,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthRequestLockedError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";

import type { ExternalTaxonLinkResponse } from "../botanical-identities/api";
import type { OccurrenceDensityGrid } from "./api";

type OccurrenceMapSummary = NonNullable<OccurrenceDensityGrid["summary"]>;
import { OccurrenceMapPanel } from "./OccurrenceMapPanel";

vi.mock("./OccurrenceDensityMap", () => ({
  OccurrenceDensityMap: ({ identityId }: { identityId: string }) => (
    <div aria-label="Interactive GBIF occurrence-record density map">
      Density map for {identityId}
    </div>
  ),
}));

const identityId = "01900000-0000-7000-8000-000000000099";
const link: ExternalTaxonLinkResponse = {
  provider: "gbif",
  provider_display_name: "GBIF",
  external_id: "Q2M4",
  provider_url: "https://www.gbif.org/species/Q2M4",
  scientific_name: "Calopteryx splendens",
  canonical_name: "Calopteryx splendens",
  authorship: "(Harris, 1780)",
  rank: "SPECIES",
  taxonomic_status: "ACCEPTED",
  accepted_external_id: null,
  accepted_name: null,
  kingdom: "Animalia",
  phylum: "Arthropoda",
  class_name: "Insecta",
  order_name: "Odonata",
  family: "Calopterygidae",
  genus: "Calopteryx",
  linked_at: "2026-09-12T08:00:00Z",
  last_refreshed_at: "2026-09-12T08:00:00Z",
  last_refresh_attempt_at: "2026-09-12T08:00:00Z",
  refresh_error: null,
  stale: false,
  identity_scientific_name: "Name",
  needs_review: false,
};

function summary(
  overrides: Partial<OccurrenceMapSummary> = {},
): OccurrenceMapSummary {
  return {
    source: "GBIF occurrence records",
    provider: "gbif",
    external_taxon_id: "Q2M4",
    taxon_scientific_name: "Calopteryx splendens",
    taxon_provider_url: "https://www.gbif.org/species/Q2M4",
    checklist_key: "7ddf754f-d193-4cc9-b351-99906754a03b",
    checklist_name: "Catalogue of Life eXtended Release",
    total_matching_records: 20,
    eligible_mapped_records: 17,
    retrieved_at: "2026-09-12T10:00:00Z",
    quality_policy: {
      occurrence_status: "PRESENT",
      has_coordinate: true,
      has_geospatial_issue: false,
    },
    binning: "Regional square density grid",
    attribution: "GBIF.org and the contributing data publishers",
    provider_url: "https://www.gbif.org",
    licensing_url: "https://www.gbif.org/terms",
    ...overrides,
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let auth: AuthContextValue;
beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
});
function render(ui: ReactElement, value: AuthContextValue = auth) {
  const result = rtlRender(
    <AuthContext.Provider value={value}>{ui}</AuthContext.Provider>,
  );
  return {
    ...result,
    rerender: (next: ReactElement, nextValue: AuthContextValue = auth) => {
      result.rerender(
        <AuthContext.Provider value={nextValue}>{next}</AuthContext.Provider>,
      );
    },
  };
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const buckets = [
  { level: 1, min_count: 1, max_count: 5 },
  { level: 2, min_count: 6, max_count: 25 },
  { level: 3, min_count: 26, max_count: 100 },
  { level: 4, min_count: 101, max_count: 500 },
  { level: 5, min_count: 501, max_count: null },
];
const empty = (online = true) => ({
  online_sources_enabled: online,
  summary: null,
  grid: null,
  stale: false,
  refresh_error: null,
});
const saved = (overrides: Record<string, unknown> = {}) => ({
  online_sources_enabled: true,
  summary: summary(),
  grid: {
    projection: "EPSG:3857",
    resolution: 512,
    cell_count: 2,
    bounds: [-15.3, 11.9, -14.6, 12.7],
    buckets,
    cells: { "1": [141841], "2": [141842], "3": [], "4": [], "5": [] },
  },
  fetched_at: "2026-09-12T10:00:00Z",
  last_refresh_attempt_at: "2026-09-12T10:00:00Z",
  stale: false,
  refresh_error: null,
  ...overrides,
});
const mapLabel = "Interactive GBIF occurrence-record density map";

test("no saved grid performs only a local read, then explicit Load saves and draws it", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json(empty()))
    .mockResolvedValueOnce(json(saved()));
  const user = userEvent.setup();
  render(<OccurrenceMapPanel identityId={identityId} link={link} />);
  expect(
    await screen.findByText(/No distribution grid is saved yet/),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Load from GBIF" }));
  expect(await screen.findByLabelText(mapLabel)).toBeVisible();
  expect(fetch.mock.calls[0][0]).toMatch(/occurrence-map\/grid$/);
  expect(fetch.mock.calls[0][1]).not.toMatchObject({ method: "POST" });
  expect(fetch.mock.calls[1][0]).toMatch(/occurrence-map\/grid$/);
  expect(fetch.mock.calls[1][1]).toMatchObject({ method: "POST" });
  const legend = screen.getByRole("group", {
    name: "Occurrence density legend (occurrences per ~55 km cell)",
  });
  expect(legend).toHaveTextContent("1–5 occurrences");
  expect(legend).toHaveTextContent("501+ occurrences");
  expect(legend.querySelectorAll("li")).toHaveLength(5);
  await user.click(screen.getByText("Data details", { selector: "summary" }));
  expect(screen.getByText(/excludes occurrences GBIF flags/)).toBeVisible();
  expect(screen.getByText(/do not share one blanket licence/)).toBeVisible();
});
test("saved and stale grids restore locally across remount without a provider request", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => Promise.resolve(json(saved({ stale: true }))));
  const view = render(
    <OccurrenceMapPanel identityId={identityId} link={link} />,
  );
  expect(await screen.findByLabelText(mapLabel)).toBeVisible();
  expect(screen.getByText(/potentially outdated/)).toBeVisible();
  view.unmount();
  render(<OccurrenceMapPanel identityId={identityId} link={link} />);
  await screen.findByLabelText(mapLabel);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(
    true,
  );
});
test("failed refresh keeps the saved grid; clearing asks for confirmation first", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json(saved()))
    .mockResolvedValueOnce(
      json(saved({ refresh_error: "provider_rate_limited" })),
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const user = userEvent.setup();
  render(<OccurrenceMapPanel identityId={identityId} link={link} />);
  await user.click(
    await screen.findByRole("button", { name: "Refresh from GBIF" }),
  );
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("limiting requests");
  expect(alert).toHaveTextContent("previously saved grid is still shown");
  expect(screen.getByLabelText(mapLabel)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Clear saved grid" }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("Clear saved distribution grid?");
  expect(fetch).toHaveBeenCalledTimes(2);
  await user.click(
    within(dialog).getByRole("button", { name: "Clear saved grid" }),
  );
  expect(
    await screen.findByRole("button", { name: "Load from GBIF" }),
  ).toBeVisible();
  expect(fetch.mock.calls[2][1]).toMatchObject({ method: "DELETE" });
});
test("Online sources off: saved grid still renders, refresh is disabled and links to Data sources", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json(saved({ online_sources_enabled: false })));
  render(<OccurrenceMapPanel identityId={identityId} link={link} />);
  expect(await screen.findByLabelText(mapLabel)).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Refresh from GBIF" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Clear saved grid" }),
  ).toBeEnabled();
  expect(
    screen.getByRole("link", { name: "Settings → Data sources" }),
  ).toHaveAttribute("href", "#/data-sources");
  expect(fetch).toHaveBeenCalledTimes(1);
});
test("Online sources off without a grid explains why GBIF is not contacted", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json(empty(false)));
  render(<OccurrenceMapPanel identityId={identityId} link={link} />);
  expect(
    await screen.findByText(/Florabase will not contact GBIF/),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Load from GBIF" })).toBeDisabled();
  expect(
    screen.getByRole("link", { name: "Settings → Data sources" }),
  ).toHaveAttribute("href", "#/data-sources");
  expect(fetch).toHaveBeenCalledTimes(1);
});
test("a refresh refused because Online sources were switched off shows the off state", async () => {
  vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json(empty()))
    .mockResolvedValueOnce(
      json(
        { detail: { code: "online_sources_disabled", message: "off" } },
        409,
      ),
    );
  const user = userEvent.setup();
  render(<OccurrenceMapPanel identityId={identityId} link={link} />);
  await user.click(
    await screen.findByRole("button", { name: "Load from GBIF" }),
  );
  expect(
    await screen.findByText(/Florabase will not contact GBIF/),
  ).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});
test("non-owners see the saved state without GBIF controls", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(json(empty()));
  const state = auth.state as Extract<
    AuthContextValue["state"],
    { status: "authenticated" }
  >;
  const viewer: AuthContextValue = {
    ...auth,
    state: { ...state, session: { ...state.session, owner: false } },
  };
  render(<OccurrenceMapPanel identityId={identityId} link={link} />, viewer);
  expect(
    await screen.findByText(/Only the collection owner can load it/),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Load from GBIF" })).toBeNull();
});
test("no link makes no read; zero records and provider failure remain distinct", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      json(
        saved({
          summary: summary({ eligible_mapped_records: 0 }),
          grid: {
            projection: "EPSG:3857",
            resolution: 512,
            cell_count: 0,
            bounds: null,
            buckets,
            cells: { "1": [], "2": [], "3": [], "4": [], "5": [] },
          },
        }),
      ),
    )
    .mockResolvedValueOnce(json(empty()))
    .mockResolvedValueOnce(
      json({ detail: { code: "provider_unavailable" } }, 503),
    );
  const user = userEvent.setup();
  const view = render(
    <OccurrenceMapPanel identityId={identityId} link={null} />,
  );
  expect(fetch).not.toHaveBeenCalled();
  view.unmount();
  const zero = render(
    <OccurrenceMapPanel identityId={identityId} link={link} />,
  );
  expect(await screen.findByText("No mapped occurrences")).toBeVisible();
  expect(screen.getByText(/^Checked /)).toBeVisible();
  zero.unmount();
  render(<OccurrenceMapPanel identityId={identityId} link={link} />);
  await user.click(
    await screen.findByRole("button", { name: "Load from GBIF" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "temporarily unavailable",
  );
});

test("keeps density map mounted cleanly while reauthentication is locked without issuing protected reads", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json(saved()));
  const view = render(
    <OccurrenceMapPanel identityId={identityId} link={link} />,
  );
  expect(
    await screen.findByLabelText(
      "Interactive GBIF occurrence-record density map",
    ),
  ).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(1);

  const lockedAuth: AuthContextValue = {
    ...auth,
    state: {
      status: "unauthenticated",
      retainedIdentity: {
        user_id: "owner",
        login_name: "alice",
        display_name: "Alice",
      },
    } as unknown as AuthContextValue["state"],
  };
  view.rerender(
    <OccurrenceMapPanel identityId={identityId} link={link} />,
    lockedAuth,
  );
  expect(
    screen.getByLabelText("Interactive GBIF occurrence-record density map"),
  ).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(1);

  const unlockedAuth: AuthContextValue = {
    ...auth,
    state: {
      ...(auth.state as Extract<
        AuthContextValue["state"],
        { status: "authenticated" }
      >),
      csrfToken: "csrf-2",
    },
  };
  view.rerender(
    <OccurrenceMapPanel identityId={identityId} link={link} />,
    unlockedAuth,
  );
  expect(
    await screen.findByLabelText(
      "Interactive GBIF occurrence-record density map",
    ),
  ).toBeVisible();
});

test.each([
  [1024, 28],
  [512, 55],
  [256, 110],
])(
  "a saved grid of %i describes its own cell size, %i km",
  async (resolution, km) => {
    const base = saved();
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      json({ ...base, grid: { ...base.grid, resolution } }),
    );
    render(<OccurrenceMapPanel identityId={identityId} link={link} />);
    expect(
      await screen.findByRole("group", {
        name: `Occurrence density legend (occurrences per ~${String(km)} km cell)`,
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        new RegExp(`generalized from cells of about ${String(km)} km\\.`),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        new RegExp(`about ${String(km)} km at 45° latitude\\) in five`),
      ),
    ).toBeInTheDocument();
  },
);
test("finer data hint is shown as a quiet hint only for owners when online sources are enabled", async () => {
  const hintText =
    "Finer data is available. Refresh from GBIF to fill the gaps.";

  // Owner + online + finer_data_available: true -> shown as a hint, not an alert.
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    json(saved({ finer_data_available: true, online_sources_enabled: true })),
  );
  const ownerView = render(
    <OccurrenceMapPanel identityId={identityId} link={link} />,
  );
  expect(await screen.findByText(hintText)).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
  ownerView.unmount();

  // Owner + online + finer_data_available: false -> hidden.
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    json(saved({ finer_data_available: false, online_sources_enabled: true })),
  );
  const upToDateView = render(
    <OccurrenceMapPanel identityId={identityId} link={link} />,
  );
  expect(await screen.findByLabelText(mapLabel)).toBeVisible();
  expect(screen.queryByText(hintText)).toBeNull();
  upToDateView.unmount();

  // Owner + online sources off -> hidden even when finer_data_available is true.
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    json(saved({ finer_data_available: true, online_sources_enabled: false })),
  );
  const offlineView = render(
    <OccurrenceMapPanel identityId={identityId} link={link} />,
  );
  expect(await screen.findByLabelText(mapLabel)).toBeVisible();
  expect(screen.queryByText(hintText)).toBeNull();
  offlineView.unmount();

  // Non-owner + online -> hidden even when finer_data_available is true.
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    json(saved({ finer_data_available: true, online_sources_enabled: true })),
  );
  const state = auth.state as Extract<
    AuthContextValue["state"],
    { status: "authenticated" }
  >;
  const viewer: AuthContextValue = {
    ...auth,
    state: { ...state, session: { ...state.session, owner: false } },
  };
  render(<OccurrenceMapPanel identityId={identityId} link={link} />, viewer);
  expect(await screen.findByLabelText(mapLabel)).toBeVisible();
  expect(screen.queryByText(hintText)).toBeNull();
});

test("treats AuthRequestLockedError during evidence check as cancellation without showing false error", async () => {
  vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
    new AuthRequestLockedError(),
  );
  render(<OccurrenceMapPanel identityId={identityId} link={link} />);
  await Promise.resolve();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("logout-failed retains mounted occurrence density map and suspends protected reads until restored", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json(saved()));
  const view = render(
    <OccurrenceMapPanel identityId={identityId} link={link} />,
  );
  expect(
    await screen.findByLabelText(
      "Interactive GBIF occurrence-record density map",
    ),
  ).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(1);

  const logoutFailedAuth: AuthContextValue = {
    ...auth,
    state: {
      status: "logout-failed",
      session: {
        user_id: "owner",
        login_name: "alice",
        display_name: "Alice",
        owner: true,
        canonical_origin: "http://localhost:15174",
        demo_readonly: false,
      },
      csrfToken: "stale-csrf",
      message: "Sign out failed.",
    },
  };
  view.rerender(
    <OccurrenceMapPanel identityId={identityId} link={link} />,
    logoutFailedAuth,
  );
  await Promise.resolve();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(
    screen.getByLabelText("Interactive GBIF occurrence-record density map"),
  ).toBeVisible();
});
