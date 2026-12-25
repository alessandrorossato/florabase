import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  applyMapRuntimeConfig,
  resetMapRuntimeConfig,
} from "../provenance-map/config";
import { MapStyleControl } from "./MapStyleControl";
import { getMapStyle, resetMapStyleForTests, setMapStyle } from "./mapStyle";

beforeEach(() => {
  window.localStorage.clear();
  resetMapRuntimeConfig();
  resetMapStyleForTests();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  resetMapRuntimeConfig();
  resetMapStyleForTests();
});

test("renders Plain, Relief and Satellite radio group with NASA connection hint", async () => {
  const user = userEvent.setup();
  render(<MapStyleControl />);

  const group = screen.getByRole("radiogroup", { name: "Map style" });
  expect(group).toHaveAccessibleDescription(
    "Satellite needs a connection and loads images from NASA.",
  );

  const plain = screen.getByRole("radio", { name: "Plain" });
  const relief = screen.getByRole("radio", { name: "Relief" });
  const satellite = screen.getByRole("radio", { name: "Satellite" });

  expect(relief).toHaveAttribute("aria-checked", "true");
  expect(relief).toHaveAttribute("tabindex", "0");
  expect(plain).toHaveAttribute("tabindex", "-1");
  expect(satellite).toHaveAttribute("tabindex", "-1");

  await user.click(satellite);
  expect(satellite).toHaveAttribute("aria-checked", "true");
  expect(getMapStyle()).toBe("satellite");
});

test("supports arrow, Home and End keyboard navigation", async () => {
  const user = userEvent.setup();
  render(<MapStyleControl />);

  const plain = screen.getByRole("radio", { name: "Plain" });
  const relief = screen.getByRole("radio", { name: "Relief" });
  const satellite = screen.getByRole("radio", { name: "Satellite" });

  relief.focus();
  await user.keyboard("{ArrowRight}");
  expect(satellite).toHaveFocus();
  expect(satellite).toHaveAttribute("aria-checked", "true");

  await user.keyboard("{Home}");
  expect(plain).toHaveFocus();
  expect(plain).toHaveAttribute("aria-checked", "true");

  await user.keyboard("{End}");
  expect(satellite).toHaveFocus();
  expect(satellite).toHaveAttribute("aria-checked", "true");

  await user.keyboard("{ArrowLeft}");
  expect(relief).toHaveFocus();
  expect(relief).toHaveAttribute("aria-checked", "true");
});

test("offers only Plain and Relief when the operator disables Satellite", async () => {
  const user = userEvent.setup();
  setMapStyle("satellite");
  applyMapRuntimeConfig({ mapSatelliteEnabled: false });

  render(<MapStyleControl />);
  expect(screen.queryByRole("radio", { name: "Satellite" })).toBeNull();
  expect(screen.queryByText(/NASA/)).toBeNull();
  expect(getMapStyle()).toBe("relief");

  // A remembered Plain must stay changeable.
  await user.click(screen.getByRole("radio", { name: "Plain" }));
  await user.keyboard("{End}");
  expect(screen.getByRole("radio", { name: "Relief" })).toHaveFocus();
  expect(getMapStyle()).toBe("relief");
});
