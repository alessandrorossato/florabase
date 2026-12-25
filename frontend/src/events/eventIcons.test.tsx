import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { EventResponse } from "../collection/api";
import { entryIcon } from "../history/journalPresentation";
import type { HistoryEntry } from "../history/api";
import { ScheduleActivityRow } from "../schedule/ScheduleActivityRow";
import type { Activity } from "../schedule/api";
import { EventFeed } from "./EventFeed";
import { activityIcons, eventIcons } from "./eventIcons";

afterEach(cleanup);

const event: EventResponse = {
  id: "event",
  kind: "repotting",
  occurred_on: null,
  notes: null,
  target: {
    type: "plant",
    id: "plant",
    label: "Fig",
    lifecycle: "active",
    botanical_identity: { id: "identity", display_label: "Ficus carica" },
  },
  destination_location_id: null,
  destination_location: null,
  recipient: null,
  resulting_plant_id: null,
  resulting_plant: null,
  measurement_corrections: [],
  created_at: "2026-09-30T00:00:00Z",
  updated_at: "2026-09-30T00:00:00Z",
};

test("every Journal action has an icon of its own", () => {
  const icons = Object.values(eventIcons);
  expect(new Set(icons).size).toBe(icons.length);
});

test("a record's Journal shows the action's icon, hidden from assistive technology, beside its name", () => {
  render(
    <EventFeed
      journal
      events={[event, { ...event, id: "2", kind: "death" }]}
    />,
  );
  const [repotting, death] = screen.getAllByRole("listitem");
  for (const [row, name, icon] of [
    [repotting, "Repotting", "pot"],
    [death, "Death", "wilted"],
  ] as const) {
    expect(within(row).getByRole("heading", { name })).toBeInTheDocument();
    const mark = row.querySelector(".action-icon");
    expect(mark).toHaveAttribute("aria-hidden", "true");
    expect(mark?.querySelector(`[data-icon="${icon}"]`)).toBeInTheDocument();
  }
});

test("the Journal page uses the same icons and keeps one for unknown actions", () => {
  const entry = (subtype: string) =>
    ({ source_kind: "event", subtype }) as HistoryEntry;
  expect(entryIcon(entry("discarded"))).toBe(eventIcons.discarded);
  expect(entryIcon(entry("not-known-yet"))).toBe("journal");
});

test("scheduled work is outlined unless it was completed", () => {
  const item = {
    id: "a",
    title: "Water the fig",
    activity_kind: "water",
    status: "planned",
    due_on: "2026-12-25",
    target: null,
  } as Activity;
  const row = (status: Activity["status"]) => (
    <ScheduleActivityRow
      item={{ ...item, status }}
      owner={false}
      today="2026-12-25"
      onAction={() => undefined}
    />
  );
  const { container, rerender } = render(row("planned"));
  const mark = () => container.querySelector(".action-icon");
  expect(mark()).toHaveClass("action-icon--outlined");
  expect(
    mark()?.querySelector(`[data-icon="${activityIcons.water}"]`),
  ).toBeInTheDocument();
  rerender(row("completed"));
  expect(mark()).not.toHaveClass("action-icon--outlined");
  rerender(row("cancelled"));
  expect(mark()).toHaveClass("action-icon--outlined");
});
