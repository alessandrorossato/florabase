# Engineering progress

> Earlier milestones through `v0.1.0-beta.6` are archived in [archive/progress-until-beta-7.md](archive/progress-until-beta-7.md). Milestones before the `v0.1.0-beta.10` release preparation are in [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md), milestones before the `v0.1.0-beta.11` release preparation are in [archive/progress/v0.1.0-beta.11.md](archive/progress/v0.1.0-beta.11.md), milestones before the `v0.1.0-beta.12` release preparation are in [archive/progress/v0.1.0-beta.12.md](archive/progress/v0.1.0-beta.12.md), milestones before the `v0.1.0-beta.13` release preparation are in [archive/progress/v0.1.0-beta.13.md](archive/progress/v0.1.0-beta.13.md), and milestones before the `v0.1.0-beta.14` release preparation are in [archive/progress/v0.1.0-beta.14.md](archive/progress/v0.1.0-beta.14.md). Per-beta rotation started at `v0.1.0-beta.11` release prep (see [workflow/verification-and-gates.md](develop/workflow/verification-and-gates.md#documentation-and-review-artifact-placement)).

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

## 2026-12-24 — Batch beta16-e (fifth of beta.16)

- `ci/batch-beta16-e` from `origin/main` `fe2693d7`: PostgreSQL 18.7 image, the public demo without
  actions that cannot be saved, the Account and spreadsheet import pages, one layout for the three
  Geography maps, and the toolbar, picker, lineage and record Overview fixes. No migration.
  Manifest: [batch-beta16-e.json](release/evidence/batches/batch-beta16-e.json).
- On the joined sources with rebuilt images: static checks, 2,331 frontend tests, 1,954 backend unit
  tests (coverage 90.31%), 1,084 integration tests on PostgreSQL 18.7, the workflow stages and the
  local release rehearsal passed.
- Looked at in Chromium on a disposable instance with a copy of the DEV data (1853 and 390 px): the
  maps, record Overviews, directories, Account and Import; the Taxonomy tree has one root, Plantae.
- Open: the photo source label of a plant that shows its identity cover lies at the bottom of the
  window (already in beta.15); DEV moves to PostgreSQL 18.7 after the merge.

## 2026-12-24 — Account page and spreadsheet import (`fix/settings-account-import`)

- From `c183857d` (writer `claude-settings-account-import`); frontend, tests and documentation only,
  no migration, no contract change.
- **Account:** the dark band was the form action bar, painted with the page colour on a card. The bar
  now reads `--form-surface`, set by the settings cards, dialogs and Record steps. Password is on the
  left, tokens and devices on the right; one column below 80rem. At 1853x927 with no token and one
  device the page fits without scrolling (it was 1330 px high).
- **Import a spreadsheet:** the row type comes first and shows the useful columns, an example table and
  **Download example**, a static `.xlsx` per type. The backend suite runs the same files through the
  real mapping and check; both suites pin their SHA-256. The per-type CSV import and export are in a
  closed **Advanced** block.
- Checked in Chromium, desktop and phone, dark and light, and all six steps with the downloaded
  Seed lot example. Checks: `make format-check`, `make lint`, `make typecheck`, `make doc-links`, all
  frontend tests (2,308) on the first commit, and after the review fixes the import and text tests
  again, with `test_import_wizard.py` (25). Independent review passed. FULL not run.
- The date columns of the examples are Text: Excel turns a typed `2024-03` into a full date, and the
  import would then keep a day nobody wrote.
- Open: a CSV separated by semicolons (Excel in Italian) is read as one column; it needs a backend
  change. Without the WFO source, the names step shows a general server error, as before; the import
  still works.

## 2026-12-24 — One layout for the three Geography maps (`feat/geography-maps`)

- Branch from `c183857d` (writer `claude-geography-maps`; frontend and documentation only, no
  migration, no contract change). Step 1 of the operator's request to make the three maps uniform.
- `MapSwitch` (three links) is in the header of each map and of Geography. The side panel lists only
  Geography, current on all maps; `Destination.pages` keeps the maps in the command palette and in
  Recent. Canonical and legacy addresses, breadcrumbs and saved views are unchanged.
- `MapWorkspace` is the one frame: control bar, map, legend and notes, side panel, full screen with
  the panel. `MapFrame`, `MapPanel` and `MapMetrics` replace the three separate layouts.
- The Native ranges map has no browser tooltip; its name stays for assistive technology. On a phone
  the **Mapped territories** number opens the panel it points to.
- Measured in Chromium at 1853x927, 1280x800 and 390x844 on synthetic data: switch, search, numbers,
  map and panel have the same position and size on the three pages. Choosing a species or a filter
  adds the row of saved views, as in every directory, and moves the map down by its height.
- Checks: Prettier, ESLint, the stylelint ratchet and `tsc -b` in the quality image, the whole frontend
  suite in shards (2,314 tests) and `make doc-links`. Not run: the FULL gate, a real phone.
- Independent review: full screen was broken for maps outside the three pages, and could cut off the
  notes of Native ranges; both fixed, with the smaller findings. Full screen was then measured on the
  three pages, Provenance sites and an identity's range and occurrence maps at 1280x813, 1920x813
  and 844x388.
- Open (step 2, not started): one base map and projection, and keeping the chosen species when
  switching.

## 2026-12-23 — PostgreSQL 18.7 (`fix/postgres-18-7`)

- Image `18.7-alpine3.24-florabase.10` from the upstream tag `18.7-alpine3.24` (52 CVEs fixed in the
  server; same package pins as `.9`). Dependabot #318 is not merged: its digest is on Alpine 3.25.
  DEV, test and performance stacks use `postgres:18.7-alpine3.24`. No migration, `compose.yaml`
  unchanged. Digests, package table, compatibility rehearsal and the `REINDEX` answer (none needed)
  are in the [image notes](security/beta-distribution-001/postgresql-image.md).
- Checks: `beta_release.py postgres-identity`, then `--check` (`POSTGRES_IDENTITY_REPRODUCED`),
  `make test-integration` on 18.7 (1,084 passed, 72 skipped), `make workflow-check`,
  `make format-check`, `make lint`, `make doc-links`, `make smoke-restore`,
  `make smoke-workflow-cleanup`, `make release-preflight-local` (`BETA_RELEASE_REHEARSAL_PASSED`;
  Trivy 0 HIGH and 0 CRITICAL on the three images), and the 18.6 to 18.7 data rehearsal.
- Open: `.10` reaches GHCR only with the beta.16 publication; DEV moves to 18.7 after the merge.

## 2026-12-24 — Toolbar, picker, lineage and record Overview fixes

- `fix/directory-toolbar-alignment` from `c183857d` (writer `claude-toolbar`; frontend and
  documentation only, no migration, no contract change). Reported by the operator on beta.16.
- Causes, not overrides: plain-label checkboxes were stretched by `base.css` (record picker); three
  class names were shared by two pages (`lineage-node`, `record-tabs`, `record-section`), so a visited
  page restyled another; old page sheets still styled `dl`, `section` and `h2` of the Overview.
- `displayNodes` treated the second hidden rank as a loop, which put genera outside Plantae.
- Form dialogs whose dismissal already asks before discarding now close on a click outside. Dialogs
  without that guard keep their behaviour (open point below).
- The Activity list sorts by the date it shows; the cutting Overview names the identity.
- Checked in Chromium on a disposable instance: toolbar controls have equal top and height (40 px, 44
  px on the phone) on nine directories at 1440, 1024 and 390 px, light and dark; key numbers, Details
  and the right heading measured on seven record pages at 1853, 1280 and 390 px, light and dark.
- Checks: `pnpm typecheck`, `pnpm lint`, `pnpm format:check` and all 2,312 frontend tests in the
  quality container; `make doc-links`. Not run: the FULL gate, which belongs to the batch.
- Open: Pot on, Re-identify, new identity, germination, provenance site, seed-lot context, plant
  transfer and saved-view dialogs do not close on a click outside, because they do not ask before
  discarding. The taxonomy tree was checked by unit tests only; the instance has no WFO data.

## 2026-12-24 — The public demo offers only what it can do (follow-up of `DEMO-003`)

- `fix/demo-readonly-actions` from `origin/main` `fe2693d7` (writer `claude-demo-actions`; frontend
  and documentation only, no migration, no contract change).
- One rule, `useCanWrite()`, replaces the per-page guesses from the CSRF token, which the Android app
  always has. Pages, record menus, bulk selection, empty states, workspace cards and the command
  palette leave out what changes data; reading actions such as **Print label** and **Show QR code**
  stay. Addresses of forms open their reading page; Record and Field capture show one short notice.
- The offline pages of an owner use the same rule; Today keeps its disabled Record panel there, and
  Field capture without a connection is unchanged.
- **Install Florabase** in the demo banner and tour was the colour of its background; it now uses the
  shared primary button style.
- Checked in Chromium on a disposable showcase instance: 133 addresses at desktop width and 139 at
  phone width, with tabs and menus, had no control left that starts a change and sent only GET
  requests; the seven tour steps work; as the owner, every action found before is still there.
  Offline reading is covered by its tests. Not run: a real Android device.
- Checks: `make format-check`, `make lint`, `make typecheck`, `make doc-links` and
  `make test-frontend` (2,302 tests) on the first commit. The Record panel and the Install button
  came in a second commit, with lint, types and the 203 tests of the touched folders.

## 2026-12-23 — Batch beta16-d (fourth of beta.16)

- `ci/batch-beta16-d` from `origin/main` `e3f01174`: refreshed backend packages, bounded Dependabot
  deferrals for Python 3.15 and PostgreSQL 19, the informational native ARM64 image check, and the
  read-only demo hardening with its guarded provisioning (`DEMO-003`). No migration.
  Manifest: [batch-beta16-d.json](release/evidence/batches/batch-beta16-d.json).
- On the joined sources with rebuilt images: static checks, 2,273 frontend tests, 1,947 backend unit
  tests (coverage 90.30%), 1,084 integration tests and the workflow stages passed. The network guard
  of `test-environment-workflow` now also expects the read-only `make dependency-outdated`.
- Open: the first native ARM64 run is the informational job on this batch's pull request.

## 2026-12-23 — Public demo readiness hardening (`DEMO-003`)

- On `feat/demo-003` merged with `origin/main` `e3f01174` (batch beta16-c, writer `neon-demo-003`;
  no migration, no OpenAPI contract change).
- Re-audited all `/api/v1` GET routes (155 routes, including `GET /api/v1/towns`,
  `GET /api/v1/history`, and `GET /api/v1/botanical-identities/{identity_id}/native-range-enrichment/areas`)
  and added an exhaustive classification test (`test_every_get_route_is_classified_for_demo_mode`)
  that fails CI when any GET route lacks a demo-mode classification.
- Blocked full-archive ZIP export, export summary, CSV exports, enrichment diagnostics,
  field-capture drafts, and raw attachment metadata with `403 demo_read_only` in demo mode while
  keeping `/attachments/{id}/content` and thumbnails accessible; updated frontend screens to avoid
  calling blocked routes in demo mode; skipped `SELECT ... FOR UPDATE` row locks on the three
  thumbnail endpoints only when `demo_readonly=true`; disabled and cleared the IndexedDB `readCache`
  in demo mode so nightly ID resets never serve stale lists or retain earlier copies.
- Added guarded offline demo provisioning (`scripts/showcase_dataset.py generate --demo-target`
  requiring `FLORABASE_DEMO_PROVISION=1`, `demo_readonly=false`, empty `florabase_demo_next` at
  Alembic head, empty `media.next`, random discarded owner password, verified DB row counts,
  strict local WFO/WCVP readiness & outcome checks, complete GBIF pack matching, and paginated
  thumbnail pre-warming) plus `scripts/showcase_gbif_pack.py` reusing `GbifBotanicalProvider`
  (CoL XR `/v2/species/match`, `MAX_GRID_CELLS=30_000`, strict empty/400 checks).
- Checks: `make doc-links`, `make format-check`, `make lint`, `make typecheck`, `make api-check`,
  `make workflow-check`, `python3 ./scripts/test-showcase.py` (12 passed), `test_demo_readonly.py`
  (20 passed), `readCacheAuth.test.ts` (3 passed), `make showcase-dataset-check` (8 passed), live
  42-species GBIF pack fetch (42/42 non-zero cells, 543 KB), and joint rehearsal with real WFO/WCVP
  indexes + 42-species GBIF pack + 95-photo pack (65 s total, 13.2 s window, 572.4 MiB combined peak).

## 2026-12-23 — Batch beta16-c (third of beta.16)

- `ci/batch-beta16-c` from `origin/main` `6c98d8dc`: the Android app reads the collection offline and
  has native gestures, the reviewed Taxonomy page, native areas the owner leaves as they are, lighter
  seed, Sowings and Plants pages, and Record without the side panel. No migration.
  Manifest: [batch-beta16-c.json](release/evidence/batches/batch-beta16-c.json).
- Five reviewed branches in three stacked sources: `fix/list-speed-002-main` also holds
  `feat/native-range-settle` and `fix/record-side-panel`.
- On the joined tree before the last commit, which changes only `readCache.ts` and its test: static
  checks, 2,272 frontend tests, 1,943 backend unit tests (coverage 90.31%), 1,084 integration tests
  and the workflow stages passed.
- Open: not tried on a real phone. Offline, a few buttons inside tabs are still drawn, and the native
  range editor is not kept.

## 2026-12-23 — Record without the side panel (`fix/record-side-panel`)

- On `fix/record-side-panel` from `origin/main` `874a2f26`, with batch beta16-b `6c98d8dc` merged in
  (writer `claude-record-panel`; frontend and docs, no migration, no API change). Operator request: on desktop **What do you want to record?** and
  Quick add keep the section panel closed, with the rule Today already has (`TODAY-PANEL-001`). The
  rail stays, with Search in it, and the stored preference is not changed. The phone layout is unchanged.
- Sign out, the quick theme switch and Recent are in that panel, so they are not on Record on desktop.
- FULL not run here; it belongs to the batch.

## 2026-12-23 — Offline reading and native phone gestures (`OFFLINE-READ-001`, `MOBILE-NATIVE-001`)

- On `feat/mobile-native-001` from `origin/main` `2dc05929` (writer `claude-mobile-native`; frontend
  only, no migration, no API change). The read cache moves from `localStorage` to IndexedDB: in a
  collection with 429 seed lots, `/seed-lots`, `/events` and `/sowings` exceeded the old 400,000
  character limit and were never kept. ADR 0019 item 7 records the offline read capability.
- Pull to refresh (Android app), page transitions and row swipe actions; no new dependency.
- Browser trial at 390 px on a comprehensive UAT instance with a stand-in for the Capacitor bridge:
  offline start of Today, lists, a plant, Journal and Schedule, reconnection, and the three
  gestures in light and dark. It found and fixed an open row widening the page.
- After measuring in the API 36 emulator: the app asks for `ACCESS_NETWORK_STATE`, without which the
  WebView never reported a connection coming back, and asks an unreachable server again every 30 s
  while visible. `BarColourPlugin.java` colours the area behind the bars, which Android 15+ leaves
  white. The bottom bar hides with the keyboard; an identity's usage and native ranges are kept.
  Emulator, debug build: reconnected 1.1-1.2 s after airplane mode in 3 of 3 cold starts, 15 s after
  a server restart with a typed journal entry intact; a queued capture left within 2 s.
- A seed lot never opened on the device takes its sowings from the saved list of all sowings, for
  the narrower `?seed_lot_id=` read of `fix/list-speed-002`.
- Checks: typecheck, ESLint, stylelint ratchet, Prettier, document links, feature graph, the whole
  frontend suite (2,230 tests), `make test-beta-runtime` and a debug APK. Not run: backend suites,
  a release APK, `make feature-verify`.
- After merging `main` `6c98d8dc`: offline pages leave out the buttons of record headers and list
  toolbars and the journal's Add entry; What's New fills the width of a phone; Cuttings and the
  identity maps can be tried again when their code does not load.
- Open: not tried on a real phone. A few buttons inside tabs are still drawn offline.

## 2026-12-23 — Batch beta16-b (second of beta.16)

- `ci/batch-beta16-b` from `origin/main` `874a2f26`: native ranges by country with the clearer
  Reference tab, Places totals with the provenance map and the new acquisition form, and faster lists
  with the Journal search follow-up. No migration.
  Manifest: [batch-beta16-b.json](release/evidence/batches/batch-beta16-b.json).
- On the joined sources: static checks, 2,221 frontend tests and the whole integration suite (1,079
  passed) succeeded. Backend unit coverage was 89.81%, so unit tests were added; it is now 90.26%.
- Two FULL runs stopped in their first stages. The town search files are now registered for
  verification, the packed town list was repacked with the same content because its bytes looked like
  an e-mail address to the disclosure check, and the nginx contract test now expects compressed API
  lists and an uncompressed `/api/v1/auth/`.
- FULL is recorded by the batch receipt.

## 2026-12-23 — Backend indirect dependency refresh and Python 3.15 / PostgreSQL 19 deferrals (`fix/deps-2026-12d`)

- On `fix/deps-2026-12d` from `origin/main` `874a2f26` (writer `neon-deps-2026-12d`; no migration, no
  product change). Refreshed indirect backend dependencies in three isolated commits (>24 h release
  age; `pygments` `2.21.1` and `psycopg` `3.3.11` excluded as <24 h old, `sqlalchemy` kept on
  `2.0.59`): Commit 1 (`fastapi` `0.168.3 → 0.168.4` + 19 indirect runtime/dev packages), Commit 2
  (`starlette` `1.6.0 → 1.11.2`), Commit 3 (`pydantic` `2.13.4 → 2.14.4`, `pydantic-core`
  `2.46.4 → 2.50.5`).
- Regenerated OpenAPI under Pydantic `2.14.4`: 43 `Decimal` regex `pattern` lines removed in
  `backend/openapi.json`, 6 in `backend/tests/fixtures/openapi-public-v1.json`, 0 changes in
  `frontend/src/api/schema.d.ts`; public API meaning and runtime validation unchanged.
- Added read-only `make dependency-outdated` and linked it in `docs/release/rel-01-tooling.md` and
  [dependency-maintenance-baseline.md](develop/dependency-maintenance-baseline.md#indirect-backend-refresh-and-python-315--postgresql-19-deferrals-2026-12d).
- Added bounded Dependabot Docker ignores in `.github/dependabot.yml` for `python` (`>=3.15, <3.16`,
  #304) and `library/postgres` (`>=19, <20`, #302), extended `scripts/test-dependabot-policy.mjs`,
  and documented the post-1.0 PostgreSQL 18→19 upgrade design with disposable `postgres:19.0-alpine`
  dump/restore and integration-suite evidence (1,045/1,046 passed; sole failure asserts PG 18) in
  [postgresql-19-upgrade.md](archive/DEPENDENCY-MAINTENANCE/postgresql-19-upgrade.md).
- Checks (on rebuilt backend image holding the new versions): `make workflow-check` (including
  `make test-dependabot-policy`, `make test-beta-images`, `make test-beta-runtime`), `make check`
  (backend 1,875 passed @ 90.01% coverage, frontend 238 files / 2,198 tests, `api-check`,
  `doc-links`), `make test-integration` (1,064 passed, 68 skipped), `make release-preflight-local`
  (clean Trivy scan, `BETA_RELEASE_REHEARSAL_PASSED`), and `git diff --check origin/main HEAD`.
  Canonical FULL belongs to independent review / batch assembly.

## 2026-12-23 — Batch beta16-a (first of beta.16)

- `ci/batch-beta16-a` from `origin/main` `2dc05929`: safer `make restore` with Dependabot #303, stored
  images only in Media, Photos and covers, and Journal with History in one page. No migration.
  Manifest: [batch-beta16-a.json](release/evidence/batches/batch-beta16-a.json).
- On the merged sources: `make check` (backend coverage 90.01%, 2,198 frontend tests) and the whole
  integration suite with the golden smoke passed; `SessionRecovery.test.tsx` passed five times alone.
- FULL is recorded by the batch receipt.

## 2026-12-23 — Safe restore, dependencies and test fixes

- On `fix/safe-restore` from `origin/main` `2dc05929` (writer `claude-restore`; no migration, no API
  change). `scripts/restore.sh` loads the dump into a second database in one transaction, copies the
  current pair, exchanges the databases and undoes everything on failure; `SAFETY_COPY=no` opts out.
  It uses only existing `attachment_artifacts.py` commands, so it also works with an older backend image.
- `make smoke-restore` passed on disposable stacks: unloadable dump, failed copy, failed and mismatched
  photo restore, Ctrl-C before and during the replacement, restore of the safety copy, missing database.
- Dependabot #303: FastAPI 0.168.3, python-multipart 0.0.37, Ruff 0.17.8
  ([baseline](develop/dependency-maintenance-baseline.md#dependabot-sweep-2026-12d)). Backend unit tests,
  lint, types, `api-check` and the four upload integration suites passed.
- Tests: `MaterialDeleteDialog` "blocks over the cap" waits for the dialog to open (failure reproduced
  by delaying it); `SessionRecovery` loads its lazy workspaces before the tests (cold failure seen on
  main, eight parallel runs passed after the change).
- The update notice needed no change: `ASYNC-STATE-001` already gave it a persistent live region.
- FULL not run here; it belongs to the batch.

## 2026-12-23 — Stored images only (`fix/media-local-first`)

- On `fix/media-local-first` from `origin/main` `2dc05929` (writer `claude-media-local`; frontend and
  docs, no migration, no API change). `MediaPreview` shows the thumbnail with a loading message until
  the original arrives, instead of "Not stored locally".
- The browser no longer loads any image from a remote host: "Preview once" is removed from Media,
  Quick Preview and Photos, `RecordVisual` lost `allowExternalCover`, and `useProtectedImage` ignores
  remote addresses. Link-only photo cards and covers offer **Save local copy**.
- The cover form no longer asks for the privacy acknowledgement; the API field stays required and the
  UI sends it.
- Checks: typecheck, lint, format and the full frontend suite, except that
  `SessionRecovery.test.tsx` fails on this machine, also on unmodified `main` (1 s wait for the
  Actions button). Backend, integration and FULL not run.

## 2026-12-23 — Journal and History in one page (`JOURNAL-TIMELINE-001`)

- On `feat/journal-timeline-001` from `origin/main` `2dc05929` (writer `claude-journal-timeline`; no
  migration). One Journal page with two scopes over the paged `GET /api/v1/history`: Diary (`#/events`)
  and Everything (`#/history`). New query parameters `scope` and `entry_type`; items gain `notes`,
  `identity`, `photo` and `photo_of`. Links, filters and Saved Views of both old pages keep working.
- The old Journal and History screens are removed, and with them the one-tap fact-type chips (the
  types stay in Filters) and the load of every event at once. Bare moves, transfers and operations
  show only in Everything.
- Checks: ruff, mypy, unit and integration `test_history.py` and integration `test_dashboard.py`; the
  whole frontend suite, typecheck, ESLint and the stylelint ratchet; a browser look on a showcase UAT
  instance at 1440 and 390 px, light and dark. FULL belongs to the batch.

## 2026-12-23 — Native areas the owner leaves as they are

- On `feat/native-range-settle`, stacked on `feat/native-range-countries` `f1fa2432` (writer
  `claude-reference-tab`). The owner can close an area across several countries without recording one,
  and undo it; the decision survives refreshes and opens again when a WCVP release changes what it
  relied on ([guide](features/explore/native-range-enrichment.md)). The range editor lists the open
  areas and opens directly from Reference and from the Enrichment page, whose stored reason now
  follows changes made by hand. No migration; two new operations and one optional response field.
- Checks: all backend unit tests, 195 related integration tests, mypy, Ruff, OpenAPI and schema drift,
  typecheck, ESLint and Stylelint on the touched folders, all Vitest files (only the known Plant draft
  test of `SessionRecovery.test.tsx` fails), and the editor in a browser at 1440 px and 390 px with a
  mocked API. Open: a real phone, independent review, canonical FULL.

## 2026-12-23 — Native ranges by country and a clearer Reference tab

- On `feat/native-range-countries` from `origin/main` `2dc05929` (writers `claude-beta16`, then
  `claude-reference-tab`). Crosswalk v3 classifies all 369 WGSRPD level-3 units: one country, part of
  a country, or several countries, which stay text
  ([guide](features/explore/native-range-enrichment.md)). On the WCVP v16 index 82.3% of the 418,912
  eligible taxa with a native range are now placed in full, 11.4% in part and 6.3% not at all. Of the
  40 areas of *Clitoria ternatea* 37 are placed (34 countries), and all 9 of *Ceiba speciosa*.
- The identity's Reference tab shows open points, known facts with their source, what each source
  added, then a closed Advanced part with the taxonomy, reconciliation and GBIF panels and the
  exclusions. `?tab=source` and `?tab=taxonomy` open it. The Overview has one way to add a synonym
  and no usage list; the delete dialog keeps it. No migration; the API gains optional fields only.
- Checks: typecheck, ESLint, Stylelint, Prettier, all Vitest files, mypy, Ruff, OpenAPI and schema
  drift, 86 focused unit tests, the affected integration modules, and a browser check at 1440 px and
  390 px against a mocked API with the real v16 areas. In `SessionRecovery.test.tsx` the Plant draft
  test fails here on `main` too, also when run alone. Open: a real phone, canonical FULL.
- Review fixes: an area across several countries stays open when WCVP names one of them through
  another area (`GRB` and `IRE`), and closes as soon as the owner records the missing country; a
  country recorded by hand first is no longer credited to WCVP; a link from another WCVP release
  leaves a recorded range alone; closing the editor gives focus back to its button.

## 2026-12-23 — Material pickers search common names

- On `fix/common-name-search` from `origin/main` `2dc05929` (writer `claude-beta16`). Identity pickers
  already searched common names; pickers of plants, groups, seed lots, sowings and cuttings lots only
  saw the record label and the botanical name. `useIdentityNames` adds the identity's names from the
  shell's identity read, now also done on `record` and `acquisitions`. Schedule targets search them on
  the server. No migration, no API contract change.
- Checks: typecheck, ESLint on touched folders, Prettier, mypy, Ruff, focused Vitest runs and the
  Schedule integration module (18 passed). Open: phone check, independent review, canonical FULL.

## 2026-12-23 — Places totals, provenance point on a map, acquisition form

- On `feat/places-origins-acquisitions` (writer `claude-places`, based on
  `feat/native-range-countries`, merged up to `f1fa2432`; no migration): `GEOGRAPHY-004`, `PROVENANCE-MAP-001` and
  `ACQUISITION-002`. The operator approved the three sketches on 2026-12-23.
- The Geographic Places API adds four subtree counts; direct counts and deletion rules are unchanged.
  New `GET /api/v1/towns` reads a list shipped with the backend.
- Checks: ruff; focused backend unit tests; integration tests for acquisitions (15 passed) and for
  places and provenance sites (9 passed); frontend typecheck, eslint on the changed folders and
  the whole vitest suite; pages viewed in a browser with sample data. FULL not run on this branch.
- One `SessionRecovery.test.tsx` test ("reauthentication preserves EditWorkspace Plant draft") fails often
  here and on the base commit `d406f3f6` alike, so it comes from the base branch.
- Town list: GeoNames `cities1000` of 2026-12-23, reduced to 162,556 towns (4.4 MB compressed, about
  10 MB in memory after the first search, 6 to 14 ms per search measured in the development
  container). Source, checksums and changes are in the
  [notice](../backend/src/florabase/town_search/data/GEONAMES-NOTICE.md). The operator approved the
  download on 2026-12-23.

## 2026-12-23 — Pages read only the lists they show (`fix/list-speed-002`)

- Stacked on `fix/list-speed-001` `d28257a8` (writer `claude-list-speed`; no migration). Additive API
  contract: optional `seed_lot_id` on `GET /sowings`, `originating_sowing.seed_lot_label` on plants and
  plant groups; public snapshot refreshed.
- A seed lot record asks for its own sowings. Sowings reads the seed lots, and Plants the sowings, only
  when a form opens (Sowings also when it has no sowing yet); the picker shows loading and, on failure,
  a retry. The Plants search still finds a plant by its seed lot label.
- `limit` on seed lots, sowings, plants, plant groups and events builds the responses of that page only.
- Measured against the previous branch on the same 2,161-lot synthetic data, two alternating runs on a
  busy host (load average about 14), emulated phone (CPU slowed 4 times, 20 Mbit/s, 60 ms): seed lot
  record 362 to 1 KB and about 1.0 to 0.4 s; Sowings 639 to 374 KB and 1.7 to 1.0 s; Plants 623 to
  268 KB and 2.0 to 1.1 s. `limit=50`, median of 5: seed lots 706 to 155 ms, sowings 321 to 162,
  plants 244 to 141, events 1,205 to 279.
- Checks: ruff, strict mypy on `src`, API contract, 4 PostgreSQL integration files (133 tests),
  frontend typecheck, Prettier, ESLint on the three changed folders, 2,204 frontend tests. Backend unit
  suite: 1,848 passed; `test_upload_event_loop` failed once on the busy host and passed alone 3 of 3.
  Not run: the other integration files, the FULL gate, a measurement on the NAS.
- Open: record pages still wait for the whole list of their kind; the parent picker, Labels and
  Acquisitions still load whole lists. Offline, a seed lot whose record was never opened on the device
  has no saved copy of its sowings.

## 2026-12-23 — Faster large lists (`fix/list-speed-001`)

- From `origin/main` `2dc05929` (writer `claude-list-speed`; no migration, no API contract change).
  Measured on disposable stacks from the published beta.15 images with synthetic Golden data (429 and
  2,161 seed lots; the larger one also has 2,990 sowings, 1,142 plants and 4,791 events). The host was
  busy with other work (load average 10 to 38), so times are indicative and sizes are exact.
- `jit=off` for every backend PostgreSQL session. With only autovacuum statistics, the acquisition
  walk behind `/seed-lots` was JIT-compiled on every request: 1.8 s of compilation each time, median
  2.4 s per request before and 0.4 s after (2,161 lots, 9 requests). After a manual `ANALYZE` the
  planner did not use JIT, so an installation is affected only when its statistics lead there.
- nginx compresses `application/json` under `/api/`, not `/api/v1/auth/`. `/seed-lots` goes from
  2,827 to 265 KB, `/sowings` from 2,734 to 361 KB, `/plants` from 1,372 to 138 KB.
- Location paths index the locations once per list, not once per row: 11 to 19% less CPU in the
  response builders of seed lots, sowings and plants.
- Checks: ruff, strict mypy, 7 backend unit files, 6 PostgreSQL integration files (160 tests) and the
  nginx configuration test. Not run: the complete suites, the FULL gate, a measurement on the NAS.
- Open: screens still load whole lists, some only to fill a form; `limit` on list endpoints still
  builds the whole list first.

## 2026-12-23 — Journal search follow-up (`JOURNAL-TIMELINE-001`)

- On `fix/journal-search`, stacked on `feat/journal-timeline-001` `9a42725d` (no migration, no API
  change). The Journal search again finds a rooting check by its stage name and a move by the parent
  Locations of its destination, still filtered and paged in SQL.
- Checks: ruff, mypy, unit `test_history.py`, integration `test_history.py` and `test_dashboard.py`.

## 2026-12-23 — TAXONOMY-UX-001: Taxonomy page review

- On `feat/taxonomy-ux-001` from `origin/main` `2dc05929` (writer `claude-taxonomy-ux`; frontend
  only, no migration, no API change). The owner approved the sketch before the code.
- `displayNodes` in `graph.ts` leaves out unbranched intermediate ranks for both views; the page owns
  expansion, so List and Tree share Expand all, Collapse all and branch focus. `TaxonDetails` replaces
  the KPI popovers with an inline identity list. The source line moved into the More menu; source
  problems still show on the page.
- Checks: Vitest on `src/taxonomy` (60), `src/i18n`, `src/appearance` and three shared component
  files (84), `App.test.tsx` (128); typecheck, ESLint on the touched folders, Prettier, the stylelint
  ratchet, document links and the feature graph.
- Rendered with a mock API at 1849, 1600, 1280 (light), 1200 and 390 px. Not run: `make check`, the
  FULL gate, and a check with the owner's collection on DEV.

## 2026-12-23 — Native ARM64 image check and publication design (`MULTIARCH-001`)

- On `ci/multiarch-001` from `origin/main` `2dc05929` (writer `neon-multiarch-001`; infrastructure and
  design only, no migration, no change under `release/`).
- Verified all 13 unique Alpine `v3.24` `apk` pins across `postgres/Dockerfile`, `backend/Dockerfile`,
  and `frontend/Dockerfile` exist identically in both `x86_64` and `aarch64` `APKINDEX.tar.gz`.
- Added informational `.github/workflows/arm64-images.yml` (`ubuntu-24.04-arm`, `contents: read`,
  no secrets/push, weekly schedule, `workflow_dispatch`, and image-affecting `pull_request` paths)
  backed by `scripts/arm64-images.py` and offline unit tests in `scripts/test-arm64-images.py` wired
  into `make workflow-check`.
- Documented the multi-architecture publication plan in
  [publication-design.md](archive/MULTIARCH-001/publication-design.md), recommending publication in
  `1.1` (`post-1.0`) rather than before `1.0`. Registered `MULTIARCH-001` as `in_progress` in
  `docs/features.json` and `post-1.0` in `docs/release/scope-v1.json`.
- Unproven locally: the native `linux/arm64` run on `ubuntu-24.04-arm` has not executed yet (this
  workstation is `linux/amd64`; the same script passed locally with `--expected-platform linux/amd64`
  and refused default `linux/arm64`).

## 2026-12-23 — v0.1.0-beta.15 publication record

- On `docs/beta-15-publication` from `origin/main` `283a0f33` (writer `claude-pub15`; docs only).
  [evidence/beta-15-publication.md](release/evidence/beta-15-publication.md) records the tag, run
  `51168573388` (attempt 1 stopped at the approval step on a stale environment secret, attempt 2
  succeeded), the Release assets, GHCR digests, attestations and APK run `51189164165`.
  `release/scope-v1.md` names `v0.1.0-beta.15` as the current baseline.

## 2026-12-22 — v0.1.0-beta.15 release preparation

- On `docs/release-beta-15` from `origin/main` `73ef8a41` (writer `claude-release-beta15`; no product
  code, no migration). `make release-set-version VERSION=0.1.0-beta.15 WRITE_UPGRADE_FROM=1` moves
  every version surface and the public API snapshot to `0.1.0-beta.15`, and the upgrade source to
  `0.1.0-beta.14` at Alembic `20261214_0061`; `make api-generate` refreshed `openapi.json` and the
  frontend declarations.
- `CHANGELOG.md`: the Unreleased entries since beta.14 become `v0.1.0-beta.15 — 2026-12-22`, with
  the upgrade summary and notes for migrations `20261220_0062` and `20261220_0063`, the PostgreSQL
  image `18.6-alpine-florabase.9` and the owner-only server settings endpoint. `DEMO-002` and
  `VERIFY-PARALLEL-001` stay out of it: they change development tooling only.
- What's new: six highlights for `0.1.0-beta.15` in `frontend/src/whats-new/releases.json`.
- Progress rotation: milestones before the `v0.1.0-beta.14` release preparation moved verbatim to
  [archive/progress/v0.1.0-beta.14.md](archive/progress/v0.1.0-beta.14.md).
- Not published: tag, image workflow and publication record wait for the owner's approval after
  his check on DEV.

## 2026-12-22 — Batch beta.15 I2 (`ci/batch-beta15-i2`)

- Integrated on `origin/main` `cf28c544`, in order, through stacked branches that each merge the one
  before: the `ORDER-002` screens (`feat/order-002-ui` `93a3b937`), `SAVED-VIEWS-001`
  (`feat/saved-views-001` `188af4f3`) and `MEDIA-GALLERY-001` (`feat/media-gallery-001` `c4d19f7e`).
  Only `CHANGELOG.md` and `docs/progress.md` conflicted; both sides kept. `make check` passed on the
  stack (backend unit coverage 90.08%, 1,875 backend and 2,201 frontend tests). Browser review on a
  comprehensive UAT instance at 1440 and 390 px: Sourcing spending, saved views rows, Media months.
- The first FULL exposed a race test still expecting the identity deletion refusal that
  `IDENTITY-USAGE-001` replaced with a purge of enrichment evidence; when Apply commits first, the
  test now accepts the purge. No new migration, no API change beyond the `ORDER-002` contract
  already on main.
- PR #310 (`ci/batch-beta15-i`) failed GitHub quality twice on `App.test.tsx` "desktop rail opens
  workspaces": the panel was still collapsed right after Enter on a loaded runner. The test now
  focuses the rail item and waits for the panel to reopen; this candidate replaces PR #310.

## 2026-12-22 — Media as a photo gallery (`MEDIA-GALLERY-001`)

- The Media list shows whole photos in justified rows by month added, with names on hover and focus,
  and **Show more** instead of Previous and Next. The address keeps the position, so Back and refresh
  return to the same place. Frontend only; the detail page, preview and edit dialog are unchanged.
  Thumbnails stay at 320 px and look slightly soft in tall rows on high-density screens.

## 2026-12-22 — Saved views above each list (`SAVED-VIEWS-001`)

- Views moved from the toolbar dialog and the side panel to one row of links above each list, on
  every width: default list, views, **Save as view** when filters match none, and a menu for the view
  in use. The panel, phone pill and phone sheet for saved views are gone; the palette keeps them.
  Frontend only, no API or data change.

## 2026-12-22 — Batch beta.15 H (`ci/batch-beta15-h`)

- Integrated on `origin/main` `e196db51`, in order: `DEMO-002` as one squashed commit of
  `feat/demo-002` `76ef63d3` (so its early history never reaches GitHub), then `TODAY-PANEL-001`
  (`feat/today-panel-001` `03a8af05`) through a stacked branch that merges it and fixes the golden
  generator's media copy stand-in, which broke comprehensive seeding after `ONLINE-CONTACT-001`
  passed the contact to `fetch_image`. `make check` passed on the stack (backend unit coverage
  90.08%, 2,167 frontend tests) and `make golden-dataset-comprehensive-check` passed (29 tests).
  No migration, no API change.

## 2026-12-22 — Today without the side panel (`TODAY-PANEL-001`)

- On desktop `WorkbenchShell` keeps the section panel closed on Today, as it already does on record
  pages. It follows the page on screen, so an open panel closes when Today is drawn. The stored
  preference is not changed: opening another workspace from the rail shows the panel, and a link on
  Today or Back finds it as it was left. The phone layout is unchanged.
- Sign out, the quick theme switch and Recent are in that panel, so they are not on Today on desktop;
  the operator accepted this. No migration, no API change. Canonical FULL pending.

## 2026-12-22 — Realistic showcase dataset (`DEMO-002`)

- New `showcase` UAT instance profile, separate from the golden dataset: 42 real species, 50 plants,
  16 groups, 24 cutting lots with 29 rooting attempts, 16 acquisitions, 4 crosses, 9 harvests and 25
  planned activities, dated relative to the day of the seed. Names are real; people, suppliers and
  cultivation records are invented. No migration and no change under `backend/src`.
- `scripts/showcase_plan.py` (content and date checks), `showcase_dataset.py` (real API routes in
  process, one transaction), `showcase_photos.py` (resumable download from Wikimedia Commons). 95
  photos, public domain, CC BY or CC BY-SA, with author, licence and source page kept in the
  application; the pack is not committed.
- Checks: `scripts/test-showcase.py` 9 passed (every day of 2026 to 2028); the integration module 4
  passed on PostgreSQL 16 with a stand-in for `uuidv7()`, not yet in the disposable Compose project;
  pages reviewed in Chromium with 500-pixel copies.
- Operator machine: `make workflow-check` passed and `make showcase-dataset-check` passed 4 of 4 on
  PostgreSQL 18; `make showcase-photos` fetched 95 of 95 photos (37 MB, about 4 minutes); a
  `showcase` UAT instance was seeded in 32 seconds with the expected counts and all 95 thumbnails.
- The operator accepted the seeded instance on 2026-12-22. Open: independent review. Only the San
  Marzano photos declare the cultivar.
  Botanical descriptions are empty until the online sources are turned on.

## 2026-12-22 — Batch beta.15 G (`ci/batch-beta15-g`)

- Integrated on `origin/main` `1890cb55`, in order: `SETTINGS-UX-001` (`feat/settings-ux-001` `ae407a8a`),
  `ASYNC-STATE-001` (`feat/async-state-001` `bbf58ca9`) and `ONLINE-CONTACT-001`
  (`feat/online-contact-001` `cf710697`), each through a stacked `-main` branch that adds CHANGELOG and
  progress entries and merges the previous one. The 3b branch resolves `App.tsx`, `WorkspaceHome.tsx`,
  `shell.json` and three documents against 3a; the online-contact branch also updates the online
  sources privacy sentence to mention the administrator's contact and builds its example addresses
  in parts for the release disclosure check, and the identity delete-dialog test waits for its usage
  checkbox, which failed once under FULL load. `make check` passed on the stack: backend unit
  coverage 90.08%, 2,164 frontend tests. No migration, no API change.

## 2026-12-22 — One async state model (`ASYNC-STATE-001`, beta.15 wave 3b)

- One async state model with shared skeletons; the last value stays on refresh and failure with a
  stale notice and Retry; the previous page stays during a section change; one connection
  indicator re-checks `/api/v1/health` on network change and every 30 s while unreachable; one
  announcer. Layout shift on a slow network is under 0.05 on every home. F-16 (phone keyboard
  viewport) is not done; skeletons and `useAnnounce` in Settings, labels and appearance are left.
- Merged with `SETTINGS-UX-001` for the batch: `App.tsx` keeps the 3b shell with the 3a
  `#/label-settings` route, and `SettingsOverview` lives only in `settings/`. `make check` on the
  author's tip passed (frontend 2,148, backend 1,846 tests). Canonical FULL pending.

## 2026-12-22 — One settings contract (`SETTINGS-UX-001`, beta.15 wave 3a)

- Every Settings page except Import / Export uses `SettingsPage`, `SettingsGroup` and `SettingRow`;
  six groups appear in the overview and the side panel, and each setting names its scope (this
  browser, this device, this server or your account). Theme is renamed Appearance and Media Photo
  storage; Print labels moved to Collection and + Record, and `#/label-settings` holds the QR
  destination. Old links keep working.
- `make check` passed (frontend 2,146, backend 1,846 tests). Independent review with a browser check
  of the overview and QR destination at 1440x900 and 360x800. Known: at 1440x900 Sign out sits below
  the side-panel fold and needs a scroll. Canonical FULL pending.
## 2026-12-22 — Contact for online sources (`ONLINE-CONTACT-001`)

- `core/outbound.py` builds every User-Agent sent to GBIF and Wikimedia from `https://florabase.eu`
  instead of the maintainer's repository, plus the optional, validated `FLORABASE_ONLINE_CONTACT`.
  The GBIF lookup no longer announces a fixed `Florabase/0.1`.
- Image copies give the contact only to Wikipedia and Wikimedia hosts over HTTPS, per redirect.
- No migration, no API change. Checks: backend unit suite (1,875 passed, coverage
  90.08%), Ruff, mypy, API drift, doc links, impact policy, and the online-source, media and
  occurrence-map integration suites. Canonical FULL pending.

## 2026-12-22 — Batch beta.15 F (`ci/batch-beta15-f`)

- Integrated `FORM-VALIDATION-001` on `origin/main` `fa9a49f8` through `feat/form-validation-001-main`,
  which adds the CHANGELOG and progress entries to `feat/form-validation-001` `ae89f39a` and merges
  `fa9a49f8` (only `CHANGELOG.md` and `docs/progress.md` conflicted; both sides kept). `make check`
  passed on it: backend unit coverage 90.07%, 2,130 frontend tests. No migration, no API change.

## 2026-12-22 — One form contract (`FORM-VALIDATION-001`)

- One form contract (`FormLayout`, `FormSection`, `Field`, `FormSteps`) replaces `FormSections` and
  `formValidation.ts`; server errors are mapped to fields by code and path, never by wording, and
  tabbed forms are gone. Re-identify, reconciliation, schedule, journal, germination, media and
  "add synonym" stay for later.
- `make check` passed (backend 1,845, frontend 2,117 tests); independent review with a browser check
  of the order dialog at 1440x900 and the supplier form errors at 360x800. Canonical FULL pending.

## 2026-12-22 — Batch beta.15 E (`ci/batch-beta15-e`)

- Integrated three sources on `origin/main` `1d300a49`, in merge order: `TAXONOMY-006`
  (`fix/taxonomy-006` `a1dd9be9`), `MAPS-BASEMAP-001` (`feat/maps-basemap-001` `7d3d22ac`) and
  `LINEAGE-005` (`feat/lineage-005` `77d488e2`). Each enters through a `-main` branch that merges
  `1d300a49` into it; only `docs/progress.md`, `docs/features.json` and `docs/release/scope-v1.json`
  conflicted, and both sides were kept. OpenAPI regenerated on the lineage branch with no drift.
  `feat/lineage-005-main` adds a unit test for photo resolution, because the merged batch fell to
  89.97% backend unit coverage, and registers the new lineage photo integration test for the
  verification gate. No migration.

## 2026-12-22 — Taxonomy review panel scrolls (`TAXONOMY-006`)

- While a taxon was being chosen the workspace lost its `stretch` alignment: the review panel grew
  to its content and `overflow: clip` hid the end, so nothing could scroll. Not a regression of
  `PROD-FIX-001`, whose focus change assumed a scrolling panel. One CSS rule in `explorer.css`.
- Checks: Chromium with 20 candidates, tree and list, 1440x900 and 1920x950: the wheel reaches the
  end of the panel (`scrollTop` 1254 of 1255 and 822 of 823); 390 px unchanged. Source guard in
  `appearance/styles.test.ts`.

## 2026-12-22 — Natural relief behind the maps (`MAPS-BASEMAP-001`)

- Collection origins, provenance sites and Species distribution share one bundled background
  (`frontend/src/maps/basemap.ts`): Natural Earth relief, 1:50m land, lakes, rivers, borders and
  country names. The relief fades out from zoom 5. Native ranges keeps its own 1:110m drawing.
- Size: 554 KB relief plus 168 KB of gzipped lines, in separate files that only a map requests.
- `scripts/generate_map_basemap.py` rebuilds both from archives pinned by SHA-256.
- The "Coordinates recorded" badge in Provenance sites uses the interface font again.
- Checks: map suites, dark and light Chromium captures at four zoom levels, all five density classes
  over mountains, forest, desert, ice and sea.

## 2026-12-22 — Lineage as a photo tree (`LINEAGE-005`)

- `GET /lineage/identities/{id}/graph` adds an optional stored `photo` per node (own photo, else
  species cover) with a constant number of queries. No migration.
- The identity lineage page is a list of lines, one line as a photo tree and a strip for the selected
  record. Pollen parents are named; before, a cross looked like a second producer.
- Checks: lineage suites (backend on PostgreSQL, frontend), Chromium at 1440x900 dark and 390x844
  light, keyboard, full screen, a cross inside and outside the identity, records without photos.

## 2026-12-21 — Batch beta.15 D (`ci/batch-beta15-d`)

- Integrated four sources on `origin/main` `30b2c265`, in merge order: `IDENTITY-USAGE-001`
  (`feat/identity-usage-001` `86cb5a9a`, migration `20261220_0062`), `ENRICHMENT-008`
  (`feat/enrichment-008` `212dfb5e`), `ORDER-002` phase 1 (`feat/order-002` `a3fca46e`, stacked on
  the first, migration `20261220_0063`) and the comprehensive golden pin, a usage-inspector unit
  test and the CHANGELOG entries (`fix/order-002-golden-pin` `e3772e1b`, batch label
  `ORDER-GOLDEN-1`, not a backlog identifier). Only `docs/progress.md` conflicted, additively.
- Operators run `make dev-upgrade` (or the guarded production start) for `0062` and `0063`.

## 2026-12-21 — Order shipping cost backend (`ORDER-002` phase 1) and comprehensive golden pin

- `ORDER-002` phase 1 (`feat/order-002` `a3fca46e`, stacked on `IDENTITY-USAGE-001` `86cb5a9a`):
  order shipping cost, a default currency in application settings and a sourcing spend summary
  (`/api/v1/sourcing`), with migration `20261220_0063` now on `20261220_0062`. The frontend is
  phase 2; status stays `in_progress`.
- `fix/order-002-golden-pin`: the comprehensive golden baseline is pinned to `20261220_0063`. The
  `orders` and `application_settings` digests change with `ORDER-002`, `wfo_links` with the
  `TAXONOMY-005` name snapshot already on main (the manual comprehensive check had drifted since
  batch beta15-a). The stale-link damage test now changes the confirmed name. CHANGELOG entries for
  `IDENTITY-USAGE-001`, `ENRICHMENT-008` and `ORDER-002` phase 1.
- Checks: `make golden-dataset-comprehensive-check` 29 passed; `make format-check`, `make lint`,
  `make doc-links`. Neon's report on `a3fca46e`: `make check`, `make test-integration` (1,058
  passed, 64 skipped, including the 0061-0062-0063 migration cycle), `make golden-dataset-check`
  35 passed, `make api-check` no drift.

## 2026-12-20 — Botanical identity usage & safe delete (`IDENTITY-USAGE-001`)

- Added `GET /api/v1/botanical-identities/{id}/usage` (authenticated owner and read roles) powered
  by a single shared helper (`inspect_botanical_identity_usage`) also used by
  `delete_botanical_identity`, returning every dependency grouped by kind and category (`collection`,
  `media`, `history`, `enrichment`), capped item links (50 per kind), and ranked active merge
  candidates via `analyze_identity_name`.
- `DELETE /api/v1/botanical-identities/{id}` now returns structured `409` `blockers[]` (keeping
  `botanical_identity_has_cover` when only the cover blocks), supports `?remove_cover=true`
  atomically without deleting `MediaAsset`, reports `external_parents` as a collection blocker
  (repointed in `merge_duplicate_identity`), keeps merge/reconciliation history blocking, and
  auto-purges source-derived enrichment provenance via migration
  `20261220_0062_allow_identity_delete_evidence_purge.py` ([ADR 0026](decisions/0026-botanical-identity-usage-and-delete.md)).
- Added a collapsible **Where it's used** section on the identity Overview tab and replaced the
  delete dialog with `BotanicalIdentityDeleteDialog` showing exact blockers, auto-purge notice,
  opt-in cover removal, and inline duplicate merge. Status `implemented`; proposed release class
  `best-effort`.

## 2026-12-20 — Enrichment diagnostics and fix in place (`ENRICHMENT-008`)

- Every non-linked enrichment source on the Enrichment page (accessible keyboard/touch popover) and
  identity Sources panel now shows a translated reason derived from `reason_code` plus any distinct
  free-text reason and one next action in place (Retry now, Open Data sources, Review WFO link,
  Review GBIF match, Edit name with suggestion, Review native range, or Review photo).
- Added single-source retry (`POST /api/v1/botanical-identities/{id}/enrichment-sources/{key}/retry`,
  cascading WCVP and online sources when WFO links; manual WFO confirmation also cascades),
  owner-only diagnostics (`GET .../enrichment-sources/diagnostics`) with deterministic name-split
  suggestions surfaced in a collapsible "Why not linked?" panel, dataset-ready automatic re-run in
  `ReferenceSetupCoordinator` using a system actor (`user_id=None`), automatic enrichment re-run on
  `PUT /botanical-identities/{id}` when `scientific_name`, `authorship`, or `cultivar_name` changes,
  name-only `WcvpLink` staleness (ignoring `updated_at` and `common_name`), `auto_refresh_safe_links`
  before the source loop in `run_sources`, and cultivar species-anchor relaxation for WCVP
  (`_relaxed_wcvp_candidate`, matching WFO's guards). Dataset-ready auto re-run schedules online
  sources when the online switch is on, and runs only when `references_setup` is `AUTO` (manual
  offline reference installs clear stale rows on the next restart or via Refresh/Retry). No
  migration; proposed release class `best-effort`.
- Checks: `make check` (doc-links, format-check, lint, typecheck, api-check, full backend unit and
  frontend suites), targeted PostgreSQL integration tests (including end-to-end
  `"Abelmoschus esculentus L. 'Okra Burgundy'"` diagnosis, split, save, and linking without
  re-creation, plus system-actor `applied_by_user_id=None`), and real-browser keyboard/UAT check.

## 2026-12-20 — Batch beta.15 C (`ci/batch-beta15-c`)

- Integrated four sources on `origin/main` `e56c7e28`, in merge order: `UI-FOUNDATIONS-001`
  (`feat/ui-foundations-001` `f65609a1`), its correction (`fix/ui-foundations-disabled` `66d935f7`,
  batch label `UI-DISABLED-1`, stacked on the first), the dependency refresh (`fix/deps-2026-12c`
  `3b1a7b6e`, batch label `DEPS-REFRESH-2`, Dependabot #293-#296 and #298) and the PostgreSQL image
  `.9` (`fix/postgres-florabase-9` `6273712c`, batch label `POSTGRES-IMAGE-9`). The batch labels
  are not backlog identifiers. No migration.
- Checks before FULL on the merged tree: `make test-integration` (1,050 passed, 64 skipped),
  `make golden-dataset-check` (35 passed), Trivy (scanner pinned in `release/inputs.json`) on the
  built backend and frontend images and on PostgreSQL `.8` and `.9`: no HIGH or CRITICAL finding.
- Manifest: [batch-beta15-c.json](release/evidence/batches/batch-beta15-c.json).

## 2026-12-20 — PostgreSQL image `18.6-alpine-florabase.9` (`fix/postgres-florabase-9`)

- Alpine 3.24 withdrew `krb5-libs` `1.22.4-r0`, so the `.8` Dockerfile no longer built. Pinned
  `1.22.5-r0`, bumped the image to `.9` and pinned the reproduced digests
  ([image notes](security/beta-distribution-001/postgresql-image.md)). An availability change, not
  a security fix: Trivy finds nothing HIGH or CRITICAL in `.8`.
- Checks: `beta_release.py postgres-identity`, then `--check` twice (`POSTGRES_IDENTITY_REPRODUCED`),
  `make test-beta-runtime` (23 tests), `make doc-links`.
- Open: `.9` reaches GHCR only with the beta.15 publication.

## 2026-12-20 — Disabled controls after the UI foundations cleanup (`fix/ui-foundations-disabled`)

- The dead CSS cleanup in `f65609a1` removed the whole disabled background rule in `utilities.css`
  because one selector in its list was retired: disabled primary and danger buttons showed a solid
  fill with muted text. Restored the live part, restored the muted `.detail-context dt` colour, and
  added a guard in `appearance/styles.test.ts`. An audit of every rule deleted by that commit found
  no other live selector removed.
- Checks: `make check` (229 Vitest files, 2,068 tests); computed colours of disabled controls on
  Enrichment, a blocked media deletion, Labels and a plant edit form match `1e0b7bd2` in light and
  dark; 110 routes compared with disabled states forced, no background difference left.

## 2026-12-20 — UI foundations (`UI-FOUNDATIONS-001`)

- CSS cascade layers with an ownership guard (stylelint baseline 154 to 11, only print label rules
  left), `PageFrame` for directory pages and `RecordFrame`/`RecordTabs` for record pages with an
  invariant header height across tabs, explicit primary buttons with neutral bare buttons, unified
  `BotanicalName` variants, Today data type tokens, rewritten [UI contract](develop/ui-contract.md)
  and `ui_page.py` scaffolder. Design: [ui-foundations-001](design/ui-foundations-001/README.md).
- Checks by the writer: `make check`, paired 360 and 1440 screenshots. Independent review: three
  rounds; the last found every point resolved except the disabled-controls regression above. 100
  routes compared at two widths, keyboard focus after summary cards, phone app bar titles,
  contrast of every enabled button on 101 seeded records in light and dark.
- Open: cross-domain rules still in `shell-layout.css`, `reference-layout.css` and
  `collection-layout.css`, moved wave by wave (contract follow-up); release class `best-effort`
  proposed, owner to confirm.

## 2026-12-20 — Dependency refresh (`fix/deps-2026-12c`)

- Node build image 24.24.0, mypy 2.5.0 (six strict typing fixes, no behaviour change),
  `actions/attest-build-provenance` v4.2.2, Gradle wrapper 9.9.4 (checksum matches the published
  one), mobile TypeScript 6.0.3; nginx stays on stable 1.30.9 with mainline 1.31.x ignored. After
  merge Dependabot #293-#296 and #298 are superseded; #263 stays open.
- Checks by the writer: `make check`, `make test-dependabot-policy`, `make mobile-sync`, mobile
  `tsc`; mypy version confirmed inside the rebuilt quality image. Independent review: PASS.

## 2026-12-20 — Two canonical FULL gates at once (`VERIFY-PARALLEL-001`)

- The machine-wide FULL lock only protected capacity (CPU, shared BuildKit, Docker address pools):
  FULL runs share no fixed name, port or volume. It is now a counted pool, `FLORABASE_FULL_SLOTS`
  (default 2, range 1-4), shared by canonical FULL, UAT instance `up`/`seed`/`reset` and DEV Golden.
  The UAT instance and DEV Golden smokes, and checkouts older than this change, take every slot.
  `FULL_WAIT=1` queues instead of refusing. The release tooling cache lock, the one host path two
  FULLs share, now waits instead of failing; the new scheduling variables never change stage evidence.
  Independent review: PASS WITH FIXES, all fixed (blocking release tooling lock, evidence digests,
  no lock probing, live holders only, handles closed on error).
- Checks: `scripts/test-workflow-resources.py` (10 new tests), `scripts/test-stage-evidence.py`, the FULL lock tests in
  `scripts/test-feature-workflow.py` (one new), `scripts/test-agent-workflow.py -k machine_lock`,
  Ruff and strict mypy on `workflow_resources.py`, `check-features.py`.
- Open: a real two-FULL run on the workstation; no address-pool preflight (each FULL holds at most one
  disposable network at a time, and the existing Docker error already points to `make workflow-resources`).

## 2026-12-19 — Batch beta.15 B (`ci/batch-beta15-b`)

- Integrated three sources on `origin/main` `ac337cf4`, in merge order: the app and server
  compatibility policy (`feat/app-server-compat` `c8c33481`, batch label `APP-SERVER-COMPAT-1`),
  `LABEL-002` (`feat/label-qr-002` `4f2a2cc4`, stacked on the first) and Capacitor 9
  (`feat/capacitor-9` `d3656762`, batch label `CAPACITOR-9`, Dependabot #274 and #290). The batch
  labels are not backlog identifiers. No migration.
- Manifest: [batch-beta15-b.json](release/evidence/batches/batch-beta15-b.json).

## 2026-12-19 — Android app on Capacitor 9 (`feat/capacitor-9`)

- Capacitor 9.2.0 and matching plugins, Android Gradle Plugin 9.4.1, Gradle 9.8.2, compile SDK 37.
  Android 8.0 is the new minimum. The target stays 36: at 37, Android 17 blocks a server on the home
  network without a runtime permission ([mobile guide](operate/mobile.md#android-17-and-a-server-on-the-home-network)).
  `make mobile-sync` runs the CLI in the Node 24 frontend container. The Gradle 9 deferral is closed.
- Checks: `make mobile-android-debug`, `make test-beta-runtime`, `make test-dependabot-policy`; on an
  Android 16 emulator the app installs, starts and reaches a server's sign-in page. The owner tried the
  debug APK on a phone and reported that it works.
- Open: target SDK 37 with the local network permission and an Android 17 test.

## 2026-12-19 — App and server compatibility (`feat/app-server-compat`)

- Owner decision: app and server are compatible within one release series with the basic functions of
  the older side; across series compatibility is not guaranteed. The rules are in
  [versioning](operate/versioning.md#android-app-and-server), with an amendment to scope decision 4.
  The app's notice now covers an older server and different series.
- Checks: frontend mobile, field-capture and i18n tests, lint, types, `make doc-links`.
- Open: the notice's live region is remounted with its text, so a screen reader may not announce it.

## 2026-12-19 — QR code on screen (`LABEL-002`)

- Seed lots, plants, plant groups and stored material show their label QR code in a dialog, from a
  button beside Actions or the menu ([labels](features/collection/labels.md)). Status `implemented`;
  proposed release class `best-effort`.
- Checks: full frontend suite (one test that listed the menu items was updated, then passed),
  tests for labels, harvests, seed lots and plants after the review fixes, screenshots with sample
  data in light and dark. Scanning the screen with a phone was not tested.

## 2026-12-19 — Batch beta.15 A (`ci/batch-beta15-a`)

- Integrated five sources on `origin/main` `840c862b`, in merge order: `TAXONOMY-005`
  (`feat/taxonomy-005` `01eb3d1f`), the beta.14 publication record (`docs/beta-14-publication`
  `1d8a6268`, batch label `BETA-14-RECORD-1`), the `set-version` fix
  (`fix/set-version-public-snapshot` `cda8f5de`, label `SET-VERSION-SNAPSHOT-1`), the Dependabot
  deferrals (`ci/dependabot-deferrals` `598c55b4`, label `DEPENDABOT-DEFERRALS-1`) and Uvicorn
  0.58.0 (`fix/uvicorn-0-58` `4c72b2a1`, label `UVICORN-58-1`, Dependabot #291). The labels are not
  backlog identifiers. No migration.
- Manifest: [batch-beta15-a.json](release/evidence/batches/batch-beta15-a.json).

## 2026-12-19 — Taxonomy links stay valid (`TAXONOMY-005`)

- A confirmed WFO link is stale only when the scientific or cultivar name changes; links outdated for
  a harmless reason are refreshed automatically without editing the identity, and the review panel
  opens with its proposals ([collection taxonomy](features/explore/collection-taxonomy.md)). Status
  `implemented`; proposed release class `best-effort`.
- Independent review asked for changes twice (the refresh filled authorship and so outdated WCVP
  links; the panel could preselect the old taxon after a rename) and then passed at `c8af14a9`.
  `01eb3d1f` only adapts a test coordinator and one sentence.
- Checks: backend unit suite, targeted PostgreSQL tests, golden SMOKE dataset (before the review
  fixes), taxonomy and identity frontend tests, `make api-check`, `make doc-links`. The whole
  integration suite on a trial merge at `db056992` had 1,047 passed and 2 failed, both from that test
  coordinator, which now passes.
- Open: WCVP links still become stale after any identity edit, because their snapshot includes
  `updated_at`.

## 2026-12-19 — `set-version` covers the public API snapshot (`fix/set-version-public-snapshot`)

- `make release-set-version` also updates `info.version` in the public OpenAPI snapshot, which had to
  be corrected by hand for beta.14 ([release tooling](release/rel-01-tooling.md)). Checks:
  `make test-beta-images`, `make workflow-check`, and a scratch run that changed exactly eight files.

## 2026-12-19 — Bounded Dependabot deferrals (`ci/dependabot-deferrals`)

- On `ci/dependabot-deferrals` from `origin/main` `840c862b` (writer `claude-dependabot`; no product
  change). Dependabot stops proposing Node 25/26, mobile TypeScript 7 and Gradle 9, which the
  2026-12-19 sweep could not adopt. The ranges are bounded, so the next major is proposed again.
- The [deferred major versions](develop/dependency-maintenance-baseline.md#deferred-major-versions)
  table gives each reason and reopening condition, for review at each release preparation.
  `scripts/test-dependabot-policy.mjs` fails if a pin moves and its rule stays.
- Checks: `make workflow-check`, `make doc-links`, `git diff --check`.

## 2026-12-19 — Batch dependency refresh and README alignment (`ci/batch-deps-2026-12b2`)

- Integrated three sources on `origin/main` `672be822`, in merge order: the dependency refresh
  (`fix/deps-2026-12b` `335756e1`, batch label `DEPS-REFRESH-1`), its regenerated API contract
  (`fix/deps-openapi-2026-12b` `d64b53aa`, batch label `DEPS-OPENAPI-1`) and the README and PWA
  guide alignment (`docs/readme-alignment` `95953189`, batch label `README-ALIGNMENT-1`). The labels
  are not backlog identifiers.
- Replaces the local candidate `ci/batch-deps-2026-12b`, never pushed, whose `make check` found
  `backend/openapi.json` stale under FastAPI 0.168.1.
- No migration and no feature status change; nine upload bodies in the API description gain
  `"format": "binary"`. Dependabot #274 (Capacitor 9) and #263 (PostgreSQL base) stay open.
- Manifest: [batch-deps-2026-12b2.json](release/evidence/batches/batch-deps-2026-12b2.json).

## 2026-12-19 — Dependency refresh sweep (`fix/deps-2026-12b`)

- Folded Dependabot PRs #287, #281, #264, #276, #273, #272, #268, #269, #267 and #265 on
  `fix/deps-2026-12b` from `origin/main` `672be822` (v0.1.0-beta.14; writer
  `deepseek-deps-2026-12b`; no product change, no migration, no feature ID). `make dependency-update`
  regenerated `backend/requirements.lock`, `backend/requirements-dev.lock` and
  `frontend/pnpm-lock.yaml`; `mobile/pnpm-lock.yaml` and `release/requirements.txt` were refreshed
  with their pinned toolchains. `scripts/test-release-tools-lock.py` passed (4 tests).
- Final pins: #260's mainline `1.31.11` proposal was not adopted in favour of stable nginx `1.30.9`.
  Backend pins: FastAPI 0.168.1, psycopg[binary] 3.3.10, pydantic-settings 2.16.4, SQLAlchemy
  2.0.59, Uvicorn 0.57.0, Ruff 0.17.7. Frontend pins: fontsource 5.3.1/5.3.2, user-event 14.6.15,
  @types/node 24.19.5, ESLint 10.17.0, Prettier 3.10.3, typescript-eslint 8.76.0, Vite 8.4.4.
  Mobile: @capacitor/android 8.7.1 (exceeding #276's 8.6.3 target), @capacitor/cli 8.7.1 (within
  8.x; #274 9.x untouched), core 8.7.1, filesystem 8.1.6. Release: jsonschema 4.26.0.
  Nginx runtime stays on the stable line,
  `nginx-unprivileged:1.30.9-alpine3.24-slim@sha256:2f4941bde3c236817a85477f838e0a327cca4f221a20d01bcd49d5b34153636f`,
  in `frontend/Dockerfile` and `release/inputs.json`; existing apk pins resolve on Alpine 3.24.4.
  Stable 1.30.8/1.30.9 include security fixes since 1.30.7 (CVE-2026-132779, CVE-2026-137663,
  CVE-2026-141128, CVE-2026-141132, CVE-2026-141133, CVE-2026-141135, CVE-2026-141138); no
  Florabase exploitability is claimed. GitHub Actions: checkout v7.0.1, setup-node v7.2.0,
  setup-java v6.3.0 and attest-build-provenance v3.0.0 by full SHA.
- Security review: @capacitor/android 8.7.1 leaves GHSA-7h4g-wwcm-g79w's vulnerable `8.4.0–<8.7.0`
  range; the app sets no `server.url` or `allowNavigation` and embeds no iframes, and its
  main-frame `getUserMedia` capture is unchanged by 8.7.0's Android third-party-iframe/bridge
  changes. `mobile/pnpm-lock.yaml` and `mobile/android/capacitor.settings.gradle` were regenerated
  with pinned Node 24.19.0 / pnpm 11.19.0 and `cap sync android`; no Florabase exploitability is
  claimed.
- Dropped #262 (Node 26.15.0): raw one-line image bump fails `corepack: not found` because Node 26
  no longer bundles Corepack; a workaround would add an unpinned bootstrap install and the Node
  contract stays `>=24 <25`. Evaluated only: #270 TypeScript 7.0.2 in `/mobile` passes type-check
  and `cap sync` under Node 24.19.0 but fails Capacitor config loading under Node 22, so defer to a
  coordinated TS7 toolchain increment; #282 Gradle 9.9.4 is not compatible with current AGP 8.13.0,
  keep Gradle 8.14.3 until AGP 9. Left #274 (@capacitor/cli 9.x) and #263 (PostgreSQL digest)
  untouched.
- New Ruff 0.17.7 findings were fixed in `scripts/` (import order, `capture_output`, exception
  chaining, `zip(strict=...)`, f-string manifest fixtures, loop-bound lambdas) and frontend ESLint
  findings were fixed with optional chaining; no rule disables or test skips. Checks: `make check`
  passed (doc-links 495, backend 1802 passed / 4 skipped, frontend 224 files / 2028 passed);
  `make workflow-check` passed; `make test-beta-runtime` passed; `make mobile-android-debug` passed;
  `make release-preflight-local` ended `BETA_RELEASE_REHEARSAL_PASSED`; `git diff --check` clean.
  Review follow-up gate set on the final tip: `make check`, `make test-integration`,
  `make workflow-check`, `make test-beta-runtime`, `make mobile-android-debug`,
  `make release-preflight-local`, and `git diff --check origin/main...HEAD`.
- Follow-up on `fix/deps-openapi-2026-12b` (writer `claude-deps-openapi`, on top of `335756e1`):
  regenerated the OpenAPI artifacts for FastAPI 0.168.1 (`"format": "binary"` on nine upload
  bodies). The `make check` results above used a backend image with FastAPI 0.165.0 and do not cover
  the new backend pins; the batch gates do.

## 2026-12-19 — README alignment with beta.14 (`docs/readme-alignment`)

- On `docs/readme-alignment` from `origin/main` `672be822` (writer `claude-readme`; docs only, no
  feature status change). An interim pass before the release-candidate README review (`G-DOCS`).
- Removed the written Screenshots section (a one-line note under the showcase says the data is
  invented and some screens have changed). Added **+ Record**, Field capture, Enrichment, the public
  API, full data export and the Android app. Corrected two stale statements: quick capture is
  delivered, not post-1.0, and Species distribution is a saved grid, not an on-demand request.
  Install now comes before development, and the development requirements moved to their section.
- Open: `docs/assets/readme-showcase.png` dates from 2026-11-22 and shows the old phone navigation;
  a curated public screenshot set is still wanted before 1.0.
- `docs/operate/pwa.md` no longer says that nothing is stored on the device: it lists the read copy
  (`READ-CACHE-001`), the field-capture outbox and lists (`FIELD-OUTBOX-001`) and when each is removed.
- Checks: `make doc-links` and `git diff --check`.

## 2026-12-19 — Batch beta.14 prep integration (`ci/batch-beta14-prep`)

- Integrated two sources on `origin/main` `814efa88`, in merge order: the beta.14 reliability
  fixes (`fix/beta-14-reliability` `babbd8b1`, batch label `BETA-14-RELIABILITY-1`, not a backlog
  identifier) and the release preparation (`docs/release-beta-14` `00fd3358`, batch label
  `RELEASE-BETA-14`). Both had an independent read-only review (PASS); the release preparation
  then gained the reliability fixes' CHANGELOG lines and progress milestone, as the review asked.
- No migration, no API change, no new dependency, no feature status change. PostgreSQL
  `18.6-alpine-florabase.8` keeps its re-pinned identity (index `sha256:9147dd52…`), still
  unpublished; tag, protected publication and beta.14 publication evidence remain operator actions.
- Manifest: [batch-beta14-prep.json](release/evidence/batches/batch-beta14-prep.json).

## 2026-12-19 — v0.1.0-beta.14 release preparation

- On `docs/release-beta-14` from `origin/main` `814efa88` (writer `claude-release-beta14`; no product
  code, no migration). `make release-set-version VERSION=0.1.0-beta.14 WRITE_UPGRADE_FROM=1` moves
  every version surface to `0.1.0-beta.14` (`release/inputs.json`, backend package and module,
  frontend and mobile packages, both Dockerfiles; OpenAPI `info.version` through
  `make api-generate`, and the stable API snapshot `backend/tests/fixtures/openapi-public-v1.json`
  through `python scripts/export_openapi.py --public-snapshot`, whose only change is that
  version; `set-version` does not name this step yet); the `postgresql` block stays
  `18.6-alpine-florabase.8`.
  `backend/alembic/release-upgrade-from.json` is derived from the tags as `0.1.0-beta.13` /
  `20261205_0055` (`python3 scripts/beta_release.py upgrade-from` passes).
- CHANGELOG: the `## Unreleased` section is cut as `v0.1.0-beta.14 — 2026-12-19` with a new empty
  `## Unreleased`. Backfilled the batches that were missing: 17b (#259: `PHOTO-RESIZE-001`,
  `MOBILE-UX-001` slices a + b, Android PR build, backend SQLite pin), 17c (#277: `API-001`,
  `MOBILE-UX-001` slice c, `PROD-FIX-001`), 17d (#278: `ENRICHMENT-005`, `RECORD-DELETE-002`,
  `READ-CACHE-001`, overview cards) and 17d2 (#279: `ENRICHMENT-006`, `ENRICHMENT-007`,
  `KPI-NO-REMOUNT-001`, `UI-TOKENS-001`). Upgrade notes cover every migration from
  `20261205_0055` to `20261214_0061` and the PostgreSQL image move to `18.6-alpine-florabase.8`.
- `WHATS-NEW-001`: six plain-language `0.1.0-beta.14` highlights in
  `frontend/src/whats-new/releases.json`, with a test that pins them and refuses internal IDs.
- Records the beta.13 publication evidence in
  [beta-13-publication.md](release/evidence/beta-13-publication.md) (Release API digests, GHCR tags,
  attestation statements, APK run); `docs/release/scope-v1.md` names `v0.1.0-beta.13` as the
  current upgrade baseline and `docs/archive/BETA-DATA-001/beta-data-001.md` names beta.14.
- Per-beta progress rotation: milestones older than the `v0.1.0-beta.13` release-prep entry move
  verbatim to [archive/progress/v0.1.0-beta.13.md](archive/progress/v0.1.0-beta.13.md), linked from
  the archive header line.
- No feature status changes. Tag, protected publication and beta.14 publication evidence remain
  operator actions.
