import { map as createMap } from "leaflet";
import { afterEach, expect, test, vi } from "vitest";
import {
  carriedViewport,
  carryViewport,
  openCarried,
  trackMap,
} from "./viewport";

const map = (lat: number, lng: number, zoom: number) =>
  createMap(document.createElement("div")).setView([lat, lng], zoom);
const go = (hash: string) => {
  window.history.replaceState(null, "", hash);
};
afterEach(() => {
  go("#/");
});

test("place and zoom apply only at the address the switch led to", () => {
  go("#/geography/origins");
  const untrack = trackMap(map(-31, 24, 4));
  carryViewport("#/geography/native-ranges");
  untrack();
  expect(carriedViewport()).toBeNull();
  go("#/geography/native-ranges");
  expect(carriedViewport()).toMatchObject({ zoom: 4 });
  expect(carriedViewport()?.center[0]).toBeCloseTo(-31, 1);
  expect(carriedViewport()?.center[1]).toBeCloseTo(24, 1);
  // A quarter-step zoom survives a map that snaps to whole steps (jsdom's Leaflet always snaps).
  const next = createMap(document.createElement("div"));
  const setView = vi.spyOn(next, "setView").mockImplementation(() => {
    expect(next.options.zoomSnap).toBe(0);
    return next;
  });
  carryViewport("#/geography/native-ranges");
  expect(openCarried(next)).toBe(true);
  expect(setView).toHaveBeenCalledWith(expect.anything(), 4, {
    animate: false,
  });
  expect(next.options.zoomSnap).toBe(1);
  go("#/geography/native-ranges?mode=species");
  expect(openCarried(next)).toBe(false);
  expect(carriedViewport()).toBeNull();
});

test("going anywhere else ends the hand-over", () => {
  const untrack = trackMap(map(1, 2, 3));
  carryViewport("#/geography/origins");
  untrack();
  for (const hash of ["#/geography/origins", "#/today"]) {
    go(hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }
  go("#/geography/origins");
  expect(carriedViewport()).toBeNull();
});

test("a page without a map passes on the place it received", () => {
  const untrack = trackMap(map(1, 2, 3));
  carryViewport("#/geography/species-distribution");
  untrack();
  go("#/geography/species-distribution");
  carryViewport("#/geography/origins");
  go("#/geography/origins");
  expect(carriedViewport()).toMatchObject({ center: [1, 2], zoom: 3 });
});
