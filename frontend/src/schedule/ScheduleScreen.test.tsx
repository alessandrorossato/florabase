import { expectHeadingOrder } from "../test/headings";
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
import { AuthContext, type AuthContextValue } from "../auth/context";
import { ApiError } from "../auth/api";
import {
  applyServerCapabilities,
  resetServerCapabilities,
} from "../mobile/capabilities";
import * as runtime from "../mobile/runtime";
import { acquireTestAuth } from "../test/auth";
import * as api from "./api";
import { ScheduleScreen } from "./ScheduleScreen";
import { RecordTimeline } from "../timeline/RecordTimeline";
import {
  defaultState,
  localDay,
  readScheduleState,
  scheduleHash,
} from "./state";
vi.mock("./api", () => ({
  listSchedule: vi.fn(),
  listCalendar: vi.fn(),
  listPlanned: vi.fn(),
  listExpected: vi.fn(),
  getActivity: vi.fn(),
  getTarget: vi.fn(),
  listTargets: vi.fn(),
  writeActivity: vi.fn(),
  transitionActivity: vi.fn(),
  postponeActivity: vi.fn(),
  postponeLateActivities: vi.fn(),
  skipActivity: vi.fn(),
  stopRoutine: vi.fn(),
  undoCompleteActivity: vi.fn(),
}));
const id = "01900000-0000-7000-8000-000000000001";
const target: api.Target = {
  kind: "plant",
  id,
  label: "Basil",
  lifecycle: "active",
};
const expireSession = vi.fn();
let auth: AuthContextValue;
function item(overrides: Partial<api.Activity> = {}): api.Activity {
  return {
    id,
    activity_kind: "repot",
    title: "Repot basil",
    due_on: "2026-10-01",
    notes: "Future intention",
    status: "planned",
    version: 1,
    overdue: true,
    target: { kind: "plant", id, label: "Basil", lifecycle: "active" },
    linked_event_id: null,
    created_at: "2026-09-30T12:00:00Z",
    updated_at: "2026-09-30T12:00:00Z",
    completed_at: null,
    cancelled_at: null,
    ...overrides,
  };
}
function page(items = [item()]): api.SchedulePage {
  return {
    items,
    total: items.length,
    offset: 0,
    limit: 50,
    today: localDay(),
    overdue_count: 1,
    today_count: 0,
  };
}
function mount(content = <ScheduleScreen />) {
  return render(
    <AuthContext.Provider value={auth}>{content}</AuthContext.Provider>,
  );
}
beforeEach(async () => {
  // Exercise the beta.19 server compatibility contract (schedule-routines absent) across
  // all legacy Schedule tests; ScheduleRoutines.test.tsx covers beta.20 with the capability.
  vi.spyOn(runtime, "isNativeShell").mockReturnValue(true);
  applyServerCapabilities({
    serverVersion: "0.1.0-beta.19",
    capabilities: [
      "device-auth",
      "field-capture",
      "field-capture-drafts",
      "identity-cover-copy",
      "media-hide",
      "offline-actions",
      "offline-details",
    ],
  });
  const acquired = await acquireTestAuth({
    session: { user_id: id },
    csrfToken: "csrf",
  });
  auth = { ...acquired.auth, sessionExpired: expireSession };
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: false,
  } as MediaQueryList);
  window.history.replaceState(null, "", "/#/schedule");
  vi.mocked(api.listSchedule).mockResolvedValue(page());
  vi.mocked(api.listCalendar).mockResolvedValue(page());
  vi.mocked(api.listExpected).mockResolvedValue({
    items: [],
    capped: false,
    today: localDay(),
  });
  vi.mocked(api.listTargets).mockResolvedValue({ items: [target], total: 1 });
  vi.mocked(api.getTarget).mockResolvedValue(target);
  vi.mocked(api.writeActivity).mockResolvedValue(item());
  vi.mocked(api.transitionActivity).mockResolvedValue(
    item({ status: "completed", version: 2 }),
  );
  vi.mocked(api.getActivity).mockResolvedValue(item());
});
afterEach(() => {
  resetServerCapabilities();
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

test("active intentions show explicit due day, overdue and Activity purpose", async () => {
  mount();
  expect(
    await screen.findByRole("button", { name: "Repot basil" }),
  ).toBeVisible();
  expect(api.listSchedule).toHaveBeenCalledTimes(1);
  const overdue = screen.getByRole("region", { name: "Overdue" });
  expect(
    within(overdue).getByRole("heading", { name: "Overdue" }),
  ).toBeVisible();
  // The lateness is said once, as a day count, beside the date it was due.
  expect(within(overdue).getByText("2026-10-01")).toBeVisible();
  expect(within(overdue).getByText(/^\d+ days? overdue$/)).toBeVisible();
  expectHeadingOrder();
  expect(
    screen.getByText("Future work planned for your collection."),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Basil" })).toHaveAttribute(
    "href",
    `#/plants/${id}`,
  );
});
test("work due today sits in its own section and says so once", async () => {
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
  vi.mocked(api.listSchedule).mockResolvedValue(
    page([item({ due_on: today, overdue: false })]),
  );
  mount();
  const section = await screen.findByRole("region", { name: "Today" });
  expect(within(section).getAllByText(/due today/i)).toHaveLength(1);
  expect(
    screen.queryByRole("region", { name: "Overdue" }),
  ).not.toBeInTheDocument();
});
test("create a concrete future intention without any Event", async () => {
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByRole("button", { name: "Schedule activity" }));
  const d = screen.getByRole("dialog", { name: "Schedule activity" });
  await u.type(within(d).getByLabelText("Title"), "Check greenhouse");
  fireEvent.change(within(d).getByLabelText("Due date"), {
    target: { value: "2026-11-02" },
  });
  await u.click(within(d).getByRole("button", { name: "Save activity" }));
  await waitFor(() => {
    expect(api.writeActivity).toHaveBeenCalledWith(
      null,
      expect.objectContaining({
        title: "Check greenhouse",
        due_on: "2026-11-02",
        target: null,
      }),
      "csrf",
      auth.capability,
    );
  });
  expect(api.transitionActivity).not.toHaveBeenCalled();
});
test("reschedule uses current version and preserved typed target", async () => {
  const u = userEvent.setup();
  mount();
  await u.click(
    await screen.findByRole("button", { name: "Actions for Repot basil" }),
  );
  await u.click(
    await screen.findByRole("button", { name: "Edit / reschedule" }),
  );
  const d = screen.getByRole("dialog");
  fireEvent.change(within(d).getByLabelText("Due date"), {
    target: { value: "2026-11-09" },
  });
  await screen.findByRole("combobox", { name: "Target item" });
  await u.click(within(d).getByRole("button", { name: "Save activity" }));
  await waitFor(() => {
    expect(api.writeActivity).toHaveBeenCalledWith(
      id,
      expect.objectContaining({
        expected_version: 1,
        due_on: "2026-11-09",
        target: { kind: "plant", id },
      }),
      "csrf",
      auth.capability,
    );
  });
});
test("completion defaults to adding a Journal entry for an active plant", async () => {
  const u = userEvent.setup();
  mount();
  await u.click(
    await screen.findByRole("button", { name: "Complete Repot basil" }),
  );
  expect(screen.getByLabelText("Mark done and add to Journal")).toBeChecked();
  expect(screen.getByLabelText("Mark done only")).not.toBeChecked();
  expect(screen.getByLabelText("Actual occurrence date")).toHaveValue(
    localDay(),
  );
  fireEvent.change(screen.getByLabelText("Actual occurrence date"), {
    target: { value: "2026-10-08" },
  });
  await u.type(
    screen.getByLabelText("Journal entry notes"),
    "Repotted into larger pot",
  );
  await u.click(
    screen.getByRole("button", { name: "Mark done and add to Journal" }),
  );
  await waitFor(() => {
    expect(api.transitionActivity).toHaveBeenCalledWith(
      expect.objectContaining({ id, version: 1 }),
      "complete",
      "csrf",
      auth.capability,
      {
        kind: "repotting",
        occurred_on: "2026-10-08",
        notes: "Repotted into larger pot",
        destination_location_id: null,
      },
    );
  });
});
test("Mark done only still completes the activity without a Journal entry", async () => {
  const u = userEvent.setup();
  mount();
  await u.click(
    await screen.findByRole("button", { name: "Complete Repot basil" }),
  );
  expect(
    screen.getByText(/adds what happened to Journal by default/),
  ).toBeVisible();
  await u.click(screen.getByLabelText("Mark done only"));
  expect(screen.getByLabelText("Mark done only")).toBeChecked();
  expect(
    screen.getByLabelText("Mark done and add to Journal"),
  ).not.toBeChecked();
  await u.click(screen.getByRole("button", { name: "Mark done only" }));
  await waitFor(() => {
    expect(api.transitionActivity).toHaveBeenCalledWith(
      expect.objectContaining({ id, version: 1 }),
      "complete",
      "csrf",
      auth.capability,
      null,
    );
  });
});
test.each([
  ["whole-collection", null],
  ["inactive", { ...target, lifecycle: "transferred" }],
])(
  "a %s target completes only and offers no Journal option",
  async (_label, rowTarget) => {
    vi.mocked(api.listSchedule).mockResolvedValue(
      page([item({ target: rowTarget })]),
    );
    const u = userEvent.setup();
    mount();
    await u.click(
      await screen.findByRole("button", { name: "Complete Repot basil" }),
    );
    expect(
      screen.queryByLabelText("Mark done and add to Journal"),
    ).not.toBeInTheDocument();
    // One outcome: no Journal-by-default intro and no lone radio, only the explanation.
    expect(
      screen.queryByText(/adds what happened to Journal by default/),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.getByText(/completes without a Journal entry/)).toBeVisible();
    await u.click(screen.getByRole("button", { name: "Mark done only" }));
    await waitFor(() => {
      expect(api.transitionActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id, version: 1 }),
        "complete",
        "csrf",
        auth.capability,
        null,
      );
    });
  },
);
test("movement completion cannot submit without its destination", async () => {
  vi.mocked(api.listSchedule).mockResolvedValue(
    page([item({ activity_kind: "move", title: "Move basil" })]),
  );
  const u = userEvent.setup();
  mount();
  await u.click(
    await screen.findByRole("button", { name: "Complete Move basil" }),
  );
  expect(screen.getByLabelText("Mark done and add to Journal")).toBeChecked();
  expect(
    screen.getByRole("button", { name: "Mark done and add to Journal" }),
  ).toBeDisabled();
  expect(api.transitionActivity).not.toHaveBeenCalled();
});
test("every Complete button names its activity", async () => {
  vi.mocked(api.listSchedule).mockResolvedValue(
    page([
      item({ id: `${id}-1`, title: "Water basil" }),
      item({ id: `${id}-2`, title: "Repot mint" }),
    ]),
  );
  mount();
  expect(
    await screen.findByRole("button", { name: "Complete Water basil" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Complete Repot mint" }),
  ).toBeVisible();
  expect(screen.getAllByRole("button", { name: /^Complete / })).toHaveLength(2);
});
test("cancel confirmation retains planning evidence and sends version", async () => {
  const u = userEvent.setup();
  mount();
  await u.click(
    await screen.findByRole("button", { name: "Actions for Repot basil" }),
  );
  await u.click(await screen.findByRole("button", { name: "Cancel activity" }));
  expect(screen.getByText(/remain available under Cancelled/)).toBeVisible();
  await u.click(screen.getByRole("button", { name: "Confirm cancellation" }));
  await waitFor(() => {
    expect(api.transitionActivity).toHaveBeenCalledWith(
      expect.objectContaining({ version: 1 }),
      "cancel",
      "csrf",
      auth.capability,
      null,
    );
  });
});
test("stale save preserves entries and offers current server reload", async () => {
  vi.mocked(api.writeActivity).mockRejectedValueOnce(new ApiError(409));
  const u = userEvent.setup();
  mount();
  await u.click(
    await screen.findByRole("button", { name: "Actions for Repot basil" }),
  );
  await u.click(
    await screen.findByRole("button", { name: "Edit / reschedule" }),
  );
  await screen.findByRole("combobox", { name: "Target item" });
  await u.clear(screen.getByLabelText("Title"));
  await u.type(screen.getByLabelText("Title"), "My correction");
  await u.click(screen.getByRole("button", { name: "Save activity" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("changed");
  expect(screen.getByLabelText("Title")).toHaveValue("My correction");
  vi.mocked(api.getActivity).mockResolvedValueOnce(
    item({ version: 2, title: "Another operator's correction" }),
  );
  await u.click(
    screen.getByRole("button", { name: "Reload current activity" }),
  );
  await waitFor(() => {
    expect(screen.getByLabelText("Title")).toHaveValue(
      "Another operator's correction",
    );
  });
});
test("contextual create resolves exact selected target", async () => {
  window.history.replaceState(
    null,
    "",
    `/#/schedule?target_kind=plant&target_id=${id}&action=create`,
  );
  mount();
  const d = await screen.findByRole("dialog", { name: "Schedule activity" });
  expect(within(d).getByLabelText("Target type")).toHaveValue("plant");
  expect(
    await screen.findByRole("combobox", { name: "Target item" }),
  ).toHaveValue("Basil");
  expect(api.getTarget).toHaveBeenCalledWith(
    "plant",
    id,
    auth.capability,
    expect.any(AbortSignal),
  );
});
test("filters have deterministic URLs and Back/Forward restores query", async () => {
  const u = userEvent.setup();
  mount();
  await u.click(screen.getByRole("button", { name: /^Filters/ }));
  await u.selectOptions(screen.getByLabelText("Date window"), "overdue");
  expect(window.location.hash).toBe("#/schedule?window=overdue");
  await u.click(screen.getByRole("checkbox", { name: "Completed" }));
  expect(window.location.hash).toBe(
    "#/schedule?status=planned&status=completed&window=overdue",
  );
  window.history.replaceState(null, "", "/#/schedule?window=today");
  fireEvent(window, new PopStateEvent("popstate"));
  expect(screen.getByLabelText("Date window")).toHaveValue("today");
});
test("completed and cancelled evidence remains inspectable with no write actions", async () => {
  vi.mocked(api.listSchedule).mockResolvedValue(
    page([item({ status: "completed", overdue: false })]),
  );
  window.history.replaceState(null, "", "/#/schedule?status=completed");
  mount();
  await screen.findByRole("button", { name: "Repot basil" });
  expect(
    screen.queryByRole("button", { name: "Complete Repot basil" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("Completed without a Journal entry")).toBeVisible();
});
test("keyboard modal closes with Escape and returns focus", async () => {
  const u = userEvent.setup();
  mount();
  const button = screen.getByRole("button", { name: "Schedule activity" });
  button.focus();
  await u.keyboard("{Enter}");
  expect(screen.getByRole("dialog")).toBeVisible();
  expect(screen.getByLabelText("Title")).toHaveFocus();
  await u.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(button).toHaveFocus();
});
test("errors, retry and empty state remain usable", async () => {
  vi.mocked(api.listSchedule).mockRejectedValueOnce(new ApiError(500));
  mount();
  await screen.findByRole("alert");
  vi.mocked(api.listSchedule).mockResolvedValueOnce(page([]));
  fireEvent.click(screen.getByRole("button", { name: "Retry Schedule" }));
  expect(await screen.findByText("No planned activities yet.")).toBeVisible();
});
test("bounded entity and Dashboard summaries link to canonical Schedule filters", async () => {
  mount(<RecordTimeline kind="plant" id={id} />);
  await screen.findByRole("link", { name: "Repot basil" });
  expect(api.listSchedule).toHaveBeenCalledWith(
    expect.objectContaining({ target_kind: ["plant"], target_id: id }),
    0,
    3,
    auth.capability,
    expect.any(AbortSignal),
  );
  expect(
    screen.getByRole("link", { name: "Schedule activity" }),
  ).toHaveAttribute(
    "href",
    `#/schedule?target_kind=plant&target_id=${id}&action=create`,
  );
});
test("URL parser rejects unsupported manager dimensions and invalid targets", () => {
  expect(
    readScheduleState(
      "#/schedule?status=overdue&target_id=broken&priority=high",
    ),
  ).toEqual(defaultState);
  expect(
    scheduleHash({
      ...defaultState,
      activity_kind: ["repot"],
      target_kind: ["plant"],
      q: " basil ",
    }),
  ).toBe("#/schedule?activity_kind=repot&target_kind=plant&q=basil");
});

test("date groups and displayed day use the same returned projection across midnight", async () => {
  const response = page([item({ due_on: "2026-01-02", overdue: false })]);
  response.today = "2026-01-02";
  vi.mocked(api.listSchedule).mockResolvedValue(response);
  mount();
  expect(
    await screen.findByRole("heading", { name: "Today", level: 2 }),
  ).toBeVisible();
  expect(screen.queryByText(/Local day:/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Overdue", level: 2 }),
  ).not.toBeInTheDocument();
});

test("expired read session invokes the established authentication recovery once", async () => {
  vi.mocked(api.listSchedule).mockRejectedValueOnce(new ApiError(401));
  mount();
  await waitFor(() => {
    expect(expireSession).toHaveBeenCalledTimes(1);
  });
  expect(
    screen.queryByText("Florabase could not load Schedule."),
  ).not.toBeInTheDocument();
});

test("editing a retained inactive target keeps its actual lifecycle label", async () => {
  const inactive = { ...target, lifecycle: "transferred" };
  vi.mocked(api.listSchedule).mockResolvedValue(
    page([item({ target: inactive })]),
  );
  vi.mocked(api.listTargets).mockResolvedValue({ items: [inactive], total: 1 });
  const user = userEvent.setup();
  mount();
  await user.click(
    await screen.findByRole("button", { name: "Actions for Repot basil" }),
  );
  await user.click(
    await screen.findByRole("button", { name: "Edit / reschedule" }),
  );
  expect(
    await screen.findByText("Current selection is transferred."),
  ).toBeVisible();
  expect(
    screen.queryByText("Current selection is retired."),
  ).not.toBeInTheDocument();
  expect(
    within(screen.getByRole("dialog")).getByRole("combobox", {
      name: "Target item",
    }),
  ).toHaveValue("Basil");
});

function calendarRoute(extra = "") {
  window.history.replaceState(
    null,
    "",
    `/#/schedule?view=calendar&month=2026-10${extra}`,
  );
}

test("List and Calendar share filters, link URLs and restore browser state", async () => {
  window.history.replaceState(
    null,
    "",
    "/#/schedule?window=overdue&activity_kind=repot&q=basil",
  );
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole("link", { name: "Calendar" }));
  // The single toggle now offers the other view.
  expect(screen.getByRole("link", { name: "Agenda" })).toBeInTheDocument();
  expect(window.location.hash).toContain(
    "window=overdue&activity_kind=repot&q=basil&view=calendar",
  );
  await waitFor(() => {
    expect(api.listCalendar).toHaveBeenCalledWith(
      expect.objectContaining({
        window: "overdue",
        activity_kind: ["repot"],
        q: "basil",
      }),
      auth.capability,
      expect.any(AbortSignal),
    );
  });
  await user.click(screen.getByRole("link", { name: "Agenda" }));
  expect(window.location.hash).toBe(
    "#/schedule?window=overdue&activity_kind=repot&q=basil",
  );
  calendarRoute("&status=cancelled&date=2026-10-15");
  fireEvent(window, new PopStateEvent("popstate"));
  // The single toggle now offers the other view.
  expect(screen.getByRole("link", { name: "Agenda" })).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /Thursday, 15 October 2026/ }),
  ).toHaveAttribute("aria-pressed", "true");
});

test("month navigation crosses year boundary and Today returns to local month/day", async () => {
  calendarRoute();
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole("button", { name: "Next month" }));
  expect(screen.getByRole("heading", { name: "November 2026" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Next month" }));
  await user.click(screen.getByRole("button", { name: "Next month" }));
  expect(screen.getByRole("heading", { name: "January 2027" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Previous month" }));
  expect(screen.getByRole("heading", { name: "December 2026" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Today" }));
  expect(window.location.hash).toContain(
    `month=${localDay().slice(0, 7)}&date=${localDay()}`,
  );
  expect(screen.getByRole("button", { name: /, today,/ })).toHaveAttribute(
    "aria-current",
    "date",
  );
});

test("overflow is bounded, day drawer reveals every item and keyboard returns focus", async () => {
  calendarRoute();
  vi.mocked(api.listCalendar).mockResolvedValue(
    page(
      Array.from({ length: 6 }, (_, i) =>
        item({
          id: `${id}-${String(i)}`,
          title: `Work ${String(i)}`,
          due_on: "2026-10-01",
        }),
      ),
    ),
  );
  const user = userEvent.setup();
  mount();
  const more = await screen.findByRole("button", {
    name: "4 more activities on Thursday, 1 October 2026",
  });
  expect(
    within(screen.getByRole("table")).getAllByRole("button", { name: /^Work/ }),
  ).toHaveLength(2);
  more.focus();
  await user.keyboard("{Enter}");
  const drawer = screen.getByRole("dialog", {
    name: "Scheduled work · Thursday, 1 October 2026",
  });
  expect(
    within(drawer).getByRole("button", { name: "Close day" }),
  ).toHaveFocus();
  expect(within(drawer).getAllByRole("button", { name: /^Work/ })).toHaveLength(
    6,
  );
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(more).toHaveFocus();
  expect(api.listCalendar).toHaveBeenCalledTimes(1);
});

test("calendar counts use the singular for one activity and the plural for two", async () => {
  calendarRoute();
  vi.mocked(api.listCalendar).mockResolvedValue(page([item()]));
  const first = mount();
  expect(
    await screen.findByText("1 planned activity in this month"),
  ).toBeVisible();
  expect(
    screen.getByRole("button", {
      name: "Thursday, 1 October 2026, 1 planned activity",
    }),
  ).toBeInTheDocument();
  first.unmount();
  vi.mocked(api.listCalendar).mockResolvedValue(
    page([item(), item({ id: `${id}-2`, title: "Water basil" })]),
  );
  mount();
  expect(
    await screen.findByText("2 planned activities in this month"),
  ).toBeVisible();
  expect(
    screen.getByRole("button", {
      name: "Thursday, 1 October 2026, 2 planned activities",
    }),
  ).toBeInTheDocument();
});

test("selected-date create and day actions reuse versioned Schedule dialogs including conflicts", async () => {
  calendarRoute();
  const user = userEvent.setup();
  mount();
  const day = await screen.findByRole("button", {
    name: /Thursday, 1 October 2026,/,
  });
  await user.click(day);
  let drawer = screen.getByRole("dialog");
  await user.click(
    within(drawer).getByRole("button", { name: "Add activity" }),
  );
  let form = screen.getByRole("dialog", { name: "Schedule activity" });
  expect(within(form).getByLabelText("Due date")).toHaveValue("2026-10-01");
  await user.type(within(form).getByLabelText("Title"), "Day planning");
  await user.click(within(form).getByRole("button", { name: "Save activity" }));
  await waitFor(() => {
    expect(api.writeActivity).toHaveBeenCalledWith(
      null,
      expect.objectContaining({ due_on: "2026-10-01", title: "Day planning" }),
      "csrf",
      auth.capability,
    );
  });
  drawer = screen.getByRole("dialog", { name: /Scheduled work/ });
  await user.click(
    await within(drawer).findByRole("button", {
      name: "Actions for Repot basil",
    }),
  );
  await within(drawer).findByRole("button", { name: "Edit / reschedule" });
  await user.click(
    within(drawer).getByRole("button", { name: "Edit / reschedule" }),
  );
  form = screen.getByRole("dialog", { name: "Edit / reschedule activity" });
  await within(form).findByRole("combobox", { name: "Target item" });
  fireEvent.change(within(form).getByLabelText("Due date"), {
    target: { value: "2026-11-01" },
  });
  vi.mocked(api.writeActivity).mockRejectedValueOnce(new ApiError(409));
  await user.click(within(form).getByRole("button", { name: "Save activity" }));
  expect(await within(form).findByRole("alert")).toHaveTextContent("changed");
  expect(within(form).getByLabelText("Due date")).toHaveValue("2026-11-01");
  expect(api.writeActivity).toHaveBeenLastCalledWith(
    id,
    expect.objectContaining({ expected_version: 1, due_on: "2026-11-01" }),
    "csrf",
    auth.capability,
  );
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(
    within(drawer).getByRole("button", { name: "Actions for Repot basil" }),
  ).toHaveFocus();
  await user.click(
    within(drawer).getByRole("button", { name: "Complete Repot basil" }),
  );
  await user.click(screen.getByLabelText("Mark done only"));
  await user.click(screen.getByRole("button", { name: "Mark done only" }));
  await waitFor(() => {
    expect(api.transitionActivity).toHaveBeenCalledWith(
      expect.objectContaining({ version: 1 }),
      "complete",
      "csrf",
      auth.capability,
      null,
    );
  });
  await user.click(
    await within(drawer).findByRole("button", {
      name: "Actions for Repot basil",
    }),
  );
  await within(drawer).findByRole("button", { name: "Cancel activity" });
  await user.click(
    within(drawer).getByRole("button", { name: "Cancel activity" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Confirm cancellation" }),
  );
  await waitFor(() => {
    expect(api.transitionActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ version: 1 }),
      "cancel",
      "csrf",
      auth.capability,
      null,
    );
  });
});

test("terminal calendar evidence uses explicit state and no completion actions", async () => {
  calendarRoute("&status=cancelled");
  vi.mocked(api.listCalendar).mockResolvedValue(
    page([item({ status: "cancelled", overdue: false })]),
  );
  const user = userEvent.setup();
  mount();
  await user.click(
    await screen.findByRole("button", { name: /Thursday, 1 October 2026,/ }),
  );
  const drawer = screen.getByRole("dialog");
  expect(
    within(drawer).getByText("Cancelled", { selector: ".ui-badge" }),
  ).toBeVisible();
  expect(
    within(drawer).queryByRole("button", { name: "Complete Repot basil" }),
  ).not.toBeInTheDocument();
});

test("mobile day selection exposes inline work and date prefill without a modal", async () => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
  try {
    calendarRoute();
    const user = userEvent.setup();
    mount();
    await user.click(
      await screen.findByRole("button", { name: /Thursday, 1 October 2026,/ }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const agenda = screen.getByRole("region", {
      name: "Scheduled work, Thursday, 1 October 2026",
    });
    expect(
      within(agenda).getByRole("button", { name: "Repot basil" }),
    ).toBeVisible();
    await user.click(
      within(agenda).getByRole("button", { name: "Add activity" }),
    );
    expect(screen.getByLabelText("Due date")).toHaveValue("2026-10-01");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("mobile day panel opens only on selection and closes without changing month, date or filters", async () => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
  try {
    calendarRoute();
    const user = userEvent.setup();
    mount();
    const day = await screen.findByRole("button", {
      name: /Thursday, 1 October 2026,/,
    });
    expect(
      screen.queryByRole("region", {
        name: "Scheduled work, Thursday, 1 October 2026",
      }),
    ).not.toBeInTheDocument();
    await user.click(day);
    const panel = screen.getByRole("region", {
      name: "Scheduled work, Thursday, 1 October 2026",
    });
    const address = window.location.hash;
    await user.click(within(panel).getByRole("button", { name: "Close day" }));
    expect(
      screen.queryByRole("region", {
        name: "Scheduled work, Thursday, 1 October 2026",
      }),
    ).not.toBeInTheDocument();
    expect(window.location.hash).toBe(address);
    expect(day).toHaveAttribute("aria-pressed", "true");
  } finally {
    vi.unstubAllGlobals();
  }
});

function phoneMedia() {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({ matches: query.includes("max-width") })),
  );
  return vi.spyOn(HTMLElement.prototype, "scrollIntoView");
}

test("phone day selection by touch moves focus to the announced panel and Close day returns it", async () => {
  const scrollIntoView = phoneMedia();
  try {
    calendarRoute("&activity_kind=water");
    const user = userEvent.setup();
    mount();
    const day = await screen.findByRole("button", {
      name: /Thursday, 1 October 2026,/,
    });
    await user.pointer({ keys: "[TouchA]", target: day });
    const panel = screen.getByRole("region", {
      name: "Scheduled work, Thursday, 1 October 2026",
    });
    const heading = within(panel).getByRole("heading", {
      name: "Thursday, 1 October 2026",
    });
    expect(heading).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(panel);
    expect(scrollIntoView).toHaveBeenCalledWith({
      block: "nearest",
      behavior: "smooth",
    });
    const address = window.location.hash;
    expect(address).toContain("date=2026-10-01");
    await user.pointer({
      keys: "[TouchA]",
      target: within(panel).getByRole("button", { name: "Close day" }),
    });
    expect(screen.queryByRole("region", { name: /Scheduled work/ })).toBeNull();
    expect(day).toHaveFocus();
    expect(day).toHaveAttribute("aria-pressed", "true");
    expect(window.location.hash).toBe(address);
    expect(window.location.hash).toContain("activity_kind=water");
    expect(window.location.hash).toContain("month=2026-10");
  } finally {
    vi.unstubAllGlobals();
    scrollIntoView.mockRestore();
  }
});

test("phone day panel is reachable and dismissible from the keyboard alone", async () => {
  const scrollIntoView = phoneMedia();
  try {
    calendarRoute();
    const user = userEvent.setup();
    mount();
    const day = await screen.findByRole("button", {
      name: /Thursday, 1 October 2026,/,
    });
    day.focus();
    await user.keyboard("{Enter}");
    const panel = screen.getByRole("region", {
      name: "Scheduled work, Thursday, 1 October 2026",
    });
    expect(within(panel).getByRole("heading", { level: 3 })).toHaveFocus();
    await user.tab();
    expect(
      within(panel).getByRole("button", { name: "Close day" }),
    ).toHaveFocus();
    await user.tab();
    expect(
      within(panel).getByRole("button", { name: "Add activity" }),
    ).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: /Scheduled work/ })).toBeNull();
    expect(day).toHaveFocus();
    const next = screen.getByRole("button", {
      name: /Friday, 2 October 2026,/,
    });
    next.focus();
    await user.keyboard(" ");
    expect(
      screen.getByRole("heading", {
        name: "Friday, 2 October 2026",
      }),
    ).toHaveFocus();
  } finally {
    vi.unstubAllGlobals();
    scrollIntoView.mockRestore();
  }
});

test("phone day panel opened from the address does not move focus or scroll", async () => {
  const scrollIntoView = phoneMedia();
  try {
    calendarRoute("&date=2026-10-01");
    mount();
    expect(
      await screen.findByRole("region", {
        name: "Scheduled work, Thursday, 1 October 2026",
      }),
    ).toBeInTheDocument();
    expect(document.body).toHaveFocus();
    expect(scrollIntoView).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    scrollIntoView.mockRestore();
  }
});

test("Escape in a row's action menu closes the menu, not the phone day panel", async () => {
  const scrollIntoView = phoneMedia();
  try {
    calendarRoute();
    const user = userEvent.setup();
    mount();
    await user.click(
      await screen.findByRole("button", { name: /Thursday, 1 October 2026,/ }),
    );
    const panel = screen.getByRole("region", {
      name: "Scheduled work, Thursday, 1 October 2026",
    });
    const menu = within(panel).getByRole("button", {
      name: "Actions for Repot basil",
    });
    await user.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(panel).toBeInTheDocument();
  } finally {
    vi.unstubAllGlobals();
    scrollIntoView.mockRestore();
  }
});

test("Calendar loading, retry, empty filtered period and reset preserve presentation", async () => {
  calendarRoute("&activity_kind=water");
  vi.mocked(api.listCalendar).mockRejectedValueOnce(new ApiError(500));
  mount();
  expect(
    screen.getAllByText("Loading scheduled activities…").length,
  ).toBeGreaterThan(0);
  await screen.findByRole("alert");
  vi.mocked(api.listCalendar).mockResolvedValue(page([]));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByText("No activities match this month and its filters."),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(window.location.hash).toBe(
    "#/schedule?status=planned&status=completed&status=cancelled&view=calendar&month=2026-10",
  );
});

test("calendar target uses scientific typography only on exact scientific fields", async () => {
  calendarRoute();
  vi.mocked(api.listCalendar).mockResolvedValue(
    page([
      item({
        target: {
          kind: "botanical_identity",
          id,
          label: "Ocimum basilicum ‘Genovese’",
          lifecycle: null,
          scientific_name: "Ocimum basilicum",
          cultivar_name: "Genovese",
        },
      }),
    ]),
  );
  const user = userEvent.setup();
  mount();
  await user.click(
    await screen.findByRole("button", { name: /Thursday, 1 October 2026,/ }),
  );
  const drawer = screen.getByRole("dialog");
  const name = within(drawer).getByText("Ocimum basilicum");
  expect(name.tagName).toBe("I");
  expect(name).toHaveClass("scientific-name");
  expect(name).not.toHaveTextContent("Genovese");
  expect(
    within(drawer).getByRole("link", { name: "Ocimum basilicum ‘Genovese’" }),
  ).toBeVisible();
});

test.each([0, 1, 50])(
  "target results with %i records suppress pagination",
  async (total) => {
    vi.mocked(api.listTargets).mockResolvedValue({
      items: total ? [target] : [],
      total,
    });
    mount();
    await userEvent.click(
      screen.getByRole("button", { name: "Schedule activity" }),
    );
    fireEvent.change(
      within(screen.getByRole("dialog")).getByLabelText("Target type"),
      {
        target: { value: "plant" },
      },
    );
    const group = await screen.findByRole("group", { name: "Target item" });
    expect(
      await within(group).findByText(
        `${String(total)} matching ${total === 1 ? "item" : "items"}`,
      ),
    ).toBeVisible();
    expect(
      within(group).getByRole("searchbox", { name: "Find collection item" }),
    ).toBeVisible();
    expect(
      within(group).getByRole("combobox", { name: "Target item" }),
    ).toBeVisible();
    expect(
      within(group).queryByRole("navigation", { name: "Target item pages" }),
    ).not.toBeInTheDocument();
    expect(
      within(group).queryByRole("button", { name: "Next items" }),
    ).not.toBeInTheDocument();
  },
);

test("target pages remain bounded and preserve selection while server search resets offset", async () => {
  const other = {
    ...target,
    id: "01900000-0000-7000-8000-000000000002",
    label: "Aloe",
  };
  vi.mocked(api.listTargets)
    .mockResolvedValueOnce({ items: [target], total: 51 })
    .mockResolvedValueOnce({ items: [other], total: 51 })
    .mockResolvedValue({ items: [target], total: 1 });
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole("button", { name: "Schedule activity" }));
  fireEvent.change(
    within(screen.getByRole("dialog")).getByLabelText("Target type"),
    {
      target: { value: "plant" },
    },
  );
  const group = await screen.findByRole("group", { name: "Target item" });
  await within(group).findByText("51 matching items");
  const picker = within(group).getByRole("combobox", { name: "Target item" });
  await user.click(picker);
  await user.click(
    within(screen.getByRole("dialog")).getByRole("option", { name: "Basil" }),
  );
  const nav = within(group).getByRole("navigation", {
    name: "Target item pages",
  });
  expect(
    within(nav).getByRole("button", { name: "Previous items" }),
  ).toBeDisabled();
  await user.click(within(nav).getByRole("button", { name: "Next items" }));
  await within(group).findByText("Page 2");
  const secondNav = within(group).getByRole("navigation", {
    name: "Target item pages",
  });
  expect(
    within(secondNav).getByRole("button", { name: "Next items" }),
  ).toBeDisabled();
  expect(
    within(secondNav).getByRole("button", { name: "Previous items" }),
  ).toBeEnabled();
  expect(
    within(group).getByRole("combobox", { name: "Target item" }),
  ).toHaveValue("Basil");
  expect(api.listTargets).toHaveBeenLastCalledWith(
    "plant",
    "",
    50,
    auth.capability,
    expect.any(AbortSignal),
  );
  await user.type(
    within(group).getByRole("searchbox", { name: "Find collection item" }),
    "b",
  );
  await waitFor(() => {
    expect(api.listTargets).toHaveBeenLastCalledWith(
      "plant",
      "b",
      0,
      auth.capability,
      expect.any(AbortSignal),
    );
  });
  await within(group).findByText("1 matching item");
  expect(
    within(group).getByRole("combobox", { name: "Target item" }),
  ).toHaveValue("Basil");
});

test("Calendar reset stays in the toolbar and preserves its month/day and browser history", async () => {
  calendarRoute(
    "&status=completed&window=later&activity_kind=repot&target_kind=plant&q=missing&date=2026-10-14",
  );
  vi.mocked(api.listCalendar).mockResolvedValue(page([]));
  mount();
  await screen.findByText("No activities match this month and its filters.");
  const controls = screen.getByRole("group", { name: "Active filters" });
  expect(
    within(controls).getByRole("button", { name: "Remove status filter" }),
  ).toBeVisible();
  const reset = screen.getByRole("button", { name: "Clear filters" });
  expect(screen.getAllByRole("button", { name: "Clear filters" })).toHaveLength(
    1,
  );
  const push = vi.spyOn(window.history, "pushState");
  await userEvent.click(reset);
  expect(window.location.hash).toBe(
    "#/schedule?status=planned&status=completed&status=cancelled&q=missing&view=calendar&month=2026-10&date=2026-10-14",
  );
  expect(push).toHaveBeenCalledWith(null, "", window.location.hash);
  expect(
    screen.queryByRole("button", { name: "Clear filters" }),
  ).not.toBeInTheDocument();
  push.mockRestore();
});

test("Calendar period changes preserve the active planned status filter", async () => {
  calendarRoute();
  mount();
  await userEvent.click(screen.getByRole("button", { name: "Next month" }));
  expect(window.location.hash).toBe("#/schedule?view=calendar&month=2026-11");
  expect(screen.getByRole("button", { name: "Clear filters" })).toBeVisible();
  expect(
    screen.getByRole("navigation", { name: "Planning dates" }),
  ).toContainElement(screen.getByRole("button", { name: "Today" }));
});

test("empty planned List is compact, truthful and offers status reset", async () => {
  vi.mocked(api.listSchedule).mockResolvedValue(page([]));
  mount();
  expect(await screen.findByText("No planned activities yet.")).toBeVisible();
  expect(
    screen.queryByRole("navigation", { name: "Schedule pages" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Clear filters" })).toBeVisible();
  expect(screen.queryByText("Page 1")).not.toBeInTheDocument();
  expect(api.listSchedule).toHaveBeenCalledTimes(1);
});

test("empty filtered List resets all filters from the shared toolbar", async () => {
  window.history.replaceState(
    null,
    "",
    "/#/schedule?status=completed&q=missing",
  );
  vi.mocked(api.listSchedule)
    .mockResolvedValueOnce(page([]))
    .mockResolvedValueOnce(page([item({ status: "completed" })]))
    .mockResolvedValueOnce(page([item({ status: "completed" })]));
  mount();
  expect(
    await screen.findByText("No activities match these filters."),
  ).toBeVisible();
  expect(
    screen.queryByRole("navigation", { name: "Schedule pages" }),
  ).not.toBeInTheDocument();
  await userEvent.click(
    await screen.findByRole("button", { name: "Clear filters" }),
  );
  expect(window.location.hash).toBe(
    "#/schedule?status=planned&status=completed&status=cancelled&q=missing",
  );
  expect(api.listSchedule).toHaveBeenCalledWith(
    expect.objectContaining({ status: ["completed"], q: "", window: "all" }),
    0,
    1,
    auth.capability,
    expect.any(AbortSignal),
  );
});

test("empty underlying List stays truthful while toolbar offers active-filter reset", async () => {
  window.history.replaceState(null, "", "/#/schedule?q=missing");
  vi.mocked(api.listSchedule).mockResolvedValue(page([]));
  mount();
  expect(await screen.findByText("No planned activities yet.")).toBeVisible();
  expect(api.listSchedule).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: "Clear filters" })).toBeVisible();
  expect(
    screen.getByRole("searchbox", { name: "Search Schedule" }),
  ).toHaveValue("missing");
});

test.each(["completed", "cancelled"] as const)(
  "empty %s status does not claim there are no ScheduledActivity records",
  async (status) => {
    window.history.replaceState(null, "", `/#/schedule?status=${status}`);
    vi.mocked(api.listSchedule).mockResolvedValue(page([]));
    mount();
    expect(await screen.findByText(`No ${status} activities.`)).toBeVisible();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeVisible();
  },
);

test("List pagination is retained only for multiple populated pages", async () => {
  vi.mocked(api.listSchedule).mockResolvedValue({ ...page(), total: 51 });
  mount();
  expect(
    await screen.findByRole("navigation", { name: "Schedule pages" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
});

test("a concurrently emptied last List page returns to existing activities", async () => {
  vi.mocked(api.listSchedule)
    .mockResolvedValueOnce({ ...page(), total: 51 })
    .mockResolvedValueOnce({ ...page([]), total: 50 })
    .mockResolvedValueOnce({ ...page(), total: 50 });
  mount();
  await userEvent.click(await screen.findByRole("button", { name: "Next" }));
  expect(
    await screen.findByRole("heading", { name: "50 activities" }),
  ).toBeVisible();
  expect(api.listSchedule).toHaveBeenLastCalledWith(
    expect.anything(),
    0,
    50,
    auth.capability,
    expect.any(AbortSignal),
    undefined,
  );
  expect(
    screen.queryByText("No planned activities yet."),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("navigation", { name: "Schedule pages" }),
  ).not.toBeInTheDocument();
});

test.each(["Escape", "backdrop", "Cancel"])(
  "pristine create closes via %s and returns focus",
  async (via) => {
    const user = userEvent.setup();
    mount();
    const trigger = screen.getByRole("button", { name: "Schedule activity" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Schedule activity" });
    // Interior clicks must not count as backdrop dismissal.
    fireEvent.click(dialog, { clientX: 0, clientY: 0 });
    expect(dialog).toBeVisible();
    if (via === "Escape") await user.keyboard("{Escape}");
    else if (via === "backdrop")
      fireEvent.click(dialog, { clientX: -1, clientY: -1 });
    else
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(
      screen.queryByRole("dialog", {
        name: "Discard unsaved activity changes?",
      }),
    ).not.toBeInTheDocument();
  },
);

test.each(["Escape", "backdrop", "Cancel"])(
  "dirty create protects entries via %s until explicit discard",
  async (via) => {
    const user = userEvent.setup();
    mount();
    const trigger = screen.getByRole("button", { name: "Schedule activity" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Schedule activity" });
    await user.type(
      within(dialog).getByLabelText("Title"),
      "Keep this intention",
    );
    async function dismiss() {
      if (via === "Escape") await user.keyboard("{Escape}");
      else if (via === "backdrop")
        fireEvent.click(dialog, { clientX: -1, clientY: -1 });
      else
        await user.click(
          within(dialog).getByRole("button", { name: "Cancel" }),
        );
    }
    await dismiss();
    expect(
      screen.getByRole("dialog", { name: "Discard unsaved activity changes?" }),
    ).toBeVisible();
    expect(dialog).toBeVisible();
    expect(within(dialog).getByLabelText("Title")).toHaveValue(
      "Keep this intention",
    );
    expect(api.writeActivity).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Continue editing" }));
    expect(within(dialog).getByLabelText("Title")).toHaveValue(
      "Keep this intention",
    );
    await dismiss();
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  },
);

test("edit date changes are protected and reverting them restores pristine dismissal", async () => {
  const user = userEvent.setup();
  mount();
  const trigger = await screen.findByRole("button", {
    name: "Actions for Repot basil",
  });
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Edit / reschedule" }));
  const dialog = screen.getByRole("dialog");
  fireEvent.change(within(dialog).getByLabelText("Due date"), {
    target: { value: "2026-11-05" },
  });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(dialog).toBeVisible();
  expect(within(dialog).getByLabelText("Due date")).toHaveValue("2026-11-05");
  await user.click(screen.getByRole("button", { name: "Continue editing" }));
  fireEvent.change(within(dialog).getByLabelText("Due date"), {
    target: { value: "2026-10-01" },
  });
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("dialog", { name: "Discard unsaved activity changes?" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

test("pending save cannot dismiss or submit twice and successful save returns focus", async () => {
  const user = userEvent.setup();
  let resolve: (activity: api.Activity) => void = () => {
    throw new Error("save not started");
  };
  vi.mocked(api.writeActivity).mockReturnValueOnce(
    new Promise((r) => {
      resolve = r;
    }),
  );
  mount();
  const trigger = screen.getByRole("button", { name: "Schedule activity" });
  await user.click(trigger);
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByLabelText("Title"), "Save one intention");
  await user.click(
    within(dialog).getByRole("button", { name: "Save activity" }),
  );
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
  await user.keyboard("{Escape}");
  fireEvent.click(dialog, { clientX: -1, clientY: -1 });
  const form = dialog.querySelector("form");
  if (!form) throw new Error("Activity form is missing");
  fireEvent.submit(form);
  expect(dialog).toBeVisible();
  expect(api.writeActivity).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByRole("dialog", { name: "Discard unsaved activity changes?" }),
  ).not.toBeInTheDocument();
  resolve(item());
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  expect(trigger).toHaveFocus();
});

test.each(["Escape", "backdrop"])(
  "dismiss discard confirmation with %s keeps the draft and its focus",
  async (via) => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole("button", { name: "Schedule activity" }));
    const title = screen.getByLabelText("Title");
    await user.type(title, "Do not discard");
    await user.keyboard("{Escape}");
    const confirmation = screen.getByRole("dialog", {
      name: "Discard unsaved activity changes?",
    });
    expect(
      screen.getByRole("button", { name: "Continue editing" }),
    ).toHaveFocus();
    if (via === "Escape") await user.keyboard("{Escape}");
    else fireEvent.click(confirmation, { clientX: -1, clientY: -1 });
    expect(confirmation).not.toBeInTheDocument();
    expect(title).toHaveValue("Do not discard");
    expect(title).toHaveFocus();
    expect(api.writeActivity).not.toHaveBeenCalled();
  },
);

test("Schedule PageTools search and filter drawer preserve query across views and reset", async () => {
  const user = userEvent.setup();
  mount();
  await screen.findByRole("button", { name: "Repot basil" });
  const toolbar = screen.getByRole("group", { name: "Schedule toolbar" });
  expect(toolbar.closest("header")).not.toBeNull();
  expect(
    screen.getByRole("link", { name: /^(Agenda|Calendar)$/ }).closest("header"),
  ).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Saved views" }),
  ).not.toBeInTheDocument();
  const search = within(toolbar).getByRole("searchbox", {
    name: "Search Schedule",
  });
  expect(search).toHaveAttribute("maxlength", "200");
  await user.type(search, "basil");
  expect(window.location.hash).toBe("#/schedule?q=basil");
  await waitFor(() => {
    expect(api.listSchedule).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: "basil" }),
      0,
      50,
      auth.capability,
      expect.any(AbortSignal),
      undefined,
    );
  });
  await user.click(screen.getByRole("button", { name: "Filters (1)" }));
  const drawer = screen.getByRole("dialog", { name: "Schedule filters" });
  await user.click(within(drawer).getByRole("checkbox", { name: "Inspect" }));
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "Filters (2)" })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(window.location.hash).toBe(
    "#/schedule?status=planned&status=completed&status=cancelled&q=basil",
  );
  expect(search).toHaveValue("basil");
  await user.click(screen.getByRole("link", { name: "Calendar" }));
  await waitFor(() => {
    expect(api.listCalendar).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: "basil", view: "calendar" }),
      auth.capability,
      expect.any(AbortSignal),
    );
  });
  window.history.replaceState(
    null,
    "",
    "#/schedule?q=bench&view=calendar&month=2026-11",
  );
  fireEvent.popState(window);
  expect(search).toHaveValue("bench");
  await waitFor(() => {
    expect(api.listCalendar).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: "bench", month: "2026-11" }),
      auth.capability,
      expect.any(AbortSignal),
    );
  });
});

test("row overflow supports outside, Escape, arrows, and focus before versioned edit", async () => {
  const user = userEvent.setup();
  mount();
  const trigger = await screen.findByRole("button", {
    name: "Actions for Repot basil",
  });
  expect(
    screen.queryByRole("button", { name: "Edit / reschedule" }),
  ).not.toBeInTheDocument();
  await user.click(trigger);
  await user.click(screen.getByRole("heading", { name: "Schedule" }));
  expect(
    screen.queryByRole("navigation", {
      name: "Activity actions for Repot basil",
    }),
  ).not.toBeInTheDocument();
  await waitFor(() => {
    expect(trigger).toHaveFocus();
  });
  await user.keyboard("{ArrowDown}");
  await waitFor(() => {
    expect(
      screen.getByRole("button", { name: "Edit / reschedule" }),
    ).toHaveFocus();
  });
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("button", { name: "Cancel activity" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Edit / reschedule" }));
  await screen.findByRole("combobox", { name: "Target item" });
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

test("Calendar row menu stays within the modal and Escape closes only the menu", async () => {
  calendarRoute();
  const user = userEvent.setup();
  mount();
  await user.click(
    await screen.findByRole("button", { name: /Thursday, 1 October 2026,/ }),
  );
  const drawer = screen.getByRole("dialog", { name: /Scheduled work/ });
  const trigger = within(drawer).getByRole("button", {
    name: "Actions for Repot basil",
  });
  await user.click(trigger);
  const menu = screen.getByRole("navigation", {
    name: "Activity actions for Repot basil",
  });
  expect(menu.closest("dialog")).toBe(drawer);
  await user.click(
    within(menu).getByRole("button", { name: "Cancel activity" }),
  );
  const confirmation = screen.getByRole("dialog", {
    name: "Cancel activity",
  });
  await user.keyboard("{Escape}");
  expect(confirmation).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  await user.keyboard("{ArrowDown}");
  await waitFor(() => {
    expect(
      within(drawer).getByRole("button", { name: "Edit / reschedule" }),
    ).toHaveFocus();
  });
  await user.keyboard("{Escape}");
  expect(drawer).toBeVisible();
  expect(trigger).toHaveFocus();
});

test("checkbox combinations count dimensions, reset preserves period/search and local headings retain the switcher", async () => {
  calendarRoute("&q=basil&date=2026-10-14");
  const user = userEvent.setup();
  mount();
  await screen.findByRole("heading", { name: "October 2026" });
  await user.click(screen.getByRole("button", { name: "Filters (1)" }));
  const drawer = screen.getByRole("dialog", { name: "Schedule filters" });
  await user.click(within(drawer).getByRole("checkbox", { name: "Completed" }));
  await user.click(within(drawer).getByRole("checkbox", { name: "Water" }));
  await user.click(within(drawer).getByRole("checkbox", { name: "Inspect" }));
  await user.click(within(drawer).getByRole("checkbox", { name: "Plant" }));
  await user.click(within(drawer).getByRole("checkbox", { name: "Seed lot" }));
  await user.selectOptions(
    within(drawer).getByLabelText("Date window"),
    "today",
  );
  expect(
    screen.getByRole("button", { name: "Filters (4)" }),
  ).toBeInTheDocument();
  expect(readScheduleState().status).toEqual(["planned", "completed"]);
  expect(readScheduleState().activity_kind).toEqual(["water", "inspect"]);
  expect(readScheduleState().target_kind).toEqual(["seed_lot", "plant"]);
  await user.click(
    within(drawer).getByRole("button", { name: "Reset filters" }),
  );
  expect(readScheduleState()).toEqual({
    ...defaultState,
    status: [],
    view: "calendar",
    month: "2026-10",
    date: "2026-10-14",
    q: "basil",
  });
  for (const name of [
    "Botanical identity",
    "Seed lot",
    "Sowing",
    "Plant",
    "Plant group",
    "Location",
  ]) {
    await user.click(within(drawer).getByRole("checkbox", { name }));
  }
  // Every typed target still excludes valid untargeted plans: one restricting dimension.
  expect(
    screen.getByRole("button", { name: "Filters (1)" }),
  ).toBeInTheDocument();
  await user.click(
    within(drawer).getByRole("button", { name: "Reset filters" }),
  );
  await user.click(within(drawer).getByRole("button", { name: "Done" }));
  expect(screen.getByRole("button", { name: "Filters" })).toHaveFocus();
  const calendarHeading = screen.getByRole("heading", {
    name: "October 2026",
  }).parentElement;
  if (!calendarHeading) throw new Error("Missing local Calendar heading");
  expect(calendarHeading).toContainElement(
    screen.getByRole("link", { name: /^(Agenda|Calendar)$/ }),
  );
  await user.click(screen.getByRole("link", { name: "Agenda" }));
  expect(readScheduleState().date).toBe("2026-10-14");
  expect(readScheduleState().month).toBe("2026-10");
  expect(
    screen.getByRole("navigation", { name: "Planning dates" }),
  ).toBeInTheDocument();
  expect(
    screen
      .getByRole("link", { name: /^(Agenda|Calendar)$/ })
      .closest(".schedule-view-heading"),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: "Calendar" }));
  expect(
    screen.getByRole("button", { name: /Wednesday, 14 October 2026/ }),
  ).toHaveAttribute("aria-pressed", "true");
});
