# I18N-001 handoff

> Summary: Writer handoff for I18N-001 (frontend message catalogs, ICU plurals, formatting helpers, lint guard and catalog check): what changed, evidence, deviations, risks and pending operator steps.

Writer: `claude-i18n-001`. Branch `feat/i18n-001`, built on `origin/feat/acquisition-001` at
`4123c5e` (batch 16c, not yet on `main`). Design: [design.md](design.md) (Phase 1, approved with
rulings on 04/12/2026). Decision: [ADR 0015](../../decisions/0015-frontend-i18n.md). Developer
guide: [develop/i18n.md](../../develop/i18n.md).

## What changed

- `frontend/src/i18n/`: `core.ts` (`defineCatalog`, `getT`, `t.rich`, app-wide `createIntl`),
  `I18nProvider.tsx`, `AppRoot.tsx` (used by every production root in `main.tsx`; the static
  native-chunk failure fallback stays outside it so it renders even if i18n setup failed),
  `locale.ts`, `format.ts`, `catalogCheck.ts`, `catalogs/<area>.ts` and `locales/en/<area>.json`
  (45 areas, about 5,700 messages), `locales/test/fixture.json` (wrapper tests only).
- `frontend/vite.config.ts`: `florabase-i18n-catalogs` plugin (build-time ICU compile; plain text
  ships as strings) and the alias to the parser-free `@formatjs/icu-messageformat-parser` build.
  `tsconfig.app.json`: `resolveJsonModule`.
- Extraction commits per area (shell, cuttings, components, plants, seed-lots, sowings, harvests,
  crosses, acquisitions, identifications, collection, events, schedule, history, timeline,
  taxonomy, lineage, geography, geographic-places, maps, native-ranges, occurrence-map,
  species-distribution, provenance-map, media, photos, botanical-identities, botanical-profiles,
  suppliers, orders, provenance-sites, locations, import-export, labels, bulk, saved-views,
  quick-add, settings, auth, mobile, pwa, appearance, propagation, workspaces, move), then a
  second pass for JSX passed through props, ICU plurals, manual nested templates, formatting, and
  the lint rule last.
- 60 non-test `.ts` helper modules carry extracted copy (API error texts, labels maps, summaries);
  the lint rule only covers JSX, so these rely on review.
- `frontend/eslint-rules/no-literal-ui-string.js` (+ RuleTester test, run by Vitest) and the
  `florabase/no-literal-ui-string` block in `eslint.config.js`.
- Docs: ADR 0015, `docs/develop/i18n.md` (linked from `ui-contract.md` and the develop index),
  `I18N-001` in `docs/features.json` after `UX-TODAY-001` and in `docs/release/scope-v1.json`
  (`best-effort`), progress milestone, `THIRD-PARTY-NOTICES.md`, `frontend/src/i18n/` in
  `scripts/verification-impact.json` product frontend prefixes.

## Evidence (cloud container, Node 24.22.3, pnpm 11.19.0)

- `tsc -b`, `eslint . --max-warnings 0`, `prettier --check .`: green.
- Whole frontend Vitest suite: base `4123c5e` 1,664/1,664 passed; branch all passed with the
  same set plus the new i18n tests (`AppRoot`, `core`, `format`, `catalogs`, ESLint rule). **No
  existing test file was modified.**
- ESLint on a new `src/plants/Hello.tsx` returning `<p>Hello</p>`:
  `2:13 error User-visible text must come from a message catalog … florabase/no-literal-ui-string`.
- Catalog check: unit test with a missing, an unused and a dynamic key; the real tree reports none.
- `npm licence check passed (328 packages, 0 forbidden)`.
- Bundle (`vite build`, gzip): entry `index` 92.04 → 105.10 kB (+13.06, under the 15 kB budget:
  react-intl runtime about 6.7 kB plus the shell and shared component catalogs). Total JavaScript
  613.7 → 720.6 kB, mostly message keys now present in code and catalog, in lazy chunks
  (PlantScreen 26.98 → 26.10 kB, SeedLotScreen 13.81 → 13.51 kB, BotanicalIdentityScreen
  31.06 → about 32.4 kB; catalogs are separate shared chunks per area).

## Deviations from the brief and the Phase 1 design (for the reviewer)

1. **Module-scope `getT` instead of a `useT` hook.** Extraction uses `const t = getT(catalog)` per
   module, which works in components, helpers and module-level label maps without restructuring
   components. A later language change reloads the app (ADR 0015 §4). The provider is still
   mounted and tested.
2. **Local ESLint rule instead of `eslint-plugin-formatjs`.** The plugin reports `{" "}`,
   punctuation and symbols and has no allowlist (ruling 5 allowed this fallback). The plugin
   dependency was removed again.
3. **Keys are `<surface>.<slug>`** within an area catalog, where the surface is the module name
   and the slug is derived from the English text (`plantScreen.saveChanges`), not hand-named
   semantic paths like `plants.overview.locationLabel`. They are stable identifiers and never the
   sentence itself, but some read like the text. After the review, keys that only differed by a
   numeric suffix (`plants2`) were renamed: ICU plurals end in `Count`, the bare form of a label
   that also exists with a value or punctuation ends in `Plain`, case variants end in `Lowercase`
   or `Capitalized`, and the rest carry the placeholder names or more words of the text. Digits
   that are part of the text (`next7Days`, `ccBy30`) stay.
4. **Partial dates:** `formatPartialDate` unifies four copies; `month ?? 1` and `day ?? 1` now
   apply in all of them, which only differs for invalid data (a month/day precision without the
   part). Year padding is kept per caller (`padYear`).
5. **Fragmented messages** remain where copy wraps non-inline elements or values that are not
   strings or numbers; ICU merges there are follow-up work for the translations feature.

## Review round 1 (CHANGES REQUIRED on 35e835f)

- F2: the lint rule now descends into template-literal expressions, includes `help`, and checks
  object-literal properties with UI keys; RuleTester cases cover each. No allowlist entries were
  added.
- F1: everything the stronger rule reported was extracted, plus the reviewer's candidate list for
  `.ts` label maps and option lists (schedule, history, bulk care, import/export, labels, record
  sheet, navigation, Cuttings), `name`/`kind` props of `DirectoryTools` and `SpecimenLabel`, the
  `ActivityPageHeader` titles, and frontend-authored wrappers around API errors (`{label} cannot be
  blank.`, `A selected reference {…} no longer exists…`). Backend `msg` text stays as sent.
- Remaining `=== 1 ?` noun ternaries became ICU plurals (sowings key fact, days, records, matching
  records, materials, identity summary counts, lineage counts, taxonomy node label).
- Deliberately left literal:
  - Map attributions with links (`provenance-map/config.ts`, `ProvenanceMap.tsx`,
    `OccurrenceDensityMap.tsx`, `EvidenceTiles.ts`): data-source credits in Leaflet HTML strings.
  - Lookup keys compared with English text: `fieldError("Scientific name")` and siblings in
    `BotanicalIdentityScreen.tsx` (match the extracted field labels), CSS/attribute selectors,
    `Control+K Meta+K /` (`aria-keyshortcuts`), keyboard and plugin names, `Bearer `.
  - `NativeRangesScreen` compact metric labels are now keyed by the translated full label.

## Known residual risks

- Copy in `.ts` helpers and in props the rule does not treat as UI is not lint-guarded.
- A few extracted strings are compared with other extracted strings (breadcrumb label sets,
  "Not recorded" placeholder sets, search text); both sides use the same catalog so behaviour is
  unchanged, but a translation must keep them consistent.
- Codemod-assisted extraction: the reviewer should sample per-area diffs for strings that are
  data rather than copy (keys, codes, CSS). Known cases (SVG paths, keyboard keys, DOMException
  and error class names, Capacitor plugin names, WCVP ranks, API kind codes, CSS values) were put
  back as literals in commit `d4e4243` and `b716d84`.

## Follow-ups (not done here)

- Align the device-locale formatting sites (`"device"` in `format.ts` callers) to the app locale
  (copy/UX decision).
- Typos noticed while extracting: none recorded (no copy was changed).
- `make ui-page` scaffolds still generate placeholder literals; they fail the lint until moved to
  a catalog (documented in `develop/i18n.md`).

## Pending on the operator machine

- Merge `origin/main` once 16c is squash-merged, re-run the gates.
- Independent review by a different thread.
- Fresh canonical FULL: `env -u REUSE FRESH=1 make verify-full AGENT_ID=claude-i18n-001`.
- 1440 and 390 px screenshots of Plant, Seed lot and Settings before and after (UAT instance).
