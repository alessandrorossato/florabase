# Engineering progress

> Earlier milestones through `v0.1.0-beta.6` are archived in [archive/progress-until-beta-7.md](archive/progress-until-beta-7.md). Milestones before the `v0.1.0-beta.10` release preparation are in [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md), milestones before the `v0.1.0-beta.11` release preparation are in [archive/progress/v0.1.0-beta.11.md](archive/progress/v0.1.0-beta.11.md), and milestones before the `v0.1.0-beta.12` release preparation are in [archive/progress/v0.1.0-beta.12.md](archive/progress/v0.1.0-beta.12.md). Per-beta rotation started at `v0.1.0-beta.11` release prep (see [workflow/verification-and-gates.md](develop/workflow/verification-and-gates.md#documentation-and-review-artifact-placement)).

## 2026-12-17 — Batch 17g2 integration (`ci/batch-17g2`)

- Integrated two sources on `origin/main` `5ecc61c4`, in merge order: the frontend test race fixes
  (`fix/frontend-flaky-17g` `fe5e7444`, batch label `FRONTEND-FLAKY-17G-1`, not a backlog
  identifier) and SHELL-A11Y-001 (`feat/shell-a11y-001` `11dc666d`), which already merges
  UI-GUARDRAILS-001 (`cf5a410f`) and UX-COPY-001 (`f7789e4a`, which merges SCHEDULE-UX-002
  `a79213bf`). All four feature sources had an independent read-only review (PASS WITH FIXES);
  the fixes are described in the sources milestone below.
- Replaces batch 17g (PR #285, head `101e6a55`, not merged): its release rehearsal (run
  `50175093581`) blocked on HIGH CVE-2026-38754 and CVE-2026-137717 in PostgreSQL `.7`.
  `dd5db1af` pins the current Alpine BusyBox and SQLite releases in the backend and frontend
  images; `11dc666d` moves PostgreSQL to `18.6-alpine-florabase.8` with a reproduced identity.
- No migration, no API change, no new dependency (stylelint was added by UI-GUARDRAILS-001 as a dev
  dependency).
- Open: the UX-COPY-001 acceptance text in `docs/features.json` still says the guard runs "outside
  schedule.json"; the guard now covers it as well. Review status of the fix deltas and the image
  commits: see independent review `/mnt/project-files/beta-14/batch-17g-fix-delta-review.md`.
- Evidence: [wf-04-batch-17g2.md](release/evidence/wf-04-batch-17g2.md); manifest
  [batch-17g2.json](release/evidence/batches/batch-17g2.json).

## 2026-12-15 — Load-dependent frontend test races (`fix/frontend-flaky-17g`)

- On `origin/main` `5ecc61c4`, writer `claude-flaky-17g`. Seven frontend tests that failed only
  under CPU load were fixed at their cause, found by running 16 parallel Vitest processes beside
  busy-loop CPU hogs: passive effects not yet run when the DOM was visible, a closed `<dialog>`
  before `showModal`, cold lazy workspace chunks (`vi.dynamicImportSettled` and a 5 s first
  `findBy`), and an `online` event dispatched before its listener was attached.
- Product fix: Supplier and Order detail pages no longer move focus from the **Edit** button to
  the page heading a frame after a contextual Edit dialog closes; the heading fallback applies only
  to direct edit URLs and saves. The focus tests gain a next-frame assertion that fails without
  the fix.
- Checks: the seven files under the load reproduction, then the full Vitest suite, ESLint and
  `tsc -b`. Unresolved: SeedLot "selection shows complete details" can exceed the 15 s test
  timeout under heavy load (CPU cost, not a race). FULL and delivery are for batch 17g.

## 2026-12-17 — Batch 17g sources: flaky tests, shell accessibility, copy, Schedule completion, UI guardrails

- **A — `fix/frontend-flaky-17g`:** see its own milestone below.
- **B — `SHELL-A11Y-001`, `feat/shell-a11y-001`:** per-page `document.title` and focus to the
  routed h1 after navigation (`usePageTitle`), skip link, one `<main>`, heading order, per-type
  `RecordNotFound` on 404 and `PageNotFound` for unknown hashes, rail as links with
  `aria-current`, Settings overview, phone header title, palette exact-section ranking. Review
  fixes: skip link `z-index: var(--z-floating)`, not-found titles per type ("Item not found"
  otherwise), `document.title` reset to Florabase on shell unmount. This branch merges C (with D)
  and E; conflicts in `scope-v1.md` (both rows), `ScheduleScreen.tsx` (B's h2 with C/D's numeric
  `count`) and `seedLots.json` (C's value, B's key deletion) resolved.
- **C — `UX-COPY-001`, `feat/ux-copy-001-finish`:** English copy sweep. Review fixes: the record
  guard is an explicit `file:key` allowlist of verb uses that also rejects stale entries and now
  covers `schedule.json` (its target-picker nouns say item); Sheet and CSV import counts are ICU
  plural/select with numeric arguments; enrichment exclusion names the botanical identity; the
  plant load error names plant or plant group. `retained_records` and Collection origins counts keep
  "item": they count mixed collection items, not GBIF occurrences.
- **D — `SCHEDULE-UX-002`, `feat/schedule-complete-log`:** completion defaults to Mark done and add
  to Journal on active plant and group targets. Review fix: the Journal-by-default intro and the
  radios render only when a Journal entry is possible; single-outcome targets show only the
  explanation (test asserts the intro is absent).
- **E — `UI-GUARDRAILS-001`, `feat/ui-guardrails-001`:** stylelint ratchet (baseline 154), 44 px
  compact targets, shared appearance control, map name, Lineage italics, neutral Abandoned,
  Import/Export fade. Review fixes: the appearance control is a `radiogroup` of `role="radio"`
  buttons with roving tabindex (arrows, Home, End), the ratchet asks to fix new violations, and
  the server-error comment matches its `(max-width: 48rem)` query.
- Checks on each fix: focused Vitest, ESLint, Prettier, `tsc -b` and the stylelint ratchet in the
  Quality container; `make check` on the final `feat/shell-a11y-001` tree (results in the batch
  milestone). Unresolved: canonical FULL and delivery are for batch 17g.
- Image pins: the first batch 17g FULL failed in `production-builds` because Alpine v3.24 replaced
  BusyBox `1.37.0-r32` with `-r35` (busybox, busybox-binsh, ssl_client) and SQLite `3.54.1-r0`
  with `-r1`. `backend/Dockerfile` and `frontend/Dockerfile` now pin the current releases; every
  other exact apk pin was checked against the index and is current. Both runtime images built
  locally with the new versions installed.
- PostgreSQL `18.6-alpine-florabase.8`: the PR #285 rehearsal (run `50175093581`) blocked on HIGH
  CVE-2026-38754 (BusyBox `-r32`) and CVE-2026-137717 (`krb5-libs` `1.22.3-r0`) in the `.7`
  image. `postgres/Dockerfile` pins BusyBox `1.37.0-r35` and `krb5-libs` `1.22.4-r0`, and
  `release/inputs.json` pins the `.8` identity reproduced by `beta_release.py postgres-identity`
  and two `--check` runs (index `sha256:63049ef7…`, platform `sha256:14d37aad…`). GHCR untouched.

## 2026-12-14 — Batch 17f integration (`ci/batch-17f`)

- Integrated two reviewed sources on `origin/main` `b4d0591a`, in merge order: UI-POLISH-009
  (`feat/ui-polish-009-lists` `16b42019`, which already merges the forms slice `1908a108` and the
  layouts slice `ae468e12`) and MAPS-DISTRIBUTION-002 (`feat/maps-distribution-002` `604e026e`,
  which already merges an earlier lists tip). All source reviews passed after one fix round each,
  so the "pending independent review" lines in their milestones below are resolved.
- Batch fixes at source, each followed by a rebuild from `b4d0591a`: the phone section strip
  squeezed its labels (`16b42019`); the public-table inventory test missed
  `occurrence_density_grids` (`604e026e`, found by the FULL integration stage).
- One Alembic migration, `20261214_0061` (`occurrence_density_grids`); golden pins at the new head.
- Open: Plants list density at 1280×800 (five rows above the fold) is a follow-up for the
  foundations PageFrame wave; the taxonomy Branches trigger was not visually checkable on golden
  data (no WFO source); three frontend tests are intermittent under load.
- Evidence: [wf-04-batch-17f.md](release/evidence/wf-04-batch-17f.md); manifest
  [batch-17f.json](release/evidence/batches/batch-17f.json).

## 2026-12-14 — Saved species distribution density grid (`MAPS-DISTRIBUTION-002`, `feat/maps-distribution-002`)

- On `origin/main` `b4d0591a`. Phase 1 design note
  ([`design/maps-distribution-002/README.md`](design/maps-distribution-002/README.md), rulings
  R1–R11) and [ADR 0025](decisions/0025-species-distribution-density-grid.md); Phase 2 started by
  `neon-maps-distribution-002` and completed by writer `claude-maps-distribution-002`.
- **Backend:** migration `20261214_0061` adds `occurrence_density_grids` (one row per GBIF taxon)
  and deletes legacy `occurrence-v1:` provider cache rows; the deploy step and startup remove known
  `occurrence-cache-v1` PNG files without following symlinks. A pure-Python MVT decoder and grid
  builder turn two count queries plus four `z=1` square tiles into an `R=512` grid (2×2 coarsening
  above 30,000 cells, 256 KiB cap). GBIF's exact `400 Tile is missing the expected layer:
  occurrence` body and `204` count as empty quadrants (both tested); any other `400` is an error.
  `GET|POST|DELETE /occurrence-map/grid` replace the summary, cache and tile routes (now `404`);
  `POST` is owner/CSRF, `409 online_sources_disabled` while Online sources is off, `403` in demo
  mode. Link replacement, refresh and unlink prune unreferenced grids; the link upsert now uses
  `populate_existing` so a replaced link is not read stale from the identity map.
- **Frontend:** `DensityGridLayer` canvas layer (five `--occurrence-density-*` tokens for light,
  dark, print and forced colors, zoom capped at 6), discrete legend, live region, and distinct
  no-link, no-grid, zero-records, offline, stale and error states with owner-only Load, Refresh
  and confirmed Clear. `EvidenceTiles` and the raster tile wiring are removed.
- Docs: species distribution, demo mode, user guide, reference concepts, PERF-001 and
  third-party notices updated; perf stubs and `verification-impact.json` follow the new route;
  golden pins moved to head `20261214_0061` (empty `occurrence_density_grids` table, new canonical
  digests). Registered with proposed class `best-effort`.
- Checks:
  - Backend `ruff check`, `ruff format --check`, `mypy --strict` (537 files): clean. Backend unit
    suite `1,802 passed, 4 skipped`, coverage 90.12%.
  - `./scripts/test-integration.sh` on `test_occurrence_grid_migration.py`,
    `test_external_botany_api.py`, `product/test_demo_readonly_api.py`,
    `test_external_botany_migration.py`: passed.
  - Frontend `tsc -b`, `eslint`, Vitest `218 files / 1,960 passed`.
  - `make test-verification-impact`, `make doc-links` (491 documents),
    `python3 scripts/check-features.py` (245 features valid).
  - `make golden-dataset-check` (`35 passed`) and `make golden-dataset-comprehensive-check`
    (`29 passed`) after the head `20261214_0061` pin update.
  - `make check` passed on the final tree (doc-links 491, format, lint, `mypy --strict` +
    `tsc -b`, `make api-check`, backend unit `1,802 passed` at 90.12%, Vitest `218 files / 1,960
    passed`).
- R11: merged `feat/ui-polish-009-lists` `ce1f2bfa` (contains the forms and layouts slices);
  only `docs/progress.md` conflicted (both milestones kept). `make check` rerun on the merged tree.
- Review fixes on `418a3db1`: the grid layer also redraws on a `prefers-color-scheme` change (listener
  removed in `onRemove`, with a test), and the dependency baseline marks `EvidenceTiles.test.ts` as
  retired. `make check` rerun.
- Batch FULL fix: the exact public-table inventory in `test_botanical_identities.py` now lists
  `occurrence_density_grids` (the whole integration suite had not been run on this branch).
- Unresolved: responsive light/dark screenshots at 360, 768 and 1440 px not taken; canonical FULL
  verification and delivery are for the batch.

## 2026-12-14 — UI quick wins, slice 1: lists and edit dialog (`UI-POLISH-009`, `feat/ui-polish-009-lists`)

- From `origin/main` `b4d0591a`; started by Neon (Antigravity), completed by Claude after a writer
  takeover (`claude-ui-polish-009-lists`). Frontend only, no API contract change, no migration.
- A1: directory rows are `<a href>` links with no row edit/details icon buttons; `aria-pressed`
  only in bulk selection mode, and Ctrl/Cmd-click on a row link still toggles selection
  (`useBulkSelection` ignores `.ui-directory-trigger` links).
- A2: Edit always opens a TaskDialog over the detail page, also for a direct or reloaded `…/edit`
  URL (`useEditRoute`: closing a direct entry replaces it with the detail, so Back does not reopen
  the editor; a dirty typed or linked URL switch completes after the discard answer). `EditWorkspace` loses its inline
  fallback; RecordHeader shows a labelled Edit button per record type.
- A6: `window.confirm`/`alert` replaced by the shared `useUnsavedChangesGuard` ConfirmDialog; ESLint
  forbids new uses. A8: `EmptyState` takes an optional title and action (create action, or
  **Clear search and filters** for empty results). A9: Plants and Botanical identities default to
  the list view with a segmented List/Gallery toggle; saved views no longer overflow.
- Registered `UI-POLISH-009` (proposed class `best-effort`, covering all three UI slices A1–A10)
  in `docs/features.json`, `docs/release/scope-v1.{json,md}` and the reconciliation table;
  `useUnsavedChangesGuard.test.tsx` added to `scripts/verification-impact.json`.
- Tests: 8+ suites moved from native confirm spies and row edit buttons to dialog answers and
  link rows; new helpers `src/test/discard.ts` and `src/test/hashRoute.ts`.
- Checks: full frontend Vitest (219 files, 1,972 passed), `tsc -b`, ESLint, Prettier,
  `git diff --check`, `check-features.py` (245 features), `make check` (see handoff).
- Review fixes (PASS WITH FIXES): keeping a dirty draft after a typed or linked URL restores the
  edit route instead of leaving navigation swallowed; closing a direct edit URL replaces it with
  the detail so Back does not reopen the editor (two `UX004.test.tsx` tests, both failing
  without the fix); the guard calls `onCancel` outside the state updater. The branch then merges
  `feat/ui-polish-009-forms` `1908a108` and `feat/ui-polish-009-layouts` `ae468e12` at source
  (5 conflict hunks resolved: forms' `botanicalIdentityChoice` kept in ConversionDialog, Plant and
  Seed lot forms; both Cover imports kept; layouts' seed-form width rule kept without the removed
  `.edit-workspace-fallback` rule).
- Batch UAT fix: at phone widths the shell section strip squeezed its links (the panel's
  `.wb-links > li { min-inline-size: 0 }` let the flex items shrink, so labels drew over the next
  icons); the strip items are now `flex: none`, with a CSS test in `WorkbenchShell.test.tsx`.
- Not done: live 360/768/1440 px light/dark checks (no Playwright on the host and the DEV backend
  accepts only its own frontend origin); left to batch UAT. Pending: independent review and the
  batch FULL gate.

## 2026-12-13 — Batch 17e integration (`ci/batch-17e`)

- Integrated two reviewed sources on `origin/main` `3cad9755`, in merge order: RELEASE-SEMVER-001
  (`ci/release-semver-001` `6294c8f2`) and ENTRY-FLOW-001 + MOBILE-UX-001 slice d
  (`feat/entry-flow-001` `e6d73f9a`, which already merges the RELEASE-SEMVER-001 tip). Both source
  reviews passed (ENTRY-FLOW-001 after one fix round), so the "ready for independent review"
  lines in their milestones below are resolved.
- No Alembic migration (head stays `20261213_0060`).
- Evidence: [wf-04-batch-17e.md](release/evidence/wf-04-batch-17e.md); manifest
  [batch-17e.json](release/evidence/batches/batch-17e.json).

## 2026-12-13 — Single "+ Record" entry flow and phone mobile UX slice d (`ENTRY-FLOW-001` + `MOBILE-UX-001`, `feat/entry-flow-001`)

- On `origin/main` `3cad9755` (writer `neon-entry-flow-001`, no database migration). Implemented
  Phase 1 design note ([`docs/design/entry-flow-001/README.md`](design/entry-flow-001/README.md))
  with recorded rulings, Phase 2 (`ENTRY-FLOW-001`), and Phase 3 (`MOBILE-UX-001` slice d):
  - **Backend (`POST /api/v1/entry/acquire`, `internal` under API-001)**: single-transaction
    composite acquisition endpoint in `backend/src/florabase/entry/` reusing `QuickAddIdentity` and
    `resolve_identity` without altering `POST /api/v1/quick-add/plant` or
    `backend/tests/integration/test_quick_add.py` (R1). Supports existing/new species (optional WFO
    link), existing/new/none supplier, existing/new/none order (with supplier inheritance and
    409/422 origin guards), optional acquisition, and `seed_lot` | `plant` | `plant_group` |
    `vegetative_lot`. Regenerated `backend/openapi.json` and `frontend/src/api/schema.d.ts`
    (`make api-check` clean).
  - **Frontend `#/record` hub & step flows (`frontend/src/record/`)**: unified `+ Record` entry
    point (rail, phone centre button, `N` shortcut with R7 guards, `#/quick-add` alias, Command
    Palette with exact-label ranking), 13 event-oriented choices, server+user-scoped "Recently
    used" (top 3), synonym search, 4-step guided acquire flows with live "Will create" summary,
    smart defaults, double-click submit lock (R2), and "Save and record another" (Q2). Removed
    duplicate creation menus (`createActions` "+" panel menu, Today "Quick add plant",
    `RecordSheet`, `RecordLauncher`). Replaced Today's Record section with the shared choice grid.
  - **Folded UX & docs-audit items**: Plant / Plant group primary action switched to "Add journal
    entry" while moving "Record harvest" and "Extract plant" to Actions with unchanged availability
    (UX-10); Journal create form omits workflow-duplicating kinds (`harvest`, `transfer`,
    `movement`, `flowering`, `fruiting`), keeps lifecycle kinds in a "Status change" `<optgroup>`,
    links to Move / Record harvest / Transfer, and still displays/edits legacy entries (UX-12);
    Common names editor redesigned with explicit "Preferred" toggle and help text (UX-23); "record"
    as a noun removed across in-scope shell/Today/Record/palette/menu strings (R5); Cuttings
    `?action=start-attempt` auto-opens once and clears via `history.replaceState` (R9); Help links
    to tag-pinned `docs/user-guide/README.md` and `FullExportCard` links to tag-pinned
    `docs/operate/installation.md#paired-backup`.
  - **Phone mobile UX slice d (`MOBILE-UX-001`, `<= 48rem` only; desktop unchanged)**: sticky
    `VisualViewport`-aware footer replacing the bottom tab bar inside step flows, Android Back
    handler closing open flows before navigating, phone work-first Today layout with one-tap
    confirmed Complete on overdue/due-today tasks, phone Plants multi-select sticky `"Log event (N)"`
    bar opening the phone `BulkCare` sheet (preview → apply → `batch_id` undo), and 5-state
    `OutboxStatusStrip` (`pending`, `sending`, `photo_pending`, `sent`, `needs_attention`) from
    `useOptionalFieldOutbox()` on Field capture, Today, and Journal. Updated on-device APK UAT
    checklist in [`docs/design/mobile-ux-001/audit.md`](design/mobile-ux-001/audit.md).
- Checks:
  - `make check` passed (`doc-links` 488 docs, `ruff format --check` + `prettier --check`,
    `ruff check .` + `eslint . --max-warnings 0`, `mypy --strict` 533 files + `tsc -b`,
    `make api-check`, backend unit `1,771 passed` at `90.23%` coverage, frontend Vitest
    `219 files / 1,963 passed`).
  - `./scripts/test-integration.sh backend/tests/integration/test_entry_acquire.py backend/tests/integration/test_quick_add.py`:
    `12 passed` (`test_entry_acquire.py` 5/5 including forced rollback + `test_quick_add.py` 7/7
    unmodified), clean resource teardown.
  - `python3 scripts/check-features.py` (`243 features valid`) and
    `python3 scripts/verification_impact.py --json` passed.
- Unresolved / deferred to operator & batch assembly: canonical FULL verification, PR delivery,
  on-device APK UAT verification of slice d items 6–11, and batch 17f follow-ups (UX-COPY-001
  remaining catalogue copy, Schedule log-by-default).

## 2026-12-13 — Post-1.0 SemVer release tooling & `set-version` (`RELEASE-SEMVER-001`, `ci/release-semver-001`)

- On `origin/main` `3cad9755` (writer `neon-release-semver`; release tooling only, no product code
  or migration, current version unchanged at `0.1.0-beta.13`):
  - Generalized `RELEASE_VERSION`, `_release_version_key()`, `require_release_scope()`,
    `expected_upgrade_from()` / `require_upgrade_from()`, and `release/manifest.schema.json` to
    accept `MAJOR.MINOR.PATCH(-rc.N)?` after `1.0` while keeping `0.1.0-beta.N` valid for history,
    with numeric component ordering where `beta < rc < stable` for the same core version.
  - Added `mobile/package.json` to `inputs()` version cross-checks so all 7 synchronized files are
    checked before build or publication.
  - Added `python3 scripts/beta_release.py set-version <version>` (with `--allow-downgrade` and
    `--write-upgrade-from`) and `make release-set-version VERSION=<version>`: updates the 7
    synchronized version files idempotently, prints the expected
    `backend/alembic/release-upgrade-from.json` derived from git tags (writing it only with
    `--write-upgrade-from`), reminds to run `make api-generate`, and leaves every other file
    untouched.
  - Extended `scripts/test-beta-images.py` with post-1.0 versions/ordering/rejections, `set-version`
    isolation/idempotency/downgrade/upgrade-from CLI checks, and `mobile/package.json` mismatch
    regression; updated `docs/release/rel-01-tooling.md`, `CHANGELOG.md`, and backlog/scope docs
    (`RELEASE-SEMVER-001`, proposed class `best-effort`).
- Checks: `make workflow-check` (passed: `test-dependabot-policy`, `test-beta-images` 96 + 4 tests,
  `test-beta-runtime`, `ruff` check/format, `mypy --strict`, `mobile-assets-determinism`),
  `make check` (passed: `doc-links` 487 docs, `format-check`, `lint`, `typecheck`, `api-check`,
  backend pytest 1,759 passed at 90.19% coverage, frontend Vitest 217 files / 1,950 passed),
  `check-features.py` (243 features valid). Ready for independent review and batch assembly.

## 2026-12-13 — Batch 17d2 integration (`ci/batch-17d2`)

- Integrated four reviewed sources on `origin/main` `1fe5dffe`, in merge order: UI-TOKENS-001
  (`fix/ui-tokens-001` `82034132`), KPI-NO-REMOUNT-001 (`fix/kpi-no-remount-001` `9d06d1c3`),
  ENRICHMENT-006 (`feat/enrichment-006` `0f3b3a84`) and ENRICHMENT-007 (`feat/enrichment-007`
  `5544897c`, stacked on the ENRICHMENT-006 tip). Every source review passed after fixes, so the
  "review pending" / "deferred to the batch reviewer" lines in their milestones below are resolved.
- One Alembic migration: `20261213_0060` (ENRICHMENT-006); golden pins refreshed at the source.
- Reconciliation corrects the UI-TOKENS-001 radii line (12px/8px apply to every palette, not only
  Field Ledger).
- Evidence: [wf-04-batch-17d2.md](release/evidence/wf-04-batch-17d2.md); manifest
  [batch-17d2.json](release/evidence/batches/batch-17d2.json).

## 2026-12-13 — Missing CSS tokens and dark-theme contrast (`UI-TOKENS-001`, `fix/ui-tokens-001`)

- On `origin/main` `1fe5dffe` (writer `neon-ui-tokens`). Resolved all 25 undeclared CSS custom
  properties under `frontend/src` without inventing hex colours or changing any existing token
  values:
  - Renamed use sites directly to existing semantic tokens and removed literal fallbacks:
    `--ink-muted` → `--text-muted`, `--radius-sm` → `--radius-small`, `--radius-md` →
    `--radius-normal`, `--font-mono` → `--font-data`, `--border-subtle` → `--border`,
    `--surface-2` / `--surface-muted` / `--surface-selected` → `--surface-subtle`,
    `--surface-base` / `--surface-panel` → `--surface`, `--accent` → `--primary` (pairing
    `.field-capture-badge` and `.wb-outbox-badge` foreground `#fff` with `var(--on-primary)` so
    dark themes keep contrast), `--danger-surface` → `--danger-subtle`, `--danger-ink` → `--danger`,
    `--warning-surface` / `--warning-bg` → `--warning-subtle`, `--warning-ink` → `--warning-text`,
    `--success-ink` / `--success-text` → `--success`; deleted the dead
    `.app-content .stored-directory-actions` rule in `harvests/collection-visual.css` (unused in
    any TSX file, removing the lone `--space-7` reference). `workspace-home.css` uses `--space-6`
    to preserve its `1.5rem` margin.
  - Added `--space-5: 1.25rem` to `:root` and four derived status tokens on
    `:root, [data-preview-palette]` (`--success-subtle`, `--success-border`, `--warning-border`,
    `--danger-border`) composed via `color-mix` from existing theme tokens, with `@media print` and
    `@media (forced-colors: active)` overrides in `frontend/src/styles/tokens.css`.
  - Added Vitest guard test `frontend/src/appearance/cssTokens.test.ts` (owned under
    `product_frontend_prefixes` `frontend/src/appearance/`): scans every `.css`, `.ts`, and `.tsx`
    file under `frontend/src` for `var(--name` (multiline-safe), detects runtime setters
    (`style={{ "--x": ... }}`, `.setProperty(...)`, bracket assignments) from non-test code, and
    verifies dark-theme WCAG contrast. Proven to fail when a temporary undeclared property
    `--totally-undeclared-proof` was inserted in `field-capture.css` (reverted).
- Field capture secondary text (`--text-muted`) WCAG contrast ratios (all ≥ 4.5:1):
  - Field Ledger dark (`#9ca79f`): **7.02:1** vs `--surface` (`#151b18`), **7.54:1** vs
    `--background` (`#0e1311`), **6.60:1** vs `--surface-subtle` (`#1a211d`) — up from 2.83:1 /
    3.04:1 with the `#5c635f` fallback.
  - Herbarium dark (`#c4bba8`): **8.02:1** vs `--surface` (`#28251f`), **9.02:1** vs
    `--background` (`#1d1b17`), **7.21:1** vs `--surface-subtle` (`#302d25`).
  - Mineral dark (`#b2c2d0`): **8.22:1** vs `--surface` (`#1d2832`), **9.43:1** vs
    `--background` (`#151c23`), **7.18:1** vs `--surface-subtle` (`#25323e`).
  - Generic dark (`@media (prefers-color-scheme: dark)`, `#b1beb4`): **7.98:1** vs `--surface`
    (`#1d2721`), **8.99:1** vs `--background` (`#151c18`), **7.20:1** vs `--surface-subtle`
    (`#242f28`) — up from 2.50:1.
- Deliberate light-theme palette alignment changes (all badge contrasts ≥ 4.5:1 across Field
  Ledger / Herbarium / Mineral light):
  - Radii: `--radius-md` (`8px`) → `--radius-normal` (`12px` whenever a palette is applied, i.e.
    every `[data-palette]`/`[data-preview-palette]` theme; `10px` only in the unpaletted base);
    `--radius-sm` (`6px`) → `--radius-small` (`8px` with a palette, `6px` in the base).
  - Field-capture and outbox badges (`.field-capture-badge`, `.wb-outbox-badge`) and active choice
    border (`.field-capture-choice--active`): fixed `#153a2c` → `--primary` (with `--on-primary`
    text; light contrast **6.92:1** Field Ledger, **6.38:1** Herbarium, **6.83:1** Mineral).
  - Identification provisional badge (`.identification-badge--provisional`): green-tinted fallback
    → `--warning-subtle` (amber) with `--warning-text` (**6.11:1** Field Ledger, **5.98:1**
    Herbarium, **5.98:1** Mineral); current badge (`.identification-badge--current`) text `--text`
    → `--success` on `--success-subtle` (**5.80:1** Field Ledger, **5.16:1** Herbarium, **5.16:1**
    Mineral). Field-capture status badges/notices share the same tokens (danger **6.23:1** Field
    Ledger, **5.83:1** Herbarium/Mineral).
  - `.common-names-row__star.is-preferred`: inherited colour → `--primary`;
    `.mobile-onboarding__next` left border: `currentColor` → `--primary`.
- Visual check of all 8 `--space-5` no-fallback sites in light and dark on isolated Feature Review
  (`http://localhost:15174`, removed after check; `1.25rem` kept on all 8):
  - `styles.css:3777` (`.reference-detail > .stat-strip, .geography-place-inspector > .stat-strip`):
    `12px` top / `20px` bottom padding matches neighbouring `--space-4`/`--space-6` rhythm.
  - `styles.css:3877` (`.supplier-material .record-section + .record-section`): verified on
    `#/suppliers/<id>?tab=material` between `Seed lots (1)` and `Plants (0)`; `1.25rem` below the
    divider balances `margin-top: var(--space-6)`.
  - `styles.css:4160, 4193, 4256` (`.dashboard-filter-panel`, `.dashboard-results`,
    `.dashboard-result-category`): verified on `#/search?q=Preview` (results and Filters drawer);
    `1.25rem` block/inline padding and `16px`/`20px` category margins separate groups cleanly.
  - `components/material-delete-dialog.css:11` (`.material-delete ul`): verified on `#/plants/<id>`
    → `Actions` → `Delete…`; `1.25rem` indents the bullet list cleanly under the disclosure.
  - `botanical-identities.css:1023, 1427` (`.identity-media-gallery`, `.identity-cover-feature`):
    verified on `#/identities/<id>?tab=photos`; `1.25rem` bottom margin and cover bottom padding
    above the divider separate Cover from Collection record photos cleanly.
- Live spot-check on isolated Feature Review (`http://localhost:15174`, seeded v4 + draft +
  provisional identification + cross, removed after check) in headless Chromium: verified
  `#/field-capture`, `#/field-capture/drafts`, plant detail `#/plants/<id>` (Overview,
  Re-identify dialog, Activity tab Moves & Crosses, Lineage tab Pedigree) in Field Ledger light
  and dark plus computed styles across Herbarium/Mineral dark; dark themes rendered legible
  secondary text (`6.60:1`–`7.21:1`), badges (`6.06:1`–`9.86:1`), and borders cleanly.
- Checks: `make check` passed (`doc-links` 483 docs; `ruff format --check` 587 files; Prettier
  clean; `ruff check` clean; `eslint --max-warnings 0` clean; `mypy` 520 files clean; `tsc -b`
  clean; `api-check` no drift; backend unit 1,729 passed, 4 skipped, 90.27% coverage; frontend
  Vitest 212 files, 1,925 passed); `scripts/check-features.py` (239 features valid);
  `make test-verification-impact` (96 tests OK). Frontend-only change (no backend/schema changes,
  so no PostgreSQL integration test run required). Pending: independent review and batch FULL.

## 2026-12-13 — Steady detail KPI counts, no-remount navigation, and overview follow-ups (`KPI-NO-REMOUNT-001`, `fix/kpi-no-remount-001`)

- On `origin/main` `1fe5dffe` (writer `neon-kpi`; frontend-only, no backend or migration changes).
- Per-key session-scoped caches (`WeakMap<ProtectedRequestCapability, Map<...>>`) added for
  `useJournalEntryCount`, `usePhotoCount`, Plant harvests, Seed lot related sowings, and Sowing
  propagation/germination summaries so revisiting a record renders its counts immediately while
  refreshing in the background and unknown records never display another record's number.
- Added fixed-width `CountSlot` (`min-width: 2ch`, `font-variant-numeric: tabular-nums`,
  `aria-busy`, screen-reader `"Loading count"`) and wired it into `JournalEntryCount` and detail
  KPI tiles across Plants, Plant groups, Seed lots, Harvests, and Cuttings so loading and loaded
  widths match without flashing `"…"`.
- Removed remount keys on Plant detail/reversal, Sowing detail/reversal/form, and Seed lot form,
  and replaced `navigationReset` workspace remounting in `App.tsx` with route prop updates plus
  same-section `popstate` dispatch (ignoring `isFreshDirectoryNavigation` in `WorkbenchShell`'s
  Back scroll restoration). Form drafts (`FormSections`, `PartialDateField`, `ReferencePicker`),
  tab selection, `RecordHeader` sheets, `CreationReversal`, and screen dialogs reset explicitly on
  record change; single-draft wizards and `FieldCaptureScreen` keep narrow sub-part keys.
- Extracted `dashboardCache.ts` and `extrasCache.ts` so `AuthProvider` clears `lastDashboard` and
  `lastExtras` alongside `clearReadCache()` on every successful non-GET write, `logout()`, and
  `unauthenticated` transition. `DashboardOverview` (and `WorkspaceHome`) now tag ready state with
  its local calendar day so a failed re-read after midnight transitions to the normal error state
  instead of keeping yesterday's day-scoped lists.
- Registered `KPI-NO-REMOUNT-001` (`implemented`, proposed `best-effort`, depends on
  `READ-CACHE-001`) and added four Vitest suites (`JournalEntryCount.test.tsx`,
  `App.sameSection.test.tsx`, `RecordResetNoRemount.test.tsx`, `OverviewCacheFollowup.test.tsx`) to
  `scripts/verification-impact.json`.
- Checks: `make check` passed (483 doc links, `ruff format --check` 587 files, `prettier --check`,
  `ruff` + `eslint --max-warnings 0`, `mypy` 520 files + `tsc -b`, `api-check` no drift, backend
  unit 1729 passed / 4 skipped / 90.27% coverage, frontend Vitest 215 files / 1930 passed);
  `check-features.py` (239 features valid); live Vite dev server + headless Chromium check on
  Plants detail verified 28.8px fixed width before/after load (`tabular-nums`), zero cross-record
  count leakage, and zero `"…"` / `aria-busy` flicker on revisit by list click or direct hash
  switch (0 console errors). No backend integration test run (no backend files touched). Independent
  review and batch FULL pending.

## 2026-12-13 — Cross-identity Enrichment management page (`ENRICHMENT-007`, `feat/enrichment-007`)

- Branched from `feat/enrichment-006` (`0f3b3a846a7939efc673afeef244934f69fbd2a1`, writer
  `neon-enrichment-007`, no Alembic migration). Added three internal `/api/v1` endpoints to
  `backend/src/florabase/enrichment_sources/`:
  - `GET /api/v1/enrichment/identities` (`listEnrichmentIdentities`, readers allowed): single
    aggregated PostgreSQL query (`LEFT OUTER JOIN` + `jsonb_agg`, verified constant query count with
    200 identities), server-paginated via `florabase.api.pagination.paginate` with `X-Total-Count`
    (exposed in CORS), supporting `source`, `status` (including `never_checked` and `excluded`),
    `q` name/common-name/synonym search, and `name` / `last_checked` sorting.
  - `POST /api/v1/enrichment/run` (`runBulkEnrichment`, owner only + CSRF): runs 1–100 identity IDs
    (0 or 101 returns 422), executing active local sources in-request and scheduling active online
    sources via `BackgroundTasks`, respecting global/per-source switches and per-identity
    exclusions, isolating per-identity failures, and returning per-outcome counts including skipped
    (`missing`, `merged`, `excluded`, `no_active_sources`).
  - `GET /api/v1/enrichment/review` (`listEnrichmentReview`, readers allowed): paginated,
    source-filterable `needs_review` queue with plain reasons and Wikimedia Commons thumbnail
    metadata.
- Added Explore navigation destination `enrichment` ("Enrichment") right after `taxonomy`, an
  optional "Enrichment status" link (`#/enrichment?status=never_checked`) on the Botanical
  identities directory, and `frontend/src/ui-pages/Enrichment/` (scaffolded with `make ui-page` and
  using `DirectoryPage`, `PageHeader`, `DirectoryTools`, `ConfirmDialog`, `Tooltip`, and semantic
  tokens):
  - **Overview tab**: dynamic columns from `listEnrichmentSources`, icon+text status chips with
    hover/focus last-checked tooltips, URL-hash filter round-trip, phone card layout, and owner-only
    row or all-matching chunked bulk runs (100 IDs/batch) with progress bar, cancel between chunks,
    outcome/partial-failure summary, reload, disabled-sources explanation, and read-only view.
  - **To review tab**: plain reasons, links to each identity's Sources panel and to Taxonomy →
    Needs review for WFO/WCVP items, and Commons photo suggestion approval/dismissal reusing
    `ENRICHMENT-006` actions.
- Live Feature Review browser check (headless Chromium at 1440×844 desktop and 390×844 phone)
  verified both tabs, caught and fixed a `directory.css` flex-basis height override on desktop
  `PageHeader` and full-width phone card checkboxes, then removed the review stack cleanly.
- Checks: `make check` EXIT 0 (`doc-links` 486 docs, `ruff format --check` 595 files, `prettier`,
  `ruff check`, `eslint --max-warnings 0`, `mypy` 527 files, `tsc -b`, `make api-check`, backend
  unit 1755 passed / 4 skipped with 90.19% coverage, frontend Vitest 212 files / 1936 passed);
  `./scripts/test-integration.sh` on `test_enrichment_management.py`, `test_enrichment_sources.py`,
  and `test_online_enrichment_sources.py` (11 passed); `python3 ./scripts/check-features.py` (240
  valid); `make test-verification-impact` (96 passed); `make test-ui-page` (3 passed).
- Review fixes addressed: routed all online background enrichment (single-identity and bulk) through
  one lazily-created process-wide serial worker (`ThreadPoolExecutor(max_workers=1)`, cancelled
  without blocking via `shutdown_online_worker()` in FastAPI lifespan shutdown) with in-flight
  identity deduplication at submission time, refreshing `details->>'scheduled_at'` when each queued
  job starts (note: "Checking…" can still expire after its 300 s TTL for identities waiting deep in
  a long queue until their job begins); aggregated only `details->>'scheduled_at'` instead of the
  full `details` JSONB in `list_enrichment_identities`; switched page tabs to shared `RecordTabs`,
  differentiated filtered/empty states, cleared `q` on reset, aborted preparing-phase ID collection
  on Cancel, removed `--border-subtle` fallback in `enrichment-page.css`, and added
  `frontend/src/ui-pages/Enrichment/` to `scripts/verification-impact.json`.
- Open / deferred: batch FULL verification deferred to the batch reviewer.

## 2026-12-13 — Online enrichment sources behind one owner switch (`ENRICHMENT-006`, `feat/enrichment-006`)

- On `origin/main` `1fe5dffe` (writer `neon-enrichment-006`). Added four online enrichment sources
  to the `enrichment_sources` registry in order after `wfo` and `wcvp`: `gbif` (exact accepted
  Plantae link via `external_botany`), `wikidata` (single item by confirmed WFO P7715 else GBIF
  P846, filling missing common names per configured language with `source='wikidata'`), `wikipedia`
  (first configured language sitelink summary filling an empty profile `description` with
  `CC BY-SA 4.0` provenance and revision id), and `commons` (reviewable `photo_suggestion` only,
  never auto-attached; **Add as photo** saves via ATTACHMENT-005 / MEDIA-FETCH-001 and **Dismiss**
  marks handled).
- Controlled by one off-by-default owner switch (`application_settings.online_enrichment_enabled`),
  configurable language list (`online_enrichment_languages`, default `["en"]`), per-source switches
  (`disabled_enrichment_sources`), and a one-time owner-only prompt (`online_enrichment_prompted_at`,
  exposed via `SessionResponse.online_enrichment_prompt_needed`, hidden from non-owners and
  `demo_readonly`). Creation and "Refresh all sources" run local sources in-request and schedule
  online sources in FastAPI `BackgroundTasks` with an independent DB session, fixed non-identifying
  `User-Agent`, serialised paced requests, and `unavailable` containment on timeout/5xx/429.
- Alembic migration `20261213_0060` adds the settings columns, `enrichment_source_states.details`,
  and extends the common-name `source` (`wikidata`) and profile-attribution `provider` (`wikipedia`)
  checks with a guarded downgrade that refuses when rows use the new values. ADR 0024
  ([0024-online-enrichment-sources.md](decisions/0024-online-enrichment-sources.md)),
  [decisions/README.md](decisions/README.md), user guide
  ([reference-data.md](user-guide/reference-data.md)), reviewed export columns, OpenAPI/TS schema,
  and golden pins for `20261213_0060` updated.
- Checks: `make check` EXIT 0 (`doc-links` 485 docs, `ruff format --check` 593 files, `prettier`,
  `ruff check`, `eslint --max-warnings 0`, `mypy` 525 files, `tsc -b`, `make api-check`, backend
  unit 1746 passed / 4 skipped with 90.14% coverage, frontend Vitest 211 files / 1929 passed);
  `./scripts/test-integration.sh` on 6 touched integration suites (45 passed);
  `make test-verification-impact` (96 passed); `python3 ./scripts/check-features.py` (239 valid);
  `make golden-dataset-check` (35 passed); `make golden-dataset-comprehensive-check` (29 passed).
- Review fixes addressed: explicit `scheduled_at` pending marker in `enrichment_source_states.details`
  with per-source `pending` flag (so dismissed suggestions and never-run identities never stay stuck
  on "Checking…"); sticky Commons dismiss per file title; 409 conflict under identity lock when
  accepting a Commons suggestion on an identity that already has a cover photo; `_owner_online_prompt_needed`
  moved into `GET /auth/session` only; Wikidata common-name check under identity lock; same-host
  redirect handling for Wikipedia summaries; direct `Special:FilePath` fallback for Commons
  `image_url` plus browser thumbnail disclosure; `docs/README.md` ADR range updated to `0001`–`0024`.
- Open / deferred: re-review, live rendered-browser check, and batch FULL verification deferred to
  the batch reviewer.

## 2026-12-12 — Batch 17d integration (`ci/batch-17d`)

- Integrated four reviewed sources on `origin/main` `2ceec91c`, in merge order: ENRICHMENT-005
  (`feat/enrichment-005` `1d89d19a`), RECORD-DELETE-002 (`feat/record-delete-002` `9d3646f0`),
  READ-CACHE-001 (`feat/read-cache-001` `f108e66e`) and the overview-cards fix
  (`fix/overview-flash` `60024cc7`, batch id OVERVIEW-FLASH-001, no backlog entry). Every source
  review passed after fixes, so the "review pending" lines in their milestones below are resolved.
- One Alembic migration: `20261212_0059` (ENRICHMENT-005); golden pins refreshed at the source.
- Online sources and a cross-identity enrichment page are deferred to 17d2 (operator decision).
- Evidence: [wf-04-batch-17d.md](release/evidence/wf-04-batch-17d.md); manifest
  [batch-17d.json](release/evidence/batches/batch-17d.json).

## 2026-12-12 — Automatic local enrichment sources (`ENRICHMENT-005`, `feat/enrichment-005`)

- On `origin/main` `2ceec91c` (writer `claude-enrichment-005`). Adding a botanical identity now
  runs every active local source automatically through a small registry
  (`backend/src/florabase/enrichment_sources/`): WFO taxonomy link, then WCVP v16 link, empty
  native range and empty origin distribution. Only empty fields are filled; doubtful cases are
  recorded per source with a plain reason and stay in Taxonomy "Needs review", which now shows
  that stored reason. Cultivars whose only doubt is the species anchor, and homonyms with exactly
  one accepted eligible candidate, are linked instead of reviewed.
- Settings → Data sources has one switch per source (`PUT /enrichment-sources/{key}`, owner); the
  identity Reference tab has a "Sources" panel with per-source status, "Refresh all sources" and a
  per-record exclusion under "Advanced options". Bulk catalog add honours the switches and records
  per-source state. Quick add and import do not run sources yet.
- One Alembic migration `20261212_0059` (`enrichment_source_states` table and
  `application_settings.disabled_enrichment_sources`); golden pins, export registry and reviewed
  export columns updated. ADR 0022. Online sources (Wikimedia, GBIF) and the first-setup online
  switch are deferred to batch 17d2.
- Checks: `make check` (doc links, format, lint, typecheck, API drift, backend unit 1712 passed with
  90.21% coverage, frontend 1906 passed); `make test-integration` 1021 passed with three
  expectation updates afterwards (schema inventory, taxonomy tree query count 2 → 3, acquisition
  concurrency test now upgrades to head because the ORM reads the new settings column), rerun green.
- Independent review (`claude-review-17d-enrichment`): FAIL on one blocker, fixed: the homonym
  rule now refuses a candidate whose authorship mismatches or that differs from the classifier's
  authorship-advised homonym (unit-tested). Also fixed: WCVP no longer reports a WFO review as its
  own result; Taxonomy shows only stored `needs_review`/`not_found` reasons and a manual WFO
  confirm marks the stored state linked; availability errors are contained per source; toggles
  lock the settings row; empty native-range proposals are not kept; Settings shows a loading line;
  the identity Sources panel remounts per identity version. Left as nits: Recheck all counts a
  WFO-excluded identity as ok; bulk WCVP off reports `source_unavailable`; "Refresh all sources"
  reloads only the taxonomy panel. Re-review of the fixes: WCVP review also keeps cross-source
  disagreement reasons (`cross_source_*`) in review.
- Golden pins refreshed for `20261212_0059` (`application_settings` row digest, empty
  `enrichment_source_states`, both canonical digests): `make golden-dataset-check` 35 passed,
  `make golden-dataset-comprehensive-check` 29 passed.
  Batch FULL pending.

## 2026-12-12 — Previewed cascade deletion (`RECORD-DELETE-002`, `feat/record-delete-002`)

- On `origin/main` `2ceec91c` plus the approved design note (writer `claude-record-delete-002`). New
  `florabase.lineage.cascade`: `GET .../{id}/delete-preview` and `DELETE ...?cascade=true` with
  `X-Delete-Preview-Token` for plants, plant groups, seed lots, sowings and cutting lots. The impact
  walk follows `CASCADE_REGISTRY` (every FK into a deletable table, contract-tested); pollen crosses
  are detached, harvest stock is restored only when the conversion reversal is safe, completed field
  capture drafts are discarded, unshared photo files are removed after commit, acquisitions stay.
  Cap 100 primary records, `v1:` sha256 token, children-first delete in one transaction under
  `lock_lineage_writes`. A replayed field capture of a deleted record now answers
  `410 capture_record_gone` (R7). The plain DELETE contract of RECORD-DELETE-001 is unchanged.
- The detail-page delete dialog loads the preview: no dependents keeps the one-step confirmation;
  otherwise it shows the impact tree, updated and kept items, Reverse / Undo and parent-quantity
  hints, and needs the record label typed. ADR 0023. No migration. No result toast (navigation after
  delete is unchanged).
- Checks: backend ruff, mypy, `tests/test_cascade_deletion.py` + `tests/test_material_deletion.py`
  (16 passed), integration `test_cascade_deletion.py` (4 passed: multi-generation tree with cross
  diamond detach, acquisition kept and bulk care undo R4; cap; R3 conversions safe/blocked and
  harvest deletion; API preview, stale 409 and shared/unshared media), Vitest `src/components`
  (160 passed). Full `make check` EXIT 0 (backend coverage 90.18%, Vitest 1905 passed) and full
  `make test-integration` (1026 passed).
- Independent review (`claude-review-17d-delete`): PASS WITH NITS. Fixed: an already reversed
  conversion now takes its compensated disposition with it (integration-tested); the delete
  re-plans harvest restores with locked inventory (`evaluate(lock=True)`) so a concurrent
  disposition cannot be overwritten; crosses that lose a seed lot but stay get
  `refresh_status`; FK races (23503) and deadlocks (40P01) answer `409 delete_preview_stale`;
  a kept conversion raises the parent-quantity warning; cross labels use the cross code; the
  type-to-confirm compares letters and digits only (phone keyboards). Also in this change: the
  provenance-site delete uses the house `ConfirmDialog` instead of `window.confirm`
  (R12-adjacent UI consistency). Left: the 409 body is not a separate OpenAPI model; no result
  toast; "Reverse instead" is a hint, not an action. After the fixes: `make check` EXIT 0 (backend
  coverage 90.17%), integration `test_cascade_deletion.py`, `test_harvest_seed_conversion.py`,
  `test_crosses.py` (58 passed). Batch FULL pending.

## 2026-12-12 — On-device read cache (`READ-CACHE-001`, `feat/read-cache-001`)

- On `origin/main` `2ceec91c` (writer `claude-read-cache-001`). New `frontend/src/cache/readCache.ts`
  wraps `requestJson` for GET reads of collection endpoints (dashboard, plants, plant groups, seed
  lots, sowings, cutting lots, propagation, locations, identities, schedule, events, harvests,
  crosses, acquisitions). Network first; after 400 ms without an answer, or on a network failure, the
  cached copy answers and the network answer refreshes the cache. HTTP errors are never masked.
  Entries live in localStorage keyed by server URL + user id, single records only by UUID (so
  previews such as `acquisitions/accession-preview` are never cached), within a 1.5 M-char budget
  tracked by an index key, oldest evicted first. Any successful write and every session end (web
  or Android sign-out, expiry, 401) clear the cache; a cached copy is returned only while the
  capability is still valid. An open view is not re-rendered by the background refresh: other
  devices' changes appear one visit late. Frontend-only, no migration.
- Independent review (`claude-review-17d-cache`): FAIL on the native sign-out purge, plus regex,
  quota and auth-fence findings; all fixed with tests. Not changed: any `TypeError` still counts
  as a network failure (nit). Re-review: a full storage no longer turns a successful read into
  a failure.
- Checks: ESLint, Prettier, `tsc -b`, Vitest `src/cache` + `src/auth` + `App.test.tsx` (151 passed),
  full `make check` EXIT 0 (1911 frontend tests). Batch FULL pending.

## 2026-12-12 — Overview cards no longer flash on navigation (`fix/overview-flash`)

- Workspace homes (`WorkspaceHome`) and Today (`DashboardOverview`) remount on every route change
  and re-read `/api/v1/dashboard` from scratch, so tiles showed "Loading count…" and the
  "Across …" indicator row appeared late and pushed the tile grid down (web and Android WebView).
  The last summary (and Explore/Sourcing glance extras) is now kept in memory per session
  capability (`WeakMap`, so sign-out or another account never sees it); a revisit paints it at
  once and still re-reads quietly. The cached copy is validated, tied to the local day (no
  yesterday's windows after midnight), and a failed quiet re-read keeps it on screen. The first
  visit after sign-in is unchanged; no backend change.
- Independent review: PASS; its four minor findings (validation, quiet failure, day, tests) are
  applied. Checks: full frontend Vitest (208 files, 1,905 passed, including remount and
  other-session tests), `pnpm lint`, `pnpm typecheck`, `pnpm format:check`. Pending: batch FULL.

## 2026-12-12 — Batch 17c integration (`ci/batch-17c`)

- Integrated four reviewed sources on `origin/main` `9874c037`, in merge order: API-001
  (`feat/api-001-public-api` `39773e9f`), MOBILE-UX-001 slice c (`feat/mobile-ux-001-c`
  `126aa7c1`), PROD-FIX-001 (`fix/prod-fix-001` `c0ff854f`) and the DEV reference cache fix
  (`fix/dev-references-managed` `9c7481b5`). The API-001 and PROD-FIX-001 re-reviews passed, so
  the "pending review" lines in their milestones below are resolved.
- One Alembic migration: `20261212_0058` (API-001).
- Evidence: [wf-04-batch-17c.md](release/evidence/wf-04-batch-17c.md); manifest
  [batch-17c.json](release/evidence/batches/batch-17c.json).

## 2026-12-12 — Stable public API with personal access tokens (`API-001`, `feat/api-001-public-api`)

- From `origin/main` `9874c037` (writer `claude-api-001`). One Alembic migration:
  `20261212_0058_personal_access_tokens` (table `personal_access_tokens`, digest-only storage,
  named constraints, downgrade drops it). ADR [0021](decisions/0021-public-api-and-personal-access-tokens.md)
  and the [public API reference](reference/public-api.md).
- Personal access tokens (`fbt_` prefix, scope `read` or `read_write`, optional expiry, at most 50
  active per owner) are created and revoked in Settings → Account (cookie session + CSRF only).
  A token reaches only the stable operations (`x-florabase-stability: stable`); a read token only
  their GETs. Failures share the login throttle (`pat:<host>` key); `last_used_at` is written in a
  side transaction at 5-minute resolution. A password change can revoke all tokens; the offline
  owner reset always does. Device-session bearers keep reaching internal endpoints.
- `GET /api/v1/openapi-public.json` serves the stable slice; `backend/tests/fixtures/openapi-public-v1.json`
  is the snapshot and `tests/test_public_api_contract.py` fails on breaking changes.
- Stable lists accept opt-in `limit`/`cursor` (operator decision A, 2026-12-12): the body stays an
  array and the next page comes in `X-Next-Cursor` and `Link`. Without parameters the whole list is
  returned, so the web UI and the Android app are unchanged. This closes the unbounded-list finding
  for API clients only; the UI still loads whole lists and gzip stays with `ENG-07`.
- Token tables are excluded from export, golden digest and perf counts; golden pins move to
  `20261212_0058`.
- Checks: `make format-check`, `make lint`, `make typecheck` (mypy 506 files + `tsc -b`),
  `make api-check`, full backend unit suite (1,685 passed, 4 skipped), full frontend Vitest suite
  (207 files, 1,893 passed), integration `test_personal_access_tokens.py` (8 passed),
  `test_device_sessions.py` (11 passed), `test_golden_dataset.py` (35 passed),
  `check-features.py` (234 features), `make doc-links`, `test-verification-impact.py`.
- Independent review (FAIL, fixed): only failed lookups meet the throttle, a non-string cursor
  anchor answers 400, and failures are committed on the request connection instead of a second
  pooled one. Pending: re-review and the batch 17c FULL.
- Batch 17c trial merge: backend unit coverage was 89.76% (token helpers and pagination were
  covered only by integration tests); `tests/test_api_pagination.py` and
  `tests/test_personal_access_tokens_unit.py` add unit coverage.
  The schema inventory test (`test_botanical_identities.py`) now lists `personal_access_tokens`;
  full `make test-integration` on the trial merge had 1 failure there (1021 passed).

## 2026-12-12 — Phone record details and post-scan sheet (`MOBILE-UX-001` slice c, `feat/mobile-ux-001-c`)

- Frontend only, from `origin/main` `9874c037` (writer `claude-mobile-ux-c`); no backend, API or
  migration change. Batch 17c source.
- `RecordHeader` at <= 48rem: one `← parent` link (still `nav "Breadcrumb"`) replaces the trail;
  the primary action and Actions move to a fixed `record-cta-bar` with `data-phone-action-bar`, so
  the bottom bar hides (slice a rule); Actions opens a `BottomSheet` (menu items, Delete last after
  a divider). `RecordTabs` keeps the current tab in view horizontally without scrolling the page;
  tabs, Add photo and `PhotosDropZone` buttons get 44 px phone targets. Desktop is unchanged.
- Post-scan sheet: Add Journal entry, Take photo, Move…, Scan next pinned in that order; Print
  label below. `recordContext` links the canonical `?tab=activity`.
- Share sheet: record search debounced (180 ms, like the command palette); the unwired
  `onStartFieldCapture` prop is replaced by a "New field capture with this photo" button (shown
  when the server offers field capture) that hands the photo to `FieldCaptureScreen` in memory
  (`field-capture/sharedPhoto.ts`).
- Independent review (PASS with should-fix items, fixed): the shared photo also reaches an
  already open Field capture screen (subscriber), skips a leftover text draft, and the CTA bar
  scrolls with the page on short phone viewports (<= 30rem tall), like the bottom bar.
- Checks: `tsc -b`, `eslint . --max-warnings 0`, `prettier --check .`, full frontend Vitest suite
  (207 files, 1,899 passed), including the new `components/detail/RecordDetailPhone.test.tsx`,
  share-sheet, post-scan and Field capture hand-off cases. Pending: device pass at 360/390 px and
  the batch 17c FULL.

## 2026-12-12 — Production feedback quick fixes (`PROD-FIX-001`, `fix/prod-fix-001`)

- From `origin/main` `9874c037` (writer `claude-prod-fix`); no migration, no OpenAPI change.
  Source: Alessandro's beta.13 production feedback of 2026-12-12, points P1-P6 (P7-P15 are
  scheduled in 17d/17f).
- P1: `dmsToDecimal` returns 6 decimals; `ProvenanceSiteWrite` and `FieldCaptureDraftPosition`
  round latitude/longitude to 6 decimals (`quantize_coordinate`) instead of refusing them. CSV
  import of provenance sites reuses the schema, so rows with more decimals are now rounded too
  instead of refused; out-of-range values (for example `1e30`) still answer 422.
- P2: the taxonomy review renders above the candidate list and takes focus.
- P3: the GBIF provider maps every `httpx.TransportError` to "temporarily unavailable"; the
  occurrence overlay uses `noWrap` + world `bounds`, the map `maxBounds`, and no wheel zoom.
- P4: New supplier hides the directory and results; the form is full width.
- P5: Purchase context ticks Use Order date by default when the lot date is unknown.
- P6: segmented control styles show the selected cover source; Source/page URL is optional;
  "Identity covers" label. The privacy confirmation stays because the server can still save a
  cover as an external reference when the download fails.
- Independent review (FAIL, fixed): a value too large to quantize now falls through to the
  422 range check instead of a 500.
- Checks: `make format-check`, `make lint`, `make typecheck` (mypy 499 files + `tsc -b`),
  `make test-backend` (1,679 passed, 4 skipped, 90.11% coverage), full frontend Vitest suite
  (206 files, 1,894 passed), `check-features.py` (234 features), `make doc-links`. Pending:
  independent review and the batch 17c FULL.

## 2026-12-12 — DEV reference cache reports ready (`fix/dev-references-managed`)

- DEV Settings → Data sources showed WFO and WCVP v16 as **manual**: `compose.dev.yaml` pins
  explicit cache paths outside the managed state directory, and the pre-BOTANY-003 (legacy v1)
  WCVP v16 index is now refused. For the `dev` role only, `scripts/workflow_environment.py` sets
  `FLORABASE_REFERENCES_STATE_DIR=/app/src/.source-cache` and defaults
  `FLORABASE_REFERENCES_SETUP=auto` (shell override wins); `compose.dev.yaml` interpolates both
  with the application defaults, so Quality/Review/UAT/Sourcing are unchanged. The managed worker
  then rebuilds the legacy v16 index in place. Docs: `docs/develop/dev-references.md`.
- Checks: `scripts/test-environment-workflow.py` (45 passed, including the new dev-only reference test),
  `make workflow-check`; in-container status simulation on DEV gave WFO `ready`, v16 `preparing`.
  Canonical FULL pending with the next batch.

## 2026-12-12 — Batch 17b integration (`ci/batch-17b2`)

- Integrated five reviewed sources on `origin/main` `15dcb2c4`, in merge order: Alpine SQLite pin
  (`fix/backend-sqlite-cve` `f58c1e2c`), Android PR build and Dependabot coverage
  (`ci/android-pr-build` `07ec2393`), BOTANY-003 (`feat/botany-003` `a008f4a6`), PHOTO-RESIZE-001
  (`feat/photo-resize-001` `b947375b`) and MOBILE-UX-001 slices a + b (`feat/mobile-ux-001-shell`
  `417ca524`, which contains `eb8ceec5`). Replaces the `ci/batch-17b` candidate (PR #258), whose
  release rehearsal blocked on the SQLite findings.
- One Alembic migration: `20261208_0057_profile_field_provenance` (BOTANY-003).
- Evidence: [wf-04-batch-17b2.md](release/evidence/wf-04-batch-17b2.md); manifest
  [batch-17b2.json](release/evidence/batches/batch-17b2.json).

## 2026-12-12 — Pin Alpine SQLite 3.54.1-r0 in the backend image (`fix/backend-sqlite-cve`)

- The batch 17b release rehearsal (PR #258) blocked on three HIGH Trivy findings in the backend
  runtime image after the vulnerability database updated: CVE-2026-119373, CVE-2026-119374 and
  CVE-2026-119379 in `sqlite-libs` 3.53.4-r0 (fixed in 3.54.1-r0, available in Alpine v3.24 main).
- `backend/Dockerfile` runtime now pins `sqlite-libs=3.54.1-r0` on the existing Alpine pin line;
  the base digest is unchanged. Frontend and PostgreSQL images were not flagged.
- Checks: `docker build --target runtime backend` (installs `sqlite-libs-3.54.1-r0`) and Trivy 0.69.3
  on the saved image: 0 HIGH or CRITICAL findings.

## 2026-12-11 — Phone navigation shell and phone directories (`MOBILE-UX-001` slices a + b, `feat/mobile-ux-001-shell`)

- Frontend and Capacitor plugins only, from `origin/main` `15dcb2c4` (writer `claude-mobile-ux-001`);
  no backend, API or migration change. Batch 17b source: no FULL of its own.
- Slice (a): 5-slot phone bottom bar (Today, Collection, centre Record, Activity, More); More
  `BottomSheet` with account, Appearance, Reminders (app), every Explore / Sourcing / Settings page
  and Sign out; 52 px header with the workspace title, Search and Scan; section strip hidden on
  Today and record pages, current pill scrolled into view; `#/quick-add` and `#/field-capture`
  highlight Collection; `[data-phone-action-bar]` replaces the bottom bar; shared
  `components/BottomSheet.tsx` on `TaskDialog`; Android Back stack (`mobile/backButton.ts`,
  `dismissTopLayer` in `controlLayers.ts`); status bar / `theme-color` sync; light haptics (Record,
  decoded scan; off with reduced motion); Back restores the scroll position; first-boot "Can’t
  reach your server" screen with Retry / Change server.
- Slice (b): one-row phone directory toolbar (search + Filter & sort with count) opening a
  Filter & sort `BottomSheet` (view, sort, filters, saved views, Reset / Done); compact card rows
  with ≥ 44 px controls. Desktop toolbars and drawer unchanged.
- New pinned plugins in `mobile/`: `@capacitor/status-bar` 8.0.4 and `@capacitor/haptics` 8.0.2
  (MIT, no Google Play Services); haptics adds the normal `VIBRATE` permission, now allowlisted in
  `scripts/test-beta-runtime.py`. `frontend/package.json` still has no `@capacitor/*`.
- Checks: `tsc -b`, `eslint .`, `prettier --check .`, Vitest 204 files / 1876 tests, `pnpm build`,
  `make test-beta-runtime` (also against the merged debug manifest), `make test-verification-impact`,
  `make doc-links`, `scripts/check-features.py`, `make mobile-android-debug` (BUILD SUCCESSFUL).
- Review fix (F1): fullscreen map/diagram (`useFullscreen`) and the demo tour now `preventDefault()`
  the Escape they use, so Android Back only leaves fullscreen / closes the tour instead of also
  navigating; covered in `mobile/backButton.test.ts` (Vitest 1877 tests after the fix).
- Not done here: a real-data visual pass at 360 / 390 px (no DEV session in the browser pane) and the
  on-device pass (Back, status bar, haptics, safe areas); the plan's optional swipe-left row actions
  and pull-to-refresh are not implemented.

## 2026-12-09 — Android PR build and Dependabot coverage (`ci/android-pr-build`, batch 17b)

- New `.github/workflows/mobile-android-pr.yml`: on PRs touching `mobile/**`,
  `frontend/src/mobile/**`, `frontend/package.json` or `frontend/pnpm-lock.yaml` it builds the
  frontend, type-checks `mobile/`, runs `cap sync android` and `./gradlew assembleDebug` (JDK 21
  temurin, SHA-pinned actions, no signing, no secrets). Path-filtered, so signal only and never a
  required check (recorded in `verification-and-gates.md`).
- `.github/dependabot.yml` now covers `docker` in `/backend`, `/frontend`, `/postgres` (the old `/`
  entry matched no Dockerfile), `github-actions /`, `npm /mobile`, `gradle /mobile/android` and
  `pip /release`, all weekly with minor/patch grouped; `scripts/test-dependabot-policy.mjs` asserts
  the exact seven entries. Baseline doc records the signal-only sweep and the base-image drift step.
- `backend/pyproject.toml` `requires-python = ">=3.14,<3.15"` (code uses `uuid.uuid7`; lock headers
  unchanged). Removed stale `golden_prefixes` `scripts/attachment_artifacts.py` and `backend/uv.lock`.
- Checks: `make test-verification-impact`, `make workflow-check` (includes the Dependabot policy),
  `make doc-links`, `python3 scripts/check-features.py`. The workflow itself first runs on the batch PR.

## 2026-12-09 — Photo size on the device and uploads off the event loop (`PHOTO-RESIZE-001`, batch 17b)

- Settings → Media → **This device**: "Photo size when taking or adding photos" (Original, Large
  4096 px, Standard 2560 px default, Small 1600 px), per device in `localStorage`. Shared helper
  `frontend/src/photos/resizePhoto.ts` (no new dependency) decodes with EXIF orientation, re-encodes
  JPEG 0.85 (transparent PNG stays PNG), keeps photos that already fit, falls back to the original on
  any decode/encode failure. Applied when chosen in Field capture / Save for later / outbox edit
  (with "Preparing photo…", GPS fallback read from the original), post-scan Take photo, and before
  validation in record photo upload and Share to Florabase. Sample 4000×3000 JPEG (q92, Pillow proxy
  for the browser encoder): 3.86 MiB → 1.34 MiB at 2560 px.
- FIELD-OUTBOX-001 follow-ups: an outbox entry whose record exists (`remoteId`) edits photo only with
  an explanatory note; the user guide says sign-out is unavailable offline.
- Code-audit fix: photo/attachment/media/collection-photo/field-capture/sheet-import upload handlers
  are plain `def` endpoints reading the spooled upload synchronously; CSV import runs parse + DB in
  one `run_in_threadpool` call. New `test_upload_event_loop.py` proves `/api/v1/health` answers while
  a slow image validation runs. External-botany endpoints stay async (their slow part is HTTP).
- Registered `PHOTO-RESIZE-001` after `FIELD-OUTBOX-001` (`implemented`, `best-effort`). ADR 0019 §6,
  user guide and `docs/operate/mobile.md` updated.
- Checks: backend ruff/format/mypy, `pytest -m "not integration"` (1667 passed, coverage 90.01%),
  focused integration (attachments, media copies, shared/supplier media, field captures, CSV and
  sheet import, primary photo: 77 passed); frontend tsc, eslint, prettier, Vitest (1864 passed),
  build, `make api-check`, `make test-beta-runtime`, `check-features.py`, `make doc-links`.
- Review fix (F1): Media → Add / Take photo (`MediaEditor`) now resizes before validation and
  upload too; `MediaScreen.test.tsx` asserts the resized file is uploaded. Frontend gate re-run:
  `tsc -b`, `eslint .`, `prettier --check .`, Vitest 201 files / 1864 tests, `pnpm build`.
- Batch 17b FULL fix: the upload handlers are synchronous now, so the golden, review v5 and UAT
  fixture scripts call `upload_asset`, `set_local_identity_cover` and `save_copy` directly instead of
  through `asyncio.run` (the integration stage failed with "an awaitable is required").

## 2026-12-08 — Local WCVP profile enrichment and text-field provenance foundation (`BOTANY-003`)

- On `feat/botany-003` rebased onto `origin/main` `15dcb2c4` (writer `neon-botany-003`; one Alembic
  migration `20261208_0057_profile_field_provenance.py`; zero runtime network calls; `BOTANY-003`
  re-scoped in `docs/features.json` as `implemented` and moved to `best-effort` in
  `docs/release/scope-v1.json`; amended [ADR 0016](decisions/0016-catalog-auto-enrichment.md)).
- Local WCVP index v2 & upgrade path (`backend/src/florabase/native_range_enrichment/{source,snapshot}.py`,
  `reference_setup/{state,worker}.py`):
  - Extended `taxa` in the WCVP SQLite contract (`SCHEMA`, both v16 and v15) with `geographic_area`,
    `lifeform_description`, and `climate_description` while keeping `Taxon` unchanged so existing
    PostgreSQL `wcvp_links` and `native_range_proposals` JSONB stay valid.
  - Added `WcvpSource.profile_facts(external_id)` with synonym-to-accepted resolution,
    `SourcePreparingError` during managed v16 rebuild of a legacy v1 index, legacy-v1 in-place
    CLI overwrite in `check_destination()` (both v15 and v16), and `retrieved_at` carryover when
    replacing a legacy-v1 index of the exact same release and archive checksum so existing confirmed
    `WcvpLink` rows stay valid without re-confirming.
  - Measured real WCVP v16 v2 index from pinned `wcvp.zip`: archive `88,179,649` bytes, index
    `978,141,184` bytes (`WCVP_V16_EXPECTED_INDEX_BYTES = 980_000_000`), build `25.5 s` (`52.9 s`
    total with download on desktop). Documented automatic and manual/CLI upgrade paths in
    `CHANGELOG.md` and `docs/user-guide/reference-data.md`.
- Generic profile text-field provenance & WCVP enrichment (`backend/src/florabase/botanical_profiles/`,
  `botanical_identities/{service,reconciliation}.py`, `reference_catalog/{schemas,bulk,api}.py`,
  `data_export/registry.py`, `backend/alembic/versions/20261208_0057_profile_field_provenance.py`):
  - Added immutable `botanical_profile_field_applications` (with `guard_profile_field_application`
    `BEFORE UPDATE OR DELETE` trigger, `provider IN ('wcvp')` allowlist, `VARCHAR(2048)` URLs, and
    trimmed/control-char length constraints) and current-state `botanical_profile_field_attributions`
    (with `modified` recomputed via canonical `hash_profile_text()` on every PUT, `422`
    `profile_attribution_verbatim_clear` on verbatim clear, `409` stale check on Apply, identity
    delete guard, duplicate-identity merge propagation, and `data_export` registration + reviewed
    columns).
  - Added `GET /api/v1/botanical-identities/{id}/profile/enrichment/wcvp` (preview `origin_distribution`
    proposal + display-only `lifeform` / `climate` traits read at request time without persisting in
    PostgreSQL) and `POST /api/v1/botanical-identities/{id}/profile/enrichment/apply` (owner-only,
    CSRF + `FLORABASE_DEMO_READONLY` guarded).
  - Extended `POST /api/v1/botanical-identities/from-catalog` (`apply_native_range` reused under UI
    label **Fill from local reference data**) to fill `origin_distribution` when empty inside an
    inner savepoint, reporting per-row `origin_distribution_status`.
- Frontend & i18n (`frontend/src/botanical-profiles/`, `reference-catalog/ReferenceCatalogScreen.tsx`,
  `i18n/locales/en/{botanicalProfiles,referenceCatalog}.json`):
  - Added `ProfileFieldAttributionLine`, responsive 390 px `WcvpOriginProposalDialog` (`TaskDialog`),
    display-only **Reference traits** block (visible in demo read-only, hidden when unlinked or
    unavailable), and **Replace with my own text** pre-save clear + undo in `BotanicalProfilePanel`.
  - Updated `backend/openapi.json`, `frontend/src/api/schema.d.ts`, `scripts/verification-impact.json`,
    and refreshed golden dataset baselines (`smoke` and `comprehensive`) for `20261208_0057`.
- Completed by writer `claude-botany-003` after a 2026-12-09 operator takeover: unit test for the
  enrichment write path, Replace guards and empty-only fill (unit coverage 90.10%, gate 90%); docs-only
  scope record (MOBILE-001..005 and BOTANY-003 `post-1.0` -> `best-effort`, `scope-v1.md` section 4
  deferred list, roadmap "Delivered since" table). No `THIRD-PARTY-NOTICES.md` change: BOTANY-003
  reads only the already-listed Kew WCVP index.
- Checks run: unit suite (1676 passed, 4 skipped), `ruff check`, `ruff format --check`, `mypy`,
  `scripts/check-features.py`, `scripts/check-doc-links.py`. Canonical FULL still pending.

## 2026-12-08 — Batch 17a integration (`ci/batch-17a`, beta.14)

- Integrated three reviewed sources on `origin/main` `b7f497b5`, in merge order: NAMES-001 +
  IMPORT-003 (`feat/names-layouts-001` `554a0343`), MOBILE-UX-001 Phase 1 design docs
  (`docs/mobile-ux-001` `624d1440`, docs only) and WHATS-NEW-001 (`feat/whats-new-001` `ca5ec17b`,
  which contains the earlier NAMES-001 tip `32c12e09` for `CHANGELOG.md` and `docs/progress.md`).
- One Alembic migration: `20261208_0056_botanical_names_and_supplier_place` (NAMES-001: multilingual
  common names table with NULL-language backfill, `authorship` / `trade_name` / `cultivar_group` on
  botanical identities, optional `suppliers.geographic_place_id`). ADR 0020.
- Evidence: [wf-04-batch-17a.md](release/evidence/wf-04-batch-17a.md); manifest
  [batch-17a.json](release/evidence/batches/batch-17a.json).

## 2026-12-08 — Post-update "What's new" highlights popup (`WHATS-NEW-001`, `feat/whats-new-001`)

- Frontend-only implementation on `feat/whats-new-001` from `origin/main` `b7f497b5` (writer
  `neon-whats-new-001`; zero backend or migration changes; registered right after `ABOUT-001` in
  `docs/features.json` as `implemented` and `"best-effort"` in `docs/release/scope-v1.json`).
- Added `frontend/src/whats-new/` (`releases.json` pre-filled with `0.1.0-beta.14` TODO
  placeholders for release prep, `releases.ts`, `state.ts`, `storage.ts`, `deferral.ts`,
  `WhatsNewDialog.tsx`, `WhatsNewLayer.tsx`, `whats-new.css`) and i18n catalog
  `frontend/src/i18n/catalogs/whatsNew.ts` (`locales/en/whatsNew.json`).
- Version authority: installed APK version (`getAppVersion()`) on Android native (never
  `server_version`) and running bundle version on web/PWA; per-device seen/opt-out storage via
  `@capacitor/preferences` on Android and `localStorage` on web/PWA.
- Deferral blockers wired into `UpdateNotice`, `NativeUpdateBanner`, `NativeShareLayer`, and
  `NativeScanLayer`; suppressed in `demoReadOnly`; fresh installs seed silently; multi-version
  upgrades group newest-first capped at 3 inline.
- Added **"Show 'What's new' after updates"** toggle and **"View what's new"** button in
  `Settings → About` (`AboutScreen.tsx`), updated
  [release-publication-preflight.md](security/beta-distribution-001/release-publication-preflight.md)
  with the `releases.json` release-prep step, added `CHANGELOG.md` Unreleased entry, and
  registered `frontend/src/whats-new/whatsNew.test.tsx` in `scripts/verification-impact.json`.

## 2026-12-08 — Botanical names model & additive CSV contract (`NAMES-001`, `IMPORT-003`, `feat/names-layouts-001`)

- Implemented `NAMES-001` and `IMPORT-003` on `feat/names-layouts-001` from `origin/main` `b7f497b5`
  (writer `neon-names-layouts-001`, batch 17a source; one Alembic migration `20261205_0055` →
  `20261208_0056_botanical_names_and_supplier_place`, [ADR 0020](decisions/0020-botanical-names-and-csv-compatibility.md)).
- `NAMES-001`: added `botanical_identity_common_names` with uniqueness and single-preferred-per-language
  constraints and NULL-language backfill, `botanical_identities.{authorship, trade_name,
  cultivar_group}`, and `suppliers.geographic_place_id`. Implemented deterministic R1 display cache,
  R2 non-destructive legacy `common_name` write, D1 one-click unlabelled common-names language
  assignment in Settings → Data sources, WFO link confirm authorship autofill without staleness, R8
  Search/Explore matching preserving exact-scientific-name-first ranking, ICNCP display formatting,
  repeatable common-names UI across create/edit/shared dialog/Quick add, inline operator synonym
  management on identity pages, and optional Supplier geographic place picker.
- `IMPORT-003`: split CSV headers into required/optional (missing optional = blank, unknown
  rejected, pre-IMPORT-003 templates unchanged), added new columns across `botanical-identities`,
  `suppliers`, `seed-lots`, `plants`, `plant-groups`, added `provenance-sites` and `orders` CSV
  kinds, verified export → import → export round-trips for all 8 kinds, extended `import_wizard`
  with acquisition/`common_names`/`trade_name` EN/IT synonyms, and documented Compatibility from 1.0.
- Registered `NAMES-001` (after `TAXONOMY-002`) and `IMPORT-003` (after `IMPORT-002`) in
  `docs/features.json` and as `best-effort` in `docs/release/scope-v1.json`; updated data export
  registry, `reviewed_columns.json`, golden pins, `verification-impact.json`, OpenAPI/schema types,
  domain model, import-export docs, and `CHANGELOG.md`.

## 2026-12-07 — v0.1.0-beta.13 release preparation

- On `docs/release-beta-13` from `origin/main` `76bc9478` (writer `neon-release-beta13`; no product
  code, no migration). Version surfaces move to `0.1.0-beta.13` (`release/inputs.json`, backend
  package and module, frontend and mobile packages, both Dockerfiles, OpenAPI `info.version`). A new
  `v0.1.0-beta.13` CHANGELOG entry covers the FIELD batch (`FIELD-CAPTURE-001`, `FIELD-OUTBOX-001`,
  `TAXONOMY-004`, `DEPS-2026-12`, `REHEARSAL-PG-001`) and `UI-POLISH-008`, with beta.12 upgrade
  notes: one database migration (`20261129_0054` → `20261205_0055_field_captures`), PostgreSQL
  unchanged (`18.6-alpine-florabase.7`), `compose.yaml` unchanged, and removal of any temporary
  `release-upgrade-from.json` bind-mount before upgrading. `docs/archive/BETA-DATA-001/beta-data-001.md`
  names beta.13.
- Fixed the `v0.1.0-beta.12` upgrade-guard issue: bumped `backend/alembic/release-upgrade-from.json`
  from `0.1.0-beta.6` / `20261110_0047` to `0.1.0-beta.12` / `20261129_0054`, added a fail-closed
  guard (`require_upgrade_from` / `python3 scripts/beta_release.py upgrade-from`) wired into release
  preflight, hosted rehearsal (`beta-release-rehearsal.yml`) and protected publication
  (`beta-images.yml`, both with explicit `fetch-tags: true`), added unit tests in
  `scripts/test-beta-images.py`, and documented the release-prep check in
  [release-publication-preflight.md](security/beta-distribution-001/release-publication-preflight.md).
- `docs/release/scope-v1.md` names `v0.1.0-beta.12` as the current upgrade baseline. Records the
  missing beta.12 publication evidence in
  [beta-12-publication.md](release/evidence/beta-12-publication.md) (Release API, GHCR tags,
  attestation statements, signed APK attached by run `47545659150` attempt 2 after a Maven Central
  HTTP 429 on attempt 1, and the upgrade-guard known issue and workaround).
- Per-beta progress rotation: milestones older than the `v0.1.0-beta.12` release-prep entry move
  verbatim to [archive/progress/v0.1.0-beta.12.md](archive/progress/v0.1.0-beta.12.md), linked from
  the archive header line.
- No feature status changes. Tag, protected publication and beta.13 publication evidence remain
  operator actions.

## 2026-12-07 — Record detail pages redesign (`UI-POLISH-008`, `feat/ui-polish-008`)

- Frontend-only redesign of every Collection, Sourcing and Botanical identity detail page on
  `feat/ui-polish-008` from `origin/main` `f0f26a01` (writer `neon-ui-polish-008`, zero backend
  or migration changes; registered right after `RECORD-DELETE-001` in `docs/features.json` as
  `implemented` and `best-effort` in `docs/release/scope-v1.json`).
- Shared detail grammar (`frontend/src/components/detail/` + `conflictMessages.ts`):
  - `RecordHeader` & `RecordActions` (inline square photo thumbnail or `Add photo` placeholder,
    one primary action per record type, one `Actions ▾` menu with `Delete…` last after a separator,
    single-line collapsed header on non-Overview tabs, no repeated section actions, no header
    lineage strip).
  - `RecordTabs` (roving keyboard focus, `window.history.replaceState` on tab switches, legacy tab
    ID aliases including `RECORD-DELETE-001` blocker deep links).
  - `FactsList` & `IdentificationFact`, `ActivityTimeline` (50-entry client-side `Show more`),
    `RecordTable` (dense rows with row `⋯` menus), `LineageChain` (retiring `PropagationPath` and
    `LineageStrip`), `PhotosDropZone`, and centralized 409 conflict code catalog mapping.
- R1–R7 compliance across all detail pages:
  - R1 one-`<h1>`-per-route contract (`WorkbenchShell` brand is non-heading `wb-brand`; verified by
    `HeadingContract.test.tsx`).
  - Collection: Seed lot, Sowing (including R5 explicit click + confirm Germination `Align`
    refreshing header counts), Vegetative lot & Propagation attempt (including `?tab=` route sync),
    Plant & Plant group (Journal renamed to `Activity` merging events, moves and planned work;
    deleted dead `plant-back` bar), Harvest (with Converted lots table) and Location.
  - Sourcing: Order detail (supplier/date/total in header subtitle, no always-visible Remove block,
    disabled-when-linked Delete in `Actions ▾`) and Acquisitions empty state.
  - Explore: Botanical identity (`Overview`, `Collection`, `Reference`, `Maps`, `Photos`,
    `Activity`; R3 scoped `common_name` slot for `NAMES-001` and single-identity TAXONOMY-004
    `Recheck`; R4 immediate local-data `IdentityMaps` with zero remote GBIF calls on mount).
  - R7 fixes: `#/seed-lots` → `#/seeds`, `harvest_event_owned` in `EventJournal.tsx`, and dead
    media/species-distribution CSS deleted.
- Updated [ui-contract.md](develop/ui-contract.md) and affected [user-guide](user-guide/README.md)
  pages. Stopped at READY for independent review before canonical `verify-full`.

## 2026-12-07 — FIELD batch integration (`ci/batch-field`, beta.13)

- Integrated five gated sources on `origin/main` `b5a1d7c5`, in merge order: DEPS-2026-12
  (`fix/deps-2026-12` `bb0e5936`), TAXONOMY-004 (`feat/taxonomy-004-recheck` `561df71e`),
  FIELD-CAPTURE-001 (`feat/field-capture-001` `1b7d1ff1`), FIELD-OUTBOX-001
  (`feat/field-outbox-001` `3979ee15`, stacked on FIELD-CAPTURE-001 and containing the deps merge
  for `frontend/package.json` and `frontend/pnpm-lock.yaml`) and REHEARSAL-PG-001
  (`fix/rehearsal-published-postgres` `d5571e52`, release rehearsal reuses the published
  PostgreSQL image).
- The first candidate's PR #251 was closed: its required `rehearse` check failed on a PostgreSQL
  rebuild drift of the already-published `18.6-alpine-florabase.7`, which REHEARSAL-PG-001 fixes.
- One Alembic migration: `20261205_0055_field_captures` (FIELD-CAPTURE-001: idempotency ledger,
  `field_capture_drafts`, provenance-site coordinate index).
- Evidence: [wf-04-batch-field.md](release/evidence/wf-04-batch-field.md); manifest
  [batch-field.json](release/evidence/batches/batch-field.json).

## 2026-12-07 — Rehearsal reuse of published PostgreSQL image (`fix/rehearsal-published-postgres`)

- On `fix/rehearsal-published-postgres` from `main` `b5a1d7c5` (FIELD batch base; writer
  `neon-rehearsal-pg`; no product code or migration).
- Root cause: `scripts/publish-beta-images.py` in rehearsal mode always rebuilt PostgreSQL in a
  disposable registry and required the rebuilt digest to match `release/inputs.json`, even when the
  pinned version (`18.6-alpine-florabase.7`, published 2026-12-05 in `v0.1.0-beta.12`) was already
  published in GHCR. Upstream Alpine package republishes at the same version caused `rehearse` to
  fail on PRs (e.g. run `47776392105` on batch PR #251).
- Changes:
  - `scripts/publish-beta-images.py`: added anonymous pull-only GHCR lookup
    (`published_postgres_status`) and `copy_published_postgres`. In rehearsal mode, when the pinned
    PostgreSQL version is already published in GHCR, rehearsal copies it by its pinned
    `index_digest` into the disposable registry, verifies both `index_digest` and `platform_digest`
    against `release/inputs.json`, and runs Trivy/SBOM/smoke on those exact bytes without
    rebuilding. When the version is absent (a new `.N`), rehearsal keeps the existing rebuild and
    reproducibility gate. GHCR errors, digest mismatches, or missing pinned digests fail closed
    without falling back to a rebuild.
  - `scripts/beta_release.py` and `.github/workflows/postgres-reproducibility.yml`: added
    `postgres-identity --report-drift` (prints drifted digests and `/lib/apk/db/installed` package
    checksums without failing) and a separate non-required informational workflow
    `postgres-reproducibility.yml` on `schedule` (weekly) and `workflow_dispatch` so
    published-identity reproducibility never blocks PRs (`.github/workflows/beta-release-rehearsal.yml`
    unchanged).
  - `scripts/test-beta-images.py`: added unit tests covering published-copy (no rebuild),
    absent-rebuild, GHCR error fail-closed, and published digest mismatch fail-closed.
  - Docs: updated [postgresql-image.md](security/beta-distribution-001/postgresql-image.md),
    [release-publication-preflight.md](security/beta-distribution-001/release-publication-preflight.md)
    (including the operator rule never to add ruleset `bypass_actors`), and
    [alpine-openssl-busybox-2026-12/README.md](security/beta-security-001/alpine-openssl-busybox-2026-12/README.md).

## 2026-12-06 — Offline outbox for field captures and drafts (`FIELD-OUTBOX-001`)

- On `feat/field-outbox-001` from `feat/field-capture-001` (`1b7d1ff1`; writer
  `neon-field-outbox-001`; zero backend or schema changes; `FIELD-OUTBOX-001` registered right
  after `FIELD-CAPTURE-001` in `docs/features.json` as `implemented` and in
  `docs/release/scope-v1.json` as `best-effort`;
  [ADR 0019](decisions/0019-field-capture-offline-outbox.md),
  [guide](features/collection/field-capture.md),
  [user guide](user-guide/daily-use.md),
  [mobile](operate/mobile.md),
  [PWA](operate/pwa.md)).
- Shared IndexedDB outbox (`frontend/src/field-capture/outbox/{types,db,lock,sender,context,OutboxProvider}.ts[x]`):
  - Zero-plugin IndexedDB (`florabase-field-outbox` v1) with separate `entries`, `photos` (raw
    `ArrayBuffer` + MIME reconstructed to `Blob`), `references`, and `meta` stores scoped strictly
    by `(serverUrl, userId)` and re-checked before every HTTP call; atomic entry+photo write,
    `navigator.storage.persist()` best-effort, `QuotaExceededError` sent-row prune + retry without
    losing form state, and `validateImageFile` + `cleanupCapturedPhotoIfNative` integration.
  - Shared capture/draft sender with Web Locks (`ifAvailable: true`) + atomic IDB lease fallback
    (45 s TTL) and `BroadcastChannel` sync; crash recovery for stuck `sending` entries (`pending`
    or `photo_pending`); bounded timeouts (15 s create, 60 s photo) queueing on network/timeout
    with the same `Idempotency-Key` (never queueing on 4xx); exponential backoff on network/5xx
    (escalating `503 taxonomy_unavailable` to `needs_attention` after 24 h); `401` pause +
    same-scope resume; `409`/`422`/`404`/`410` `needs_attention` handling; native missing-capability
    hold; metadata-only `sent` retention (24 h, max 20/scope, excluded from badges, photo deleted
    immediately).
- Offline form, UI, PWA prefetch & Android offline cold start:
  - `FieldCaptureScreen` loads cached slim references (or free-text empty-list fallback with
    optional location), scopes `sessionStorage` text drafts by `(serverUrl, userId)`, supports
    `?outbox=<id>` edit with key rotation, and links to `FieldOutboxScreen` (`#/field-capture/outbox`).
  - Waiting badges in `FieldCaptureScreen`, `RecordSheet`, and mobile bottom bar **Record**, plus a
    waiting-drafts banner in `FieldCaptureDraftsScreen`; sign-out, server-change, and forget-server
    confirm dialogs warn with the unsent count and **Cancel** without deleting unsent entries.
  - PWA keeps `/sw.js` and `PWA-001` invariants untouched while prefetching Field capture, To
    complete, and Outbox chunks once signed in. Android supports offline cold start from cached
    non-secret session/capability metadata strictly on network errors with a locked auth gate
    (`capability.isAuthorized() === false`), allowing only Field capture and Outbox until live
    `getSession()` succeeds.
- Added `fake-indexeddb@6.2.9` as a pinned `devDependency` in `frontend/package.json` +
  `frontend/pnpm-lock.yaml` (zero production bundle impact) and Vitest suites in
  `outboxStore.test.ts`, `outboxSender.test.ts`, `FieldCaptureOutbox.test.tsx`, and
  `offlineAuthAndSignOut.test.tsx`.

## 2026-12-06 — Bulk taxonomy recheck ("Recheck all") (`TAXONOMY-004`)

- On `feat/taxonomy-004-recheck` from `origin/main` `b5a1d7c5` (writer `neon-taxonomy-004`; no
  Alembic migration; `TAXONOMY-004` registered right after `TAXONOMY-003` in `docs/features.json`
  as `implemented` and in `docs/release/scope-v1.json` as `best-effort`; documented in
  [collection-taxonomy.md](features/explore/collection-taxonomy.md)).
- **Backend**:
  - Added synchronous `POST /api/v1/taxonomy/recheck/preview` (owner-only) and
    `POST /api/v1/taxonomy/recheck/apply` (owner + CSRF) in `backend/src/florabase/taxonomy/api.py`,
    backed by `backend/src/florabase/taxonomy/recheck.py` and schemas in
    `backend/src/florabase/taxonomy/schemas.py`.
  - Reuses `florabase.botanical_matching` (`discover_and_classify` + shared
    `is_synthetic_golden_candidate` extracted in `botanical_matching/classifier.py` and reused by
    `reference_catalog/bulk.py`), `taxonomy.service.confirm`, and
    `native_range_enrichment.service.{confirm_link,propose,apply}`.
  - Produces orthogonal per-identity outcomes (`ok`, `refresh`, `link`, `wcvp`, `review`,
    `unavailable`) with a 5,000-identity cap (HTTP 409 suggesting `represented` when `"all"`
    exceeds the cap), stateless 15-minute HMAC confirmation token bound to session, snapshot
    checksums, and canonical actions, and per-identity commit with canonical lock ordering
    (`GeographicPlace` before `BotanicalIdentity`).
  - Preserves existing `evidence.method` on `refresh` while recording `evidence.last_recheck`
    (`method: "bulk_recheck"`, timestamp, WFO version); writes `method: "bulk_recheck"` only on
    new `link` confirmations; never mutates names, merges identities, deletes links, or overwrites
    non-empty native ranges (ADR 0016); reports `wcvp_follow_up_count` after Apply; refused in
    `FLORABASE_DEMO_READONLY=true`.
  - Regenerated `backend/openapi.json` and `frontend/src/api/schema.d.ts` (`make api-check` clean).
- **Frontend**:
  - Added `frontend/src/taxonomy/TaxonomyRecheckDialog.tsx` and API client helpers in
    `frontend/src/taxonomy/api.ts` (scope summary, counts, outcome toggles, expandable review list
    with `#/botanical-identities/<id>?tab=taxonomy` deep links, 250-row client chunking for large
    collections, and post-apply WCVP follow-up **Recheck again** flow).
  - Wired **Recheck all** buttons in `frontend/src/taxonomy/TaxonomyScreen.tsx` (`scope:
    "represented"`) and `frontend/src/settings/DataSourcesScreen.tsx` (`scope: "all"`, when WFO is
    available), hidden in demo read-only mode, with EN catalog entries in
    `frontend/src/i18n/locales/en/{taxonomy,settings}.json`.
- **Tests & checks**:
  - Backend: `ruff check .`, `ruff format --check .` (545 files), `mypy` (483 files), full unit
    suite `pytest --ignore=tests/integration` (1,631 passed, 90.10% coverage including new
    `backend/tests/test_taxonomy_recheck_unit.py`), and PostgreSQL integration tests
    `./scripts/test-integration.sh` on `test_taxonomy_recheck_integration.py` (3 passed) plus
    `test_taxonomy.py` and `test_reference_catalog_integration.py` (11 passed).
  - Frontend: `tsc -b`, `eslint . --max-warnings 0`, `prettier --check .`, and full Vitest suite
    (187 files / 1,753 tests passed including new
    `frontend/src/taxonomy/TaxonomyRecheckDialog.test.tsx`).
  - Repo & contract checks: `make api-check`, `scripts/check-features.py` (225 features),
    `scripts/check-doc-links.py` (460 docs), `scripts/test-verification-impact.py` (46 passed),
    `scripts/test-beta-runtime.py` (23 passed), and `git diff --check`.
  - Registered new test files in `scripts/verification-impact.json`.
- **Review delta**:
  - Added optional `identity_ids` subset filtering on `TaxonomyRecheckApplyRequest` (excluded from
    the HMAC token so chunked apply verifies the full reviewed `actions` list and never re-runs
    preview mid-apply); on HTTP 409 during chunked apply, the dialog stops, displays partial
    totals applied so far, and offers a **Recheck again** retry.
  - Required `identity_name_matches` on every `refresh` in `_evaluate_existing_wfo_link`, routing
    renamed WFO taxa to `review` (`identity_name_differs`).
  - Hardened WCVP apply so unexpected native-range apply errors after committing the WCVP link
    report `status = "applied"` with an explanatory message instead of `failed`; clarified the `ok`
    outcome wording in [collection-taxonomy.md](features/explore/collection-taxonomy.md).
  - Measured `preview_recheck` wall time against real WFO 2026-06 + WCVP v16 SQLite: Golden/UAT
    `smoke` (`n = 22`) 409.8 ms cold / 5.8 ms warm; `comprehensive` (`n = 127`) 64.2 ms cold /
    17.8 ms warm.

## 2026-12-06 — Dependabot sweep 2026-12 (`fix/deps-2026-12`)

- Consolidated Dependabot PRs #249, #235, and #219 (`setuptools` `84.2.1`, `fastapi` `0.165.0`, `httpx` `0.29.0`, `uvicorn` `0.55.0`, `ruff` `0.17.6`, frontend lint/build/test devDependencies), regenerated all three lockfiles via `make dependency-update`, fixed `EvidenceTiles.test.ts` for `@typescript-eslint/no-unsafe-class-instance-assignment` and two `user-event` 14.6.14 numeric-input expectations, and recorded findings in [dependency-maintenance-baseline.md](develop/dependency-maintenance-baseline.md#dependabot-sweep-2026-12).

## 2026-12-05 — Idempotent field capture (`FIELD-CAPTURE-001`)

- On `feat/field-capture-001` from `origin/main` `b5a1d7c5` (`v0.1.0-beta.12`; writer
  `neon-field-capture-001`; `FIELD-CAPTURE-001` registered right after `QUICK-ADD-001` in
  `docs/features.json` as `implemented` and in `docs/release/scope-v1.json` as `best-effort`;
  [ADR 0018](decisions/0018-field-capture.md),
  [guide](features/collection/field-capture.md)).
- Migration `20261205_0055_field_captures.py` (`down_revision = "20261129_0054"`) adds
  `field_capture_idempotency` (per-user 90-day idempotency ledger with unique `(user_id,
  idempotency_key)`, expiry index, `record_kind` supporting `'draft'`, and CHECK constraints;
  excluded from `DATA-EXPORT-001` in `data_export/registry.py`), `field_capture_drafts` (exported in
  `data_export/registry.py` dropping `created_by_user_id` for `_OWNER`, reviewed in
  `tests/fixtures/data_export/reviewed_columns.json`), and partial coordinate index
  `ix_provenance_sites_coordinates`. Golden `smoke` and `comprehensive` baseline pins refreshed
  for `20261205_0055`.
- Backend (`backend/src/florabase/field_captures/`, `quick_add/service.py`,
  `attachments/storage.py`, `collection_photos/primary.py`, `media/service.py`, `core/cors.py`,
  `main.py`, `api/router.py`):
  - `POST /api/v1/field-captures` (JSON + required `Idempotency-Key`, allowed in both
    `CORSMiddleware` and `NativeAppCorsMiddleware`): acquires `pg_advisory_xact_lock` before fresh
    idempotency lookup (90-day retention, bounded opportunistic pruning, `409` on key/payload
    conflict, `replayed: boolean` in JSON body), requires client-supplied day-precision
    `captured_on` (`<= UTC today + 1 day`), resolves identity via shared
    `quick_add.service.resolve_identity` (including offline exact-match reuse), reuses a nearby
    `ProvenanceSite` within `min(accuracy, 100 m)` or exact 6-decimal match for manual coordinates
    (default name `Field site YYYY-MM-DD` / `#N`, never embedding coordinates), attaches an inline
    ITF2 `W` acquisition, and creates `seed_lot`, `vegetative_lot`, `plant`, or `plant_group`
    through the existing domain services with matching initial identification and `created_by`
    side effects.
  - `POST /api/v1/field-captures/{capture_id}/photo`: idempotent photo attach and primary-photo
    designation (`404` for unknown/foreign captures, `409 capture_photo_conflict`, and `410
    capture_record_gone` when the target record was deleted), with lossless location metadata
    stripping (`exif_strip.py`: JPEG pre-SOS segment rewrite preserving minimal `Orientation`
    `APP1` in place, dropping `APP2` `MPF\x00` and secondary/trailing data past the primary EOI
    `FF D9`, keeping byte-identical DCT pixels; WebP RIFF `EXIF`/`XMP ` chunk drop + `VP8X` flag
    clear; PNG re-encode only when metadata chunks exist). Derivatives carry zero EXIF/GPS.
  - Save-for-later drafts (`POST/GET /api/v1/field-captures/drafts`, `GET /drafts/{id}`,
    `POST /drafts/{id}/photo`, `POST /drafts/{id}/complete-new`, `POST /drafts/{id}/attach`,
    `POST /drafts/{id}/discard`): idempotent open draft creation with client `captured_on` and
    optional position/notes, lossless EXIF-stripped photo upload with thumbnail URL, `complete-new`
    inheriting/overriding draft values and moving photo as primary via shared capture logic,
    `attach` linking to any `uploadCollectionPhoto` `TargetType` without changing provenance or
    overwriting existing primary, `discard` deleting unreferenced asset/attachment/file, `404` for
    foreign drafts, and `409` for non-open drafts; `delete_asset` refuses while referenced by an
    open draft.
  - Regenerated `backend/openapi.json` and `frontend/src/api/schema.d.ts`.
- Frontend (`frontend/src/field-capture/`, `frontend/src/i18n/locales/en/{fieldCapture,mobile}.json`,
  `frontend/src/shell/{RecordSheet.tsx,navigation.ts}`, `frontend/src/components/{Icon.tsx,navigationIcons.ts}`,
  `frontend/src/mobile/{NativeLabelScan.tsx,qrScanner.ts,scanActions.ts}`, `frontend/src/App.tsx`):
  - Mobile-first `#/field-capture` and desktop/mobile **To complete** (`#/field-capture/drafts`)
    screens reachable from the Record sheet and New menu (one UI codebase for PWA and Android
    WebView, zero native static imports in web bundle): `<input type="file" accept="image/*"
    capture="environment">`, focused full-width `Take photo` button first when opened with
    `camera=1` (stripping `camera=1` via `history.replaceState` after consuming), secondary
    `Save for later` (photo or position, no material/species needed), badge-counted `To complete`
    link and responsive draft cards with `Create new item`, `Attach to existing record` (search +
    lazy native label scan), and confirmed `Discard`.
  - Camera shortcuts addendum (native Android): `"Take photo"` action in post-scan
    `NativeLabelScan` sheet for OpenAPI-supported targets (`plant`, `plant_group`, `seed_lot`,
    `harvest`-backed `stored-material`) with optional caption and in-memory retry; launcher
    shortcut `FIELD_CAPTURE` (`mobile/android/.../shortcuts.xml`, `QrScannerPlugin.java`,
    `qrScanner.ts`) alongside `SCAN_LABEL`, opening `#/field-capture?camera=1`.
- Android (`mobile/android/app/src/main/AndroidManifest.xml`, `shortcuts.xml`,
  `QrScannerPlugin.java`, `scripts/test-beta-runtime.py`, `docs/operate/mobile.md`,
  `docs/user-guide/{daily-use,finding-things-and-labels}.md`): declared `ACCESS_FINE_LOCATION`,
  `ACCESS_COARSE_LOCATION`, and optional location hardware features (zero `@capacitor/geolocation`
  or Play Services); added `FIELD_CAPTURE` launcher shortcut (main + `.debug`) and updated
  `MobileReleaseContract`.
- Follow-up: regular record photos, including `MOBILE-006` "Take photo", still keep EXIF GPS on
  the stored original; a global policy is a later decision.
- Checks: `make format-check`, `make lint` (`ruff` + `eslint --max-warnings 0`), `make typecheck`
  (`mypy` 488 files + `tsc -b`), `make api-check`, full backend unit suite (1,638 passed, 4
  skipped, 975 deselected, 90.09% coverage), full frontend Vitest suite (189 files, 1,773
  passed), PostgreSQL integration suites `tests/integration/test_field_captures.py` (9 passed,
  including downgrade/upgrade and real multi-connection concurrency) and `tests/integration/test_data_export.py`
  (14 passed), `check-features.py` (225 features), `make doc-links` (462 documents), and
  `make test-beta-runtime` (23 tests). Pending: independent review, host device/emulator check +
  `exiftool` pass (no `adb`/`emulator`/`exiftool` on this host), and canonical FULL
  `make feature-verify`.

## 2026-12-05 — v0.1.0-beta.12 release preparation

- On `docs/release-beta-12` from `origin/main` `7aad81fd` (writer `neon-release-beta12`; no product
  code, no migration). Version surfaces move to `0.1.0-beta.12` (`release/inputs.json`, backend
  package and module, frontend and mobile packages, both Dockerfiles, regenerated OpenAPI
  `info.version`). A new `v0.1.0-beta.12` CHANGELOG entry covers Batch 16 and polish
  (`DATA-EXPORT-001`, `IDENTIFICATION-001`, `MOBILE-005`, `MOVE-001`, `CROSS-001`,
  `ACQUISITION-001`, `I18N-001`, `ENG-04`, `CATALOG-001`, `MOBILE-006`, `UI-POLISH-007`,
  `RECORD-DELETE-001`) plus the Alpine OpenSSL/BusyBox security fix (#241) and PostgreSQL `.7`
  identity re-pin (#247), with beta.11 upgrade notes: four database migrations (`20261125_0050` →
  `20261129_0054_acquisitions`), PostgreSQL `18.6-alpine-florabase.6` → `.7` (data directory
  compatible), and `compose.yaml` unchanged. `docs/archive/BETA-DATA-001/beta-data-001.md` names
  beta.12.
- `docs/release/scope-v1.md` names `v0.1.0-beta.11` as the current upgrade baseline. Records the
  missing beta.11 publication evidence in
  [beta-11-publication.md](release/evidence/beta-11-publication.md) (Release API, GHCR tags,
  attestation statements, signed APK attached by run `46137367609`).
- Per-beta progress rotation: milestones older than the `v0.1.0-beta.11` release-prep entry move
  verbatim to [archive/progress/v0.1.0-beta.11.md](archive/progress/v0.1.0-beta.11.md), linked from
  the archive header line.
- No feature status changes. Tag, protected publication and beta.12 publication evidence remain
  operator actions.
