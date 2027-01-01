# Local WFO availability — source verification

Base `f53e573ea5d7df49d68de203f9bc5823d79991ed`, reconciled from `7acc4bafa5826feb71636871775d81e33699fc97`. Only `docs/progress.md` overlapped. The focused changes adapt `3b0eb1e18b7a77110f6398580027f770d9b08415` from parent `4ad1d7f08c7b2afb7bbaaabdc3b25a10667cc1dd` for CATALOG-001 and TAXONOMY-007 and UI-REVIEW-002.

## Behavior

Only the documented unavailable and preparing 503 codes on opted-in WFO reads produce local feedback. Catalogue pages keep the cursor on failure and cancel obsolete work. Name and candidate searches retain local input. Taxon pages show the reference, retry and Data sources. The request boundary checks cancellation and session validity after parsing. A successful write marks cached reads outdated even when its caller cancels while the answer is read. Retry on the catalogue and taxon pages moves keyboard focus to the heading or message that reports the answer, unless the reader has moved on.

## Initial focused checks

Both documented 503s triggered global notices. Twelve WFO read requests notified globally, late pagination remained live and aborted 200, 401 and 500 responses completed after cancellation.

35 tests passed across catalogue, taxon detail, WFO requests, name input and Quick Add. Eight selected taxonomy tests and three selected session recovery tests passed. Controlled responses covered cancellation during JSON parsing, retired providers, late pagination, malformed responses, retry and write alerts. The tests used synthetic responses in Vitest 4.1.11 with jsdom. Changed TypeScript files passed targeted diagnostics and ESLint with zero warnings. Prettier formatted the changed frontend files.

## Reconciled checks

Checks on the reconciled source used the repository image with Node 24.24.0, pnpm 11.19.0 and the locked dependencies. The complete frontend suite passed (2815 passed, 12 skipped). It includes the catalogue, taxonomy, name input, Quick Add and authentication tests. An earlier run had one failure in the germination count case of `sowingQueue.test.tsx`, a known intermittent test outside this change. The following also passed: ESLint, Stylelint, Prettier, TypeScript and the production build.

Browser checks used Chromium 159 against the production build and a disposable PostgreSQL 19 backend with synthetic records, with the WFO index absent and then present, at 1280 px and 320 px with touch. They covered the real unavailable response, navigation and Back, setup, recovery through Retry, the Coffea taxon page, free-text name entry, an unchanged local name and WFO link, and the read-only visitor. The preparing response, the failed later page and the unrelated 500 used intercepted responses.

## Corrections after source review

Review found that a write cancelled while its answer was being parsed no longer marked cached reads outdated, and that Retry dropped keyboard focus while the index was still missing. Four tests cover the cache step (three cancellation moments, and a refused write, a read and a retired session that must not trigger it). Two tests cover Retry focus on both pages. The cancellation and focus tests fail with the corrections disabled.

Chromium checks repeated Retry three times with the index absent and once after it became available, on both pages, by keyboard and pointer, at 1280, 1366 and 320 px. Focus was on the reported result and in view each time. The earlier browser checks also passed again. The cancelled write was checked in jsdom only.

## Remaining checks

Load more, and Retry after a failed later page, use a button that is disabled while loading and still drop keyboard focus. Load more did so before this change. Quick Add and candidate search were checked in jsdom only. A real index in preparation was not exercised. Independent review, integrated QA and canonical verification are pending.
