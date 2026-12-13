import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import type { EventResponse } from "./api";
import { JournalEntryCount } from "./JournalEntryCount";
import { JournalScope } from "./JournalScope";
import { clearJournalEntryCountCache } from "./useJournalEntryCount";

const listEventsMock = vi.hoisted(() => vi.fn());
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  listEvents: listEventsMock,
}));

function fakeEvent(id: string): EventResponse {
  return {
    id,
    target_kind: "plant",
    target_id: "plant-a",
    event_type: "observation",
    occurred_on: { precision: "day", year: 2026, month: 12, day: 1 },
    notes: "Checked",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  } as unknown as EventResponse;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  cleanup();
  clearJournalEntryCountCache();
  vi.clearAllMocks();
});

describe("KPI-NO-REMOUNT-001: JournalEntryCount and fixed-width CountSlot", () => {
  it("shows a fixed-width busy slot on first load, never leaks A's count to B, and shows A immediately on revisit", async () => {
    const auth: AuthContextValue = (await acquireTestAuth()).auth;
    const reqA1 = deferred<EventResponse[]>();
    const reqB1 = deferred<EventResponse[]>();
    const reqA2 = deferred<EventResponse[]>();

    listEventsMock
      .mockReturnValueOnce(reqA1.promise)
      .mockReturnValueOnce(reqB1.promise)
      .mockReturnValueOnce(reqA2.promise);

    const view = render(
      <AuthContext.Provider value={auth}>
        <JournalScope version="v1">
          <JournalEntryCount target="plant" id="plant-a" />
        </JournalScope>
      </AuthContext.Provider>,
    );

    // First-time record A: fixed-width busy slot, accessible label, no "…".
    const loadingSlot = view.container.querySelector(".record-stat__count");
    expect(loadingSlot).not.toBeNull();
    expect(loadingSlot).toHaveClass(
      "record-stat__count",
      "record-stat__count--loading",
    );
    expect(loadingSlot).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Loading count")).toHaveClass("sr-only");
    expect(view.container.textContent).not.toContain("…");

    // Resolve A with 3 entries.
    reqA1.resolve([fakeEvent("e1"), fakeEvent("e2"), fakeEvent("e3")]);
    await waitFor(() => {
      expect(loadingSlot).toHaveTextContent("3");
    });
    expect(loadingSlot).toHaveClass("record-stat__count");
    expect(loadingSlot).not.toHaveClass("record-stat__count--loading");
    expect(loadingSlot).not.toHaveAttribute("aria-busy");

    // Switch to unknown record B: never shows A's "3", shows busy slot until B resolves.
    view.rerender(
      <AuthContext.Provider value={auth}>
        <JournalScope version="v2">
          <JournalEntryCount target="plant" id="plant-b" />
        </JournalScope>
      </AuthContext.Provider>,
    );
    const slotB = view.container.querySelector(".record-stat__count");
    expect(slotB).toHaveAttribute("aria-busy", "true");
    expect(slotB).not.toHaveTextContent("3");
    expect(view.container.textContent).not.toContain("…");

    reqB1.resolve([fakeEvent("b1")]);
    await waitFor(() => {
      expect(slotB).toHaveTextContent("1");
    });

    // Revisit record A while its background refresh is still pending:
    // shows A's cached "3" synchronously with no loading flash and no "…".
    view.rerender(
      <AuthContext.Provider value={auth}>
        <JournalScope version="v3">
          <JournalEntryCount target="plant" id="plant-a" />
        </JournalScope>
      </AuthContext.Provider>,
    );
    const slotA2 = view.container.querySelector(".record-stat__count");
    expect(slotA2).toHaveTextContent("3");
    expect(slotA2).not.toHaveAttribute("aria-busy");
    expect(slotA2).not.toHaveClass("record-stat__count--loading");
    expect(view.container.textContent).not.toContain("…");

    // Background refresh updates A's count quietly.
    reqA2.resolve([
      fakeEvent("e1"),
      fakeEvent("e2"),
      fakeEvent("e3"),
      fakeEvent("e4"),
    ]);
    await waitFor(() => {
      expect(slotA2).toHaveTextContent("4");
    });
  });

  it("isolates cached counts per session capability", async () => {
    const auth1 = (await acquireTestAuth()).auth;
    const auth2 = (await acquireTestAuth()).auth;

    listEventsMock
      .mockResolvedValueOnce([fakeEvent("e1"), fakeEvent("e2")])
      .mockReturnValueOnce(new Promise<EventResponse[]>(() => undefined));

    const view = render(
      <AuthContext.Provider value={auth1}>
        <JournalScope version="v1">
          <JournalEntryCount target="plant" id="plant-a" />
        </JournalScope>
      </AuthContext.Provider>,
    );
    await waitFor(() => {
      expect(
        view.container.querySelector(".record-stat__count"),
      ).toHaveTextContent("2");
    });

    // Switching to another session capability never sees auth1's count.
    view.rerender(
      <AuthContext.Provider value={auth2}>
        <JournalScope version="v1">
          <JournalEntryCount target="plant" id="plant-a" />
        </JournalScope>
      </AuthContext.Provider>,
    );
    const slot = view.container.querySelector(".record-stat__count");
    expect(slot).toHaveAttribute("aria-busy", "true");
    expect(slot).not.toHaveTextContent("2");
  });

  it("styles KPI count slots with tabular-nums and a ch min-width", () => {
    const css = readFileSync(
      resolve(process.cwd(), "src/components/detail/detail-redesign.css"),
      "utf8",
    );
    expect(css).toMatch(
      /\.record-stat__count\s*\{[^}]*min-width:\s*\d+ch;[^}]*font-variant-numeric:\s*tabular-nums;/s,
    );
    expect(css).toMatch(
      /\.record-stat__value\s*\{[^}]*font-variant-numeric:\s*tabular-nums;/s,
    );
  });
});
