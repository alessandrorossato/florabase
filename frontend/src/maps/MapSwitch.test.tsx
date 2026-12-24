import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { MapSwitch } from "./MapSwitch";

afterEach(cleanup);

test("three real links in a fixed order, with only the open map marked", async () => {
  const user = userEvent.setup();
  render(<MapSwitch current="species-distribution" />);
  const links = within(
    screen.getByRole("navigation", { name: "Geography maps" }),
  ).getAllByRole("link");
  expect(
    links.map((link) => [link.textContent, link.getAttribute("href")]),
  ).toEqual([
    ["Collection origins", "#/geography/origins"],
    ["Species distribution", "#/geography/species-distribution"],
    ["Native ranges", "#/geography/native-ranges"],
  ]);
  expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([
    null,
    "page",
    null,
  ]);
  for (const link of links) {
    await user.tab();
    expect(link).toHaveFocus();
  }
});

test("marks nothing on the Geography page itself", () => {
  render(<MapSwitch />);
  for (const link of screen.getAllByRole("link"))
    expect(link).not.toHaveAttribute("aria-current");
});
