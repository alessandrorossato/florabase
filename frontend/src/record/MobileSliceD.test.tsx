import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { BulkToolbar } from "../bulk/BulkLocation";
import * as careApi from "../bulk/careApi";
import { useBulkSelection, type BulkChoice } from "../bulk/useBulkSelection";
import * as dashboardApi from "../collection/api";
import { DashboardScreen } from "../collection/DashboardScreen";
import {
  FieldOutboxContext,
  type OutboxContextValue,
} from "../field-capture/outbox/context";
import { OutboxStatusStrip } from "../field-capture/outbox/OutboxStatusStrip";
import type { OutboxEntry } from "../field-capture/outbox/types";
import { handleBack } from "../mobile/backButton";
import * as scheduleApi from "../schedule/api";
import { localDay } from "../schedule/state";
import { acquireTestAuth } from "../test/auth";
import { RecordScreen } from "./RecordScreen";

let auth: AuthContextValue;

function setPhoneViewport(isPhone: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: isPhone && query === "(max-width: 48rem)",
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
}

function makeOutboxValue(entries: OutboxEntry[]): OutboxContextValue {
  return {
    scope: { serverUrl: "https://example.test", userId: "user-1" },
    entries,
    waitingCount: entries.filter((e) => e.status !== "sent").length,
    waitingDraftCount: 0,
    needsAttentionCount: entries.filter((e) => e.status === "needs_attention")
      .length,
    flushing: false,
    pausedForAuth: false,
    storageUnavailable: false,
    enqueueCapture: vi.fn(),
    enqueueDraft: vi.fn(),
    updateEntryForRetry: vi.fn(),
    saveAction: vi.fn(() => Promise.resolve({ status: "waiting" as const })),
    replaceAction: vi.fn(),
    resolvePartialAction: vi.fn(),
    settleAction: vi.fn(),
    discardAction: vi.fn(),
    discardEntry: vi.fn(),
    sendNow: vi.fn(() => Promise.resolve()),
    retryEntry: vi.fn(),
    getEntryWithPhoto: vi.fn(),
    refresh: vi.fn(),
  };
}

function fakeEntry(id: string, status: OutboxEntry["status"]): OutboxEntry {
  return {
    id,
    kind: "capture",
    serverUrl: "https://example.test",
    userId: "user-1",
    idempotencyKey: `key-${id}`,
    status,
    createdAt: "2026-12-13T10:00:00Z",
    updatedAt: "2026-12-13T10:00:00Z",
    attempts: 1,
    nextAttemptAt: null,
    lastError: null,
    displaySpeciesName: "Rosa canina",
    payload: {
      material_kind: "seed_lot",
      identity: { new: { scientific_name: "Rosa canina" } },
    } as unknown as OutboxEntry["payload"],
  } as OutboxEntry;
}

beforeEach(async () => {
  window.localStorage.clear();
  setPhoneViewport(true);
  auth = (
    await acquireTestAuth({
      session: { user_id: "user-1", display_name: "Grower" },
      csrfToken: "csrf-1",
    })
  ).auth;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MOBILE-UX-001 slice d phone flows", () => {
  it("step flow keeps its actions in the shared action bar and Back closes flow before leaving #/record", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        const body = url.startsWith("/api/v1/orders")
          ? { items: [], total: 0, offset: 0, limit: 50 }
          : [];
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            headers: { "Content-Type": "application/json" },
          }),
        );
      }),
    );
    window.history.replaceState(null, "", "#/record?flow=got-plant");
    const onNavigate = vi.fn();
    const backSpy = vi.spyOn(window.history, "back");

    render(
      <AuthContext.Provider value={auth}>
        <RecordScreen initialFlow="got-plant" onNavigate={onNavigate} />
      </AuthContext.Provider>,
    );

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const nextButton = await screen.findByRole("button", { name: "Next" });
    expect(nextButton.closest(".form-layout__actions")).not.toBeNull();

    const outcome = handleBack({
      canGoBack: true,
      lastRootBack: -Infinity,
      now: 10_000,
      exitApp: vi.fn(),
    });
    expect(outcome).toBe("dismissed");
    expect(onNavigate).toHaveBeenCalledWith("#/record");
    expect(backSpy).not.toHaveBeenCalled();
  });

  it("Today on phone puts work first with 1-tap Complete confirm, Outbox pill, then Record grid (desktop unchanged)", async () => {
    const user = userEvent.setup();
    const overdueItem: scheduleApi.Activity = {
      id: "act-1",
      title: "Water seedlings",
      activity_kind: "water",
      due_on: "2026-12-10",
      status: "planned",
      overdue: true,
      notes: null,
      version: 1,
      target: null,
      completed_at: null,
      cancelled_at: null,
      linked_event_id: null,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    };

    const dashboardData: dashboardApi.DashboardResponse = {
      counts: {
        active_plants: 2,
        active_plant_groups: 1,
        active_seed_lots: 3,
        active_sowings: 1,
        botanical_identities: 2,
        events: 0,
      },
      recent_events: [],
      overview: {
        today: "2026-12-13",
        overdue: 1,
        due_today: 0,
        next_seven_days: 0,
        overdue_items: [overdueItem],
        due_today_items: [],
        next_seven_days_items: [],
        upcoming: [],
        recent_activity: [],
        current_identities: 2,
        sowings_unknown_germination: 0,
        sowings_zero_germination: 0,
        sowings_with_germination: 1,
        purchase_packets_without_order: 0,
        identities_with_profile: 1,
        identities_with_wfo: 1,
      },
    };
    vi.spyOn(dashboardApi, "cachedDashboard").mockReturnValue(undefined);
    vi.spyOn(dashboardApi, "getDashboard").mockResolvedValue(dashboardData);
    const transitionSpy = vi
      .spyOn(scheduleApi, "transitionActivity")
      .mockResolvedValue({ ...overdueItem, status: "completed", version: 2 });

    const outbox = makeOutboxValue([fakeEntry("e1", "pending")]);

    const { container, unmount } = render(
      <AuthContext.Provider value={auth}>
        <FieldOutboxContext.Provider value={outbox}>
          <DashboardScreen />
        </FieldOutboxContext.Provider>
      </AuthContext.Provider>,
    );

    const completeBtn = await screen.findByRole("button", {
      name: "Complete Water seedlings",
    });
    expect(completeBtn).toBeVisible();

    // DOM order on phone: Next work -> Outbox strip -> Record -> Recent activity
    const work = screen.getByRole("region", { name: "Next work" });
    const strip = screen.getByRole("region", {
      name: "Field capture outbox status",
    });
    const record = screen.getByRole("region", { name: "Record" });
    const recent = screen.getByRole("region", { name: "Recent activity" });
    expect(
      work.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      strip.compareDocumentPosition(record) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      record.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // One-tap Complete opens short ConfirmDialog (one h1 kept on page)
    await user.click(completeBtn);
    const confirmDialog = screen.getByRole("dialog", {
      name: "Complete scheduled activity?",
    });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      within(confirmDialog).getByRole("heading", {
        name: "Complete scheduled activity?",
      }),
    ).toBeVisible();
    await user.click(
      within(confirmDialog).getByRole("button", { name: "Mark complete" }),
    );
    await waitFor(() => {
      expect(outbox.saveAction).toHaveBeenCalledWith(
        expect.objectContaining({
          action: {
            type: "schedule_complete",
            activity_id: overdueItem.id,
            seen_target: overdueItem.target
              ? { kind: overdueItem.target.kind, id: overdueItem.target.id }
              : null,
            event: null,
            completed_on: localDay(),
          },
        }),
      );
    });
    expect(transitionSpy).not.toHaveBeenCalled();
    expect(container.scrollWidth).toBeLessThanOrEqual(360);
    unmount();

    // Desktop unchanged: no phone Complete button on Today rows
    setPhoneViewport(false);
    render(
      <AuthContext.Provider value={auth}>
        <DashboardScreen />
      </AuthContext.Provider>,
    );
    await screen.findByRole("heading", { name: "Next work" });
    expect(
      screen.queryByRole("button", { name: "Complete Water seedlings" }),
    ).toBeNull();
  });

  it("Plants multi-select on phone renders sticky 'Log event (N)' bar opening phone BulkCare sheet with preview -> apply -> undo", async () => {
    const user = userEvent.setup();
    vi.spyOn(careApi, "previewBulkCare").mockResolvedValue({
      kind: "observation",
      occurred_on: { precision: "day", year: 2026, month: 12, day: 13 },
      notes: "Buds swelling",
      location_label: null,
      sublocation_count: 0,
      total_count: 2,
      log_count: 2,
      plant_count: 2,
      plant_group_count: 0,
      skipped_count: 0,
      can_apply: true,
      target_signature: "a".repeat(64),
      rows: [],
    });
    vi.spyOn(careApi, "applyBulkCare").mockResolvedValue({
      batch_id: "batch-phone-1",
      kind: "observation",
      logged_count: 2,
      plant_count: 2,
      plant_group_count: 0,
      skipped_count: 0,
    });
    const undoSpy = vi.spyOn(careApi, "undoBulkCare").mockResolvedValue({
      batch_id: "batch-phone-1",
      deleted_count: 2,
      kept_count: 0,
      kept: [],
    });

    const choices: BulkChoice[] = [
      { kind: "plant", id: "p-1", label: "Olive #1", eligible: true },
      { kind: "plant", id: "p-2", label: "Olive #2", eligible: true },
    ];

    function PhonePlantsHarness() {
      const selection = useBulkSelection("plants", choices);
      return (
        <div>
          <h1>Plants</h1>
          <button
            type="button"
            onClick={() => {
              selection.start();
            }}
          >
            Start select
          </button>
          <BulkToolbar
            selection={selection}
            visible={choices}
            onSuccess={vi.fn()}
          />
        </div>
      );
    }

    render(
      <AuthContext.Provider value={auth}>
        <PhonePlantsHarness />
      </AuthContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "Start select" }));
    await user.click(screen.getByRole("button", { name: "Select visible" }));
    const logEventBtn = screen.getByRole("button", {
      name: "Add Journal entry (2)",
    });
    expect(logEventBtn.closest("[data-phone-action-bar]")).toHaveClass(
      "bulk-phone-bar",
    );

    await user.click(logEventBtn);
    const sheet = screen.getByRole("dialog", {
      name: "Log care for 2 selected items",
    });
    expect(sheet).toHaveClass("bottom-sheet", "bulk-care-sheet");
    // Single h1 contract with sheet open
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);

    // Chip grid + hint for non-care kinds logged as Observation with a note
    await user.click(
      within(sheet).getByRole("button", { name: "Observation" }),
    );
    await user.type(within(sheet).getByLabelText("Notes"), "Buds swelling");
    await user.click(
      within(sheet).getByRole("button", { name: "Preview care log" }),
    );
    await user.click(
      await within(sheet).findByRole("button", { name: "Log for 2" }),
    );

    const undoBtn = await screen.findByRole("button", { name: "Undo" });
    await user.click(undoBtn);
    expect(undoSpy).toHaveBeenCalledWith(
      "batch-phone-1",
      "csrf-1",
      auth.capability,
    );
  });

  it("OutboxStatusStrip renders all 5 real OutboxEntryStatus states and triggers Send now", async () => {
    const user = userEvent.setup();
    const outbox = makeOutboxValue([
      fakeEntry("1", "pending"),
      fakeEntry("2", "sending"),
      fakeEntry("3", "photo_pending"),
      fakeEntry("4", "sent"),
      fakeEntry("5", "needs_attention"),
    ]);

    render(
      <FieldOutboxContext.Provider value={outbox}>
        <OutboxStatusStrip />
      </FieldOutboxContext.Provider>,
    );

    const region = screen.getByRole("region", {
      name: "Field capture outbox status",
    });
    expect(within(region).getByText("Waiting")).toBeVisible();
    expect(within(region).getByText("Sending…")).toBeVisible();
    expect(within(region).getByText("Photo waiting")).toBeVisible();
    expect(within(region).getByText("Sent")).toBeVisible();
    expect(within(region).getByText("Needs attention")).toBeVisible();
    expect(
      within(region).getByRole("link", { name: "Open outbox" }),
    ).toHaveAttribute("href", "#/field-capture/outbox");

    await user.click(within(region).getByRole("button", { name: "Send now" }));
    expect(outbox.sendNow).toHaveBeenCalledTimes(1);
  });

  it("phone CSS rules enforce >= 44 px targets and single-column zero-overflow layouts at <= 48rem", () => {
    const recordCss = readFileSync(resolve(__dirname, "./record.css"), "utf-8");
    const bulkCss = readFileSync(
      resolve(__dirname, "../bulk/bulk-phone.css"),
      "utf-8",
    );
    const outboxCss = readFileSync(
      resolve(__dirname, "../field-capture/outbox/outbox-status-strip.css"),
      "utf-8",
    );
    expect(recordCss).toContain("min-block-size: 44px");
    expect(recordCss).toContain("grid-template-columns: 1fr");
    expect(bulkCss).toContain("min-block-size: 2.75rem");
    expect(outboxCss).toContain("min-block-size: 2.75rem");
  });
});
