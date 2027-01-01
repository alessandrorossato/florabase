import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import {
  applyServerCapabilities,
  resetServerCapabilities,
} from "../mobile/capabilities";
import * as runtime from "../mobile/runtime";
import * as offlineActions from "../offline-actions/useActions";
import { allDestinations } from "../shell/navigation";
import * as settingsApi from "../settings/api";
import { acquireTestAuth } from "../test/auth";
import * as api from "./api";
import { RoutinesScreen } from "./RoutinesScreen";
import { ScheduleScreen } from "./ScheduleScreen";
import { localDay } from "./state";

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
  undoCompleteActivity: vi.fn(),
  listRoutines: vi.fn(),
  getRoutine: vi.fn(),
  pauseRoutine: vi.fn(),
  resumeRoutine: vi.fn(),
  stopRoutine: vi.fn(),
}));

vi.mock("../settings/api", () => ({
  getApplicationSettings: vi.fn(),
}));

const PLANT_ID = "01900000-0000-7000-8000-000000000010";
const ACT_ID = "01900000-0000-7000-8000-000000000011";
const ROUTINE_ID = "01900000-0000-7000-8000-000000000012";
const NEXT_ID = "01900000-0000-7000-8000-000000000013";

const plantTarget: api.Target = {
  kind: "plant",
  id: PLANT_ID,
  label: "Citrus limon #1",
  lifecycle: "active",
};

const routineSummary: api.RoutineSummary = {
  id: ROUTINE_ID,
  every: 3,
  unit: "day",
  counts_from: "done",
  months: null,
  ends_on: null,
  anchor_day: 27,
  state: "active",
  version: 1,
};

function makeActivity(overrides: Partial<api.Activity> = {}): api.Activity {
  return {
    id: ACT_ID,
    activity_kind: "water",
    title: "Water",
    due_on: "2026-12-25",
    planned_for: "2026-12-25",
    completed_on: null,
    notes: "Rainwater",
    status: "planned",
    version: 1,
    overdue: true,
    target: plantTarget,
    linked_event_id: null,
    linked_batch_id: null,
    next_activity_id: null,
    routine: routineSummary,
    created_at: "2026-12-20T12:00:00Z",
    updated_at: "2026-12-20T12:00:00Z",
    completed_at: null,
    cancelled_at: null,
    ...overrides,
  };
}

function makeRoutine(
  overrides: Partial<api.RoutineListItem> = {},
): api.RoutineListItem {
  return {
    id: ROUTINE_ID,
    every: 3,
    unit: "day",
    counts_from: "done",
    months: null,
    ends_on: null,
    anchor_day: 27,
    state: "active",
    version: 1,
    created_at: "2026-12-20T12:00:00Z",
    updated_at: "2026-12-20T12:00:00Z",
    activity_kind: "water",
    title: "Water",
    notes: "Rainwater",
    target: plantTarget,
    last_done_on: "2026-12-22",
    next_activity: makeActivity(),
    completed_count: 4,
    ...overrides,
  };
}

let auth: AuthContextValue;

beforeEach(async () => {
  const acquired = await acquireTestAuth({
    session: { user_id: PLANT_ID },
    csrfToken: "csrf-test",
  });
  auth = acquired.auth;
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: false,
  } as MediaQueryList);
  window.history.replaceState(null, "", "/#/schedule");
  vi.mocked(settingsApi.getApplicationSettings).mockResolvedValue({
    public_qr_base_url: null,
    default_label_preset: "small",
    accession_template: null,
    default_currency: null,
    media_default_attribution: null,
    media_default_licence_label: null,
    media_default_licence_url: null,
    media_save_local_copy_default: true,
    schedule_done_records_journal: true,
    growing_season_months: [3, 4, 5, 6, 7, 8, 9, 10],
  });
  vi.mocked(api.listSchedule).mockResolvedValue({
    items: [makeActivity()],
    total: 1,
    offset: 0,
    limit: 50,
    today: "2026-12-27",
    overdue_count: 1,
    today_count: 0,
  });
  vi.mocked(api.listCalendar).mockResolvedValue({
    items: [makeActivity({ due_on: "2026-12-27", overdue: false })],
    total: 1,
    offset: 0,
    limit: 100,
    today: "2026-12-27",
    overdue_count: 0,
    today_count: 1,
  });
  vi.mocked(api.listExpected).mockResolvedValue({
    items: [
      {
        routine_id: ROUTINE_ID,
        expected_on: "2026-12-30",
        activity_kind: "water",
        title: "Water",
        notes: "Rainwater",
        target: plantTarget,
        routine: routineSummary,
      },
    ],
    capped: false,
    today: "2026-12-27",
  });
  vi.mocked(api.listTargets).mockResolvedValue({
    items: [plantTarget],
    total: 1,
  });
  vi.mocked(api.writeActivity).mockResolvedValue(makeActivity());
  vi.mocked(api.transitionActivity).mockResolvedValue({
    ...makeActivity({
      status: "completed",
      version: 2,
      completed_on: "2026-12-27",
    }),
    next_activity: makeActivity({
      id: NEXT_ID,
      due_on: "2026-12-30",
      planned_for: "2026-12-30",
      overdue: false,
    }),
    logged_event_count: 1,
    location_empty: false,
    routine_ended_reason: null,
  });
  vi.mocked(api.undoCompleteActivity).mockResolvedValue(
    makeActivity({ status: "planned", version: 3 }),
  );
  vi.mocked(api.postponeActivity).mockResolvedValue(
    makeActivity({ due_on: "2026-12-28", version: 2 }),
  );
  vi.mocked(api.postponeLateActivities).mockResolvedValue({
    items: [makeActivity({ due_on: "2026-12-28", version: 2 })],
  });
  vi.mocked(api.skipActivity).mockResolvedValue({
    ...makeActivity({ status: "cancelled", version: 2 }),
    next_activity: makeActivity({
      id: NEXT_ID,
      due_on: "2026-12-30",
      planned_for: "2026-12-30",
      overdue: false,
    }),
    logged_event_count: 0,
    location_empty: false,
    routine_ended_reason: null,
  });
  vi.mocked(api.listRoutines).mockResolvedValue({
    items: [makeRoutine()],
    total: 1,
    offset: 0,
    limit: 100,
    today: "2026-12-27",
  });
  vi.mocked(api.pauseRoutine).mockResolvedValue(
    makeRoutine({ state: "paused", version: 2, next_activity: null }),
  );
  vi.mocked(api.resumeRoutine).mockResolvedValue(
    makeRoutine({ state: "active", version: 3 }),
  );
  vi.mocked(api.stopRoutine).mockResolvedValue({
    routine: makeRoutine({ state: "ended", version: 2, next_activity: null }),
    kept_activity: null,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function mount(node: React.ReactNode) {
  return render(
    <AuthContext.Provider value={auth}>{node}</AuthContext.Provider>,
  );
}

describe("Schedule beta.20 (schedule-routines enabled)", () => {
  test("renders Agenda/Month toolbar without default Planned chip, Late group with Postpone all, and rhythm", async () => {
    mount(<ScheduleScreen />);
    expect(await screen.findByRole("button", { name: "Water" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Agenda" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Month" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Plan an activity" }),
    ).toBeVisible();
    // Default Planned status is NOT shown as an active filter chip
    expect(
      screen.queryByRole("button", { name: /Remove status filter/i }),
    ).toBeNull();
    // No count heading or separate overdue link
    expect(screen.queryByRole("heading", { name: /1 activity/i })).toBeNull();
    // Late group with Postpone all
    const late = screen.getByRole("region", { name: "Late" });
    expect(
      within(late).getByRole("button", { name: "Postpone all…" }),
    ).toBeVisible();
    expect(within(late).getByText("Every 3 days")).toBeVisible();
    expect(within(late).getByText("2 days late")).toBeVisible();
  });

  test("one-tap Done completes with today + Journal entry, shows next date, and Undo reopens", async () => {
    const user = userEvent.setup();
    mount(<ScheduleScreen />);
    const doneBtn = await screen.findByRole("button", {
      name: "Mark Water done",
    });
    await user.click(doneBtn);
    await waitFor(() => {
      expect(api.transitionActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: ACT_ID }),
        "complete",
        "csrf-test",
        auth.capability,
        expect.objectContaining({
          kind: "watering",
          occurred_on: "2026-12-27",
        }),
        "2026-12-27",
      );
    });
    expect(
      await screen.findByText(/Marked "Water" done\. Next:/),
    ).toBeVisible();
    const undoBtn = screen.getByRole("button", { name: "Undo" });
    await user.click(undoBtn);
    await waitFor(() => {
      expect(api.undoCompleteActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: ACT_ID, version: 2 }),
        "csrf-test",
        auth.capability,
      );
    });
    expect(await screen.findByText('Reopened "Water".')).toBeVisible();
  });

  test("refused Undo shows the server reason", async () => {
    vi.mocked(api.undoCompleteActivity).mockRejectedValueOnce(
      new ApiError(409, null, {
        detail: {
          code: "schedule_undo_event_edited",
          message: "Cannot undo because the linked Journal entry was edited",
        },
      }),
    );
    const user = userEvent.setup();
    mount(<ScheduleScreen />);
    await user.click(
      await screen.findByRole("button", { name: "Mark Water done" }),
    );
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(
      await screen.findByText(
        /Cannot undo because the linked Journal entry was edited/,
      ),
    ).toBeVisible();
  });

  test("Postpone menu offers Tomorrow and Skip this time, and Postpone all moves late items", async () => {
    const user = userEvent.setup();
    mount(<ScheduleScreen />);
    await user.click(
      await screen.findByRole("button", { name: "Postpone Water" }),
    );
    expect(screen.getByRole("button", { name: /Tomorrow/ })).toBeVisible();
    expect(
      screen.getByRole("button", { name: /Skip this time/ }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Skip this time/ }));
    await waitFor(() => {
      expect(api.skipActivity).toHaveBeenCalledWith(
        expect.objectContaining({ id: ACT_ID }),
        "csrf-test",
        auth.capability,
      );
    });
    expect(await screen.findByText(/Skipped "Water"/)).toBeVisible();

    // Postpone all
    await user.click(screen.getByRole("button", { name: "Postpone all…" }));
    const dialog = screen.getByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Postpone all" }),
    );
    await waitFor(() => {
      expect(api.postponeLateActivities).toHaveBeenCalledTimes(1);
    });
  });

  test("Plan form shows What chips (including Prune & Treat), Repeat preview, and optional title", async () => {
    const user = userEvent.setup();
    mount(<ScheduleScreen />);
    await user.click(
      await screen.findByRole("button", { name: "Plan an activity" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: "Prune" })).toBeVisible();
    expect(within(dialog).getByRole("radio", { name: "Treat" })).toBeVisible();
    await user.click(within(dialog).getByRole("radio", { name: "Fertilize" }));
    await user.click(within(dialog).getByRole("button", { name: "Repeats" }));
    expect(within(dialog).getByText(/If done on time:/)).toBeVisible();
    await user.click(
      within(dialog).getByRole("button", { name: "Save activity" }),
    );
    await waitFor(() => {
      expect(api.writeActivity).toHaveBeenCalledTimes(1);
    });
    const [writeId, writePayload] = vi.mocked(api.writeActivity).mock.calls[0];
    expect(writeId).toBeNull();
    expect(writePayload).toMatchObject({
      activity_kind: "fertilize",
      title: null,
      due_on: localDay(),
      routine: {
        every: 1,
        unit: "week",
        counts_from: "done",
      },
    });
  });

  test("a failed Done is an alert, and a lost connection keeps the activity on the device", async () => {
    vi.mocked(api.transitionActivity).mockRejectedValueOnce(
      new ApiError(409, null, {
        detail: { code: "schedule_conflict", message: "It changed meanwhile" },
      }),
    );
    const user = userEvent.setup();
    const save = vi.fn().mockResolvedValue({ status: "waiting" });
    vi.spyOn(offlineActions, "useActionSaver").mockReturnValue(save);
    mount(<ScheduleScreen />);
    const done = await screen.findByRole("button", { name: "Mark Water done" });
    await user.click(done);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "It changed meanwhile",
    );
    expect(save).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();

    vi.mocked(api.transitionActivity).mockRejectedValueOnce(
      new TypeError("Failed to fetch"),
    );
    await user.click(done);
    expect(
      await screen.findByText(/The next date appears after synchronising/),
    ).toBeVisible();
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        action: expect.objectContaining({
          activity_id: ACT_ID,
          completed_on: "2026-12-27",
        }) as unknown,
      }),
    );
  });

  test("Change details records the completion again with another day", async () => {
    const user = userEvent.setup();
    mount(<ScheduleScreen />);
    await user.click(
      await screen.findByRole("button", { name: "Mark Water done" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Change details" }),
    );
    const dialog = screen.getByRole("dialog");
    const date = within(dialog).getByLabelText(/Actual/i);
    expect(date).toHaveValue("2026-12-27");
    fireEvent.change(date, { target: { value: "2026-12-26" } });
    await user.click(
      within(dialog).getByRole("button", { name: /^Mark done/ }),
    );
    await waitFor(() => {
      expect(api.undoCompleteActivity).toHaveBeenCalledTimes(1);
    });
    expect(api.transitionActivity).toHaveBeenLastCalledWith(
      expect.objectContaining({ version: 3, status: "planned" }),
      "complete",
      "csrf-test",
      auth.capability,
      null,
      "2026-12-26",
    );
  });

  test("Change details starts from the note written with the first completion", async () => {
    const user = userEvent.setup();
    mount(<ScheduleScreen />);
    await user.click(
      await screen.findByRole("button", { name: "Actions for Water" }),
    );
    await user.click(
      screen.getByRole("button", { name: /Done on another day/ }),
    );
    const notes = () =>
      within(screen.getByRole("dialog")).getByLabelText("Journal entry notes");
    await user.type(notes(), "Dry down to the roots");
    vi.mocked(api.transitionActivity).mockResolvedValueOnce({
      ...makeActivity({
        status: "completed",
        version: 2,
        completed_on: "2026-12-27",
        linked_event_id: PLANT_ID,
      }),
      next_activity: null,
      logged_event_count: 1,
      location_empty: false,
      routine_ended_reason: null,
    });
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: /^Mark done/,
      }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Change details" }),
    );
    expect(notes()).toHaveValue("Dry down to the roots");
  });

  test("the week strip and Postpone all count what other pages of the list hold", async () => {
    // The strip combines the server's day with the browser's month: keep both on the same date.
    vi.useFakeTimers({ now: new Date(2026, 11, 27, 12), toFake: ["Date"] });
    vi.mocked(api.listSchedule).mockResolvedValue({
      items: [makeActivity()],
      total: 60,
      offset: 0,
      limit: 50,
      today: "2026-12-27",
      overdue_count: 60,
      today_count: 0,
    });
    const today = localDay();
    vi.mocked(api.listPlanned).mockImplementation((_state, asked) =>
      Promise.resolve(
        asked.window === "overdue"
          ? [makeActivity(), makeActivity({ id: NEXT_ID })]
          : [
              makeActivity({ due_on: today }),
              makeActivity({ id: NEXT_ID, due_on: today }),
            ],
      ),
    );
    const user = userEvent.setup();
    mount(<ScheduleScreen />);
    expect(
      await screen.findByRole("button", { name: /, 2 planned/ }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Postpone all…" }));
    expect(await screen.findByText(/Move all 2 late activities/)).toBeVisible();
  });

  test("the interval can be emptied and typed again, and Enter in the record search does not save", async () => {
    const user = userEvent.setup();
    mount(<ScheduleScreen />);
    await user.click(
      await screen.findByRole("button", { name: "Plan an activity" }),
    );
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Repeats" }));
    const every = within(dialog).getByRole("spinbutton", { name: "Every" });
    await user.clear(every);
    await user.type(every, "3");
    expect(every).toHaveValue(3);
    await user.click(within(dialog).getByRole("button", { name: "Change" }));
    await user.type(within(dialog).getByRole("searchbox"), "citrus{Enter}");
    expect(api.writeActivity).not.toHaveBeenCalled();
    await user.click(
      (
        await within(dialog).findAllByRole("button", {
          name: /^Citrus limon #1/,
        })
      )[0],
    );
    expect(
      within(dialog).getByRole("button", { name: "Change" }),
    ).toHaveFocus();
  });

  test("Month view renders expected dates dashed and links to routine", async () => {
    window.history.replaceState(
      null,
      "",
      "/#/schedule?view=calendar&month=2026-12",
    );
    mount(<ScheduleScreen />);
    const expectedLink = await screen.findByRole("link", {
      name: /^Water, Citrus limon #1\. Expected on/,
    });
    expect(expectedLink).toHaveClass("schedule-cell-activity--expected");
    expect(expectedLink).toHaveAttribute(
      "href",
      `#/routines?routine=${ROUTINE_ID}`,
    );
  });
});

describe("RoutinesScreen (#/routines)", () => {
  test("a link to one routine finds it on a later page, also when it ended", async () => {
    window.history.replaceState(null, "", `/#/routines?routine=${ROUTINE_ID}`);
    vi.mocked(api.listRoutines).mockImplementation((_filters, offset) =>
      Promise.resolve({
        items: offset
          ? [makeRoutine({ state: "ended", next_activity: null })]
          : [makeRoutine({ id: NEXT_ID, title: "Other" })],
        total: 2,
        offset: offset ?? 0,
        limit: 100,
        today: "2026-12-27",
      }),
    );
    mount(<RoutinesScreen />);
    const row = (
      await screen.findByText("Water", { selector: "strong" })
    ).closest("li");
    // The page moves focus to the row just after showing it.
    await waitFor(() => {
      expect(row).toHaveFocus();
    });
    expect(api.listRoutines).toHaveBeenCalledWith(
      expect.objectContaining({ state: undefined }),
      1,
      100,
      auth.capability,
      expect.anything(),
    );
  });

  test("a refused Stop is explained inside its dialog", async () => {
    vi.mocked(api.stopRoutine).mockRejectedValueOnce(
      new ApiError(409, null, {
        detail: { code: "schedule_conflict", message: "It changed meanwhile" },
      }),
    );
    const user = userEvent.setup();
    mount(<RoutinesScreen />);
    await user.click(
      await screen.findByRole("button", { name: /actions for water/i }),
    );
    await user.click(screen.getByRole("button", { name: "Stop repeating" }));
    const dialog = screen.getByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Stop repeating" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "It changed meanwhile",
    );
  });

  test("an older server has no Routines page to offer", async () => {
    vi.spyOn(runtime, "isNativeShell").mockReturnValue(true);
    applyServerCapabilities({
      serverVersion: "0.1.0-beta.19",
      capabilities: ["device-auth"],
    });
    try {
      mount(<RoutinesScreen />);
      expect(
        await screen.findByText(/need a newer version of the Florabase server/),
      ).toBeVisible();
      expect(api.listRoutines).not.toHaveBeenCalled();
      expect(allDestinations().map(({ href }) => href)).not.toContain(
        "#/routines",
      );
    } finally {
      resetServerCapabilities();
    }
    vi.mocked(runtime.isNativeShell).mockReturnValue(false);
    expect(allDestinations().map(({ href }) => href)).toContain("#/routines");
  });

  test("groups by Activity or Place, pauses, and shows history link", async () => {
    const user = userEvent.setup();
    mount(<RoutinesScreen />);
    expect(await screen.findByText("Citrus limon #1")).toBeVisible();
    expect(screen.getByText("Every 3 days")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Water" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Place" }));
    expect(
      screen.getByRole("heading", { name: "Citrus limon #1" }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Pause" }));
    await waitFor(() => {
      expect(api.pauseRoutine).toHaveBeenCalledWith(
        expect.objectContaining({ id: ROUTINE_ID }),
        "csrf-test",
        auth.capability,
      );
    });
    expect(await screen.findByText('Paused "Water".')).toBeVisible();
  });
});
