import { expect, test } from "vitest";

import {
  isScanSessionRoute,
  scanQuickActions,
  scanTarget,
} from "./scanActions";

const id = "0190d2a8-0000-7000-8000-000000000002";
const inv = "0190d2a8-0000-7000-8000-000000000007";

test("quick actions per scanned record kind", () => {
  expect(scanQuickActions(`#/plants/${id}`).map((a) => a.label)).toEqual([
    "Add Journal entry",
    "Print label",
  ]);
  expect(scanQuickActions(`#/plant-groups/${id}`).map((a) => a.label)).toEqual([
    "Add Journal entry",
    "Print label",
  ]);
  expect(scanQuickActions(`#/seeds/${id}`).map((a) => a.label)).toEqual([
    "Print label",
  ]);
  expect(scanQuickActions(`#/harvests/${id}?inventory=${inv}`)).toEqual([]);
});

test("scan targets name the record kind and its read endpoint", () => {
  expect(scanTarget(`#/plants/${id}`)).toMatchObject({
    noun: "Plant",
    apiPath: `/api/v1/plants/${id}`,
  });
  expect(scanTarget(`#/seeds/${id}`)).toMatchObject({
    kind: "seed-lot",
    apiPath: `/api/v1/seed-lots/${id}`,
  });
  expect(scanTarget(`#/harvests/${id}?inventory=${inv}`)).toMatchObject({
    kind: "stored-material",
    recordId: inv,
    harvestId: id,
    apiPath: `/api/v1/harvests/${id}`,
  });
  expect(scanTarget(`#/sowings/${id}`)).toBeNull();
  expect(scanTarget(`#/plants/${id}?tab=events`)).toBeNull();
});

test("a bench session stays on record pages and the label composer", () => {
  expect(isScanSessionRoute(`#/plants/${id}?tab=events&entry=new`)).toBe(true);
  expect(isScanSessionRoute("#/labels?kind=plant")).toBe(true);
  expect(isScanSessionRoute("#/dashboard")).toBe(false);
  expect(isScanSessionRoute("#/plantsx")).toBe(false);
});
