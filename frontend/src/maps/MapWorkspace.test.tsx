import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";
import { MapFrame, MapPanel } from "./MapFrame";
import { MapWorkspace } from "./MapWorkspace";

afterEach(cleanup);
function LocalChoice() {
  const [checked, setChecked] = useState(false);
  return (
    <label>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          setChecked(event.target.checked);
        }}
      />
      Example selection
    </label>
  );
}
test("pane switching preserves mounted selection and focus without changing location", async () => {
  const user = userEvent.setup();
  const before = window.location.href;
  const { container } = render(
    <MapWorkspace
      label="Example map"
      browserLabel="Species list"
      browser={<LocalChoice />}
    >
      <p>Map evidence</p>
    </MapWorkspace>,
  );
  const browser = screen.getByRole("button", { name: "Species list" });
  await user.click(browser);
  expect(browser).toHaveFocus();
  expect(container.firstChild).toHaveAttribute("data-pane", "browser");
  await user.click(screen.getByRole("checkbox"));
  const map = screen.getByRole("button", { name: "Map & evidence" });
  await user.click(map);
  expect(map).toHaveFocus();
  expect(container.firstChild).toHaveAttribute("data-pane", "map");
  await user.click(browser);
  expect(screen.getByRole("checkbox")).toBeChecked();
  expect(window.location.href).toBe(before);
});

test("canvas-only composition leaves the full map available without an empty side panel", () => {
  const { container } = render(
    <MapWorkspace label="Example map">
      <p>Map evidence</p>
    </MapWorkspace>,
  );
  expect(screen.getByText("Map evidence")).toBeVisible();
  expect(
    screen.queryByRole("group", { name: "Map workspace view" }),
  ).not.toBeInTheDocument();
  expect(
    container.querySelector(".maps-workspace__browser"),
  ).not.toBeInTheDocument();
});

function ExampleMap() {
  return (
    <>
      <MapFrame
        label="Example map"
        toolbar={<button type="button">Map action</button>}
        footer={<p>Sources</p>}
      >
        <p>Drawing</p>
      </MapFrame>
      <MapPanel>
        <p>Selected place</p>
      </MapPanel>
    </>
  );
}

test("a map puts its controls in the page's bar and its details in the page's panel", () => {
  const { container } = render(
    <MapWorkspace label="Example map" browserLabel="Places" browser={null}>
      <ExampleMap />
    </MapWorkspace>,
  );
  const bars = container.querySelectorAll(".map-frame__toolbar");
  expect(bars).toHaveLength(1);
  expect(bars[0]).toContainElement(
    screen.getByRole("button", { name: "Map action" }),
  );
  expect(screen.getAllByRole("button", { name: /Full screen/ })).toHaveLength(
    1,
  );
  expect(container.querySelector(".maps-workspace__browser")).toContainElement(
    screen.getByText("Selected place"),
  );
});

test("a map outside a map page brings its own bar and full screen", () => {
  const { container } = render(<ExampleMap />);
  expect(container.querySelector(".map-frame__toolbar")).toContainElement(
    screen.getByRole("button", { name: "Map action" }),
  );
  expect(screen.getByRole("button", { name: /Full screen/ })).toBeVisible();
  expect(screen.getByText("Sources")).toBeVisible();
});

test("choosing something to show brings the map pane back", async () => {
  const user = userEvent.setup();
  const page = (chosen?: string) => (
    <MapWorkspace
      label="Example map"
      browserLabel="Species list"
      browser={null}
      revealMapFor={chosen}
    >
      <p>Map evidence</p>
    </MapWorkspace>
  );
  const { container, rerender } = render(page());
  await user.click(screen.getByRole("button", { name: "Species list" }));
  rerender(page("one"));
  expect(container.firstChild).toHaveAttribute("data-pane", "map");
  await user.click(screen.getByRole("button", { name: "Species list" }));
  rerender(page());
  expect(container.firstChild).toHaveAttribute("data-pane", "browser");
});

test("shows the Map style control only when showStyleControl is set", () => {
  const { rerender } = render(
    <MapWorkspace label="Example map">
      <p>Map evidence</p>
    </MapWorkspace>,
  );
  expect(screen.queryByRole("radiogroup", { name: "Map style" })).toBeNull();

  rerender(
    <MapWorkspace label="Example map" showStyleControl>
      <p>Map evidence</p>
    </MapWorkspace>,
  );
  expect(
    screen.getByRole("radiogroup", { name: "Map style" }),
  ).toBeInTheDocument();
});
