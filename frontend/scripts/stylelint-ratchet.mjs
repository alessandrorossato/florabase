#!/usr/bin/env node
/**
 * Stylelint ratchet.
 *
 * Runs stylelint over the non-token stylesheets and compares the violation
 * counts with `frontend/stylelint-baseline.json`. Any new file, rule or
 * increased count fails; any decreased count also fails so the baseline stays
 * tight. Pass `--update` to rewrite the baseline after fixing violations.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import stylelint from "stylelint";

import {
  countsFromResults,
  ratchetProblems,
} from "./stylelint-ratchet-lib.mjs";

const frontendRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const baselinePath = path.join(frontendRoot, "stylelint-baseline.json");
const update = process.argv.includes("--update");

function readBaseline() {
  try {
    const parsed = JSON.parse(readFileSync(baselinePath, "utf8"));
    if (parsed?.version !== 1 || typeof parsed.counts !== "object") {
      throw new Error("unexpected baseline shape");
    }
    return parsed.counts;
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }
}

const result = await stylelint.lint({
  cwd: frontendRoot,
  files: ["src/**/*.css"],
  formatter: "json",
  configFile: path.join(frontendRoot, "stylelint.config.mjs"),
});

const current = countsFromResults(result.results, frontendRoot);

let total = 0;
for (const rules of Object.values(current)) {
  for (const count of Object.values(rules)) total += count;
}

if (update) {
  writeFileSync(
    baselinePath,
    `${JSON.stringify({ version: 1, counts: current }, null, 2)}\n`,
  );
  console.log(
    `stylelint ratchet baseline written: ${String(total)} violations in ${String(
      Object.keys(current).length,
    )} files.`,
  );
  process.exit(0);
}

const baseline = readBaseline();
const problems = ratchetProblems(baseline, current);
if (problems) {
  console.error(problems);
  console.error(
    `\nstylelint ratchet: ${String(total)} current violations. Run \`pnpm lint:css --update\` only after fixing or intentionally accepting them.`,
  );
  process.exit(1);
}

console.log(
  `stylelint ratchet: ${String(total)} baselined violations, no new ones.`,
);
