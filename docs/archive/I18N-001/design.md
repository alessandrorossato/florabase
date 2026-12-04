# I18N-001 Phase 1 design note (batch 16d)

Writer: `claude-i18n-001`. Base surveyed: `origin/feat/acquisition-001` @ `4123c5e` (main after 16c).
Phase 2 starts only from `origin/main` containing 16c (migration 0054); branch `feat/i18n-001`.

## 1. What the frontend looks like today

- 192 non-test `.tsx` + 146 non-test `.ts` files in 45 feature directories under `frontend/src/` (plus `ui-lab`, `ui-pages`, `test`).
- Rough literal count (regex estimate, non-test, excluding `ui-lab`): ~1,100 JSX text nodes, ~590 literal user-visible props (`aria-label`, `title`, `placeholder`, `alt`, `label`, …), ~1,500 more multi-line JSX text lines, plus strings in `.ts` helpers (17 `api.ts`/presentation files build messages such as "Could not … try again."). Order of magnitude: **3,000–4,000 messages**.
- 82 hand-written plural ternaries (`=== 1 ? … : …`).
- Formatting: ~30 real formatting call sites (most of the 84 `Intl`/`toLocale*` hits are `toLocaleLowerCase` for search, out of scope). They are inconsistent: `en-GB` explicit (Dashboard, history, EventFeed, schedule), `undefined` = device locale (Account, MoveHistoryCard, OccurrenceMap, ExternalBotanicalData, NativeReminders, SowingScreen, Cuttings), bare `toLocaleString()`/`toLocaleDateString()` (identity counts, reconciliation, taxonomy, schedule counts, harvest conversions), `Intl.DisplayNames(["en"])` (native ranges), `en-CA` in `mobile/remindersPlan.ts` (machine ISO date, not display: stays).
- **122 test files call `render()` with no wrapper**; there is no shared render helper. So the i18n API must work without a React provider, otherwise every one of those tests would need a wrapper (forbidden by the brief).
- 33 `lazy()` screens in `App.tsx`; `<html lang="en">` hard-coded in `index.html`; no `document.title` writes.

## 2. Library choice: FormatJS `react-intl`, precompiled, behind our own typed wrapper

Measured gzip runtime cost (esbuild, minified, React external, versions current on npm 4/12/2026):

| Option | Runtime gz | ICU plural/select | Typed keys | Works without provider | Lint plugin | Licence |
| --- | --- | --- | --- | --- | --- | --- |
| `i18next` 27.2.10 + `react-i18next` 18.0.3 | 23.2 kB | only with `i18next-icu` → **36.1 kB** (else i18next's own `_one/_other` suffixes) | yes (`CustomTypeOptions`) | yes | third-party (`eslint-plugin-i18next`, ISC) | MIT |
| `@lingui/core`+`@lingui/react` 6.12.0 | 4.5 kB | yes (compiled) | no (needs our own codegen) | `<Trans>` needs `I18nProvider` | none for literals | MIT |
| **`react-intl` 12.2.3 with precompiled AST** (parser aliased to `no-parser`) | **7.8 kB** (15.0 kB with runtime parser) | yes, native ICU | via our wrapper (below) | via our wrapper (below) | **`eslint-plugin-formatjs` 8.5.0** has `no-literal-string-in-jsx` with prop include lists | BSD-3-Clause (`react-intl`, `intl-messageformat`), MIT (`@formatjs/cli`, eslint plugin) |

Recommendation: **react-intl**. Reasons: smallest ICU-native option that keeps the entry bundle well under the 15 kB budget; first-party lint rule for exactly our guard; most widely used ICU implementation (maintained, releases this week). i18next is excluded on size once ICU is required; Lingui's advantage depends on its macros, which need an extra Babel/SWC step in our Vite 8 + plugin-react 6 pipeline and give no typed keys.

**Licence note for Alessandro:** react-intl and intl-messageformat are BSD-3-Clause, not MIT/Apache as the brief lists. BSD-3 is permissive, AGPL-compatible and only asks to keep the notice; `build-notices.mjs` already ships every `node_modules` licence in `THIRD_PARTY_NOTICES.txt`, and I would add a row to `THIRD-PARTY-NOTICES.md`. If BSD-3 is not acceptable, the fallback is i18next without ICU (23 kB, plural suffixes instead of ICU).

Exact pins (Phase 2 rechecks for newer patch releases): `react-intl@12.2.3`, `intl-messageformat@12.2.1` (transitive), dev: `@formatjs/icu-messageformat-parser` (build-time compile, same version react-intl resolves), `eslint-plugin-formatjs@8.5.0`.

### How it is wired (the important part)

- **No global messages map, catalogs travel with their chunk.** Each area has `frontend/src/i18n/locales/en/<area>.json` (flat keys inside the file, e.g. `"overview.locationLabel": "Location"`; full id = `<area>.overview.locationLabel`). The area's code imports its own JSON, so Rollup puts the catalog in the same lazy chunk as the screen. Only `shell`/`common` catalogs live in the entry bundle.
- **Precompile at build time.** A ~40-line Vite plugin in `vite.config.ts` transforms `src/i18n/locales/**/*.json` into ICU ASTs with `@formatjs/icu-messageformat-parser`; the runtime parser is aliased to `no-parser`. Vitest uses the same Vite config, so tests run the same path. Syntax errors in a message fail the build/test, not the browser.
- **Typed keys without codegen.** TypeScript reads the JSON (`resolveJsonModule`), so `const t = useT(plantsEn)` gives `t(key: keyof typeof plantsEn, values?)`; a typo fails `tsc -b`.
- **No provider required.** `frontend/src/i18n/` exports `useT(catalog)`, `<Msg catalog id values>` (rich text: `values={{ link: (chunks) => <a …>{chunks}</a> }}`), and `getT(catalog)` for non-React `.ts` helpers. They read react-intl's `IntlContext` and fall back to one module-level `createIntl({ locale: "en", … })` when no `IntlProvider` is mounted. `main.tsx` mounts an `I18nProvider` so a later language switch re-renders; the 122 unwrapped tests keep working unchanged.
- **One locale source.** `i18n/locale.ts` exports `activeLocale()` (today constant `"en"`, display formats `"en-GB"`); the provider sets `document.documentElement.lang` from it. A later TRANSLATIONS feature adds `locales/<lang>/*.json`, a dynamic-import loader per area and a picker, and nothing else.
- Missing-message handling: in `en` the wrapper passes the catalog AST as the message; `onError` throws in tests/dev for a missing key and logs in production.

## 3. Key scheme

- `<area>.<surface>.<element>[.<variant>]`, camelCase segments, semantic and stable, never the English sentence: `plants.overview.locationLabel`, `seedLots.sowings.emptyState`, `shell.nav.collection`, `common.actions.save`.
- Areas map to source directories (one JSON per directory, small directories merged into `collection`, `explore`, `sourcing`, `settings`, `common`). `common` holds only strings reused verbatim in 3+ areas (Save, Cancel, Delete, Loading…, Retry).
- Plurals and selects are ICU in one message: `"{count, plural, one {# plant} other {# plants}}"`. Enum labels: literal maps `{ alive: "plants.status.alive", … } satisfies Record<PlantStatus, PlantsKey>` so keys stay greppable.
- No string concatenation of translated fragments; embedded components use rich-text tags.

## 4. Extraction plan (Phase 2)

1. `infra` commit: deps + pins, `src/i18n/` (wrapper, provider, `format.ts`, `locale.ts`), Vite compile plugin, `shell`+`common` catalogs, `THIRD-PARTY-NOTICES.md` row, entry bundle size before/after.
2. One commit per area, largest risk first so the reviewer reads it in order: shell/App, components, plants, seed-lots, sowings, harvests (+stored material), crosses, acquisitions, identifications, move, collection/dashboard, events/schedule/history/timeline, explore (taxonomy, lineage, geography, maps, ranges, media, botanical-identities/profiles), sourcing (suppliers, orders, provenance), tools (import-export, labels, bulk, saved-views, quick-add), settings/auth/mobile/pwa/appearance, ui-pages. Each commit green on `tsc -b`, `eslint`, `prettier --check` and that area's Vitest files.
3. `format` commit: route the ~30 formatting sites through `format.ts` (`formatDate`, `formatDateTime`, `formatNumber`, `formatPartialDate`, `displayRegionName`). **Each helper keeps today's locale exactly:** sites that pass `en-GB` get the app locale, sites that pass `undefined` or nothing get an explicit `"device"` option that keeps the device locale. That inconsistency is listed in the handoff as a future copy/UX decision, not fixed here.
4. Guard last (lint + catalog check), then docs/registration.

Rules held throughout: rendered output identical, no test rewritten to keys, no copy edits (typos go to the handoff), no component restructuring, `ui-lab` stays literal.

## 5. Lint rule and catalog check

- ESLint: `formatjs/no-literal-string-in-jsx` on `src/**/*.tsx`, props `aria-label`, `aria-description`, `title`, `alt`, `placeholder`, `label`, `description`, `hint`, `emptyText`, `heading` (final list from the extraction). Ignores: `**/*.test.*`, `src/test/**`, `src/ui-lab/**`. If the plugin rule cannot express the allowlist (strings without letters, units `cm`/`g`/`%`, `·`, `—`, scientific-name markup), I write a small local rule in `frontend/eslint-rules/` with a Vitest `RuleTester` test instead. Demonstration: a fixture `<p>Hello</p>` fails in the rule test.
- Catalog check `frontend/scripts/check-i18n-catalog.mjs` (TypeScript compiler API, already a dev dep): collects every literal key passed to `useT`/`getT`/`<Msg>`, per catalog; fails on unused keys and on dynamic (non-literal) keys outside a `satisfies Record<…>` map. Missing keys are already caught by `tsc`. Wired into `pnpm lint` (so the existing quality stage runs it) with its own unit test on two fixture catalogs (missing + unused).

## 6. Risks

- **Size of the diff** (~3–4k strings over ~300 files): mechanical but long; I estimate several working sessions. Per-area commits keep review tractable; nothing else may touch the frontend meanwhile (CATALOG-001 waits).
- **Strings in `.ts` files** are not caught by a JSX lint rule; I extract them by review and the handoff lists the `.ts` files touched. The guard prevents regressions only in JSX.
- **Tests depending on exact whitespace** in JSX text: moving text into messages can change whitespace collapsing; I keep message text identical to the rendered text and run each area's tests per commit.
- **Entry bundle**: +7.8 kB runtime + shell/common catalogs; expected under the 15 kB gzip budget, measured in the infra commit.
- **Android WebView / PWA**: catalogs are bundled, no network fetch; `Intl.PluralRules` is available in every WebView we support.
- **Licence** BSD-3-Clause (see §2) needs Alessandro's OK.

## 7. Docs and registration (end of Phase 2)

ADR `docs/decisions/0015-frontend-i18n.md` (0013 crosses, 0014 acquisitions are taken; recheck on main), new `docs/develop/i18n.md` linked from `ui-contract.md`, `I18N-001` in `docs/features.json` right after a related UI feature (not at the tail) and in `docs/release/scope-v1.json` (best-effort), `docs/progress.md` milestone, `scripts/verification-impact.json` if it maps frontend paths.

## Decisions requested

1. Library: react-intl (BSD-3-Clause) as above, or i18next without ICU (MIT, 23 kB).
2. Device-locale call sites keep today's behaviour in this feature (recommended), or align everything to `en-GB` now (would change rendered output on non-UK devices).
