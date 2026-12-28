import "fake-indexeddb/auto";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { BulkCareDialog } from "../bulk/BulkCare";
import { LookOnlyContext } from "../components/lookOnly";
import { EventJournal } from "../events/EventJournal";
import {
  FieldOutboxContext,
  type OutboxContextValue,
} from "../field-capture/outbox/context";
import type { ActionOutboxEntry } from "../field-capture/outbox/types";
import { acquireTestAuth } from "../test/auth";
import { ActionEntryCard } from "./ActionEntryCard";
import type { OfflineAction } from "./api";
import { newActionEntry, type SaveActionInput, type SavedAction } from "./save";

const PLANT = "0197f4a0-0000-7000-8000-000000000001";
const OTHER = "0197f4a0-0000-7000-8000-000000000002";
const scope = { serverUrl: "http://server.test", userId: "ann" };
let auth: AuthContextValue;

const water = {
  type: "journal_entry",
  target_kind: "plant",
  target_id: PLANT,
  event: { kind: "watering", occurred_on: null, notes: "By hand" },
} as OfflineAction;

function queued(
  action: OfflineAction,
  change: Partial<ActionOutboxEntry> = {},
): ActionOutboxEntry {
  return {
    ...newActionEntry(scope, { key: "k1", action, label: "Fern" }, Date.now()),
    ...change,
  };
}

function outboxWith(entries: ActionOutboxEntry[] = []) {
  return {
    scope,
    entries,
    waitingCount: entries.length,
    saveAction: vi.fn<(input: SaveActionInput) => Promise<SavedAction>>(() =>
      Promise.resolve({ status: "waiting" }),
    ),
    replaceAction: vi.fn<OutboxContextValue["replaceAction"]>(() =>
      Promise.resolve("done"),
    ),
    resolvePartialAction: vi.fn<OutboxContextValue["resolvePartialAction"]>(
      () => Promise.resolve("done"),
    ),
    settleAction: vi.fn(() => Promise.resolve("not-sent" as const)),
    discardAction: vi.fn<OutboxContextValue["discardAction"]>(() =>
      Promise.resolve("done"),
    ),
  };
}

function offline(children: ReactNode, outbox: ReturnType<typeof outboxWith>) {
  return render(
    <AuthContext value={auth}>
      <FieldOutboxContext value={outbox as unknown as OutboxContextValue}>
        <LookOnlyContext value>{children}</LookOnlyContext>
      </FieldOutboxContext>
    </AuthContext>,
  );
}

function answer(bodies: Record<string, unknown>) {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const path = new URL(input as string, "http://server.test").pathname;
    if (!(path in bodies)) return Promise.reject(new TypeError(path));
    return Promise.resolve(Response.json(bodies[path]));
  });
}

beforeEach(async () => {
  ({ auth } = await acquireTestAuth());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function journal() {
  return (
    <EventJournal
      targetKind="plant"
      targetId={PLANT}
      targetLabel="Fern"
      locations={[]}
      onTargetRefresh={() => Promise.resolve()}
    />
  );
}

test("an entry can be added to the journal without a connection", async () => {
  answer({ [`/api/v1/plants/${PLANT}/events`]: [] });
  const outbox = outboxWith();
  const user = userEvent.setup();
  offline(journal(), outbox);
  await user.click(await screen.findByRole("button", { name: "Add entry" }));
  const kinds = screen.getByLabelText("Entry type");
  // What changes the plant itself needs the server.
  expect(within(kinds).queryByRole("option", { name: "Death" })).toBeNull();
  await user.selectOptions(kinds, "watering");
  await user.type(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "By hand",
  );
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Add entry",
    }),
  );
  expect(await screen.findByText(/Saved on this device/)).toBeVisible();
  expect(outbox.saveAction.mock.lastCall).toMatchObject([
    {
      label: "Fern",
      action: {
        type: "journal_entry",
        target_id: PLANT,
        event: { kind: "watering", notes: "By hand" },
      },
    },
  ]);
});

test("the form stays open with its text when the phone cannot keep it", async () => {
  answer({ [`/api/v1/plants/${PLANT}/events`]: [] });
  const outbox = outboxWith();
  outbox.saveAction.mockRejectedValue(new Error("full"));
  const user = userEvent.setup();
  offline(journal(), outbox);
  await user.click(await screen.findByRole("button", { name: "Add entry" }));
  const notes = screen.getByLabelText("Notes", { selector: "textarea" });
  await user.type(notes, "Long story");
  await user.click(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "Add entry",
    }),
  );
  expect(await screen.findByText(/it is not saved/)).toBeVisible();
  expect(notes).toHaveValue("Long story");
});

test("the journal shows what is waiting for this plant only", async () => {
  answer({ [`/api/v1/plants/${PLANT}/events`]: [] });
  offline(
    journal(),
    outboxWith([
      queued(water),
      queued({ ...water, target_id: OTHER } as OfflineAction, { id: "k2" }),
    ]),
  );
  const list = await screen.findByRole("list", {
    name: "Entries saved on this device",
  });
  expect(within(list).getAllByRole("listitem")).toHaveLength(1);
  expect(within(list).getByText("Waiting to send")).toBeVisible();
});

test("what the queue sends after the page was loaded counts as done until it reloads", async () => {
  answer({ [`/api/v1/plants/${PLANT}/events`]: [] });
  const sent = (id: string, minutes: number, savedDirectly = false) =>
    queued(water, {
      id,
      status: "sent",
      savedDirectly,
      updatedAt: new Date(Date.now() + minutes * 60_000).toISOString(),
    });
  offline(
    journal(),
    outboxWith([sent("later", 1), sent("earlier", -1), sent("form", 1, true)]),
  );
  const list = await screen.findByRole("list", {
    name: "Entries saved on this device",
  });
  expect(within(list).getAllByRole("listitem")).toHaveLength(1);
});

test("care by place sends the plants that are ticked, sub-places included", async () => {
  const at = (
    id: string,
    label: string,
    place: string,
    lifecycle = "active",
  ) => ({
    id,
    label,
    lifecycle,
    location_id: place,
    botanical_identity: { id: "i", display_label: label },
  });
  answer({
    "/api/v1/locations": [
      { id: "house", parent_id: null },
      { id: "shelf", parent_id: "house" },
      { id: "garden", parent_id: null },
    ],
    "/api/v1/plants": [
      at(PLANT, "Fern", "shelf"),
      at(OTHER, "Rose", "house"),
      at("gone", "Dead one", "house", "dead"),
      at("far", "Oak", "garden"),
    ],
    "/api/v1/plant-groups": [],
  });
  const outbox = outboxWith();
  const saved = vi.fn();
  const user = userEvent.setup();
  offline(
    <BulkCareDialog
      targets={{
        mode: "location",
        locationId: "house",
        locationLabel: "House",
      }}
      onClose={vi.fn()}
      onSuccess={saved}
    />,
    outbox,
  );
  await user.click(screen.getByRole("button", { name: "Preview care log" }));
  await user.click(await screen.findByRole("checkbox", { name: "Rose" }));
  expect(screen.queryByRole("checkbox", { name: "Dead one" })).toBeNull();
  expect(screen.queryByRole("checkbox", { name: "Oak" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Log for 1 plant" }));
  await waitFor(() => {
    expect(saved).toHaveBeenCalledWith("waiting");
  });
  expect(outbox.saveAction.mock.lastCall).toMatchObject([
    { action: { type: "care", records: [{ kind: "plant", id: PLANT }] } },
  ]);
});

function card(entry: ActionOutboxEntry, outbox = outboxWith([entry])) {
  offline(<ActionEntryCard entry={entry} status="Waiting" canSend />, outbox);
  return outbox;
}

test("an entry that may already be sent is not changed before that is known", async () => {
  const outbox = outboxWith();
  outbox.settleAction.mockResolvedValue("unknown" as never);
  card(queued(water, { attempted: true }), outbox);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Edit" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "may already have been sent",
  );
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Discard" }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("may already have been sent");
  await user.click(within(dialog).getByRole("button", { name: "Discard" }));
  expect(outbox.discardAction).toHaveBeenCalledWith("k1", true);
});

test("an edit of an entry that was sent meanwhile keeps the text and says so", async () => {
  const outbox = outboxWith();
  outbox.replaceAction.mockResolvedValue("sent");
  card(queued(water), outbox);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Edit" }));
  const notes = await screen.findByLabelText("Notes");
  await user.clear(notes);
  await user.type(notes, "By can");
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "already sent, so this change was not saved",
  );
  expect(notes).toHaveValue("By can");
});

test("an entry refused by something that may pass can be tried again", () => {
  card(
    queued(water, {
      status: "needs_attention",
      lastError: { kind: "forbidden", status: 403, code: null, message: "No" },
    }),
  );
  expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
});

test("the notes of an activity done elsewhere can still go to the journal", async () => {
  const outbox = card(
    queued(
      {
        type: "schedule_complete",
        activity_id: "a",
        seen_target: { kind: "plant", id: PLANT },
        event: {
          kind: "other",
          occurred_on: "2026-12-25",
          notes: "Long story",
        },
      },
      {
        status: "needs_attention",
        lastError: {
          kind: "conflict",
          status: null,
          code: "entry_not_saved",
          message: "Already done elsewhere",
        },
      },
    ),
  );
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Add as a journal entry" }));
  expect(outbox.replaceAction).toHaveBeenCalledWith("k1", {
    type: "journal_entry",
    target_kind: "plant",
    target_id: PLANT,
    event: {
      kind: "other",
      occurred_on: { precision: "day", year: 2026, month: 12, day: 25 },
      notes: "Long story",
    },
  });
});
