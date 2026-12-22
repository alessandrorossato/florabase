import { map as createMap, type Map as LeafletMap } from "leaflet";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { addBasemap, decodeLine, reliefOpacity } from "./basemap";
import lines from "./data/basemap-50m.json";

let container: HTMLElement;
let map: LeafletMap;
beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  Object.defineProperty(container, "clientWidth", { value: 800 });
  Object.defineProperty(container, "clientHeight", { value: 600 });
  map = createMap(container, { zoomAnimation: false }).setView([45, 10], 4);
});
afterEach(() => {
  map.remove();
  container.remove();
  vi.restoreAllMocks();
});
const names = () =>
  [...container.querySelectorAll(".basemap-name")].map(
    (name) => name.textContent,
  );

test("lines decode from differences and stay inside the Web Mercator world", () => {
  expect(decodeLine([1200, 4550, -50, 25], 100)).toEqual([
    [45.5, 12],
    [45.75, 11.5],
  ]);
  expect(decodeLine([0, -9000], 100)[0][0]).toBeCloseTo(-85.0511, 3);
});

test("bundled lines are complete and inside the world", () => {
  for (const group of [lines.land, lines.lakes, lines.rivers, lines.borders]) {
    expect(group.length).toBeGreaterThan(100);
    for (const line of group)
      for (const [latitude, longitude] of decodeLine(
        line,
        lines.unitsPerDegree,
      )) {
        expect(Math.abs(latitude)).toBeLessThanOrEqual(85.06);
        expect(Math.abs(longitude)).toBeLessThanOrEqual(180.01);
      }
  }
});

test("the relief is full to zoom 4 and gone once it would only be a blur", () => {
  expect(reliefOpacity(2)).toBe(1);
  expect(reliefOpacity(4)).toBe(1);
  expect(reliefOpacity(5)).toBeLessThan(1);
  expect(reliefOpacity(5)).toBeGreaterThan(reliefOpacity(6));
  expect(reliefOpacity(7)).toBe(0);
});

test("draws relief, land, water and borders without any external request", async () => {
  await addBasemap(map, new AbortController().signal);
  const relief = container.querySelector("img.basemap-relief");
  expect(relief?.getAttribute("src")).not.toMatch(/^https?:/);
  expect(relief).toHaveAttribute("alt", "");
  for (const part of ["land", "coast", "lake", "river", "border"])
    expect(container.querySelector(`path.basemap-${part}`)).not.toBeNull();
  expect(container.textContent).toContain("Natural Earth");
});

test("country names appear with the zoom, are decoration and leave when they stop helping", async () => {
  await addBasemap(map, new AbortController().signal);
  expect(names()).toContain("Italy");
  expect(
    container.querySelector(".basemap-name")?.closest("[aria-hidden=true]"),
  ).not.toBeNull();
  expect(container.querySelector(".basemap-name[tabindex]")).toBeNull();
  map.setZoom(2, { animate: false });
  expect(names()).toEqual([]);
  map.setZoom(9, { animate: false });
  expect(names()).toEqual([]);
});

test("without the relief image the plain map stays", async () => {
  await addBasemap(map, new AbortController().signal);
  container
    .querySelector("img.basemap-relief")
    ?.dispatchEvent(new Event("error"));
  expect(container.querySelector("img.basemap-relief")).toBeNull();
  expect(container.querySelector("path.basemap-land")).not.toBeNull();
});

test("a map closed while the lines load is left alone", async () => {
  const closing = new AbortController();
  const pending = addBasemap(map, closing.signal);
  closing.abort();
  await pending;
  expect(container.querySelector("path.basemap-land")).toBeNull();
});
