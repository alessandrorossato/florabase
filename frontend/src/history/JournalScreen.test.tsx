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
import * as bulkCareApi from "../bulk/careApi";
import * as eventsApi from "../events/api";
import { LookOnlyContext } from "../components/lookOnly";
import {
  FieldOutboxContext,
  type OutboxContextValue,
} from "../field-capture/outbox/context";
import * as capabilities from "../mobile/capabilities";
import { acquireTestAuth } from "../test/auth";
import * as api from "./api";
import { JournalScreen } from "./JournalScreen";
import {
  careGroupHeading,
  dayGroups,
  dayHeading,
  entryText,
  groupDayEntries,
} from "./journalPresentation";
import {
  journalHash,
  journalParams,
  readJournalState,
  savedJournalState,
} from "./journalState";
import { historyHash, parseHistoryState, readHistoryState } from "./state";

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  getHistory: vi.fn(),
}));
vi.mock("../events/api", async (original) => ({
  ...(await original<typeof import("../events/api")>()),
  getEvent: vi.fn(),
  updateEvent: vi.fn(),
  deleteEvent: vi.fn(),
}));
vi.mock("../bulk/careApi", async (original) => ({
  ...(await original<typeof import("../bulk/careApi")>()),
  undoBulkCare: vi.fn(),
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
    batch_id: null,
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
  await screen.findByText("1 of 101 entries");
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

test("same-day care entries group on the loaded page, show Show all past six, and keep entry counts", async () => {
  const user = userEvent.setup();
  const batchId = "01900000-0000-7000-8000-000000000099";
  const watered = Array.from({ length: 7 }, (_, i) =>
    entry({
      key: `event:01900000-0000-7000-8000-00000000001${String(i)}`,
      source_id: `01900000-0000-7000-8000-00000000001${String(i)}`,
      subtype: "watering",
      title: "Watering",
      notes: null,
      batch_id: batchId,
      primary: {
        kind: "plant",
        id: `01900000-0000-7000-8000-00000000002${String(i)}`,
        label: `Hoya #${String(i + 1)}`,
      },
    }),
  );
  // Across a page boundary: total is 9 entries, page 1 has 7.
  vi.mocked(api.getHistory).mockResolvedValueOnce(response(watered, 9, 0));
  open("#/events");
  await screen.findByText("Watered 7 plants");
  expect(screen.getByText("7 of 9 entries")).toBeVisible();
  expect(screen.getByRole("link", { name: "Hoya #1" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Hoya #6" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Hoya #7" })).toBeNull();

  // Clicking "Show all" opens the group to show all 7 individual entries with their own actions.
  await user.click(screen.getByRole("button", { name: "Show all" }));
  expect(screen.getByRole("link", { name: "Hoya #7" })).toBeVisible();
  expect(
    screen.getByRole("button", { name: "More actions for Hoya #7" }),
  ).toBeVisible();

  // Non-groupable entries: own photo, measurement/context, or different status stay separate.
  const mixed = groupDayEntries([
    entry({ key: "a", subtype: "watering", notes: null, photo_of: "entry" }),
    entry({ key: "b", subtype: "watering", notes: null, photo_of: "record" }),
    entry({ key: "c", subtype: "watering", notes: null, status: "applied" }),
    entry({
      key: "d",
      subtype: "watering",
      notes: null,
      context: "Stage: In flower",
    }),
    entry({
      key: "e",
      subtype: "watering",
      notes: null,
      primary: { kind: "plant", id: other, label: "Hoya" },
    }),
  ]);
  // Only b and e group together; a (own photo), c (status), d (context) stay separate.
  expect(mixed.map((row) => row.type)).toEqual([
    "entry",
    "care_group",
    "entry",
    "entry",
  ]);
});

test("a plant watered twice in a day counts once in the group, and alone makes no group", () => {
  const watering = (key: string, plantId: string, label: string) =>
    entry({
      key,
      subtype: "watering",
      notes: null,
      primary: { kind: "plant", id: plantId, label },
    });
  const [group] = groupDayEntries([
    watering("a", id, "Basil"),
    watering("b", other, "Hoya"),
    watering("c", id, "Basil"),
  ]);
  if (group.type !== "care_group") throw new Error("expected a group");
  expect(careGroupHeading(group.kind, group.records)).toBe("Watered 2 plants");
  expect(group.records.map(({ key }) => key)).toEqual(["a", "b"]);
  expect(group.entries.map(({ key }) => key)).toEqual(["a", "b", "c"]);

  expect(
    groupDayEntries([
      watering("a", id, "Basil"),
      watering("b", id, "Basil"),
    ]).map(({ type }) => type),
  ).toEqual(["entry", "entry"]);
});

test("editing inside an expanded care group saves via shared form and keeps page offset", async () => {
  const user = userEvent.setup();
  const id1 = "01900000-0000-7000-8000-000000000011";
  const id2 = "01900000-0000-7000-8000-000000000012";
  const page2 = [
    entry({
      key: `event:${id1}`,
      source_id: id1,
      subtype: "watering",
      title: "Watering",
      notes: null,
      primary: { kind: "plant", id: id1, label: "Hoya #1" },
    }),
    entry({
      key: `event:${id2}`,
      source_id: id2,
      subtype: "watering",
      title: "Watering",
      notes: null,
      primary: { kind: "plant", id: id2, label: "Hoya #2" },
    }),
  ];
  vi.mocked(api.getHistory)
    .mockResolvedValueOnce(response([entry()], 60, 0))
    .mockResolvedValue(response(page2, 60, 50));

  const fullEvent: eventsApi.EventResponse = {
    id: id1,
    target: {
      type: "plant",
      id: id1,
      label: "Hoya #1",
      lifecycle: "active",
      primary_photo: null,
      botanical_identity: {
        id: other,
        display_label: "Hoya carnosa",
      },
    },
    kind: "watering",
    occurred_on: { precision: "day", year: 2026, month: 10, day: 7 },
    notes: null,
    destination_location_id: null,
    destination_location: null,
    recipient: null,
    resulting_plant_id: null,
    resulting_plant: null,
    measurement: null,
    measurement_corrections: [],
    phenology: null,
    harvest_id: null,
    harvest_title: null,
    harvest_primary_photo: null,
    operation_kind: null,
    operation_status: null,
    created_at: "2026-10-07T12:00:00Z",
    updated_at: "2026-10-07T12:00:00Z",
  };
  vi.mocked(eventsApi.getEvent).mockResolvedValue(fullEvent);
  vi.mocked(eventsApi.updateEvent).mockResolvedValue({
    ...fullEvent,
    notes: "Rainwater only",
  });

  open("#/events");
  await screen.findByText("New leaves after the rain");
  await user.click(screen.getByRole("button", { name: "Older" }));
  await screen.findByText("Watered 2 plants");
  expect(lastRequest().offset).toBe(50);

  await user.click(screen.getByRole("button", { name: "Show entries" }));
  await user.click(
    screen.getByRole("button", { name: "More actions for Hoya #1" }),
  );
  await user.click(screen.getByRole("menuitem", { name: "Edit entry" }));
  const notesField = await screen.findByLabelText("Notes");
  await user.type(notesField, "Rainwater only");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await screen.findByText("Journal entry changes were saved.");
  expect(eventsApi.updateEvent).toHaveBeenCalledWith(
    id1,
    expect.objectContaining({ kind: "watering", notes: "Rainwater only" }),
    "csrf",
    auth.capability,
  );
  // Reload stayed on page 2 (offset 50).
  expect(lastRequest().offset).toBe(50);
});

test("entry menu shows Edit, Plan a follow-up, Open, Delete according to entry rules and handles conflicts", async () => {
  const user = userEvent.setup();
  const harvestEntry = entry({
    key: `harvest:${other}`,
    category: "harvest",
    source_kind: "harvest",
    source_id: other,
    subtype: "harvest",
    title: "Harvest recorded",
    notes: null,
    primary: { kind: "harvest", id: other, label: "Autumn pods" },
  });
  vi.mocked(api.getHistory).mockResolvedValue(
    response([entry(), harvestEntry]),
  );
  vi.mocked(eventsApi.deleteEvent).mockRejectedValueOnce(
    new ApiError(409, null, {
      detail: {
        code: "event_retained_by_schedule",
        message: "Linked to schedule",
      },
    }),
  );

  open("#/history");
  await screen.findByText("New leaves after the rain");

  // Ordinary plant Event has Edit, Plan a follow-up, Open the plant, Delete.
  await user.click(
    screen.getByRole("button", { name: "More actions for Basil mother plant" }),
  );
  expect(screen.getByRole("menuitem", { name: "Edit entry" })).toBeVisible();
  expect(
    screen.getByRole("menuitem", { name: "Plan a follow-up" }),
  ).toHaveAttribute(
    "href",
    `#/schedule?target_kind=plant&target_id=${id}&action=create`,
  );
  expect(
    screen.getByRole("menuitem", { name: "Open the plant" }),
  ).toHaveAttribute("href", `#/plants/${id}?tab=events`);

  // Delete shows ConfirmDialog and translates 409 conflict refusal.
  await user.click(screen.getByRole("menuitem", { name: "Delete entry" }));
  await user.click(screen.getByRole("button", { name: "Delete entry" }));
  await screen.findByText(/completed scheduled activity/i);
  await user.click(screen.getByRole("button", { name: "Cancel" }));

  // Harvest fact has no Edit, no Delete, no Plan a follow-up (harvest is not a Schedule target),
  // and keeps its link to the Harvest page.
  await user.click(
    screen.getByRole("button", { name: "More actions for Autumn pods" }),
  );
  expect(screen.queryByRole("menuitem", { name: "Edit entry" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Delete entry" })).toBeNull();
  expect(
    screen.queryByRole("menuitem", { name: "Plan a follow-up" }),
  ).toBeNull();
  expect(
    screen.getByRole("menuitem", { name: "Open the harvest" }),
  ).toHaveAttribute("href", `#/harvests/${other}`);
});

test("bulk care group can be undone via undoBulkCare; unbatched group cannot", async () => {
  const user = userEvent.setup();
  const batchId = "01900000-0000-7000-8000-000000000088";
  const batched = [
    entry({
      key: "event:1",
      source_id: "01900000-0000-7000-8000-000000000001",
      subtype: "watering",
      notes: null,
      batch_id: batchId,
      primary: { kind: "plant", id: id, label: "Plant A" },
    }),
    entry({
      key: "event:2",
      source_id: "01900000-0000-7000-8000-000000000002",
      subtype: "watering",
      notes: null,
      batch_id: batchId,
      primary: { kind: "plant", id: other, label: "Plant B" },
    }),
  ];
  vi.mocked(api.getHistory).mockResolvedValue(response(batched));
  vi.mocked(bulkCareApi.undoBulkCare).mockResolvedValue({
    batch_id: batchId,
    deleted_count: 2,
    kept_count: 0,
    kept: [],
  });

  open("#/events");
  await screen.findByText("Watered 2 plants");
  await user.click(
    screen.getByRole("button", { name: "More actions for Watered 2 plants" }),
  );
  await user.click(screen.getByRole("menuitem", { name: "Undo bulk care" }));
  expect(
    screen.getByText(/also those not shown on this page or hidden by a filter/),
  ).toBeVisible();
  vi.mocked(api.getHistory).mockResolvedValue(response([]));
  await user.click(screen.getByRole("button", { name: "Undo bulk care" }));
  const notice = await screen.findByText("Removed 2 entries from this batch.");
  // The group and its menu are gone, so the keyboard continues from the message.
  await waitFor(() => {
    expect(notice.closest(".journal-notice")).toHaveFocus();
  });
  expect(bulkCareApi.undoBulkCare).toHaveBeenCalledWith(
    batchId,
    "csrf",
    auth.capability,
  );
});

test("dates filter works in Diary and Everything, preserves legacy year, and stays out of saved views", async () => {
  const user = userEvent.setup();
  open("#/history?year=2024");
  await screen.findByText("New leaves after the rain");

  const dateSelect = screen.getByLabelText("Dates");
  expect(dateSelect).toHaveValue("year:2024");
  expect(lastRequest().query).toBe("year=2024");

  // Switch to custom date range; URL stores from/to, API gets occurred_from/occurred_to,
  // and savedJournalState omits date ranges.
  await user.selectOptions(dateSelect, "custom");
  fireEvent.change(screen.getByLabelText("From"), {
    target: { value: "2026-06-01" },
  });
  fireEvent.change(screen.getByLabelText("To"), {
    target: { value: "2026-06-30" },
  });
  await waitFor(() => {
    expect(lastRequest().query).toBe(
      "occurred_from=2026-06-01&occurred_to=2026-06-30",
    );
  });
  expect(window.location.hash).toBe("#/history?from=2026-06-01&to=2026-06-30");

  // State round-trip and saved view exclusion checks.
  const parsed = readJournalState("#/events?dates=this_month&q=hoya");
  expect(parsed).toMatchObject({
    scope: "diary",
    q: "hoya",
    datePreset: "this_month",
  });
  expect(journalHash(parsed)).toBe("#/events?q=hoya&dates=this_month");
  expect(savedJournalState(parsed)).toEqual({ q: "hoya" });
  expect(journalParams(parsed, "2026-02-15").toString()).toBe(
    "scope=diary&q=hoya&occurred_from=2026-02-01&occurred_to=2026-02-28",
  );
});

test("a server without Journal dates gets no date control and no date request", async () => {
  const capSpy = vi
    .spyOn(capabilities, "useServerCapability")
    .mockImplementation((name) => name !== "history-dates");
  open("#/events?dates=this_month&q=hoya");
  await screen.findByText("New leaves after the rain");
  expect(screen.queryByLabelText("Dates")).toBeNull();
  expect(lastRequest().query).toBe("scope=diary&q=hoya");
  capSpy.mockRestore();
});

test("quick line respects field-capture capability, read-only demo, and offline mode", async () => {
  // Normal mode with field-capture enabled: all 5 links visible.
  open("#/events");
  await screen.findByText("New leaves after the rain");
  expect(screen.getByText("What happened today?")).toBeVisible();
  expect(screen.getByRole("link", { name: "Note" })).toHaveAttribute(
    "href",
    "#/record?flow=journal&kind=observation",
  );
  expect(screen.getByRole("link", { name: "Watered" })).toHaveAttribute(
    "href",
    "#/record?flow=journal&kind=watering",
  );
  expect(screen.getByRole("link", { name: "Fertilized" })).toHaveAttribute(
    "href",
    "#/record?flow=journal&kind=feeding",
  );
  expect(screen.getByRole("link", { name: "Repotted" })).toHaveAttribute(
    "href",
    "#/record?flow=journal&kind=repotting",
  );
  expect(screen.getByRole("link", { name: "Photo" })).toHaveAttribute(
    "href",
    "#/field-capture",
  );
  cleanup();

  // Without field-capture capability: Photo is hidden, the other 4 stay.
  const capSpy = vi
    .spyOn(capabilities, "useServerCapability")
    .mockImplementation((name) => name !== "field-capture");
  window.history.replaceState(null, "", "/#/events");
  render(
    <AuthContext.Provider value={auth}>
      <JournalScreen />
    </AuthContext.Provider>,
  );
  await screen.findByText("New leaves after the rain");
  expect(screen.getByRole("link", { name: "Watered" })).toBeVisible();
  expect(screen.queryByRole("link", { name: "Photo" })).toBeNull();
  capSpy.mockRestore();
  cleanup();

  // Offline mode (LookOnlyProvider + offline action saver): quick line works, Edit/Delete hidden.
  const user = userEvent.setup();
  const offlineOutbox = {
    scope: { serverUrl: "http://localhost", userId: id },
    entries: [],
    waitingCount: 0,
    waitingDraftCount: 0,
    needsAttentionCount: 0,
    flushing: false,
    pausedForAuth: false,
    storageUnavailable: false,
    enqueueCapture: vi.fn(),
    enqueueDraft: vi.fn(),
    updateEntryForRetry: vi.fn(),
    saveAction: vi.fn(),
    replaceAction: vi.fn(),
    resolvePartialAction: vi.fn(),
    discardAction: vi.fn(),
    settleAction: vi.fn(),
    discardEntry: vi.fn(),
    sendNow: vi.fn(),
    retryEntry: vi.fn(),
    getEntryWithPhoto: vi.fn(),
    refresh: vi.fn(),
  } satisfies OutboxContextValue;
  window.history.replaceState(null, "", "/#/events");
  render(
    <AuthContext.Provider value={auth}>
      <LookOnlyContext.Provider value={true}>
        <FieldOutboxContext.Provider value={offlineOutbox}>
          <JournalScreen />
        </FieldOutboxContext.Provider>
      </LookOnlyContext.Provider>
    </AuthContext.Provider>,
  );
  await screen.findByText("New leaves after the rain");
  expect(screen.getByRole("link", { name: "Watered" })).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "More actions for Basil mother plant" }),
  );
  expect(screen.queryByRole("menuitem", { name: "Edit entry" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Delete entry" })).toBeNull();
  cleanup();

  // Read-only demo: quick line hidden.
  const demoAuth = await acquireTestAuth({
    session: { user_id: id, demo_readonly: true },
    csrfToken: "csrf",
  });
  window.history.replaceState(null, "", "/#/events");
  render(
    <AuthContext.Provider value={{ ...demoAuth.auth, sessionExpired }}>
      <JournalScreen />
    </AuthContext.Provider>,
  );
  await screen.findByText("New leaves after the rain");
  expect(screen.queryByText("What happened today?")).toBeNull();
});
