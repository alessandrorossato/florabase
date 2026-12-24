# ADR 0015: Frontend message catalogs and i18n guard

Status: accepted (`I18N-001`, batch 16d).

## Context

Every user-visible frontend string was a literal in about 230 React and helper modules. A later
translations feature needs one message API, catalogs split the way the app already lazy-loads
screens, ICU plural and select support, key typos caught by `tsc`, no runtime network fetch (the
app also runs offline as a PWA and inside the Capacitor shell), and a check that stops new
hard-coded strings. This feature adds the infrastructure and the English catalog only: no
translations, no language picker, and the rendered output stays exactly as before.

## Decision

1. **Library: FormatJS `react-intl` 12.2.3** (BSD-3-Clause, with `intl-messageformat`; the
   operator accepted BSD-3 on 04/12/2026). It is the smallest ICU-native option measured in Phase 1
   (7.8 kB gzip with precompiled messages, against 23 kB for i18next and 36 kB for i18next with ICU).
   The pin moved to 13.0.0 on 24/12/2026: the built application is unchanged.
2. **Precompiled catalogs.** `frontend/src/i18n/locales/en/<area>.json` holds flat keys per source
   area. The Vite plugin `florabase-i18n-catalogs` (`frontend/vite.config.ts`) parses each message
   at build time: plain text ships as a string, messages with arguments or tags ship as an ICU AST,
   and the runtime parser is aliased to the parser-free build. A malformed message fails the build
   and the tests. Vitest uses the same plugin.
3. **One catalog module per area** (`frontend/src/i18n/catalogs/<area>.ts`, `defineCatalog`) is
   imported only by that area's code, so catalogs travel in the same lazy chunks as their screens.
   TypeScript reads the JSON (`resolveJsonModule`), so a key typo fails `tsc -b` without codegen.
4. **`getT(catalog)` at module scope.** Each module declares `const t = getT(<area>Catalog)` and
   calls `t("key", values)` or `t.rich("key", { tag: (chunks) => … })`. It works outside React and
   without a provider (so the existing tests that render without a wrapper stay unchanged). Changing
   the language later reloads the app, so module-scope labels are always in the active language.
   `I18nProvider` (`AppRoot`) is still mounted around every production root to expose the same
   formatter to react-intl components and to keep `<html lang>` in step; `AppRoot.test.tsx` asserts
   it for the web and the native roots.
5. **Keys** are `<surface>.<semanticSlug>` inside an area catalog (full id
   `<area>.<surface>.<slug>`); they are never the English sentence. Plurals use ICU plural with
   `{count}` (not `#`), which keeps today's unformatted digits.
6. **Formatting** goes through `frontend/src/i18n/format.ts` (`formatDate`, `formatDateTime`,
   `dateTimeFormat`, `formatNumber`, `regionNames`, `formatPartialDate`). Each call keeps the
   locale it used before: `"app"` (British English) or `"device"` (sites that passed `undefined`).
   Aligning device-locale sites to the app locale is a follow-up copy/UX decision.
7. **Guards.** The local ESLint rule `florabase/no-literal-ui-string`
   (`frontend/eslint-rules/`) fails on JSX text and string literals with letters in JSX children
   and user-visible props, with an allowlist for units, botanical rank markers, product and data
   source names and bare example URLs. `eslint-plugin-formatjs` was evaluated and dropped: it also
   reports punctuation and `{" "}` and has no allowlist. `frontend/src/i18n/catalogs.test.ts`
   fails on missing, unused and non-literal keys. Test files, `src/test`, `src/ui-lab` and the
   development-only `ui-pages` scaffolds are exempt.

## Consequences

- The app looks and reads the same; existing tests pass unchanged.
- The entry bundle grows from 92.04 kB to about 105 kB gzip (react-intl and the shell and shared
  component catalogs); total JavaScript grows by about 107 kB gzip, mostly keys that now appear in
  both code and catalog, spread over lazy chunks.
- The guard covers JSX only. Copy built in plain `.ts` helpers was extracted by the same pass, but
  a new literal there is caught only in review.
- A translations feature adds `locales/<language>/*.json`, a loader per area and a picker; nothing
  in the components changes.
