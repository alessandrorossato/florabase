import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { AuthContext } from "../auth/context";
import { getRepresentedIdentity } from "../species-distribution/api";
import { acquireTestAuth } from "../test/auth";
import { MapSwitch } from "./MapSwitch";

vi.mock("../species-distribution/api");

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

test("the chosen species go along and can be cleared, which leaves the focus on the switch", async () => {
  const user = userEvent.setup();
  const { auth } = await acquireTestAuth();
  vi.mocked(getRepresentedIdentity).mockResolvedValue({
    id: "a",
    display_label: "Agapanthus africanus",
    scientific_name: "Agapanthus africanus",
  } as Awaited<ReturnType<typeof getRepresentedIdentity>>);
  const clear = vi.fn();
  const switchFor = (species: string[]) => (
    <AuthContext.Provider value={auth}>
      <MapSwitch current="origins" species={species} onClearSpecies={clear} />
    </AuthContext.Provider>
  );
  const view = render(switchFor(["a"]));
  expect(await screen.findByText("Agapanthus africanus")).toBeVisible();
  expect(screen.getByRole("link", { name: "Native ranges" })).toHaveAttribute(
    "href",
    "#/geography/native-ranges?mode=species&identity=a",
  );
  await user.click(
    screen.getByRole("button", {
      name: "Agapanthus africanus Clear the chosen species",
    }),
  );
  expect(clear).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("link", { name: "Collection origins" }),
  ).toHaveFocus();
  view.rerender(switchFor(["a", "b"]));
  expect(
    screen.getByRole("button", { name: "2 species Clear the chosen species" }),
  ).toBeVisible();
});
