# Botanical identity Journal — source verification

Base `f53e573ea5d7df49d68de203f9bc5823d79991ed`, reconciled from `7acc4bafa5826feb71636871775d81e33699fc97`. Only `docs/progress.md` overlapped. The focused changes adapt `604261d6ecd39500d1cda13817cf52c16a5bcc29` from parent `ea8fc05664169b03981099e37933ddd49fe6b789` for BOTANICAL-IDENTITIES-VISUAL-001 and JOURNAL-TIMELINE-001.

## Behavior

The identity collection supplies all events for one identity. Search and filters run before 25-entry pagination. Month, year and undated groups retain precision. Invalid ranges show an error. URL updates preserve unrelated parameters and history state. A result link saves the position on its own history entry. The saved position is dropped once the reader scrolls away from it, so later navigation does not reuse it. When a filter control disappears, keyboard focus moves to the entry count. A page change brings the start of the list into view and moves focus to the entry count, which is described by the page status.

## Initial focused checks

The original view rendered all 29 entries together and lacked the scoped search, page controls and Schedule link.

Five identity history tests, six EventFeed tests and three selected global Journal tests passed. The 29-entry fixture yielded one later-page match. Simulated navigation restored page two and a 638 px offset. Strict Mode tests exercised URL reconciliation, date validation, history state and identity isolation. The tests used synthetic responses in Vitest 4.1.11 with jsdom. Changed TypeScript files passed targeted diagnostics and ESLint with zero warnings. Prettier formatted the changed frontend files.

## Reconciled checks

Checks on the reconciled source used the repository image with Node 24.24.0, pnpm 11.19.0 and the locked dependencies. The 39 identity history and event tests passed, as did ESLint, Stylelint, Prettier, TypeScript and the production build. The focus assertions failed before their fix. The complete frontend suite passed on the final source (2796 passed, 12 skipped). An earlier run had one failure in the germination count case of `sowingQueue.test.tsx`, a known intermittent test outside this change.

Browser checks used Chromium 159 against the production build and a disposable PostgreSQL 19 backend with synthetic records: 59 entries for one identity and a second identity with the same scientific name, at 1280 px and 320 px with touch. They covered native Back and Forward with the page and reading position, reload, later-page search, combined filters, partial and missing dates, keyboard order and focus, touch heights of 44 px, overflow, scoped links and both global Journal routes.

## Corrections after source review

Review found that the saved reading position was reused by later, unrelated navigation, and that a page change left the reader at an arbitrary point. The identity history tests now cover both, and the new assertions fail with the corrections disabled.

Chromium checks at 1280, 1366 and 320 px, by keyboard and pointer, covered every page change forward and back, an opened entry with Back, Forward and Back again, and leaving through View all Harvests from the top and from 900 px. Leaving through the main navigation was checked at the two desktop sizes. The earlier browser checks passed again with the new focus target.

## Test timing correction

Batch review found that the reading position test could fail under load. A loaded run of the whole file exposed the same problem in the address reconciliation test. Both acted as soon as the Journal was on screen, just before React attached the scroll listener or corrected the address. Each now waits for React to finish first. No assertion or application code changed.

With 12 copies running at once on 5 CPUs, the corrected identity history tests passed 192 of 192 runs. With React effects also forced onto a separate turn, the earlier tests failed in 6 of 96 runs for this reason and the corrected tests in none. One of those 96 corrected runs failed because the first page load took over one second, in a test that predates this change.

## Remaining checks

Under heavy load at 320 px, Back sometimes landed 20 px below the saved position (3 of 20 attempts). Returning to a position of 150 px at 320 px lands at the top, as it does on the base. Touch used Chromium emulation, with no physical device or other browser engine. Independent review, integrated QA and canonical verification are pending.
