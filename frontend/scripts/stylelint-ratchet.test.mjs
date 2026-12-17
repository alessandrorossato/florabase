import { describe, expect, test } from "vitest";

import { literalVarFallbacks } from "../stylelint.config.mjs";
import {
  compareCounts,
  countsFromResults,
  ratchetProblems,
} from "./stylelint-ratchet-lib.mjs";

describe("stylelint ratchet comparison", () => {
  test("equal counts pass", () => {
    expect(
      ratchetProblems(
        { "src/a.css": { "color-no-hex": 2 } },
        { "src/a.css": { "color-no-hex": 2 } },
      ),
    ).toBeNull();
  });

  test("a new file or rule and any increase fail", () => {
    expect(
      compareCounts(
        { "src/a.css": { "color-no-hex": 1 } },
        {
          "src/a.css": { "color-no-hex": 2, "declaration-no-important": 1 },
          "src/b.css": { "color-no-hex": 1 },
        },
      ),
    ).toEqual({
      up: ["src/a.css color-no-hex 1 -> 2"],
      down: [],
      added: [
        "src/a.css declaration-no-important 1",
        "src/b.css color-no-hex 1",
      ],
    });
  });

  test("a decrease fails so the baseline is lowered", () => {
    const baseline = { "src/a.css": { "color-no-hex": 3 } };
    const current = { "src/a.css": { "color-no-hex": 1 } };
    expect(compareCounts(baseline, current)).toEqual({
      up: [],
      down: ["src/a.css color-no-hex 3 -> 1"],
      added: [],
    });
    expect(ratchetProblems(baseline, current)).toContain("lower the baseline");
  });

  test("stylelint warnings are grouped per file and rule", () => {
    expect(
      countsFromResults(
        [
          {
            source: "/repo/src/b.css",
            warnings: [
              { rule: "color-no-hex" },
              { rule: "color-no-hex" },
              { rule: "declaration-no-important" },
            ],
          },
          {
            source: "/repo/src/a.css",
            warnings: [{ rule: "color-no-hex" }],
          },
        ],
        "/repo",
      ),
    ).toEqual({
      "src/a.css": { "color-no-hex": 1 },
      "src/b.css": {
        "color-no-hex": 2,
        "declaration-no-important": 1,
      },
    });
  });
});

describe("literal var fallback detection", () => {
  test("allows a single var fallback", () => {
    expect(literalVarFallbacks("var(--success, var(--primary))")).toEqual([]);
  });

  test("rejects literal lengths, colours and calc expressions", () => {
    expect(literalVarFallbacks("calc(var(--a, 1rem) + 2px)")).toEqual(["1rem"]);
    expect(literalVarFallbacks("color: var(--border, #d4d9cd)")).toEqual([
      "#d4d9cd",
    ]);
    expect(literalVarFallbacks("var(--x, calc(var(--y) + 1px))")).toEqual([
      "calc(var(--y) + 1px)",
    ]);
  });

  test("finds every var in a value", () => {
    expect(
      literalVarFallbacks("var(--a) var(--b, 0px) var(--c, var(--d))"),
    ).toEqual(["0px"]);
  });
});
