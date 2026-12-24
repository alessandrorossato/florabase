import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { MapMetrics } from "./MapMetrics";

afterEach(cleanup);
const items = [
  { label: "Known", value: 0, context: "Counted" },
  { label: "Missing", context: "Not read" },
];

test("a number still being read looks different from one that could not be read", () => {
  const view = render(<MapMetrics label="Numbers" items={items} />);
  expect(screen.getByRole("group", { name: "Known: 0" })).toBeVisible();
  expect(screen.getByRole("group", { name: "Missing: …" })).toBeVisible();
  view.rerender(<MapMetrics label="Numbers" items={items} failed />);
  expect(screen.getByRole("group", { name: "Known: 0" })).toBeVisible();
  expect(screen.getByRole("group", { name: "Missing: —" })).toBeVisible();
});
