import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  expectedOccurrences,
  formatRoutineRhythm,
  nextOccurrence,
  previewNextDates,
  type RoutineCountsFrom,
  type RoutineUnit,
} from "./recurrence";

interface NextCase {
  name: string;
  every: number;
  unit: RoutineUnit;
  counts_from: RoutineCountsFrom;
  months: number[] | null;
  ends_on: string | null;
  anchor_day: number;
  planned_for: string;
  done_on: string;
  expected: string | null;
}

interface ExpectedCase {
  name: string;
  every: number;
  unit: RoutineUnit;
  counts_from: RoutineCountsFrom;
  months: number[] | null;
  ends_on: string | null;
  anchor_day: number;
  open_due_on: string;
  open_planned_for: string;
  today: string;
  range_from: string;
  range_to: string;
  expected: string[];
}

const fixturesPath = resolve(__dirname, "./recurrence_cases.json");
const cases = JSON.parse(readFileSync(fixturesPath, "utf-8")) as {
  next_occurrence: NextCase[];
  expected_occurrences: ExpectedCase[];
};

describe("schedule recurrence (shared fixture table with backend)", () => {
  it.each(cases.next_occurrence)("nextOccurrence: $name", (c: NextCase) => {
    expect(
      nextOccurrence({
        every: c.every,
        unit: c.unit,
        counts_from: c.counts_from,
        months: c.months,
        ends_on: c.ends_on,
        anchor_day: c.anchor_day,
        planned_for: c.planned_for,
        done_on: c.done_on,
      }),
    ).toBe(c.expected);
  });

  it.each(cases.expected_occurrences)(
    "expectedOccurrences: $name",
    (c: ExpectedCase) => {
      const result = expectedOccurrences({
        rule: {
          every: c.every,
          unit: c.unit,
          counts_from: c.counts_from,
          months: c.months,
          ends_on: c.ends_on,
          anchor_day: c.anchor_day,
        },
        open_due_on: c.open_due_on,
        open_planned_for: c.open_planned_for,
        today: c.today,
        range_from: c.range_from,
        range_to: c.range_to,
      });
      expect(result.dates).toEqual(c.expected);
      expect(result.capped).toBe(false);
    },
  );

  it("formats rhythm phrases and previews next dates", () => {
    expect(formatRoutineRhythm({ every: 1, unit: "week", months: null })).toBe(
      "Every week",
    );
    expect(formatRoutineRhythm({ every: 3, unit: "day", months: null })).toBe(
      "Every 3 days",
    );
    expect(
      formatRoutineRhythm({
        every: 2,
        unit: "week",
        months: [3, 4, 5, 6, 7, 8, 9, 10],
      }),
    ).toContain("Every 2 weeks");

    const preview = previewNextDates(
      {
        every: 1,
        unit: "month",
        counts_from: "planned",
        months: null,
        ends_on: null,
        anchor_day: 31,
      },
      "2026-01-31",
      3,
    );
    expect(preview).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
  });
});

it("a rhythm names its months as short runs, also across the new year", () => {
  const every = (months: number[]) =>
    formatRoutineRhythm({ every: 1, unit: "week", months });
  expect(every([3, 4, 5, 6, 7, 8, 9, 10, 12])).toBe(
    "Every week · Mar–Oct, Dec",
  );
  expect(every([1, 2, 11, 12])).toBe("Every week · Nov–Feb");
  expect(every([6, 7])).toBe("Every week · Jun, Jul");
});
