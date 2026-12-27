import { expect, test } from "vitest";

import { resolveFromPack, type PackReader, type Row } from "./resolve";

const entry = (key: string, occurred_on: object | null) => ({
  key,
  category: "event",
  source_kind: "event",
  source_id: key,
  subtype: "watering",
  title: "Watering",
  context: "",
  primary: { kind: "plant", id: "p", label: "Basil" },
  related: [],
  occurred_on,
  occurred_at: null,
  recorded_at: "2024-03-10T23:30:00Z",
  notes: null,
  identity: null,
});
const rows = [
  entry("day", { precision: "day", year: 2024, month: 2, day: 29 }),
  entry("month", { precision: "month", year: 2024, month: 2, day: null }),
  entry("year", { precision: "year", year: 2024, month: null, day: null }),
  entry("undated", null),
];
const pack: PackReader = {
  list: (name) =>
    Promise.resolve(name === "history" ? (rows as unknown as Row[]) : []),
  value: () => Promise.resolve(undefined),
  detail: () => Promise.resolve(null),
};

test.each([
  ["occurred_from=2024-02-29&occurred_to=2024-02-29", "day month year"],
  ["occurred_from=2024-03-01", "year undated"],
  ["occurred_to=2024-01-31", "year"],
  ["occurred_from=2024-03-10&occurred_to=2024-03-10", "year undated"],
  ["occurred_from=2025-01-01", ""],
  ["occurred_to=2023-12-31", ""],
])("the phone's copy answers the Journal dates %s", async (range, keys) => {
  const answer = (await resolveFromPack(pack, `/api/v1/history?${range}`)) as {
    items: { key: string }[];
    total: number;
  };
  expect(answer.items.map(({ key }) => key).join(" ")).toBe(keys);
});
