# Enrichment review queue — source verification

Base `f53e573ea5d7df49d68de203f9bc5823d79991ed`, reconciled from `7acc4bafa5826feb71636871775d81e33699fc97`. Only `docs/progress.md` overlapped. The focused changes adapt `33a4b0534b3307e4e3156bf0694582a6f7aa04c1` from parent `4ad1d7f08c7b2afb7bbaaabdc3b25a10667cc1dd` for ENRICHMENT-007.

## Behavior

An empty queue reports pending decisions only. The source settings distinguish disabled providers, missing datasets, preparation and disabled online access. A failed settings read reports unknown status. A filtered miss offers Clear filters and keeps the unfiltered badge. Clear filters in the review queue moves keyboard focus to the open tab, because the button disappears.

## Initial focused checks

The empty review queue and unchecked filter both claimed all species were up to date. Seven focused assertions failed on the original implementation.

26 Enrichment tests passed, including disabled, partial, missing, preparing, online-disabled and failed source reads, Overview states, stale links, filter recovery and Strict Mode history. The tests used synthetic responses in Vitest 4.1.11 with jsdom. Changed TypeScript files passed targeted diagnostics and ESLint with zero warnings. Prettier formatted the changed frontend files.

## Reconciled checks

Checks on the reconciled source used the repository image with Node 24.24.0, pnpm 11.19.0 and the locked dependencies. The 26 Enrichment tests and the complete frontend suite passed (2805 passed, 12 skipped), as did ESLint, Stylelint, Prettier, TypeScript and the production build. The focus assertion failed before its fix.

Browser checks used Chromium 159 against the production build and a disposable PostgreSQL 19 backend with synthetic records, at 1280 px and 320 px with touch. They covered the filtered miss and its badge, Clear filters, opening the identity and Back, the setup link and Back, Overview outcomes, and the read-only visitor without setup or run controls. The empty queue and the failed source read used intercepted responses. Source reasons came from the backend.

## Remaining checks

The Overview Clear filters button predates this change and still drops keyboard focus. Independent review, integrated QA and canonical verification are pending.
