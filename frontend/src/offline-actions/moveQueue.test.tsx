import "fake-indexeddb/auto";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, type ProtectedRequestCapability } from "../auth/api";
import { AuthContext } from "../auth/context";
import { LookOnlyContext } from "../components/lookOnly";
import {
  useFieldOutbox,
  type OutboxContextValue,
} from "../field-capture/outbox/context";
import {
  ENTRIES_STORE,
  enqueueOutboxEntry,
  getOutboxEntry,
  listOutboxEntries,
  openOutboxDb,
} from "../field-capture/outbox/db";
import { FieldOutboxProvider } from "../field-capture/outbox/OutboxProvider";
import { flushFieldOutbox } from "../field-capture/outbox/sender";
import { withOutboxSenderLock } from "../field-capture/outbox/lock";
import {
  makeScopeKey,
  type ActionOutboxEntry,
} from "../field-capture/outbox/types";
import {
  applyServerCapabilities,
  resetServerCapabilities,
} from "../mobile/capabilities";
import { MoveDialog } from "../move/MoveDialog";
import { acquireTestAuth } from "../test/auth";
import { ActionEntryCard } from "./ActionEntryCard";
import type { MoveAction, OfflineActionRequest } from "./api";
import { newActionEntry, saveAction } from "./save";
import { RecordLocationLink } from "./WaitingMovePlace";

const api = vi.hoisted(() => ({
  submit: vi.fn(),
  byKey: vi.fn(),
  listLocations: vi.fn(),
  previewMove: vi.fn(),
  createMove: vi.fn(),
  isNative: vi.fn(() => false),
}));

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  submitOfflineAction: api.submit,
  readOfflineActionByKey: api.byKey,
}));

vi.mock("../locations/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../locations/api")>()),
  listLocations: api.listLocations,
}));

vi.mock("../move/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../move/api")>()),
  previewMove: api.previewMove,
  createMove: api.createMove,
}));

vi.mock("../mobile/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../mobile/runtime")>()),
  isNativeShell: api.isNative,
}));

const SCOPE = { serverUrl: window.location.origin, userId: "ann" };
const PLANT_1 = "0197f4a0-0000-7000-8000-000000000001";
const PLANT_2 = "0197f4a0-0000-7000-8000-000000000002";
const LOC_A = "0197f4a0-0000-7000-8000-0000000000a1";
const LOC_B = "0197f4a0-0000-7000-8000-0000000000b2";
const LOC_C = "0197f4a0-0000-7000-8000-0000000000c3";
const DAY = { precision: "day" as const, year: 2026, month: 12, day: 20 };

const capability = {
  isAuthorized: () => true,
} as unknown as ProtectedRequestCapability;

function moveAction(
  plantId: string,
  seen: string | null,
  to: string,
): MoveAction {
  return {
    type: "move",
    targets: [{ kind: "plant", id: plantId, seen_location_id: seen }],
    to_location_id: to,
    occurred_on: DAY,
    reason: null,
  };
}

function appliedMoveResponse(
  key: string,
  action: MoveAction,
  destName = "Greenhouse",
) {
  return {
    id: `res-${key}`,
    type: "move" as const,
    outcome: "applied" as const,
    event_ids: [`ev-${key}`],
    batch_id: `batch-${key}`,
    skipped: [],
    move_records: action.targets.map((t) => ({
      kind: t.kind,
      id: t.id,
      label: `Plant ${t.id.slice(-1)}`,
      status: "moved" as const,
      current_location_id: action.to_location_id,
      current_location: destName,
    })),
    sowing_id: null,
    observation_id: null,
    entry_not_saved: false,
    replayed: false,
  };
}

async function clearDb() {
  const db = await openOutboxDb();
  const tx = db.transaction(ENTRIES_STORE, "readwrite");
  tx.objectStore(ENTRIES_STORE).clear();
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => {
      resolve();
    };
    tx.onerror = () => {
      reject(tx.error ?? new Error("clear failed"));
    };
  });
}

function flushOptions(nowMs: () => number) {
  return {
    scope: SCOPE,
    csrfToken: "csrf",
    capability,
    onUnauthorized: vi.fn(),
    now: nowMs,
    random: () => 0,
    forceLockFallback: true,
    checkCapability: () => true,
  };
}

beforeEach(async () => {
  vi.clearAllMocks();
  api.isNative.mockReturnValue(false);
  resetServerCapabilities();
  await clearDb();
  api.listLocations.mockResolvedValue([
    {
      id: LOC_A,
      display_path: "Terrace",
      retired_at: null,
      usage_scopes: ["plants", "seed_lots", "sowings"],
    },
    {
      id: LOC_B,
      display_path: "Greenhouse",
      retired_at: null,
      usage_scopes: ["plants", "seed_lots", "sowings"],
    },
    {
      id: LOC_C,
      display_path: "Balcony",
      retired_at: null,
      usage_scopes: ["plants", "seed_lots", "sowings"],
    },
  ]);
});

afterEach(async () => {
  cleanup();
  resetServerCapabilities();
  // Sending goes on after a screen is closed: the next test starts when this one's has ended.
  await waitFor(async () => {
    const { acquired } = await withOutboxSenderLock(
      makeScopeKey(SCOPE),
      () => Promise.resolve(),
      { forceFallback: true },
    );
    expect(acquired).toBe(true);
  });
});

describe("offline move queue ordering and compatibility", () => {
  it("holds B->C while A->B is in backoff, sends independent moves, then sends B->C after A->B succeeds", async () => {
    let clock = 1_700_000_000_000;
    const now = () => clock;
    const ab = moveAction(PLANT_1, LOC_A, LOC_B);
    const bc = moveAction(PLANT_1, LOC_B, LOC_C);
    const other = moveAction(PLANT_2, LOC_A, LOC_C);

    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        {
          key: "key-ab-0000000001",
          action: ab,
          label: "Plant 1",
          destinationLabel: "Greenhouse",
        },
        clock,
      ),
    );
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        {
          key: "key-bc-0000000002",
          action: bc,
          label: "Plant 1",
          destinationLabel: "Balcony",
        },
        clock + 10,
      ),
    );
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        {
          key: "key-p2-0000000003",
          action: other,
          label: "Plant 2",
          destinationLabel: "Balcony",
        },
        clock + 20,
      ),
    );

    const sentKeys: string[] = [];
    let failAb = true;
    api.submit.mockImplementation(
      (payload: OfflineActionRequest, key: string) => {
        sentKeys.push(key);
        if (key === "key-ab-0000000001" && failAb) {
          return Promise.reject(
            new ApiError(503, null, {
              detail: { code: "try_again", message: "Busy" },
            }),
          );
        }
        return Promise.resolve(
          appliedMoveResponse(key, payload.action as MoveAction),
        );
      },
    );

    // Pass 1: A->B gets 503 -> B->C MUST NOT be sent, but independent Plant 2 IS sent!
    await flushFieldOutbox(flushOptions(now));
    expect(sentKeys).toEqual(["key-ab-0000000001", "key-p2-0000000003"]);
    expect((await getOutboxEntry("key-bc-0000000002"))?.status).toBe("pending");
    expect((await getOutboxEntry("key-p2-0000000003"))?.status).toBe("sent");

    // Pass 2 while A->B is still in backoff: B->C STILL held back!
    clock += 1000;
    await flushFieldOutbox(flushOptions(now));
    expect(sentKeys).toEqual(["key-ab-0000000001", "key-p2-0000000003"]);

    // Pass 3 after backoff expires and A->B succeeds: B->C immediately follows in the same pass!
    failAb = false;
    clock += 60_000;
    await flushFieldOutbox(flushOptions(now));
    expect(sentKeys).toEqual([
      "key-ab-0000000001",
      "key-p2-0000000003",
      "key-ab-0000000001",
      "key-bc-0000000002",
    ]);
    expect((await getOutboxEntry("key-ab-0000000001"))?.status).toBe("sent");
    expect((await getOutboxEntry("key-bc-0000000002"))?.status).toBe("sent");
  });

  it("flags B->C as needs_attention when A->B is refused", async () => {
    const clock = 1_700_000_000_000;
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        {
          key: "key-ab-0000000001",
          action: moveAction(PLANT_1, LOC_A, LOC_B),
          label: "Plant 1",
        },
        clock,
      ),
    );
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        {
          key: "key-bc-0000000002",
          action: moveAction(PLANT_1, LOC_B, LOC_C),
          label: "Plant 1",
        },
        clock + 10,
      ),
    );

    api.submit.mockRejectedValueOnce(
      new ApiError(409, null, {
        detail: {
          code: "move_conflict",
          message: "Place changed",
          records: [
            {
              kind: "plant",
              id: PLANT_1,
              label: "Plant 1",
              status: "location_changed",
              current_location_id: LOC_C,
              current_location: "Balcony",
            },
          ],
        },
      }),
    );

    await flushFieldOutbox(flushOptions(() => clock));
    expect(api.submit).toHaveBeenCalledTimes(1);
    const first = await getOutboxEntry("key-ab-0000000001");
    const second = await getOutboxEntry("key-bc-0000000002");
    expect(first?.status).toBe("needs_attention");
    expect(first?.lastError?.code).toBe("move_conflict");
    expect(second?.status).toBe("needs_attention");
    expect(second?.lastError?.code).toBe("earlier_move_failed");
  });

  it("flags B->C when the user discards A->B", async () => {
    const clock = 1_700_000_000_000;
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        {
          key: "key-ab-0000000001",
          action: moveAction(PLANT_1, LOC_A, LOC_B),
          label: "Plant 1",
        },
        clock,
      ),
    );
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        {
          key: "key-bc-0000000002",
          action: moveAction(PLANT_1, LOC_B, LOC_C),
          label: "Plant 1",
        },
        clock + 10,
      ),
    );

    const { auth } = await acquireTestAuth();
    const annSession =
      auth.state.status === "authenticated"
        ? { ...auth.state.session, user_id: "ann" }
        : (() => {
            throw new Error("expected authenticated test auth");
          })();
    let outboxRef: OutboxContextValue | null = null;
    function Probe() {
      outboxRef = useFieldOutbox();
      return null;
    }
    render(
      <AuthContext
        value={{ ...auth, state: { status: "offline", session: annSession } }}
      >
        <FieldOutboxProvider>
          <Probe />
        </FieldOutboxProvider>
      </AuthContext>,
    );
    await waitFor(() => {
      expect(outboxRef?.entries.length).toBe(2);
    });
    await act(async () => {
      expect(await outboxRef?.discardAction("key-ab-0000000001", false)).toBe(
        "done",
      );
    });
    const second = await getOutboxEntry("key-bc-0000000002");
    expect(second?.status).toBe("needs_attention");
    expect(second?.lastError?.code).toBe("earlier_move_discarded");
  });

  it("recovers a move left in sending when the app closed and replays with the same key", async () => {
    const clock = 1_700_000_000_000;
    const action = moveAction(PLANT_1, LOC_A, LOC_B);
    const stuck: ActionOutboxEntry = {
      ...newActionEntry(
        SCOPE,
        { key: "key-stuck-0000001", action, label: "Plant 1" },
        clock,
      ),
      status: "sending",
      attempted: true,
      heldUntil: clock - 1000,
    };
    await enqueueOutboxEntry(stuck);
    api.submit.mockResolvedValueOnce(
      appliedMoveResponse("key-stuck-0000001", action),
    );

    await flushFieldOutbox(flushOptions(() => clock + 30_000));
    expect(api.submit).toHaveBeenCalledWith(
      stuck.payload,
      "key-stuck-0000001",
      "csrf",
      capability,
      expect.any(AbortSignal),
    );
    expect((await getOutboxEntry("key-stuck-0000001"))?.status).toBe("sent");
  });

  it("holds moves on an older server without offline-actions-material and still sends beta.19 entries", async () => {
    const clock = 1_700_000_000_000;
    // Beta.19 journal_entry (no destinationLabel, no new fields).
    const beta19Entry: ActionOutboxEntry = {
      id: "key-beta19-000001",
      idempotencyKey: "key-beta19-000001",
      kind: "action",
      payloadVersion: 1,
      serverUrl: SCOPE.serverUrl,
      userId: SCOPE.userId,
      payload: {
        recorded_at: new Date(clock).toISOString(),
        action: {
          type: "journal_entry",
          target_kind: "plant",
          target_id: PLANT_1,
          event: {
            kind: "observation",
            occurred_on: DAY,
            notes: "beta.19 note",
          },
        },
      },
      label: "Hoya",
      status: "pending",
      attempted: false,
      heldUntil: null,
      savedDirectly: false,
      createdAt: new Date(clock).toISOString(),
      updatedAt: new Date(clock).toISOString(),
      attempts: 0,
      nextAttemptAt: null,
      lastError: null,
    };
    await enqueueOutboxEntry(beta19Entry);
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        {
          key: "key-move-old-0001",
          action: moveAction(PLANT_1, LOC_A, LOC_B),
          label: "Hoya",
        },
        clock + 10,
      ),
    );

    api.submit.mockResolvedValueOnce({
      id: "res-beta19",
      type: "journal_entry",
      outcome: "applied",
      event_ids: ["ev-1"],
      skipped: [],
      entry_not_saved: false,
      replayed: false,
    });

    await flushFieldOutbox({
      ...flushOptions(() => clock),
      checkCapability: (cap) => cap === "offline-actions",
    });
    expect(api.submit).toHaveBeenCalledTimes(1);
    expect((await getOutboxEntry("key-beta19-000001"))?.status).toBe("sent");
    const heldMove = await getOutboxEntry("key-move-old-0001");
    expect(heldMove?.status).toBe("pending");
    expect(heldMove?.lastError?.code).toBe("server_unsupported");
  });

  it("queues B->C instead of sending directly when A->B is already waiting", async () => {
    const clock = 1_700_000_000_000;
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        {
          key: "key-ab-0000000001",
          action: moveAction(PLANT_1, LOC_A, LOC_B),
          label: "Plant 1",
        },
        clock,
      ),
    );
    const saved = await saveAction(
      SCOPE,
      {
        key: "key-bc-0000000002",
        action: moveAction(PLANT_1, LOC_B, LOC_C),
        label: "Plant 1",
        destinationLabel: "Balcony",
      },
      { csrfToken: "csrf", capability, onUnauthorized: vi.fn() },
    );
    expect(saved.status).toBe("waiting");
    expect(api.submit).not.toHaveBeenCalled();
    expect((await listOutboxEntries(SCOPE)).length).toBe(2);
  });
});

describe("MoveDialog, ActionEntryCard and waiting-move overlay", () => {
  it("queues an offline move once on double press and overlays Waiting to send until sent", async () => {
    const { auth } = await acquireTestAuth();
    const annSession =
      auth.state.status === "authenticated"
        ? { ...auth.state.session, user_id: "ann" }
        : (() => {
            throw new Error("expected authenticated test auth");
          })();
    const offlineCapability = {
      isAuthorized: () => false,
    } as unknown as ProtectedRequestCapability;
    const onDone = vi.fn();

    render(
      <AuthContext
        value={{
          ...auth,
          capability: offlineCapability,
          state: { status: "offline", session: annSession },
        }}
      >
        <FieldOutboxProvider>
          <LookOnlyContext value={true}>
            <RecordLocationLink
              kind="plant"
              id={PLANT_1}
              locationId={LOC_A}
              locationLabel="Terrace"
            />
            <MoveDialog
              targets={[
                {
                  kind: "plant",
                  id: PLANT_1,
                  label: "Hoya",
                  locationId: LOC_A,
                  locationLabel: "Terrace",
                },
              ]}
              onDone={onDone}
            />
          </LookOnlyContext>
        </FieldOutboxProvider>
      </AuthContext>,
    );

    await choosePlace(/Target Location/i, "Greenhouse");
    expect(
      await screen.findByText(/The server checks each item's place/i),
    ).toBeTruthy();

    const applyButton = screen.getByRole("button", { name: /Apply move/i });
    fireEvent.click(applyButton);
    fireEvent.click(applyButton);

    // Nothing is said to be saved before it is.
    expect(screen.queryByText(/Saved on this device/i)).toBeNull();
    await waitFor(async () => {
      expect(await listOutboxEntries(SCOPE)).toHaveLength(1);
    });
    expect(
      await screen.findByText(
        "Saved on this device. Florabase sends it as soon as it is connected.",
      ),
    ).toBeTruthy();
    expect(await screen.findByText("Waiting to send")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Greenhouse" })).toBeTruthy();
    expect(await listOutboxEntries(SCOPE)).toHaveLength(1);
    expect(api.previewMove).not.toHaveBeenCalled();
    expect(api.createMove).not.toHaveBeenCalled();
  });

  it("uses legacy /api/v1/moves on an older server and offers nothing offline or in demo", async () => {
    api.isNative.mockReturnValue(true);
    applyServerCapabilities({
      capabilities: ["device-auth", "offline-actions"],
      serverVersion: "0.1.0-beta.19",
    });
    const { auth: baseAuth } = await acquireTestAuth();
    const auth =
      baseAuth.state.status === "authenticated"
        ? {
            ...baseAuth,
            state: {
              ...baseAuth.state,
              session: { ...baseAuth.state.session, user_id: "ann" },
            },
          }
        : baseAuth;
    api.previewMove.mockResolvedValueOnce({
      target_location_id: LOC_B,
      target_location: "Greenhouse",
      target_updated_at: "2026-12-20T00:00:00Z",
      selected_count: 1,
      move_count: 1,
      unchanged_count: 0,
      can_apply: true,
      rows: [
        {
          kind: "plant",
          id: PLANT_1,
          label: "Hoya",
          current_location_id: LOC_A,
          current_location: "Terrace",
          updated_at: "2026-12-20T00:00:00Z",
          status: "move",
        },
      ],
    });
    api.createMove.mockResolvedValueOnce({
      batch_id: "b1",
      moved_count: 1,
      unchanged_count: 0,
      results: [
        {
          kind: "plant",
          id: PLANT_1,
          label: "Hoya",
          status: "moved",
          from_location: { id: LOC_A, display_path: "Terrace" },
          to_location: { id: LOC_B, display_path: "Greenhouse" },
          updated_at: "2026-12-20T00:00:00Z",
        },
      ],
    });

    render(
      <AuthContext value={auth}>
        <FieldOutboxProvider>
          <MoveDialog
            targets={[
              {
                kind: "plant",
                id: PLANT_1,
                label: "Hoya",
                locationId: LOC_A,
                locationLabel: "Terrace",
              },
            ]}
            onDone={vi.fn()}
          />
        </FieldOutboxProvider>
      </AuthContext>,
    );

    const picker = await screen.findByLabelText(/Target Location/i);
    fireEvent.change(picker, { target: { value: LOC_B } });
    fireEvent.click(screen.getByRole("button", { name: /Preview move/i }));
    const applyButton = await screen.findByRole("button", {
      name: /Apply move \(1\)/i,
    });
    fireEvent.click(applyButton);

    await waitFor(() => {
      expect(api.createMove).toHaveBeenCalledTimes(1);
    });
    expect(api.submit).not.toHaveBeenCalled();
  });

  it("offers Move it anyway and Leave it on move_conflict, sending a new key with present location as seen", async () => {
    const { auth: baseAuth } = await acquireTestAuth();
    const auth =
      baseAuth.state.status === "authenticated"
        ? {
            ...baseAuth,
            state: {
              ...baseAuth.state,
              session: { ...baseAuth.state.session, user_id: "ann" },
            },
          }
        : baseAuth;
    const entry: ActionOutboxEntry = {
      ...newActionEntry(
        SCOPE,
        {
          key: "key-conflict-0001",
          action: moveAction(PLANT_1, LOC_A, LOC_B),
          label: "Hoya",
          destinationLabel: "Greenhouse",
        },
        1_700_000_000_000,
      ),
      status: "needs_attention",
      attempted: true,
      lastError: {
        kind: "conflict",
        status: 409,
        code: "move_conflict",
        message: "No items were moved because their place changed meanwhile.",
        records: [
          {
            kind: "plant",
            id: PLANT_1,
            label: "Hoya",
            status: "location_changed",
            current_location_id: LOC_C,
            current_location: "Balcony",
          },
        ],
      },
    };
    await enqueueOutboxEntry(entry);
    api.submit.mockResolvedValueOnce(
      appliedMoveResponse("new-key", moveAction(PLANT_1, LOC_C, LOC_B)),
    );

    render(
      <AuthContext value={auth}>
        <FieldOutboxProvider>
          <ul>
            <ActionEntryCard
              entry={entry}
              status="Needs attention"
              canSend={true}
            />
          </ul>
        </FieldOutboxProvider>
      </AuthContext>,
    );

    expect(screen.getByText(/Hoya: now in Balcony\./i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Move it anyway/i }));

    await waitFor(() => {
      expect(api.submit).toHaveBeenCalledTimes(1);
    });
    const [submittedPayload, submittedKey] = api.submit.mock.calls[0] as [
      OfflineActionRequest,
      string,
    ];
    expect(submittedKey).not.toBe("key-conflict-0001");
    expect(submittedPayload.action).toEqual({
      type: "move",
      targets: [{ kind: "plant", id: PLANT_1, seen_location_id: LOC_C }],
      to_location_id: LOC_B,
      occurred_on: DAY,
      reason: null,
    });
  });

  it("offers Choose another location on target_location_gone and replaces with a new key", async () => {
    const { auth: baseAuth } = await acquireTestAuth();
    const auth =
      baseAuth.state.status === "authenticated"
        ? {
            ...baseAuth,
            state: {
              ...baseAuth.state,
              session: { ...baseAuth.state.session, user_id: "ann" },
            },
          }
        : baseAuth;
    const entry: ActionOutboxEntry = {
      ...newActionEntry(
        SCOPE,
        {
          key: "key-gone-loc-0001",
          action: moveAction(PLANT_1, LOC_A, LOC_B),
          label: "Hoya",
          destinationLabel: "Deleted room",
        },
        1_700_000_000_000,
      ),
      status: "needs_attention",
      attempted: true,
      lastError: {
        kind: "record_gone",
        status: 410,
        code: "target_location_gone",
        message: "The chosen location was deleted.",
      },
    };
    await enqueueOutboxEntry(entry);
    api.submit.mockResolvedValueOnce(
      appliedMoveResponse(
        "new-key",
        moveAction(PLANT_1, LOC_A, LOC_C),
        "Balcony",
      ),
    );

    render(
      <AuthContext value={auth}>
        <FieldOutboxProvider>
          <ul>
            <ActionEntryCard
              entry={entry}
              status="Needs attention"
              canSend={true}
            />
          </ul>
        </FieldOutboxProvider>
      </AuthContext>,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Choose another location/i }),
    );
    const locDialog = await screen.findByRole("dialog", {
      name: /Choose another location/i,
    });
    await choosePlace(/Choose another location/i, "Balcony", within(locDialog));
    const moveHere = within(locDialog).getByRole("button", {
      name: /Move here/i,
    });
    await waitFor(() => {
      expect(moveHere).toBeEnabled();
    });
    fireEvent.click(moveHere);

    await waitFor(() => {
      expect(api.submit).toHaveBeenCalledTimes(1);
    });
    const [submittedPayload, submittedKey] = api.submit.mock.calls[0] as [
      OfflineActionRequest,
      string,
    ];
    expect(submittedKey).not.toBe("key-gone-loc-0001");
    expect(submittedPayload.action).toEqual(moveAction(PLANT_1, LOC_A, LOC_C));
  });

  it("lists unmoved records on partly_applied and lets Move it anyway send only location_changed rows", async () => {
    const { auth: baseAuth } = await acquireTestAuth();
    const auth =
      baseAuth.state.status === "authenticated"
        ? {
            ...baseAuth,
            state: {
              ...baseAuth.state,
              session: { ...baseAuth.state.session, user_id: "ann" },
            },
          }
        : baseAuth;
    const action: MoveAction = {
      type: "move",
      targets: [
        { kind: "plant", id: PLANT_1, seen_location_id: LOC_A },
        { kind: "plant", id: PLANT_2, seen_location_id: LOC_A },
      ],
      to_location_id: LOC_B,
      occurred_on: DAY,
      reason: null,
    };
    const entry: ActionOutboxEntry = {
      ...newActionEntry(
        SCOPE,
        {
          key: "key-partial-0001",
          action,
          label: "2 items",
          destinationLabel: "Greenhouse",
        },
        1_700_000_000_000,
      ),
      status: "needs_attention",
      attempted: true,
      result: {
        id: "act-partial-1",
        type: "move",
        outcome: "partly_applied",
        event_ids: ["ev-partial-1"],
        batch_id: "batch-partial-1",
        skipped: [],
        move_records: [
          {
            kind: "plant",
            id: PLANT_1,
            label: "Hoya",
            status: "moved",
            current_location_id: LOC_B,
            current_location: "Greenhouse",
          },
          {
            kind: "plant",
            id: PLANT_2,
            label: "Fern",
            status: "location_changed",
            current_location_id: LOC_C,
            current_location: "Balcony",
          },
        ],
        sowing_id: null,
        observation_id: null,
        entry_not_saved: false,
        replayed: false,
      },
      lastError: {
        kind: "validation",
        status: 201,
        code: "move_partly_applied",
        message: "Some items moved; others need a decision.",
        records: [
          {
            kind: "plant",
            id: PLANT_2,
            label: "Fern",
            status: "location_changed",
            current_location_id: LOC_C,
            current_location: "Balcony",
          },
        ],
      },
    };
    await enqueueOutboxEntry(entry);
    api.submit.mockResolvedValueOnce(
      appliedMoveResponse("new-partial-key", moveAction(PLANT_2, LOC_C, LOC_B)),
    );

    render(
      <AuthContext value={auth}>
        <FieldOutboxProvider>
          <ul>
            <ActionEntryCard
              entry={entry}
              status="Needs attention"
              canSend={true}
            />
          </ul>
        </FieldOutboxProvider>
      </AuthContext>,
    );

    expect(screen.getByText(/Fern: now in Balcony\./i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Leave it/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Move it anyway/i }));

    await waitFor(() => {
      expect(api.submit).toHaveBeenCalledTimes(1);
    });
    const [submittedPayload, submittedKey] = api.submit.mock.calls[0] as [
      OfflineActionRequest,
      string,
    ];
    expect(submittedKey).not.toBe("key-partial-0001");
    expect(submittedPayload.action).toEqual(moveAction(PLANT_2, LOC_C, LOC_B));
    const original = await getOutboxEntry("key-partial-0001");
    expect(original?.status).toBe("sent");
  });
});

/** The picker opens only once the places are loaded. */
async function choosePlace(
  picker: RegExp,
  place: string,
  within_: Pick<typeof screen, "findByRole"> = screen,
) {
  const field = await within_.findByRole("combobox", { name: picker });
  await waitFor(() => {
    expect(field).toBeEnabled();
  });
  fireEvent.click(field);
  fireEvent.click(await within_.findByRole("option", { name: place }));
}

async function annAuth() {
  const { auth } = await acquireTestAuth();
  if (auth.state.status !== "authenticated") throw new Error("auth");
  return {
    ...auth,
    state: {
      ...auth.state,
      session: { ...auth.state.session, user_id: "ann" },
    },
  };
}
function partial(targets: string[], movedIds: string[]) {
  const action: MoveAction = {
    type: "move",
    targets: targets.map((id) => ({
      kind: "plant" as const,
      id,
      seen_location_id: LOC_A,
    })),
    to_location_id: LOC_B,
    occurred_on: DAY,
    reason: null,
  };
  const result = {
    ...appliedMoveResponse("p", action),
    outcome: "partly_applied" as const,
    move_records: targets.map((id) => ({
      kind: "plant" as const,
      id,
      label: id.slice(-1),
      status: movedIds.includes(id)
        ? ("moved" as const)
        : ("location_changed" as const),
      current_location_id: movedIds.includes(id) ? LOC_B : LOC_C,
      current_location: movedIds.includes(id) ? "Greenhouse" : "Balcony",
    })),
  };
  return { action, result };
}
describe("a later move of the same items", () => {
  it("sends Move it anyway after a partial move although a later move of the same item waits for a decision", async () => {
    const { action, result } = partial([PLANT_1, PLANT_2], [PLANT_1]);
    const clock = Date.now() - 60_000;
    const first: ActionOutboxEntry = {
      ...newActionEntry(
        SCOPE,
        {
          key: "k-first-00000001",
          action,
          label: "2",
          destinationLabel: "Greenhouse",
        },
        clock,
      ),
      status: "needs_attention",
      attempted: true,
      result,
      lastError: {
        kind: "conflict",
        status: null,
        code: "move_partly_applied",
        message: "x",
      },
    };
    const second: ActionOutboxEntry = {
      ...newActionEntry(
        SCOPE,
        {
          key: "k-second-0000001",
          action: moveAction(PLANT_2, LOC_B, LOC_A),
          label: "2",
        },
        clock + 10,
      ),
      status: "needs_attention",
      lastError: {
        kind: "conflict",
        status: null,
        code: "earlier_move_failed",
        message: "x",
      },
    };
    await enqueueOutboxEntry(first);
    await enqueueOutboxEntry(second);
    api.submit.mockImplementation((p: OfflineActionRequest, key: string) =>
      Promise.resolve(appliedMoveResponse(key, p.action as MoveAction)),
    );
    render(
      <AuthContext value={await annAuth()}>
        <FieldOutboxProvider>
          <ul>
            <ActionEntryCard entry={first} status="x" canSend />
          </ul>
        </FieldOutboxProvider>
      </AuthContext>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Move it anyway/i }));
    await waitFor(() => {
      expect(api.submit).toHaveBeenCalledTimes(1);
    });
  });
  it("holds back after a partial move only what did not move", async () => {
    const { action, result } = partial([PLANT_1, PLANT_2], [PLANT_1]);
    const clock = 1_700_000_000_000;
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        { key: "k-first-00000001", action, label: "2" },
        clock,
      ),
    );
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        {
          key: "k-second-0000001",
          action: moveAction(PLANT_1, LOC_B, LOC_C),
          label: "1",
        },
        clock + 10,
      ),
    );
    api.submit
      .mockResolvedValueOnce(result)
      .mockImplementation((p: OfflineActionRequest, key: string) =>
        Promise.resolve(appliedMoveResponse(key, p.action as MoveAction)),
      );
    await flushFieldOutbox(flushOptions(() => clock + 100));
    expect((await getOutboxEntry("k-second-0000001"))?.status).toBe("sent");
  });
  it("takes the waiting place as the one seen when connected behind a waiting move", async () => {
    const e = newActionEntry(
      SCOPE,
      {
        key: "k-first-00000001",
        action: moveAction(PLANT_1, LOC_A, LOC_B),
        label: "Hoya",
        destinationLabel: "Greenhouse",
      },
      Date.now() - 1000,
    );
    await enqueueOutboxEntry({
      ...e,
      attempts: 1,
      attempted: true,
      nextAttemptAt: new Date(Date.now() + 600_000).toISOString(),
    });
    api.previewMove.mockResolvedValue({
      target_location_id: LOC_C,
      target_location: "Balcony",
      target_updated_at: "2026-12-20T00:00:00Z",
      selected_count: 1,
      move_count: 1,
      unchanged_count: 0,
      can_apply: true,
      rows: [
        {
          kind: "plant",
          id: PLANT_1,
          label: "Hoya",
          current_location_id: LOC_A,
          current_location: "Terrace",
          updated_at: "2026-12-20T00:00:00Z",
          status: "move",
        },
      ],
    });
    render(
      <AuthContext value={await annAuth()}>
        <FieldOutboxProvider>
          <MoveDialog
            targets={[
              {
                kind: "plant",
                id: PLANT_1,
                label: "Hoya",
                locationId: LOC_B,
                locationLabel: "Greenhouse",
              },
            ]}
            onDone={vi.fn()}
          />
        </FieldOutboxProvider>
      </AuthContext>,
    );
    await choosePlace(/Target Location/i, "Balcony");
    fireEvent.click(screen.getByRole("button", { name: /Preview move/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Apply move \(1\)/i }),
    );
    await waitFor(async () => {
      expect((await listOutboxEntries(SCOPE)).length).toBe(2);
    });
    const later = (await listOutboxEntries(SCOPE))[1] as ActionOutboxEntry;
    expect(
      (later.payload.action as MoveAction).targets[0].seen_location_id,
    ).toBe(LOC_B);
  });
  it("takes the waiting place as seen also when the queue is read after the preview", async () => {
    const e = newActionEntry(
      SCOPE,
      {
        key: "k-first-00000001",
        action: moveAction(PLANT_1, LOC_A, LOC_B),
        label: "Hoya",
        destinationLabel: "Greenhouse",
      },
      Date.now() - 1000,
    );
    await enqueueOutboxEntry({
      ...e,
      attempts: 1,
      attempted: true,
      nextAttemptAt: new Date(Date.now() + 600_000).toISOString(),
    });
    api.previewMove.mockResolvedValue({
      target_location_id: LOC_C,
      target_location: "Balcony",
      target_updated_at: "2026-12-20T00:00:00Z",
      selected_count: 1,
      move_count: 1,
      unchanged_count: 0,
      can_apply: true,
      rows: [
        {
          kind: "plant",
          id: PLANT_1,
          label: "Hoya",
          current_location_id: LOC_A,
          current_location: "Terrace",
          updated_at: "2026-12-20T00:00:00Z",
          status: "move",
        },
      ],
    });
    render(
      <AuthContext value={await annAuth()}>
        <FieldOutboxProvider>
          <MoveDialog
            targets={[
              {
                kind: "plant",
                id: PLANT_1,
                label: "Hoya",
                locationId: LOC_B,
                locationLabel: "Greenhouse",
              },
            ]}
            onDone={vi.fn()}
          />
        </FieldOutboxProvider>
      </AuthContext>,
    );
    const picker = await screen.findByRole("combobox", {
      name: /Target Location/i,
    });
    fireEvent.click(picker);
    fireEvent.click(await screen.findByRole("option", { name: "Balcony" }));
    fireEvent.click(screen.getByRole("button", { name: /Preview move/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Apply move \(1\)/i }),
    );
    await waitFor(async () => {
      expect((await listOutboxEntries(SCOPE)).length).toBe(2);
    });
    const later = (await listOutboxEntries(SCOPE))[1] as ActionOutboxEntry;
    expect(
      (later.payload.action as MoveAction).targets[0].seen_location_id,
    ).toBe(LOC_B);
  });
  it("keeps what is known about an entry when the same key is saved twice", async () => {
    const input = {
      key: "k-same-000000001",
      action: moveAction(PLANT_1, LOC_A, LOC_B),
      label: "Hoya",
    };
    api.submit.mockRejectedValueOnce(new ApiError(503, null, {}));
    const c = { csrfToken: "csrf", capability, onUnauthorized: vi.fn() };
    await saveAction(SCOPE, input, c);
    await saveAction(SCOPE, input, c).catch(() => undefined);
    expect(
      ((await getOutboxEntry("k-same-000000001")) as ActionOutboxEntry)
        .attempted,
    ).toBe(true);
  });
  it("does not say that a move behind a refused one is sent by itself", async () => {
    await enqueueOutboxEntry({
      ...newActionEntry(
        SCOPE,
        {
          key: "k-first-00000001",
          action: moveAction(PLANT_1, LOC_A, LOC_B),
          label: "Hoya",
        },
        1,
      ),
      status: "needs_attention",
    });
    const off = {
      ...(await annAuth()),
      capability: {
        isAuthorized: () => false,
      } as unknown as ProtectedRequestCapability,
    };
    render(
      <AuthContext
        value={{
          ...off,
          state: { status: "offline", session: off.state.session },
        }}
      >
        <FieldOutboxProvider>
          <LookOnlyContext value={true}>
            <MoveDialog
              targets={[
                {
                  kind: "plant",
                  id: PLANT_1,
                  label: "Hoya",
                  locationId: LOC_A,
                  locationLabel: "Terrace",
                },
              ]}
              onDone={vi.fn()}
            />
          </LookOnlyContext>
        </FieldOutboxProvider>
      </AuthContext>,
    );
    await choosePlace(/Target Location/i, "Balcony");
    fireEvent.click(screen.getByRole("button", { name: /Apply move/i }));
    const status = await screen.findByText(
      /Saved on this device\. Florabase sends|decision|attention|held/i,
    );
    expect(status.textContent).not.toMatch(/sends it as soon as/);
  });

  it("still asks about a later move that contains both an item that moved and one that did not", async () => {
    const { action, result } = partial([PLANT_1, PLANT_2], [PLANT_1]);
    const clock = 1_700_000_000_000;
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        { key: "k-first-00000001", action, label: "2" },
        clock,
      ),
    );
    const both: MoveAction = {
      ...action,
      targets: action.targets.map((row) => ({
        ...row,
        seen_location_id: LOC_B,
      })),
      to_location_id: LOC_C,
    };
    await enqueueOutboxEntry(
      newActionEntry(
        SCOPE,
        { key: "k-second-0000001", action: both, label: "2" },
        clock + 10,
      ),
    );
    api.submit.mockResolvedValueOnce(result);
    await flushFieldOutbox(flushOptions(() => clock + 100));
    // The same again from what is stored, as after closing and opening the app.
    await flushFieldOutbox(flushOptions(() => clock + 200));
    expect(api.submit).toHaveBeenCalledTimes(1);
    expect(await getOutboxEntry("k-second-0000001")).toMatchObject({
      status: "needs_attention",
      lastError: { code: "earlier_move_failed" },
    });
  });

  it("sends a new move of an item that did move, although the rest of the earlier one waits for a decision", async () => {
    const { action, result } = partial([PLANT_1, PLANT_2], [PLANT_1]);
    await enqueueOutboxEntry({
      ...newActionEntry(
        SCOPE,
        { key: "k-first-00000001", action, label: "2" },
        1,
      ),
      status: "needs_attention",
      result,
    });
    api.submit.mockImplementation((p: OfflineActionRequest, key: string) =>
      Promise.resolve(appliedMoveResponse(key, p.action as MoveAction)),
    );
    const connected = {
      csrfToken: "csrf",
      capability,
      onUnauthorized: vi.fn(),
    };
    const save = (key: string, plant: string) =>
      saveAction(
        SCOPE,
        { key, action: moveAction(plant, LOC_B, LOC_C), label: "1" },
        connected,
      );
    expect(await save("k-moved-00000001", PLANT_1)).toMatchObject({
      status: "saved",
    });
    expect(await save("k-unmoved-000001", PLANT_2)).toEqual({
      status: "waiting",
      needsDecision: true,
    });
  });

  it("offers Try again behind a partial move only for what did move", async () => {
    const { action, result } = partial([PLANT_1, PLANT_2], [PLANT_1]);
    await enqueueOutboxEntry({
      ...newActionEntry(
        SCOPE,
        { key: "k-first-00000001", action, label: "2" },
        Date.now() - 1000,
      ),
      status: "needs_attention",
      result,
    });
    const later = (plant: string, key: string): ActionOutboxEntry => ({
      ...newActionEntry(
        SCOPE,
        { key, action: moveAction(plant, LOC_B, LOC_C), label: key },
        Date.now(),
      ),
      status: "needs_attention",
      lastError: {
        kind: "conflict",
        status: null,
        code: "earlier_move_failed",
        message: "x",
      },
    });
    const moved = later(PLANT_1, "k-moved-00000001");
    const unmoved = later(PLANT_2, "k-unmoved-000001");
    await enqueueOutboxEntry(moved);
    await enqueueOutboxEntry(unmoved);
    render(
      <AuthContext value={await annAuth()}>
        <FieldOutboxProvider>
          <ul>
            <ActionEntryCard entry={moved} status="x" canSend />
            <ActionEntryCard entry={unmoved} status="x" canSend />
          </ul>
        </FieldOutboxProvider>
      </AuthContext>,
    );
    const [first, second] = screen.getAllByRole("button", {
      name: "Try again",
    });
    await waitFor(() => {
      expect(second).toBeDisabled();
    });
    expect(first).toBeEnabled();
  });

  it("keeps the question open when this device cannot store the follow-up", async () => {
    const { action, result } = partial([PLANT_1, PLANT_2], [PLANT_1]);
    const entry: ActionOutboxEntry = {
      ...newActionEntry(
        SCOPE,
        { key: "k-first-00000001", action, label: "2" },
        Date.now() - 1000,
      ),
      status: "needs_attention",
      attempted: true,
      result,
      lastError: {
        kind: "conflict",
        status: null,
        code: "move_partly_applied",
        message: "x",
      },
    };
    await enqueueOutboxEntry(entry);
    render(
      <AuthContext value={await annAuth()}>
        <FieldOutboxProvider>
          <ul>
            <ActionEntryCard entry={entry} status="x" canSend />
          </ul>
        </FieldOutboxProvider>
      </AuthContext>,
    );
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with its own `this`
    const write = IDBObjectStore.prototype.put;
    const put = vi
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(function (this: IDBObjectStore, value: unknown) {
        const request = write.call(this, value);
        // A full device says so only after the write was asked for.
        if ((value as { status?: string }).status === "pending")
          this.transaction.abort();
        return request;
      });
    try {
      fireEvent.click(screen.getByRole("button", { name: /Move it anyway/i }));
      expect(await screen.findByText(/so it is not saved/i)).toBeTruthy();
    } finally {
      put.mockRestore();
    }
    expect(await listOutboxEntries(SCOPE)).toEqual([entry]);
    expect(api.submit).not.toHaveBeenCalled();

    // With room again the same press works, and the first move stays as sent with its result.
    api.submit.mockImplementation((p: OfflineActionRequest, key: string) =>
      Promise.resolve(appliedMoveResponse(key, p.action as MoveAction)),
    );
    fireEvent.click(screen.getByRole("button", { name: /Move it anyway/i }));
    await waitFor(() => {
      expect(api.submit).toHaveBeenCalledTimes(1);
    });
    expect(await getOutboxEntry(entry.id)).toMatchObject({
      status: "sent",
      result,
    });
  });

  it("can move an item back to the place the server still shows while a move away from it waits", async () => {
    await enqueueOutboxEntry({
      ...newActionEntry(
        SCOPE,
        {
          key: "k-first-00000001",
          action: moveAction(PLANT_1, LOC_A, LOC_B),
          label: "Hoya",
          destinationLabel: "Greenhouse",
        },
        Date.now() - 1000,
      ),
      attempts: 1,
      attempted: true,
      nextAttemptAt: new Date(Date.now() + 600_000).toISOString(),
    });
    api.previewMove.mockResolvedValue({
      target_location_id: LOC_A,
      target_location: "Terrace",
      target_updated_at: "2026-12-20T00:00:00Z",
      selected_count: 1,
      move_count: 0,
      unchanged_count: 1,
      can_apply: false,
      rows: [
        {
          kind: "plant",
          id: PLANT_1,
          label: "Hoya",
          current_location_id: LOC_A,
          current_location: "Terrace",
          updated_at: "2026-12-20T00:00:00Z",
          status: "unchanged",
        },
      ],
    });
    render(
      <AuthContext value={await annAuth()}>
        <FieldOutboxProvider>
          <MoveDialog
            targets={[{ kind: "plant", id: PLANT_1 }]}
            onDone={vi.fn()}
          />
        </FieldOutboxProvider>
      </AuthContext>,
    );
    await choosePlace(/Target Location/i, "Terrace");
    fireEvent.click(screen.getByRole("button", { name: /Preview move/i }));
    expect(await screen.findByText("Greenhouse → Terrace")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Apply move \(1\)/i }));
    await waitFor(async () => {
      expect(await listOutboxEntries(SCOPE)).toHaveLength(2);
    });
    const [, back] = await listOutboxEntries(SCOPE);
    expect((back as ActionOutboxEntry).payload.action).toMatchObject({
      targets: [{ id: PLANT_1, seen_location_id: LOC_B }],
      to_location_id: LOC_A,
    });
  });

  it("saves on this device when the connection goes while the app is open", async () => {
    api.previewMove.mockRejectedValue(new TypeError("Failed to fetch"));
    api.submit.mockRejectedValue(new TypeError("Failed to fetch"));
    render(
      <AuthContext value={await annAuth()}>
        <FieldOutboxProvider>
          <MoveDialog
            targets={[
              {
                kind: "plant",
                id: PLANT_1,
                label: "Hoya",
                locationId: LOC_A,
                locationLabel: "Terrace",
              },
            ]}
            onDone={vi.fn()}
          />
        </FieldOutboxProvider>
      </AuthContext>,
    );
    await choosePlace(/Target Location/i, "Greenhouse");
    fireEvent.click(screen.getByRole("button", { name: /Preview move/i }));
    expect(await screen.findByText("Terrace → Greenhouse")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    const applyButton = screen.getByRole("button", {
      name: /Apply move \(1\)/i,
    });
    expect(applyButton).toHaveFocus();
    fireEvent.click(applyButton);
    expect(
      await screen.findByText(/^Saved on this device\. Florabase sends it/),
    ).toBeTruthy();
    expect(await listOutboxEntries(SCOPE)).toMatchObject([
      {
        status: "pending",
        attempted: true,
        payload: {
          action: {
            type: "move",
            targets: [{ kind: "plant", id: PLANT_1, seen_location_id: LOC_A }],
            to_location_id: LOC_B,
          },
        },
      },
    ]);
  });

  it("asks the server for a preview again when it answers after all", async () => {
    api.previewMove.mockRejectedValue(new TypeError("Failed to fetch"));
    api.submit.mockRejectedValue(
      new ApiError(410, null, {
        detail: { code: "target_location_gone", message: "Gone" },
      }),
    );
    render(
      <AuthContext value={await annAuth()}>
        <FieldOutboxProvider>
          <MoveDialog
            targets={[{ kind: "plant", id: PLANT_1, locationId: LOC_A }]}
            onDone={vi.fn()}
          />
        </FieldOutboxProvider>
      </AuthContext>,
    );
    await choosePlace(/Target Location/i, "Greenhouse");
    fireEvent.click(screen.getByRole("button", { name: /Preview move/i }));
    fireEvent.click(
      await screen.findByRole("button", { name: /Apply move \(1\)/i }),
    );
    expect(
      await screen.findByRole("button", { name: /Preview move/i }),
    ).toBeEnabled();
    expect(await listOutboxEntries(SCOPE)).toEqual([]);
  });
});
