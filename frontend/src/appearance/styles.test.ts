import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const tokens = readFileSync("src/styles/tokens.css", "utf8");
const allCss = walkCssFiles("src")
  .filter((file) => file.split(path.sep).join("/") !== "src/styles/tokens.css")
  .map((file) => readFileSync(file, "utf8"))
  .join("\n");
const index = readFileSync("index.html", "utf8");

test("every palette has two complete semantic sets without changing geometry or type", () => {
  const roles = [
    "background",
    "surface",
    "surface-subtle",
    "surface-hover",
    "text",
    "text-muted",
    "border",
    "border-strong",
    "primary",
    "primary-hover",
    "primary-subtle",
    "on-primary",
    "success",
    "warning",
    "warning-text",
    "danger",
    "danger-subtle",
    "warning-subtle",
    "info",
    "focus-ring",
    "overlay-backdrop",
    "elevation-overlay",
  ];
  for (const palette of ["herbarium", "mineral", "field-ledger"]) {
    for (const appearance of ["light", "dark"]) {
      const selector = `:root[data-palette="${palette}"][data-appearance="${appearance}"]`;
      const start = tokens.indexOf(selector);
      expect(start).toBeGreaterThan(-1);
      const block = tokens.slice(start).split("}")[0];
      for (const role of roles) expect(block).toContain(`--${role}:`);
      expect(block).toContain(`color-scheme: ${appearance}`);
      expect(block).not.toMatch(/--(?:space|type|font|control-height|radius)-/);
    }
  }
  expect(tokens).toContain("--color-ink: var(--text)");
  expect(tokens).toContain("--accent-strong: var(--primary)");
});

test("blocking bootstrap precedes application code; the public asset remains a classic same-origin script", () => {
  expect(index.indexOf('<script src="/appearance.js"></script>')).toBeLessThan(
    index.indexOf('type="module"'),
  );
  expect(readFileSync("public/appearance.js", "utf8")).not.toMatch(
    /fetch\(|XMLHttpRequest|document\.write|innerHTML/,
  );
});

test("screen palettes cannot change paper, QR geometry, original images or provider density colors", () => {
  const print = tokens.slice(
    tokens.indexOf("@media print"),
    tokens.indexOf("@media (forced-colors"),
  );
  expect(print).toContain("color-scheme: light !important");
  expect(print).toContain("--background: #ffffff");
  expect(print).toContain("--text: #000000");
  const labels = readFileSync("src/labels/labels.css", "utf8");
  const qr = readFileSync("src/labels/LabelQr.tsx", "utf8");
  expect(labels).toContain("background: white");
  expect(qr).toContain('fill="black"');
  expect(qr).toContain('fill="white"');
  // Density classes follow light/dark appearance only; no screen palette restyles them.
  expect(print).toContain("--occurrence-density-5: #000000");
  for (const block of tokens.match(
    /:root\[data-palette="[^"]+"\][^{]*\{[^}]*\}/g,
  ) ?? [])
    expect(block).not.toContain("--occurrence-density");
  expect(allCss).not.toMatch(/occurrence-density[^{]*\{[^}]*#[0-9a-f]{3,6}/i);
  expect(allCss).not.toMatch(/filter:\s*(?:invert|hue-rotate)/);
});

function contrast(first: string, second: string) {
  function luminance(color: string) {
    return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const v = Number.parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) / 255;
      return (
        sum + weight * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      );
    }, 0);
  }
  const values = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (values[1] + 0.05) / (values[0] + 0.05);
}

test("every palette light and dark set meets the approved shared text, state and boundary contrast pairs", () => {
  for (const palette of ["herbarium", "mineral", "field-ledger"]) {
    for (const mode of ["light", "dark"]) {
      const selector = `:root[data-palette="${palette}"][data-appearance="${mode}"]`;
      const block = tokens.slice(tokens.indexOf(selector)).split("}")[0];
      const colors = Object.fromEntries(
        [...block.matchAll(/--([a-z-]+): (#[0-9a-f]{6});/g)].map((m) => [
          m[1],
          m[2],
        ]),
      );
      const surfaces = [
        "background",
        "surface",
        "surface-subtle",
        "surface-hover",
        "primary-subtle",
      ];
      for (const surface of surfaces) {
        for (const text of [
          "text",
          "text-muted",
          "primary",
          "info",
          "success",
          "warning-text",
          "danger",
        ]) {
          expect(
            contrast(colors[text], colors[surface]),
            `${palette} ${mode} ${text}/${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        for (const cue of ["border-strong", "focus-ring", "warning"]) {
          expect(
            contrast(colors[cue], colors[surface]),
            `${palette} ${mode} ${cue}/${surface}`,
          ).toBeGreaterThanOrEqual(3);
        }
      }
      for (const primary of ["primary", "primary-hover"])
        expect(
          contrast(colors["on-primary"], colors[primary]),
        ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(colors.danger, colors["danger-subtle"]),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(colors["warning-text"], colors["warning-subtle"]),
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
});

function block(selector: string) {
  const start = tokens.indexOf(selector);
  expect(start, selector).toBeGreaterThan(-1);
  return tokens.slice(start).split("}")[0];
}

test("new system tokens default to UI Foundation geometry; the shared palette system overrides it", () => {
  const root = block(":root {");
  for (const declaration of [
    "--font-data: var(--font-ui);",
    "--control-height: 2.75rem;",
    "--control-height-touch: 2.75rem;",
    "--control-height-compact: 2.5rem;",
    "--focus-ring-width: 3px;",
    "--focus-ring-offset: 3px;",
    "--tracking-heading: normal;",
    "--radius-small: 6px;",
    '--font-ui: "Source Sans 3 Variable", system-ui, sans-serif;',
  ])
    expect(root).toContain(declaration);
});

test("Field Ledger is the one shared system for every palette: type, data font, radii, focus and pointer-aware controls", () => {
  const system = block(":root[data-palette],");
  expect(system).toContain('--font-ui: "Instrument Sans Variable"');
  expect(system).toContain('--font-botanical: "Newsreader Variable"');
  expect(system).toContain('--font-data: "IBM Plex Mono"');
  expect(system).toContain(
    "--type-metric: 500 1.75rem/1.1429 var(--font-data);",
  );
  expect(system).toContain("--control-height: 2.5rem;");
  expect(system).toContain("--control-height-compact: var(--control-height);");
  expect(system).toContain("--focus-ring-offset: 2px;");
  for (const role of [
    "display",
    "h1",
    "h2",
    "h3",
    "body",
    "strong",
    "small",
    "label",
    "eyebrow",
  ])
    expect(system).toContain(`--type-${role}:`);
  const touch = tokens.slice(
    tokens.indexOf("@media (max-width: 48rem), (any-pointer: coarse)"),
  );
  expect(touch.split("}")[0]).toContain(
    "--control-height: var(--control-height-touch);",
  );
  for (const [palette, mode] of [
    "field-ledger",
    "herbarium",
    "mineral",
  ].flatMap((name) => [
    [name, "light"],
    [name, "dark"],
  ])) {
    const colors = block(
      `:root[data-palette="${palette}"][data-appearance="${mode}"]`,
    );
    for (const role of [
      "rail-background",
      "rail-text",
      "rail-active",
      "lineage",
      "lineage-subtle",
    ])
      expect(colors).toContain(`--${role}:`);
    const pick = (role: string) =>
      new RegExp(`--${role}: (#[0-9a-f]{6});`).exec(colors)?.[1] ?? "";
    expect(
      contrast(pick("rail-text"), pick("rail-background")),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(pick("rail-text-muted"), pick("rail-background")),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(pick("rail-active"), pick("rail-background")),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(pick("lineage"), pick("lineage-subtle")),
    ).toBeGreaterThanOrEqual(4.5);
    expect(contrast(pick("lineage"), pick("surface"))).toBeGreaterThanOrEqual(
      4.5,
    );
  }
  // Print and forced colours are declared after Field Ledger, so they still win.
  expect(tokens.indexOf("@media print")).toBeGreaterThan(
    tokens.indexOf(
      ':root[data-palette="field-ledger"][data-appearance="dark"]',
    ),
  );
});

test("Field Ledger fonts are bundled same-origin with shipped OFL licences", () => {
  const main = readFileSync("src/main.tsx", "utf8");
  for (const entry of [
    "@fontsource-variable/instrument-sans/wght.css",
    "@fontsource-variable/newsreader/opsz-italic.css",
    "@fontsource/ibm-plex-mono/400.css",
  ])
    expect(main).toContain(`import "${entry}";`);
  for (const licence of ["instrument-sans", "newsreader", "ibm-plex-mono"]) {
    const path = `public/licenses/${licence}.txt`;
    expect(existsSync(path), path).toBe(true);
    expect(readFileSync(path, "utf8")).toContain(
      "SIL OPEN FONT LICENSE Version 1.1",
    );
  }
  expect(tokens + allCss + index).not.toMatch(
    /fonts\.(?:googleapis|gstatic)\.com|@import\s+url\(\s*["']?https?:/,
  );
});

test("directory CSS releases 200%-zoom and mobile scroll clamps while wrapping filter chips and aligning identity tabs", () => {
  const workspaceCss = readFileSync(
    "src/styles/directory-workspace.css",
    "utf8",
  );
  const systemCss = readFileSync("src/styles/directory-system.css", "utf8");
  const identityCss = readFileSync(
    "src/botanical-identities/botanical-identities.css",
    "utf8",
  );

  // F-01 & F-03: mobile and short zoomed viewports release directory container clamps cleanly
  const responsiveReleaseMatch = workspaceCss.match(
    /@media\s*\(max-width:\s*48rem\),\s*\(max-height:\s*30rem\)\s*\{[\s\S]*?\n\s{0,2}\}/g,
  );
  expect(responsiveReleaseMatch).not.toBeNull();
  const responsiveRule = (responsiveReleaseMatch ?? []).join("\n");
  expect(responsiveRule).toContain("block-size: auto;");
  expect(responsiveRule).toContain("max-block-size: none;");
  expect(responsiveRule).toContain("overflow: visible;");
  expect(responsiveRule).toContain(
    ".ui-directory-workspace:not(.is-detail-view)",
  );
  expect(responsiveRule).toContain(".seed-master");
  expect(responsiveRule).toContain(".harvest-directory-results");
  expect(workspaceCss).toMatch(
    /@media\s*\(max-width:\s*48rem\)\s*and\s*\(max-height:\s*30rem\)\s*\{[\s\S]*grid-template-rows:\s*auto;/,
  );

  // F-03: mobile bottom-bar viewports let directories flow without 50dvh clipping or overlap
  expect(workspaceCss).not.toContain("max-block-size: 50dvh");
  expect(workspaceCss).toMatch(
    /@media\s*\(max-width:\s*48rem\)\s*\{[\s\S]*padding-block-end:\s*calc\(6rem \+ env\(safe-area-inset-bottom\)\);/,
  );
  expect(systemCss).toContain("@media (max-width: 48rem), (max-height: 30rem)");

  // F-04: narrow-screen filter summary chips wrap onto a full-width row without horizontal clipping
  expect(systemCss).toMatch(
    /@media\s*\(max-width:\s*40rem\)\s*\{[\s\S]*\.directory-filter-summary[\s\S]*flex:\s*1 1 100%;[\s\S]*flex-wrap:\s*wrap;[\s\S]*max-block-size:\s*none;[\s\S]*overflow:\s*visible;/,
  );

  // F-05: botanical identity detail tabs reset negative horizontal margins on narrow viewports
  expect(identityCss).toMatch(
    /@media\s*\(max-width:\s*40rem\)\s*\{[\s\S]*\.identity-reference-page\s+\.identity-detail-tabs\s*\{[\s\S]*margin-inline:\s*0;/,
  );
});

test("mobile directory shells align rows to top and summaryless composed rows avoid action overlap", () => {
  const workspaceCss = readFileSync(
    "src/styles/directory-workspace.css",
    "utf8",
  );
  const systemCss = readFileSync("src/styles/directory-system.css", "utf8");
  const cuttingsCss = readFileSync(
    "src/ui-pages/Cuttings/cuttings-directory.css",
    "utf8",
  );

  // Short mobile directories must not stretch row 1 (.wb-sidebar) to fill 100dvh above search
  expect(workspaceCss).toMatch(
    /@media\s*\(max-width:\s*48rem\)\s*\{\s*\.application-shell:has\(\.ui-directory-records\),\s*\.application-shell:has\(\.harvest-directory\)\s*\{[\s\S]*grid-template-rows:\s*auto;[\s\S]*align-content:\s*start;/,
  );

  // Only composed rows that reserve trailing space in .ui-record-summary pull actions up
  expect(systemCss).toContain(
    "> .ui-directory-row--composed:has(.ui-record-summary)",
  );
  expect(systemCss).not.toMatch(
    /> \.ui-directory-row--composed\s*\n\s*> \.ui-directory-record-actions/,
  );

  // Cuttings keeps .ui-record-secondary stacked in .ui-record-identity and zero action pull-up on mobile
  const cuttingsMobileIndex = cuttingsCss.indexOf("@media (max-width: 48rem)");
  expect(cuttingsMobileIndex).toBeGreaterThan(-1);
  const cuttingsMobile = cuttingsCss.slice(cuttingsMobileIndex);
  expect(cuttingsMobile).not.toContain("grid-column: 2;");
  expect(cuttingsMobile).toContain("margin-block-start: 0;");
});

test("directory sort select aligns vertically with sibling toolbar controls at desktop and phone widths (UX-SORT-001)", () => {
  const normalizationCss = readFileSync("src/styles/normalization.css", "utf8");
  const systemCss = readFileSync("src/styles/directory-system.css", "utf8");

  expect(normalizationCss).toMatch(
    /\.directory-tools\s+\.directory-sort\s*\{[^}]*flex:\s*0 1 auto;[^}]*margin:\s*0;/,
  );
  expect(normalizationCss).toMatch(
    /\.directory-tools\s+\.directory-sort\s+select\s*\{[^}]*height:\s*var\(--control-height\);[^}]*font:\s*var\(--type-body\);[^}]*border:\s*1px solid var\(--border-strong\);[^}]*border-radius:\s*var\(--radius-small\);/,
  );
  expect(systemCss).toMatch(
    /\.app-content\s+\.directory-tools\s*>\s*\.directory-sort\s*\{[^}]*margin-block:\s*0;/,
  );
  expect(systemCss).toMatch(
    /@media\s*\(max-width:\s*40rem\)\s*\{[\s\S]*?\.page-header--directory\s+\.directory-sort\s*\{[^}]*flex:\s*0 1 auto;[^}]*margin:\s*0;/,
  );
  expect(systemCss).not.toMatch(
    /\.page-header--directory\s+\.directory-sort\s*\{[^}]*flex:\s*1 1 100%;/,
  );
});

function walkCssFiles(rootDir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) results.push(...walkCssFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".css")) results.push(full);
  }
  return results;
}

test("shipped CSS contains no legacy Georgia declarations or clamp(3rem, 10vw, 5.5rem) h1 rule", () => {
  const cssFiles = walkCssFiles("src");
  expect(cssFiles.length).toBeGreaterThan(0);
  for (const file of cssFiles) {
    const content = readFileSync(file, "utf8");
    expect(content, `${file} must not declare the legacy h1 clamp`).not.toMatch(
      /clamp\(\s*3rem\s*,\s*10vw\s*,\s*5\.5rem\s*\)/,
    );
    if (file === path.join("src", "styles", "tokens.css")) {
      const nonBotanicalLines = content
        .split("\n")
        .filter((line) => !line.includes("--font-botanical:"))
        .join("\n");
      expect(
        nonBotanicalLines,
        `${file} may only mention Georgia inside --font-botanical`,
      ).not.toMatch(/\bGeorgia\b/);
    } else {
      expect(content, `${file} must not hardcode Georgia`).not.toMatch(
        /\bGeorgia\b/,
      );
    }
  }
});

test("task dialog legends use the field-label style and h3 stays smaller than dialog title h2", () => {
  const normalizationCss = readFileSync("src/styles/normalization.css", "utf8");
  expect(normalizationCss).toMatch(
    /\.task-dialog\s+h3\s*\{[^}]*font:\s*var\(--type-h3\);/,
  );
  expect(normalizationCss).toMatch(
    /\.task-dialog\s+h4,\s*\.task-dialog\s+legend\s*\{[^}]*font:\s*var\(--type-strong\);/,
  );
  expect(normalizationCss).not.toMatch(
    /\.task-dialog\s+:is\(h3,\s*h4\),\s*\.task-dialog\s+legend\s*\{[^}]*--type-h2/,
  );
});

function compactWidthBlocks(css: string) {
  const blocks: string[] = [];
  const media = /@media\s*\(max-width:\s*48rem\)\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = media.exec(css))) {
    let depth = 1;
    let index = match.index + match[0].length;
    const start = index;
    while (index < css.length && depth > 0) {
      if (css[index] === "{") depth++;
      else if (css[index] === "}") depth--;
      index++;
    }
    blocks.push(css.slice(start, index - 1));
  }
  return blocks.join("\n");
}

test("compact-width guardrails keep the named controls at the 44px touch target", () => {
  const files: [string, string[]][] = [
    [
      "src/shell/server-error.css",
      [".error-reference button", ".server-error-notice__dismiss"],
    ],
    [
      "src/components/detail/detail-redesign.css",
      [".activity-chip", ".record-tabs__tab"],
    ],
    [
      "src/taxonomy/explorer.css",
      [
        ".taxonomy-tree-tools button",
        "button.taxon-subset",
        ".taxonomy-classification button",
        ".taxonomy-identity-link",
      ],
    ],
    ["src/taxonomy/tree-explorer.css", [".tree-focus-note button"]],
    [
      "src/shell/demo/demo.css",
      [
        ".demo-banner__actions button",
        ".demo-banner__actions a",
        ".demo-readonly-notice button",
      ],
    ],
    [
      "src/shell/tour/tour.css",
      [
        ".tour-card__close",
        ".tour-card__footer button",
        ".tour-card__footer a",
      ],
    ],
  ];
  for (const [file, selectors] of files) {
    const phone = compactWidthBlocks(readFileSync(file, "utf8"));
    expect(phone, `${file} needs a <=48rem touch-target block`).toMatch(
      /min-height:\s*var\(--control-height-touch\)/,
    );
    for (const selector of selectors)
      expect(phone, `${file} must raise ${selector}`).toContain(selector);
  }
});

test("every disabled form control keeps an inactive background", () => {
  const utilities = readFileSync("src/styles/utilities.css", "utf8");
  const rule =
    /:is\(\s*button:not\([^)]*\),\s*input,\s*select,\s*textarea\s*\):disabled\s*\{([^}]*)\}/.exec(
      utilities,
    );
  expect(rule?.[1]).toContain("background: var(--surface-subtle)");
});

test("the taxonomy review panel keeps the workspace height so it can scroll (TAXONOMY-006)", () => {
  // The workspace clips its overflow: a panel that grew to its content would lose its end.
  // jsdom has no layout, so this guards the rule; the scroll itself is checked in a browser.
  const css = readFileSync("src/taxonomy/explorer.css", "utf8");
  const rule = css
    .slice(css.indexOf(".taxonomy-screen .taxonomy-workspace {"))
    .split("}")[0];
  expect(rule).toContain("overflow: clip");
  expect(rule).toContain("align-items: stretch");
});

test("a map frame leaves its full-screen position to the shared overlay", () => {
  // maps.css is in a later layer than fullscreen.css, so an unconditional rule would win.
  const maps = readFileSync("src/maps/maps.css", "utf8");
  expect(maps).toContain(".map-frame:not(.is-fullscreen) {");
  expect(maps).not.toMatch(/^\s*\.map-frame \{/m);
});

test("the record lineage chain and the Explore lineage share no class name", () => {
  // Both sheets stay loaded once visited, so a shared name restyles the other page.
  const classes = (file: string) =>
    new Set(readFileSync(file, "utf8").match(/\.lineage-[\w-]+/g));
  const explore = classes("src/lineage/identity-lineage.css");
  const record = classes("src/components/detail/detail-redesign.css");
  expect(record.size).toBeGreaterThan(0);
  expect([...record].filter((name) => explore.has(name))).toEqual([]);
});

test("links and labels drawn as buttons use button-link, the class that has a style", () => {
  const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx") && !file.endsWith(".test.tsx"))
    .map((file) => path.join("src", file));
  expect(sources.length).toBeGreaterThan(0);
  const unstyled = sources.filter((file) =>
    [
      ...readFileSync(file, "utf8").matchAll(
        /(?:<(\w+)\b)|["`]button button--/g,
      ),
    ].some(
      (match, index, all) =>
        !match[1] && ["a", "label"].includes(all[index - 1]?.[1] ?? ""),
    ),
  );
  expect(unstyled).toEqual([]);
});
