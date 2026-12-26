# Engineering progress

> Earlier milestones through `v0.1.0-beta.6` are archived in [archive/progress-until-beta-7.md](archive/progress-until-beta-7.md). Milestones before the `v0.1.0-beta.10` release preparation are in [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md), milestones before the `v0.1.0-beta.11` release preparation are in [archive/progress/v0.1.0-beta.11.md](archive/progress/v0.1.0-beta.11.md), milestones before the `v0.1.0-beta.12` release preparation are in [archive/progress/v0.1.0-beta.12.md](archive/progress/v0.1.0-beta.12.md), milestones before the `v0.1.0-beta.13` release preparation are in [archive/progress/v0.1.0-beta.13.md](archive/progress/v0.1.0-beta.13.md), milestones before the `v0.1.0-beta.14` release preparation are in [archive/progress/v0.1.0-beta.14.md](archive/progress/v0.1.0-beta.14.md), milestones before the `v0.1.0-beta.15` release preparation are in [archive/progress/v0.1.0-beta.15.md](archive/progress/v0.1.0-beta.15.md), and milestones before the `v0.1.0-beta.16` release preparation are in [archive/progress/v0.1.0-beta.16.md](archive/progress/v0.1.0-beta.16.md). Per-beta rotation started at `v0.1.0-beta.11` release prep (see [workflow/verification-and-gates.md](develop/workflow/verification-and-gates.md#documentation-and-review-artifact-placement)).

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
- Not run here: full canonical `make feature-verify` / FULL gate (reserved for Claude's independent
  review and batch run); cold-page-cache save measurement (dropping host page cache would affect
  other running instances; warm UAT saves measured 404.7 ms for tomato and 569.9 ms for *Rosa canina*).

## 2026-12-26 — Batch `beta18-e`: PostgreSQL 19 with automatic conversion from 18

- Source, on main after PR #333: `feat/postgres-19-final` (`feat/postgres-19` and the corrections from its review).
  No Alembic migration. DEV keeps its PostgreSQL 18 volume until the operator runs `make dev-postgres-upgrade`.
- Review: the source was read again and its main proofs repeated by someone other than its author; see the
  milestone below.

## 2026-12-26 — Independent review of PostgreSQL 19 (`POSTGRES-19-001`, `feat/postgres-19-final`)

- Reviewed `feat/postgres-19` at `38f0f6ad` on images built from it, with disposable data only. Repeated and
  passed: a row written on 18 after a conversion and then killed is converted again; a failing dump or restore
  stops 18 cleanly and leaves one work dump after three attempts; `docker stop` during a slow restore and at
  four moments of 18's crash recovery ends in under a second with 18 "shut down"; the password never appears in
  a process argument. The image identity was reproduced.
- The release gate, called through the function that publication uses, passes on the candidate (171 s) and fails
  when one value of one row is changed after the restore ("table public.plants content MD5 changed").
- Corrected here: `make dev-postgres-upgrade` wrote its backups readable by other local users, now `0600` and
  asserted by `make smoke-dev-upgrade`; documentation that still named PostgreSQL 18 as the current version.
- Also corrected: the feature entry depended on an identifier that does not exist, and the environment workflow
  tests asked Docker about the real DEV volume. They no longer do, and the new DEV volume guard has its own test.

## 2026-12-26 — PostgreSQL 19.0 with automatic 18-to-19 conversion (`POSTGRES-19-001`)

- Moved Florabase to PostgreSQL 19.0 (`19.0-alpine3.25-florabase.1`, reproducible index digest
  `sha256:eb10d824ea196683c17b6c6771d1a270ca57183d2ec8d905c41f01515a8a1b1f`, platform digest
  `sha256:173e8e2398c4c2416902f6ca498766f14245d79063787d61312f7d0c30aebda6`) with embedded
  PostgreSQL 18.7 converter binaries (`postgres:18.7-alpine3.25` under `/opt/postgresql-18/`) and
  automatic, non-destructive 18-to-19 dump-and-restore conversion inside `db`
  (`postgres/florabase-postgres-upgrade-18-to-19.sh`, `HEALTHCHECK --start-period=15m`), leaving
  `compose.yaml` unchanged and `postgres/18/docker` untouched; backend moved to
  `postgresql19-client` and atomically transitions `state/installation.env` (saving
  `installation.env.pg18`) only when `florabase.converted_from` matches `18:<old_system_id>`.
- Moved `compose.dev.yaml` to `postgres:19.0-alpine3.25`, added `make dev-postgres-upgrade`
  (`scripts/dev-postgres-upgrade.py`, reusing the conversion script with explicit system ID after a
  verified backup) and `dev-up` PG 18 volume refusal, updated Dependabot to allow 19.x and defer
  `>=20, <21`, and wired `scripts/smoke-postgres-18-to-19.py --mode smoke` (from published
  `v0.1.0-beta.17` images by digest) into `SCAN/SMOKE` plus `scripts/test-postgres-upgrade-revisions.py`
  into `make workflow-check`. Added [ADR 0028](decisions/0028-postgresql-19-automatic-conversion.md),
  updated installation, backup/restore, demo, and dependency baseline docs, `docs/features.json`,
  `docs/release/scope-v1.json`, `docs/release/scope-v1.md`, and `CHANGELOG.md`. No Alembic migration.
- Checks: `make check` pass; `make workflow-check` pass (107+4 beta image tests, 23 beta runtime
  tests, 14 arm64 tests, 3 PG version tests, 2 upgrade-revision tests, Dependabot policy, ruff/mypy);
  `make test-integration` on PG 19.0 pass (`1118 passed, 0 failed, 72 skipped`);
  `make smoke-beta-images` pass; `make smoke-restore` pass (`RESTORE_SMOKE_PASSED`, 2026-12-25);
  `make smoke-dev-upgrade` pass (including disposable PG 18→19 DEV volume upgrade);
  `make release-preflight-local` pass (`BETA_RELEASE_REHEARSAL_PASSED`, Trivy 0 CRITICAL/HIGH/MEDIUM/LOW/SECRETS
  across all 3 images, `SCAN/SMOKE` conversion smoke passed in 166.3s, plus red proof on skipped
  table data); beta.17 isolated restore on PG 19 and all three rollback paths verified; PG 18.7 vs
  19.0 API performance comparison across 48 endpoints showed 45 faster and 0 regressions.

## 2026-12-25 — Batch `beta18-d2`: guided tour, clearer Schedule and Journal, no bands in GBIF areas

- Sources, on main after PR #331: `fix/gbif-area-bands`, `feat/tour-001-final` (`feat/tour-001-review` and its
  fixes) and `feat/schedule-sections-001`, which holds `feat/journal-icons-001`. Frontend only, no migration.
- Review: each source was read again by someone other than its author. The one finding, in the tour, is fixed and
  tested.
- Replaces batch `beta18-d` (PR #332): its FULL passed here, but two tests that depended on timing failed on
  GitHub. They were fixed in the source.

## 2026-12-25 — Dark bands in the GBIF areas when zooming in

- Reported on the demo: grey horizontal bands across dense areas of Species distribution. Grids saved before
  the finer GBIF data fill every second column on about every third row, so the blurred masks hold wide flat
  stretches at the value 2, and the edge of the drawing sat at 1.92: those stretches were painted half
  transparent. The threshold is now 1.5 with a soft edge of at most half a step, so a whole-number stretch is
  either filled or empty. Areas grow slightly; freshly fetched grids had no such stretches.
- Checks: a regression test that failed before the change; the same drawing code on the demo's own
  *Eschscholzia californica* grid at zoom 2 to 6 (flat half-transparent pixels at zoom 6: 59,905 before, 1 after)
  and on fresh *Eschscholzia californica* and *Digitalis purpurea* data (0 before and after); Chromium at
  1440 px with old and fresh data in Plain, Relief and Satellite, dark, and Relief, light.
- The showcase GBIF pack still holds the old coarse data: no bands, but blockier areas until it is fetched again.

## 2026-12-25 — Independent review of the guided tour (`TOUR-001`, `feat/tour-001-review`)

- `feat/tour-001` at `f9aee009` joined with main `ccf6fd28` and tried in Chromium at 1440 px and 360 px on two
  disposable instances: a real read-only demo with the showcase data, photos and GBIF pack, and an empty server.
- Fixed: the card sat inside the page, which is inert while the next page loads, so focus left the tour at every
  step (it is now drawn outside, and pages opened by the tour do not take focus from it); Escape in a dialog also
  closed the tour; the species distribution step opened an empty map (it now opens on the fig); the last step
  offered both **Skip tour** and a closing button. Four step texts reworded.
- After the operator's first try-out: the online enrichment question waits until the tour is closed (or is known
  not to start), and three steps were added to each journey: a finished sowing, **Media** and **Orders** in the
  demo (10 steps), **Schedule**, **Print labels** and **Import / Export** at first sign-in (8 steps).
- After the second try-out the journeys also cover workflows, enrichment, acquisitions and an example Collection
  section: 14 steps in the demo, 11 at first sign-in. The demo shows enrichment through the fig's saved article
  and workflows through the Journal, because **Record** is closed to visitors and its enrichment table is empty.
- Checks: types, lint, format and the whole frontend suite. Canonical FULL left to the batch. Not tried on an
  Android device.
- Second independent read (`feat/tour-001-final`): the tour and the online enrichment question could switch each
  other on and off without end, and crash the page, when a session came back on **Today** before either was
  answered (an offline start or a new sign-in). The question now steps back for the tour. A test that failed
  before the change covers it. The demo tour opened in 36 of 36 fresh Chromium loads.
- The first GitHub run of the batch failed in two tests that depended on timing: the expired session on Plants
  (the page now opens a little differently, so its dialog came before the test's click; 6 of 18 runs failed) and
  the deletion dialog. Both now wait for what they check: 0 of 18 runs failed. Product code unchanged.

## 2026-12-25 — Shared guided tour with public demo and first sign-in journeys (`TOUR-001`, `feat/tour-001`)

- Frontend-only increment: extracted the shared `GuidedTour` component (`frontend/src/shell/tour/`)
  with progress bar, Back / Next / Skip, Escape event claiming, title focus, guarded navigation that
  keeps the current step if an unsaved form blocks leaving, and a non-blocking `data-tour-target`
  highlight ring that chooses the visible target, follows resize/scroll/late loading, avoids
  overlapping the card at 1440 px and 360 px (staying above the phone bottom bar), and respects
  `prefers-reduced-motion` and `forced-colors`.
- Public demo journey (`DEMO-001` / `TOUR-001`): updated `DemoExperience` to use `GuidedTour` with
  7 steps following the showcase fig (*Ficus carica* 'Dottato' and "Fig, mother tree") via runtime
  read-only lookups (`listBotanicalIdentities`, `listPlants`) and list fallbacks (`#/identities`,
  `#/plants`, `#/lineage`), preserving `?tour=1`, banner restart, `sessionStorage` dismissal, lazy
  loading, and zero writes.
- First sign-in journey (`TOUR-001`): added lightweight `FirstSignInTourTrigger` + lazy-loaded
  5-step `FirstSignInTour` (Today, **Record** highlight, Collection with workspace navigation
  highlight, **Settings → Data sources**, Today with **Add your first species**, **Import a
  spreadsheet**, and **Close**). Auto-starts only for an authenticated non-demo owner on Today with
  `counts.botanical_identities === 0` (reusing Today's cached/in-flight dashboard read), no prior
  stored answer in What's New's shared Capacitor Preferences / `localStorage` adapter, and after
  `OnlineEnrichmentPromptLayer` is answered without a reload. Added `florabase.tour.firstSignIn.v1`
  to `EXCLUDED_PRIOR_USE_KEYS` and shared `whats-new/deferral.ts` so the tour and What's New never
  overlap or false-trigger on fresh installs.
- Added a **Guided tour** group with **Start guided tour** to **Settings → Help** for both demo and
  owner modes (even when the collection is non-empty). Updated `docs/features.json` (`TOUR-001`,
  `implemented`), `docs/release/scope-v1.json` (`best-effort`), `docs/operate/demo-mode.md`,
  `docs/user-guide/first-hour.md`, `docs/agent-map.md`, and `CHANGELOG.md`.
- Checks: unit tests (`GuidedTour.test.tsx`, `FirstSignInTour.test.tsx`, `DemoExperience.test.tsx`,
  `styles.test.ts`, `catalogs.test.ts`, `whatsNew.test.tsx`, `HelpAndSources.test.tsx`), real-browser
  Chromium QA on disposable `florabase-uat-branch-feat-tour-001` (retired afterwards) across 1440 px
  and 360 px, light and dark, keyboard Escape, and zero-overlap ring assertions; `make check` and
  `git diff --check origin/main HEAD`. Canonical FULL left to the batch.

## 2026-12-25 — Schedule sections as quiet cards

- Overdue, Today and the other Schedule sections are one card each. Overdue has an amber heading with a
  clock, Today one in the palette's main colour (green by default) with a sun. The heavy coloured rules, the side bars and the lines between
  activities are gone, in the calendar's day panel too: space separates the activities (operator's choice).
- A row says how late or how soon the work is once, in a badge beside its date. Before, it repeated
  the state ("Due today" twice).
- Frontend only: no API, schema or migration change. Builds on the action icons below.
- Checks: whole frontend suite in three shards (266 files, 2,443 tests), then after the review's small
  corrections the Schedule, events and appearance tests (144), `tsc -b`, ESLint, stylelint ratchet,
  Prettier and `make doc-links`; Chromium at 1180, 820, 390 and 360 px with the owner's buttons shown.
  Independent review passed. Canonical `make feature-verify` not run yet: it belongs to the batch.

## 2026-12-25 — One icon for each Journal and Schedule action

- `frontend/src/events/eventIcons.ts` is the only map from an action to its icon (all 18 Journal kinds are
  distinct); `ActionIcon` draws it in the identity, Plant and Plant group Journals, the Almanac and
  Schedule rows. The Journal page reads the same map. Five icons were added to `Icon.tsx`.
- Icons are hidden from assistive technology (`aria-hidden`); the action's name always stays. Planned
  and cancelled work is outlined and dashed.
- Not changed: the entry type list in **Add entry** (a native select cannot show icons), the month grid
  and the short activity lists of Sowings, Seed lots and Cuttings.
- Frontend only: no API change, no migration. Alessandro chose this variant from two on real screens.
- Checks: whole frontend suite (266 files, 2,443 tests), `tsc -b`, ESLint, stylelint ratchet, Prettier,
  `make doc-links`, and Chromium at 1180, 390 and 360 px. Independent review passed after corrections.
  Canonical `make feature-verify` not run yet: it belongs to the batch.

## 2026-12-25 — Batch `beta18-c`: smooth GBIF areas, plain, relief or satellite maps

- Source: `feat/map-styles-3`, which holds `feat/gbif-areas-2`, `feat/map-styles-2` and one test follow-up, on
  main after PR #330. No migration.
- Review: the corrections made after the first review were read again, with no findings.
- The first whole integration run had 1,189 passed and one failure, the showcase GBIF pack test described
  below; after its fix that file passes (8 tests).

## 2026-12-25 — Map background styles: Plain, Relief and optional Satellite (`MAPS-STYLES-001`)

- Every Leaflet map now supports three background styles via `addBasemap` in `frontend/src/maps/basemap.ts`
  without rebuilding the map (preserving place, zoom, markers, popups, territories and focus): **Plain**
  (flat land and sea, offline), **Relief** (bundled Natural Earth relief fading out from zoom 4 to 7,
  still the default, offline), and **Satellite** (NASA GIBS Blue Marble shaded relief & bathymetry,
  online only, off until chosen, `maxNativeZoom: 8`, hidden at zoom 11+ in favour of the plain map).
- Added shared on-device preference `frontend/src/maps/mapStyle.ts` (`localStorage` key
  `florabase.map-style.v1`, in-memory fallback when storage is unavailable, unknown values fall back
  to Relief) and `MapStyleControl` (reusing `.segmented-control`, `role="radiogroup"`, arrow/Home/End
  keyboard support, 44 px touch targets) in `MapWorkspace` for Collection origins, Species distribution,
  Native ranges and Provenance sites. Identity page maps and `PointPicker` follow the same preference
  without their own control.
- Added `mapSatelliteEnabled` (default `true`) to `frontend/public/runtime-config.js`,
  `FLORABASE_MAP_SATELLITE_ENABLED` / `runtime_config.map_satellite_enabled` in `GET /api/v1/system/info`
  (additive API change; OpenAPI, frontend schema and public snapshot updated), and mobile `systemInfo` /
  offline snapshot handling (older servers and snapshots omitting the field count as `true`).
- Added gentle offline/tile-error fallback (`SatelliteNotice` with retry; single tile error ignored;
  automatic recovery on `online`), high-contrast satellite tokens (`--map-satellite-label`,
  `--map-satellite-halo`, `--map-satellite-border`) with dark-mode imagery dimming, print/`forced-colors`
  plain fallback, and NASA GIBS ESDIS acknowledgment in Settings → Data sources and
  `docs/architecture/geography-data.md`. No database migration and no new dependencies.
- Checks: ESLint, stylelint ratchet, Prettier, `tsc -b`, Ruff check/format, `mypy src`, `make api-check`,
  `make doc-links`, full frontend suite (264 files, 2,420 tests), full backend unit suite (2,065 passed,
  5 skipped, 90.19% coverage), and Chromium QA at 1440 px and 390 px in light and dark appearance
  (confirming 0 external requests on Relief/Plain and only `gibs.earthdata.nasa.gov` on Satellite).
  Canonical `make feature-verify` intentionally left for post-review.
- Independent review (`feat/map-styles-2`: main after PR #330, `feat/gbif-areas-2` and `feat/map-styles`
  joined). Corrections: the style choice no longer adds two rows to the bar; Plain and Relief stay available
  when the operator removes Satellite; a map closer than the imagery goes says so instead of silently showing
  the plain map; a failed tile is tried once more before it counts, because a short network change removed the
  imagery in the browser check; a new choice clears an old "not available" message; tile requests carry no
  referrer; the lowest GBIF classes keep a light edge on satellite in the dark appearance too. All four pages
  were then seen on Satellite at 1440 px in light and dark, and, except for Provenance sites, on a 390 px
  screen.
- Follow-up in `feat/map-styles-3`: the whole integration suite showed that the showcase GBIF pack test still
  imitated the old zoom 1 tiles. It now imitates the descent from zoom 2 to zoom 4 and checks that the refused
  tile, not another error, stops the pack. Product code unchanged.

## 2026-12-25 — Batch `beta18-b`: backend on Alpine 3.25, one source for the PostgreSQL version

- Sources: `fix/alpine-3-25-backend` and `ci/postgres-version-source`, on main after PR #329. They prepare
  PostgreSQL 19 but stay on 18.7. No migration.
- Review: the package pins match Alpine 3.25 for x86_64 and aarch64, and every rendered Compose stack is
  unchanged. With another major set on purpose, both the version check and the integration test fail.
- The two sources joined on batch `beta18-a` passed 1,118 integration tests, the workflow and environment
  checks, and a backend image build with `pg_dump` 18.7 on Alpine 3.25.1.

## 2026-12-25 — Batch `beta18-a`: Wikipedia articles in all your languages, steadier tests

- Sources: `feat/enrichment-010-main` (`feat/enrichment-010-2` joined with main after the beta.17 record) and
  `fix/test-reliability`. First batch of beta.18. No migration.
- The `ENRICHMENT-010` changelog entry moved to a new Unreleased section, so the published beta.17 text is
  unchanged.
- Review of `fix/test-reliability`: the new field capture test fails on the old provider and passes on the new
  one. Each joined source passed types, lint, format and the whole frontend suite.

## 2026-12-25 — Backend production image moved to Alpine 3.25 (`fix/alpine-3-25-backend`)

- Moved `backend/Dockerfile` (`builder` and `runtime` stages) and `release/inputs.json` (`base_images.python`) from
  `python:3.14-alpine@sha256:eb2c62658b8d51bff0acc408504b76521d02030de56a8a3c1e830083e89b89d2` to
  `python:3.14-alpine3.25@sha256:9d944bbbe74e157fd2489f44c5217fdf29c5edde90a11f1a99626570ae0ce193`
  (Python 3.14.11 on Alpine 3.25.1; multi-arch index covering `linux/amd64` and `linux/arm64/v8`). Left the
  Debian development stage, `postgres/Dockerfile` and `frontend/Dockerfile` unchanged.
- Rebuilt the `apk add` pin list for Alpine 3.25 (`x86_64` and `aarch64` verified identical in `v3.25/main`):
  dropped `zlib=1.4-r0`, `libssl3=3.5.10-r0` and `libcrypto3=3.5.10-r0` (already in the Alpine 3.25.1 base);
  pinned `busybox=1.38.0-r13`, `busybox-binsh=1.38.0-r13`, `ssl_client=1.38.0-r13` (base has `1.38.0-r9`; `r13`
  fixes `CVE-2026-124747`, `CVE-2026-38753`, `CVE-2025-60876`, `CVE-2026-38755`), `sqlite-libs=3.54.1-r1` (base
  has `3.54.1-r0`; `r1` fixes `CVE-2026-119586`), and `postgresql18-client=18.7-r1` (staying on PostgreSQL 18
  client until Lot 3). Updated `scripts/test-dependabot-policy.mjs` for the explicit `alpine3.25` tag. No
  Alembic migration and no API change.
- Checks: all locked Python packages resolve from wheels (`--only-binary=:all: --require-hashes`) on `amd64`
  and via `pip --dry-run` for `musllinux_1_1_aarch64`/`musllinux_1_2_aarch64` (native `scripts/arm64-images.py`
  not run on this `linux/amd64` host); before/after `compose.yaml` comparison shows image size 251.8 MiB →
  245.5 MiB (−6.3 MiB), idle backend memory 140.1 MiB → 140.1 MiB, start wait 13.10 s → 13.06 s, ready 13.28 s →
  13.21 s; runtime smoke verified first install, sign-in, photo upload + thumbnail, WFO SQLite 3.54.1 builder +
  hardened reader, and `pg_dump` + `pg_restore --list` (666 entries, PostgreSQL 18.7); `make check`,
  `make workflow-check`, `make test-integration` (1,113 passed, 72 skipped), and `make release-preflight-local`
  (Trivy: 0 CRITICAL, 0 HIGH across `backend` [alpine 3.25.1 + python-pkg], `frontend` [alpine 3.24.4], and
  `postgresql` [alpine 3.24.4]). Canonical FULL left to the batch.

## 2026-12-25 — One tracked source for the DEV and disposable PostgreSQL version (`ci/postgres-version-source`)

- `compose.dev.yaml` (`services.db.image`, currently `postgres:18.7-alpine3.24`) is now the single
  tracked source for the PostgreSQL server image used by DEV and disposable workflow stacks;
  `docker compose -f compose.dev.yaml` remains valid standalone with no new dependency or Compose
  file. No user-facing behaviour change and no Alembic migration.
- `scripts/compose_stacks.py` exposes `dev_postgres_image`, `dev_postgres_major`,
  `dev_postgres_pgdata`, and `render_integration`, and derives the standalone `integration` stack
  from `compose.dev.yaml`. `scripts/dev_golden.py`, `scripts/perf/measure.py`,
  `scripts/perf/test_measure.py`, `scripts/smoke-workflow-cleanup.py`, and
  `scripts/test-stage-evidence.py` now derive from it instead of hardcoding `18.7-alpine3.24` or
  `/18/docker`.
- `scripts/disposable_workflow.py` passes `FLORABASE_EXPECTED_PG_MAJOR` from `compose.dev.yaml` to
  the integration `tests` container, and `backend/tests/integration/test_database.py` renames
  `test_postgresql_18_has_current_migrations` to
  `test_postgresql_server_matches_expected_major_and_migrations`, failing whenever the running
  server major differs from `compose.dev.yaml`.
- Added `scripts/test-postgres-version.py` (`make test-postgres-version`, wired into
  `make test-environment-workflow` and `make workflow-check`) to fail on stray PostgreSQL server
  versions in live files, hardcoded versions in derived consumers, or DEV vs `postgres/Dockerfile`
  major mismatches, with an explicit exclusion list for archives, evidence, history and synthetic
  test fixtures. Documented how to change the version in
  `docs/develop/dependency-maintenance-baseline.md`.
- Checks: rendered Compose configs for all 11 stacks in `compose_stacks.py` identical before and
  after; negative proofs passed (integration failed with `PostgreSQL 18 != expected PostgreSQL 19`
  and `make test-postgres-version` failed on a stray `postgres:18.6-alpine` in
  `docs/operate/backup-restore.md`, both restored); `verification_impact.plan_paths(["compose.dev.yaml"])`
  selects `full` and `test-stage-evidence.py` (22/22) confirms DB image/model invalidation;
  `make workflow-check`, `make check` (513 docs, backend unit/lint/mypy, 261 frontend files / 2,405
  tests), `make test-integration` (1,113 passed, 72 skipped, zero residual resources), and
  `git diff --check origin/main HEAD`. Canonical FULL is left to the batch.

## 2026-12-25 — GBIF distribution as smooth areas from zoom-4 data (`MAPS-DISTRIBUTION-003`, `feat/gbif-areas`)

- Backend (`provider.py`, `occurrence_grid.py`, `schemas.py`, `scripts/showcase_gbif_pack.py`):
  refreshes now descend from the 16 `z=2` tiles to `z=4` (pruning empty subtrees), run at most 4
  concurrent tile requests over one reused HTTP client per refresh, retry transport/5xx errors once
  after a short pause without retrying `429`, enforce a 25 s overall timeout, build an `R=1024`
  grid (~28 km at 45° latitude) with high-latitude row fill (`±0.17578125/2°`), and coarsen 2×2 to
  `512` and `256` from single-counted square counts if 30,000 cells or 256 KiB JSON is exceeded.
  Added additive `finer_data_available: bool` (non-empty 512/256 grids under 7,500 cells) and
  resolution-truthful `binning` labels; regenerated OpenAPI and TypeScript API types. No migration
  and no new dependency.
- Frontend (`DensityGridLayer.ts`, `OccurrenceDensityMap.tsx`, `OccurrenceMapPanel.tsx`, i18n):
  precomputes cumulative blurred masks (`0.25/0.5/0.25` separable kernel with max-pooled mip levels
  down to 256 so isolated cells stay >= 4 CSS px wide at zooms 1–6), renders smooth ~85%-opaque
  filled areas onto an oversized canvas that pans without redrawing during normal drags, raises
  `basemap-names` above `occurrence-grid`, shows the owner-only quiet refresh hint when
  `finer_data_available` is true and Online sources are on, and updates all map/legend/details copy.
- Measurements: live GBIF refreshes — *Welwitschia mirabilis* 5.69–7.42 s (56 tile reqs, 93 cells,
  0.7 KiB), *Aeonium arboreum* 9.21–12.34 s (96 tile reqs, 842 cells, 5.8 KiB), *Achillea
  millefolium* 24.52 s (212 tile reqs, 24,100 cells, 164.8 KiB; first cold run hit the 25 s timeout
  cleanly). Browser perf at 4× CPU slowdown, 390×844 @ dpr=2, 24,100 cells: 0 redraws during drag,
  median frame 16.7 ms (p95 16.7 ms), redraws 15.9–23.5 ms (median 17.8 ms, max 23.5 ms). Visual
  review in Chromium at 1440 px and 390 px in light/dark across all three species.
- Checks: Ruff, mypy, ESLint, Prettier, stylelint ratchet, typecheck, `make api-check`,
  `make doc-links`, `scripts/test-showcase.py`, PostgreSQL integration tests (occurrence grid API,
  migration 0061, demo read-only), full frontend test suite, and full backend unit test suite.
  Canonical FULL gate (`make feature-verify`) deferred to review.
- Independent review (`feat/gbif-areas-2`, writer `claude-geography-maps`): the northern row fill now
  also covers GBIF's snapping of its lattice to squares (some rows between 60° and 70° were still
  sparse on live *Achillea* data: 24,100 cells become 24,949, 170 KiB); the legend, note and details
  name the cell size of the saved grid (28, 55 or 110 km); the canvas now really sits in the
  `occurrence-grid` pane (it was in Leaflet's overlay pane, above the country names) and the names
  have a nearly solid halo over the areas. Live refreshes in the review: 5.5 to 17.2 s for five species, all under 25 s.

## 2026-12-25 — v0.1.0-beta.17 publication record

- On `docs/beta-17-publication` from `origin/main` `bc276928` (writer `claude-pub17`; docs only).
  [evidence/beta-17-publication.md](release/evidence/beta-17-publication.md) records the tag, run
  `51777657830`, the Release assets, GHCR digests, attestations and APK run `51780469526`.
  `release/scope-v1.md` names `v0.1.0-beta.17` as the current baseline.

## 2026-12-25 — v0.1.0-beta.17 release preparation

- On `docs/beta-17-prep` from `origin/main` `9d70d400` (writer `claude-beta17-prep`; no new migration).
  `make release-set-version VERSION=0.1.0-beta.17 WRITE_UPGRADE_FROM=1` moves every version surface
  and the public API snapshot to `0.1.0-beta.17`, and the upgrade source to `0.1.0-beta.16` at Alembic
  `20261220_0063`; `make api-generate` refreshed `openapi.json`.
- `CHANGELOG.md`: the Unreleased entries become `v0.1.0-beta.17 — 2026-12-25`, with the three migrations
  and the upgrade steps. What's new has six highlights, and the README names the **About** tab.
- Release drills with production images of this preparation: `v0.1.0-beta.16` with a copy of the DEV data
  from before beta.17, and `v0.1.0-beta.15` with seeded data. Each was updated through the three
  migrations with no row count changed, rolled back from the automatic pre-upgrade dump and restored
  into an empty installation with identical table contents and photos. Not covered: a real NAS and a
  real phone.
- Progress rotation: milestones before the `v0.1.0-beta.16` release preparation moved verbatim to
  [archive/progress/v0.1.0-beta.16.md](archive/progress/v0.1.0-beta.16.md).
- Checks: static checks, 2,405 frontend tests, 2,065 backend unit tests, 1,113 integration tests and the
  workflow tests passed. One workflow test about interrupting the gate failed once, when the tests ran
  in a background job, and passed when repeated in the foreground.
- Not published: the tag, the image workflow and the publication record follow the merge.

## 2026-12-25 — Batch `beta17-e`: adjustments from the pass on DEV

- Sources, stacked in this order: `fix/dev-i18n-catalogs`, `fix/record-wfo-link-main` and
  `fix/enrichment-sources-visible`, on main after PR #325. The last one also carries the maps changes of
  `fix/maps-wheel-and-land-main`. No migration and no API change.
- Each source was reviewed on its own. An earlier batch, `beta17-d`, was replaced before its FULL gate and
  never delivered.

## 2026-12-25 — A long name no longer hides the Enrichment sources (`fix/enrichment-sources-visible`)

- Found by the operator on DEV: Explore > Enrichment listed only the names. The sources were still in
  the table, but a Golden name of 255 characters without spaces widened the name column past the screen,
  with the scroll bar below the last row. Names in that column now break. CSS only.
- Checks: a real browser with six sources and a 254-character name, at 1850 px (all sources fit) and 390 px
  (cards, no overflow); the page's tests. At 1280 px with the side panel open the table still scrolls sideways.

## 2026-12-25 — DEV picks up changed interface texts (`fix/dev-i18n-catalogs`)

- After an update with DEV running, Vite kept serving the old compiled text catalogs, so pages with a
  new text crashed (the identity page, without its **About** label). `i18nCatalogs` in `vite.config.ts` now
  links each catalog file to its compiled module, and the page reloads. Development only; the
  production build is unchanged.
- Checks: with Vite running, a text added to a catalog is served after the change and was not before it;
  types, lint and i18n tests pass.

## 2026-12-25 — The three maps zoom with the wheel and keep their land color

- Found by the operator on DEV. Past zoom 4 the relief fades out; the plain land under it used the
  panel color, almost black in the dark theme. The new token `--map-land` is the relief's average land in each
  appearance. The wheel zoomed only Collection origins; it now zooms all three Geography pages and still
  scrolls an identity's page. The density colors were raised: the lowest class had 1.0:1 on the dark land.
- Checks: the map tests, with the wheel on and off, typecheck, lint, and a real browser with both
  appearances from zoom 3 to 8. No API, migration or data change.

## 2026-12-25 — Add species links the WFO name picked (`fix/record-wfo-link`)

- Record, Add species called two addresses the backend never had (`/taxonomy/status` and
  `/taxonomy-link`, since PR #280), and its test mocked one of them. It now reads the identity's
  taxonomy after saving and confirms the name picked, unless the server already linked it: saving an
  identity runs the local WFO source, so a first link would be refused with `409`.
- Species saved before: a certain match was linked when saved. Recheck uses the same rules, so it links
  what was missed only because WFO was not ready, and lists names with several matches for review.
  Recheck all in Settings, Data sources covers every identity; the one in Explore, Taxonomy only those
  with a collection record. If the owner picked a synonym among names spelled alike and one of them
  is accepted, saving linked the accepted one, and Recheck does not list it.
- `src/api/addresses.test.ts` checks the `/api/v1/` addresses written literally in the frontend against
  the generated declarations. It does not see parts added by a function, such as the `/link` of
  `confirmLink`. No migration and no API change.
- Checks: frontend `src/api`, `src/record`, `src/taxonomy` and `src/reference-catalog`, types, ESLint
  and Prettier; the four new tests that matter fail on the old code; the same requests against the
  real API in `test_enrichment_diagnostics.py` (4 passed). The canonical FULL gate is left to the batch.

## 2026-12-25 — Wikipedia articles in several languages on the About tab (`ENRICHMENT-010`)

- On `feat/enrichment-010` (writer `neon`), on top of `ab0982d0`; no migration, no new setting, no API
  schema change.
- Backend: `WikipediaOnlineSource._save_articles` now saves every configured language that has a
  sitelink on the Wikidata item, keeping first-language profile description, picked-article
  preservation, reuse, and per-host spacing. Failures of extra languages saved for the first time
  leave the source `linked` and the language in `available_languages`, while `rate_limited` in any
  language is always reported and retried. `get_identity_about` hides automatic articles of removed
  languages while another article remains to show without deleting rows; picked articles are always
  returned.
- Frontend: moved `languageName` to `frontend/src/i18n/language.ts`. Replaced the comma-separated
  input in Settings → Data sources with a named language list (`Opens first`, `Move to first`,
  `Remove`, `Add a language` select up to 10, unknown codes preserved, focus and status
  announcements). Replaced the `Read in …` buttons on **About** with an `Article language` switch
  group (`aria-pressed`, wrapping cleanly at 360 px, read-only visitors see saved languages only,
  focus stays on the pressed button, `dir="auto"` on article and lineage text).
- Checks: Ruff check & format check, mypy (576 files, 0 issues), backend unit suite (2,072 passed,
  5 skipped, 90.19% coverage), integration `test_species_articles_api.py` (28 passed), frontend
  typecheck, ESLint + stylelint, Prettier check, Vitest (`IdentityAbout.test.tsx`,
  `EnrichmentSources.test.tsx`, `SettingsPages.test.tsx`, `catalogs.test.ts`, `cssTokens.test.ts`:
  71 passed), `make api-check` (no drift), `make doc-links` (513 documents), and headless Chromium
  inspection of Settings and About at 1280 px and 360 px in light and dark modes (zero horizontal
  overflow). Canonical FULL gate left to review/delivery.
- Review corrections (`feat/enrichment-010-2`): the language buttons use `aria-disabled` while an article
  is fetched, because a disabled button lost the keyboard focus in a real browser; the demo read-only
  test names the new button; the changelog has its own entry, so the beta.17 text stays as it was.
- Review checks: the whole frontend suite, enrichment unit tests and all integration files on
  disposable databases; the real app in a browser at 1024 px and 360 px, with an Arabic article, a
  failed and a successful fetch.

## 2026-12-25 — Steadier and quicker checks (`fix/test-reliability`)

- From the test audit of 25 December. The field capture queue no longer updates its screen after that
  screen is gone: the late update was the `window is not defined` that failed main quality on 23
  December. Sending still finishes. A new test fails on the old code.
- Component tests now clean up after themselves in one place (`src/test/setup.ts`); nine files did not.
- A message missing from a catalog still fails the tests, but in the development version it shows its key
  and an error in the console instead of closing the whole page.
- Every backend change in the `affected` tier now also runs the sign-in, read-only demo and list order
  tests (`backend_invariant_tests`). FULL already ran them.
- ESLint uses two workers: 83 instead of 164 seconds on a four-core machine, with about 4.5 GB of memory.
- Checks, outside the project containers on Node 24 and Python 3.14: all 2,399 frontend tests, types,
  lint, format, production build, verification impact (47 tests) and the selected backend unit tests.
  Not run: PostgreSQL integration tests, the other workflow suites and FULL.

## 2026-12-25 — Batch `beta17-c`: About part 2, shared maps, GBIF link names

- Sources, stacked in this order: `feat/enrichment-009-lot2-main`, `feat/maps-shared-base-main` and
  `fix/gbif-link-after-rename-main`, on main after PR #324. Migrations `20261224_0065` and
  `20261224_0066`.
- Checks on the joined tree at `8bbe6712`: 2,397 frontend, 2,065 backend unit and 1,112 integration tests,
  lint, types, API drift, verification impact and workflow helpers. Its review asked for one focus fix;
  the focused tests passed after it. The canonical FULL gate runs on this batch.
- Open, low: `docs/design/themes-controls/build-review.py` still reads the removed `world-110m.json`; a
  GBIF link that came from a merged duplicate gets the survivor's name history.
- The operator tries this version on DEV before `v0.1.0-beta.17` is published.

## 2026-12-25 — A late page title no longer takes focus back

- PR #324 failed GitHub quality once on `App.test.tsx` "desktop rail opens workspaces", as PR #310 had.
  Cause: `usePageTitle` moved focus to the new page's heading up to ten seconds after a navigation if
  focus was back on the link that started it, even after the person had used another control. Now the
  first focus elsewhere, outside a dialog, settles that; if the control used is then removed, the
  heading still takes focus.
- Checks: under half a CPU the App test failed 5 of 24 runs before the change and none of 22 after; new
  tests in `usePageTitle.test.tsx`, one of which fails on the old code.

## 2026-12-24 — GBIF link after a rename (`fix/gbif-link-after-rename`)

- On top of `ENRICHMENT-009` part 2; migration `20261224_0066` adds
  `external_taxon_links.identity_scientific_name`, the name a link was confirmed for. Reproduced first:
  after a rename the page showed the old species' link as confirmed, with its occurrence map.
- A link counts as right when the name it was confirmed for, or GBIF's own name, is the present one.
  Any other link now needs review in the API, in Reference, in Maps and in Species
  distribution; the occurrence routes answer `external_taxon_link_outdated`. The GBIF source replaces
  it only with a match as strict as a first one. An accepted-name correction carries the link along; a
  merge keeps the name it was confirmed for, and prefers the link that is right for the survivor.
- An automatic match is saved only if the identity still has the name that was looked up, and never
  over a link the owner confirmed meanwhile. An outdated link no longer counts as a disagreement
  that holds back World Flora Online.
- Existing links get the name the identity had on the day of the link, from its name history;
  accepted-name corrections do not count as renames. A rename older than the name history
  (migration `20261109_0045`) left no trace, so such a link counts as confirmed for the present name.
- Checks: backend unit 2,024 passed (coverage 90.15%), Ruff and mypy; integration on GBIF links,
  the migration, species distribution, enrichment, identities, matching, demo and export 87 passed, 1
  skipped; frontend 117 passed, types and lint; a real rename against GBIF. Golden pins updated
  (`external_taxon_links`, both profiles). Two independent readings, the second with a pass. The
  canonical FULL gate is left to the beta.17 batch.

## 2026-12-24 — Geography maps: one background, one choice of species

- On `feat/maps-shared-base` (writer `claude-geography-maps`), on top of `fix/native-ranges-phone-bar`
  and `feat/provenance-sites-page`; no migration and no API schema change. Native ranges uses the shared
  Leaflet background; the chosen species, the place and the zoom follow the switch between the maps;
  Collection origins filters by species, also in saved views (`provenance_map.identity`).
- Boundaries: Natural Earth 1:50m map units (same release, approved download) instead of 1:110m. 244 of
  250 territories have a shape; the file is 445 KB, 166 KB compressed, and loads only with Native ranges.
- Found while checking in the browser and fixed: the end of a drag chose the territory below, and the
  outline of a hovered territory took the click meant for it.
- Checked in Chromium with synthetic data: switching through the three maps at 1440 and 390 px keeps the
  species, place and zoom; drag, click, hover and arrow keys on the territories; three species with
  stripes; full screen; the map on the identity page; the map bar in 84 states (320 to 1440 px) without
  overlaps. Frame times with a four times slower processor are like those of Collection origins (median
  17 ms).
- Independent review, ten findings fixed: a press on a large territory could pan the map and lose the
  click, leaving a territory jumped back to the last chosen one, a species without origins lost the
  place, a handed-on place could be used again later, and smaller points (reduced motion, the name of
  the species for screen readers, Kiribati's frame).
- Checks: all 2,349 frontend tests,
  typecheck, ESLint, Prettier, the stylelint ratchet, `tests/test_saved_views.py`, Ruff, mypy,
  `make doc-links` and `make license-check`. Not run: the FULL gate, integration tests and a real phone.

## 2026-12-24 — Species article, part 2 (`ENRICHMENT-009`)

- On `feat/enrichment-009-lot2`, on top of part 1 (writer `claude-enrichment-009`; migration
  `20261224_0065`: table `taxon_summaries`, and `identity_articles.wikidata_item` may be empty). The
  **About** tab explains order, family and genus, lets the owner pick another article that survives
  refreshes, and opens the article in another configured language.
- The showcase and the public demo read frozen texts (`articles.json`, credits in `CREDITS.md`).
- Tried against the real services with *Arbutus unedo* and *Olea europaea* in Italian and English.
- Golden baselines: one more empty table in both profiles.
- Independent review: passed with fixes. A choice made while a refresh is running is kept, one article
  that fails no longer stops the other languages, a choice in a removed language can be given back,
  and focus follows the article when the language changes. The reviewer read those corrections too; what
  was left (a rerun after a rate limit downloaded an article again, and hid behind another failure) is
  corrected.
- Checks: unit suite 2,026 passed (coverage 90.19%); integration for enrichment, online sources, data
  export, usage, schema drift and identities; frontend tests of the touched areas, type check, linters
  and document links; showcase dataset check; golden base and comprehensive before the review
  corrections, which change neither the schema nor the golden data. The canonical FULL is still open.

## 2026-12-24 — Batch beta17-b (second of beta.17)

- `ci/batch-beta17-b` from `origin/main` `f4972997`: the beta.16 leftovers (form dialogs that ask before
  discarding, semicolon CSV, deletion notice) and part 1 of `ENRICHMENT-009`. Migration `20261224_0064`;
  the API description only gains entries.
  Manifest: [batch-beta17-b.json](release/evidence/batches/batch-beta17-b.json).
- Joining found three things, fixed in the joined branches: the notes window of **About** did not close on
  a click outside, the recheck integration test did not expect the `excluded` count, and one Media page test did
  not wait for the focus on the heading.
- On the joined sources: static checks, 2,378 frontend tests, 2,038 backend unit tests, 1,097
  integration tests (before the frontend-only fixes) and the workflow checks passed. The golden checks passed on
  `449fc05f`, before the join.
- Open: part 2 of `ENRICHMENT-009`; the GBIF link that stays after a rename.

## 2026-12-24 — Species article and notes, part 1 (`ENRICHMENT-009`)

- On `feat/enrichment-009` from `origin/main` `834c3225` (writer `claude-enrichment-009`; migration
  `20261224_0064`, three new tables, downgrade refused while notes exist). The **About** tab of a
  botanical identity shows the saved Wikipedia article by topic, its source, and the owner's notes.
  [ADR 0027](decisions/0027-species-articles.md) and the
  [feature guide](features/explore/species-about.md) hold the decisions and the contract.
- The online client now spaces requests per host across the whole process and waits out `Retry-After`
  after 429 and 503.
- Two faults found while trying it against the real services: `wikidata` now recognises GBIF's new
  Catalogue of Life keys (`P10585`), and an error inside a normal MediaWiki answer is no longer taken
  as "nothing found".
- Golden baselines: three empty tables in both profiles. The comprehensive baseline also takes the
  native-range proposal and application hashes of the `v3` country crosswalk that beta.16 introduced;
  that manual check had not been run since.

## 2026-12-24 — Batch beta17-a (first of beta.17)

- `ci/batch-beta17-a` from `origin/main` `834c3225`: Provenance sites in the map layout, the Native ranges bar
  on a phone, and react-intl 13. No migration, no contract change.
  Manifest: [batch-beta17-a.json](release/evidence/batches/batch-beta17-a.json).
- On the joined sources: static checks, 2,341 frontend tests, 1,954 backend unit tests (coverage 90.31%),
  the workflow checks and the local release rehearsal passed. Integration tests run in the FULL gate only,
  because no backend file changed.
- Open: a real phone; the provenance site dialog still does not ask before discarding.

## 2026-12-24 — Provenance sites in the map layout (`feat/provenance-sites-page`)

- Branch from `f9a5c8e6` (writer `claude-geography-maps`; frontend and documentation only, no
  migration, no contract change). Requested by the operator after the three Geography maps.
- The page and the page of one site use `MapMetrics` and `MapWorkspace`. `SitePanel` replaces the list
  on the left and the quick preview under the map. Only a missing position is marked in the list.
- The number cards filter by coordinates and by use; the filter is not part of a saved view.
- A Leaflet map first shown in a hidden phone pane now frames its sites when it gets a size.
- Measured in Chromium at 1853x927, 1280x800 and 390x844 with synthetic data: header, search and map
  width match Collection origins; the row of saved views adds its height, as before.
- Independent review: on a phone, loading, a failed read and "no sites" were in the hidden pane, and a
  site saved while a number card was active left the list; both fixed, with the smaller findings.
- Checks: `tsc`, ESLint, the stylelint ratchet, Prettier, `make doc-links` and the frontend suite in three
  shards (one test failed under load and passed alone); after the review fixes, the touched folders and
  `App.test.tsx` again. Not run: the FULL gate, a real phone, a screen reader.
- Open: styles for the old site layout remain in `reference-layout.css` and `shell-layout.css`, unused.
  The provenance site dialog still does not ask before discarding.

## 2026-12-24 — react-intl 13 (`fix/deps-2026-12e`)

- From `origin/main` `834c3225` (writer `claude-deps-2026-12e`; no migration, no application code). Replaces
  Dependabot #319: `react-intl` 12.2.3 → 13.0.0, with `@formatjs/intl` 6.2.1 → 6.2.3 and `intl-messageformat`
  12.2.1 → 13.0.0. `@formatjs/icu-messageformat-parser` stays 3.5.23; the backend locks did not change.
- The breaking change upstream concerns `@formatjs/ts-transformer`, which Florabase does not use. The published
  packages differ only in `package.json` and the script-tag bundles, which Florabase does not import.
- Two production builds from the same source, one per version: 344 of 345 files are byte-identical. Only
  `THIRD_PARTY_NOTICES.txt` differs, in the version numbers of its paths.

## 2026-12-24 — Native ranges: map bar on a phone

- On `fix/native-ranges-phone-bar` from `origin/main` `834c3225` (writer `claude-geography-maps`; CSS
  only, no migration or API change). With a species chosen, **Clear selection** broke into one letter
  per line at 390 px, and also at window widths of 800 and 1100 px. The Native ranges bar now wraps
  its modes, Clear selection and display options as one row; the other map pages are unchanged.
- Checked in Chromium with synthetic data: the three maps, with and without a selection, normal and
  full screen, at 320, 360, 390, 768, 800, 1100 and 1440 px. No control overlaps another, leaves the
  bar or loses its touch height, and the page does not scroll sideways. `NativeRangesScreen.test.tsx` guards the CSS rules, because jsdom has no
  layout. Not run: the FULL gate and a real phone.

## 2026-12-24 — Leftovers of beta.16, second part (`fix/beta17-leftovers-2`)

- Stacked on `fix/beta17-leftovers` `2fdd2a7b` (writer `claude-beta17-leftovers`; no migration; the
  API description only gains entries).
- `MaterialDeleteDialog` announces the deletion and `DeletedNotice`, in the workspace above the page,
  shows it in the list the record closes to, until the person opens another page. It replaces the three
  messages that were set in the closing record pane and never seen; cuttings had none.
- A label without letters or digits is confirmed by typing it exactly.
- `RecheckCounts.excluded`: records excluded from WFO have their own count and row. A record with
  only WCVP excluded still counts by its WFO result.
- The 409 of the five material deletes documents `record_has_dependents`, `delete_preview_stale` and
  `cascade_limit_exceeded` (`CascadeConflictResponse`). The bodies are unchanged.
- Catalogue bulk add reports `source_disabled` instead of `source_unavailable` when WCVP is switched
  off in Settings.
- Checks: `tsc`, ESLint, Prettier; component, taxonomy, App, plant, sowing, seed-lot and cuttings
  tests; ruff, mypy and the backend tests of the touched modules; API drift. Chromium on this
  worktree's own instance at 1280 and 390 px: plant, sowing, seed lot `***` and cuttings deleted with
  the notice in the list and gone on the next page; the recheck row with a substituted response,
  because that instance has no WFO source. Not run: the FULL gate and integration tests, which belong
  to the beta.17 batch.

## 2026-12-24 — Leftovers of beta.16 (`fix/beta17-leftovers`)

- From `origin/main` `834c3225` (writer `claude-beta17-leftovers`; no migration, no API change).
- Form dialogs share `useFormDismissal` (`components/useUnsavedChangesGuard.tsx`): a click outside, or
  Escape, closes a clean form, asks when it changed and does nothing while it saves. Added to twenty
  dialogs; pickers that only select, results, information and `ConfirmDialog` are unchanged.
- The spreadsheet wizard detects a comma or semicolon CSV from the header row (`import_wizard/sheet.py`)
  and, in a semicolon file only, reads a decimal comma in quantities and refuses `1.000` and `1,000`.
- Two unstable tests: `readCache.test.ts` restored storage before the background save had run (the old
  test fails when that save is 1 ms late, the new one does not); `DashboardSearch.test.tsx` loaded
  the Media page inside a one-second wait and searched on every typed letter.
- Independent review: no blocking defect; its findings (five more form dialogs, the wording for
  three-decimal quantities, header ties, a question outliving its form, text dragged out of a field)
  are fixed. Open: half-typed degrees/minutes/seconds in a provenance site are not seen as a change.
- Checks: `tsc`, ESLint and Prettier; the changed component test files, mobile, media and components
  tests, import-export and cache tests; ruff, mypy and the 36 import wizard tests; the two unstable
  files in 14 parallel runs beside 8 CPU loops, all passed (before: 2 of 12 failed). Chromium on this
  worktree's own instance at 1280 and 390 px: transfer, re-identify, cross, pot on, germination, new
  identity, add media and provenance site each close clean, ask when changed, keep and discard. Not run: the FULL
  gate and integration tests, which belong to the beta.17 batch.

## 2026-12-24 — v0.1.0-beta.16 publication record

- On `docs/beta-16-publication` from `origin/main` `e3402c64` (writer `claude-pub16`; docs only).
  [evidence/beta-16-publication.md](release/evidence/beta-16-publication.md) records the tag, run
  `51591405040`, the Release assets, GHCR digests, attestations and APK run `51595061972`, and the
  first dispatch that was refused because main CI had failed on one unstable test.
  `release/scope-v1.md` names `v0.1.0-beta.16` as the current baseline.
- Open: the race in `src/cache/readCache.test.ts` ("still answers a successful read when storage is
  full"), test only.

## 2026-12-24 — v0.1.0-beta.16 release preparation

- On `docs/beta-16-prep` from `origin/main` `f9a5c8e6` (writer `claude-beta16-prep`; no migration).
  `make release-set-version VERSION=0.1.0-beta.16 WRITE_UPGRADE_FROM=1` moves every version surface
  and the public API snapshot to `0.1.0-beta.16`, and the upgrade source to `0.1.0-beta.15` at Alembic
  `20261220_0063`; `make api-generate` refreshed `openapi.json`.
- `CHANGELOG.md`: the Unreleased entries become `v0.1.0-beta.16 — 2026-12-24`. The upgrade summary
  says that without a migration there is no automatic pre-upgrade dump, so the paired backup is the
  only way back.
- What's new: six highlights for `0.1.0-beta.16` in `frontend/src/whats-new/releases.json`.
- README: the new functions, and a new `docs/assets/readme-showcase.png` from a disposable instance
  of this version with the `DEMO-002` showcase collection; the photo credits are linked below it.
- Release drills with the PostgreSQL 18.7 image on `f9a5c8e6`: `v0.1.0-beta.15` with a copy of the DEV
  data and `v0.1.0-beta.14` with seeded data, each updated, rolled back and restored into an empty
  installation with identical table contents and photos; `make smoke-restore` and
  `make smoke-dev-upgrade` passed. DEV moved to 18.7 with identical data. Not covered: a real NAS and
  a real phone.
- Progress rotation: milestones before the `v0.1.0-beta.15` release preparation moved verbatim to
  [archive/progress/v0.1.0-beta.15.md](archive/progress/v0.1.0-beta.15.md).
- Checks on the joined preparation with rebuilt images: static checks, 2,335 frontend tests, 1,954
  backend unit tests, 1,084 integration tests, the workflow stages and
  `make release-preflight-local` passed.
- Not published: tag, image workflow and publication record wait for the owner's approval.
