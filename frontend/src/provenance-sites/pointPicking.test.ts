import { afterEach, expect, test } from "vitest";
import {
  OFFLINE_ACCURACY_M,
  pickAccuracy,
  readDetailedMap,
  saveDetailedMap,
} from "./pointPicking";

afterEach(() => {
  window.localStorage.clear();
});

test("a point on the built-in map is never claimed closer than the map itself", () => {
  expect(pickAccuracy(38, 9, false)).toBe(OFFLINE_ACCURACY_M);
  // Far out the tap is worse than the map.
  expect(pickAccuracy(38, 2, false)).toBe(310_000);
});

test("on the detailed map the radius follows the zoom", () => {
  expect(pickAccuracy(38, 15, true)).toBe(38);
  expect(pickAccuracy(38, 19, true)).toBe(5);
});

test("the detailed map stays off until it is chosen, then is remembered", () => {
  expect(readDetailedMap()).toBe(false);
  saveDetailedMap(true);
  expect(readDetailedMap()).toBe(true);
  saveDetailedMap(false);
  expect(readDetailedMap()).toBe(false);
});
