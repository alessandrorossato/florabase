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
  const group = screen.getByRole("radiogroup", { name: "Appearance" });
  expect(within(group).getByRole("radio", { name: "System" })).toBeChecked();
  await user.click(within(group).getByRole("radio", { name: "Light" }));
  expect(within(group).getByRole("radio", { name: "Light" })).toBeChecked();
  await user.click(within(group).getByRole("radio", { name: "Dark" }));
  expect(within(group).getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(
    within(group).getByRole("radio", { name: "System" }),
  ).not.toBeChecked();
  expect(
    JSON.parse(localStorage.getItem("florabase.appearance.v1") ?? "{}"),
  ).toEqual({ version: 1, palette: "herbarium", appearance: "dark" });
  expect(fetch).not.toHaveBeenCalled();
});

test("the appearance radio group is one tab stop; arrows, Home and End move and select", async () => {
  window.florabaseAppearance.setAppearance("light");
  render(
    <>
      <button type="button">Before</button>
      <ThemeControl />
      <button type="button">After</button>
    </>,
  );
  const user = userEvent.setup();
  const radio = (name: string) => screen.getByRole("radio", { name });
  await user.click(screen.getByRole("button", { name: "Before" }));
  await user.tab();
  expect(radio("Light")).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
  await user.tab({ shift: true });
  expect(radio("Light")).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(radio("Dark")).toHaveFocus();
  expect(radio("Dark")).toBeChecked();
  await user.keyboard("{ArrowRight}");
  expect(radio("System")).toHaveFocus();
  expect(radio("System")).toBeChecked();
  await user.keyboard("{ArrowLeft}");
  expect(radio("Dark")).toBeChecked();
  await user.keyboard("{Home}");
  expect(radio("System")).toBeChecked();
  await user.keyboard("{End}");
  expect(radio("Dark")).toHaveFocus();
  expect(radio("Dark")).toBeChecked();
  expect(document.documentElement).toHaveAttribute("data-appearance", "dark");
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
  expect(screen.getAllByRole("radio", { name: "Dark" })).toHaveLength(3);
  await user.click(screen.getAllByRole("radio", { name: "Dark" })[0]);
  for (const radio of screen.getAllByRole("radio", { name: "Dark" }))
    expect(radio).toBeChecked();
  await user.click(screen.getByRole("radio", { name: /Mineral/ }));
  for (const control of screen.getAllByRole("radiogroup", {
    name: "Appearance",
  }))
    expect(within(control).getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(screen.getByRole("status")).toHaveTextContent("Currently Dark.");
  expect(screen.getByRole("radio", { name: /Mineral/ })).toBeChecked();
  await user.click(screen.getAllByRole("radio", { name: "System" })[0]);
  expect(screen.getByRole("status")).toHaveTextContent(/System · currently/);
});

test("the rail shows icons with accessible names; Settings adds the visible words", () => {
  const { unmount } = render(<ThemeControl />);
  for (const name of ["System", "Light", "Dark"]) {
    const radio = screen.getByRole("radio", { name });
    expect(radio.textContent).toBe("");
    expect(radio.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  }
  unmount();
  render(<AppearanceSettings />);
  for (const name of ["System", "Light", "Dark"]) {
    const radio = screen.getByRole("radio", { name });
    expect(radio).toHaveTextContent(name);
    expect(radio.querySelector("svg")).toBeInTheDocument();
  }
});
