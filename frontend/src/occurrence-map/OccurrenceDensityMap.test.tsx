import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
const mocks = vi.hoisted(() => {
  const namesPane = { style: { zIndex: "160" } };
  const map = {
    remove: vi.fn(),
    invalidateSize: vi.fn(),
    createPane: vi.fn(() => ({ style: {} })),
    getPane: vi.fn((name: string) =>
      name === "basemap-names" ? namesPane : undefined,
    ),
    attributionControl: { addAttribution: vi.fn() },
    setView: vi.fn(),
    fitBounds: vi.fn(),
  };
  map.setView.mockReturnValue(map);
  const layer = { addTo: vi.fn(), remove: vi.fn(), on: vi.fn() };
  layer.addTo.mockReturnValue(layer);
  layer.on.mockReturnValue(layer);
  return {
    map,
    namesPane,
    layer,
    addBasemap: vi.fn(() => Promise.resolve()),
    createMap: vi.fn(() => map),
    tileLayer: vi.fn(() => layer),
    overlayConstruct: vi.fn(),
    setGrid: vi.fn(),
  };
});
vi.mock("leaflet", () => ({
  map: mocks.createMap,
  tileLayer: mocks.tileLayer,
  latLngBounds: vi.fn((a: unknown, b: unknown) => [a, b]),
}));
vi.mock("../maps/basemap", () => ({
  addBasemap: mocks.addBasemap,
}));
vi.mock("./DensityGridLayer", () => ({
  WORLD_BOUNDS: "world-bounds",
  MAX_ZOOM: 6,
  DensityGridLayer: class {
    constructor(...args: unknown[]) {
      mocks.overlayConstruct(...args);
    }
    addTo() {
      return this;
    }
    setGrid = mocks.setGrid;
  },
}));
import { mapRuntimeConfig } from "../provenance-map/config";
import { OccurrenceDensityMap } from "./OccurrenceDensityMap";
const grid = { resolution: 512, cells: { "1": [141841] } };
afterEach(() => {
  cleanup();
  mapRuntimeConfig.onlineConfigured = false;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
test("saved grid renders on one bounded regional map, refresh keeps the viewport", async () => {
  const view = render(
    <OccurrenceDensityMap
      identityId="identity"
      grid={grid}
      bounds={[-15.3, 11.9, -14.6, 12.7]}
    />,
  );
  await waitFor(() => {
    // GBIF here; the shared background adds its own source.
    expect(mocks.map.attributionControl.addAttribution).toHaveBeenCalledTimes(
      1,
    );
    expect(mocks.addBasemap).toHaveBeenCalledTimes(1);
  });
  expect(mocks.tileLayer).not.toHaveBeenCalled();
  expect(mocks.createMap).toHaveBeenCalledTimes(1);
  // PROD-FIX-001 and the regional cap: one bounded world, zoom 6 at most, the wheel scrolls the page unless asked.
  expect(mocks.createMap).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      maxZoom: 6,
      maxBounds: "world-bounds",
      maxBoundsViscosity: 1,
      scrollWheelZoom: false,
    }),
  );
  expect(mocks.map.fitBounds).toHaveBeenCalledExactlyOnceWith(
    [
      [-15.3, 11.9],
      [-14.6, 12.7],
    ],
    { padding: [24, 24], maxZoom: 5 },
  );
  expect(mocks.overlayConstruct).toHaveBeenCalledTimes(1);
  expect(mocks.namesPane.style.zIndex).toBe("260");
  expect(mocks.setGrid).toHaveBeenLastCalledWith(grid);
  const refreshed = { resolution: 256, cells: { "5": [1] } };
  view.rerender(
    <OccurrenceDensityMap
      identityId="identity"
      grid={refreshed}
      bounds={[0, 0, 1, 1]}
    />,
  );
  expect(mocks.createMap).toHaveBeenCalledTimes(1);
  expect(mocks.map.remove).not.toHaveBeenCalled();
  expect(mocks.map.fitBounds).toHaveBeenCalledTimes(1);
  expect(mocks.setGrid).toHaveBeenLastCalledWith(refreshed);
});
test("configured basemap is explicitly enabled with independent recoverable errors", async () => {
  mapRuntimeConfig.onlineConfigured = true;
  render(<OccurrenceDensityMap identityId="identity" grid={grid} />);
  fireEvent.click(screen.getByRole("checkbox", { name: /Online basemap/ }));
  expect(mocks.tileLayer).toHaveBeenCalledTimes(1);
  const callback = mocks.layer.on.mock.calls.find(
    ([name]) => name === "tileerror",
  )?.[1] as (event: { tile: HTMLImageElement }) => void;
  const image = document.createElement("img");
  image.src = "https://tiles.example/tile";
  const { act } = await import("@testing-library/react");
  act(() => {
    callback({ tile: image });
  });
  expect(screen.getByText(/Online basemap tiles are incomplete/)).toBeVisible();
  const loaded = mocks.layer.on.mock.calls.find(
    ([name]) => name === "tileload tileunload",
  )?.[1] as typeof callback;
  act(() => {
    loaded({ tile: image });
  });
  expect(
    screen.queryByText(/Online basemap tiles are incomplete/),
  ).not.toBeInTheDocument();
});
test("revealed panes resize the existing map and disconnect on unmount", () => {
  let callback: (() => void) | undefined;
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(value: () => void) {
        callback = value;
      }
      observe = vi.fn();
      disconnect = disconnect;
    },
  );
  const view = render(
    <OccurrenceDensityMap identityId="identity" grid={grid} />,
  );
  const canvas = screen.getByRole("region");
  callback?.();
  expect(mocks.map.invalidateSize).not.toHaveBeenCalled();
  Object.defineProperties(canvas, {
    clientWidth: { value: 600 },
    clientHeight: { value: 400 },
  });
  callback?.();
  expect(mocks.map.invalidateSize).toHaveBeenCalledWith({ pan: false });
  view.unmount();
  expect(disconnect).toHaveBeenCalledOnce();
});

test("theme changes keep the map and the saved grid layer without network requests", async () => {
  render(<OccurrenceDensityMap identityId="identity" grid={grid} />);
  await waitFor(() => {
    // GBIF here; the shared background adds its own source.
    expect(mocks.map.attributionControl.addAttribution).toHaveBeenCalledTimes(
      1,
    );
    expect(mocks.addBasemap).toHaveBeenCalledTimes(1);
  });
  const fetch = vi.spyOn(globalThis, "fetch");
  window.florabaseAppearance.setAppearance("dark");
  window.florabaseAppearance.setPalette("mineral");
  window.florabaseAppearance.setAppearance("light");
  expect(mocks.createMap).toHaveBeenCalledTimes(1);
  expect(mocks.overlayConstruct).toHaveBeenCalledTimes(1);
  expect(mocks.tileLayer).not.toHaveBeenCalled();
  expect(mocks.map.remove).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockRestore();
});
