import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { ThemeControl } from "./ThemeControl";
import { AppearanceSettings } from "../appearance/AppearanceSettings";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("rail exposes the shared System, Light and Dark choices and persists without changing palette", async () => {
  window.florabaseAppearance.setPalette("herbarium");
  window.florabaseAppearance.setAppearance("system");
  const fetch = vi.spyOn(globalThis, "fetch");
  render(<ThemeControl />);
  const user = userEvent.setup();
  const group = screen.getByRole("group", { name: "Appearance" });
  expect(within(group).getByRole("button", { name: "System" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await user.click(within(group).getByRole("button", { name: "Light" }));
  expect(within(group).getByRole("button", { name: "Light" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await user.click(within(group).getByRole("button", { name: "Dark" }));
  expect(within(group).getByRole("button", { name: "Dark" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(
    JSON.parse(localStorage.getItem("florabase.appearance.v1") ?? "{}"),
  ).toEqual({ version: 1, palette: "herbarium", appearance: "dark" });
  expect(fetch).not.toHaveBeenCalled();
});

test("rail and Settings share one control and keep palette, appearance and status synchronised", async () => {
  window.florabaseAppearance.setAppearance("system");
  render(
    <>
      <ThemeControl />
      <ThemeControl />
      <AppearanceSettings />
    </>,
  );
  const user = userEvent.setup();
  expect(screen.getAllByRole("button", { name: "Dark" })).toHaveLength(3);
  await user.click(screen.getAllByRole("button", { name: "Dark" })[0]);
  for (const button of screen.getAllByRole("button", { name: "Dark" }))
    expect(button).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("radio", { name: /Mineral/ }));
  for (const control of screen.getAllByRole("group", { name: "Appearance" }))
    expect(
      within(control).getByRole("button", { name: "Dark" }),
    ).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("status")).toHaveTextContent("Currently Dark.");
  expect(screen.getByRole("radio", { name: /Mineral/ })).toBeChecked();
  await user.click(screen.getAllByRole("button", { name: "System" })[0]);
  expect(screen.getByRole("status")).toHaveTextContent(/System · currently/);
});
