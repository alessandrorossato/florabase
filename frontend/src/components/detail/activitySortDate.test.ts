import { expect, test } from "vitest";
import { activitySortDate } from "./activitySortDate";

test("an Activity row sorts by the date it shows, not by the day it was entered", () => {
  const entered = "2026-09-15T10:00:00Z";
  expect(activitySortDate({ year: 2026, month: 8, day: 6 }, entered)).toBe(
    "2026-08-06",
  );
  expect(activitySortDate({ year: 2026, month: 8 }, entered)).toBe(
    "2026-08-01",
  );
  expect(activitySortDate({ year: 2026 }, entered)).toBe("2026-01-01");
});

test("a row without a known year uses the day it was entered", () => {
  for (const unknown of [null, undefined, {}])
    expect(activitySortDate(unknown, "2026-09-15T10:00:00Z")).toBe(
      "2026-09-15",
    );
});
