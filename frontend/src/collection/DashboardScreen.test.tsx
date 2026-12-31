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
import * as capabilities from "../mobile/capabilities";
import { OfflineReading } from "../shell/OfflineReading";
import { acquireTestAuth } from "../test/auth";
import { createMediaQueryList } from "../test/mediaQuery";
import { DashboardOverview, DashboardScreen } from "./DashboardScreen";
import { emptyOverview, journalFixture } from "./dashboardFixtures";
import type { DashboardResponse } from "./api";
import { clearDashboardCache } from "./api";
import { ApiError } from "../auth/api";
import { currentRecordScope, recordChoiceUsage } from "../record/storage";
import * as scheduleApi from "../schedule/api";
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
/** The panels exist while loading too; only loaded data puts a number beside Plants. */
async function loaded() {
  await screen.findByRole("link", { name: /^Plants: \d/ });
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
  window.localStorage.clear();
  clearDashboardCache();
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
const withOnePlant: DashboardResponse = {
  ...empty,
  counts: {
    ...empty.counts,
    active_plants: 1,
    botanical_identities: 1,
  },
  overview: {
    ...emptyOverview,
    current_identities: 1,
    identities_with_wfo: 1,
    identities_with_profile: 1,
  },
};
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

test("brand new collection replaces Next work and Recent activity with Start your collection and hides To review", async () => {
  get.mockResolvedValue(empty);
  mountOverview(<DashboardScreen />);
  const start = await screen.findByRole("region", {
    name: "Start your collection",
  });
  expect(
    within(start).getByRole("link", { name: /I got seeds/ }),
  ).toHaveAttribute("href", "#/record?flow=got-seeds");
  expect(
    within(start).getByRole("link", { name: /I got a plant/ }),
  ).toHaveAttribute("href", "#/record?flow=got-plant");
  expect(
    within(start).getByRole("link", { name: /I have a spreadsheet/ }),
  ).toHaveAttribute("href", "#/import-export");
  expect(
    screen.queryByRole("heading", { name: "Next work" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Recent activity" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "To review" }),
  ).not.toBeInTheDocument();
  expect(get).toHaveBeenCalledWith(
    auth.capability,
    expect.any(AbortSignal),
    localDay(),
  );
  expect(get).toHaveBeenCalledTimes(1);
  expectHeadingOrder();
});

test("non-empty collection without work or activity shows helpful empty states and uses local calendar day", async () => {
  get.mockResolvedValue(withOnePlant);
  mountOverview();
  await loaded();
  const strip = screen.getByRole("region", {
    name: "Collection snapshot",
  });
  expect(
    within(strip).getByRole("link", { name: "Plants: 1" }),
  ).toHaveAttribute("href", "#/plants?type=plant");
  for (const name of ["Next work", "Recent activity", "Record", "To review"])
    expect(screen.getByRole("heading", { name })).toBeInTheDocument();
  const work = screen.getByRole("region", { name: "Next work" });
  expect(
    within(work).getByRole("heading", { name: "Nothing planned" }),
  ).toBeInTheDocument();
  expect(
    within(work).getByRole("link", { name: "Schedule work" }),
  ).toHaveAttribute("href", "#/schedule?action=create");
  expect(
    within(work).getByRole("link", { name: "Open Schedule" }),
  ).toHaveAttribute("href", "#/schedule");

  const recent = screen.getByRole("region", { name: "Recent activity" });
  expect(
    within(recent).getByRole("heading", { name: "No activity yet" }),
  ).toBeInTheDocument();
  expect(
    within(recent).getByRole("link", { name: "Write a note" }),
  ).toHaveAttribute("href", "#/record?flow=journal");

  expect(screen.getByText("Nothing to review.")).toBeInTheDocument();
  for (const name of ["Propagation", "Sourcing", "Botanical coverage"])
    expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
});

test("seed lots without active sowings prompts Sow seeds in Next work", async () => {
  get.mockResolvedValue({
    ...empty,
    counts: { ...empty.counts, active_seed_lots: 104, active_sowings: 0 },
  });
  mountOverview();
  await loaded();
  const work = screen.getByRole("region", { name: "Next work" });
  expect(
    within(work).getByText("You have 104 seed lots and no sowings under way."),
  ).toBeInTheDocument();
  expect(within(work).getByRole("link", { name: "Sow seeds" })).toHaveAttribute(
    "href",
    "#/record?flow=sowed",
  );
});

test("offline Today keeps standard panels and disabled Record choices; public demo hides Record and write actions", async () => {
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
  await loaded();
  // Offline never shows the brand-new onboarding panel.
  expect(
    screen.getByRole("heading", { name: "Next work" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Start your collection" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Schedule work" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Write a note" }),
  ).not.toBeInTheDocument();

  const choices = screen.getByRole("list", { name: "Record choices" });
  const tiles = within(choices).getAllByRole("button");
  expect(tiles).toHaveLength(6);
  for (const tile of tiles) expect(tile).toBeDisabled();
  expect(within(choices).queryByRole("link")).toBeNull();
  cleanup();

  // Public demo with data hides Record and write empty-state actions.
  get.mockResolvedValue(withOnePlant);
  auth = (await acquireTestAuth({ session: { demo_readonly: true } })).auth;
  mountOverview();
  await loaded();
  expect(screen.queryByRole("list", { name: "Record choices" })).toBeNull();
  expect(
    screen.queryByRole("link", { name: "Schedule work" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Write a note" }),
  ).not.toBeInTheDocument();
  cleanup();

  // Public demo with an empty collection hides write onboarding cards.
  get.mockResolvedValue(empty);
  mountOverview();
  const start = await screen.findByRole("region", {
    name: "Start your collection",
  });
  expect(within(start).queryByRole("link")).toBeNull();
});

test("Today keeps one h1 and never skips a heading level (UX-44)", async () => {
  get.mockResolvedValue(withOnePlant);
  mountOverview(<DashboardScreen />);
  await loaded();
  expect(
    screen.getByRole("heading", { name: "Next work" }),
  ).toBeInTheDocument();
  expectHeadingOrder();
});

test("loading, recoverable failure and retry never manufacture zero metrics or show brand-new onboarding", async () => {
  let reject!: (e: Error) => void;
  get
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, no) => {
          reject = no;
        }),
    )
    .mockResolvedValueOnce(withOnePlant);
  const user = userEvent.setup();
  mountOverview();
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(
    screen.queryByRole("heading", { name: "Start your collection" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Plants: 0" }),
  ).not.toBeInTheDocument();
  reject(new Error("Offline"));
  expect(await screen.findByRole("alert")).toHaveTextContent("could not load");
  expect(
    screen.queryByRole("heading", { name: "Start your collection" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByRole("link", { name: "Plants: 1" }),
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
  await loaded();
  const recent = screen.getByRole("region", { name: "Recent activity" });
  expect(within(recent).getByText("Journal")).toBeInTheDocument();
  expect(within(recent).getByText("Collection change")).toBeInTheDocument();
  expect(within(recent).getByText("2024")).toBeInTheDocument();
  expect(within(recent).getByText(/Recorded .*UTC/)).toBeInTheDocument();
  expect(within(recent).getByText("Reversed")).toBeInTheDocument();
  expect(within(recent).queryByText("Inspect leaves")).not.toBeInTheDocument();
  const work = screen.getByRole("region", { name: "Next work" });
  expect(
    within(work).getByRole("link", { name: "All 4 in Schedule" }),
  ).toHaveAttribute("href", "#/schedule");
  expect(screen.getByRole("link", { name: "Inspect leaves" })).toHaveAttribute(
    "href",
    "#/schedule/plan",
  );
  const overdueLink = screen.getByRole("link", { name: "Overdue: 1" });
  expect(overdueLink).toHaveAttribute("href", "#/schedule?window=overdue");
  expect(overdueLink).toHaveAccessibleDescription(
    /Overdue is derived from the due date/,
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

test("strip metrics keep destinations, accessible descriptions, muted zeros, and no photo section", async () => {
  get.mockResolvedValue({
    ...empty,
    counts: {
      ...empty.counts,
      active_plants: 17,
      active_plant_groups: 0,
      active_seed_lots: 40,
      active_sowings: 12,
    },
    overview: {
      ...emptyOverview,
      current_identities: 5,
    },
    photos: [storedPhoto(1)],
  });
  mountOverview();
  const plantsLink = await screen.findByRole("link", { name: "Plants: 17" });
  expect(plantsLink).toHaveAttribute("href", "#/plants?type=plant");
  expect(plantsLink).toHaveAccessibleDescription("Active individual plants");

  const groupsLink = screen.getByRole("link", { name: "Plant groups: 0" });
  expect(groupsLink).toHaveAttribute("href", "#/plants?type=group");
  expect(groupsLink).toHaveAccessibleDescription(
    "Active groups, not plant totals",
  );
  expect(groupsLink.querySelector(".today-strip__value--zero")).not.toBeNull();

  expect(screen.getByRole("link", { name: "Seed lots: 40" })).toHaveAttribute(
    "href",
    "#/seeds",
  );
  expect(screen.getByRole("link", { name: "Sowings: 12" })).toHaveAttribute(
    "href",
    "#/sowings",
  );
  expect(screen.getByRole("link", { name: "Species: 5" })).toHaveAttribute(
    "href",
    "#/species-distribution?scope=current",
  );
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Plants in your collection" }),
  ).not.toBeInTheDocument();
});

test("To review shows only non-zero links, omits zero/recorded germination counts, and links to filters or lists", async () => {
  get.mockResolvedValue({
    ...empty,
    counts: { ...empty.counts, active_plants: 1, active_seed_lots: 7 },
    overview: {
      ...emptyOverview,
      current_identities: 5,
      identities_with_profile: 4,
      identities_with_wfo: 2,
      sowings_unknown_germination: 3,
      sowings_zero_germination: 1,
      sowings_with_germination: 2,
      purchase_packets_without_order: 0,
    },
  });
  mountOverview();
  await loaded();
  const records = screen.getByRole("region", { name: "To review" });
  expect(records.querySelector("details")).toBeNull();

  expect(
    within(records).getByRole("link", {
      name: /Sowings without a germination count\s*3/,
    }),
  ).toHaveAttribute("href", "#/sowings");
  expect(
    within(records).getByRole("link", {
      name: /Species without a confirmed WFO link\s*3/,
    }),
  ).toHaveAttribute(
    "href",
    "#/taxonomy?scope=current&status=unlinked&panel=unresolved",
  );
  expect(
    within(records).getByRole("link", {
      name: /Species without reference knowledge\s*1/,
    }),
  ).toHaveAttribute("href", "#/identities");

  // Zero count is hidden; zero-germinated and with-germination counts leave Today.
  expect(
    within(records).queryByText(/Purchased seed lots without an Order/),
  ).toBeNull();
  expect(
    within(records).queryByText(/Active sowings with zero germinated/),
  ).toBeNull();
  expect(
    within(records).queryByText(/Active sowings with germination recorded/),
  ).toBeNull();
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

test("sections follow the work-first DOM order matching visual order", async () => {
  get.mockResolvedValue({ ...withOnePlant, photos: [storedPhoto(1)] });
  renderWithAuth(<DashboardOverview />);
  await loaded();
  expect(
    screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
  ).toEqual(["Next work", "Recent activity", "Record", "To review"]);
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

test("planned work beyond the three windows keeps the later-work message", async () => {
  get.mockResolvedValue({
    ...withOnePlant,
    overview: {
      ...withOnePlant.overview,
      upcoming: [activity("far", "2026-12-01")],
    },
  });
  mountOverview();
  expect(
    await screen.findByText(/Later planned work is in Schedule/),
  ).toBeInTheDocument();
  expect(screen.queryByText("Work far")).toBeNull();
});

test("Record shows 6 choices in recent-then-default order, respects requiresFieldCapture, and links to #/record", async () => {
  get.mockResolvedValue(withOnePlant);
  const scope = currentRecordScope(auth.state);
  recordChoiceUsage(scope, "harvested", 1000);
  recordChoiceUsage(scope, "harvested", 2000);
  recordChoiceUsage(scope, "wild-capture", 3000);
  recordChoiceUsage(scope, "journal", 4000);

  // With field-capture enabled (default): wild-capture is allowed, total is 13.
  mountOverview();
  const list = within(
    await screen.findByRole("list", { name: "Record choices" }),
  );
  const links = list.getAllByRole("link");
  expect(links.map((a) => a.getAttribute("data-choice-id"))).toEqual([
    "harvested",
    "journal",
    "wild-capture",
    "sowed",
    "got-seeds",
    "got-plant",
  ]);
  expect(screen.getByRole("link", { name: "All 13 choices" })).toHaveAttribute(
    "href",
    "#/record",
  );
  cleanup();

  // Without field-capture capability: wild-capture is excluded and count drops to 12.
  vi.spyOn(capabilities, "useServerCapability").mockReturnValue(false);
  mountOverview();
  const filteredList = within(
    await screen.findByRole("list", { name: "Record choices" }),
  );
  const filteredLinks = filteredList.getAllByRole("link");
  expect(filteredLinks.map((a) => a.getAttribute("data-choice-id"))).toEqual([
    "harvested",
    "journal",
    "sowed",
    "got-seeds",
    "got-plant",
    "moved",
  ]);
  expect(screen.getByRole("link", { name: "All 12 choices" })).toHaveAttribute(
    "href",
    "#/record",
  );
});

test("a revisit paints the last summary at once and a failed quiet re-read keeps it", async () => {
  get.mockResolvedValue(withOnePlant);
  mountOverview();
  expect(
    await screen.findByRole("link", { name: "Plants: 1" }),
  ).toBeInTheDocument();
  cleanup();
  get.mockRejectedValue(new Error("offline"));
  mountOverview();
  expect(screen.getByRole("link", { name: "Plants: 1" })).toBeInTheDocument();
  await waitFor(() => {
    expect(get).toHaveBeenCalledTimes(2);
  });
  expect(screen.getByRole("link", { name: "Plants: 1" })).toBeInTheDocument();
  expect(screen.queryByText(/could not load Today/i)).toBeNull();
});

test("places due-today work before a 35-item overdue backlog, caps due-today rows at three, and puts the 5-KPI summary before work on desktop and phone", async () => {
  const withBacklog: DashboardResponse = {
    ...withOnePlant,
    overview: {
      ...withOnePlant.overview,
      today: "2026-10-11",
      overdue: 35,
      due_today: 1,
      next_seven_days: 0,
      overdue_items: [
        activity("oldest", "2026-09-01"),
        activity("recent-overdue", "2026-10-10"),
      ],
      due_today_items: [activity("due-now", "2026-10-11")],
      next_seven_days_items: [],
    },
  };
  get.mockResolvedValue(withBacklog);
  mountOverview(<DashboardScreen />);

  const todayRegion = await screen.findByRole("region", {
    name: "Due today 1",
  });
  const overdueRegion = screen.getByRole("region", {
    name: "Overdue 2 earliest of 35",
  });
  expect(
    todayRegion.compareDocumentPosition(overdueRegion) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    within(overdueRegion).getByText("Oldest: 40 days overdue"),
  ).toBeVisible();
  expect(
    within(overdueRegion).getByRole("link", {
      name: "Overdue: all 35 in Schedule",
    }),
  ).toHaveAttribute("href", "#/schedule?window=overdue");

  const searchGroup = screen.getByRole("group", { name: "Collection search" });
  const strip = screen.getByRole("region", { name: "Collection snapshot" });
  const workPanel = screen.getByRole("region", { name: "Next work" });
  expect(within(strip).getAllByRole("link")).toHaveLength(5);
  expect(
    searchGroup.compareDocumentPosition(strip) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(
    strip.compareDocumentPosition(workPanel) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  cleanup();

  // Phone breakpoint (<= 48rem): natural DOM order also places the 5-KPI summary after title/search and before Next work.
  const matchMediaSpy = vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query: string) =>
      createMediaQueryList(query, query === "(max-width: 48rem)"),
    );
  try {
    get.mockResolvedValue(withBacklog);
    mountOverview(<DashboardScreen />);
    const phoneStrip = await screen.findByRole("region", {
      name: "Collection snapshot",
    });
    const phoneSearch = screen.getByRole("group", {
      name: "Collection search",
    });
    const phoneWork = screen.getByRole("region", { name: "Next work" });
    expect(within(phoneStrip).getAllByRole("link")).toHaveLength(5);
    expect(
      phoneSearch.compareDocumentPosition(phoneStrip) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      phoneStrip.compareDocumentPosition(phoneWork) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const phoneToday = screen.getByRole("region", { name: "Due today 1" });
    const phoneOverdue = screen.getByRole("region", {
      name: "Overdue 2 earliest of 35",
    });
    expect(
      phoneToday.compareDocumentPosition(phoneOverdue) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // On phones the Due today row omits duplicated date/status text while keeping Complete;
    // Overdue rows still show their due date and relative age.
    const phoneDueRow = within(phoneToday).getByRole("listitem");
    expect(within(phoneDueRow).queryByText("2026-10-11")).toBeNull();
    expect(within(phoneDueRow).queryByText("Due today")).toBeNull();
    const completeBtn = within(phoneDueRow).getByRole("button", {
      name: "Complete Work due-now",
    });
    expect(completeBtn).toBeVisible();
    expect(within(phoneOverdue).getByText("2026-09-01")).toBeVisible();
    expect(within(phoneOverdue).getByText("40 days overdue")).toBeVisible();

    // Mobile section order keeps Record before To review (aligned with desktop and MOBILE-UX-001).
    const phoneRecord = screen.getByRole("region", { name: "Record" });
    const phoneReview = screen.getByRole("region", { name: "To review" });
    expect(
      phoneWork.compareDocumentPosition(phoneRecord) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      phoneRecord.compareDocumentPosition(phoneReview) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Focus handling with ConfirmDialog / TaskDialog: Cancel returns to Complete;
    // confirmed completion moves focus to the Next work heading after dialog unmount.
    const user = userEvent.setup();
    vi.spyOn(scheduleApi, "transitionActivity").mockResolvedValue({
      ...withBacklog.overview.due_today_items[0],
      status: "completed",
      version: 2,
    });
    await user.click(completeBtn);
    const cancelDialog = screen.getByRole("dialog", {
      name: "Complete scheduled activity?",
    });
    await user.click(
      within(cancelDialog).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(completeBtn).toHaveFocus();

    await user.click(completeBtn);
    const confirmDialog = screen.getByRole("dialog", {
      name: "Complete scheduled activity?",
    });
    await user.click(
      within(confirmDialog).getByRole("button", { name: "Mark complete" }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.getByRole("heading", { name: "Next work" })).toHaveFocus();
  } finally {
    matchMediaSpy.mockRestore();
  }
  cleanup();

  // Many due today: caps at 3 rows and links to all 5 in Schedule.
  get.mockResolvedValue({
    ...withOnePlant,
    overview: {
      ...withOnePlant.overview,
      today: "2026-10-11",
      overdue: 0,
      due_today: 5,
      next_seven_days: 0,
      due_today_items: [
        activity("d1", "2026-10-11"),
        activity("d2", "2026-10-11"),
        activity("d3", "2026-10-11"),
        activity("d4", "2026-10-11"),
        activity("d5", "2026-10-11"),
      ],
    },
  });
  mountOverview();
  const cappedToday = await screen.findByRole("region", {
    name: "Due today 3 earliest of 5",
  });
  expect(within(cappedToday).getAllByRole("listitem")).toHaveLength(3);
  expect(
    within(cappedToday).getByRole("link", {
      name: "Due today: all 5 in Schedule",
    }),
  ).toHaveAttribute("href", "#/schedule?window=today");
});
