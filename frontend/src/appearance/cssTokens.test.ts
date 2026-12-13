import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const SRC_ROOT = "src";
const SOURCE_EXTENSIONS = new Set([".css", ".ts", ".tsx"]);

// Keep any explicit allow-list tiny and commented. Currently no custom property needs an
// allow-list entry because every runtime-set property is detected directly from code.
const EXPLICIT_ALLOWLIST: ReadonlySet<string> = new Set([]);

export interface TokenUsage {
  name: string;
  file: string;
  line: number;
}

function walkSourceFiles(rootDir: string): string[] {
  const results: string[] = [];
  const entries = readdirSync(rootDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(fullPath));
    } else if (
      entry.isFile() &&
      SOURCE_EXTENSIONS.has(path.extname(entry.name))
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

function stripCssComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, (match) =>
    "\n".repeat((match.match(/\n/g) ?? []).length),
  );
}

function lineNumberAt(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function collectCssDeclarations(source: string): Set<string> {
  const cleaned = stripCssComments(source);
  const declared = new Set<string>();
  const declarationPattern = /(?:^|[{;\s])(--[a-zA-Z0-9_-]+)\s*:/gm;
  for (const match of cleaned.matchAll(declarationPattern)) {
    declared.add(match[1]);
  }
  return declared;
}

function collectRuntimeCustomProperties(source: string): Set<string> {
  const runtime = new Set<string>();
  const patterns = [
    /["'](--[a-zA-Z0-9_-]+)["']\s*:/g,
    /\.setProperty\(\s*["'](--[a-zA-Z0-9_-]+)["']\s*,/g,
    /\[\s*["'](--[a-zA-Z0-9_-]+)["']\s*\]\s*=/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      runtime.add(match[1]);
    }
  }
  return runtime;
}

function collectVarUsages(file: string, source: string): TokenUsage[] {
  const scanText = file.endsWith(".css") ? stripCssComments(source) : source;
  const usages: TokenUsage[] = [];
  const varPattern = /\bvar\(\s*(--[a-zA-Z0-9_-]+)/g;
  for (const match of scanText.matchAll(varPattern)) {
    usages.push({
      name: match[1],
      file,
      line: lineNumberAt(scanText, match.index),
    });
  }
  return usages;
}

function isTestSourceFile(file: string): boolean {
  const normalized = file.split(path.sep).join("/");
  return (
    normalized.includes(".test.") ||
    normalized.startsWith("src/test/") ||
    normalized.includes("/test/")
  );
}

function findUndeclaredCustomProperties(
  files: readonly { path: string; content: string }[],
): TokenUsage[] {
  const declared = new Set<string>(EXPLICIT_ALLOWLIST);
  const usages: TokenUsage[] = [];

  for (const file of files) {
    if (file.path.endsWith(".css")) {
      for (const name of collectCssDeclarations(file.content)) {
        declared.add(name);
      }
    } else if (!isTestSourceFile(file.path)) {
      for (const name of collectRuntimeCustomProperties(file.content)) {
        declared.add(name);
      }
    }
    usages.push(...collectVarUsages(file.path, file.content));
  }

  return usages.filter((usage) => !declared.has(usage.name));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.slice(1);
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function mixSrgb(
  firstHex: string,
  firstPercent: number,
  secondHex: string,
): [number, number, number] {
  const [r1, g1, b1] = hexToRgb(firstHex);
  const [r2, g2, b2] = hexToRgb(secondHex);
  const f = firstPercent / 100;
  return [
    Math.round(r1 * f + r2 * (1 - f)),
    Math.round(g1 * f + g2 * (1 - f)),
    Math.round(b1 * f + b2 * (1 - f)),
  ];
}

function luminance([r, g, b]: [number, number, number]): number {
  return [r, g, b].reduce((sum, channel, idx) => {
    const weights = [0.2126, 0.7152, 0.0722];
    const v = channel / 255;
    const linear = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    return sum + weights[idx] * linear;
  }, 0);
}

function contrastRatio(
  first: [number, number, number],
  second: [number, number, number],
): number {
  const [dark, light] = [luminance(first), luminance(second)].sort(
    (a, b) => a - b,
  );
  return (light + 0.05) / (dark + 0.05);
}

function extractHexTokens(block: string): Record<string, string> {
  return Object.fromEntries(
    [...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/gi)].map((match) => [
      match[1],
      match[2].toLowerCase(),
    ]),
  );
}

test("every CSS custom property referenced via var(--...) under frontend/src is declared or set at runtime", () => {
  const filePaths = walkSourceFiles(SRC_ROOT);
  expect(filePaths.length).toBeGreaterThan(100);

  const files = filePaths.map((filePath) => ({
    path: filePath,
    content: readFileSync(filePath, "utf8"),
  }));

  const undeclared = findUndeclaredCustomProperties(files);
  const formatted = undeclared.map(
    (usage) => `${usage.name} (${usage.file}:${String(usage.line)})`,
  );
  expect(formatted).toEqual([]);
});

test("guard scanner catches undeclared tokens including multiline var() and commented declarations while allowing runtime setters", () => {
  const fakeVar = "var(" + "--missing-token, #123456)";
  const multilineVar = "var(\n  " + "--multiline-missing,\n  transparent\n)";
  const runtimeVar = "var(" + "--runtime-width)";
  const commentedOnlyVar = "var(" + "--commented-only)";

  const findings = findUndeclaredCustomProperties([
    {
      path: "src/example/sample.css",
      content: [
        "/* --commented-only: #fff; */",
        ":root { --declared-token: #000; }",
        `.a { color: ${fakeVar}; }`,
        `.b { background: ${multilineVar}; }`,
        `.c { width: ${runtimeVar}; }`,
        `.d { color: ${commentedOnlyVar}; }`,
      ].join("\n"),
    },
    {
      path: "src/example/Sample.tsx",
      content: 'export const x = { style: { "--runtime-width": "10px" } };',
    },
  ]);

  expect(findings.map((item) => item.name)).toEqual([
    "--missing-token",
    "--multiline-missing",
    "--commented-only",
  ]);
});

test("field capture secondary text and derived status tokens meet WCAG 4.5:1 contrast in all dark themes including generic dark", () => {
  const tokens = readFileSync("src/styles/tokens.css", "utf8");
  const fieldCaptureCss = readFileSync(
    "src/field-capture/field-capture.css",
    "utf8",
  );

  expect(fieldCaptureCss).not.toContain("--ink-muted");
  expect(fieldCaptureCss).not.toContain("#5c635f");
  expect(fieldCaptureCss).toContain("color: var(--text-muted);");

  const themeBlocks: [string, string][] = [
    [
      "field-ledger dark",
      tokens
        .slice(
          tokens.indexOf(
            ':root[data-palette="field-ledger"][data-appearance="dark"]',
          ),
        )
        .split("}")[0],
    ],
    [
      "herbarium dark",
      tokens
        .slice(
          tokens.indexOf(
            ':root[data-palette="herbarium"][data-appearance="dark"]',
          ),
        )
        .split("}")[0],
    ],
    [
      "mineral dark",
      tokens
        .slice(
          tokens.indexOf(
            ':root[data-palette="mineral"][data-appearance="dark"]',
          ),
        )
        .split("}")[0],
    ],
    [
      "generic dark",
      tokens
        .slice(tokens.indexOf(":root:not([data-appearance])"))
        .split("}")[0],
    ],
  ];

  for (const [label, block] of themeBlocks) {
    const colors = extractHexTokens(block);
    const muted = hexToRgb(colors["text-muted"]);
    expect(
      contrastRatio(muted, hexToRgb(colors.surface)),
      `${label} --text-muted on --surface`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(muted, hexToRgb(colors.background)),
      `${label} --text-muted on --background`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(muted, hexToRgb(colors["surface-subtle"])),
      `${label} --text-muted on --surface-subtle`,
    ).toBeGreaterThanOrEqual(4.5);

    const successSubtle = mixSrgb(colors.success, 12, colors.surface);
    expect(
      contrastRatio(hexToRgb(colors.success), successSubtle),
      `${label} --success on --success-subtle`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(hexToRgb(colors.danger), hexToRgb(colors["danger-subtle"])),
      `${label} --danger on --danger-subtle`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(
        hexToRgb(colors["warning-text"]),
        hexToRgb(colors["warning-subtle"]),
      ),
      `${label} --warning-text on --warning-subtle`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(hexToRgb(colors["on-primary"]), hexToRgb(colors.primary)),
      `${label} --on-primary on --primary`,
    ).toBeGreaterThanOrEqual(4.5);
  }
});
