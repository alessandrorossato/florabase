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

import { AuthContext, type AuthContextValue } from "../auth/context";
import type { DashboardResponse } from "../collection/api";
import { emptyOverview } from "../collection/dashboardFixtures";
import { acquireTestAuth } from "../test/auth";
import { WorkspaceHome } from "./WorkspaceHome";

const get = vi.hoisted(() => vi.fn());
vi.mock("../collection/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../collection/api")>()),
  getDashboard: get,
}));
const native = vi.hoisted(() => vi.fn());
const origins = vi.hoisted(() => vi.fn());
const suppliers = vi.hoisted(() => vi.fn());
const orders = vi.hoisted(() => vi.fn());
vi.mock("../native-ranges/api", () => ({ getNativeOverview: native }));
vi.mock("../provenance-map/api", () => ({
  getCollectionProvenanceMap: origins,
}));
const spending = vi.hoisted(() => vi.fn());
vi.mock("./spending", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./spending")>()),
  getSourcingSummary: spending,
}));
vi.mock("../suppliers/api", () => ({ listSuppliers: suppliers }));
vi.mock("../orders/api", () => ({ listOrders: orders }));
let auth: AuthContextValue;
beforeEach(async () => {
  auth = (await acquireTestAuth()).auth;
  for (const read of [native, origins, suppliers, orders, spending])
    read.mockRejectedValue(new Error("not under test"));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const summary: DashboardResponse = {
  counts: {
    active_plants: 17,
    active_plant_groups: 1,
    active_seed_lots: 40,
    active_sowings: 12,
    botanical_identities: 9,
    events: 230,
  },
  recent_events: [],
  overview: {
    ...emptyOverview,
    sowings_unknown_germination: 5,
    purchase_packets_without_order: 0,
    current_identities: 8,
    identities_with_wfo: 3,
    due_today: 2,
    overdue: 1,
    next_seven_days: 4,
  },
};
function show(
  id: Parameters<typeof WorkspaceHome>[0]["id"],
  noConnection = false,
) {
  return render(
    <AuthContext.Provider value={auth}>
      <WorkspaceHome id={id} noConnection={noConnection} />
    </AuthContext.Provider>,
  );
}
/** Phone or tablet: every layout query up to 75rem matches. */
function compactWidth() {
  window.matchMedia = vi.fn(
    (query: string) =>
      ({ matches: query === "(max-width: 75rem)" }) as MediaQueryList,
  );
}
/** True when `first` comes before `second` in reading order. */
const before = (first: Element, second: Element) =>
  Boolean(
    first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
const tile = (name: string) =>
  screen.getByRole("link", { name }).closest("li") as HTMLElement;

test("Collection lists every sub-section once with grounded counts, views and first actions", async () => {
  get.mockResolvedValue(summary);
  show("collection");
  expect(
    screen.getByRole("heading", { level: 1, name: "Collection" }),
  ).toBeVisible();
  expectHeadingOrder();
  const groups = screen.getAllByRole("list").map((list) => [
    document.getElementById(list.getAttribute("aria-labelledby") ?? "")
      ?.textContent,
    within(list)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent),
  ]);
  expect(groups).toEqual([
    ["What you have", ["Seeds", "Sowings", "Cuttings", "Plants", "Harvests"]],
    ["Where it is", ["Locations", "Print labels"]],
    ["Where it came from", ["Suppliers", "Orders", "Acquisitions", "Spending"]],
  ]);
  expect(screen.getByRole("link", { name: "Spending" })).toHaveAttribute(
    "href",
    "#/sourcing",
  );
  expect(screen.getByRole("link", { name: "New order" })).toHaveAttribute(
    "href",
    "#/orders?action=create",
  );
  // On a computer the indicators stay above the tiles.
  expect(
    before(
      screen.getByRole("region", { name: "Across Collection" }),
      screen.getAllByRole("list")[0],
    ),
  ).toBe(true);
  expect(await screen.findByText("40")).toBeVisible();
  expect(within(tile("Seeds")).getByText(/active seed lots/)).toBeVisible();
  // A zero derived count is not shown as a warning line.
  expect(within(tile("Seeds")).queryByText(/without an Order/)).toBeNull();
  expect(
    within(tile("Sowings")).getByText("5 sowings without a germination count"),
  ).toBeVisible();
  expect(within(tile("Plants")).getByText("1 Plant group")).toBeVisible();
  expect(
    within(tile("Plants")).getByRole("link", { name: "Plant groups" }),
  ).toHaveAttribute("href", "#/plants?type=group");
  expect(
    within(tile("Harvests")).getByRole("link", { name: "Stored material" }),
  ).toHaveAttribute("href", "#/harvests?tab=stored-material");
  expect(
    within(tile("Seeds")).getByRole("link", { name: "New seed lot" }),
  ).toHaveAttribute("href", "#/seeds?action=create");
  // Sections without a count in the summary never show an invented one.
  expect(within(tile("Cuttings")).queryByText(/\d/)).toBeNull();
  expect(screen.getByRole("link", { name: "Print labels" })).toHaveAttribute(
    "href",
    "#/labels",
  );
  expect(screen.getByRole("link", { name: "Seeds" })).toHaveAttribute(
    "href",
    "#/seeds",
  );
});

test("Activity and Explore read their counts from the same summary", async () => {
  get.mockResolvedValue(summary);
  native.mockRejectedValue(new Error("offline"));
  origins.mockRejectedValue(new Error("offline"));
  const view = show("activity");
  expect(
    await within(await screen.findByRole("list")).findByText("230"),
  ).toBeVisible();
  expect(
    within(tile("Schedule")).getByText("1 overdue · 4 in the next 7 days"),
  ).toBeVisible();
  expect(within(tile("Schedule")).getByText(/due today/)).toBeVisible();
  view.unmount();
  show("explore");
  expect(
    await within(await screen.findByRole("list")).findByText(
      "3 with a confirmed WFO link",
    ),
  ).toBeVisible();
  expect(
    within(tile("Geography")).getByRole("link", { name: "Native ranges" }),
  ).toHaveAttribute("href", "#/native-ranges");
});

test("each home leads with indicators that combine its sections", async () => {
  get.mockResolvedValue({
    ...summary,
    overview: {
      ...summary.overview,
      sowings_with_germination: 15,
      identities_with_profile: 2,
      purchase_packets_without_order: 3,
    },
  });
  native.mockResolvedValue({
    represented: 8,
    with_range: 6,
    without_range: 2,
    territories: [{}, {}, {}],
    places: [],
    places_total: 0,
    offset: 0,
    limit: 50,
  });
  origins.mockRejectedValue(new Error("offline"));
  suppliers.mockResolvedValue([{}, {}]);
  orders.mockResolvedValue({ items: [], total: 7, offset: 0, limit: 1 });
  const glance = async (name: string) =>
    screen.findByRole("region", { name: `Across ${name}` });
  let view = show("collection");
  let region = await glance("Collection");
  // The indicators keep their place from the start; their values follow.
  await waitFor(() => {
    expect(region).toHaveTextContent("Active items70");
  });
  expect(region).toHaveTextContent("Sowings with counts75%");
  expect(native).not.toHaveBeenCalled();
  view.unmount();
  view = show("explore");
  region = await glance("Explore");
  await waitFor(() => {
    expect(region).toHaveTextContent("WFO confirmed38%");
  });
  expect(await within(region).findByText("75%")).toBeVisible();
  expect(
    within(region).getByRole("link", { name: "Native range recorded" }),
  ).toHaveAttribute("href", "#/native-ranges");
  // A failed optional read leaves its indicator out.
  await waitFor(() => {
    expect(within(region).queryByText("Origin sites mapped")).toBeNull();
  });
  view.unmount();
  show("sourcing");
  region = await screen.findByRole("region", {
    name: "Suppliers and orders",
  });
  expect(await within(region).findByText("7")).toBeVisible();
  await waitFor(() => {
    expect(region).toHaveTextContent("Suppliers2");
    expect(region).toHaveTextContent("Lots without an order3");
  });
});

test("a failed summary keeps every section usable and can be retried", async () => {
  get.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(summary);
  const user = userEvent.setup();
  show("collection");
  expect(await screen.findByText(/Counts could not be loaded/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Suppliers" })).toBeVisible();
  expect(screen.getByRole("link", { name: "New order" })).toHaveAttribute(
    "href",
    "#/orders?action=create",
  );
  await user.click(screen.getByRole("button", { name: "Retry counts" }));
  expect(screen.queryByText(/Counts could not be loaded/)).toBeNull();
  expect(get).toHaveBeenCalledTimes(2);
});

test("a revisit paints the last counts at once and re-reads them quietly", async () => {
  get.mockResolvedValue(summary);
  show("collection");
  expect(await screen.findByText("40")).toBeVisible();
  cleanup();
  get.mockReturnValue(new Promise(() => undefined));
  show("collection");
  // No loading placeholder or late indicator row: the cached summary renders on the first paint.
  expect(screen.getByText("40")).toBeVisible();
  expect(screen.queryByText("Loading counts…")).toBeNull();
  expect(
    screen.getByRole("heading", { name: /Across Collection/ }),
  ).toBeVisible();
  expect(get).toHaveBeenCalledTimes(2);
});

test("another session never sees the previous session's counts", async () => {
  get.mockResolvedValue(summary);
  show("collection");
  expect(await screen.findByText("40")).toBeVisible();
  cleanup();
  auth = (await acquireTestAuth()).auth;
  get.mockReturnValue(new Promise(() => undefined));
  show("collection");
  expect(screen.queryByText("40")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Loading counts…");
});

test("only Spending reads what was spent, and its failure leaves the page usable", async () => {
  get.mockResolvedValue(summary);
  show("explore");
  expect(await screen.findByText("WFO confirmed")).toBeVisible();
  expect(spending).not.toHaveBeenCalled();
  cleanup();

  show("sourcing");
  expect(screen.getByRole("region", { name: "Totals" })).toBeVisible();
  await waitFor(() => {
    expect(screen.queryByRole("region", { name: "Totals" })).toBeNull();
  });
  expect(spending).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("heading", { level: 1, name: "Spending" }),
  ).toBeVisible();
  // Its former tiles are pages of Collection now.
  expect(screen.queryByRole("list")).toBeNull();
  expect(await screen.findByText("Lots without an order")).toBeVisible();
});

test("on a phone or tablet Collection leads with compact 2x2 metrics above navigation and reveals metric details on demand", async () => {
  const user = userEvent.setup();
  compactWidth();
  get.mockResolvedValue({
    ...summary,
    overview: {
      ...summary.overview,
      sowings_with_germination: 2,
      sowings_zero_germination: 1,
      sowings_unknown_germination: 1,
    },
  });
  show("collection");
  expectHeadingOrder();
  const links = screen
    .getAllByRole("list")
    .flatMap((list) => within(list).getAllByRole("link"));
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "#/seeds",
    "#/sowings",
    "#/cuttings",
    "#/plants",
    "#/harvests",
    "#/locations",
    "#/labels",
    "#/suppliers",
    "#/orders",
    "#/acquisitions",
    "#/sourcing",
  ]);
  expect(
    await screen.findByRole("link", { name: "Seeds 40 active" }),
  ).toBeVisible();
  // A page whose count was not read says nothing about it.
  expect(screen.getByRole("link", { name: "Cuttings" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "New seed lot" })).toBeNull();
  expect(
    screen.getAllByRole("list").map((list) => list.getAttribute("aria-label")),
  ).toEqual([null, null, null]);
  expect(
    screen.getByRole("list", { name: "Where it came from" }),
  ).toBeVisible();
  const acrossCollection = screen.getByRole("region", {
    name: "Across Collection",
  });
  expect(before(acrossCollection, links[0])).toBe(true);
  expect(acrossCollection).toHaveTextContent("Sowings with counts75%");
  // Longer definitions stay collapsed by default and open on demand.
  expect(
    within(acrossCollection).queryByText(/active sowings · 1 without a count/),
  ).toBeNull();
  const toggle = within(acrossCollection).getByRole("button", {
    name: "Metric details",
  });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  const listEl = acrossCollection.querySelector("dl");
  expect(listEl?.id).toBeTruthy();
  expect(toggle).toHaveAttribute("aria-controls", listEl?.id ?? "");
  await user.click(toggle);
  expect(
    within(acrossCollection).getByRole("button", { name: "Hide details" }),
  ).toHaveAttribute("aria-expanded", "true");
  expect(
    within(acrossCollection).getByText(
      "3 of 4 active sowings · 1 without a count",
    ),
  ).toBeVisible();
});

test("Explore names its maps on a phone or tablet", async () => {
  compactWidth();
  get.mockResolvedValue(summary);
  show("explore");
  expect(
    await screen.findByRole("link", { name: "Botanical identities 8 held" }),
  ).toBeVisible();
  const names = (list: string) =>
    within(screen.getByRole("list", { name: list }))
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));
  expect(names("Species")).toEqual([
    "#/identities",
    "#/taxonomy",
    "#/lineage",
    "#/enrichment",
  ]);
  expect(names("Maps")).toEqual([
    "#/geography",
    "#/map",
    "#/species-distribution",
    "#/native-ranges",
  ]);
  expect(names("Pictures")).toEqual(["#/media"]);
});

test("a failed count hides no link on a phone, and its notice follows them", async () => {
  compactWidth();
  get.mockRejectedValue(new Error("offline"));
  show("activity");
  const notice = await screen.findByText(/Counts could not be loaded/);
  const schedule = screen.getByRole("link", { name: "Schedule" });
  expect(before(schedule, notice)).toBe(true);
});

test.each([
  ["phone", true],
  ["computer", false],
])(
  "without a connection, on a %s, pages this device cannot open say so and stay links",
  async (_width, compact) => {
    if (compact) compactWidth();
    get.mockRejectedValue(new Error("offline"));
    show("collection", true);
    await waitFor(() => {
      expect(screen.queryByText("Loading counts…")).toBeNull();
    });
    // Same list as offlinePages.ts: the directories open, labels and spending do not.
    for (const name of ["Seeds", "Orders", "Acquisitions"])
      expect(tile(name)).not.toHaveTextContent("Needs connection");
    const marked = screen
      .getAllByRole("listitem")
      .filter((item) => item.textContent.includes("Needs connection"));
    expect(
      marked.map((item) =>
        within(item).getAllByRole("link")[0].getAttribute("href"),
      ),
    ).toEqual(["#/labels", "#/sourcing"]);
    // Counts that cannot be read are left out, without an error.
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
    expect(screen.queryByText("Count unavailable")).toBeNull();
  },
);

test("Collection overview uses compact grouped cards, explicit metric scopes/denominators, and zero extra fetches", async () => {
  get.mockResolvedValue({
    ...summary,
    counts: {
      active_seed_lots: 21,
      active_sowings: 3,
      active_plants: 44,
      active_plant_groups: 7,
      botanical_identities: 12,
      events: 50,
    },
    overview: {
      ...summary.overview,
      sowings_with_germination: 2,
      sowings_zero_germination: 0,
      sowings_unknown_germination: 1,
      next_seven_days: 4,
      overdue: 2,
    },
  });
  show("collection");
  const region = await screen.findByRole("region", {
    name: "Across Collection",
  });
  await waitFor(() => {
    expect(region).toHaveTextContent("Active items75");
  });
  expect(region).toHaveTextContent("cuttings and harvests separate");
  expect(region).toHaveTextContent("2 of 3 active sowings · 1 without a count");
  expect(
    within(region).getByRole("link", { name: "Work due this week" }),
  ).toHaveAttribute("href", "#/schedule?window=next_seven_days");
  expect(region).toHaveTextContent("next 7 days · 2 overdue");

  // Compact grouped cards grid on Collection only; zero extra fetches per tile.
  const lists = screen.getAllByRole("list");
  expect(lists).toHaveLength(3);
  for (const list of lists) {
    expect(list).toHaveClass("workspace-home__tiles--collection");
  }
  expect(get).toHaveBeenCalledTimes(1);
  for (const read of [native, origins, suppliers, orders, spending]) {
    expect(read).not.toHaveBeenCalled();
  }
  cleanup();

  // True zero collection keeps grounded zeros, omits ungrounded germination percentage,
  // and never invents counts for unsupported sections.
  get.mockResolvedValue({
    counts: {
      active_seed_lots: 0,
      active_sowings: 0,
      active_plants: 0,
      active_plant_groups: 0,
      botanical_identities: 0,
      events: 0,
    },
    recent_events: [],
    overview: emptyOverview,
  });
  show("collection");
  await waitFor(() => {
    expect(tile("Seeds")).toHaveTextContent("0 active seed lots");
  });
  const zeroRegion = screen.getByRole("region", { name: "Across Collection" });
  expect(within(zeroRegion).queryByText("Sowings with counts")).toBeNull();
  expect(within(tile("Cuttings")).queryByText(/\d/)).toBeNull();
  expect(within(tile("Harvests")).queryByText(/\d/)).toBeNull();
  expect(within(tile("Locations")).queryByText(/\d/)).toBeNull();
  expect(within(tile("Print labels")).queryByText(/\d/)).toBeNull();
});

test.each<[number, number, number, string, string, string]>([
  [1, 1, 1, "67%", "2 of 3", "1 without a count"],
  [0, 1, 0, "100%", "1 of 1", "0 without a count"],
  [0, 0, 2, "0%", "0 of 2", "2 without a count"],
])(
  "counts recorded germination including explicit zero (%i positive, %i zero, %i unknown)",
  async (positive, zero, unknown, percent, fraction, missingLabel) => {
    get.mockResolvedValue({
      ...summary,
      counts: { ...summary.counts, active_sowings: positive + zero + unknown },
      overview: {
        ...summary.overview,
        sowings_with_germination: positive,
        sowings_zero_germination: zero,
        sowings_unknown_germination: unknown,
      },
    });
    show("collection");
    const region = await screen.findByRole("region", {
      name: "Across Collection",
    });
    await waitFor(() => {
      expect(region).toHaveTextContent(`Sowings with counts${percent}`);
      expect(region).toHaveTextContent(
        `${fraction} active sowings · ${missingLabel}`,
      );
    });
  },
);
