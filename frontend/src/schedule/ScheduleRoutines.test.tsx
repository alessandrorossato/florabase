import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import * as settingsApi from "../settings/api";
import { acquireTestAuth } from "../test/auth";
import * as api from "./api";
import { RoutinesScreen } from "./RoutinesScreen";
import { ScheduleScreen } from "./ScheduleScreen";
import { localDay } from "./state";

vi.mock("./api", () => ({
  listSchedule: vi.fn(),
  listCalendar: vi.fn(),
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

  test("Month view renders expected dates dashed and links to routine", async () => {
    window.history.replaceState(
      null,
      "",
      "/#/schedule?view=calendar&month=2026-12",
    );
    mount(<ScheduleScreen />);
    const expectedLink = await screen.findByRole("link", {
      name: /Expected on 2026-12-30/,
    });
    expect(expectedLink).toHaveClass("schedule-cell-activity--expected");
    expect(expectedLink).toHaveAttribute(
      "href",
      `#/routines?routine=${ROUTINE_ID}`,
    );
  });
});

describe("RoutinesScreen (#/routines)", () => {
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
