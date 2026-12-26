import "fake-indexeddb/auto";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  ApiError,
  StaleAuthEpochError,
  type ProtectedRequestCapability,
} from "../auth/api";
import { AuthContext } from "../auth/context";
import {
  useFieldOutbox,
  type OutboxContextValue,
} from "../field-capture/outbox/context";
import {
  ENTRIES_STORE,
  getOutboxEntry,
  listOutboxEntries,
  openOutboxDb,
  withdrawOutboxEntry,
} from "../field-capture/outbox/db";
import { nextAttemptMs } from "../field-capture/outbox/failures";
import { FieldOutboxProvider } from "../field-capture/outbox/OutboxProvider";
import { flushFieldOutbox } from "../field-capture/outbox/sender";
import { HELD_MS } from "../field-capture/outbox/types";
import { acquireTestAuth } from "../test/auth";
import type { OfflineAction, OfflineActionRequest } from "./api";
import { newActionEntry, saveAction } from "./save";

/** What happens to a waiting entry when the queue and a person reach for it at the same time. */
const api = vi.hoisted(() => ({ submit: vi.fn(), byKey: vi.fn() }));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  submitOfflineAction: api.submit,
  readOfflineActionByKey: api.byKey,
}));

const scope = { serverUrl: "http://server.test", userId: "ann" };
const capability = {
  isAuthorized: () => true,
} as unknown as ProtectedRequestCapability;
const lost = new TypeError("Failed to fetch");
const notFound = new ApiError(404, null, {
  detail: { code: "action_not_found", message: "No" },
});

function note(notes: string): OfflineAction {
  return {
    type: "journal_entry",
    target_kind: "plant",
    target_id: "0197f4a0-0000-7000-8000-000000000001",
    event: { kind: "watering", occurred_on: null, notes },
  };
}

/** One entry for each key, and a refusal for a key used for something else, as the real one. */
function server() {
  const added = new Map<string, string>();
  const accept = (payload: OfflineActionRequest, key: string) => {
    const action = JSON.stringify(payload.action);
    const known = added.get(key);
    if (known !== undefined && known !== action)
      return Promise.reject(
        new ApiError(409, null, {
          detail: { code: "idempotency_key_conflict", message: "used" },
        }),
      );
    added.set(key, action);
    return Promise.resolve({
      id: `id-${key}`,
      type: "journal_entry",
      outcome: "applied",
      event_ids: [`event-${key}`],
      skipped: [],
      entry_not_saved: false,
      replayed: known !== undefined,
    });
  };
  const notes = () =>
    [...added.values()].map(
      (action) =>
        (JSON.parse(action) as { event: { notes: string } }).event.notes,
    );
  return { added, accept, notes };
}

function flush(now = Date.now()) {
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

async function twoWaiting() {
  for (const key of ["a", "b"]) {
    const entry = newActionEntry(
      scope,
      { key, action: note(key), label: key },
      key === "a" ? 1_000 : 2_000,
    );
    await saveAction(scope, { key, action: note(key), label: key }, null);
    const db = await openOutboxDb();
    db.transaction(ENTRIES_STORE, "readwrite")
      .objectStore(ENTRIES_STORE)
      .put(entry);
  }
}

beforeEach(async () => {
  api.submit.mockReset();
  api.byKey.mockReset();
  const db = await openOutboxDb();
  const clear = db.transaction(ENTRIES_STORE, "readwrite");
  clear.objectStore(ENTRIES_STORE).clear();
  await new Promise((resolve) => {
    clear.oncomplete = resolve;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([
  ["discarded", undefined, ["a"]],
  ["replaced", "b, corrected", ["a", "b, corrected"]],
])(
  "an entry %s while another is being sent is not sent as it was",
  async (_what, corrected, expected) => {
    const { accept, notes } = server();
    await twoWaiting();
    api.submit.mockImplementation(
      async (payload: OfflineActionRequest, key: string) => {
        if (key === "a") {
          const seen = await getOutboxEntry("b");
          if (!seen) throw new Error("b is waiting");
          expect(
            await withdrawOutboxEntry(
              seen,
              corrected === undefined
                ? undefined
                : newActionEntry(
                    scope,
                    { key: "b2", action: note(corrected), label: "b" },
                    3_000,
                  ),
            ),
          ).toBe(true);
        }
        return accept(payload, key);
      },
    );
    await flush();
    await flush();
    expect(notes()).toEqual(expected);
  },
);

it("an entry that is being sent cannot be taken away", async () => {
  const { accept, notes } = server();
  await twoWaiting();
  const seen = await getOutboxEntry("a");
  if (!seen) throw new Error("a is waiting");
  api.submit.mockImplementation(
    async (payload: OfflineActionRequest, key: string) => {
      if (key === "a") expect(await withdrawOutboxEntry(seen)).toBe(false);
      return accept(payload, key);
    },
  );
  await flush();
  expect(notes()).toEqual(["a", "b"]);
});

async function provider() {
  const { auth } = await acquireTestAuth();
  const current: { outbox: OutboxContextValue | null } = { outbox: null };
  function Probe() {
    const outbox = useFieldOutbox();
    current.outbox = outbox;
    return null;
  }
  render(
    <AuthContext value={auth}>
      <FieldOutboxProvider>
        <Probe />
      </FieldOutboxProvider>
    </AuthContext>,
  );
  const outbox = () => {
    if (!current.outbox) throw new Error("not rendered");
    return current.outbox;
  };
  await waitFor(() => {
    expect(outbox().scope).not.toBeNull();
  });
  const settled = () =>
    waitFor(() => {
      expect(outbox().flushing).toBe(false);
    });
  return { outbox, settled };
}

it("an entry sent while its edit was open is not added a second time", async () => {
  const { accept, notes } = server();
  const { outbox, settled } = await provider();
  api.submit.mockRejectedValue(lost);
  await act(async () => {
    await outbox().saveAction({ key: "k", action: note("old"), label: "x" });
  });
  api.byKey.mockRejectedValue(notFound);
  expect(await outbox().settleAction("k")).toBe("not-sent");
  await settled();
  // The dialog is open. The connection comes back.
  api.submit.mockImplementation(accept);
  await act(async () => {
    await outbox().sendNow();
  });
  await settled();
  expect(notes()).toEqual(["old"]);
  let edited, discarded;
  await act(async () => {
    edited = await outbox().replaceAction("k", note("new"));
    discarded = await outbox().discardAction("k", false);
  });
  expect([edited, discarded]).toEqual(["sent", "sent"]);
  await settled();
  expect(notes()).toEqual(["old"]);
});

it("an edit replaces an entry the server does not have", async () => {
  const { accept, notes } = server();
  const { outbox, settled } = await provider();
  api.submit.mockRejectedValueOnce(lost).mockImplementation(accept);
  await act(async () => {
    await outbox().saveAction({ key: "k", action: note("old"), label: "x" });
  });
  api.byKey.mockRejectedValue(notFound);
  await act(async () => {
    expect(await outbox().replaceAction("k", note("new"))).toBe("done");
  });
  await settled();
  await waitFor(() => {
    expect(notes()).toEqual(["new"]);
  });
});

it.each([
  [403, "Forbidden"],
  [404, "Not Found"],
])(
  "an entry the server has is not added again after a gateway answers %i",
  async (status, body) => {
    const { accept, notes } = server();
    const { outbox, settled } = await provider();
    api.submit.mockImplementationOnce(
      async (payload: OfflineActionRequest, key: string) => {
        await accept(payload, key);
        throw lost;
      },
    );
    api.submit.mockRejectedValue(new ApiError(status, null, body));
    await act(async () => {
      await outbox().saveAction({ key: "k", action: note("old"), label: "x" });
    });
    await settled();
    await act(async () => {
      await outbox().sendNow();
    });
    await settled();
    expect(await getOutboxEntry("k")).toMatchObject({
      status: "needs_attention",
    });
    api.byKey.mockResolvedValue({
      id: "id-k",
      type: "journal_entry",
      outcome: "applied",
      event_ids: ["event-k"],
      skipped: [],
      entry_not_saved: false,
      replayed: true,
    });
    await act(async () => {
      expect(await outbox().replaceAction("k", note("new"))).toBe("sent");
      expect(await outbox().discardAction("missing", false)).toBe("gone");
    });
    expect(notes()).toEqual(["old"]);
  },
);

it.each(["added to the journal", "discarded"])(
  "words the server did not save can still be %s",
  async (choice) => {
    const { outbox, settled } = await provider();
    api.submit.mockResolvedValueOnce({
      id: "id-k",
      type: "schedule_complete",
      outcome: "already_done",
      event_ids: [],
      skipped: [],
      entry_not_saved: true,
      replayed: false,
    });
    await act(async () => {
      await outbox().saveAction({
        key: "k",
        action: {
          type: "schedule_complete",
          activity_id: "0197f4a0-0000-7000-8000-000000000002",
          seen_target: null,
          event: {
            kind: "observation",
            occurred_on: "2026-12-26",
            notes: "words",
          },
        },
        label: "x",
      });
    });
    await settled();
    expect(await getOutboxEntry("k")).toMatchObject({
      status: "needs_attention",
      lastError: { code: "entry_not_saved" },
    });
    const { accept, notes } = server();
    api.submit.mockImplementation(accept);
    await act(async () => {
      expect(await outbox().settleAction("k")).toBe("not-sent");
      expect(
        choice === "discarded"
          ? await outbox().discardAction("k", false)
          : await outbox().replaceAction("k", note("words")),
      ).toBe("done");
    });
    await settled();
    expect(api.byKey).not.toHaveBeenCalled();
    expect(await getOutboxEntry("k")).toBeNull();
    await waitFor(() => {
      expect(notes()).toEqual(choice === "discarded" ? [] : ["words"]);
    });
  },
);

it("a wait set by a wrong clock is over", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  expect(nextAttemptMs("2026-12-26T12:30:00Z", now)).toBe(now + 1_800_000);
  expect(nextAttemptMs("2027-02-26T12:00:00Z", now)).toBe(now);
  expect(nextAttemptMs(null, now)).toBe(now);
});

it("a 404 that is not Florabase's does not count as not sent", async () => {
  const { outbox } = await provider();
  api.submit.mockRejectedValue(lost);
  await act(async () => {
    await outbox().saveAction({ key: "k", action: note("old"), label: "x" });
  });
  api.byKey.mockRejectedValue(new ApiError(404, null, "Not Found"));
  expect(await outbox().settleAction("k")).toBe("unknown");
  expect(await outbox().replaceAction("k", note("new"))).toBe("unknown");
  expect(await outbox().discardAction("k", false)).toBe("unknown");
  await act(async () => {
    expect(await outbox().discardAction("k", true)).toBe("done");
  });
  expect(await listOutboxEntries(scope)).toEqual([]);
});

it.each<[string, Error, number]>([
  ["has ended", new ApiError(401, null, {}), 1],
  ["ends halfway", new StaleAuthEpochError(), 0],
])(
  "an entry saved when the sign-in %s waits for the next one",
  async (_when, error, asked) => {
    const { accept, notes } = server();
    const onUnauthorized = vi.fn();
    const input = { key: "k", action: note("text"), label: "x" };
    const connected = { csrfToken: "token", capability, onUnauthorized };
    api.submit.mockRejectedValueOnce(error).mockImplementation(accept);
    expect(await saveAction(scope, input, connected)).toEqual({
      status: "waiting",
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(asked);
    expect(await listOutboxEntries(scope)).toMatchObject([
      { status: "pending", lastError: { kind: "auth" } },
    ]);
    await flush();
    // The same form saved once more, later: another time, the same entry.
    expect(await saveAction(scope, input, connected)).toMatchObject({
      status: "saved",
    });
    expect(notes()).toEqual(["text"]);
  },
);

it("a clock set back does not hold a closed form's entry for long", async () => {
  const { accept, notes } = server();
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 365 * 86_400_000);
  api.submit.mockImplementationOnce(() => new Promise(() => undefined));
  void saveAction(
    scope,
    { key: "k", action: note("text"), label: "x" },
    { csrfToken: "token", capability, onUnauthorized: vi.fn() },
  );
  await vi.waitFor(() => {
    expect(api.submit).toHaveBeenCalled();
  });
  clock.mockRestore();
  api.submit.mockImplementation(accept);
  await flush(now + HELD_MS);
  expect(notes()).toEqual(["text"]);
});
