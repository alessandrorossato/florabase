import { describe, expect, it } from "vitest";

import {
  dateTimeFormat,
  formatDate,
  formatDateTime,
  formatNumber,
  formatPartialDate,
  regionNames,
} from "./format";

const day = new Date(2026, 4, 7, 9, 30);

describe("format helpers keep today's output", () => {
  it("formats app dates in British English", () => {
    expect(
      formatDate(day, { day: "numeric", month: "long", year: "numeric" }),
    ).toBe(
      day.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    );
    expect(dateTimeFormat({ dateStyle: "medium" }).format(day)).toBe(
      new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(day),
    );
  });

  it("keeps the device locale where call sites used it", () => {
    expect(formatDate(day, undefined, "device")).toBe(day.toLocaleDateString());
    expect(formatDateTime(day, undefined, "device")).toBe(day.toLocaleString());
    expect(formatNumber(12345.6, undefined, "device")).toBe(
      (12345.6).toLocaleString(),
    );
  });

  it("names regions in English", () => {
    expect(regionNames().of("IT")).toBe("Italy");
  });

  it("formats partial dates without inventing parts", () => {
    expect(formatPartialDate({ precision: "year", year: 812 })).toBe("812");
    expect(
      formatPartialDate({ precision: "year", year: 812 }, { padYear: true }),
    ).toBe("0812");
    expect(
      formatPartialDate({ precision: "month", year: 2026, month: 5 }),
    ).toBe("2026-05");
    expect(
      formatPartialDate({ precision: "day", year: 2026, month: 5, day: 7 }),
    ).toBe("2026-05-07");
  });
});
