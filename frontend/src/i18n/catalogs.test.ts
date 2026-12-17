import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { collectUsage, compareCatalogs } from "./catalogCheck";

const sourceRoot = path.resolve("src");
const localeRoot = path.join(sourceRoot, "i18n/locales/en");

function sourceFiles() {
  return readdirSync(sourceRoot, { recursive: true, encoding: "utf8" })
    .filter(
      (file) =>
        /\.tsx?$/.test(file) &&
        !/\.test\.tsx?$/.test(file) &&
        !file.endsWith(".d.ts"),
    )
    .map((file) => ({
      fileName: file,
      text: readFileSync(path.join(sourceRoot, file), "utf8"),
    }));
}

function englishCatalogs() {
  return new Map(
    readdirSync(localeRoot)
      .filter((file) => file.endsWith(".json"))
      .map((file) => [
        file.slice(0, -".json".length),
        JSON.parse(readFileSync(path.join(localeRoot, file), "utf8")) as Record<
          string,
          string
        >,
      ]),
  );
}

describe("English message catalogs", () => {
  it("match the keys the code uses: none missing, unused or dynamic", () => {
    const problems = compareCatalogs(
      collectUsage(sourceFiles()),
      englishCatalogs(),
    );
    expect(problems).toEqual({ missing: [], unused: [], dynamic: [] });
  });

  it("each have a catalog module with the same namespace", () => {
    for (const area of englishCatalogs().keys()) {
      const module = readFileSync(
        path.join(sourceRoot, "i18n/catalogs", `${area}.ts`),
        "utf8",
      );
      expect(module).toMatch(
        new RegExp(`defineCatalog\\(\\s*"${area}",\\s*source,?\\s*\\)`),
      );
      expect(module).toContain(`"../locales/en/${area}.json"`);
    }
  });

  it("use 'record' only as a verb, never as a noun (UX-COPY-001)", () => {
    // Narrow allowlist of verb uses; noun uses must name the concrete object or "item"/"row"/"entry".
    const verbLabels = new Set(["Record", "+ Record", "Record choices"]);
    const verbPhrases = [
      /\bRecord\s+(?:a|an|the|harvest|sowing|phenology|germination|disposition|cross|plant|observations?|collection|what|only|material|partial|operator-confirmed|manual|bud)\b/gi,
      /\b(?:to|can|you|and|or|not|entries)\s+record\b/gi,
      /;\s*record\b/gi,
      /\band\s+records\b/gi,
    ];
    const stripPlaceholders = (text: string) =>
      text.replace(/\{[a-zA-Z0-9_]+\}/g, "");

    const offenders: string[] = [];
    for (const [area, messages] of englishCatalogs()) {
      // TODO(SCHEDULE-UX-002): remove schedule.json exclusion once SCHEDULE-UX-002 lands.
      if (area === "schedule") continue;
      for (const [key, value] of Object.entries(messages)) {
        if (verbLabels.has(value.trim())) continue;
        let scrubbed = stripPlaceholders(value);
        for (const pattern of verbPhrases) {
          scrubbed = scrubbed.replace(pattern, "");
        }
        if (/\brecords?\b/i.test(scrubbed)) {
          offenders.push(`${area}.${key}: ${value}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("catalog check", () => {
  const file = {
    fileName: "plants/Example.tsx",
    text: [
      'import { getT } from "../i18n";',
      'import { plantsCatalog } from "../i18n/catalogs/plants";',
      "const t = getT(plantsCatalog);",
      'export const a = t("used");',
      'export const b = t.rich("missing", {});',
      "export const c = (key: string) => t(key as never);",
      'export const d = (on: boolean) => t(on ? "used" : "missing2");',
    ].join("\n"),
  };

  it("reports missing, unused and dynamic keys", () => {
    const problems = compareCatalogs(
      collectUsage([file]),
      new Map([["plants", { used: "Used", unused: "Unused" }]]),
    );
    expect(problems).toEqual({
      missing: ["plants.missing", "plants.missing2"],
      unused: ["plants.unused"],
      dynamic: ["plants/Example.tsx:6"],
    });
  });
});
