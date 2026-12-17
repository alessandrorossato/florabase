import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { AppearanceSettings } from "./AppearanceSettings";

afterEach(() => {
  cleanup();
});

test("Theme page has no second heading and two clear legends without a Selected badge", () => {
  render(<AppearanceSettings />);
  expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  expect(screen.getByRole("group", { name: "Colour palette" })).toBeVisible();
  expect(screen.getByRole("group", { name: "Light or dark" })).toBeVisible();
  expect(screen.queryByText("Selected")).not.toBeInTheDocument();
  expect(screen.getByRole("radio", { name: /Botanical/ })).toBeChecked();
});

test("choosing a palette marks its radio and persists the browser preference", async () => {
  window.florabaseAppearance.setPalette("field-ledger");
  render(<AppearanceSettings />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("radio", { name: /Herbarium/ }));
  expect(screen.getByRole("radio", { name: /Herbarium/ })).toBeChecked();
  expect(screen.getByRole("radio", { name: /Botanical/ })).not.toBeChecked();
  expect(
    JSON.parse(localStorage.getItem("florabase.appearance.v1") ?? "{}"),
  ).toMatchObject({ version: 1, palette: "herbarium" });
});
