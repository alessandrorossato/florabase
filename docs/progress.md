# Engineering progress

> Earlier milestones through `v0.1.0-beta.6` are archived in [archive/progress-until-beta-7.md](archive/progress-until-beta-7.md). Milestones before the `v0.1.0-beta.10` release preparation are in [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md), milestones before the `v0.1.0-beta.11` release preparation are in [archive/progress/v0.1.0-beta.11.md](archive/progress/v0.1.0-beta.11.md), milestones before the `v0.1.0-beta.12` release preparation are in [archive/progress/v0.1.0-beta.12.md](archive/progress/v0.1.0-beta.12.md), milestones before the `v0.1.0-beta.13` release preparation are in [archive/progress/v0.1.0-beta.13.md](archive/progress/v0.1.0-beta.13.md), milestones before the `v0.1.0-beta.14` release preparation are in [archive/progress/v0.1.0-beta.14.md](archive/progress/v0.1.0-beta.14.md), and milestones before the `v0.1.0-beta.15` release preparation are in [archive/progress/v0.1.0-beta.15.md](archive/progress/v0.1.0-beta.15.md). Per-beta rotation started at `v0.1.0-beta.11` release prep (see [workflow/verification-and-gates.md](develop/workflow/verification-and-gates.md#documentation-and-review-artifact-placement)).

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

## 2026-12-24 — Photo source label in record headers (`fix/record-header-cover-source`)

- Closes the open point of batch beta16-e. The visible source label is positioned against its image,
  which only directories and galleries position; in the Plant and cutting headers it anchored to the
  page. Those headers now use `showSource="hidden"`: the source stays as title and screen-reader text.
- Checked in Chromium on a disposable instance at 1853 px light and 390 px dark: no label on the plant,
  cutting lot and attempt pages (before: 1837 and 374 px wide at the window bottom); galleries are
  unchanged. Guard tests for the three headers fail without the change.
- Checks: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, all 2,335 frontend tests,
  `make doc-links`. Not run: the FULL gate, which belongs to the release preparation.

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
