# Engineering progress

> Earlier milestones through `v0.1.0-beta.6` are archived in [archive/progress-until-beta-7.md](archive/progress-until-beta-7.md). Milestones before the `v0.1.0-beta.10` release preparation are in [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md), milestones before the `v0.1.0-beta.11` release preparation are in [archive/progress/v0.1.0-beta.11.md](archive/progress/v0.1.0-beta.11.md), milestones before the `v0.1.0-beta.12` release preparation are in [archive/progress/v0.1.0-beta.12.md](archive/progress/v0.1.0-beta.12.md), milestones before the `v0.1.0-beta.13` release preparation are in [archive/progress/v0.1.0-beta.13.md](archive/progress/v0.1.0-beta.13.md), milestones before the `v0.1.0-beta.14` release preparation are in [archive/progress/v0.1.0-beta.14.md](archive/progress/v0.1.0-beta.14.md), milestones before the `v0.1.0-beta.15` release preparation are in [archive/progress/v0.1.0-beta.15.md](archive/progress/v0.1.0-beta.15.md), milestones before the `v0.1.0-beta.16` release preparation are in [archive/progress/v0.1.0-beta.16.md](archive/progress/v0.1.0-beta.16.md), milestones before the `v0.1.0-beta.17` release preparation are in [archive/progress/v0.1.0-beta.17.md](archive/progress/v0.1.0-beta.17.md), and milestones before the `v0.1.0-beta.18` release preparation are in [archive/progress/v0.1.0-beta.18.md](archive/progress/v0.1.0-beta.18.md). Per-beta rotation started at `v0.1.0-beta.11` release prep (see [workflow/verification-and-gates.md](develop/workflow/verification-and-gates.md#documentation-and-review-artifact-placement)).

## 2026-12-28 — `ACQUISITION-003`: acquisitions in plain language

- Acquisitions explain what arrived together and link to Orders. Rows show the accession number or material names, with origin, received year, counts and collector below. The list API computes counts and the first two names in one query per page.
- Forms and record views share origin labels. The detail page retains the ITF2 code as a note. Records can open the same acquisition form with the record already selected. No migration.
- Backend, frontend and integration suites passed in the implementation session (2304, 2689 and 1226 tests respectively). That session also reported format, lint, typecheck, API drift and doc-link checks passing. API contracts were regenerated after bringing the branch to main.
- Browser review in an isolated UAT instance confirmed the empty state, an unlinked row, conditional origin fields and scrolling of the expanded form. The exact 1366×768 layout and operator visual acceptance remain to be confirmed. UAT was stopped with its data preserved.
- `ACQUISITION-003` is proposed as `best-effort` for operator review. Canonical verification is run against the frozen tree.

## 2026-12-28 — `UI-POLISH-010`: gallery photos and the phone mark

- Shared gallery cards use centred, full-bleed 4:3 photos and aligned actions. Orders use a lower icon plate.
  Cuttings use the identity cover in Gallery and retain the original list icon.
- The phone header shows the decorative Florabase mark at the left before the page title. No migration.
- Saved Chromium measurements cover 1440, 1024, 768, 390 and 320 px with square, wide, tall and small
  images. The revised 320 and 390 px header was checked in Chromium in light and dark modes.
  The 28 px mark sits 8 px from the left edge, the header is 52 px high, the controls are 44 px,
  and Collection remains visible at 320 px. The operator accepted the appearance.
- Focused Cuttings and shell tests passed (113 tests). Earlier logs record passing frontend, lint,
  formatting, typing, API, documentation and workflow checks before the final UI corrections.
  `make doc-links` passed. The isolated showcase UAT was removed after review.
  The canonical product-frontend gate passed formatting, lint, typing, API drift, all frontend tests
  (2,759 passed, 12 skipped) and the production build. Feature status is verified. Operator delivery remains pending.


## 2026-12-28 — `ENRICHMENT-013`: Kew data for names unplaced by WFO

- When every exact WFO match is unplaced and no WFO link exists, an eligible, unambiguous Kew match can supply
  the native range and origin. Existing Kew links also work without WFO. Unplaced WFO names leave Needs review
  unless an existing WFO link became unplaced or the matches have mixed status.
- Creation, refresh, retry and Recheck all share the Kew linking rule. Existing range edits remain untouched.
  Source explanations reflect whether Kew is linked.
- Focused backend tests passed (41), frontend tests passed (29), and the new PostgreSQL integration tests passed
  (2). Ruff lint and formatting passed. The first batch FULL caught two mypy errors in the Kew test.
  Referencing the simulated identity directly fixed both. Backend mypy (612 files), targeted Ruff
  checks and all 16 source tests passed. A fresh batch FULL is pending.
- No migration or new scheduled job. A later WFO release can be linked through refresh or Recheck all.
  `ENRICHMENT-013` is `best-effort`; for operator review.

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

## 2026-12-26 — Batch `beta19-d`: hidden photos, native ranges from Kew, PostgreSQL `florabase.3`

- Fourth beta.19 batch: `feat/media-hide-001`, and `ci/postgres-florabase-3`, which contains it together with
  `fix/wcvp-homonyms`. One Alembic migration: `0068`.
- The review asked for the Android app to keep working with servers from beta.15: the cover from an address, the
  gallery choice and the Kew names now fall back to what the older server supports.
- The hosted rehearsal of `MULTIARCH-002` passed for both platforms (run 51998705131, 18 minutes).
- `feature-deliver` waits for `rehearse` while its platform builds run, up to one hour in total.
- `MEDIA-HIDE-001` and `MULTIARCH-002` are `best-effort`; for operator review.

## 2026-12-26 — `MULTIARCH-002`: images for amd64 and arm64

- The release is built once per platform on native runners and joined in the protected job
  ([procedure](security/beta-distribution-001/release-publication-preflight.md#two-platforms-one-release)). Release
  manifest version 4 and `release/platform.json` version 2; one PostgreSQL SBOM per platform.
- PostgreSQL `19.0-alpine3.25-florabase.2` pinned for both platforms from two equal captures; it also converts
  databases at `20261226_0067`. This closes the open point of batch `beta19-c`.
- The local release rehearsal for amd64 passed from the build to the joined assets. The hosted rehearsal on this
  change's pull request is the first one for both platforms.
- Not proven: a real ARM installation, 2 GB of memory, and conversion from a published arm64 beta (none exists).

## 2026-12-26 — `MEDIA-HIDE-001`: photos left out of the Media gallery

- New `media_assets.hidden_from_gallery` (migration `20261226_0068`), changed through the existing
  `PATCH /media-assets/{id}`. Only the gallery reads it: records, covers, search and the picker do not.
- Images added on a supplier start hidden, and the migration applies that once to images linked to
  suppliers only. This default is a recommendation awaiting the owner's confirmation.
- `GET /media-assets` gains `visibility` (default `all`) and `hidden_total`; Media saved views gain
  `visibility` (default `shown`).
- An identity cover from an address is saved together with its image or not at all (`save_local_copy`):
  a dead link used to leave a cover and an asset without a picture.
- New identifier, proposed release class `best-effort`; for operator review.
- PostgreSQL packaging revision `florabase.3` replaces the unpublished `.2`, because the conversion must accept
  `20261226_0068`: two equal captures on native amd64 and arm64 runners.

## 2026-12-26 — Native ranges: names that WCVP lists more than once

- Cause: WCVP gave up on any name with more than one record (`wcvp_homonym_ambiguity`), even with one accepted
  record, while WFO already chose it. `accepted_wcvp_homonym` applies the same rule when name and author agree
  with the linked WFO taxon. In WCVP v16, 11,547 repeated names have one accepted record and 33,014 have none.
- The review button opened the WFO recheck, which had nothing to offer. It now opens the native range editor with
  the name filled in and searched (`open_wcvp_review`, `?tab=edit&part=native-range&review=wcvp`).
- `GET .../native-range-enrichment/taxa` returns `link_target`, the accepted taxon to confirm, so results that are
  not accepted can be chosen. Only names without an accepted target stay disabled, with the reason.
- A link confirmed by hand now closes the stored review; while its places are not applied and the range is empty,
  the plant stays listed as `native_range_review`. Catalogue add stores the same WCVP reasons as Recheck
  (`wcvp_review_code`), and the UI also reads the older ones. No migration.
- **Areas to place** has **Add all** for each area with several countries, and one button for the countries of every
  area; in the browser, the 7 areas of *Althaea officinalis* closed with 19 countries added.
- Kew spellings are searched too (hybrid sign, rank marks); names that merely start the same way are folded.
- Browser check with the real WFO and WCVP v16 indexes: *Capsicum baccatum* and *Crassula ovata* linked and filled
  when added; *Raphanus sativus*, *Stevia rebaudiana*, *Citrus limon* and *Hibiscus rosa-sinensis* confirmed by hand.

## 2026-12-26 — Batch `beta19-c`: the collection and the journal without a connection

- Third beta.19 batch, two sources: `feat/offline-stage-1` (`OFFLINE-PACK-001`, `OFFLINE-ACTIONS-001`) and
  `feat/reviewed-release-notes`, which contains `ci/arm64-capture`. One Alembic migration: `0067`.
- The release page starts from a reviewed `release/notes/<version>.md`; publication refuses a missing one.
- The PostgreSQL capture for `linux/amd64` and `linux/arm64` ran twice on GitHub's native runners with equal
  digests, on commit `e78932d5`. It was a trial: nothing was pinned or published, releases stay
  `linux/amd64` for now, and a new pin needs a new capture.
- The conversion check from PostgreSQL 18 compared the two databases after the backend had applied its
  migrations, so the first new migration made it fail. It now compares them before the backend starts.
- Open for the release preparation: revision `0067` is accepted by the PostgreSQL 18 to 19 conversion in
  the image source, but the published `19.0-alpine3.25-florabase.1` accepts `0066` only. Pin a new
  packaging revision before beta.19, or record why `.1` stays.
- After the offline review: space between a notice and the entries in Waiting to send, the usual buttons in
  its edit dialog, and no second announcement of the offline notice when the connection comes back.
- `OFFLINE-PACK-001` and `OFFLINE-ACTIONS-001` are `best-effort`; for operator review.

## 2026-12-26 — `OFFLINE-PACK-001`, `OFFLINE-ACTIONS-001`: offline use, first stage

- Server: `offline_details` (one compact answer for all record pages) and `offline_actions` (ledger,
  migration `0067`), behind the `offline-details` and `offline-actions` capabilities.
- App: `offline-pack/` (whole copy, photos, settings), `offline-actions/` and version 2 of the outbox;
  Journal, Log care and Complete use it connected or not ([ADR 0029](decisions/0029-offline-copy-and-actions.md)).
- Checked on an Android emulator in airplane mode against a UAT instance: cold start, a journal entry, a
  completed activity and care for a place; each arrived once after reconnecting. The first two had also
  survived closing the app.
- Independent review: an entry edited or discarded while the queue was sending another one was still sent
  as it was, and an edit left open could add it twice. Rows are now claimed and withdrawn in one step that
  looks at what is stored. Also corrected: a sign-in that ends during a save, saving again after a lost
  answer, a tab with the earlier app, a clock set back, and a refusal that may pass.
- Open: photos on offline journal entries; a real phone with the owner's collection.

## 2026-12-26 — Batch `beta19-b`: new navigation, and plant articles that fill themselves

- Second beta.19 batch, two sources: `feat/beta19-navigation` (`SHELL-NAV-001`, buttons on phones, the database
  connection wait and the small 1.0 fixes) and, on top of it, `feat/enrichment-002` (`ENRICHMENT-002`).
  No Alembic migration.
- Added while joining: What's New, the tour and the question about online sources no longer replace each other
  without end on Today; the restore smoke runs on pull requests that touch restore, backup, Compose or images.
- `ENRICHMENT-002` changes release class from `post-1.0` to `best-effort`; for operator review.

## 2026-12-26 — `ENRICHMENT-002`: About fills itself

- `enrichment_sources/article_round.py`: one background thread feeds the serial online worker one
  species at a time (60 s between species, 2 s between Wikipedia requests in any language, Retry-After
  honoured), at most 50 checks in 24 hours counted from `enrichment_source_states.checked_at`. No migration.
- Missing articles first (Wikidata too when the item is unknown), then articles older than 90 days.
  It runs with `articles_only`, so a cleared profile description does not come back.
- A failure pauses the round for an hour and that species for 7 days; no article: 90 days; a service
  that kept refusing: one day for the whole round.
- Independent review found a wrong 90-day wait after a Wikidata outage, picked pages that redirect, and
  a pause that was per language; all corrected with tests.
- Release class changed from `post-1.0` to `best-effort` by owner decision; for operator review.

## 2026-12-26 — Batch `beta19-a`: CSV contract, Kew synonyms and plant articles in five languages

- First beta.19 batch, one source: `feat/beta19-data`, which joins the reviewed `fix/csv-contract-1-0`,
  `docs/scope-1-0-alignment`, `ENRICHMENT-011` and `ENRICHMENT-012` with the corrections of their reviews.
  No Alembic migration. The GBIF guide names the 28 km cells now in use.
- Added while joining: unit tests for the Kew data sync and read (unit coverage 89.61% to 90.20%), and the
  new Kew test files in `scripts/verification-impact.json`.
- Checks before the FULL: 2,159 backend unit tests, 1,122 integration tests, 2,469 frontend tests, lint,
  types, API drift, workflow and document checks.

## 2026-12-26 — Invertible CSV formula protection and 1.0 CSV contract alignment (`fix/csv-contract-1-0`)

- Made CSV formula-injection protection strictly invertible for text columns before the 1.0 freeze
  (ADR 0020): `safe_cell` and `unprotect_cell` now sit side by side in
  `backend/src/florabase/import_export/service.py`. Export prefixes one `'` when text begins with
  zero or more apostrophes, optional spaces, and `=`, `+`, `-`, or `@` (so real `'=x` exports as
  `''=x`, while `'Borlotto'` is untouched); import removes exactly one `'` under the same pattern
  for text and label-reference columns only (never numbers, dates, UUIDs, or controlled values).
- Applied `unprotect_cell` once at the raw-input boundary in `parse_csv` (per-type CSV) and in
  `import_wizard/service.py` (spreadsheet wizard, including unmapped columns appended to notes),
  leaving `build_rows` untouched so cells are never unprotected twice. `data_export/service.py`
  inherits the updated `safe_cell` rule for free text and label columns. Fixed Location preview
  scope diffs to compare all `LocationUsageScope` values instead of only the original three.
- Updated `docs/features/tools/import-export.md` to cover all eight CSV kinds (adding tables for
  `provenance-sites` and `orders`, splitting `plants` and `plant-groups`, adding `IMPORT-003`
  columns, adding `shipping_cost` under Compatibility from 1.0, removing the stale
  `harvest_inventory` omission note, and stating explicitly what round-trips and what does not).
- Added `check_csv_contract` to `scripts/check-doc-links.py` (with regression tests in
  `scripts/test-doc-links.py`) to fail whenever any column in `COLUMNS`/`REQUIRED_FIELDS` drifts
  from the guide's per-type tables or Compatibility from 1.0 list.
- Checks: `make doc-links`, `python3 ./scripts/test-doc-links.py`, focused backend unit tests
  (`test_import_export.py`, `test_import_export_compat.py`, `test_import_export_api.py`,
  `test_import_wizard.py`, `test_data_export.py`, `test_data_export_stream.py`), PostgreSQL
  integration tests (`test_import_export_v2.py` including full 8-kind formula-protected round-trip,
  `test_import_export_api.py`, `test_import_wizard_api.py`, `test_data_export.py`), `ruff format`,
  `ruff check`, and `mypy`. Canonical FULL left to independent review and batch integration.

## 2026-12-26 — Align v1.0.0 release documents and proposals (`docs/scope-1-0-alignment`)

- Documentation only (no product code, no Alembic migration, no feature status or scope-manifest
  promotion).
- Evaluated all six beta-era `release-work` blockers (`RELEASE-001`, `BETA-IMAGE-001`,
  `beta-postgres-repro-001`, `BETA-SECURITY-001`, `BETA-DATA-001`, `BETA-ACCEPTANCE-001`) criterion
  by criterion in [`docs/release/evidence/beta-entries-disposition-v1.md`](release/evidence/beta-entries-disposition-v1.md),
  recording proposed dispositions (`Proposed (awaiting operator confirmation)`) and open findings
  (expired 2026-11-03 VEX drafts superseded by rc.1 `G-SEC` scans, private onboarding in
  `BETA-DATA-001` #1/#4, and durable-host reboot persistence & private RPO/RTO in
  `BETA-ACCEPTANCE-001` #1/#2/#5).
- Updated [`docs/release/scope-v1.md`](release/scope-v1.md) and
  [`docs/operate/versioning.md`](operate/versioning.md): recorded the five owner decisions of
  24–26 December 2026 (PostgreSQL 19.0 / rc.1 before 11 Feb 2027, full offline use before 1.0,
  migration squash before rc.1, Kew synonyms & introduced countries before 1.0, public demo with
  1.0), aligned offline/architecture statements with what is on `main`, kept the 1.x forward
  upgrade promise, added PostgreSQL 18→19 conversion to `G-UPGRADE`, and proposed G-CORE steps
  13–15 (PAT/stable API, Android app QR + offline read + outbox send, online enrichment + About
  tab) plus Step 1 guided tour verification.
- Created [`docs/release/page-inventory-v2.md`](release/page-inventory-v2.md) from
  `frontend/src/shell/navigation.ts`, `frontend/src/geography/routes.ts` and `frontend/src/App.tsx`
  (keeping `page-inventory-v1.md` untouched as history), and pointed `scope-v1.md`,
  `acceptance-v1.md`, `g-ux-template.md` and `g-core-template.md` to v2 and the proposed steps.
- Audited all 40 `docs/release/evidence/certify/` maps (broken file/test/page/doc refs and rc.1
  gate coverage vs remaining gaps) and catalogued all 37 `TODO(DOC-04 ...)` markers in
  `docs/user-guide/` (9 `verify`, 28 `screenshot`) without editing `docs/user-guide/`.
- The operator then approved all proposals (2026-12-26): three beta entries are `implemented`, three
  are class `record`, and the rulings are in the scope-change record. Only `DOC-04` now blocks
  `--release-candidate`. No `certify` entry was promoted.
- Checks before that approval: `make doc-links`, `python3 scripts/check-features.py`,
  `python3 scripts/check-features.py --release-candidate` (still reports the 7 blockers until
  operator confirms the 6 beta dispositions; after confirmation only `DOC-04` blocks).

## 2026-12-26 — Kew WCVP synonyms and introduced countries (`ENRICHMENT-011`, `feat/enrichment-011`)

- Implemented local Kew WCVP synonyms (`status = 'Synonym'` only) and introduced countries on
  botanical identities without an Alembic migration or WCVP index rebuild.
- Backend: added `WcvpSource.synonyms_by_accepted_ids` (single scan per batch), shared Python and
  SQL active-link read guard (`native_range_enrichment/kew_data.py`), atomic replacement of
  `source_synonym` rows and `enrichment_source_states.details["introduced_ranges"]` across
  `WcvpLocalSource.run`, `PUT /link`, taxonomy recheck (single and bulk), and catalog bulk add
  (with one-scan preload, release-match guard, and preservation across `record_state`,
  `set_accepted_areas`, and scheduled markers). Added read-only
  `GET /api/v1/botanical-identities/{id}/native-range-enrichment/kew-data` (species names before
  infraspecific ranks, identity's own name and owner names excluded) and
  `GET /api/v1/botanical-identities/kew-synonym-matches?q=` (`%`/`_` escaped). Kept unfiltered
  `GET /botanical-identities`, `GET /synonyms`, `inspect_reconciliation`, CSV export, full data
  export, and `merge_duplicate_identity` free of `source_synonym` rows; owner's synonyms win in
  both orders; global search and Enrichment search gate Kew synonyms by the active-link SQL guard.
- Frontend: added collapsible read-only "From Kew (WCVP)" list on Overview, debounced directory
  search unioning client filter with `kew-synonym-matches` ("Kew synonym: ..."), separate
  "Introduced in" list in native-range views, and diagonal-stripe patterned introduced and
  native+introduced fills + legend on the identity map (Explore > Geography remains native-only).
  Removed the unused `source_synonym` block, its test, and its unused i18n key from
  `IdentityReconciliationPanel`. Added `kew-data` to offline read cache (`OFFLINE_ONLY`).
- Docs & backlog: registered `ENRICHMENT-011` (`best-effort`, `implemented`) in `docs/features.json`
  next to `ENRICHMENT-010`, `docs/release/scope-v1.json`, and `docs/release/scope-v1.md`; updated
  `docs/features/explore/native-range-enrichment.md`, `docs/user-guide/reference-data.md`, and
  `CHANGELOG.md`.
- Checks: `ruff check src tests` pass; `ruff format --check src tests` pass; `mypy src` pass (311
  files); focused backend unit tests pass (38 passed); PostgreSQL integration tests pass
  (`test_kew_synonyms_and_introduced.py` 2 passed; `test_data_export.py`, `test_search.py`,
  `test_golden_dataset.py` 54 passed); `make api-check` and `make doc-links` pass; frontend
  `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, and 7 focused Vitest suites (65 tests) pass.
  Browser QA on a per-worktree UAT instance with real WCVP v16 data verified *Solanum lycopersicum*
  (62 synonyms, 78 introduced countries, 12 unplaced; directory search for `Lycopersicon esculentum`)
  and *Rosa canina* (1,050 synonyms, 9 introduced countries including Russia native+introduced overlap)
  at 390, 1024, and 1440 px in light and dark themes; UAT instance retired cleanly.
- Independent review (`fix/enrichment-011-review`): the source switch is now read inside the SQL guard, so
  global search runs no extra query (two query-count tests had failed); both new GET routes are classified for
  the public demo; a WCVP file installed again from the same release still counts as the same release; a new
  link scans the WCVP file once, not twice; an identity refresh locks its row; the map tooltip and territory
  list name introduced coverage instead of "0 identities"; a species with only unplaced introduced areas shows
  them. Unit tests with mocked links were adapted.
- Not run here: full canonical `make feature-verify` / FULL gate (reserved for Claude's independent
  review and batch run); cold-page-cache save measurement (dropping host page cache would affect
  other running instances; warm UAT saves measured 404.7 ms for tomato and 569.9 ms for *Rosa canina*).

## 2026-12-26 — About tab groups French, German and Spanish articles (`ENRICHMENT-012`, `feat/enrichment-012`)

- Added per-language heading rules in `backend/src/florabase/species_articles/rules.py` and wired
  `article.language` through `parser.py` and `service.py` on read. French (`fr`), German (`de`) and
  Spanish (`es`) each have their own group patterns, dropped headings, health-caution words and
  plain headings, matched ignoring case, accents and typographic apostrophes while keeping original
  heading spelling. English and Italian keep identical behaviour from the shared rules; languages
  outside the five keep the shared fallback grouping and dropped headings and check all five
  languages' health-caution words.
- Extended `_REFERENCE_MARK_RE` for French and Spanish Wikipedia editorial marks (normal or
  non-breaking spaces) without touching other brackets such as `[…]` or phonetic transcriptions, and
  cleaned introduction and section text on read for already-saved articles.
- Added `headings-fr-de-es.json` (508 real headings) and three shortened CC BY-SA 4.0 article
  fixtures (*Trachycarpus fortunei* `fr`, *Weißbeerige Mistel* `de`, *Agave americana* `es`).
  Updated ADR 0027, `docs/features/explore/species-about.md`, `docs/user-guide/reference-data.md`,
  `docs/features.json` (`ENRICHMENT-012`, `implemented`), and `docs/release/scope-v1.json`
  (`best-effort`). Left `CHANGELOG.md` untouched for beta.19.
- Checks: `pytest --no-cov tests/enrichment/test_species_articles.py` (136 passed),
  `./scripts/test-integration.sh backend/tests/integration/enrichment/test_species_articles_api.py`
  (29 passed), `make test-backend` (2114 passed, 5 skipped, 90.23% coverage), `ruff check .` (0
  issues), `ruff format --check .` (654 files formatted), `mypy` (0 issues in 577 files),
  `make api-check` (no drift), `make doc-links` (515 documents passed). Canonical FULL gate not run
  per task instructions.
- Independent review on `feat/enrichment-012-2`: all rules were run on the headings of about 118 plant
  articles per language, most of them not in the fixture. English and Italian give the same result as
  before. Sections under "More from the article" go from 67% to 9% in French, 94% to 10% in German and
  68% to 6% in Spanish. The review added health words that were missing ("Doses toxiques",
  "Wirkungen", "Efectos en animales") and corrected a few groups ("Zitronen in Kunst und Kultur",
  "Forstwirtschaftliche Schädlinge").

## 2026-12-26 — Every screen without the More list (`SHELL-NAV-001`, `feat/shell-nav-001`)

- The phone bar is Today, Collection, Record, Activity, Explore. Sourcing is no longer a workspace: Suppliers,
  Orders, Acquisitions and Spending (`#/sourcing`, renamed) are Collection pages, and Collection has three groups.
- New page `#/you` (You and this app), opened by the person button in the phone header; its badge replaces the
  connection pill there. It reads nothing from the server and opens on an offline cold start, as does `#/explore`.
- Up to 75rem the Collection, Activity and Explore pages show links before totals. From 48.01 to 75rem the side
  panel starts closed, with its own stored choice and a Show panel button in the rail.
- Built on `fix/phone-buttons`. No migration, API or dependency change, and no address changed.
- The app asks the server again when a page falls back to saved copies and when `#/you` opens: before, a server
  that stopped without a network event was still shown as connected.
- Checks: whole frontend suite, lint, types, formatting, build and documentation links. In Chromium with showcase
  data at 320, 360, 390, 820 and 1440 px, light and dark: no sideways overflow, Collection's links end above the
  bar at 390 by 844, offline states, and both tours to the end at 360, 390, 820 and 1440 px. Not checked on a
  phone.
- Independent review: `#/you` came in a separate download, so a browser that had lost its server showed an empty
  page; it is now part of the shell, and a style sheet that cannot be loaded shows the usual notice. On a phone
  held sideways Show panel covered Explore; below 36rem of height (40rem with the connection indicator) the rail
  scrolls instead.

## 2026-12-26 — Buttons on phones (`fix/phone-buttons`)

- The System / Light / Dark control wrapped its words in the app's More sheet, where it shares a 360 px row
  with Reminders (38 px per button). The rail and More sheet now show icons with accessible names and tooltips;
  Settings → Appearance shows icon and word on one line down to 320 px.
- Measured over 100 distinct pages, tabs and forms and their dialogs with showcase data at 360 px, and the pages
  at 320 px. Nothing extends beyond the screen. Fixed: Field capture (and the update notice and an offline
  notice in `App.tsx`) drew links and photo labels as plain text because they used a class that does not exist;
  disclosure titles, Today links, map full screen, Locations expand, inline "Add", Enrichment row
  selection and text actions were under 44 px.
- The tour's step bars have a larger touch area (about 27 by 30 px; Next and Back are the main controls).
- Left as they are: seven-day strip (43 px, 38 px at 320 px) and month calendar (40 px at 320 px), which are
  seven columns wide; the 32 px logo link in the header, until the navigation work; links inside text and lists.
- No migration, API or dependency change. Repeat the measurement of the More sheet and header after the
  navigation work.

## 2026-12-26 — A burst of requests no longer locks the backend up (`fix/database-connection-wait`)

- Cause, reproduced on a throwaway instance: authentication and the endpoint run as two worker-thread steps, and
  the connection taken by the first is kept until the second ends. With about 50 or more simultaneous requests the
  15 pooled connections were held by requests waiting for a thread, and the 40 threads by requests waiting for a
  connection. Nothing moved until the 30-second pool timeout, then requests failed with 500 and the next ones
  repeated it. Production runs the same code and could do the same; it recovered alone only once requests stopped.
- Not the cause: requests abandoned by the client, checked with 150 of them, leave no connection behind.
- Fix: at most 10 requests own a database session at once; the others wait without a thread or a connection. Five
  connections stay free for exports, online enrichment, reference jobs and the use date of API tokens (the
  independent review found three were not enough when all of them run together).
- Evidence, one CPU, eight simulated pages of 15 requests: before, 68 of 120 failed after 60 s; after, none of 240
  failed and all ended in 4.6 s; twenty pages (600 requests) in 14.4 s. The new test fails without the limit.
- FastAPI now refuses a request-scoped Session when the route is created, so that guard test asserts the refusal.

## 2026-12-26 — Pre-1.0 small fixes (`fix/pre-1-0-small`)

- **Stable OpenAPI slice:** `public_slice()` in `backend/src/florabase/api/stability.py` strips the
  browser-only `X-CSRF-Token` header parameter from the 7 CSRF-protected stable write operations
  (full OpenAPI and runtime API unchanged). `applyCsvImport` in
  `backend/src/florabase/import_export/api.py` now references named schema `ImportApplyEnvelope`
  (registered via `install_stability_openapi`) and declares `text/csv`. Regenerated
  `backend/openapi.json`, `frontend/src/api/schema.d.ts`, and
  `backend/tests/fixtures/openapi-public-v1.json`; added contract tests in
  `backend/tests/test_public_api_contract.py`.
- **Manual paired backup verification:** updated the copy-paste block in
  `docs/operate/installation.md` to check non-empty output, `pg_restore --list`, and
  `attachment_artifacts.py validate-archive` before writing `SHA256SUMS`, stopping on failure with a
  warning. Verified both happy and corrupted-dump failure
  paths on a disposable stack.
- **Documentation corrections:** added `FLORABASE_REFERENCES_SETUP` to the settings table and
  corrected the PWA offline-read wording in `docs/operate/installation.md`, replaced retired
  `FLORABASE_BACKUP_DIR` in `docs/operate/security.md`, and split the PWA/deployment links in
  `docs/operate/mobile.md`.
- **Restore smoke in CI and release gate:** added `restore-smoke` job to `.github/workflows/ci.yml`
  with path-scoped `restore-smoke-scope` in `scripts/ci-verify.py` (runs on PRs touching restore,
  backup, Compose, or images, and on every `push` to `main`) and added `restore-smoke` to the
  required `ci.yml` jobs in `scripts/beta-release-checks.py` and `docs/release/rel-01-tooling.md`.
  Timed `make smoke-restore` locally at 78.90 s (`RESTORE_SMOKE_PASSED`).
- **Release withdrawal & bug report templates:** added *Withdrawing a bad release* to
  `docs/release/rel-01-tooling.md` (manual steps vs current tooling; never deleting images) and
  added `.github/ISSUE_TEMPLATE/bug_report.yml` and `.github/ISSUE_TEMPLATE/config.yml`.
- **Checks:** focused pytest (`test_public_api_contract.py`, `test_import_export_api.py`, 17
  passed), backend `ruff` + `mypy`, `make api-check`, frontend `pnpm typecheck`, disposable-stack
  manual backup test (happy + failure + restart), `make smoke-restore` (78.90 s),
  `make test-verification-impact` (48 passed), `make test-beta-images` (107+4 passed),
  `make workflow-check` (re-verified `ruff-format-workflow` after fixing 1 test file),
  `make doc-links` (516 documents), PyYAML parse check on `.github/ISSUE_TEMPLATE/*.yml`.
- **Independent review (`fix/pre-1-0-small-2`):** main merged, with the changelog entries moved out of
  the published beta.18 section; the manual backup block starts the stack again after a failure too,
  like `scripts/backup.sh`; plain issues stay allowed, because `CONTRIBUTING.md` and `SECURITY.md`
  ask for them; `restore-smoke` is described with the other CI jobs. Full
  canonical verification deferred to independent review/batch per prompt rules.

## 2026-12-26 — v0.1.0-beta.18 publication record

- On `docs/beta-18-publication` from `origin/main` `667c7410` (writer `claude-pub18`; docs only).
  [evidence/beta-18-publication.md](release/evidence/beta-18-publication.md) records the tag, run
  `51938059513`, the Release assets, GHCR digests, attestations, APK run `51941257542` and the conversion of a
  disposable beta.17 installation with the published images.
  `release/scope-v1.md` names `v0.1.0-beta.18` as the current baseline.

## 2026-12-26 — v0.1.0-beta.18 release preparation

- On `docs/beta-18-prep` from `origin/main` `4dfb2541` (writer `claude-beta18-prep`; no migration).
  `make release-set-version VERSION=0.1.0-beta.18 WRITE_UPGRADE_FROM=1` moves every version surface and the
  public API snapshot to `0.1.0-beta.18`, and the upgrade source to `0.1.0-beta.17` at Alembic
  `20261224_0066`; `make api-generate` refreshed `openapi.json`.
- `CHANGELOG.md`: the Unreleased entries become `v0.1.0-beta.18 — 2026-12-26`, with the PostgreSQL 19 upgrade
  steps first. What's new has six highlights, and the README names the article languages and map backgrounds.
- Release drills with production images of this preparation and the published older ones: `v0.1.0-beta.17` with a
  copy of the DEV data converted to PostgreSQL 19 in 17 seconds with identical table contents and photos, then
  went back to beta.17 with the saved marker, again identical; `v0.1.0-beta.16` was refused with the message to
  install beta.17, still started on beta.16, and reached beta.18 through beta.17; the beta.17 paired backup
  restored into an empty beta.18 installation with identical contents. DEV itself was converted after a trial
  on a copy. Not covered: a real NAS and a real phone.
- Progress rotation: milestones before the `v0.1.0-beta.17` release preparation moved verbatim to
  [archive/progress/v0.1.0-beta.17.md](archive/progress/v0.1.0-beta.17.md).
- ARM images are planned for beta.19 (operator decision, 2026-12-26).
- Not published: the tag, the image workflow and the publication record follow the merge.
