# Engineering progress

> Earlier milestones through `v0.1.0-beta.6` are archived in [archive/progress-until-beta-7.md](archive/progress-until-beta-7.md). Milestones before the `v0.1.0-beta.10` release preparation are in [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md), milestones before the `v0.1.0-beta.11` release preparation are in [archive/progress/v0.1.0-beta.11.md](archive/progress/v0.1.0-beta.11.md), milestones before the `v0.1.0-beta.12` release preparation are in [archive/progress/v0.1.0-beta.12.md](archive/progress/v0.1.0-beta.12.md), milestones before the `v0.1.0-beta.13` release preparation are in [archive/progress/v0.1.0-beta.13.md](archive/progress/v0.1.0-beta.13.md), milestones before the `v0.1.0-beta.14` release preparation are in [archive/progress/v0.1.0-beta.14.md](archive/progress/v0.1.0-beta.14.md), milestones before the `v0.1.0-beta.15` release preparation are in [archive/progress/v0.1.0-beta.15.md](archive/progress/v0.1.0-beta.15.md), milestones before the `v0.1.0-beta.16` release preparation are in [archive/progress/v0.1.0-beta.16.md](archive/progress/v0.1.0-beta.16.md), milestones before the `v0.1.0-beta.17` release preparation are in [archive/progress/v0.1.0-beta.17.md](archive/progress/v0.1.0-beta.17.md), milestones before the `v0.1.0-beta.18` release preparation are in [archive/progress/v0.1.0-beta.18.md](archive/progress/v0.1.0-beta.18.md), and milestones before the `v0.1.0-beta.19` release preparation are in [archive/progress/v0.1.0-beta.19.md](archive/progress/v0.1.0-beta.19.md). Per-beta rotation started at `v0.1.0-beta.11` release prep (see [workflow/verification-and-gates.md](develop/workflow/verification-and-gates.md#documentation-and-review-artifact-placement)).

## 2027-01-01 — Four timing- and order-dependent frontend tests

- On `fix/test-stability-01` from main `87113e6c`. Tests only. No product, fixture, API, migration, feature ID or release class change. No assertion was removed, and no fixed delay or extended timeout was added.
- `ScheduleRoutines.test.tsx` waits until a linked routine on a later page has keyboard focus. The page shows the row just before it moves focus there. With twelve copies running at once, 4 of 192 runs of the file failed before and none of 192 after. The test still fails when the page does not move focus.
- `sowingQueue.test.tsx` opens the record menu with `userEvent`. `fireEvent` leaves focus on the page, so on a slow runner the later heading focus closed the menu before the next click. With twelve copies at once, 61 of 144 runs of the file failed before and none of 144 after.
- `PlantScreen.test.tsx` waits for the accessible Sign in button. The expiry text is in the page just before its dialog opens. At half a CPU, 4 of 300 repeats failed before and none of 300 after. Signing in again and discarding, 60 repeats each, kept the dialog, focus and page restoration checks.
- `resolve.contract.test.ts` filters by a vegetative lot whose mother plant is in the data and which has a propagation attempt. It compares lots with and without a known mother and fails when the data lacks either. The offline copy contract passed 12 of 12 against Golden `smoke` (11 of 12 before) and Showcase v2, both generated in disposable PostgreSQL 19.
- The full frontend suite passed in four shards (2832 passed, 12 skipped, the contract without a server), as did `tsc -b`, and ESLint and Prettier on the four files. Independent review, QA and the canonical gate remain pending.
- Not corrected here: with React's tasks forced apart, three more places depend on timing: the Kew synonym search in `KewSynonymsAndIntroduced.test.tsx`, the reminder switches in `NativeRemindersSettings.test.tsx` and the shared `pickReference` test helper. The same tests did not fail for that reason in normal runs under load.

## 2027-01-01 — Batch lot3d · review queue, local WFO outages and identity Journal

- Combines three frontend sources and two test corrections on `f53e573e`: `LOT3-ENRICHMENT-01` (`ci/lot3-enrichment`), `LOT3-CATALOGUE-02` (`ci/lot3-catalogue`), `LOT3-JOURNAL-12` (`ci/lot3-journal`), `LOT3-TESTYEAR-01` (`fix/history-test-year`) and `LOT3-TESTDATE-01` (`fix/schedule-test-date`). Their entries follow. No migration, backend product code, API or dependency change.
- The sources share only this file, where every entry is kept. All other files match the source commits.
- On the combined tree, type checking, ESLint, Stylelint, Prettier, the production frontend build and the complete frontend suite passed (2832 passed, 12 skipped).
- The reviews of the three frontend sources and of the history test correction, described as pending below, have passed. Review of the schedule test correction is pending. An earlier assembly of these sources passed integrated taxonomy and enrichment QA. Its review found no blocking application defect, but two new identity Journal tests could fail under load. `LOT3-JOURNAL-12` now waits for React in both tests. Application code is unchanged since that QA.
- An earlier canonical `FULL` of the three frontend sources stopped at two history integration tests that fail on `main` since 1 January 2027. `LOT3-TESTYEAR-01` corrects them.
- `LOT3-TESTDATE-01` corrects the schedule week strip test, which would fail from 3 January 2027, on `main` too.
- Not corrected here: one test in `test_field_captures.py` adds a year to the current date and fails only on 29 February, next in 2028.
- Known, without data impact: in a rare sequence of page and filter changes, Back in the identity Journal can still return to an old position. Load more, and Retry after a failed later catalogue page, drop keyboard focus. On a slow phone, Back can land slightly off the saved position.
- Not tested: physical devices, the Android app, other browser engines, screen readers and live providers. Review of the exact batch commit, and canonical `FULL` remain pending.

## 2026-12-31 — Enrichment review queue

- An empty queue reports pending decisions only. The source settings distinguish disabled providers, missing datasets, preparation and disabled online access. A failed settings read reports unknown status. A filtered miss offers Clear filters and keeps the unfiltered badge. Clear filters in the review queue moves keyboard focus to the open tab, because the button disappears.
- The 26 Enrichment tests and the complete frontend suite passed on Node 24.24.0 and pnpm 11.19.0. Browser checks at 1280 px and 320 px covered filter recovery, keyboard focus, setup and identity return, and the read-only visitor. See [source verification](archive/LOT3-ENRICHMENT-01/review.md). Independent review and canonical verification remain pending.

## 2026-12-31 — Local WFO availability

- Only the documented unavailable and preparing 503 codes on opted-in WFO reads produce local feedback. Catalogue pages keep the cursor on failure and cancel obsolete work. Name and candidate searches retain local input. Taxon pages show the reference, retry and Data sources. The request boundary checks cancellation and session validity after parsing. A successful write marks cached reads outdated even when its caller cancels while the answer is read. Retry keeps keyboard focus on the result.
- The complete frontend suite, with the catalogue, taxonomy, name input, Quick Add and authentication tests, passed on Node 24.24.0 and pnpm 11.19.0. Browser checks with the index absent and then present covered local feedback, recovery, Retry focus, unchanged stored links and the read-only visitor. See [source verification](archive/LOT3-CATALOGUE-02/review.md). Independent review of the corrections and canonical verification remain pending.

## 2026-12-31 — Botanical identity Journal

- The identity collection supplies all events for one identity. Search and filters run before 25-entry pagination. Month, year and undated groups retain precision. Invalid ranges show an error. URL updates preserve unrelated parameters and history state. A result link saves the position on its own history entry. The saved position is dropped once the reader scrolls away from it, so later navigation does not reuse it. When a filter control disappears, keyboard focus moves to the entry count. A page change brings the start of the list into view and moves focus to the entry count, which is described by the page status.
- The complete frontend suite, with the identity history and event tests, passed on Node 24.24.0 and pnpm 11.19.0. Browser checks at 1280 px and 320 px covered native Back and Forward with reading position, filters, keyboard focus, touch and identity isolation. See [source verification](archive/LOT3-JOURNAL-12/review.md). Independent review of the corrections and canonical verification remain pending.

## 2027-01-01 — History tests across calendar years

- Two history integration tests expected server-dated records in 2026 and failed from 1 January 2027. They now use the UTC year of the recorded instant, as History does. Test-only change, no assertion removed.
- The tests passed on the current date, across midnight UTC at the end of 2027 and in a time zone already in the next year. See [source verification](archive/LOT3-TESTYEAR-01/review.md). Independent review and canonical verification remain pending.

## 2027-01-01 — Schedule week strip test date

- The week strip test combined a fixed server day with the real browser date and would fail from 3 January 2027. Both now use the same date. Test-only change, no assertion changed.
- The schedule tests passed on eleven dates up to June 2028. See [source verification](archive/LOT3-TESTDATE-01/review.md). Independent review and canonical verification remain pending.

## 2026-12-31 — DEV Golden preserves converted PostgreSQL provenance

- On `fix/dev-golden-converted-provenance` from main `7acc4baf`. No migration, API or feature change.
- DEV Golden checks the PG19 layout, the converter record, the retained PG18 identity, shutdown state and checkpoint, and the named dump before replacing a converted database. It preserves the all-roles `florabase.converted_from` setting and verifies it in a fresh connection. Historical records lack a dump hash, so matching archive metadata cannot authenticate the original bytes.
- Snapshot manifests bind `conversion.json` by SHA-256. Recovery checks the journal, verified backup and cluster before replacement or restart, handles preflight before backup creation and allows a missing database or setting during interrupted replacement. Legacy archives require a pristine cluster. See [DEV Golden](develop/dev-golden.md).
- Focused tests cover malformed records, duplicate JSON keys and inconsistent recovery metadata. Disposable smoke covers pristine and converted DEV, legacy compatibility, interrupted recovery, owner access and original media integrity.
- Checks passed with `python3 scripts/test-dev-golden.py` (15 tests), `make workflow-check` using isolated development images, and the disposable smoke in `scripts/smoke-dev-golden.py` with Git identity checks in place of persistent-project queries. The converted lifecycle rerun used the actual DEV converter and verified 131 synthetic originals after recovery and archived restore. Document links, feature graph and `git diff --check` passed. Independent review and FULL remain pending.

## 2026-12-31 — Batch lot2b · mobile layouts, search recovery and overview metrics

- Reassemble the five independently reviewed frontend sources on `87f87821` (after PR #361 pinned `sqlite-libs=3.54.1-r2` in `backend/Dockerfile`, superseding unmerged PR #360): `UI-SCROLL-001` (`ci/lot2-scroll`), `LOT2-MEDIA-01` (`ci/lot2-media`), `LOT2-ORDERS-02` (`ci/lot2-orders`), `LOT2-TODAY-03` (`ci/lot2-today`), and `LOT2-COLLECTION-04` (`ci/lot2-collection`). No database migration, backend or API contract changes relative to `87f87821`.
- All 28 changed paths across the five sources are disjoint and merge cleanly with zero conflicts. `backend/` matches `87f87821` byte-for-byte (including `sqlite-libs=3.54.1-r2`), and `frontend/` matches the previous batch tree byte-for-byte. `docs/features.json` and `docs/release/scope-v1.json` keep `DEMO-004` (`implemented`, `tooling`), `TEST-DATA-003` (`implemented`, `tooling`), and `UI-SCROLL-001` (`implemented`, `best-effort`) in a valid 303-entry feature graph.
- `docs/develop/ui-contract.md` records both Taxonomy fullscreen review-list scrolling (including CSS fallback when native fullscreen is denied) and Collection's summary-first layout alongside Activity and Explore. On phones, Today orders inventory KPIs → Next work → offline sync status when present → Record → To review.
- Integrated verification on the reassembled tree passed `scripts/check-features.py`, `scripts/check-doc-links.py` (537 documents; existing size warnings only), `git diff --check`, `tsc -b`, Prettier, ESLint (`--max-warnings 0`), and 290/290 focused Vitest tests. Fresh browser QA exercised real Showcase v2 FastAPI/PostgreSQL 19 payloads across `labels`, `enrichment`, `geography` (including Leaflet origins), `data-sources`, command palette, Taxonomy, Media, Orders, Suppliers, Plants, Today, and Collection (light/dark, desktop/tablet/landscape/phone), plus synthetic edge-case probes for CSS fallback fullscreen, Today focus teardown and multi-digit KPIs, Collection full-card touch targets and sowing coverage math, and scoped Media/Orders recovery.
- Offline copy contract (`frontend/src/offline-pack/resolve.contract.test.ts`): 12/12 passed against Showcase v2; 11/12 passed against Golden `smoke`, matching the pre-existing test assumption at lines 171/249 (`rows("vegetative-lots")[0].mother_plant_id` is `null` in the rebuilt `smoke` dataset, yielding `mother_plant_id=null` and HTTP 422). Tracked separately outside this batch.
- Known non-blocking items: `577px` command palette detail truncation just above `36rem`, Collection singular/plural wording and disclosure label toggle, Stylelint ratchet deferred to the canonical container gate, and real-device/offline-queue checks remain outside headless browser QA. Fresh independent exact-commit review and canonical `FULL` follow.

## 2026-12-31 — Backend runtime SQLite pin `3.54.1-r2`

- Alpine `v3.25/main` metadata (`x86_64` and `aarch64`, updated `2026-12-30 16:46 UTC`) no longer
  offers `sqlite-libs=3.54.1-r1`: the pinned base still carries `3.54.1-r0`, and `3.54.1-r2` is the
  only repository version. Alpine commit `eb623da3` keeps the `r1` `CVE-2026-119586` fix and adds
  the `CVE-2026-154739` and `CVE-2026-154740` FTS5 fixes. The runtime pin in `backend/Dockerfile`
  moves to `sqlite-libs=3.54.1-r2`; the `busybox`, `busybox-binsh`, `ssl_client` and
  `postgresql19-client` pins resolve unchanged.
- Reproduced the old `3.54.1-r1` installation-layer failure and a cold `3.54.1-r2` installation
  from the pinned base digest on `linux/amd64`; the installed package record reports `3.54.1-r2`,
  and the Python `sqlite3` in-memory smoke including an FTS5 query passed. `linux/arm64` metadata
  matches; native arm64 execution is unavailable on the development host and remains with CI.
- Checks: `make doc-links`, `make test-beta-images`, `make test-beta-runtime`,
  `make test-arm64-images`, `make test-postgres-version`, `make test-postgres-upgrade-revisions`,
  `git diff --check`. Canonical `make verify-full` is the required final gate for this
  infrastructure change. No migration, API change, feature ID or release class change.

## 2026-12-30 — Batch lot1 · beta.17 migration fixture access

- Fix the AMD64 rehearsal failure in PR #359. The tar data filter ignores directory modes,
  so a restrictive umask can block the non-root backend from entering `/golden`. Set read
  and traversal permissions on the extracted scripts tree before the read-only mount.
- The regression failed before the fix and passed afterward under `umask 077`. The other
  three PostgreSQL version tests and three conversion publication tests passed. Strict mypy
  and Ruff formatting passed. Ruff reported the existing I001 and F841 in the smoke script.
- The published beta.17 AMD64 backend read all 127 archived files as UID 10001, including
  both nested Golden fixtures. The full PG 18-to-19 smoke awaits the matching candidate images.

## 2026-12-29 — Batch lot1 · DEV, test fixtures and operator guides

- Integrate DEMO-004 before TEST-DATA-003. Persistent DEV uses Showcase. The disposable
  Golden checks use smoke. Existing DEV collections are preserved until explicit replacement.
- Reconcile platform certification, upgrade and offline guidance with the root README.
  EDITORIAL-01 and EDITORIAL-02 are batch labels for documentation work.
- The combined feature graph contains 302 valid entries. The committed source changes
  preserve all four original tips. DOC-04 and a replacement PERF-001 workload remain
  separate release preparation tasks.

## 2026-12-29 — `DEMO-004`: Unified Showcase v2 for persistent DEV and public read-only demo

- Expanded Showcase (`scripts/fixtures/showcase/content.json`, `photos.json`, `CREDITS.md`) from 42
  to **78 real species** (preserving all 42 existing species and `TOUR-001` anchor records, plus 36
  openly licensed Wikimedia Commons additions with invented suppliers, orders, provenance sites,
  acquisitions, seed lots, sowings, plant groups, plants, cutting lots, propagation attempts,
  crosses, harvests with seed-lot conversions, and identifications).
- Added coverage in `showcase_plan.py` and `showcase_dataset.py` for `identity_notes` (8),
  `saved_views` (8 across 8 surfaces), `moves` (6, populating `material_movements` and movement
  events), `event_measurement_corrections` (2), `hidden_from_gallery` media assets (2), and
  additional `schedule_routines` (all 131 Wikimedia photos are CC/PD with verified authors; 0 date
  or reference problems across 2026–2028 including 2028-02-29).
- Replaced persistent DEV's dataset in `dev_golden.py`, `dev_golden_snapshot.py`, and
  `dev_golden_payload.py` with Showcase (optional `PHOTOS=` and `GBIF_PACK=` bind-mounted
  read-only after rejecting symlinks, colons, control characters, and non-`init`/`reset` calls).
  Added per-table logical digest (`content_sha256` / `table_digests`) invariant to owner credential
  updates, PATs, and background local WFO/WCVP enrichment, plus `verify_showcase()` covering all
  four outcomes (`baseline-verified`, `invariant-valid-baseline-modified`, `domain-invalid`
  including missing/corrupt/orphan media, and `baseline-unavailable`). Also fixed `collection_state()`
  in `dev_golden_payload.py` to accept migration `0052`'s `movement_history_started_at` metadata row
  on freshly migrated empty DEV databases.
- Independent infrastructure review caught media/orphan validation gaps, `password_changed_at` and
  PAT digest invariance, `PHOTOS`/`GBIF_PACK` symlink/colon/recover checks, move target-kind
  validation, and doc count drift; all findings were fixed and covered by tests.
- Checks: `python3 scripts/showcase_plan.py check`, `python3 scripts/test-showcase.py` (13 tests),
  `python3 scripts/test-dev-golden.py` (8 tests), `make workflow-check`, `make showcase-dataset-check`
  (8 integration tests covering all 4 `verify_showcase` states), `make smoke-dev-golden`
  (`DEV_GOLDEN_SMOKE_PASSED`), `make doc-links`, `python3 scripts/check-features.py`, and canonical
  `make feature-verify` (tier `full`). No database migration; proposed release class for `DEMO-004`
  is `tooling`. Note: existing 42-species offline GBIF packs must be regenerated for all 78 species
  before `--demo-target` provisioning.

## 2026-12-29 — `TEST-DATA-003`: rebuilt synthetic Golden `smoke` dataset (full modern coverage)

- On `feat/test-data-003` from `main` `ea8fc056` (`v0.1.0-beta.20`; writers `antigravity-2` then `codex-dataset-751a`; no migration).
- Rebuilt `scripts/golden_plan.py`, `scripts/golden_dataset.py`, `scripts/fixtures/golden/scenarios.json`
  and `scripts/fixtures/golden/COVERAGE.md` from scratch as a single **`smoke`-only** synthetic profile
  (15 RNG-isolated scenarios, 299 nodes, deliberately long/invented/Unicode/RTL/boundary names) that
  populates **61/62** non-session application tables (only `offline_actions` empty) through owning
  backend services, pinning deterministic PostgreSQL 19 digests (`plan_sha256` and `canonical_sha256`
  identical across `PYTHONHASHSEED=1, TZ=UTC` and `PYTHONHASHSEED=2, TZ=Asia/Tokyo`).
- Retired the legacy `comprehensive` profile (`golden_plan.build_plan("comprehensive")` now raises
  `PlanError` pointing to `smoke` / `showcase`), removed `test_golden_comprehensive.py` and
  `make golden-dataset-comprehensive-check`, updated `scripts/uat_instance.py` (`PROFILES = ("smoke", "showcase")`),
  `test_offline_details.py`, `scripts/verification-impact.json`, `scripts/smoke-postgres-18-to-19.py`
  and workflow docs. Retired UAT labels remain readable for controlled cleanup.
- The Golden migration test projects material into a fresh 0050 database. Both backfills
  check source IDs, classifications and timestamps without downgrading protected routine data.
  UAT smoke checks the Showcase marker and detects edits on the pinned smoke profile.
  PG18 conversion uses matching archived fixtures for beta.17 and current smoke for official.
- Focused checks passed: both identification migration tests, 24 UAT instance tests, archived
  beta.17 generator extraction and diff whitespace. Independent review covered all three fixes.
- Integrate DEMO-004 first. PERF-001 still needs a replacement for its legacy benchmark
  before G-PERF. Do not compare the smaller smoke timings to the old performance baseline.
- Proposed release class for `TEST-DATA-003`: `tooling` (for operator review).

## 2026-12-29 — v0.1.0-beta.20 release preparation

- On `docs/prepare-beta-20` from main `4ad1d7f0` (writer `gemini-beta20-rel`; no migration). Every version surface
  moves to `0.1.0-beta.20`, the upgrade source moves to `0.1.0-beta.19` at Alembic `20261226_0068`, and
  `oldest_supported` stays `0.1.0-beta.18` at `20261224_0066`.
- `CHANGELOG.md` section with the upgrade steps and migrations (`20261227_0069_taxon_articles`,
  `20261227_0070_schedule_routines`), `release/notes/0.1.0-beta.20.md` and six What's new highlights.
- OpenAPI artifacts regenerated with `make api-generate`; `.github/ISSUE_TEMPLATE/bug_report.yml` placeholders updated.
- Operator confirmed the real Android offline check for a move, sowing and germination count (each arrives once on reconnect).
- `UI-SCROLL-001` phase 2 and Dependabot PRs #353 and #354 are deferred past beta.20.
- Progress rotation: milestones before the `v0.1.0-beta.19` release preparation moved verbatim to
  [archive/progress/v0.1.0-beta.19.md](archive/progress/v0.1.0-beta.19.md).
- Not published: release drills, independent review, preflight, FULL, tag, image workflow and publication record follow.

## 2026-12-29 — Batch `beta20-g` — Acquisitions, gallery photos and Kew native ranges

- `ACQUISITION-003` lists the material received together, with counts and origin. Records share the same
  origin labels and can create an acquisition without losing edits. The PostgreSQL acquisition suite
  passed (16 tests). The operator approved the form after Firefox checks with simulated data at
  1366×768 and 390×844, including scrolling the expanded fields while keeping the actions visible.
- `UI-POLISH-010` centres gallery photos in 4:3 cards and shows the phone mark before the title on
  the left, as accepted by the operator. On the combined UI tree, 130 Cuttings and Plants tests passed.
  Firefox checks covered four synthetic photo shapes at 1440, 1024, 768, 390 and 320 px.
- `ENRICHMENT-013` allows an unambiguous Kew link when every exact WFO match is unplaced and the
  identity has no WFO link. Manual range edits survive refresh. Apply checks the evidence again,
  and a Kew retry clears obsolete WFO review tasks. The final focused run passed 35 backend tests,
  25 panel tests and three PostgreSQL fallback tests. Live catalogue data was not used for these tests.
- The first FULL caught two type errors in the Kew test. After using a direct reference to the
  simulated identity, backend mypy (612 files), targeted Ruff checks and all 16 source tests passed.
- All three source revisions passed independent review. No database migration. The proposed release
  class for each is `best-effort`. Real-device Android checks remain outstanding.

## 2026-12-28 — Batch `beta20-e`: offline moves, sowings and counts, easier species maps

- Fifth beta.20 batch from main `c63b5337`: `feat/maps-identity-001-2`, and `feat/offline-actions-germination-2`, which
  contains it because both change the same texts. No migration.
- Moves were written by Neon and corrected by Claude, sowings and counts by Claude, the maps by DeepSeek with corrections by
  Claude; each part was read again here, with one correction for the counts and one for the moves.
- Both identifiers are `best-effort`; for operator review.

## 2026-12-28 — `OFFLINE-ACTIONS-002`: moves, sowings and germination counts without a connection

- On `feat/offline-actions-material` and `-2` (server part and first moves, Neon), `-3` and `-4` (corrections and review),
  `feat/offline-actions-sowings`, `feat/offline-actions-germination` and `-2` (review). No migration; capability
  `offline-actions-material` ([ADR 0031](decisions/0031-offline-moves-sowings-germination.md)).
- Moves compare the place the person saw with the present one and are sent in order; a move behind a refused one is held
  back. New sowings and **Add observation** go through the same queue, connected or not, and are corrected as a whole; two
  counts for one day are added together only when the person says so.
- The reviews made the waiting place count as seen when the queue is read late, and stopped a sent count or sowing from
  being drawn again after it was deleted.
- Looked at on the Android emulator at 391 px with the server stopped: saved, corrected, refused, sent once, also after the
  app was closed.
- Left open: waiting sowings and counts are not in totals, search or the seed lot and place pages; the guided sowing from
  a seed lot needs the server; the ordinary sowing and germination endpoints answer 500 on numbers above the database
  limit; the server accepts a move to a retired place.
- Not covered: a real Android phone. `OFFLINE-ACTIONS-002` is `best-effort`; for operator review.

## 2026-12-28 — `MAPS-IDENTITY-001`: zoom and one country list on the identity Maps tab

- On `feat/maps-identity-001` (DeepSeek) and `-2` (review), from main `c63b5337`; frontend only, no migration.
- Wheel, pinch, buttons and keyboard zoom the three maps toward the pointer. The tab fits the viewport above 64rem and
  720 px, or above 48rem and 900 px; native and introduced countries are one list in the side panel.
- The review kept the record tabs from shrinking beside a long country list, kept that list when the map boundaries do not
  load, and gave the map a usable height in low windows.
- Not covered: a real touchscreen, Firefox. `MAPS-IDENTITY-001` is `best-effort`; for operator review.

## 2026-12-27 — Batch `beta20-d2`: activities that repeat, pages about families and genera

- Fourth beta.20 batch from main `f826d8ff`: `feat/taxonomy-007-2`, and `feat/schedule-003-3`, which contains it because
  its migration follows. Two Alembic migrations: `0069` and `0070`, and PostgreSQL packaging revision `florabase.4`.
- Implemented by Neon, each reviewed separately with corrections by the reviewer; the corrections were then read again
  here, which found the note lost by **Change details**.
- Replaces `ci/batch-beta20-d`, never pushed, whose FULL stopped on unit coverage.
- Correction on the open PR 352: its first GitHub rehearsal failed because `scripts/golden_dataset.py` read
  `completed_on`, which the beta.17 image that runs it does not have. The conversion from beta.17 was then run locally
  with images built from this batch.
- Both identifiers are `best-effort`; for operator review.

## 2026-12-27 — `SCHEDULE-003`: activities that repeat, Routines, a quicker Schedule

- On `feat/schedule-003` (Neon), `-2` and `-3` (reviews), on top of `TAXONOMY-007`. One Alembic migration,
  `20261227_0070`: `schedule_routines`, plus `routine_id` and `planned_for` on `scheduled_activities`; at most one
  planned activity for each routine ([ADR 0030](decisions/0030-schedule-routines.md)). Capability `schedule-routines`.
- First review: a completion interrupted by a lost connection stays in the offline queue, the week and the late
  activities are counted on the server, failures appear where they happen, and the offline copy answers routines like
  the server. Second review: **Change details** starts from the note and the entry type of the first completion; it
  replaced them with an empty note.
- PostgreSQL packaging revision `florabase.4`, because the conversion must accept `20261227_0069` and
  `20261227_0070`: two equal captures on native amd64 and arm64 runners.
- The first FULL stopped at 89.97% unit coverage (90% required). Unit tests now cover the rules for changing, pausing,
  resuming, skipping and stopping a routine and far dates: 90.07%.
- Left open: when a completion with a note reached the server but its answer was lost, the phone sends it again and says
  that the entry was not added, although it was.
- Not covered: a real Android phone, a beta.19 app against this server. `SCHEDULE-003` is `best-effort`; for operator review.

## 2026-12-27 — `TAXONOMY-007`: reading pages for orders, families and genera

- On `feat/taxonomy-007` (Neon) and `-2` (review). One Alembic migration: `20261227_0069_taxon_articles`; the table has
  retry times, a clean-up of unused articles after 7 days, export registration and refreshed golden pins.
- `GET /api/v1/taxa/{wfo_id}`, `PUT /api/v1/taxa/{wfo_id}/article`, `wfo_id` on the About lineage and the `taxon-pages`
  capability. The automatic round takes taxon articles after the species that are due, within the same 50 per 24 hours.
- Article reading components moved to `frontend/src/articles/`, shared by the About tab and the new pages; the levels
  guide is `#/taxonomy/levels`; the public demo has 12 saved taxon articles with credits.
- The review restored the italics of genus names and removed the empty brackets that lost pronunciations leave.
- Not covered: a real Android phone. `TAXONOMY-007` is `best-effort`; for operator review.

## 2026-12-27 — Batch `beta20-c`: actions and dates in the Journal, Today on one screen

- Third beta.20 batch from main `a5544ab7`: `feat/today-fit-001-2`, and `feat/journal-timeline-002-3`, which contains
  it to join the two milestones. No migration.
- Implemented by Neon, each reviewed separately with corrections by the reviewer; the corrections were then read again
  here. Added while joining them: the `history-dates` capability, and seven tests of `DashboardScreen.test.tsx`
  now wait for the loaded numbers (four failed when the answer came 60 ms later).
- Both identifiers are `best-effort`; for operator review.

## 2026-12-27 — `JOURNAL-TIMELINE-002`: actions, care groups and dates in the Journal

- On `feat/journal-timeline-002` (Neon), `-2` and `-3` (reviews) from main `fb488edd`; no migration.
- `GET /api/v1/history` returns `batch_id` on Events and accepts `occurred_from` and `occurred_to`, applied before count and
  pages. A month or a year counts as its whole period; an entry without a date uses its UTC recorded day.
- The Journal groups the same care of one day on the loaded page, reuses the entry form of the record Journal, and
  keeps date ranges in the address but out of Saved Views. Earlier `year` links work as before.
- First review: dates work on the offline copy, a group counts plants and not entries, the undo text says that it covers
  the whole batch, and the focus moves to the result message. Second review: the server announces the dates as
  the `history-dates` capability, because an older server ignores them and an Android app would show every entry.
- Left open: the date chip shows an ISO date, Everything still has the Year filter beside Dates, a From after To gives an
  empty list without a reason, and a separate watering joins the group and hides its undo.
- Not covered: a real Android phone. `JOURNAL-TIMELINE-002` is `best-effort`; for operator review.

## 2026-12-27 — `TODAY-FIT-001`: Today fits one screen (layout A)

- On `feat/today-fit-001` from `fb488edd` (frontend only, no backend or migration change).
- On desktop viewports `>= 75rem` wide and `>= 40rem` high, Today fills `100dvh` with no page or panel
  scrolling (scoped strictly to `.today`, so active search results continue to scroll normally). Below
  either limit the page scrolls normally and nothing is cut; phone order and features are unchanged.
- Dropped the header description line and `today-lede`; replaced the stacked Collection snapshot with a
  full-width five-link strip (**Plants**, **Plant groups**, **Seed lots**, **Sowings**, **Species**) with
  muted zeros and accessible context descriptions, above a three-column grid (`minmax(0, 1.25fr) minmax(0, 1fr) 19rem`):
  **Next work**, **Recent activity**, and **Record** above **To review**.
- Added `frontend/src/collection/useFitRows.ts` (`ResizeObserver` + `document.fonts`) to hide non-fitting
  rows and orphan work-group headings (`hidden` + `display: none`, never focusable; all rows rendered
  without layout in jsdom) and to step **Record** from 6 to 4 to 2 choices when side-column height is tight.
- **Record** orders `topRecentChoiceIds` first then core defaults without duplicates and respecting
  `requiresFieldCapture`, with **All {n} choices** showing the real visible count; **To review** shows
  only non-zero links (linking unlinked species to `#/taxonomy?scope=current&status=unlinked&panel=unresolved`)
  or *"Nothing to review."* and omits zero/recorded germination counts.
- Added empty states for **Next work** (including the active-seed-lots-without-sowings **Sow seeds** prompt
  and existing later-work message), **Recent activity**, and brand-new collections (**Start your collection**
  with three cards, hiding **To review**, never shown while loading, failed, or offline).
- `TODAY-FIT-001` registered next to `UX-TODAY-001` in `docs/features.json` and as `best-effort` in
  `docs/release/scope-v1.json`; for operator review.
- Verified with focused frontend tests (7 files, 60 tests), `pnpm format:check`, `pnpm lint`, `pnpm typecheck`,
  `pnpm build`, and headless Chromium checks across 28 viewport/dataset/theme/search combinations (`1852×930`,
  `1440×900`, `1366×768`, `1280×720`, `1100×800`, `1366×600`, `390×844`).
- Independent review on `feat/today-fit-001-2`, joined with main `a5544ab7`. Corrected here: with little data the
  columns stopped at their content and left the rest of the screen empty (1852×930, seed lots only); **To review** was
  cut, its last links focusable but out of sight, on 640 to 700 px high windows and under the "Could not refresh"
  notice. The side column is now fitted in one pass (`useFitSide`), four labels are shorter, and
  `useFitRows.test.tsx` covers the fitting.

## 2026-12-27 — Batch `beta20-b`: updates that skip releases, a shorter side panel

- Second beta.20 batch from main `fb488edd`: `feat/shell-nav-002`, and `feat/multi-release-upgrade-2`, which contains it
  to join the two `CHANGELOG.md` entries. No migration.
- Implemented by Neon and reviewed separately. In the review of `SHELL-NAV-002` one session expiry test of
  `PlantScreen.test.tsx` failed once in a full parallel run and passed alone (96 of 96); the cause was not investigated.
- `scripts/test-dev-golden.py` no longer takes a real capacity slot: it failed while two FULL gates were running.
- `SHELL-NAV-002` is `best-effort`; for operator review.

## 2026-12-27 — Updates that skip releases

- On `feat/multi-release-upgrade` (Neon) and `feat/multi-release-upgrade-2` (review) from main `730c59ac`; no migration.
  `backend/alembic/release-upgrade-from.json` now also declares `oldest_supported` (`0.1.0-beta.18`, revision
  `20261224_0066`, shared with beta.17). `release_schema deploy` accepts any revision from there to the image head,
  names the dump after the revision it found, and upgrades in one transaction (ADR 0008 amendment).
- `alembic/env.py` settles deferred constraints after each migration: without it, a migration that updates rows and a
  later one that alters the same table fail with "pending trigger events" in a single transaction.
- The release check requires the oldest release to have a tag, the same Alembic head as that tag, and a place in the
  current history. `make release-set-version` keeps the value: **change it by hand at the migration squash**.
- Independent review: the 16 upgrade tests on PostgreSQL 19 repeated, also joined with batch `beta20-a`; without the
  hook and without the floor three of them fail, as they should. Corrected here: the refusal and the guide sent databases older
  than `20261224_0066` to a release that would refuse them too, and the formatting of two files.
- Reported by the implementer: the local release rehearsal, with a published beta.18 updated directly to the candidate.
  Not covered: linux/arm64, a real NAS.

## 2026-12-27 — `SHELL-NAV-002`: no side panel on Overview pages, a shorter one elsewhere

- On `feat/shell-nav-002` from main `fb488edd` (frontend only; no backend, schema or migration change; Today untouched).
- Extended `hasPanel` in `WorkbenchShell.tsx` so `collection`, `activity`, `explore`, `settings-overview` and `you` (`#/you`) have no side panel and no **Show panel** button, while leaving the stored open/closed preference unchanged.
- Shortened the side panel on inner pages to `14rem` with `2.25rem` mouse rows (`--control-height-touch` on coarse pointers, `overflow-y: auto` safety net): Search, workspace name with an icon **Hide panel** button, and workspace links with group titles. Removed the "You are in" eyebrow, panel summary, Recent list and state (`destinationOfHash`, `LinkGroup`), panel footer, and 7 unused `shell.json` strings.
- Added **Account** (`#/you`, person icon, `aria-current="page"`) to the rail just above **Settings**, with **Show panel** on desktop whenever hidden on an inner page. Raised rail min-height thresholds (`40rem` without connection indicator, `44rem` with it) so Search, Show panel, Account, Settings and the connection indicator never overlap or shift the rail.
- Real Chromium check (light and dark, per-worktree UAT instance): `1852×930`, `1366×768`, and `1280×720` across every workspace — panel `scrollHeight <= clientHeight` (`0px` overflow, including Settings), zero rail overlaps with and without the offline connection indicator, rail positions unchanged on Hide/Show; `1024×768` tablet starts closed with Account and shorter panel; `390×844` phone unchanged.
- New identifier `SHELL-NAV-002`, proposed release class `best-effort`; for operator review.

## 2026-12-27 — v0.1.0-beta.19 publication record

- On `docs/beta-19-publication` from main `730c59ac` (writer `claude-beta19`; docs only).
  [evidence/beta-19-publication.md](release/evidence/beta-19-publication.md) records the tag, run `52081579163`, the
  Release assets, GHCR digests for both platforms, attestations, APK run `52083952579` and the upgrade of disposable
  installations with the published images. `release/scope-v1.md` names `v0.1.0-beta.19` as the current baseline.

## 2026-12-27 — Batch `beta20-a`: dependency updates, models that match the database

- First beta.20 batch from main `730c59ac`: `fix/deps-2026-12f` and `fix/model-schema-alignment-2`. No migration, and
  nothing a user notices, so `CHANGELOG.md` has no entry.
- Dependency sweep 2026-12f, for Dependabot PRs #335, #336, #337 and #347 (which replaced #338): the digests of
  the Python development image and the nginx image, Vite 8.4.6, plugin-react 6.4.0, typescript-eslint 8.77.0,
  Stylelint 18.3.0, Capacitor 9.2.1 and four of its plugins 9.0.3. Details in the
  [baseline](develop/dependency-maintenance-baseline.md#dependabot-sweep-2026-12f).
- Independent review: image digests and the new npm packages match the registries, and no new package has an
  install script. The implementer (Neon) reports that `make mobile-android-debug` and the local release rehearsal
  passed on the source branch before Stylelint was added.
- Not covered: a real Android phone and a real ARM host.

## 2026-12-27 — SQLAlchemy models match the migrated database

- On `fix/model-schema-alignment` (Neon) and `fix/model-schema-alignment-2` (review) from main `fd8b8560`; no migration
  and no change to the database. The models now declare the 27 constraints and indexes that only the
  migrations had: 15 CHECKs on `botanical_profiles`, the cover image index, two rules of `geographic_places`, four
  `operation_receipts` indexes and two unique constraint names on `collection_primary_photos`.
- `app_metadata` is the one table without a model, listed by exact name in `UNMODELLED_TABLES`. `alembic/env.py`
  imports every model; a unit test checks it, and an integration test runs `alembic check` at head.
- Independent review: 27 differences before, none after, on an empty PostgreSQL 19.0; the definitions of every
  constraint, index and column were also compared one by one, because Alembic compares CHECKs only by name.
- Left for the migration squash after beta.20: 12 deferred constraint triggers, 5 column defaults (`lifecycle` on
  `plants`, `plant_groups`, `seed_lots` and `sowings`; `seed_lots.source_kind`) and 93 constraint names exist only in
  the database. The new baseline must come from a schema dump, not from the models.

## 2026-12-26 — v0.1.0-beta.19 release preparation

- On `docs/prepare-beta-19` from main `fd8b8560` (writer `claude-beta19`; no migration). Every version surface moves
  to `0.1.0-beta.19`, and the upgrade source to `0.1.0-beta.18` at Alembic `20261224_0066`.
- `CHANGELOG.md` section with the upgrade steps, `release/notes/0.1.0-beta.19.md` and six What's new highlights.
- Release drills with production images of this preparation and a copy of the DEV data (61 tables, 43
  photos): `v0.1.0-beta.18` and, directly, `v0.1.0-beta.17` (converted to PostgreSQL 19) reached the candidate
  with no row lost and identical photos; beta.18 refused the newer database; both went back from the backup with
  identical contents; the candidate's own backup restored into an empty installation. Not covered: a real NAS,
  a real ARM host and a real phone.
- The text review corrected the advice for versions before beta.15: beta.17 accepts only beta.15 and beta.16.
- Progress rotation: milestones before the `v0.1.0-beta.18` release preparation moved verbatim to
  [archive/progress/v0.1.0-beta.18.md](archive/progress/v0.1.0-beta.18.md).
- Not published: the tag, the image workflow and the publication record follow the merge.
