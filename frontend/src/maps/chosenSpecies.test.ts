import { afterEach, expect, test } from "vitest";
import { comparedSpecies, forgetComparison, mapHref } from "./chosenSpecies";

afterEach(() => {
  window.history.replaceState(null, "", "#/");
});

test("each map receives the chosen species in its own address", () => {
  expect(mapHref("origins", ["a", "b"])).toBe(
    "#/geography/origins?identity=a&identity=b",
  );
  expect(mapHref("native-ranges", ["a", "b"])).toBe(
    "#/geography/native-ranges?mode=species&identity=a&identity=b",
  );
  expect(mapHref("species-distribution", ["a"])).toBe(
    "#/geography/species-distribution?identity=a",
  );
});

test("Species distribution shows the first species and gives the whole set back", () => {
  window.history.replaceState(
    null,
    "",
    mapHref("species-distribution", ["a", "b"]),
  );
  expect(comparedSpecies("a")).toEqual(["a", "b"]);
  expect(comparedSpecies("b")).toEqual(["a", "b"]);
  // A species from outside the set, or none, does not bring the set back.
  expect(comparedSpecies("c")).toEqual(["c"]);
  expect(comparedSpecies("")).toEqual([]);
  forgetComparison("b");
  expect(comparedSpecies("b")).toEqual(["a", "b"]);
  forgetComparison("c");
  expect(window.location.hash).toBe(
    "#/geography/species-distribution?identity=a",
  );
  expect(comparedSpecies("a")).toEqual(["a"]);
});
