import { expectHeadingOrder } from "../test/headings";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ReactElement } from "react";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { OfflineReading } from "../shell/OfflineReading";
import { acquireTestAuth } from "../test/auth";
import { DashboardOverview, DashboardScreen } from "./DashboardScreen";
import { emptyOverview, journalFixture } from "./dashboardFixtures";
import type { DashboardResponse } from "./api";
import { ApiError } from "../auth/api";
import { getRecordChoices } from "../record/choices";
import type { Activity } from "../schedule/api";
import { localDay } from "../schedule/state";

const expired = vi.fn();
let auth: AuthContextValue;
const get = vi.hoisted(() => vi.fn());
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  getDashboard: get,
}));
function mountOverview(ui = <DashboardOverview />) {
  return render(<AuthContext.Provider value={auth}>{ui}</AuthContext.Provider>);
}
function renderWithAuth(ui: ReactElement) {
  const result = render(
    <AuthContext.Provider value={auth}>{ui}</AuthContext.Provider>,
  );
  return {
    ...result,
    rerender: (next: ReactElement) => {
      result.rerender(
        <AuthContext.Provider value={auth}>{next}</AuthContext.Provider>,
      );
    },
  };
}
beforeEach(async () => {
  auth = { ...(await acquireTestAuth()).auth, sessionExpired: expired };
  vi.spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(
      new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
    ),
  );
});
const empty: DashboardResponse = {
  counts: {
    active_plants: 0,
    active_plant_groups: 0,
    active_seed_lots: 0,
    active_sowings: 0,
    botanical_identities: 0,
    events: 0,
  },
  recent_events: [],
  overview: emptyOverview,
};
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

test("empty collection preserves all operational areas and uses the local calendar day", async () => {
  get.mockResolvedValue(empty);
  mountOverview();
  expect(
    await screen.findByRole("heading", { name: "Collection snapshot" }),
  ).toBeInTheDocument();
  for (const name of ["Next work", "Recent activity"])
    expect(screen.getByRole("heading", { name })).toBeInTheDocument();
  expect(await screen.findByText(/No planned activities/)).toBeInTheDocument();
  expect(screen.getByText(/No recent activity/)).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith(
    auth.capability,
    expect.any(AbortSignal),
    localDay(),
  );
  expect(get).toHaveBeenCalledTimes(1);
  for (const name of ["Propagation", "Sourcing", "Botanical coverage"])
    expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
});

test("offline Today keeps the Record choices, disabled; the public demo has none", async () => {
  get.mockResolvedValue(empty);
  const { auth: owner, session } = await acquireTestAuth();
  auth = {
    ...owner,
    state: { status: "offline", session },
    offlineReading: owner.capability,
  };
  mountOverview(
    <OfflineReading active>
      <DashboardOverview />
    </OfflineReading>,
  );
  const choices = await screen.findByRole("list", { name: "Record choices" });
  const tiles = within(choices).getAllByRole("button");
  expect(tiles.length).toBeGreaterThan(0);
  for (const tile of tiles) expect(tile).toBeDisabled();
  expect(within(choices).queryByRole("link")).toBeNull();
  cleanup();

  auth = (await acquireTestAuth({ session: { demo_readonly: true } })).auth;
  mountOverview();
  await screen.findByRole("heading", { name: "Collection snapshot" });
  expect(screen.queryByRole("list", { name: "Record choices" })).toBeNull();
});

test("Today keeps one h1 and never skips a heading level (UX-44)", async () => {
  get.mockResolvedValue(empty);
  mountOverview(<DashboardScreen />);
  expect(
    await screen.findByRole("heading", { name: "Collection snapshot" }),
  ).toBeInTheDocument();
  expectHeadingOrder();
});

test("loading, recoverable failure and retry never manufacture zero metrics", async () => {
  let reject!: (e: Error) => void;
  get
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, no) => {
          reject = no;
        }),
    )
    .mockResolvedValueOnce(empty);
  const user = userEvent.setup();
  mountOverview();
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(
    screen.queryByRole("link", { name: "Individual Plants: 0" }),
  ).not.toBeInTheDocument();
  reject(new Error("Offline"));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not load");
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByRole("link", { name: "Individual Plants: 0" }),
  ).toBeInTheDocument();
});

test("auth failures expire the session", async () => {
  get.mockRejectedValue(new ApiError(401, "Expired"));
  mountOverview();
  await waitFor(() => {
    expect(expired).toHaveBeenCalledOnce();
  });
});

test("Journal, History, partial dates, reversal and planned work remain distinguishable", async () => {
  const journal = journalFixture(
    "01900000-0000-7000-8000-000000000101",
    "Observed growth",
  );
  const plan = {
    id: "plan",
    title: "Inspect leaves",
    due_on: "2026-10-10",
    status: "planned",
    overdue: true,
    target: null,
  };
  get.mockResolvedValue({
    ...empty,
    overview: {
      ...emptyOverview,
      overdue: 1,
      due_today: 1,
      next_seven_days: 2,
      sowings_unknown_germination: 3,
      sowings_zero_germination: 1,
      recent_activity: [
        journal,
        {
          ...journal,
          key: "history:1",
          source_kind: "germination",
          title: "Germination",
          status: "reversed",
          occurred_on: null,
          date_basis: "recorded",
        },
      ],
      upcoming: [plan],
      overdue_items: [plan],
    },
  });
  mountOverview();
  await screen.findByRole("heading", { name: "Collection snapshot" });
  const recent = await screen.findByRole("region", { name: "Recent activity" });
  expect(within(recent).getByText("Journal")).toBeInTheDocument();
  expect(within(recent).getByText("Collection change")).toBeInTheDocument();
  expect(within(recent).getByText("2024")).toBeInTheDocument();
  expect(within(recent).getByText(/Recorded .*UTC/)).toBeInTheDocument();
  expect(within(recent).getByText("Reversed")).toBeInTheDocument();
  expect(within(recent).queryByText("Inspect leaves")).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Inspect leaves" })).toHaveAttribute(
    "href",
    "#/schedule/plan",
  );
  expect(screen.getByRole("link", { name: "Overdue: 1" })).toHaveAttribute(
    "href",
    "#/schedule?window=overdue",
  );
  expect(
    screen.queryByRole("heading", { name: "Propagation" }),
  ).not.toBeInTheDocument();
});

function storedPhoto(index: number) {
  return {
    id: `plant-${String(index)}`,
    title: `Botanical photograph ${String(index)}`,
    scientific_name: "Aloe vera",
    image: {
      thumbnail_url: `/api/v1/media-assets/media-${String(index)}/thumbnail`,
      attribution: `Creator ${String(index)}`,
      licence_label: "CC BY 4.0",
      licence_url: "https://creativecommons.org/licenses/by/4.0/",
      source_url: null,
    },
    reference_image: null,
  } satisfies NonNullable<DashboardResponse["photos"]>[number];
}

test("authoritative KPI units retain their destinations and Today shows no photo section", async () => {
  get.mockResolvedValue({
    ...empty,
    counts: {
      ...empty.counts,
      active_plants: 17,
      active_plant_groups: 7,
      active_seed_lots: 40,
      active_sowings: 12,
    },
    photos: [storedPhoto(1)],
  });
  mountOverview();
  expect(
    await screen.findByRole("link", { name: "Individual Plants: 17" }),
  ).toHaveAttribute("href", "#/plants?type=plant");
  expect(screen.getByRole("link", { name: "Plant groups: 7" })).toHaveAttribute(
    "href",
    "#/plants?type=group",
  );
  expect(screen.getByRole("link", { name: "Seed lots: 40" })).toHaveAttribute(
    "href",
    "#/seeds",
  );
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Plants in your collection" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/Add photos in Plants/)).not.toBeInTheDocument();
});

test("Today composes its summary only from returned counts and states every source", async () => {
  get.mockResolvedValue({
    ...empty,
    counts: { ...empty.counts, active_plants: 1, active_seed_lots: 7 },
    overview: {
      ...emptyOverview,
      overdue: 1,
      due_today: 2,
      current_identities: 5,
      identities_with_profile: 4,
      identities_with_wfo: 0,
      sowings_unknown_germination: 3,
      sowings_zero_germination: 1,
      sowings_with_germination: 2,
      purchase_packets_without_order: 6,
    },
  });
  mountOverview();
  expect(
    await screen.findByText(
      "1 overdue and 2 due today in the Schedule. You hold 1 active Plant, 0 Plant groups, 7 seed lots and 0 active sowings.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByText("Planned in Schedule")).toBeInTheDocument();
  expect(
    screen.getByText("Journal entries and collection changes, latest first"),
  ).toBeInTheDocument();
  // Always visible (UX-TODAY-001): the former Data quality disclosure is gone.
  const records = screen.getByRole("region", { name: "To review" });
  expect(records.querySelector("details")).toBeNull();
  expect(records).toHaveTextContent(
    "Derived counts of your current collection. Prompts to review, not tasks or conclusions.",
  );
  for (const [term, value] of [
    ["Active sowings without a germination count", "3"],
    ["Active sowings with zero germinated recorded", "1"],
    ["Active sowings with germination recorded", "2"],
    ["Purchased seed lots without an Order link", "6"],
    ["Current species with reference knowledge", "4 of 5"],
    ["Current species with a confirmed WFO link", "0 of 5"],
  ]) {
    const row = within(records).getByText(term).closest("div");
    expect(row).toHaveTextContent(`${term}${value}`);
  }
  expect(records).toHaveTextContent("A zero count is recorded, not a failure.");
  expect(
    screen.getByText(/Overdue is derived from the due date/),
  ).toBeInTheDocument();
});

test("an empty Schedule says so instead of manufacturing work", async () => {
  get.mockResolvedValue(empty);
  mountOverview();
  expect(
    await screen.findByText(
      "Nothing is overdue or due today in the Schedule. You hold 0 active Plants, 0 Plant groups, 0 seed lots and 0 active sowings.",
    ),
  ).toBeInTheDocument();
});

function activity(id: string, due_on: string, extra: Partial<Activity> = {}) {
  return {
    id,
    activity_kind: "inspect",
    title: `Work ${id}`,
    due_on,
    target: null,
    notes: null,
    status: "planned",
    version: 1,
    overdue: due_on < emptyOverview.today,
    linked_event_id: null,
    created_at: "2026-09-01T00:00:00Z",
    updated_at: "2026-09-01T00:00:00Z",
    completed_at: null,
    cancelled_at: null,
    ...extra,
  } satisfies Activity;
}

test("sections follow the work-first order in the DOM, which is also the visual order", async () => {
  get.mockResolvedValue({ ...empty, photos: [storedPhoto(1)] });
  const { container } = renderWithAuth(<DashboardOverview />);
  await screen.findByRole("heading", { name: "Next work" });
  expect(
    screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
  ).toEqual([
    "Next work",
    "Recent activity",
    "Record",
    "Collection snapshot",
    "To review",
  ]);
  await screen.findByText(/^Nothing is overdue/);
  expect(container.querySelector(".today")?.firstElementChild).toHaveClass(
    "today-lede",
  );
});

test("planned work is grouped by window with calendar-day ages, caps and links to the full list", async () => {
  const target = {
    kind: "plant",
    id: "p1",
    label: "Bench lemon",
    lifecycle: "active",
    scientific_name: "Citrus limon",
    cultivar_name: null,
  } as const;
  get.mockResolvedValue({
    ...empty,
    overview: {
      ...emptyOverview,
      overdue: 30,
      due_today: 2,
      next_seven_days: 1,
      upcoming: [activity("old", "2026-10-01")],
      overdue_items: [
        activity("old", "2026-10-01", { target }),
        activity("yesterday", "2026-10-10"),
      ],
      due_today_items: [
        activity("now-1", "2026-10-11"),
        activity("now-2", "2026-10-11"),
      ],
      next_seven_days_items: [activity("soon", "2026-10-14")],
    },
  });
  mountOverview();
  const overdue = await screen.findByRole("region", {
    name: "Overdue 2 earliest of 30",
  });
  const rows = within(overdue).getAllByRole("listitem");
  expect(rows).toHaveLength(2);
  expect(rows[0]).toHaveTextContent("10 days overdue");
  expect(rows[1]).toHaveTextContent("1 day overdue");
  expect(within(rows[0]).getByText("2026-10-01")).toHaveAttribute(
    "datetime",
    "2026-10-01",
  );
  expect(
    within(rows[0]).getByRole("link", { name: "Work old" }),
  ).toHaveAttribute("href", "#/schedule/old");
  expect(
    within(rows[0]).getByRole("link", { name: "Bench lemon" }),
  ).toHaveAttribute("href", "#/plants/p1");
  expect(rows[0]).toHaveTextContent("Bench lemon · Plant · Citrus limon");
  expect(rows[1]).toHaveTextContent(
    "Collection-wide · not tied to a specific item",
  );
  expect(
    within(overdue).getByRole("link", {
      name: "Overdue: all 30 in Schedule",
    }),
  ).toHaveAttribute("href", "#/schedule?window=overdue");
  const today = screen.getByRole("region", { name: "Due today 2" });
  const due = within(today).getAllByRole("listitem");
  expect(due).toHaveLength(2);
  for (const row of due) expect(row).toHaveTextContent("Due today");
  expect(within(today).queryByRole("link", { name: /all/ })).toBeNull();
  const next = screen.getByRole("region", { name: "Next 7 days 1" });
  expect(within(next).getByRole("listitem")).toHaveTextContent("In 3 days");
  expect(within(next).queryByText("Work old")).toBeNull();
});

test("planned work beyond the three windows is acknowledged, not shown as an empty Schedule", async () => {
  get.mockResolvedValue({
    ...empty,
    overview: { ...emptyOverview, upcoming: [activity("far", "2026-12-01")] },
  });
  mountOverview();
  expect(
    await screen.findByText(/Later planned work is in Schedule/),
  ).toBeInTheDocument();
  expect(screen.queryByText("Work far")).toBeNull();
});

test("Record renders the shared Record choice grid and links to #/record", async () => {
  get.mockResolvedValue(empty);
  mountOverview();
  const list = within(
    await screen.findByRole("list", { name: "Record choices" }),
  );
  for (const choice of getRecordChoices()) {
    expect(list.getByRole("link", { name: choice.label })).toHaveAttribute(
      "href",
      choice.href,
    );
  }
  expect(screen.getByRole("link", { name: "Open all" })).toHaveAttribute(
    "href",
    "#/record",
  );
  expect(
    await screen.findByRole("link", { name: "Species: 0" }),
  ).toHaveAttribute("href", "#/species-distribution?scope=current");
});

test("a revisit paints the last summary at once and a failed quiet re-read keeps it", async () => {
  get.mockResolvedValue(empty);
  mountOverview();
  expect(
    await screen.findByRole("heading", { name: "Collection snapshot" }),
  ).toBeInTheDocument();
  cleanup();
  get.mockRejectedValue(new Error("offline"));
  mountOverview();
  expect(
    screen.getByRole("heading", { name: "Collection snapshot" }),
  ).toBeInTheDocument();
  await waitFor(() => {
    expect(get).toHaveBeenCalledTimes(2);
  });
  expect(
    screen.getByRole("heading", { name: "Collection snapshot" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/could not load Today/i)).toBeNull();
});
