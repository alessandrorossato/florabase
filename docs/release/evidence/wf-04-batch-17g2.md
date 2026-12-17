# WF-04 batch 17g2 integration evidence (`ci/batch-17g2`)

Integration branch `ci/batch-17g2`, base `origin/main` `5ecc61c449e656004fb1a609f38c50da26d7b8ca`,
writer `claude-batch-17g2`. Manifest: [batch-17g2.json](batches/batch-17g2.json). Replaces batch 17g
(PR #285, head `101e6a55`, not merged), whose release rehearsal (run `50175093581`) blocked on the
PostgreSQL `.7` image.

## Sources (merge order)

| # | Feature | Branch | Tip | Writer | Reviewer | Source evidence | Release class |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | FRONTEND-FLAKY-17G-1 (batch label only; seven load-dependent frontend test races and the Supplier/Order Edit focus fix) | `fix/frontend-flaky-17g` | `fe5e7444` | `claude-flaky-17g` | `claude-17g-review` | `docs/progress.md` | none (not a backlog identifier) |
| 2 | SHELL-A11Y-001 (page titles, focus, skip link, landmarks, not-found pages, rail links, Settings overview, palette ranking), merging UI-GUARDRAILS-001, UX-COPY-001 and SCHEDULE-UX-002 | `feat/shell-a11y-001` | `11dc666d` | `claude-shell-a11y-001` | `claude-17g-review` | `docs/progress.md` | best-effort (all four) |

The three other features were merged into `feat/shell-a11y-001` at source, because their files
overlap: UI-GUARDRAILS-001 (`feat/ui-guardrails-001` `cf5a410f`), UX-COPY-001
(`feat/ux-copy-001-finish` `f7789e4a`), which first merges SCHEDULE-UX-002
(`feat/schedule-complete-log` `a79213bf`). `fix/frontend-flaky-17g` gained one docs-only commit
(`fe5e7444`, progress milestone) on top of the reviewed `04484705`, so the batch has committed
evidence for it. `feat/shell-a11y-001` ends with two image commits. `dd5db1af` pins the current
Alpine BusyBox (`1.37.0-r35`) and SQLite (`3.54.1-r1`) releases in the backend and frontend images
after the first batch 17g FULL failed in `production-builds` because `-r32` and `3.54.1-r0` were
removed from Alpine v3.24. `11dc666d` moves PostgreSQL to `18.6-alpine-florabase.8` (BusyBox
`1.37.0-r35` for HIGH CVE-2026-38754, `krb5-libs` `1.22.4-r0` for HIGH CVE-2026-137717) and pins
its identity reproduced by `beta_release.py postgres-identity` and two `--check` runs in
`release/inputs.json`.

## Reviews and fixes

Each reviewed tip had an independent read-only review by a reviewer other than its writer
(`claude-17g-review`). The fix commits were written after those reviews and were checked by their
writer (focused Vitest, ESLint, Prettier, `tsc -b`, stylelint ratchet, then `make check`). Fix deltas and image commits: see independent review
`/mnt/project-files/beta-14/batch-17g-fix-delta-review.md`.

- `fix/frontend-flaky-17g` `04484705`: PASS.
- SHELL-A11Y-001 `334081ec`: PASS WITH FIXES. Fixed at `ee6f5649`: skip link
  `z-index: var(--z-floating)` for the stylelint ratchet, not-found titles per type ("Item not
  found" otherwise) so the copy guard holds, `document.title` reset on shell unmount.
- UX-COPY-001 `bb1afca9`: PASS WITH FIXES. Fixed at `f7789e4a`: explicit `file:key` allowlist for
  verb uses of "record" (stale entries fail), `schedule.json` covered, import counts as ICU
  plural/select with numeric arguments, "this botanical identity" in enrichment exclusion, plant or
  plant group in the plant load error.
- SCHEDULE-UX-002 `c8c33341`: PASS WITH FIXES. Fixed at `a79213bf`: the Journal-by-default intro
  and radios only when a Journal entry is possible.
- UI-GUARDRAILS-001 `a77249d9`: PASS WITH FIXES. Fixed at `cf5a410f`: System/Light/Dark as a
  radio group with arrow-key selection, ratchet message, server-error comment.
- Image pins `dd5db1af`: backend and frontend runtime pins.
- PostgreSQL `.8` `11dc666d`: `postgres/Dockerfile` pins, image version, `release/inputs.json`
  identity, installation guide, `postgresql-image.md` entry and CHANGELOG line.

## Conflict handling

- At source: `docs/release/scope-v1.md` (rows of every feature kept), `ScheduleScreen.tsx`
  (SHELL-A11Y-001's `<h2>` with the numeric `count` of UX-COPY-001 and SCHEDULE-UX-002) and
  `seedLots.json` (UX-COPY-001's value, SHELL-A11Y-001's key deletion).
- Batch preparation: only `docs/progress.md` conflicted (both milestones kept, additive).
- Reconciliation edits `docs/progress.md` (batch milestone; the A line of the sources milestone
  points to A's own milestone) and adds this file.

## Shared files and migrations

- No migration, no API change. New frontend dev dependency: stylelint and its standard config
  (UI-GUARDRAILS-001), with `frontend/stylelint-baseline.json` at 154 violations.

## Open items

- The `18.6-alpine-florabase.8` image is not published to GHCR yet; that happens at release.
- `docs/features.json` UX-COPY-001 acceptance text still says the guard runs outside
  `schedule.json`; it now covers it too.
- SeedLot "selection shows complete details" can exceed the 15 s test timeout under heavy load
  (CPU cost, not a race).
