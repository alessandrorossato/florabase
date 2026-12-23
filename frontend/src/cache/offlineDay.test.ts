import { describe, expect, it } from "vitest";
import { adaptToDay, dayOfPath, sameQuestionAnyDay } from "./offlineDay";

const activity = (id: string, due_on: string) => ({
  id,
  due_on,
  status: "planned",
  overdue: false,
});

describe("OFFLINE-READ-001 copies from an earlier day", () => {
  it("knows which questions depend on the day", () => {
    expect(dayOfPath("/api/v1/dashboard?today=2026-12-23")).toBe("2026-12-23");
    expect(dayOfPath("/api/v1/plants?today=2026-12-23")).toBeNull();
    const at = (day: string, rest = "") =>
      `/api/v1/schedule?today=${day}${rest}`;
    expect(sameQuestionAnyDay(at("2026-12-20"), at("2026-12-23"))).toBe(true);
    expect(
      sameQuestionAnyDay(at("2026-12-20", "&kind=water"), at("2026-12-23")),
    ).toBe(false);
    expect(
      sameQuestionAnyDay(
        at("2026-12-20", "&window=today"),
        at("2026-12-23", "&window=today"),
      ),
    ).toBe(false);
  });

  it("sorts Today's work again for the day it is read on", () => {
    const { overview } = adaptToDay(
      {
        overview: {
          today: "2026-12-20",
          overdue: 3,
          due_today: 1,
          next_seven_days: 3,
          overdue_items: [activity("old", "2026-12-01")],
          due_today_items: [activity("then-today", "2026-12-20")],
          next_seven_days_items: [
            activity("passed", "2026-12-22"),
            activity("now", "2026-12-23"),
            activity("later", "2026-12-25"),
          ],
          upcoming: [activity("passed", "2026-12-22")],
        },
      },
      "2026-12-23",
    ) as { overview: Record<string, { id: string; overdue: boolean }[]> };
    const ids = (key: string) => overview[key].map(({ id }) => id);
    expect(ids("overdue_items")).toEqual(["old", "then-today", "passed"]);
    expect(overview.overdue_items.every(({ overdue }) => overdue)).toBe(true);
    expect(ids("due_today_items")).toEqual(["now"]);
    expect(ids("next_seven_days_items")).toEqual(["later"]);
    expect(overview).toMatchObject({
      today: "2026-12-23",
      overdue: 5,
      due_today: 1,
      next_seven_days: 1,
    });
  });
});
