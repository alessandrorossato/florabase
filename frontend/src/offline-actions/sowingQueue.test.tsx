import "fake-indexeddb/auto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { LookOnlyContext } from "../components/lookOnly";
import {
  ENTRIES_STORE,
  enqueueOutboxEntry,
  getOutboxEntry,
  listOutboxEntries,
  openOutboxDb,
} from "../field-capture/outbox/db";
import { useFieldOutbox } from "../field-capture/outbox/context";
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
import { isOfflineReadablePage } from "../shell/offlinePages";
import { SowingScreen } from "../sowings/SowingScreen";
import { acquireTestAuth } from "../test/auth";
import { pickReference } from "../test/referencePicker";
import { ActionEntryCard } from "./ActionEntryCard";
import type { OfflineActionRequest, SowingCreateAction } from "./api";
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
const LOT = "0197f4a0-0000-7000-8000-000000000201";
const OTHER_LOT = "0197f4a0-0000-7000-8000-000000000202";
const SHELF = "0197f4a0-0000-7000-8000-000000000301";
const TERRACE = "0197f4a0-0000-7000-8000-000000000302";
const SOWING = "0197f4a0-0000-7000-8000-000000000401";
const KEY = "waiting-sowing-0001";
const WAITING =
  "Saved on this device. Florabase sends it as soon as it is connected.";

function lot(id: string, label: string, lifecycle = "active") {
  return {
    id,
    botanical_identity_id: "clitoria",
    botanical_identity: { id: "clitoria", display_label: "Clitoria ternatea" },
    label,
    lifecycle,
  };
}
function place(id: string, name: string) {
  return {
    id,
    display_path: name,
    retired_at: null,
    usage_scopes: ["sowings"],
  };
}
function record(id: string, label: string) {
  return {
    id,
    seed_lot_id: LOT,
    seed_lot: {
      id: LOT,
      label: "Blue packet",
      lifecycle: "active",
      botanical_identity_id: "clitoria",
      botanical_identity_display_label: "Clitoria ternatea",
    },
    label,
    sowing_date: null,
    quantity: null,
    germinated_count: null,
    location_id: null,
    location: null,
    substrate: null,
    method_container: null,
    pretreatment: null,
    temperature_min_c: null,
    temperature_max_c: null,
    environment: null,
    lifecycle: "active",
    notes: null,
    created_at: "2026-12-20T10:00:00Z",
    updated_at: "2026-12-20T10:00:00Z",
  };
}

let sowings: ReturnType<typeof record>[] = [];
let lots: ReturnType<typeof lot>[] = [];
let places: ReturnType<typeof place>[] = [];
let posted: string[] = [];

function saved(id = SOWING) {
  return {
    id: "answer",
    type: "sowing_create",
    outcome: "applied",
    event_ids: [],
    batch_id: null,
    skipped: [],
    move_records: [],
    sowing_id: id,
    observation_id: null,
    entry_not_saved: false,
    replayed: false,
  };
}
function refused(code: string, status = 409) {
  return new ApiError(status, null, {
    detail: { code, message: "The server's own words" },
  });
}

const written: SowingCreateAction["sowing"] = {
  seed_lot_id: LOT,
  label: "Tray A",
  sowing_date: { precision: "day", year: 2026, month: 12, day: 20 },
  quantity: {
    kind: "seed_count",
    value: "20",
    unit: null,
    is_approximate: true,
  },
  germinated_count: 3,
  location_id: SHELF,
  substrate: "Coir",
  method_container: "Covered tray",
  pretreatment: "Soaked",
  temperature_min_c: "20.5",
  temperature_max_c: "28",
  environment: "Bright shade",
  lifecycle: "active",
  notes: "Check daily",
};

function waiting(change: Partial<ActionOutboxEntry> = {}): ActionOutboxEntry {
  return {
    ...newActionEntry(
      SCOPE,
      {
        key: KEY,
        action: { type: "sowing_create", sowing: written },
        label: "Tray A",
        destinationLabel: "Tray shelf",
        sourceLabel: "Clitoria ternatea · Blue packet",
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

/** The page as `OfflineReading` shows it: the queue knows it is offline, the page reads copies. */
async function showPage({
  offline = false,
  demo = false,
  open = undefined as string | undefined,
} = {}) {
  const outer = await authAs({ offline, demo });
  const inner = offline ? await authAs({ demo: true }) : outer;
  mockReads();
  return render(
    <AuthContext value={outer}>
      <FieldOutboxProvider>
        <LookOnlyContext value={offline}>
          <AuthContext value={inner}>
            <SowingScreen initialId={open} />
          </AuthContext>
        </LookOnlyContext>
      </FieldOutboxProvider>
    </AuthContext>,
  );
}

function mockReads() {
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path = new URL(
      input instanceof Request ? input.url : input,
      window.location.origin,
    ).pathname;
    if (init?.method === "POST") {
      posted.push(path);
      return Promise.resolve(Response.json(record(SOWING, "Tray A")));
    }
    const bodies: Record<string, unknown> = {
      "/api/v1/sowings": sowings,
      "/api/v1/locations": places,
      "/api/v1/seed-lots": lots,
    };
    if (path in bodies) return Promise.resolve(Response.json(bodies[path]));
    const found = sowings.find(({ id }) => path === `/api/v1/sowings/${id}`);
    return Promise.resolve(
      found
        ? Response.json(found)
        : Response.json({ detail: "Not found" }, { status: 404 }),
    );
  });
}

async function fill(label: string) {
  fireEvent.click(await screen.findByRole("button", { name: "New sowing" }));
  await pickReference(
    userEvent.setup(),
    await screen.findByLabelText(/^SeedLot/),
    /Blue packet/,
  );
  fireEvent.change(screen.getByLabelText("Sowing label"), {
    target: { value: label },
  });
}
const queue = async () =>
  (await listOutboxEntries(SCOPE)) as ActionOutboxEntry[];
const waitingList = () =>
  screen.findByRole("list", { name: "Sowings saved on this device" });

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
async function showCard(offline: boolean): Promise<void> {
  const auth = await authAs({ offline });
  mockReads();
  const page = (children: ReactNode) => (
    <AuthContext
      value={offline ? { ...auth, offlineReading: auth.capability } : auth}
    >
      <FieldOutboxProvider>{children}</FieldOutboxProvider>
    </AuthContext>
  );
  render(page(<Card />));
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
  window.history.replaceState(null, "", "#/sowings");
  sowings = [record("older", "Older tray")];
  lots = [lot(LOT, "Blue packet"), lot(OTHER_LOT, "White packet")];
  places = [place(SHELF, "Tray shelf"), place(TERRACE, "Terrace")];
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

describe("a new sowing without a connection", () => {
  it("waits in the list, once, with nothing to do on it", async () => {
    await showPage({ offline: true });
    await fill("Tray A");
    expect(
      screen.getByText(/The quantity left in the seed lot is not changed\./),
    ).toBeVisible();
    expect(screen.queryByText(/Saved on this device/)).toBeNull();
    const button = screen.getByRole("button", { name: "Record Sowing" });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(await screen.findByText(WAITING)).toBeVisible();
    const row = within(await waitingList());
    expect(row.getByText("Tray A")).toBeVisible();
    expect(row.getByText("Waiting to send")).toBeVisible();
    expect(row.getByText("From Clitoria ternatea · Blue packet")).toBeVisible();
    // No label, journal, move or count: only the way to "Waiting to send".
    expect(row.queryByRole("button")).toBeNull();
    expect(row.queryByRole("checkbox")).toBeNull();
    expect(
      row.getAllByRole("link").map((link) => link.getAttribute("href")),
    ).toEqual(["#/field-capture/outbox"]);

    const entries = await queue();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      status: "pending",
      attempted: false,
      label: "Tray A",
      sourceLabel: "Clitoria ternatea · Blue packet",
      payload: {
        action: {
          type: "sowing_create",
          sowing: { seed_lot_id: LOT, label: "Tray A", lifecycle: "active" },
        },
      },
    });
    expect(api.submit).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
  });

  it("keeps the form open for the next one, each saved on its own", async () => {
    await showPage({ offline: true });
    await fill("Tray A");
    fireEvent.click(
      screen.getByRole("button", { name: "Save and add another" }),
    );
    expect(
      await screen.findByText(`${WAITING} Add the next one.`),
    ).toBeVisible();
    expect(screen.getByLabelText("Sowing label")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Sowing label"), {
      target: { value: "Tray B" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record Sowing" }));
    const list = within(await waitingList());
    expect(list.getByText("Tray A")).toBeVisible();
    expect(list.getByText("Tray B")).toBeVisible();
    const entries = await queue();
    expect(entries).toHaveLength(2);
    expect(new Set(entries.map(({ id }) => id)).size).toBe(2);
  });

  it("is not offered in the demo, nor with an older server", async () => {
    await showPage({ demo: true });
    await screen.findByText("Older tray");
    expect(screen.queryByRole("button", { name: "New sowing" })).toBeNull();
    cleanup();

    api.isNative.mockReturnValue(true);
    resetServerCapabilities();
    applyServerCapabilities({
      capabilities: ["offline-actions"],
      serverVersion: "0.1.0",
    });
    await showPage({ offline: true });
    await screen.findByText("Older tray");
    expect(screen.queryByRole("button", { name: "New sowing" })).toBeNull();
  });

  it("offers a germination count on a sent sowing, only when it can be kept", async () => {
    sowings = [record(SOWING, "Older tray")];
    window.history.replaceState(null, "", `#/sowings/${SOWING}`);
    await showPage({ offline: true, open: SOWING });
    // A real click focuses the button, so the later heading focus cannot close the menu.
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Record germination" }),
    );
    expect(
      await screen.findByRole("tab", { name: /^Germination/, selected: true }),
    ).toBeVisible();
    cleanup();

    api.isNative.mockReturnValue(true);
    resetServerCapabilities();
    applyServerCapabilities({
      capabilities: ["offline-actions"],
      serverVersion: "0.1.0",
    });
    window.history.replaceState(null, "", `#/sowings/${SOWING}`);
    await showPage({ offline: true, open: SOWING });
    await screen.findByRole("heading", { name: "Older tray" });
    expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
  });

  it("opens only the new sowing form, and only when it can be kept", () => {
    const create = { section: "sowings", action: "create" } as const;
    expect(isOfflineReadablePage(create, true)).toBe(true);
    expect(isOfflineReadablePage(create, false)).toBe(false);
    // The guided sowing also changes the seed lot.
    expect(
      isOfflineReadablePage({ section: "sowings", action: "start" }, true),
    ).toBe(false);
    expect(
      isOfflineReadablePage({ section: "seeds", action: "create" }, true),
    ).toBe(false);
  });
});

describe("a new sowing with a server that answers, or does not", () => {
  it("is saved at once and opens its record", async () => {
    api.submit.mockImplementation(() => {
      sowings = [...sowings, record(SOWING, "Tray A")];
      return Promise.resolve(saved());
    });
    await showPage();
    await fill("Tray A");
    expect(
      screen.queryByText(/The quantity left in the seed lot is not changed/),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Record Sowing" }));
    expect(
      await screen.findByRole("heading", { name: "Tray A" }),
    ).toBeVisible();
    expect(screen.getByText("Sowing was recorded.")).toBeVisible();
    expect(window.location.hash).toBe(`#/sowings/${SOWING}`);
    expect(posted).toEqual([]);
    expect((await queue())[0]).toMatchObject({
      status: "sent",
      savedDirectly: true,
    });
  });

  it("waits when the server goes away, then turns into its record", async () => {
    api.submit.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await showPage();
    await fill("Tray A");
    fireEvent.click(screen.getByRole("button", { name: "Record Sowing" }));
    expect(await screen.findByText(WAITING)).toBeVisible();
    expect(
      within(await waitingList()).getByText("Waiting to send"),
    ).toBeVisible();

    api.submit.mockImplementation(() => {
      sowings = [...sowings, record(SOWING, "Tray A")];
      return Promise.resolve(saved());
    });
    const [entry] = await queue();
    await enqueueOutboxEntry({ ...entry, nextAttemptAt: null });
    window.dispatchEvent(new Event("online"));

    await waitFor(() => {
      expect(
        screen.queryByRole("list", { name: "Sowings saved on this device" }),
      ).toBeNull();
      expect(screen.getByRole("link", { name: /Tray A/ })).toHaveAttribute(
        "href",
        `#/sowings/${SOWING}`,
      );
    });
    // The text about waiting goes with it.
    expect(screen.queryByText(WAITING)).toBeNull();
    const keys = api.submit.mock.calls.map((call) => call[1] as string);
    expect(keys).toEqual([entry.id, entry.id]);
  });

  it("keeps the form when the server refuses, and marks the field", async () => {
    api.submit.mockRejectedValueOnce(refused("seed_lot_gone", 410));
    await showPage();
    await fill("Tray A");
    fireEvent.click(screen.getByRole("button", { name: "Record Sowing" }));
    await waitFor(() => {
      expect(screen.getByLabelText(/^SeedLot/)).toBeInvalid();
    });
    expect(screen.getByLabelText("Sowing label")).toHaveValue("Tray A");
    expect(await queue()).toEqual([]);
  });

  it("uses the earlier endpoint with an older server", async () => {
    api.isNative.mockReturnValue(true);
    resetServerCapabilities();
    applyServerCapabilities({
      capabilities: ["offline-actions"],
      serverVersion: "0.1.0",
    });
    await showPage();
    await fill("Tray A");
    fireEvent.click(screen.getByRole("button", { name: "Record Sowing" }));
    await waitFor(() => {
      expect(posted).toEqual(["/api/v1/sowings"]);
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
      result: { sowing_id: SOWING },
    });
  });
});

describe("a waiting sowing that has to be corrected", () => {
  it.each([
    ["seed_lot_gone", 410, /^SeedLot/, /This seed lot was deleted/],
    ["seed_lot_reversed", 409, /^SeedLot/, /This seed lot was reversed/],
    ["location_gone", 410, "Current location", /location was deleted/],
    [
      "location_scope_not_supported",
      409,
      "Current location",
      /does not accept sowings/,
    ],
  ] as const)(
    "%s: keeps everything and is sent as a new action",
    async (code, status, field, words) => {
      const lotRefused = code.startsWith("seed_lot");
      await enqueueOutboxEntry(waiting());
      api.submit.mockRejectedValueOnce(refused(code, status));
      await flush();
      expect(await getOutboxEntry(KEY)).toMatchObject({
        status: "needs_attention",
        lastError: { code },
        payload: { action: { sowing: written } },
      });

      const before = (await getOutboxEntry(KEY)) as ActionOutboxEntry;
      await showCard(false);
      expect(await screen.findByRole("alert")).toHaveTextContent(words);
      expect(screen.getByText("Check daily")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Edit" }));
      const picker = await screen.findByLabelText(field);
      const dialog = within(
        screen.getByRole("dialog", { name: "Edit waiting sowing" }),
      );
      expect(picker).toBeInvalid();
      expect(dialog.getByLabelText("Substrate")).toHaveValue("Coir");
      await pickReference(
        userEvent.setup(),
        picker,
        lotRefused ? /White packet/ : /Terrace/,
      );
      api.submit.mockResolvedValue(saved());
      fireEvent.click(dialog.getByRole("button", { name: "Save" }));

      await waitFor(async () => {
        expect(await getOutboxEntry(KEY)).toBeNull();
        expect((await queue()).map((entry) => entry.status)).toEqual(["sent"]);
      });
      expect(
        await screen.findByRole("link", { name: "Open sowing" }),
      ).toHaveAttribute("href", `#/sowings/${SOWING}`);
      const [entry] = await queue();
      expect(entry.idempotencyKey).not.toBe(KEY);
      expect(entry.createdAt).toBe(before.createdAt);
      const [payload] = api.submit.mock.lastCall as [OfflineActionRequest];
      expect(payload).toEqual({
        recorded_at: before.payload.recorded_at,
        action: {
          type: "sowing_create",
          sowing: {
            ...written,
            ...(lotRefused
              ? { seed_lot_id: OTHER_LOT }
              : { location_id: TERRACE }),
          },
        },
      });
      expect(entry).toMatchObject(
        lotRefused
          ? {
              sourceLabel: "Clitoria ternatea · White packet",
              destinationLabel: "Tray shelf",
            }
          : { destinationLabel: "Terrace" },
      );
    },
  );

  it("can be corrected before it is sent, without a connection", async () => {
    await enqueueOutboxEntry(waiting());
    await showCard(true);
    expect(
      await screen.findByText(
        /From Clitoria ternatea · Blue packet · ~20 seeds · In Tray shelf/,
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const place = await screen.findByLabelText("Current location");
    await waitFor(() => {
      expect(place).toHaveValue("Tray shelf");
    });
    const user = userEvent.setup();
    await user.clear(place);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(async () => {
      expect((await queue())[0]?.id).not.toBe(KEY);
    });
    const [entry] = await queue();
    expect(entry.status).toBe("pending");
    expect(entry.payload.action).toMatchObject({
      sowing: { ...written, location_id: null },
    });
    // The card no longer names a place that was taken away.
    expect(entry.destinationLabel).toBeUndefined();
    expect(api.submit).not.toHaveBeenCalled();
  });

  it("asks before a changed form is closed", async () => {
    await enqueueOutboxEntry(waiting());
    await showCard(true);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(await screen.findByLabelText("Substrate"), {
      target: { value: "Sand" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("button", { name: "Continue editing" }),
    ).toBeVisible();
    expect((await queue()).map(({ id }) => id)).toEqual([KEY]);
  });
});
