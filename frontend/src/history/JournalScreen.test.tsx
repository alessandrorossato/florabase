import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import * as saved from "../saved-views/api";
import { savedViewHash } from "../saved-views/state";
import { acquireTestAuth } from "../test/auth";
import * as api from "./api";
import { JournalScreen } from "./JournalScreen";
import { dayGroups, dayHeading, entryText } from "./journalPresentation";
import { historyHash, parseHistoryState, readHistoryState } from "./state";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  getHistory: vi.fn(),
}));
vi.mock("../saved-views/api", () => ({
  listSavedViews: vi.fn(),
  createSavedView: vi.fn(),
  updateSavedView: vi.fn(),
  deleteSavedView: vi.fn(),
}));
const id = "01900000-0000-7000-8000-000000000001";
const other = "01900000-0000-7000-8000-000000000002";
const sessionExpired = vi.fn();
let auth: AuthContextValue;

function entry(overrides: Partial<api.HistoryEntry> = {}): api.HistoryEntry {
  return {
    key: `event:${id}`,
    category: "event",
    source_kind: "event",
    source_id: id,
    subtype: "observation",
    title: "Observation",
    context: "",
    primary: { kind: "plant", id, label: "Basil mother plant" },
    related: [],
    occurred_on: { precision: "day", year: 2026, month: 10, day: 7 },
    occurred_at: null,
    recorded_at: "2026-10-07T12:00:00Z",
    date_basis: "occurred",
    status: null,
    notes: "New leaves after the rain",
    identity: {
      kind: "botanical_identity",
      id: other,
      label: "Ocimum basilicum",
    },
    photo: null,
    photo_of: null,
    ...overrides,
  };
}
const response = (
  items = [entry()],
  total = items.length,
  offset = 0,
): api.HistoryResponse => ({ items, total, offset, limit: 50 });
const view = (overrides: Partial<saved.SavedView>): saved.SavedView => ({
  id,
  name: "View",
  surface: "events",
  state_version: 1,
  state: {},
  created_at: "2026-10-07T12:00:00Z",
  updated_at: "2026-10-07T12:00:00Z",
  compatibility: "supported",
  ...overrides,
});
const lastRequest = () => {
  const call = vi.mocked(api.getHistory).mock.lastCall;
  return { query: call?.[0].toString(), offset: call?.[1] };
};
function open(hash: string) {
  window.history.replaceState(null, "", `/${hash}`);
  return render(
    <AuthContext.Provider value={auth}>
      <JournalScreen />
    </AuthContext.Provider>,
  );
}
const scope = (name: string) =>
  within(screen.getByRole("group", { name: "Entries to show" })).getByRole(
    "button",
    { name },
  );

beforeEach(async () => {
  const acquired = await acquireTestAuth({
    session: { user_id: id },
    csrfToken: "csrf",
  });
  auth = { ...acquired.auth, sessionExpired };
  vi.mocked(api.getHistory).mockResolvedValue(response());
  vi.mocked(saved.listSavedViews).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test("the diary opens first and Everything keeps the search under the History address", async () => {
  const user = userEvent.setup();
  open("#/events?q=basil&category=care");
  await screen.findByText("New leaves after the rain");
  expect(
    screen.getByRole("heading", { name: "Journal", level: 1 }),
  ).toBeVisible();
  expect(scope("Diary")).toHaveAttribute("aria-pressed", "true");
  expect(lastRequest().query).toBe("scope=diary&q=basil&entry_type=care");
  expect(screen.getByRole("link", { name: "Add entry" })).toHaveAttribute(
    "href",
    "#/record?flow=journal",
  );

  await user.click(scope("Everything"));
  expect(window.location.hash).toBe("#/history?q=basil");
  expect(scope("Everything")).toHaveAttribute("aria-pressed", "true");
  await waitFor(() => {
    expect(lastRequest().query).toBe("q=basil");
  });
  await user.click(scope("Diary"));
  expect(window.location.hash).toBe("#/events?q=basil");
});

test("earlier History links and Back open the same page with their filters", async () => {
  open("#/history?category=harvest&subject_kind=plant&year=2025");
  await screen.findByText("New leaves after the rain");
  expect(scope("Everything")).toHaveAttribute("aria-pressed", "true");
  expect(lastRequest().query).toBe(
    "category=harvest&subject_kind=plant&year=2025",
  );
  expect(screen.getByRole("button", { name: "Filters (3)" })).toBeVisible();
  window.history.replaceState(null, "", "/#/events?category=status");
  fireEvent.popState(window);
  expect(scope("Diary")).toHaveAttribute("aria-pressed", "true");
  await waitFor(() => {
    expect(lastRequest().query).toBe("scope=diary&entry_type=status");
  });
});

test("each list shows its own saved views, with the addresses they had before", async () => {
  vi.mocked(saved.listSavedViews).mockImplementation((surface) =>
    Promise.resolve(
      surface === "events"
        ? [view({ name: "Losses", state: { category: "status" } })]
        : [
            view({
              id: other,
              name: "Material",
              surface: "history",
              state: { category: ["material"] },
            }),
          ],
    ),
  );
  const user = userEvent.setup();
  open("#/events");
  await user.click(await screen.findByRole("link", { name: "Losses" }));
  expect(window.location.hash).toBe("#/events?category=status");
  await user.click(scope("Everything"));
  await user.click(await screen.findByRole("link", { name: "Material" }));
  expect(window.location.hash).toBe("#/history?category=material");
  expect(screen.queryByRole("link", { name: "Losses" })).toBeNull();
});

test("saving a view in Everything stores a History view", async () => {
  vi.mocked(saved.createSavedView).mockResolvedValue(
    view({ surface: "history", state: { year: 2026 } }),
  );
  const user = userEvent.setup();
  open("#/history?year=2026");
  await user.click(await screen.findByRole("button", { name: "Save as view" }));
  const dialog = screen.getByRole("dialog", { name: "Save as view" });
  await user.type(within(dialog).getByLabelText(/name/i), "This year");
  await user.click(
    within(dialog).getByRole("button", { name: "Save as view" }),
  );
  await waitFor(() => {
    expect(saved.createSavedView).toHaveBeenCalledWith(
      expect.objectContaining({ surface: "history", state: { year: 2026 } }),
      "csrf",
      auth.capability,
    );
  });
});

test("filters, year validation and paging in Everything", async () => {
  vi.mocked(api.getHistory).mockImplementation((_filters, offset) =>
    Promise.resolve(response([entry()], 101, offset)),
  );
  const user = userEvent.setup();
  open("#/history");
  await screen.findByText("1 of 101 items");
  await user.click(screen.getByRole("button", { name: "Older" }));
  await screen.findByText("Page 2");
  expect(lastRequest().offset).toBe(50);
  await user.click(screen.getByRole("button", { name: "Filters" }));
  const drawer = screen.getByRole("dialog", { name: "Journal filters" });
  await user.click(within(drawer).getByRole("checkbox", { name: "Harvests" }));
  await user.click(within(drawer).getByRole("checkbox", { name: "Plant" }));
  const year = within(drawer).getByLabelText("Year");
  await user.type(year, "0");
  expect(screen.getByText("Enter a year from 1 to 9999.")).toBeVisible();
  await user.clear(year);
  await user.type(year, "2026");
  expect(year).toHaveFocus();
  expect(window.location.hash).toBe(
    "#/history?category=harvest&subject_kind=plant&year=2026",
  );
  await waitFor(() => {
    expect(lastRequest()).toEqual({
      query: "category=harvest&subject_kind=plant&year=2026",
      offset: 0,
    });
  });
  await user.click(within(drawer).getByRole("button", { name: "Done" }));
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(window.location.hash).toBe("#/history");
  await user.click(screen.getByRole("button", { name: "Filters" }));
  expect(screen.getByLabelText("Year")).toHaveValue("");
});

test("typing a search keeps the entries in place until the answer arrives", async () => {
  const user = userEvent.setup();
  open("#/events");
  await screen.findByText("New leaves after the rain");
  vi.mocked(api.getHistory).mockReturnValue(new Promise(() => undefined));
  await user.type(
    screen.getByRole("searchbox", { name: "Search Journal" }),
    "b",
  );
  expect(window.location.hash).toBe("#/events?q=b");
  expect(screen.getByText("New leaves after the rain")).toBeVisible();
  expect(screen.queryByText("Loading Journal…")).toBeNull();
});

test("loading, failure, retry, empty states and session expiry", async () => {
  vi.mocked(api.getHistory)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(response([]));
  const user = userEvent.setup();
  open("#/events");
  expect(screen.getByRole("status")).toHaveTextContent("Loading Journal");
  await screen.findByRole("alert");
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/No entries yet/)).toBeVisible();
  vi.mocked(api.getHistory).mockResolvedValueOnce(response([]));
  window.history.replaceState(null, "", "/#/events?q=nothing");
  fireEvent.popState(window);
  await screen.findByText("No entries match this search or filter.");
  vi.mocked(api.getHistory).mockRejectedValueOnce(new ApiError(401));
  fireEvent.popState(window);
  await waitFor(() => {
    expect(sessionExpired).toHaveBeenCalled();
  });
});

test("rows lead with the note or the fact, link their records and show long notes on request", async () => {
  const long = "Collected dry seed. ".repeat(30).trim();
  vi.mocked(api.getHistory).mockResolvedValue(
    response([
      entry({ notes: long }),
      entry({
        key: "event:move",
        subtype: "movement",
        notes: null,
        identity: null,
        related: [{ kind: "location", id: other, label: "Greenhouse bench" }],
      }),
      entry({
        key: "conversion:c",
        category: "material",
        source_kind: "conversion",
        title: "Seed lot created from stored seeds",
        notes: null,
        primary: { kind: "seed_lot", id, label: "Collected seeds" },
        related: [
          {
            kind: "harvest_inventory",
            id: other,
            harvest_id: id,
            label: "Stored seeds",
          },
        ],
        occurred_on: null,
        date_basis: "recorded",
        status: "reversed",
        identity: null,
      }),
      entry({
        key: "scheduled_activity:s",
        category: "schedule",
        source_kind: "scheduled_activity",
        title: "Scheduled work marked completed",
        context: "Completion recorded",
        notes: null,
        primary: { kind: "scheduled_activity", id, label: "Watering" },
        related: [{ kind: "location", id: other, label: "Greenhouse" }],
        occurred_on: null,
        date_basis: "recorded",
        identity: null,
      }),
    ]),
  );
  const user = userEvent.setup();
  open("#/history");
  const [note, move, conversion, task] = await screen.findAllByRole("article");
  expect(within(note).queryByText(long)).toBeNull();
  await user.click(within(note).getByRole("button", { name: "Show more" }));
  expect(within(note).getByText(long)).toBeVisible();
  expect(within(note).getByText("Observation")).toBeVisible();
  expect(
    within(note).getByRole("link", { name: "Basil mother plant" }),
  ).toHaveAttribute("href", `#/plants/${id}?tab=events`);
  expect(
    within(note).getByRole("link", { name: "Ocimum basilicum" }),
  ).toHaveAttribute("href", `#/identities/${other}`);

  expect(within(move).getByText("Moved to Greenhouse bench")).toBeVisible();
  expect(
    within(move).queryByRole("link", { name: "Greenhouse bench" }),
  ).toBeNull();
  expect(within(task).getByText("Done: Watering")).toBeVisible();
  expect(within(task).getByRole("link", { name: "Schedule" })).toBeVisible();
  expect(within(task).getByRole("link", { name: "Greenhouse" })).toBeVisible();
  expect(within(task).queryByText(/Moved to|Scheduled/)).toBeNull();
  expect(within(conversion).getByText("Reversed")).toBeVisible();
  expect(
    within(conversion).getByText(/shown on the day it was entered/),
  ).toBeVisible();
  expect(
    within(conversion).getByRole("link", { name: "Stored seeds" }),
  ).toHaveAttribute("href", `#/harvests/${id}?inventory=${other}`);
});

test("days read as Today, Yesterday or a date, and unknown days are never invented", () => {
  const day = (year: number, month?: number, date?: number) =>
    ({
      precision: date ? "day" : month ? "month" : "year",
      year,
      month: month ?? null,
      day: date ?? null,
    }) as const;
  const today = "2026-12-23";
  expect(dayHeading(day(2026, 12, 23), today)).toBe("Today");
  expect(dayHeading(day(2026, 12, 22), today)).toBe("Yesterday");
  expect(dayHeading(day(2026, 12, 21), today)).toBe("Monday 21 December");
  expect(dayHeading(day(2025, 12, 21), today)).toMatch(/21 December 2025$/);
  expect(dayHeading(day(2026, 11), today)).toContain("November 2026");
  expect(dayHeading(day(2026, 11), today)).toContain("not recorded");
  const groups = dayGroups(
    [
      entry(),
      entry({ key: "b", occurred_on: null, date_basis: "recorded" }),
      entry({ key: "c", occurred_on: day(2026) }),
    ],
    today,
  );
  expect(groups.map((group) => group.entries.length)).toEqual([2, 1]);
});

test("counts and measurements become the main text when there is no note", () => {
  expect(
    entryText(
      entry({ subtype: "measurement", notes: null, context: "Height: 12 cm" }),
    ),
  ).toEqual({
    main: "Height: 12 cm",
    isNote: false,
    kind: "Measurement",
    detail: null,
  });
  expect(entryText(entry({ subtype: "watering", notes: null }))).toEqual({
    main: "Watering",
    isNote: false,
    kind: null,
    detail: null,
  });
  expect(
    entryText(
      entry({
        source_kind: "rooting_observation",
        subtype: "rooted",
        notes: null,
        context: "3 rooted",
      }),
    ),
  ).toMatchObject({ main: "Rooted", detail: "3 rooted" });
});

test("canonical Everything state ignores invalid URL values and rejects transient keys", () => {
  expect(
    readHistoryState(
      "#/history?category=bad&category=harvest&category=event&year=0&subject_kind=bad",
    ),
  ).toEqual({
    q: "",
    category: ["event", "harvest"],
    year: "",
    subject_kind: [],
  });
  expect(
    historyHash(
      readHistoryState("#/history?year=0026&category=harvest&category=event"),
    ),
  ).toBe("#/history?category=event&category=harvest&year=26");
  expect(savedViewHash("history", 1, { subject_kind: "plant" })).toBe(
    "#/history?subject_kind=plant",
  );
  expect(savedViewHash("history", 1, { q: " basil ", year: 2026 })).toBe(
    "#/history?q=basil&year=2026",
  );
  expect(parseHistoryState({ year: 2026, offset: 50 })).toBeNull();
  expect(parseHistoryState({ q: "x".repeat(201) })).toBeNull();
  expect(savedViewHash("history", 1, { category: ["bad"] })).toBeNull();
  expect(savedViewHash("history", 2, { year: 2026 })).toBeNull();
  expect(savedViewHash("history", 1, {})).toBeNull();
});
