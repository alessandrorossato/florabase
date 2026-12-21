import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../auth/api";
import {
  conflictMessageForError,
  mapConflictCodeToMessage,
} from "../conflictMessages";
import { extractMaterialDeleteRefusal } from "../materialDeletion";
import {
  ActivityTimeline,
  FactsList,
  IdentificationFact,
  LineageChain,
  NotRecordedInline,
  PhotosDropZone,
  RecordFrame,
  RecordTable,
  RecordTabs,
  replaceTabInHash,
  resolveTabAlias,
  type ActivityEntry,
} from "./index";

describe("UI-POLISH-008 shared record detail components", () => {
  afterEach(() => {
    cleanup();
  });
  it("renders RecordFrame with single h1, primary action, Actions menu with Delete last after separator, and showStats={false} mode", async () => {
    const user = userEvent.setup();
    const onPrimary = vi.fn();
    const onMove = vi.fn();
    const onDelete = vi.fn();

    const { rerender } = render(
      <RecordFrame
        breadcrumbs={[
          { label: "Collection", href: "#/collection" },
          { label: "Seeds", href: "#/seeds" },
          { label: "Lot #24" },
        ]}
        kindLabel="Seed lot"
        title="Lot #24"
        scientificName="Achillea millefolium"
        location="Indoors → Windowsill"
        onAddPhoto={vi.fn()}
        primaryAction={
          <button type="button" onClick={onPrimary}>
            Start sowing
          </button>
        }
        actions={[
          { id: "move", label: "Move…", onSelect: onMove },
          { id: "edit", label: "Edit seed lot", onSelect: vi.fn() },
        ]}
        deleteAction={{
          id: "delete",
          label: "Delete…",
          onSelect: onDelete,
          danger: true,
        }}
        stats={[
          { id: "qty", label: "seeds left", value: "261" },
          { id: "sowings", label: "sowings", value: "2" },
        ]}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Lot #24" }),
    ).toBeInTheDocument();
    expect(screen.getByText("261")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Actions" }));
    const menu = screen.getByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((el) => el.textContent)).toEqual([
      "Move…",
      "Edit seed lot",
      "Delete…",
    ]);
    expect(within(menu).getByRole("separator")).toBeInTheDocument();
    expect(items[2]).toHaveClass("button--danger");

    await user.click(items[2]);
    expect(onDelete).toHaveBeenCalledTimes(1);

    // Collapsed mode hides stats & Add photo while keeping h1 + primary action
    rerender(
      <RecordFrame
        kindLabel="Seed lot"
        title="Lot #24"
        scientificName="Achillea millefolium"
        onAddPhoto={vi.fn()}
        primaryAction={<button type="button">Start sowing</button>}
        stats={[{ id: "qty", label: "seeds left", value: "261" }]}
        showStats={false}
      />,
    );
    expect(screen.queryByText("261")).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Lot #24" }),
    ).toBeInTheDocument();
  });

  it("resolves tab aliases and switches tabs using history.replaceState (R6)", async () => {
    const user = userEvent.setup();
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    const pushSpy = vi.spyOn(window.history, "pushState");
    window.location.hash = "#/plants/p1";

    expect(
      resolveTabAlias(
        "journal",
        ["overview", "activity", "photos", "lineage"] as const,
        { journal: "activity", events: "activity" },
        "overview",
      ),
    ).toBe("activity");

    const onSelect = vi.fn();
    render(
      <RecordTabs
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "activity", label: "Activity", count: 3 },
          { id: "photos", label: "Photos", count: 0 },
        ]}
        activeTab="overview"
        onSelect={onSelect}
      />,
    );

    await user.click(screen.getByRole("tab", { name: /Activity/ }));
    expect(onSelect).toHaveBeenCalledWith("activity");
    expect(replaceSpy).toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalled();

    replaceTabInHash("overview", "overview");
    expect(window.location.hash).toBe("#/plants/p1");
    replaceSpy.mockRestore();
    pushSpy.mockRestore();
  });

  it("collapses IdentificationFact for unknown basis and expands History(n) for multiple determinations", () => {
    const { rerender } = render(
      <FactsList
        rows={[
          {
            id: "identity",
            label: "Identification",
            value: (
              <IdentificationFact
                name="Achillea millefolium"
                determinationCount={1}
                basis="unknown"
                onReidentify={vi.fn()}
              />
            ),
          },
          {
            id: "acq",
            label: "Acquisition",
            value: <NotRecordedInline onAction={vi.fn()} />,
          },
        ]}
        showEmptySectionsHint
      />,
    );

    expect(screen.getByText(/since creation/i)).toBeInTheDocument();
    expect(screen.queryByText(/History/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Not recorded/)).toBeInTheDocument();
    expect(
      screen.getByText(/Moves, crosses and photos appear here/i),
    ).toBeInTheDocument();

    rerender(
      <FactsList
        rows={[
          {
            id: "identity",
            label: "Identification",
            value: (
              <IdentificationFact
                name="Achillea millefolium"
                determinationCount={3}
                basis="flowering"
                onOpenHistory={vi.fn()}
                onReidentify={vi.fn()}
              />
            ),
          },
        ]}
      />,
    );

    expect(
      screen.getByRole("button", { name: "History (3)" }),
    ).toBeInTheDocument();
  });

  it("renders ActivityTimeline with Planned strip, category filter, and 50-entry Show more paging", async () => {
    const user = userEvent.setup();
    const entries: ActivityEntry[] = Array.from({ length: 65 }, (_, i) => ({
      id: `e-${String(i)}`,
      sortDate: `2026-08-${String(28 - (i % 28)).padStart(2, "0")}`,
      dateLabel: `2026-08-${String(28 - (i % 28)).padStart(2, "0")}`,
      category: i === 0 ? "moves" : "observations",
      typeLabel: i === 0 ? "Move" : "Observation",
      summary: `Entry ${String(i)}`,
    }));

    render(<ActivityTimeline entries={entries} onPlanActivity={vi.fn()} />);

    expect(screen.getByText(/Nothing planned/)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(50);

    await user.click(
      screen.getByRole("button", { name: /Show more \(15 remaining\)/ }),
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(65);

    await user.click(screen.getByRole("button", { name: "Moves" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("renders RecordTable, LineageChain, and PhotosDropZone", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(
      <>
        <RecordTable
          summary="2 sowings"
          rows={[
            { id: "s1", name: "Sowing 1", status: "active" },
            { id: "s2", name: "Sowing 2", status: "completed" },
          ]}
          getStatus={(r) => r.status}
          statusOptions={[
            { value: "active", label: "Active" },
            { value: "completed", label: "Completed" },
          ]}
          columns={[
            { id: "name", header: "Sowing", render: (r) => r.name },
            { id: "status", header: "Status", render: (r) => r.status },
          ]}
        />
        <LineageChain
          ancestors={[
            { id: "a1", kind: "Seed lot", name: "Lot #1", href: "#/seeds/a1" },
          ]}
          current={{ id: "c1", kind: "Sowing", name: "Sowing 1" }}
          derivatives={[
            { id: "d1", kind: "Plant", name: "Plant 1", href: "#/plants/d1" },
          ]}
          exploreHref="#/lineage/sowing/c1"
        />
        <PhotosDropZone
          onChooseFile={onChoose}
          onPasteLink={vi.fn()}
          onFromLibrary={vi.fn()}
        />
      </>,
    );

    await user.click(screen.getByRole("button", { name: "Active" }));
    const table = screen.getByRole("table");
    expect(within(table).getByText("Sowing 1")).toBeInTheDocument();
    expect(within(table).queryByText("Sowing 2")).not.toBeInTheDocument();

    expect(
      screen.getByRole("link", { name: /Open in Explore/ }),
    ).toHaveAttribute("href", "#/lineage/sowing/c1");

    fireEvent.click(screen.getByRole("button", { name: "Choose file" }));
    expect(onChoose).toHaveBeenCalledTimes(1);
  });

  it("maps known 409 conflict codes centrally and ensures all deletion blocker hrefs resolve to valid routes (R7)", () => {
    expect(
      mapConflictCodeToMessage(
        "harvest_event_owned",
        "raw server msg",
        "fallback",
      ),
    ).toMatch(/belongs to a harvest/i);
    expect(
      mapConflictCodeToMessage("location_in_use", "raw server msg", "fallback"),
    ).toMatch(/location/i);
    expect(
      mapConflictCodeToMessage("unknown_code", "custom server msg", "fallback"),
    ).toBe("custom server msg");

    const apiErr = new ApiError(409, "Conflict", {
      detail: {
        code: "record_has_dependents",
        message: "has dependents",
        blockers: [
          { kind: "seed_lots", count: 2 },
          { kind: "sowings", count: 1 },
          { kind: "plants", count: 3 },
          { kind: "plant_groups", count: 1 },
          { kind: "vegetative_lots", count: 1 },
          { kind: "propagation_attempts", count: 1 },
          { kind: "harvests", count: 1 },
          { kind: "scheduled_activities", count: 1 },
          { kind: "events", count: 1 },
        ],
      },
    });
    expect(conflictMessageForError(apiErr, "fallback")).toMatch(
      /depend on it/i,
    );

    const refusal = extractMaterialDeleteRefusal(
      apiErr,
      "#/plants/p1?tab=activity",
    );
    expect(refusal?.blockers).toBeDefined();
    const registeredPrefixes = [
      "#/seeds",
      "#/sowings",
      "#/plants",
      "#/plant-groups",
      "#/cuttings",
      "#/harvests",
      "#/schedule",
    ];
    for (const blocker of refusal?.blockers ?? []) {
      if (blocker.href) {
        expect(blocker.href).not.toContain("#/seed-lots");
        expect(
          registeredPrefixes.some((prefix) => blocker.href?.startsWith(prefix)),
        ).toBe(true);
      }
    }
  });
});
