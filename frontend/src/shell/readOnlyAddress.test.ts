import { expect, it } from "vitest";

import { readOnlyAddress } from "./readOnlyAddress";

it.each([
  ["#/plants?action=create&kind=plant", "#/plants"],
  ["#/schedule?view=calendar&action=create", "#/schedule?view=calendar"],
  ["#/plants/p1?tab=activity&entry=new", "#/plants/p1?tab=activity"],
  ["#/plants/p1/edit", "#/plants/p1"],
  ["#/seeds/s1?tab=edit", "#/seeds/s1"],
  ["#/sowings?action=start&seedLot=s1", "#/seeds/s1"],
  ["#/plants?action=from-sowing&sowing=w1&kind=plant", "#/sowings/w1"],
  ["#/cuttings/new?identity=i1", "#/cuttings"],
  ["#/labels?qr=edit", "#/labels"],
])("reads %s as %s", (form, reading) => {
  expect(readOnlyAddress(form)).toBe(reading);
  expect(readOnlyAddress(reading)).toBeNull();
});

it.each([
  "#/dashboard",
  "#/plants?q=hoya&state=active",
  "#/identities/i1?tab=maps",
  "#/labels?kind=plant&record=p1",
  "",
])("leaves %s alone", (address) => {
  expect(readOnlyAddress(address)).toBeNull();
});
