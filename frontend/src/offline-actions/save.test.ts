import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, type ProtectedRequestCapability } from "../auth/api";
import {
  ENTRIES_STORE,
  listOutboxEntries,
  openOutboxDb,
} from "../field-capture/outbox/db";
import { flushFieldOutbox } from "../field-capture/outbox/sender";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import type { OfflineAction, OfflineActionResult } from "./api";
import { saveAction } from "./save";

const submit = vi.hoisted(() => vi.fn());
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  submitOfflineAction: submit,
}));

const scope = { serverUrl: "http://server.test", userId: "ann" };
const capability = {
  isAuthorized: () => true,
} as unknown as ProtectedRequestCapability;
const connected = {
  csrfToken: "token",
  capability,
  onUnauthorized: vi.fn(),
};
const water: OfflineAction = {
  type: "journal_entry",
  target_kind: "plant",
  target_id: "0197f4a0-0000-7000-8000-000000000001",
  event: { kind: "watering", occurred_on: null, notes: "By hand" },
};

/** A server that adds an entry once for each key, as the real one does. */
function server() {
  const added = new Map<string, OfflineActionResult>();
  return {
    added,
    accept: (_payload: unknown, key: string) => {
      const known = added.get(key);
      const result =
        known ??
        ({
          id: `id-${key}`,
          type: "journal_entry",
          outcome: "applied",
          event_ids: [`event-${key}`],
          skipped: [],
          entry_not_saved: false,
          replayed: false,
        } as unknown as OfflineActionResult);
      added.set(key, result);
      return Promise.resolve(result);
    },
  };
}

function send(now = Date.now()) {
  return flushFieldOutbox({
    scope,
    csrfToken: "token",
    capability,
    onUnauthorized: vi.fn(),
    ignoreBackoff: true,
    checkCapability: () => true,
    now: () => now,
    forceLockFallback: true,
  });
}

async function rows(): Promise<ActionOutboxEntry[]> {
  return (await listOutboxEntries(scope)) as ActionOutboxEntry[];
}

const input = { key: "k1", action: water, label: "Fern" };
const lost = new TypeError("Failed to fetch");

beforeEach(async () => {
  submit.mockReset();
  const db = await openOutboxDb();
  const clear = db.transaction(ENTRIES_STORE, "readwrite");
  clear.objectStore(ENTRIES_STORE).clear();
  await new Promise((resolve) => {
    clear.oncomplete = resolve;
  });
});

describe("saving an action", () => {
  it("keeps it on the device without a connection, and sends it once", async () => {
    const { added, accept } = server();
    expect(await saveAction(scope, input, null)).toEqual({ status: "waiting" });
    expect(submit).not.toHaveBeenCalled();
    expect(await rows()).toMatchObject([
      { status: "pending", attempted: false },
    ]);
    submit.mockImplementation(accept);
    await send();
    await send();
    expect(added.size).toBe(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(await rows()).toMatchObject([{ status: "sent" }]);
  });

  it.each([
    ["before the server has it", false],
    ["after the server has it", true],
  ])("adds it once when the connection goes %s", async (_when, arrives) => {
    const { added, accept } = server();
    submit.mockImplementationOnce(async (payload: unknown, key: string) => {
      if (arrives) await accept(payload, key);
      throw lost;
    });
    expect(await saveAction(scope, input, connected)).toEqual({
      status: "waiting",
    });
    expect(await rows()).toMatchObject([
      { status: "pending", attempted: true },
    ]);
    submit.mockImplementation(accept);
    await send();
    expect(added.size).toBe(1);
    expect(await rows()).toMatchObject([{ status: "sent" }]);
  });

  it("adds it once when the app is closed while it is saving", async () => {
    const { added, accept } = server();
    submit.mockImplementationOnce(async (payload: unknown, key: string) => {
      await accept(payload, key);
      return new Promise(() => undefined);
    });
    void saveAction(scope, input, connected);
    await vi.waitFor(() => {
      expect(added.size).toBe(1);
    });
    submit.mockImplementation(accept);
    // The form may still be waiting for its answer: nobody else touches it yet.
    await send();
    expect(submit).toHaveBeenCalledTimes(1);
    await send(Date.now() + 60_000);
    expect(submit).toHaveBeenCalledTimes(2);
    expect(added.size).toBe(1);
    expect(await rows()).toMatchObject([{ status: "sent" }]);
  });

  it("gives a refusal back to the form and keeps nothing", async () => {
    const refused = new ApiError(422, null, { detail: [{ msg: "No" }] });
    submit.mockRejectedValue(refused);
    await expect(saveAction(scope, input, connected)).rejects.toBe(refused);
    expect(await rows()).toEqual([]);
  });

  it("does not say it is saved when this device cannot keep it", async () => {
    const put = vi
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    await expect(saveAction(scope, input, null)).rejects.toThrow();
    submit.mockRejectedValue(lost);
    await expect(saveAction(scope, input, connected)).rejects.toBe(lost);
    submit.mockImplementation(server().accept);
    expect(await saveAction(scope, input, connected)).toMatchObject({
      status: "saved",
    });
    put.mockRestore();
  });

  it("keeps the words of an entry that was not added", async () => {
    submit.mockResolvedValue({
      id: "x",
      type: "schedule_complete",
      outcome: "already_done",
      event_ids: [],
      skipped: [],
      entry_not_saved: true,
      replayed: false,
    });
    const action = {
      type: "schedule_complete",
      activity_id: "a",
      seen_target: null,
      event: { kind: "other", occurred_on: "2026-12-26", notes: "Long story" },
    } as OfflineAction;
    expect(
      await saveAction(scope, { ...input, action }, connected),
    ).toMatchObject({ status: "attention" });
    expect(await rows()).toMatchObject([
      { status: "needs_attention", lastError: { code: "entry_not_saved" } },
    ]);
  });
});

describe("sending what is waiting", () => {
  it("goes on after a refused action, and stops without a connection", async () => {
    for (const key of ["k1", "k2", "k3"])
      await saveAction(scope, { ...input, key }, null);
    submit
      .mockRejectedValueOnce(
        new ApiError(410, null, {
          detail: { code: "record_gone", message: "gone" },
        }),
      )
      .mockRejectedValueOnce(lost);
    expect(await send()).toMatchObject({ stoppedOnNetwork: true });
    expect(submit).toHaveBeenCalledTimes(2);
    const states = (await rows()).map(({ status }) => status).sort();
    expect(states).toEqual(["needs_attention", "pending", "pending"]);
  });

  it("waits for a sign-in without counting it as a failure", async () => {
    await saveAction(scope, input, null);
    submit.mockRejectedValue(new ApiError(401, null, {}));
    expect(await send()).toMatchObject({ pausedForAuth: true });
    expect(await rows()).toMatchObject([
      { status: "pending", attempts: 0, lastError: { kind: "auth" } },
    ]);
  });
});
