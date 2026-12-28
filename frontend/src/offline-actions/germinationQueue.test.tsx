import "fake-indexeddb/auto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { LookOnlyContext } from "../components/lookOnly";
import { useFieldOutbox } from "../field-capture/outbox/context";
import {
  ENTRIES_STORE,
  enqueueOutboxEntry,
  getOutboxEntry,
  listOutboxEntries,
  openOutboxDb,
} from "../field-capture/outbox/db";
import { withOutboxSenderLock } from "../field-capture/outbox/lock";
import { FieldOutboxProvider } from "../field-capture/outbox/OutboxProvider";
import { flushFieldOutbox } from "../field-capture/outbox/sender";
import {
  makeScopeKey,
  type ActionOutboxEntry,
} from "../field-capture/outbox/types";
import {
  applyServerCapabilities,
  resetServerCapabilities,
} from "../mobile/capabilities";
import { GerminationSection } from "../sowings/GerminationSection";
import { acquireTestAuth } from "../test/auth";
import { ActionEntryCard } from "./ActionEntryCard";
import type { GerminationAddAction, OfflineActionRequest } from "./api";
import { newActionEntry } from "./save";

const api = vi.hoisted(() => ({
  submit: vi.fn(),
  byKey: vi.fn(),
  isNative: vi.fn(() => false),
}));
vi.mock("../mobile/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../mobile/runtime")>()),
  isNativeShell: api.isNative,
}));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  submitOfflineAction: api.submit,
  readOfflineActionByKey: api.byKey,
}));

const SCOPE = { serverUrl: window.location.origin, userId: "ann" };
const SOWING = "0197f4a0-0000-7000-8000-000000000401";
const KEY = "waiting-count-0001";
const DAY = "2026-12-20";
const WAITING =
  "Saved on this device. Florabase sends it as soon as it is connected.";

interface Row {
  id: string;
  day: string;
  count: number;
}
let history: Row[] = [];
let posted: string[] = [];

function detail() {
  let total = 0;
  return {
    sowing_id: SOWING,
    sowing_date: { precision: "day", year: 2026, month: 12, day: 10 },
    quantity: { kind: "seed_count", value: "20", is_approximate: false },
    simple_germinated_count: null,
    observations: history.map(({ id, day, count }) => ({
      id,
      sowing_id: SOWING,
      observed_on: day,
      newly_germinated_count: count,
      created_at: "2026-12-20T10:00:00Z",
      updated_at: "2026-12-20T10:00:00Z",
    })),
    summary: {
      cumulative_series: history.map(({ day, count }) => ({
        observed_on: day,
        newly_germinated_count: count,
        cumulative_germinated_count: (total += count),
        days_since_sowing: 10,
      })),
      observed_cumulative_count: total,
      first_germination_on: null,
      days_to_first_germination: null,
      last_observation_on: null,
      germination_percentage: null,
      t50_days: null,
    },
  };
}
function saved(observationId = "new-row") {
  return {
    id: "answer",
    type: "germination_add",
    outcome: "applied",
    event_ids: [],
    batch_id: null,
    skipped: [],
    move_records: [],
    sowing_id: null,
    observation_id: observationId,
    entry_not_saved: false,
    replayed: false,
  };
}
function refused(code: string, extra: object = {}, status = 409) {
  return new ApiError(status, null, {
    detail: { code, message: "The server's own words", ...extra },
  });
}
const exists = (count: number) =>
  refused("observation_date_exists", {
    existing_count: count,
    existing_observation_id: "row",
    observed_on: DAY,
  });

function waiting(
  change: Partial<ActionOutboxEntry> = {},
  action: Partial<GerminationAddAction> = {},
): ActionOutboxEntry {
  return {
    ...newActionEntry(
      SCOPE,
      {
        key: KEY,
        action: {
          type: "germination_add",
          sowing_id: SOWING,
          observed_on: DAY,
          newly_germinated_count: 3,
          ...action,
        },
        label: "Tray A",
      },
      Date.parse("2026-12-20T09:00:00Z"),
    ),
    ...change,
  };
}

async function authAs({
  offline = false,
  demo = false,
} = {}): Promise<AuthContextValue> {
  const { auth, session } = await acquireTestAuth({
    session: { user_id: SCOPE.userId, demo_readonly: demo },
  });
  return offline ? { ...auth, state: { status: "offline", session } } : auth;
}
function mockReads() {
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path = new URL(
      input instanceof Request ? input.url : input,
      window.location.origin,
    ).pathname;
    if (init?.method === "POST") posted.push(path);
    return Promise.resolve(Response.json(detail()));
  });
}

/** The section as `OfflineReading` shows it: the queue is offline, the page reads copies. */
async function showSection({ offline = false, demo = false } = {}) {
  const outer = await authAs({ offline, demo });
  const inner = offline ? await authAs({ demo: true }) : outer;
  mockReads();
  render(
    <AuthContext value={outer}>
      <FieldOutboxProvider>
        <LookOnlyContext value={offline}>
          <AuthContext value={inner}>
            <GerminationSection
              sowingId={SOWING}
              sowingLabel="Tray A"
              onAlignTotal={() => Promise.resolve()}
            />
          </AuthContext>
        </LookOnlyContext>
      </FieldOutboxProvider>
    </AuthContext>,
  );
  await screen.findByRole("heading", { name: "Germination" });
}
function Card() {
  const { entries } = useFieldOutbox();
  return (
    <ul>
      {entries.map((entry) => (
        <ActionEntryCard
          key={entry.id}
          entry={entry as ActionOutboxEntry}
          status={entry.status}
          canSend={false}
        />
      ))}
    </ul>
  );
}
async function showCard(offline = false) {
  const auth = await authAs({ offline });
  render(
    <AuthContext value={auth}>
      <FieldOutboxProvider>
        <Card />
      </FieldOutboxProvider>
    </AuthContext>,
  );
}

const button = (name: string) => screen.getByRole("button", { name });
function type(day: string, count: string) {
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: day } });
  fireEvent.change(screen.getByLabelText("Newly germinated"), {
    target: { value: count },
  });
}
function fill(day: string, count: string) {
  fireEvent.click(button("Add observation"));
  type(day, count);
}
const queue = async () =>
  (await listOutboxEntries(SCOPE)) as ActionOutboxEntry[];
const waitingRows = () =>
  screen.findByRole("list", {
    name: "Germination counts saved on this device",
  });
const lastSent = () =>
  (api.submit.mock.lastCall as [OfflineActionRequest, string])[0].action;

function flush() {
  return flushFieldOutbox({
    scope: SCOPE,
    csrfToken: "csrf",
    capability: { isAuthorized: () => true } as never,
    onUnauthorized: vi.fn(),
    now: () => Date.now(),
    random: () => 0,
    forceLockFallback: true,
    checkCapability: () => true,
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  api.submit.mockReset();
  api.isNative.mockReturnValue(false);
  resetServerCapabilities();
  applyServerCapabilities({
    capabilities: ["offline-actions", "offline-actions-material"],
    serverVersion: "0.1.0",
  });
  window.history.replaceState(null, "", `#/sowings/${SOWING}?tab=germination`);
  history = [];
  posted = [];
  const db = await openOutboxDb();
  await new Promise<void>((resolve) => {
    const tx = db.transaction(ENTRIES_STORE, "readwrite");
    tx.objectStore(ENTRIES_STORE).clear();
    tx.oncomplete = () => {
      resolve();
    };
  });
});
afterEach(async () => {
  cleanup();
  // Sending goes on after a screen is closed: the next test starts when this one's has ended.
  await waitFor(async () => {
    const { acquired } = await withOutboxSenderLock(
      makeScopeKey(SCOPE),
      () => Promise.resolve(),
      { forceFallback: true },
    );
    expect(acquired).toBe(true);
  });
  vi.restoreAllMocks();
  resetServerCapabilities();
});

describe("a germination count without a connection", () => {
  it("waits in the section, once, and leaves the server's totals alone", async () => {
    history = [{ id: "row", day: "2026-12-18", count: 5 }];
    await showSection({ offline: true });
    // Only a new count can be kept on this device.
    expect(screen.queryByRole("button", { name: "Align" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Observation actions" }),
    ).toBeNull();
    fill(DAY, "3");
    expect(screen.queryByText(/Saved on this device/)).toBeNull();
    const save = button("Save observation");
    fireEvent.click(save);
    fireEvent.click(save);

    expect(await screen.findByText(WAITING)).toBeVisible();
    const rows = within(await waitingRows());
    expect(rows.getAllByRole("listitem")).toHaveLength(1);
    expect(rows.getByText(/^3 germinated/)).toBeVisible();
    expect(rows.getByText("Waiting to send")).toBeVisible();
    expect(screen.getByText("5 germinated")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();

    const entries = await queue();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      status: "pending",
      attempted: false,
      label: "Tray A",
      payload: {
        action: {
          type: "germination_add",
          sowing_id: SOWING,
          observed_on: DAY,
          newly_germinated_count: 3,
        },
      },
    });
    expect(api.submit).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
  });

  it("says before saving that the day already has a count, here or waiting", async () => {
    history = [{ id: "row", day: DAY, count: 5 }];
    await enqueueOutboxEntry(waiting({}, { observed_on: "2026-12-21" }));
    await showSection({ offline: true });
    await waitingRows();
    fill(DAY, "4");
    expect(
      screen.getByText(/^5 already recorded for this day\./),
    ).toBeVisible();
    type("2026-12-21", "4");
    expect(screen.queryByText(/already recorded for this day/)).toBeNull();
    expect(
      screen.getByText(/^3 already waiting to be sent for this day\./),
    ).toBeVisible();
    type("2026-12-22", "4");
    expect(screen.queryByText(/for this day/)).toBeNull();
  });

  it("is not offered in the demo, nor with an older server", async () => {
    window.history.replaceState(null, "", `#/sowings/${SOWING}?entry=new`);
    await showSection({ demo: true });
    expect(
      screen.queryByRole("button", { name: "Add observation" }),
    ).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    cleanup();

    api.isNative.mockReturnValue(true);
    resetServerCapabilities();
    applyServerCapabilities({
      capabilities: ["offline-actions"],
      serverVersion: "0.1.0",
    });
    await showSection({ offline: true });
    expect(
      screen.queryByRole("button", { name: "Add observation" }),
    ).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("refuses a number that no server can keep", async () => {
    await showSection({ offline: true });
    fill(DAY, "2147483648");
    fireEvent.click(button("Save observation"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The largest possible number is 2,147,483,647.",
    );
    expect(await queue()).toEqual([]);
  });
});

describe("a germination count with a server that answers, or does not", () => {
  it("is saved at once and read again", async () => {
    api.submit.mockImplementation(() => {
      history = [{ id: "new-row", day: DAY, count: 3 }];
      return Promise.resolve(saved());
    });
    await showSection();
    fill(DAY, "3");
    fireEvent.click(button("Save observation"));
    expect(await screen.findByRole("rowheader", { name: DAY })).toBeVisible();
    expect(screen.getByText("3 germinated")).toBeVisible();
    expect(
      screen.queryByRole("list", {
        name: "Germination counts saved on this device",
      }),
    ).toBeNull();
    expect(posted).toEqual([]);
    expect((await queue())[0]).toMatchObject({
      status: "sent",
      savedDirectly: true,
    });
  });

  it("waits when the server goes away, then turns into its row", async () => {
    api.submit.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await showSection();
    fill(DAY, "3");
    fireEvent.click(button("Save observation"));
    expect(
      within(await waitingRows()).getByText("Waiting to send"),
    ).toBeVisible();

    api.submit.mockImplementation(() => {
      history = [{ id: "new-row", day: DAY, count: 3 }];
      return Promise.resolve(saved());
    });
    const [entry] = await queue();
    await enqueueOutboxEntry({ ...entry, nextAttemptAt: null });
    window.dispatchEvent(new Event("online"));
    expect(await screen.findByRole("rowheader", { name: DAY })).toBeVisible();
    await waitFor(() => {
      expect(
        screen.queryByRole("list", {
          name: "Germination counts saved on this device",
        }),
      ).toBeNull();
    });
    expect(screen.queryByText(WAITING)).toBeNull();
    expect(api.submit.mock.calls.map((call) => call[1] as string)).toEqual([
      entry.id,
      entry.id,
    ]);
  });

  it("does not come back when its row is deleted afterwards", async () => {
    await enqueueOutboxEntry(waiting());
    api.submit.mockImplementation(() => {
      history = [{ id: "new-row", day: DAY, count: 3 }];
      return Promise.resolve(saved());
    });
    await showSection();
    expect(await screen.findByRole("rowheader", { name: DAY })).toBeVisible();
    history = [];
    fireEvent.click(button("Observation actions"));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Delete/ }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: /Delete/,
      }),
    );
    expect(await screen.findByText("No observations yet.")).toBeVisible();
    expect(screen.queryByRole("rowheader", { name: DAY })).toBeNull();
    expect(
      screen.queryByRole("list", {
        name: "Germination counts saved on this device",
      }),
    ).toBeNull();
  });

  it("asks in the form, and adds together only when told to", async () => {
    api.submit.mockRejectedValueOnce(exists(5));
    await showSection();
    fill(DAY, "3");
    fireEvent.click(button("Save observation"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /the server has 5 and this count has 3\. Together that is 8\./,
    );
    expect(await queue()).toEqual([]);
    const first = api.submit.mock.lastCall?.[1] as string;
    expect(lastSent()).not.toHaveProperty("expected_existing_count");

    // Another number is another question.
    type(DAY, "4");
    expect(screen.queryByRole("button", { name: "Add together" })).toBeNull();
    api.submit.mockRejectedValueOnce(exists(5));
    fireEvent.click(button("Save observation"));
    const add = await screen.findByRole("button", { name: "Add together" });
    api.submit.mockImplementation(() => {
      history = [{ id: "row", day: DAY, count: 9 }];
      return Promise.resolve(saved("row"));
    });
    fireEvent.click(add);
    expect(await screen.findByText("9 germinated")).toBeVisible();
    expect(lastSent()).toMatchObject({
      newly_germinated_count: 4,
      expected_existing_count: 5,
    });
    expect(api.submit.mock.lastCall?.[1]).not.toBe(first);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the server's number from the form without sending anything", async () => {
    api.submit.mockImplementationOnce(() => {
      history = [{ id: "row", day: DAY, count: 5 }];
      return Promise.reject(exists(5));
    });
    await showSection();
    fill(DAY, "3");
    fireEvent.click(button("Save observation"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep the server's number" }),
    );
    expect(await screen.findByText("5 germinated")).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.submit).toHaveBeenCalledOnce();
    expect(await queue()).toEqual([]);
  });

  it("uses the earlier endpoint with an older server", async () => {
    api.isNative.mockReturnValue(true);
    resetServerCapabilities();
    applyServerCapabilities({
      capabilities: ["offline-actions"],
      serverVersion: "0.1.0",
    });
    await showSection();
    fill(DAY, "3");
    fireEvent.click(button("Save observation"));
    await waitFor(() => {
      expect(posted).toEqual([
        `/api/v1/sowings/${SOWING}/germination-observations`,
      ]);
    });
    expect(api.submit).not.toHaveBeenCalled();
    expect(await queue()).toEqual([]);
  });

  it("is sent again under its key after the app was closed halfway", async () => {
    await enqueueOutboxEntry(waiting({ status: "sending", attempted: true }));
    api.submit.mockResolvedValue(saved());
    await flush();
    expect(api.submit).toHaveBeenCalledOnce();
    expect(api.submit.mock.lastCall?.[1]).toBe(KEY);
    expect(await getOutboxEntry(KEY)).toMatchObject({
      status: "sent",
      result: { observation_id: "new-row" },
    });
  });
});

describe("a count added to one that was there", () => {
  const added = () =>
    waiting(
      {
        status: "sent",
        updatedAt: new Date(Date.now() + 60_000).toISOString(),
        result: saved("row") as ActionOutboxEntry["result"],
      },
      { expected_existing_count: 5 },
    );

  it("is drawn while the copy still has the earlier number", async () => {
    history = [{ id: "row", day: DAY, count: 5 }];
    await enqueueOutboxEntry(added());
    await showSection({ offline: true });
    const rows = within(await waitingRows());
    expect(rows.getByText(/^3 germinated, added to 5/)).toBeVisible();
    expect(rows.getByText("Sent")).toBeVisible();
  });

  it("is not drawn twice once the history has the sum", async () => {
    history = [{ id: "row", day: DAY, count: 8 }];
    await enqueueOutboxEntry(added());
    await enqueueOutboxEntry(
      waiting(
        { id: "later", idempotencyKey: "later" },
        { observed_on: "2026-12-22" },
      ),
    );
    await showSection({ offline: true });
    expect(within(await waitingRows()).getAllByRole("listitem")).toHaveLength(
      1,
    );
    expect(screen.queryByText(/added to 5/)).toBeNull();
  });
});

describe("a waiting count that needs a decision", () => {
  async function refuse(error: ApiError, action = {}) {
    await enqueueOutboxEntry(waiting({}, action));
    api.submit.mockRejectedValueOnce(error);
    await flush();
    expect((await getOutboxEntry(KEY))?.status).toBe("needs_attention");
  }

  it("adds together, asks again with the new number, then adds that", async () => {
    await refuse(exists(5));
    await showCard();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/the server has 5 and this count has 3/);
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();

    api.submit.mockRejectedValueOnce(
      refused("observation_changed", {
        existing_count: 7,
        existing_observation_id: "row",
        observed_on: DAY,
      }),
    );
    fireEvent.click(button("Add together"));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        /the server has 7 and this count has 3\. Together that is 10\./,
      );
    });
    expect(lastSent()).toMatchObject({ expected_existing_count: 5 });
    const second = api.submit.mock.lastCall?.[1] as string;
    expect(second).not.toBe(KEY);

    api.submit.mockResolvedValue(saved("row"));
    fireEvent.click(button("Add together"));
    await waitFor(async () => {
      expect((await queue()).map(({ status }) => status)).toEqual(["sent"]);
    });
    expect(lastSent()).toMatchObject({
      newly_germinated_count: 3,
      expected_existing_count: 7,
    });
    const [payload, key] = api.submit.mock.lastCall as [
      OfflineActionRequest,
      string,
    ];
    expect([KEY, second]).not.toContain(key);
    expect(payload.recorded_at).toBe(waiting().payload.recorded_at);
  });

  it("offers a plain add when the server's count is gone", async () => {
    await refuse(
      refused("observation_changed", {
        existing_count: null,
        existing_observation_id: null,
        observed_on: DAY,
      }),
      { expected_existing_count: 5 },
    );
    await showCard();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /The server no longer has a count for/,
    );
    api.submit.mockResolvedValue(saved());
    fireEvent.click(button("Add this count"));
    await waitFor(async () => {
      expect((await queue()).map(({ status }) => status)).toEqual(["sent"]);
    });
    expect(lastSent()).toMatchObject({
      newly_germinated_count: 3,
      expected_existing_count: null,
    });
  });

  it("keeps the server's number and takes the count away", async () => {
    await refuse(exists(5));
    await showCard();
    fireEvent.click(
      await screen.findByRole("button", { name: "Keep the server's number" }),
    );
    await waitFor(async () => {
      expect(await queue()).toEqual([]);
    });
    expect(api.submit).toHaveBeenCalledOnce();
  });

  it.each([
    [
      refused("observations_exceed_seeds", {
        exact_seed_count: 20,
        observed_cumulative_count: 18,
      }),
      "20 seeds were sown and 18 already counted as germinated, so at most 2 more can be added.",
    ],
    [
      refused("observations_exceed_seeds", {
        exact_seed_count: 20,
        observed_cumulative_count: 20,
      }),
      "so no more can be added.",
    ],
    [
      refused("observation_before_sowing", { sowing_date: "2026-12-21" }),
      "earlier than the sowing date, 2026-12-21.",
    ],
    [
      refused("value_out_of_range", {}, 422),
      "The largest possible number is 2,147,483,647.",
    ],
  ])("says the limit and lets it be corrected (%#)", async (error, words) => {
    await refuse(error);
    await showCard();
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
    fireEvent.click(button("Edit"));
    await screen.findByRole("dialog", { name: "Edit waiting count" });
    type("2026-12-22", "2");
    api.submit.mockResolvedValue(saved());
    fireEvent.click(button("Save"));
    await waitFor(async () => {
      expect((await queue()).map(({ status }) => status)).toEqual(["sent"]);
    });
    expect(lastSent()).toMatchObject({
      observed_on: "2026-12-22",
      newly_germinated_count: 2,
    });
    expect(api.submit.mock.lastCall?.[1]).not.toBe(KEY);
  });

  it("forgets what it was to be added to when the day changes", async () => {
    await enqueueOutboxEntry(waiting({}, { expected_existing_count: 5 }));
    await showCard(true);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByRole("dialog", { name: "Edit waiting count" });
    type(DAY, "4");
    fireEvent.click(button("Save"));
    await waitFor(async () => {
      expect((await queue())[0].payload.action).toMatchObject({
        newly_germinated_count: 4,
        expected_existing_count: 5,
      });
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    fireEvent.click(button("Edit"));
    await screen.findByRole("dialog", { name: "Edit waiting count" });
    type("2026-12-21", "4");
    fireEvent.click(button("Save"));
    await waitFor(async () => {
      expect((await queue())[0].payload.action).toMatchObject({
        observed_on: "2026-12-21",
        expected_existing_count: null,
      });
    });
    expect(api.submit).not.toHaveBeenCalled();
  });

  it("asks before a changed form is closed", async () => {
    await enqueueOutboxEntry(waiting());
    await showCard(true);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await screen.findByRole("dialog", { name: "Edit waiting count" });
    type(DAY, "9");
    fireEvent.click(button("Cancel"));
    expect(
      await screen.findByRole("button", { name: "Continue editing" }),
    ).toBeVisible();
    expect((await queue()).map(({ id }) => id)).toEqual([KEY]);
  });

  it("can only be discarded when the sowing is gone", async () => {
    await refuse(refused("sowing_gone", {}, 410));
    await showCard();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This sowing was deleted",
    );
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(button("Discard")).toBeVisible();
  });

  it("links to Waiting to send from the sowing", async () => {
    await refuse(exists(5));
    history = [{ id: "row", day: DAY, count: 5 }];
    await showSection({ offline: true });
    expect(
      within(await waitingRows()).getByRole("link", {
        name: "Needs your attention",
      }),
    ).toHaveAttribute("href", "#/field-capture/outbox");
  });
});
