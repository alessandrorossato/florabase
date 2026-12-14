import { map as createMap } from "leaflet";
import { afterEach, expect, test, vi } from "vitest";
import {
  cellRect,
  DensityGridLayer,
  MAX_ZOOM,
  WORLD_BOUNDS,
} from "./DensityGridLayer";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  document.documentElement.style.removeProperty("--occurrence-density-1");
  document.documentElement.style.removeProperty("--occurrence-density-5");
});

test("cells map to exact Web Mercator squares", () => {
  // Zoom 1: a 512 px world, so an R=512 cell is one pixel and R=256 two.
  expect(cellRect(277 * 512 + 273, 512, 512, { x: 0, y: 0 })).toEqual({
    x: 273,
    y: 277,
    size: 1,
  });
  expect(cellRect(3, 256, 512, { x: 10, y: -5 })).toEqual({
    x: 16,
    y: -5,
    size: 2,
  });
  // Zoom 6: 32 CSS px per R=512 cell, the regional cap.
  expect(cellRect(1, 512, 256 * 2 ** MAX_ZOOM, { x: 0, y: 0 }).size).toBe(32);
  expect(MAX_ZOOM).toBe(6);
  expect(WORLD_BOUNDS.getNorth()).toBeCloseTo(85.0511);
  expect(WORLD_BOUNDS.getWest()).toBe(-180);
});

test("draws one batched fill per class in theme colours and redraws on theme change without network", () => {
  const rects: [number, number, number, number][] = [];
  const fills: string[] = [];
  const context = {
    fillStyle: "",
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    rect: (...args: [number, number, number, number]) => rects.push(args),
    fill: vi.fn(() => fills.push(context.fillStyle)),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as never,
  );
  const fetch = vi.spyOn(globalThis, "fetch");
  document.documentElement.style.setProperty("--occurrence-density-1", "#111");
  document.documentElement.style.setProperty("--occurrence-density-5", "#555");
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: 512 },
    clientHeight: { value: 512 },
  });
  document.body.append(container);
  const map = createMap(container, { zoomAnimation: false }).setView([0, 0], 1);
  map.createPane("occurrence-grid");
  const layer = new DensityGridLayer({
    resolution: 512,
    cells: { "1": [0, 1], "5": [512 * 256 + 256], "3": [] },
  }).addTo(map);

  expect(fills).toEqual(["#111", "#555"]);
  expect(rects).toHaveLength(3);
  expect(
    rects.every(([, , width, height]) => width === 1 && height === 1),
  ).toBe(true);
  const [first, second] = rects;
  expect(second[0] - first[0]).toBe(1);

  fills.length = 0;
  document.documentElement.setAttribute("data-appearance", "dark");
  return Promise.resolve().then(() => {
    expect(fills).toEqual(["#111", "#555"]);
    expect(fetch).not.toHaveBeenCalled();
    layer.remove();
    map.remove();
    document.documentElement.removeAttribute("data-appearance");
  });
});

test("redraws when the system colour scheme changes and stops listening once removed", () => {
  const fills: string[] = [];
  const context = {
    fillStyle: "",
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    fill: vi.fn(() => fills.push(context.fillStyle)),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as never,
  );
  const listeners = new Set<() => void>();
  const query = {
    addEventListener: vi.fn((_: string, listener: () => void) =>
      listeners.add(listener),
    ),
    removeEventListener: vi.fn((_: string, listener: () => void) =>
      listeners.delete(listener),
    ),
  };
  const matchMedia = vi.fn(() => query);
  vi.stubGlobal("matchMedia", matchMedia);
  document.documentElement.style.setProperty("--occurrence-density-2", "#222");
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: 512 },
    clientHeight: { value: 512 },
  });
  document.body.append(container);
  const map = createMap(container, { zoomAnimation: false }).setView([0, 0], 1);
  map.createPane("occurrence-grid");
  const layer = new DensityGridLayer({
    resolution: 512,
    cells: { "2": [0] },
  }).addTo(map);

  expect(matchMedia).toHaveBeenCalledWith("(prefers-color-scheme: dark)");
  expect(listeners.size).toBe(1);
  fills.length = 0;
  document.documentElement.style.setProperty("--occurrence-density-2", "#999");
  listeners.forEach((listener) => {
    listener();
  });
  expect(fills).toEqual(["#999"]);

  layer.remove();
  expect(listeners.size).toBe(0);
  map.remove();
  vi.unstubAllGlobals();
});
