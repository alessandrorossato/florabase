import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  applyMapRuntimeConfig,
  resetMapRuntimeConfig,
} from "../provenance-map/config";
import {
  DEFAULT_MAP_STYLE,
  MAP_STYLE_STORAGE_KEY,
  getMapStyle,
  resetMapStyleForTests,
  setMapStyle,
  subscribeMapStyle,
} from "./mapStyle";

beforeEach(() => {
  window.localStorage.clear();
  resetMapRuntimeConfig();
  resetMapStyleForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  resetMapRuntimeConfig();
  resetMapStyleForTests();
});

test("defaults to relief and treats unknown stored values as relief", () => {
  expect(getMapStyle()).toBe(DEFAULT_MAP_STYLE);
  expect(getMapStyle()).toBe("relief");

  window.localStorage.setItem(MAP_STYLE_STORAGE_KEY, "terrain-v9");
  expect(getMapStyle()).toBe("relief");
});

test("persists style in localStorage and notifies every subscriber", () => {
  const first = vi.fn();
  const second = vi.fn();
  const unsub1 = subscribeMapStyle(first);
  const unsub2 = subscribeMapStyle(second);

  setMapStyle("plain");
  expect(getMapStyle()).toBe("plain");
  expect(window.localStorage.getItem(MAP_STYLE_STORAGE_KEY)).toBe("plain");
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);

  setMapStyle("satellite");
  expect(getMapStyle()).toBe("satellite");
  expect(window.localStorage.getItem(MAP_STYLE_STORAGE_KEY)).toBe("satellite");
  expect(first).toHaveBeenCalledTimes(2);
  expect(second).toHaveBeenCalledTimes(2);

  unsub1();
  unsub2();
});

test("keeps the choice for the visit when localStorage is unavailable", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("storage blocked");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("storage blocked");
  });

  expect(getMapStyle()).toBe("relief");
  setMapStyle("plain");
  expect(getMapStyle()).toBe("plain");
  setMapStyle("satellite");
  expect(getMapStyle()).toBe("satellite");
});

test("clamps a remembered satellite choice to relief when mapSatelliteEnabled is false", () => {
  const listener = vi.fn();
  const unsubscribe = subscribeMapStyle(listener);

  setMapStyle("satellite");
  expect(getMapStyle()).toBe("satellite");

  applyMapRuntimeConfig({ mapSatelliteEnabled: false });
  expect(getMapStyle()).toBe("relief");
  // Stored choice is not erased, but effective style stays relief.
  expect(window.localStorage.getItem(MAP_STYLE_STORAGE_KEY)).toBe("satellite");
  expect(listener).toHaveBeenCalled();

  setMapStyle("satellite");
  expect(getMapStyle()).toBe("relief");

  unsubscribe();
});
