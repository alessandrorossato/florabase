import { afterEach, expect, it } from "vitest";

import {
  editorPartFromRoute,
  wcvpReviewFromRoute,
} from "./identityEditorParts";

afterEach(() => {
  window.location.hash = "";
});

it("reads the editor part and the Kew name review from the address", () => {
  window.location.hash =
    "#/identities/id-1?tab=edit&part=native-range&review=wcvp";
  expect(editorPartFromRoute()).toBe("native-range");
  expect(wcvpReviewFromRoute()).toBe(true);
  window.location.hash = "#/identities/id-1?tab=edit&part=native-range";
  expect(wcvpReviewFromRoute()).toBe(false);
});
