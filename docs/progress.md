# Engineering progress

> Earlier milestones through `v0.1.0-beta.6` are archived in [archive/progress-until-beta-7.md](archive/progress-until-beta-7.md). Milestones before the `v0.1.0-beta.10` release preparation are in [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md), milestones before the `v0.1.0-beta.11` release preparation are in [archive/progress/v0.1.0-beta.11.md](archive/progress/v0.1.0-beta.11.md), milestones before the `v0.1.0-beta.12` release preparation are in [archive/progress/v0.1.0-beta.12.md](archive/progress/v0.1.0-beta.12.md), and milestones before the `v0.1.0-beta.13` release preparation are in [archive/progress/v0.1.0-beta.13.md](archive/progress/v0.1.0-beta.13.md). Per-beta rotation started at `v0.1.0-beta.11` release prep (see [workflow/verification-and-gates.md](develop/workflow/verification-and-gates.md#documentation-and-review-artifact-placement)).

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

## 2026-12-19 — beta.14 reliability fixes (`fix/beta-14-reliability`)

- On `fix/beta-14-reliability` from `origin/main` `814efa88` (writer `claude-beta14-fixes`; no
  migration, no feature status change). Its CHANGELOG lines are in the `v0.1.0-beta.14` section.
- `make release-preflight-local` runs through `scripts/local-buildx.py`, which downloads the
  official Buildx v0.38.1 binary once into `${XDG_CACHE_HOME:-~/.cache}/florabase/buildx/v0.38.1/`,
  verifies size and SHA-256, refuses a tampered cache and exposes it only through a temporary
  private `DOCKER_CONFIG`; the publisher's own toolchain check is unchanged
  ([preflight](security/beta-distribution-001/release-publication-preflight.md)).
- PostgreSQL `18.6-alpine-florabase.8` (unpublished) reproduced only on the UTC day it was pinned:
  BusyBox's install script adds `klogd` and `/etc/shadow` recorded the build day. The Dockerfile now
  dates every entry `apk` adds to day `20398` (`SOURCE_DATE_EPOCH`), `scripts/beta_release.py`
  refuses a mismatching value, and `.8` is re-pinned to index `sha256:9147dd52…` / platform
  `sha256:b77e8b99…` ([PostgreSQL image](security/beta-distribution-001/postgresql-image.md)).
  Builds that force `klogd` to days `21000` and `30000` give the same `RUN` layer as the normal build.
- The Theme page's **Light or dark** radiogroup is named by its legend (`aria-labelledby`), with a
  test. The SowingScreen "switching direct edit records…" test waits for the open Edit dialog
  before role queries (28/30 → 90/90 in a loop). `UX-COPY-001` acceptance criteria C1–C3 now match
  the delivered scope (`schedule.json` included, per-key allowlist guard).
- Checks: `postgres-identity --check` twice (`POSTGRES_IDENTITY_REPRODUCED`), `make workflow-check`,
  `make check` (backend 1802 passed / 4 skipped; frontend 224 files / 2027 tests) and
  `make release-preflight-local` (`BETA_RELEASE_REHEARSAL_PASSED`) on `babbd8b1`.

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
