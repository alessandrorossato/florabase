import { describe, expect, it } from "vitest";

import {
  formatMoney,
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

describe("formatMoney", () => {
  it.each([
    ["42.5000", "EUR", "€\u00a042.50"],
    ["1240", "GBP", "£\u00a01,240.00"],
    ["0", "CHF", "CHF\u00a00.00"],
    ["1500", "JPY", "JP¥\u00a01,500"],
    ["0.010000000000000001", "USD", "US$\u00a00.010000000000000001"],
    [
      "123456789012345678901234.5",
      "EUR",
      "€\u00a0123,456,789,012,345,678,901,234.50",
    ],
    ["7.5", null, "7.50"],
  ])("shows %s %s exactly", (amount, currency, shown) => {
    expect(formatMoney(amount, currency)).toBe(shown);
  });
});
