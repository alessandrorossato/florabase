import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
const mocks = vi.hoisted(() => {
  const map = {
    remove: vi.fn(),
    invalidateSize: vi.fn(),
    createPane: vi.fn(() => ({ style: {} })),
    attributionControl: { addAttribution: vi.fn() },
    setView: vi.fn(),
  };
  map.setView.mockReturnValue(map);
  const layer = { addTo: vi.fn(), remove: vi.fn(), on: vi.fn() };
  layer.addTo.mockReturnValue(layer);
  layer.on.mockReturnValue(layer);
  return {
    map,
    layer,
    createMap: vi.fn(() => map),
    tileLayer: vi.fn(() => layer),
    overlayConstruct: vi.fn(),
    overlayRemove: vi.fn(),
    retry: vi.fn(),
    cancel: vi.fn(),
  };
});
vi.mock("leaflet", () => ({
  map: mocks.createMap,
  tileLayer: mocks.tileLayer,
  polygon: vi.fn(() => mocks.layer),
}));
vi.mock("../native-ranges/geometry", () => ({
  loadGeometry: vi.fn(() => Promise.resolve({ units: {}, regions: {} })),
}));
vi.mock("./EvidenceTiles", () => ({
  WORLD_BOUNDS: "world-bounds",
  EvidenceTiles: class {
    constructor(...args: unknown[]) {
      mocks.overlayConstruct(...args);
    }
    addTo() {
      return this;
    }
    remove = mocks.overlayRemove;
    retryFailed = mocks.retry;
    cancel = mocks.cancel;
  },
}));
import { acquireTestAuth } from "../test/auth";
import { mapRuntimeConfig } from "../provenance-map/config";
import { OccurrenceDensityMap } from "./OccurrenceDensityMap";
afterEach(() => {
  cleanup();
  mapRuntimeConfig.onlineConfigured = false;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
test("cache playback has no online basemap, refresh changes only the overlay", async () => {
  const { capability } = await acquireTestAuth();
  const view = render(
    <OccurrenceDensityMap
      identityId="identity"
      generation="one"
      capability={capability}
    />,
  );
  await waitFor(() => {
    expect(mocks.map.attributionControl.addAttribution).toHaveBeenCalled();
  });
  expect(mocks.tileLayer).not.toHaveBeenCalled();
  expect(mocks.createMap).toHaveBeenCalledTimes(1);
  // PROD-FIX-001: one bounded world, and the wheel scrolls the page.
  expect(mocks.createMap).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      maxBounds: "world-bounds",
      maxBoundsViscosity: 1,
      scrollWheelZoom: false,
    }),
  );
  const url = mocks.overlayConstruct.mock.calls[0][0] as (coords: {
    x: number;
    y: number;
    z: number;
  }) => string;
  expect(url({ x: 1, y: 1, z: 2 })).toContain("generation=one&local_only=true");
  view.rerender(
    <OccurrenceDensityMap
      identityId="identity"
      generation="two"
      localOnly={false}
      capability={capability}
    />,
  );
  expect(mocks.createMap).toHaveBeenCalledTimes(1);
  expect(mocks.map.remove).not.toHaveBeenCalled();
  expect(mocks.overlayRemove).toHaveBeenCalledTimes(1);
});
test("configured basemap is explicitly enabled with independent recoverable errors", async () => {
  mapRuntimeConfig.onlineConfigured = true;
  const { capability } = await acquireTestAuth();
  render(
    <OccurrenceDensityMap
      identityId="identity"
      generation="one"
      capability={capability}
    />,
  );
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
  expect(screen.queryByText(/GBIF tiles unavailable/)).not.toBeInTheDocument();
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
test("revealed panes resize the existing map and disconnect on unmount", async () => {
  const { capability } = await acquireTestAuth();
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
    <OccurrenceDensityMap identityId="identity" capability={capability} />,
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

test("theme changes keep the map, cached evidence, generation and provider layers intact", async () => {
  const { capability } = await acquireTestAuth();
  render(
    <OccurrenceDensityMap
      identityId="identity"
      generation="one"
      capability={capability}
    />,
  );
  await waitFor(() => {
    expect(mocks.map.attributionControl.addAttribution).toHaveBeenCalled();
  });
  const fetch = vi.spyOn(globalThis, "fetch");
  window.florabaseAppearance.setAppearance("dark");
  window.florabaseAppearance.setPalette("mineral");
  window.florabaseAppearance.setAppearance("light");
  expect(mocks.createMap).toHaveBeenCalledTimes(1);
  expect(mocks.overlayConstruct).toHaveBeenCalledTimes(1);
  expect(mocks.tileLayer).not.toHaveBeenCalled();
  expect(mocks.map.remove).not.toHaveBeenCalled();
  expect(mocks.overlayRemove).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockRestore();
});
