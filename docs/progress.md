# Engineering progress

> Earlier milestones through `v0.1.0-beta.6` are archived in [archive/progress-until-beta-7.md](archive/progress-until-beta-7.md). Milestones before the `v0.1.0-beta.10` release preparation are in [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md). Per-beta rotation started at `v0.1.0-beta.11` release prep (see [workflow/verification-and-gates.md](develop/workflow/verification-and-gates.md#documentation-and-review-artifact-placement)).

## 2026-12-05 — Refresh PostgreSQL image identity pin (`fix/pg-identity-repin`)

- On `fix/pg-identity-repin` from `origin/main` `65cf1fa8` (writer `neon-pg-identity-repin`; no
  product code or migration).
- Root cause: four independent `--no-cache` `postgres-identity` builds (`moby/buildkit:v0.34.2`,
  `SOURCE_DATE_EPOCH=1762387200`) produced byte-identical digests
  (`sha256:a91ddb879b29152e3881724389f7c4e77aeedb5af2a12385b92214ea72792fc8`), `/lib/apk/db/installed`
  shows only the 9 pinned packages changed from the base with `C:` checksums matching Alpine 3.24
  `APKINDEX` (upstream republish at the same versions; exact republished package not identifiable
  without yesterday's layer).
- Updated `release/inputs.json` (`postgresql.index_digest`, `platform_digest`
  `sha256:91488ffc786739d834389458b4f031f7a74a09c9437e8c7b25503cfe3c739707`, `reference`),
  [postgresql-image.md](security/beta-distribution-001/postgresql-image.md), and
  [alpine-openssl-busybox-2026-12/README.md](security/beta-security-001/alpine-openssl-busybox-2026-12/README.md),
  keeping unpublished version label `18.6-alpine-florabase.7`.
- Checks: three independent `beta_release.py postgres-identity` builds (2nd and 3rd `--check`
  printed `POSTGRES_IDENTITY_REPRODUCED`), `scripts/build-beta-candidate.py`
  (`LOCAL_BETA_CANDIDATE_PASSED`, Trivy `0.69.3` `UpdatedAt: 2026-12-05T07:03:35.145195347Z`, zero
  HIGH/CRITICAL/secret across PostgreSQL, backend, and frontend; no `apk` pin superseded),
  `test-beta-runtime.py`, `test-beta-images.py`, `make doc-links`, `scripts/check-features.py`, and
  `git diff --check`.

## 2026-12-04 — Batch-16 UI polish: deletion pattern, buttons/menus, dismissable overlays (`UI-POLISH-007`)

- On `feat/ui-polish-007` from `origin/main` `148d3411` (merged `origin/main` `16a35a36`; writer `neon-ui-polish-007`; no Alembic
  migration; `UI-POLISH-007` registered right after `UI-POLISH-006` in `docs/features.json` as
  `implemented` and in `docs/release/scope-v1.json` as `best-effort`; documented in
  `docs/develop/ui-contract.md`).
- **Commit 1 (Record deletion & refusal feedback)**:
  - Backend: additive `blockers` (`category`, `count`) on `409 location_in_use` in
    `locations/{schemas,service,api}.py` and `schedule/service.py` (`retained_reference_count`),
    regenerated `backend/openapi.json` and `frontend/src/api/schema.d.ts`, unit test in
    `backend/tests/test_location.py`.
  - Frontend: added shared `ConfirmDialog`, `deleteRefusal`, and `isDemoReadOnlyError`; migrated
    Harvests, Acquisitions, Locations, Orders, Botanical identities, Events, Media, Photos, Identity
    Cover, Crosses (exposing `DELETE /api/v1/crosses/{id}`), and Account device revocation; kept
    Vegetative lots lifecycle-only (hidden); added `ConfirmDialog.test.tsx`.
- **Commit 2 (Action buttons, menus & header slots)**:
  - Fixed broken `button--link` → `button--quiet` (`ProvenanceQuestion`, `AcquisitionsScreen`),
    added `variant` / auto `button-link` on `ActionLink`, fixed dual primaries in `MoveDialog`,
    trimmed `DetailHeader` bars on Plant/SeedLot/Sowing to the most frequent actions inline + rest
    in `OverflowMenu`, normalized `AcquisitionsScreen` / `OrderScreen` / `BotanicalIdentityScreen`
    slots and `FormActions` (`Cancel` left, `Primary` right), fixed `button--danger` / Retry /
    Close variants, replaced raw `×` in `BotanicalIdentityFilter`, raised `reference-catalog.css`
    touch targets to `var(--control-height)`.
- **Commit 3 (Dismissable overlays & modal safety)**:
  - Added `useDismissable` (`pointerdown` for mouse & touch, `controlLayers` Escape,
    `hashchange`/`popstate`, focus return) and `useDismissable.test.tsx`; migrated `OverflowMenu`,
    `ReferencePicker`, `NameField`, and `NativeImageViewer`; added `dismissOnRouteChange` on
    `TaskDialog` for non-blocking shell sheets (`WorkbenchShell`, `CommandPalette`, `RecordSheet`);
    migrated ad-hoc `onMouseDown` modals (`PhotoDialog`, `ContextHelpDialog`, `GerminationSection`,
    `PlantScreen` Reintegration/Transfer) to `TaskDialog`; enabled backdrop dismissal on empty-state
    `NativeCoverageMap`.
- **Addendum (Media defaults, licence removal, dark-theme elevation)**:
  - External images always store a protected local copy on add (removed link-only/local-copy toggle
    from `MediaEditor`, `PhotosSection`, `BotanicalIdentityCover`, and `Settings → Media`; deleted
    `ExternalCopyChoice.tsx` and `useMediaDefaults.ts`; left unused `media_*` columns in
    `application_settings` documented without migration; updated `docs/features/explore/media-library.md`,
    `docs/user-guide/daily-use.md`, and `docs/operate/security.md`).
  - Removed licence label, licence URL, and attribution inputs from all media/photo/cover/settings
    forms while keeping stored metadata in DB, exports, and read-only media details; made
    `attribution` optional in `ExternalAssetCreate`, `ExternalImageWrite`, and `ExternalCoverWrite`
    (falling back to `source_url` host on create and preserving existing stored values on edit;
    regenerated OpenAPI + `schema.d.ts`).
  - Softened dark-mode `--elevation-overlay` shadow tokens in `frontend/src/styles/tokens.css`
    (subtle hairline highlight + lighter drop shadow; light mode unchanged).
- **Commit 4 (`RECORD-DELETE-001` + `UI-POLISH-007` review nits N1–N3)**:
  - **ADR 0017** ([0017-mistaken-material-record-deletion.md](decisions/0017-mistaken-material-record-deletion.md)):
    registered `RECORD-DELETE-001` right after `UI-POLISH-007` in `docs/features.json` (`implemented`)
    and `docs/release/scope-v1.json` (`best-effort`); updated `docs/architecture/lineage-integrity.md`,
    `docs/user-guide/daily-use.md` ("Fix a mistaken record"), and `scripts/verification-impact.json`.
  - **Backend (`backend/src/florabase/lineage/deletion.py`, `plants/api.py`, `seed_lots/api.py`, `sowings/api.py`, `cuttings/{api,service}.py`)**:
    added owner + CSRF `DELETE /api/v1/{plants|plant-groups|seed-lots|sowings|vegetative-lots}/{id}`
    guarded by declarative `BLOCKER_REGISTRY` + `OWNED_DELETE_ALLOWLIST` (initial `identifications`
    only), verified by a `Base.metadata` FK contract test (`backend/tests/test_material_deletion.py`)
    covering `ON DELETE CASCADE` `material_movements.vegetative_lot_id`; serialized under
    `lock_lineage_writes` + `SELECT ... FOR UPDATE` with `reverse_instead` computed from live
    reversal/reintegration preflights and one structured `INFO` audit log; pre-1.0 harmonisation
    replaces `cutting_reference_conflict` on `DELETE /api/v1/vegetative-lots/{id}` with
    `record_has_dependents` (`{kind, count}` blockers); verified with PostgreSQL integration tests
    (`backend/tests/integration/test_material_deletion.py`: real commit with deferred identification
    trigger, reversible vs non-reversible preflight, CASCADE movement guard, acquisition retention,
    and concurrent delete vs child sowing race).
  - **Frontend (`MaterialDeleteDialog.tsx`, `materialDeletion.ts`, `PlantScreen.tsx`, `SeedLotScreen.tsx`, `SowingScreen.tsx`, `CuttingDetails.tsx`)**:
    added separated `button--danger` **Delete permanently** action at the end of each detail-page
    `OverflowMenu`, confirmed via shared `ConfirmDialog` (code/label + identity) with deep links
    only for navigable blocker kinds and text-only blockers for `operation_receipts` /
    `identifications` / `harvest_conversions`; added `MaterialDeleteDialog.test.tsx` including a
    stale QR/deep-link 404 test.
  - **Review nits N1–N3**: `useDismissable` restores focus on outside `pointerdown` only for
    `pointerType === "mouse"` (preserving Escape focus return); `media/service.py` caps attribution
    fallback at 2000 chars; unified `LocationDeleteBlocker` from `{category, count}` to
    `{kind, count}` and regenerated `backend/openapi.json` and `frontend/src/api/schema.d.ts`.
- Pending: independent review of Commit 4 before operator canonical FULL (`env -u REUSE FRESH=1 make verify-full AGENT_ID=neon-ui-polish-007`).

## 2026-12-04 — Camera capture, Android "Share to Florabase" and bottom-bar fixes (`MOBILE-006`)

- On `feat/mobile-006-camera-share` from `origin/main` `4a5a44b8` (writer `neon-mobile-006`; no DB
  migration or backend change; `MOBILE-006` registered right after `MOBILE-005` in
  `docs/features.json` as `implemented` and in `docs/release/scope-v1.json` as `best-effort`).
- Camera capture (`frontend/src/photos/imageValidation.ts`, `PhotosSection.tsx`,
  `media/MediaEditor.tsx`, `mobile/android/app/src/main/AndroidManifest.xml`,
  `res/xml/file_paths.xml`):
  - Added **Take photo** (`<input type="file" accept="image/*" capture="environment">`) alongside
    the file picker in both record photo uploads and Media uploads, with client-side JPEG/PNG/WebP
    and 25 MiB refusal without canvas re-encoding or downscaling (preserving raw bytes for
    `FIELD-CAPTURE-001`'s EXIF/GPS policy).
  - Fixed Capacitor 8 `BridgeWebChromeClient` camera launch on Android 11–16 by adding
    `<queries><intent><action android:name="android.media.action.IMAGE_CAPTURE" /></intent></queries>`
    and scoping `file_paths.xml` to `<cache-path name="shared" path="shared/" />` plus
    `<external-files-path name="capture_pictures" path="Pictures/" />`.
- "Share to Florabase" (`mobile/android/.../IncomingSharePlugin.java`, `MainActivity.java`,
  `frontend/src/mobile/runtime.ts`, `incomingShare.ts`, `NativeShareSheet.tsx`, `native-share.css`,
  `NativeApp.tsx`):
  - Added single-image `ACTION_SEND` (`image/*`) filter on `.MainActivity` and in-repo
    `IncomingSharePlugin` validating `content://` scheme, JPEG/PNG/WebP magic bytes, and 25 MiB
    stream cap on a single background executor (`IO_EXECUTOR`, avoiding main-thread/ANR stalls on
    cloud providers; emits `incomingShare` on completion for both cold and warm start), staging
    privately in `cache/shared-in/` without echoing source URIs.
  - Added age-based cleanup scheduled onto `IO_EXECUTOR` from `MainActivity.onCreate()` and
    `onResume()` (`files/Pictures/JPEG_*.jpg` > 1h, `cache/shared-in/` > 24h excluding active
    pending share) plus post-upload/cancel deletion and trust-loss/sign-out/server-switch clearing
    via `NativeApp`'s `onTrustLost` hook.
  - Lazily loaded `NativeShareLayer` behind `isNativeShell()` in `WorkbenchShell.tsx`: searches
    only photo-uploadable targets derived from `uploadCollectionPhoto` OpenAPI enum, supports
    `MOBILE-005` label scan, never auto-uploads, holds shares while signed out (noting process
    death drops the in-memory pointer), and leaves a hidden `onStartFieldCapture` extension hook
    for `FIELD-CAPTURE-001`.
- Bottom bar (`frontend/src/shell/WorkbenchShell.tsx`, `shell/workbench.css`):
  - Bottom-bar workspace buttons now navigate directly to `#/dashboard` / `#/<workspace>` from any
    route (clearing stale `panelChoice`), use `aria-current="page"`, and drop the redundant
    workspace modal sheet (all subsections remain reachable in ≤ 2 taps via the phone section strip
    and workspace overview pages; added a phone-only **Saved views** pill in the section strip that
    opens a sheet to open or remove the active workspace's saved views in ≤ 2 taps).
  - Removed Android tap-highlight shadow flash (`-webkit-tap-highlight-color: transparent`,
    `touch-action: manipulation`, `:active` reset, `@media (hover: hover)` hover tint) while
    preserving `:focus-visible`.
- Checks: `tsc -b`, `eslint . --max-warnings 0`, `prettier --check .`, `vite build` (entry bundle
  `index-*.js`: `353.19 kB` / `106.10 kB` gzip → `357.99 kB` / `107.25 kB` gzip, delta `+4.80 kB` /
  `+1.15 kB` gzip; `NativeShareSheet` `8.2 kB` and `incomingShare` `2.9 kB` in lazy chunks),
  Vitest (full suite including new 390 px saved-views tests for all 5 workspaces; 3 existing
  bottom-bar modal-sheet assertions in `WorkbenchShell.test.tsx`, `App.test.tsx`, and
  `UX001.test.tsx` were updated under Phase 1 ruling Q1 because they asserted the removed workspace
  modal), `MobileReleaseContract` (7/7), `scripts/check-features.py` (221 valid), `make doc-links`
  (455 docs). Environmental limit: host has JRE 21 only (no `javac`), so APK compile
  (`make mobile-android-debug`), emulator/device evidence, and canonical FULL run on Alessandro's
  machine.

## 2026-12-04 — Browsable local WFO botanical catalogue & gated WCVP enrichment (`CATALOG-001`)

- On `feat/catalog-001` realigned onto `origin/main` `4a5a44b8` (writer `neon-catalog-001`; no
  Alembic migration; zero outbound network calls; SQLite schemas untouched; `CATALOG-001` registered
  next to `TAXONOMY-003` in `docs/features.json` as `implemented` and in
  `docs/release/scope-v1.json` as `best-effort`; [ADR 0016](decisions/0016-catalog-auto-enrichment.md)).
- Backend (`backend/src/florabase/reference_catalog/`, `taxonomy/{schemas,service}.py`,
  `botanical_identities/{schemas,api}.py`, `api/router.py`):
  - Added synchronous `def` browse routes (`GET /api/v1/reference-catalog/wfo/{search,families,families/{id}/genera,genera/{id}/taxa}`)
    backed by opaque keyset/index cursors, bounded filtered scans (`SCAN_CAP=5000` returning
    `partial: true` + `next_cursor` at last examined key), a lazy double-checked `FamilyGeneraCache`
    auto-invalidated on index/seal change, homonym-genus ancestor isolation for flagged pairs only,
    hybrid-genus `[name + " ", name + "!")` range queries, and bounded `in_collection_identity_id`
    lookups.
  - Added owner-only CSRF-protected `POST /api/v1/botanical-identities/from-catalog` (up to 200 WFO
    IDs) with per-entry commits (releasing `pg_advisory_xact_lock` per entry), synonym resolution
    and in-batch dedupe, optional `TaxonomyEvidence.method="catalog_selection"` (omitted when
    `None`), strictly gated WCVP v16 auto-linking (`auto_eligible` only, no fuzzy fallback, no
    synthetic Golden evidence, no cultivars), empty-only native-range application skipping `apply()`
    on zero mappable `ADD` places with an inner savepoint around `apply()`, existing-name conflict
    reporting, `503` `taxonomy_preparing` / `taxonomy_unavailable` codes, and `FLORABASE_DEMO_READONLY`
    enforcement.
  - Added pure DB-derived `needs_enrichment_review` to `BotanicalIdentityResponse` via
    `wfo_links.evidence->>'method' = 'catalog_selection'` outer-joined with `wcvp_links`.
  - Regenerated `backend/openapi.json` and `frontend/src/api/schema.d.ts`.
- Frontend (`frontend/src/reference-catalog/`, `frontend/src/i18n/{catalogs,locales/en}/referenceCatalog.*`,
  `botanical-identities/BotanicalIdentityScreen.tsx`, `taxonomy/TaxonomyScreen.tsx`, `App.tsx`,
  `shell/navigation.ts`):
  - Added lazy-loaded `#/reference-catalog` screen with `referenceCatalog` i18n catalog (ICU
    plurals, `formatNumber`, zero hard-coded UI strings), Family → Genus → Taxa drill-down, prefix
    search, rank and synonym filters, partial-scan `"Load more"`, sticky selection tray, result
    `TaskDialog` with `"Link this identity instead"` on conflicts, preparing/unavailable states
    mirroring Settings → Data sources, and read-only demo hiding.
  - Added `"Browse catalogue"` entry links on `Botanical identities` and `Explore → Taxonomy`, and
    the `"Needs review"` badge on Botanical identities list/detail shown only when WCVP v16 is
    installed and ready.
- Docs & tests: added [ADR 0016](decisions/0016-catalog-auto-enrichment.md), updated
  [docs/user-guide/reference-data.md](user-guide/reference-data.md) and
  [docs/archive/CATALOG-001/design.md](archive/CATALOG-001/design.md), registered all new paths and
  tests in `scripts/verification-impact.json`, and added unit, PostgreSQL integration, and Vitest
  suites (`test_reference_catalog_browse.py`, `test_reference_catalog_api.py`,
  `test_reference_catalog_integration.py`, `ReferenceCatalogScreen.test.tsx`,
  `BotanicalIdentityEnrichmentBadge.test.tsx`).
- Checks: whole-tree `ruff check .`, `ruff format --check .`, `mypy`, `tsc -b`,
  `eslint . --max-warnings 0`, `prettier --check .`, `make api-check`, `scripts/check-features.py`,
  `scripts/check-doc-links.py`, full backend unit suite, PostgreSQL integration suite
  (`test_reference_catalog_integration.py`), and full Vitest suite.

## 2026-12-04 — Request identifier correlation and unhandled-error logging (`ENG-04`)

- On `feat/eng-04-request-id` from `origin/main` `4e673ce0`, merged `origin/main` `0ab9a463`
  (`I18N-001`) before the frontend step (writer `neon-eng-04`; no migration; `ENG-04` registered
  right after `ENG-03` in `docs/features.json` as `implemented` and in
  `docs/release/scope-v1.json` as `best-effort`).
- Backend (`backend/src/florabase/core/request_id.py`, `core/logging.py`, `core/cors.py`,
  `auth/http_safety.py`, `auth/api.py`, `api/router.py`, `main.py`):
  - Added pure-ASGI `RequestIdMiddleware` (outermost) accepting incoming `X-Request-ID` matching
    `^[A-Za-z0-9._-]{8,64}$` or generating a `uuid7()`, binding `request_id_var` (`ContextVar`,
    reset in `finally`), echoing `X-Request-ID` on every HTTP response, and exposing it on both
    `CORSMiddleware` and `NativeAppCorsMiddleware`.
  - Added pure-ASGI `UnhandledErrorMiddleware` (inside CORS/request-id, outside
    `AuthSafetyMiddleware`) logging one structured `ERROR` entry (`request_id`, `method`, `route`
    template or query-free path, `exception_type`, traceback; zero headers/cookies/query/body) and
    returning `500` `{"detail": "Internal server error", "request_id": ...}` without re-raising
    when response headers have not started (if already streaming, logs once and re-raises).
    `AuthSafetyMiddleware` `500` responses also include `request_id` in their body and safe log.
  - Added `RequestIdLogFilter`, extended `JsonFormatter` and text log format, and re-parented
    `uvicorn`/`uvicorn.error`/`uvicorn.access` onto root in `configure_logging()` while preserving
    `AuthAccessFilter` and `HealthProbeAccessFilter`.
  - Added `InternalErrorResponse` (`responses={500: ...}` on `api_router`) and optional
    `request_id` on `AuthErrorResponse`; regenerated `backend/openapi.json` and
    `frontend/src/api/schema.d.ts`.
- Nginx (`frontend/nginx.conf`): mapped valid incoming `X-Request-ID` or `$request_id` into
  `$florabase_request_id`, forwarded via `proxy_set_header`, emitted once via
  `proxy_hide_header` + server-level `add_header ... always` with `add_header_inherit merge`, and
  added query-free `florabase_access` / `florabase_auth` log formats carrying
  `request_id=$florabase_request_id`.
- Frontend (`frontend/src/auth/AuthProvider.tsx`, `frontend/src/shell/serverErrorNotice.ts`,
  `frontend/src/shell/ServerErrorNotice.tsx`, `frontend/src/shell/server-error.css`,
  `frontend/src/components/WorkspaceUI.tsx`, `frontend/src/App.tsx`,
  `frontend/src/i18n/locales/en/shell.json`):
  - `ApiError` captures `requestId` from `X-Request-ID` (fallback `body.request_id`); 5xx responses
    notify the shell-level `ServerErrorNotice` alert (`Error reference: <id>` with Copy and Dismiss
    buttons, using `shell.errors.*` i18n keys); `ErrorState` also accepts optional `requestId`.
- Docs & tests: added `backend/tests/test_request_id.py` (registered in
  `scripts/verification-impact.json`), `frontend/src/shell/ServerErrorNotice.test.tsx`, nginx
  contract assertions in `scripts/test-workflow-helpers.sh`, and request-ID lookup instructions in
  `docs/operate/installation.md`.
- Checks: `ruff check .`, `ruff format --check .`, `mypy` (467 files), full backend unit suite
  (1,602 passed, 90.50% coverage), `tsc -b`, `eslint . --max-warnings 0`, `prettier --check .`,
  full frontend Vitest suite (177 files, 1,701 passed, including `src/i18n/catalogs.test.ts` and
  `src/shell/ServerErrorNotice.test.tsx`), `make api-check`, `scripts/check-features.py`,
  `make doc-links`, `make test-verification-impact`, `make test-workflow-helpers`, and live
  `nginx/nginx-unprivileged:1.30.7` smoke. Pending: independent review and canonical FULL on the
  operator machine.

## 2026-12-04 — Frontend message catalogs and i18n guard (`I18N-001`, batch 16d)

- Branch `feat/i18n-001` (writer `claude-i18n-001`), built on `feat/acquisition-001` at `4123c5e`
  until batch 16c is on `main`. `I18N-001` is registered after `UX-TODAY-001` (`implemented`,
  `best-effort` in `docs/release/scope-v1.json`; [ADR 0015](decisions/0015-frontend-i18n.md),
  [developer guide](develop/i18n.md), [handoff](archive/I18N-001/handoff.md)). No migration, no
  backend change.
- `frontend/src/i18n/`: react-intl 12.2.3 behind `getT(catalog)` / `t.rich`, `AppRoot` +
  `I18nProvider` around every production root (`<html lang>`), per-area English catalogs
  precompiled by the `florabase-i18n-catalogs` Vite plugin (runtime parser aliased away), and
  `format.ts` for dates, numbers, region names and partial dates with each call site's previous
  locale (app `en-GB` or device).
- About 5,700 messages in 45 area catalogs; count-dependent nouns are ICU plurals; SVG paths,
  keyboard keys, plugin and error class names, API kind codes and CSS stay literal.
- Guards: local ESLint rule `florabase/no-literal-ui-string` (with RuleTester test) and
  `src/i18n/catalogs.test.ts` (missing, unused and non-literal keys).
- Verification so far: `tsc -b`, `eslint .`, `prettier --check .`, whole frontend Vitest suite
  green with no test rewritten to keys; entry bundle 92.04 → about 105 kB gzip. Pending on the
  operator machine: merge of `main` after 16c, independent review, fresh canonical FULL, and
  1440/390 px screenshots of Plant, Seed lot and Settings.

## 2026-12-04 — BETA-SECURITY-001 Alpine OpenSSL + BusyBox refresh (PostgreSQL `.7`)

- On `fix/alpine-openssl-busybox` from `origin/main` `6022c4d` (writer `neon-alpine-openssl-busybox`):
  the PR #240 hosted rehearsal (run `47292443367`) blocked all PRs after a Trivy vulnerability DB
  update reported seven HIGH findings in every image (`CVE-2026-107494` and `CVE-2026-124709` in
  `libssl3`/`libcrypto3` `3.5.9-r0`, and `CVE-2026-140044` in `busybox`/`busybox-binsh`/`ssl_client`
  `1.37.0-r31`). `apk info` confirmed all five packages are installed in all three base images.
- Added exact Alpine 3.24 pins (`libssl3=3.5.10-r0`, `libcrypto3=3.5.10-r0`, `busybox=1.37.0-r32`,
  `busybox-binsh=1.37.0-r32`, `ssl_client=1.37.0-r32`) to the existing `apk add` pin lines in
  `postgres/Dockerfile` (bumped to `18.6-alpine-florabase.7`), `backend/Dockerfile` (`runtime`), and
  `frontend/Dockerfile` (`runtime`). Pinned the reproduced PostgreSQL `.7` index
  (`sha256:cf0e898f…3fc7`) and platform (`sha256:979631ed…e807`) digests in `release/inputs.json`;
  upstream base digests and `source_date_epoch` are unchanged and GHCR is untouched.
  [Evidence](security/beta-security-001/alpine-openssl-busybox-2026-12/README.md).
- Checks: three independent `--no-cache` pinned-BuildKit `beta_release.py postgres-identity` builds
  matched (`POSTGRES_IDENTITY_REPRODUCED`); local candidate build passed smoke and pinned Trivy
  `0.69.3` scan with zero HIGH, CRITICAL, misconfiguration and secret findings across all three
  images; `make doc-links`, `make test-beta-images`, `make test-beta-runtime` and `make workflow-check`
  passed. Local release rehearsal (`make release-preflight-local`) runs on the clean commit.
- Open: independent review, canonical FULL on the operator machine, hosted CI rehearsal, and
  operator delivery.

## 2026-12-03 — Acquisitions, ITF2 provenance and accession numbers (`ACQUISITION-001`, batch 16c)

- Branch `feat/acquisition-001` delivers **`CROSS-001` (reviewed at `3db6d4a`) and
  `ACQUISITION-001` together** in one PR and one FULL (writer `claude-acquisition-001`).
  `ACQUISITION-001` is registered right after `CROSS-001` (`implemented`, `best-effort` in
  `docs/release/scope-v1.json`; [ADR 0014](decisions/0014-acquisitions.md),
  [design](archive/ACQUISITION-001/design.md), [handoff](archive/ACQUISITION-001/handoff.md)).
- Migration `20261129_0054_acquisitions.py` (`down_revision = "20261129_0053"`) adds
  `acquisitions` (case-insensitive unique accession, ITF2 `W/Z/G/U`, partial received date,
  collector, collector number, permit text), `accession_sequences`, nullable `acquisition_id` on
  plants, plant groups, seed lots and cuttings lots with a no-acquisition-on-derived-record CHECK,
  and `application_settings.accession_template`.
- Backend: `florabase/acquisitions/` (`/api/v1/acquisitions`, accession preview, per-kind link
  routes, `acquisition_on_derived_record` refusals), gap-free `{year}-{seq}` allocation, inline
  acquisition on material create (also Order purchase lots and cuttings fast-create), own or
  inherited `acquisition` on every material list and detail response through one primary-lineage
  CTE per page (pollen edge excluded), search kind and data export table.
- Frontend: `frontend/src/acquisitions/` (`ProvenanceQuestion` "Where did it come from?" on the
  plant, plant group, seed lot and cuttings create forms with payload-equality tests per answer,
  `LinkedAcquisition` on edit forms, Overview facts, **Sourcing → Acquisitions** page with
  numbering template), "Collected in the wild" for wild plants, and an `Accession:` label line.
- Golden `smoke` and `comprehensive` pins refreshed for `20261129_0054` (new empty tables; new
  column hashes on `plants`, `plant_groups`, `seed_lots`, `application_settings`). Pending on the
  operator machine: PG18 integration suite, independent delta review over `3db6d4a`, fresh
  canonical FULL, and 1440/390 px screenshots.

## 2026-12-01 — Crosses (pollinations) and two-parent pedigree (`CROSS-001`, batch 16c)

- Completed `CROSS-001` on `feat/cross-001` from `origin/main` `6022c4d` (registered after
  `LINEAGE-004` as `implemented`, `best-effort` in `docs/release/scope-v1.json`;
  [ADR 0013](decisions/0013-crosses-and-pedigree.md), [design](archive/CROSS-001/design.md),
  [handoff](archive/CROSS-001/handoff.md)).
- Migration `20261129_0053_crosses.py` (`down_revision = "20261129_0052"`) adds `external_parents`,
  `crosses` (with explicit `IS NULL` / `<>` non-self check and pollen-kind CHECKs),
  `seed_lots.cross_id` with composite FKs enforcing seed-parent/producer coherence, pollen edges in
  `florabase_lineage_has_cycle`, and `seed_lots` / `crosses` lineage triggers (downgrade restores
  exact `0047` function and triggers).
- Backend: `florabase/crosses/` (`/api/v1/crosses`, `/api/v1/external-parents`),
  `lineage/pedigree.py` (`GET /api/v1/{plants|plant-groups|seed-lots}/{id}/pedigree?generations=2..6`,
  bounded to `<= 9` statements), lineage `role` (`seed` / `pollen` / `NULL`) on descendants,
  identity graph and data export, harvest-conversion `cross_id` with R1 reversal status recompute
  (`harvested` → `set` when no non-reversed seed lot remains), propagation-reversal and
  plant-reintegration blockers, regenerated `openapi.json` and `schema.d.ts`.
- Frontend: `frontend/src/crosses/` (`CrossDialog`, `CrossesCard`, `PedigreePanel`), wired into
  `PlantScreen`, `ConversionDialog` (`From a cross?`), and `SeedLotScreen`.
- Verification: whole-tree `ruff check .`, `ruff format --check .`, `mypy`, `tsc -b`, `eslint .`,
  `prettier --check .`, `make api-check`, `make doc-links`, `check-features.py`,
  `make test-verification-impact`; backend unit suite 1,555 passed (90.35% coverage, including new
  `tests/test_crosses.py`); frontend Vitest 168 files / 1,636 tests passed (including new
  `src/crosses/Crosses.test.tsx` and `Conversion.test.tsx` cross-select tests); golden dataset
  `smoke` and `comprehensive` pins regenerated from PG18 (`20261129_0053`, `seed_lots` hashes and
  `canonical_sha256` updated). Pending on operator machine: full PG18 integration suite,
  independent review, fresh canonical FULL, `EXPLAIN ANALYZE` on pedigree query, and 1440/390 px
  handoff screenshots.

## 2026-11-29 — Unified dated Move and movement history (`MOVE-001`, batch 16b)

- Implemented `MOVE-001` on `feat/move-001` from `origin/main` `97b0943` (writer `claude-move-001`;
  registered after `BULK-002` as `implemented`, `best-effort` in `docs/release/scope-v1.json`).
- Added migration `20261129_0052_material_movements.py` (append-only `material_movements` for
  SeedLot, Sowing, Stored material and cuttings lots; `movement_history_started_at` in
  `app_metadata`; no backfill; `events` unchanged).
- Added `backend/src/florabase/moves/` (`POST /api/v1/moves/preview`, `POST /api/v1/moves`, six
  `GET …/{id}/moves` history routes), bulk location delegation with the new `vegetative_lot` kind,
  `Edited` moves on PUT location changes with an explicit `location_correction` escape, Location
  delete guard and data-export registration.
- Added `frontend/src/move/` (shared Move dialog, Moves history card, read-only location field with
  warned correction) on all six record pages, every bulk selection (new Cuttings lots selection) and
  the native QR scan sheet.
- Updated golden pins, `scripts/verification-impact.json`, domain/user/operate docs and
  [docs/archive/MOVE-001/handoff.md](archive/MOVE-001/handoff.md).

## 2026-11-28 — Batch 16a integration (DATA-EXPORT-001, IDENTIFICATION-001, MOBILE-005)

- `ci/batch-16a` from `origin/main` `524da27` (writer `claude-batch-16a`) merges, in order,
  `feat/data-export-001` `5e8ebd9`, `feat/identification-001` `f6c1f72` (it already contains
  `5e8ebd9`: IDENTIFICATION-001 registers its `identifications` table in the export registry at the
  source, and moves the DATA-EXPORT-001 registry entry next to `TRANSFER-001` so the tail of
  `docs/features.json` stays unchanged) and `feat/mobile-005-qr-scanner` `43583db`. Only
  `docs/progress.md` conflicted and was resolved additively; the source milestones are put back in
  merge order. One migration: `20261128_0051_identification_history` (IDENTIFICATION-001).
  Evidence: [wf-04-batch-16a.md](release/evidence/wf-04-batch-16a.md).
- Canonical FULL follows the recorded exact-head review.

## 2026-11-28 — Full data export ZIP (`DATA-EXPORT-001`, batch 16a)

- On `claude/project-thread-d7pp0a` (to be integrated as `feat/data-export-001`) from `origin/main`
  `524da27`, writer Claude thread; no migration. Design:
  [archive/DATA-EXPORT-001/design.md](archive/DATA-EXPORT-001/design.md).
- New `backend/src/florabase/data_export/` (registry, streaming service, API) included from
  `import_export/api.py`: `GET /api/v1/exports/full.zip?include_files=` and
  `GET /api/v1/exports/full/summary`; regenerated `openapi.json` and `schema.d.ts`. New
  `FullExportCard` in Tools → Import / Export. Docs: feature guide section, backup and user-guide
  "not a backup" lines, `DATA-EXPORT-001` in `features.json` (`implemented`) and `scope-v1.json`
  (`best-effort`), verification-impact scope.
- Checks run in the cloud thread (PostgreSQL 16, Node 22): `tests/test_data_export.py` (7) and
  `tests/integration/test_data_export.py` (8, golden smoke copy) pass; ruff, mypy, eslint, tsc,
  prettier clean; `FullExportCard.test.tsx` (3) pass; LibreOffice opens `plants.csv` with readable
  columns. The remaining backend (12) and frontend (60) failures are identical on unchanged `main`
  in that environment. Canonical FULL not yet run.
- Independent review (PASS WITH FIXES, `/mnt/project-files/data-export-001/review.md`) fixes:
  at most 2 concurrent full exports (`429 export_in_progress`, slot taken before the snapshot); a
  photo vanishing mid-export is counted missing instead of truncating the ZIP; failure and
  client-abort log lines without content; Android app disables photos above 100 MB; contract test
  that no exported column points at an excluded table unless dropped; synthetic table renamed.
  Integration tests now 14, unit 8, frontend 4. The first FULL stopped on the unit coverage floor
  (89.65% < 90%): `tests/test_data_export_stream.py` (9, fake read-only session) now covers the
  service and API without PostgreSQL (data_export 99.7-100% in unit runs).
- Integration note: IDENTIFICATION-001's `identifications` table must be added to
  `data_export/registry.py` as `ExportTable("identifications", {"created_by_user_id": _OWNER})`, its
  columns to `reviewed_columns.json`, and identification history to the README list; the contract
  tests fail until it is.

## 2026-11-28 — Identification history and provisional IDs (`IDENTIFICATION-001`, batch 16a)

- Implemented `IDENTIFICATION-001` on `feat/identification-001` from `origin/main` `524da276`
  (writer `neon-identification-001`; registered after `IDENTITY-001` in `docs/features.json` as
  `implemented` and in `docs/release/scope-v1.json` as `best-effort`;
  [ADR 0012](decisions/0012-identification-history.md) accepted).
- Added migration `20261128_0051_identification_history.py` creating the append-only
  `identifications` table for `Plant`, `PlantGroup`, `SeedLot`, and `VegetativeLot` with single-target
  `CHECK`, four partial unique current-row indexes, `BEFORE` and deferred `CONSTRAINT TRIGGER`
  cache-coherence guards keeping `botanical_identity_id` synchronized, honest backfill (no invented
  dates; `received_as = true` only for externally received origins), and clean downgrade.
- Added `backend/src/florabase/identifications/` (`GET`/`POST`/`PATCH`/`DELETE` under
  `/api/v1/{kind}/{id}/identifications`), additive `identification_qualifier` on the four material
  record APIs, and write-path hooks across direct creation, `PUT` edits, quick add, propagation,
  extraction, cutting establishment/delete, harvest seed conversion, `IMPORT-001`, sheet wizard,
  `TAXONOMY-001` duplicate merge repoint/evidence, `BotanicalIdentity` delete reference guard, and
  propagation reversal guard. Regenerated `backend/openapi.json` and `frontend/src/api/schema.d.ts`
  with zero drift.
- Added `frontend/src/identifications/` (`IdentificationCard`, `ReidentifyDialog` reusing
  `ReferencePicker` and `IdentityCreateDialog`, provisional formatting) wired into Plant,
  PlantGroup, SeedLot, and VegetativeLot overviews, action bars, read-only edit forms with
  `Re-identify…`, directories, `recordPresentation.ts`, and physical labels. Left secondary read
  surfaces (`search/`, `events/`, `lineage/`, `collection_views/`) for follow-up
  `IDENTIFICATION-002` and `DATA-EXPORT-001` table registration for batch 16a integration.
- Updated golden baselines (`scripts/fixtures/golden/scenarios.json`: `smoke` 57 identifications,
  `comprehensive` 780 identifications, zero diffs on existing tables), `scripts/verification-impact.json`,
  domain/user docs, and [docs/archive/IDENTIFICATION-001/handoff.md](archive/IDENTIFICATION-001/handoff.md).
- Checks: backend ruff/format/mypy/unit (1,516 passed, 90.40% coverage), frontend
  format/lint/typecheck/Vitest (159 files, 1,581 passed), PostgreSQL integration & golden
  `0050 -> 0051 -> 0050 -> 0051` round-trip, `make golden-dataset-check` (35 passed),
  `make golden-dataset-comprehensive-check` (29 passed), `make uat-instance-seed` & `validate` on
  `comprehensive` (`baseline-verified`, visual QA at 1440px and 390px, instance removed),
  `make api-check`, `check-features.py`, `make doc-links`, `test-verification-impact.py`, and
  canonical FULL gate (`env -u REUSE FRESH=1 make verify-full AGENT_ID=neon-identification-001`) on
  frozen HEAD.

## 2026-11-28 — Native QR label scanner in the Android app (`MOBILE-005`)

- On `feat/mobile-005-qr-scanner` from `origin/main` `524da27` (Claude implementation thread,
  batch 16b). In-repo `QrScannerPlugin` + `QrScanActivity` on AndroidX CameraX and ZXing core
  (Apache-2.0, no Play Services/ML Kit/Firebase); `CAMERA` requested only on Scan, optional camera
  feature, non-exported scanner activity, data-free `SCAN_LABEL` launcher shortcut.
- Frontend: native-only **Scan label** in the Record sheet, **Label scanned** quick-action sheet
  (`frontend/src/mobile/scanActions.ts`) and **Scan next label** bench bar, lazily imported from
  `frontend/src/mobile/NativeLabelScan.tsx`; every scanned value goes through `labelRoute()`.
  PWA scanner, `labelRoute`, RecordSheet and label tests unchanged; web initial load +0.1 KB gzip.
- `MobileReleaseContract` extended (`test_mobile_qr_scanner_contract`). The Move quick action is
  left to `MOVE-001`, which wires its `MoveDialog` into the scan sheet. No migration, no backend
  change.

## 2026-11-28 — v0.1.0-beta.11 release preparation

- On `docs/release-beta-11` from `origin/main` `46dbb72`, realigned on `af7a96c` after `DOCS-005`
  (writer `claude-release-beta11`). Version
  surfaces move to `0.1.0-beta.11` (`release/inputs.json`, backend package and module, frontend and
  mobile packages, both Dockerfiles, OpenAPI `info.version`). A new `v0.1.0-beta.11` CHANGELOG entry
  covers Batch 15b (`QUICK-ADD-001`, `UX-ENTRY-002`, `BULK-002`, `UI-POLISH-006`, `MOBILE-004`,
  `DEMO-001`; `UAT-INSTANCE-002` is development tooling only) and `DOCS-005`, with beta.10 upgrade
  notes: no migration (head `20261125_0050`), PostgreSQL `18.6-alpine-florabase.6` and
  `compose.yaml` unchanged. `docs/archive/BETA-DATA-001/beta-data-001.md` names beta.11.
- `docs/release/scope-v1.md` names beta.10 as the current upgrade baseline. Records the missing
  beta.10 publication evidence in
  [beta-10-publication.md](release/evidence/beta-10-publication.md) (Release API, GHCR tags,
  attestation statements, signed APK attached by the re-dispatched Android workflow).
- First per-beta progress rotation: milestones older than the `v0.1.0-beta.10` release-prep entry
  move verbatim to [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md),
  linked from the archive header line.
- No feature status changes. Tag, protected publication and beta.11 publication evidence remain
  operator actions.

## 2026-11-27 — Docs subfolder reorganization, agent reading path, and drift checks (`DOCS-005`)

- Reorganized `docs/` on `docs/docs-005-structure` (base `c83d816`, writer `antigravity-docs-005`) with a pure `git mv` first commit (`0390c760`) moving 67 top-level files into `operate/`, `develop/`, `architecture/`, `product/`, `features/{collection,activity,explore,sourcing,tools}/`, and `archive/<FEATURE-ID>/` (plus `git mv docs/review docs/archive/review`). Kept 7 top-level tombstones (`installation.md`, `security.md`, `backup-restore.md`, `deployment.md`, `mobile.md`, `versioning.md`, and existing `portable-installation.md`) preserving released `CHANGELOG.md` anchors and leaving `compose.yaml` and `postgres/florabase-postgres-entrypoint.sh` untouched.
- Split `development-workflow.md` (80.8 KB) into `develop/workflow/` (6 files) + anchor-preserving index, and `domain-model.md` (75.6 KB) into `architecture/domain-model/` (4 files) + index; kept `develop/ui-contract.md` (48.2 KB) whole per Phase 1 ruling. Added `> Summary:` lines and folder `README.md` indexes, `docs/agent-map.md`, `make feature-show` / `make feature-list` (`scripts/feature-show.py`), updated `AGENTS.md` step 4, and extended `scripts/check-doc-links.py` + `scripts/test-doc-links.py` with structure drift checks.
- Updated hard-coded `docs/` paths across backend (`release_schema.py`, `events/{model,schemas}.py` + regenerated `openapi.json`/`schema.d.ts`), frontend, scripts, tests, CI, `Makefile`, `release/platform.json`, and `docs/design/ui-system-v1/*.py`. Registered `DOCS-005` next to `DOCS-001` (`best-effort`). Evidence: [docs/archive/DOCS-005/evidence.md](archive/DOCS-005/evidence.md).
- Fix round: generalized `scripts/feature_batch.py` `_additive_progress()` symmetrically so a pure top-prepend integration branch merges cleanly with an incoming branch that also rewrites deep links in `docs/progress.md` (keeping refusal when both sides edit deep text; tests in `scripts/test-agent-workflow.py`), and made `scripts/feature-show.py` match IDs/prefixes case-insensitively (`scripts/test-check-features.py`).

## 2026-11-27 — Batch 15 integration (UAT-INSTANCE-002, MOBILE-004, UI-POLISH-006, QUICK-ADD-001/UX-ENTRY-002/BULK-002, DEMO-001)

- `ci/batch-15b` from `origin/main` `c83d816` (writer `claude-batch-15`) merges, in order,
  `ci/uat-instance-002` `bd890ee`, `feat/mobile-004-notifications` `707a833` (it already contains
  `bd890ee`, merged at the source to resolve the shared `make mobile-sync` line in `docs/mobile.md`),
  `fix/ui-polish-006-collection` `a5f43a9`, `feat/market-phase1` `7e3937b` (QUICK-ADD-001,
  UX-ENTRY-002, BULK-002) and `feat/demo-001-readonly-tour` `ffb4cea` (DEMO-001, realigned on
  `c83d816`, registry entries moved off the tail of `docs/features.json` and
  `docs/release/scope-v1.json`; it also merges `707a833` and adds `demo_readonly: false` to the
  MOBILE-004 session fixture so `tsc -b` passes). Only `docs/progress.md` conflicted and was
  resolved additively; the UAT-INSTANCE-002 milestone is moved back above MOBILE-004 into merge
  order. No migration (Alembic head unchanged). The first candidate `ci/batch-15` (`070463f`) was
  abandoned after its integration review found that `tsc -b` error. DOCS-005 is delivered
  separately after this batch (operator decision 27/11).
  Evidence: [wf-04-batch-15b.md](release/evidence/wf-04-batch-15b.md).
- Checks on the integrated tree before review: OpenAPI export `--check` (no drift) and
  `openapi-typescript` regeneration (no `schema.d.ts` change), `tsc -b` (exit 0), full Vitest,
  backend unit tests outside `tests/integration` (only the known environment failures that also
  fail on `main`), `check-features.py`, `check-doc-links.py` and `test-beta-runtime.py`.
  Canonical FULL follows the recorded exact-head review.

## 2026-11-27 — UAT-INSTANCE-002 stale launch handling on rebuilt branches (also: mobile-sync pnpm fix, follow-up of #231)

- On `ci/uat-instance-002` from `origin/main` `c83d8163` (writer `antigravity-neon-uat-instance-002`;
  registered right after `MULTIBRANCH-UAT-001` in `docs/features.json` as `implemented` and in
  `docs/release/scope-v1.json` as `best-effort`). Tooling only: no product code, no migration.
- Added local reflog proof `in_worktree_reflog()` and hardened `delivered()` error handling in
  `scripts/uat_source.py`; extracted `verify_launched_sha()` and `check_upgradeable()` hooks in
  `scripts/uat_preview.py` (deferring launched-SHA checks until after all container/volume/network/
  mount/port/env/foreign-user checks pass, while keeping singleton UAT Preview and detached-owner
  `delivered()` unchanged); overrode them in `scripts/uat_instance.py` so attached UAT instances
  never call `gh api`, report stale launches in `status`, allow `stop`/`up`/guarded `reset`/guarded
  `remove` without manual `docker rm`, keep `require_upgradeable` safety with a guarded reset hint
  on `up`, refuse `seed`/`validate` while stale, and accept expired 40-hex SHAs only in
  confirm-guarded `reset`/`remove` when all other identity checks pass. Added a one-line stale-launch
  hint in `scripts/feature_batch.py` `prepare()` when the batch worktree owns a UAT instance.
- Documented the rebuilt-branch / stale-launch contract in `docs/development-workflow.md` and
  archived reproduction, open-check answers and smoke evidence in
  [uat-instance-002-handoff.md](archive/UAT-INSTANCE-002/uat-instance-002-handoff.md).
- Checks: `make test-uat-preview` (60 passed: preview 20, source 18, instance 22),
  `make workflow-check`, `make test-agent-workflow` (81 passed, 3 skipped),
  `make test-feature-workflow`, `make test-environment-workflow` (51 passed), `make doc-links`
  (398 docs), `scripts/check-features.py` (205 features valid), real disposable Docker
  `make smoke-uat-instance` (including branch-rewrite stale launch through `status`/`stop`/`up`/
  guarded `reset` and before/after `io.florabase.sha` labels) and `make smoke-uat-preview`.
  Canonical FULL via `make feature-verify` follows tree freeze.

## 2026-11-27 — MOBILE-004 Android local Schedule reminders (PWA preserved)

- On `feat/mobile-004-notifications` from `origin/main` `c83d8163` (`v0.1.0-beta.10`, writer
  `neon-mobile-004`). Zero database migrations, zero backend changes, zero OpenAPI drift, and zero
  `@capacitor/*` packages in `frontend/package.json`.
- Pinned `@capacitor/local-notifications@8.3.1` in `mobile/package.json` (`mobile/pnpm-lock.yaml`),
  verified zero Google Play Services / Firebase / FCM / ML Kit in the resolved Gradle
  `releaseRuntimeClasspath`, stripped `SCHEDULE_EXACT_ALARM` (`tools:node="remove"`), and added
  `MY_PACKAGE_REPLACED` (`android:exported="false"`) on `LocalNotificationRestoreReceiver` in
  `mobile/android/app/src/main/AndroidManifest.xml` so pending alarms survive both reboots and
  Obtainium/APK updates. Extended `scripts/generate-mobile-assets.py` to generate deterministic
  monochrome status-bar icons (`drawable-{mdpi..xxxhdpi}/ic_stat_florabase.png`, wired in
  `mobile/capacitor.config.ts` with `iconColor: "#153A2C"`).
- Added pure DST/time-zone-aware reminder plan builder (`frontend/src/mobile/remindersPlan.ts`),
  serialized coalescing coordinator and Preferences/bridge adapters
  (`frontend/src/mobile/reminders.ts`), and lazy native-only `NativeRemindersSettings` panel
  (`frontend/src/mobile/NativeRemindersSettings.tsx`) mounted in `Settings → Account` below
  **Connected devices** strictly behind `isNativeShell()` (`frontend/src/settings/AccountScreen.tsx`).
  Schedules at most one inexact `allowWhileIdle` daily digest over the next 14 local calendar days
  (`GET /api/v1/schedule?status=planned&due_from=<today>&due_to=<today+13>&today=<today>&limit=100`,
  owned IDs `41000..41099`), uses `VISIBILITY_PRIVATE` channel `schedule-reminders` with count-only
  collapsed text and ≤5 sanitized ≤60-char titles in expanded `inboxList` only, persists only
  `updatedAt`/`timeZone`/per-day counts in `florabase.reminders.plan`, deep-links cold/warm/expired-session
  taps into Schedule (`#/schedule?window=today|overdue` or `#/schedule/<id>`), recomputes serially on
  auth start, foreground resume (incl. time-zone change), Schedule mutations (`changes.ts`), and
  settings edits, and cancels pending + delivered owned notifications on switch-off, logout, 401,
  server change/forget, and `min_client_version` failure.
- Web bundle delta vs `origin/main`: `index-*.js` `+109 B` raw / `+63 B` gzip (`300,950 B ->
  301,059 B`, `91,662 B -> 91,725 B`), `index-*.css` `+0 B`.
- Extended `MobileReleaseContract` (`scripts/test-beta-runtime.py`) for manifest permission
  allowlist, `MY_PACKAGE_REPLACED` receiver, `ic_stat_florabase` assets, and zero Google/Firebase
  dependencies; updated `docs/mobile.md` ("Reminders"), registered `MOBILE-004` (`implemented`,
  `post-1.0`) in `docs/features.json` and `docs/release/scope-v1.json`, and recorded full emulator
  and test evidence in [docs/archive/MOBILE-004/evidence.md](archive/MOBILE-004/evidence.md).
- Verified `make mobile-android-debug` and signed `make mobile-android-release` (throwaway keystore,
  `v0.1.0-beta.10` / `versionCode 100310`), focused Vitest (17 files, 127 tests), `make workflow-check`,
  and live Android 16 AOSP emulator E2E (startup isolation, permission-denied recovery, inexact
  delivery latency +55 s to +90 s, lock-screen `VISIBILITY_PRIVATE`, warm tap, completion recompute,
  cold-start tap, expired-session 401 cleanup + post-login deep link, APK update survival, reboot
  survival, and logout cleanup). Canonical FULL `make feature-verify AGENT_ID=neon-mobile-004` runs
  on the frozen committed HEAD.

## 2026-11-27 — Collection detail consistency round & Back/New bar removal (`UI-POLISH-006`)

- On `fix/ui-polish-006-collection` from `origin/main` `c83d8163` (writer `antigravity-neon`); frontend-only (no migrations, no API changes). Part B2 (approved by Alessandro on 26/11) was added on top by Claude after the independent review of the B1 commit.
- **Part A (Back/New bar removal):** Removed `contextActions` and detail-only `actions` from `WorkspaceIntro` on Plant and Sowing details (`PlantScreen.tsx`, `SowingScreen.tsx`, `CollectionUI.tsx`), deleted the CSS hiding rule in `detail-page.css` and dead `.workspace-context-actions`/`.plant-back`/`.sowing-back` detail rules in `specimen.css` and `styles.css` (keeping reachable loading-state back links), wired breadcrumb focus-return to the list via `BreadcrumbItem.onClick`, confirmed no other Collection details hid a Back/New bar, and updated Plant/Sowing tests.
- **Part B1 (items 1–19):** Built shared `RecordAlmanac`, `RecordOverview` (two-column facts-left / Almanac-right), `RecordDescendants` (one-line counts), and `RecordChildCard`, then migrated Seed lot, Sowing, Vegetative lot, Rooting attempt, Plant, Plant group, Harvest, and Location details:
  - `LineageStrip`: pinned `Full lineage` right at constant height across all tabs, wrapped long Cuttings chains without clipping, added `harvested as` verb for Harvest, and appended compact descendants summaries linking to the Lineage tab.
  - `LineagePanel`: unified across every record type (including Sowing and Harvest) with `Ancestors` horizontal cards and `Recorded from this record` elbow tree plus consistent empty-state wording.
  - `DetailTabs` & `DetailHeader`: unified tab skeleton (`Overview · <work tab(s)> · Photos · Lineage`; Location `Overview · Contents`) with one underline active tab style, enforced ≤ 1 primary + ≤ 2 secondary + Edit + `⋯ More` (Sowing `Create Plant group` and Plant group `Take cuttings` in `More`; Harvest status chip + `Record disposition` primary when held; Location `Create child` primary before `Log care…`, no repeated root subtitle, no duplicate header scope chips).
  - `SpecimenLabel` & tab bodies: monospace only for dates/quantities/codes with one muted `Not recorded` style, fixed Harvest photo-label spacing and mobile 390px label width, stacked Sowing Germination `Observation history` full-width below the metrics row, replaced Sowing/Seed lot filler text with real data, adopted `RecordChildCard` on Seed lot Sowings and Cuttings child tabs, and consolidated Harvest's collected/stored inventory into one compact table with inline conversion/disposition links.
- **Part C (UI-POLISH-005 leftovers):** Synced Cuttings `useRecordTab` to later `?tab=` route changes, removed duplicate counts from the Species distribution `Species` chooser heading, and removed dead `:not(.page-header--directory)` rules in `media.css`.
- **Part B2 (approved 26/11):** `DetailHeader` gained a shared key facts strip under the action bar (Seed lot remaining · sowings · viable until; Sowing sown · germinated · days since sowing; Plant days in collection · journal entries · harvests; Plant group plants · extracted · journal entries · harvests; Harvest held · materials · seed lots converted; Vegetative lot taken · remaining · attempts; Rooting attempt struck · rooted · established; Location active plants · active sowings · child locations). `SpecimenPlate` shrinks to a short placeholder with an `Add photo` link to the Photos tab when the record has no image (`RecordVisual` marks itself `data-empty`). The Almanac opens with a `Next up` line (first planned activity and when it is due, or `Nothing planned · Schedule activity`). `DetailTabs` shows count badges (Photos, Sowings, Germination, Journal, Rooting attempts, Observations, Offspring, Contents); the badge is `aria-hidden` so tab names stay stable.
- Review fixes on top of B1: Plant/Plant group Overview descendants now read the same lineage children as the strip (one vocabulary, no capped Vegetative-lot query); a Plant with no harvests no longer links to the species' harvest list; Harvest descendants count excludes reversed Seed lot conversions.
- Registered `UI-POLISH-006` (`implemented`, `best-effort`) in `docs/features.json` and `docs/release/scope-v1.json`. Evidence: [evidence.md](archive/UI-POLISH-006/evidence.md).
- Checks: `check-features.py` (205 valid), `check-doc-links.py` (399 docs), `tsc -b`, ESLint, Prettier, focused Vitest across 11 affected directories (42 files / 518 passed), before/after visual verification at `1440×900` and `390×844` on a disposable golden `COMPREHENSIVE` UAT instance (retired afterward), and canonical `make feature-verify AGENT_ID=antigravity-neon`.

## 2026-11-27 — Market Phase 1: QUICK-ADD-001, UX-ENTRY-002, BULK-002

- On `claude/project-thread-sg3uco` from `origin/main` `c83d816`. Audit of roadmap Phase 1 against
  main: O-08/O-09/O-10 and default WFO provisioning already shipped in beta.10, so this slice adds
  only the missing quick-add path and dated bulk moves; arm64 images and QR quick actions are
  deferred. No migration. Evidence: [`market-phase1.md`](release/evidence/market-phase1.md).
- `QUICK-ADD-001`: `POST /api/v1/quick-add/plant` creates or reuses the identity, confirms a picked
  WFO taxon through the TAXONOMY-001 link only while the name matches, and creates a Plant or
  PlantGroup in one transaction; `#/quick-add` page linked from Today, **+ New** and **Record**.
- `UX-ENTRY-002`: Create identity from the Plant form, Sowing descendant wizard and pot-on pickers
  through a shared portalled dialog that reuses an exact duplicate.
- `BULK-002`: optional `occurred_on` on bulk location apply dates Plant/PlantGroup Movement Events;
  the Move dialog asks the date (Today by default) only for Plant/PlantGroup selections.
- Registered all three in `docs/features.json` (`implemented`) and `docs/release/scope-v1.json`
  (`best-effort`). Checks: backend ruff/format/mypy, focused pytest on PostgreSQL, frontend tsc,
  eslint and full vitest (1535 tests) pass; canonical `make feature-verify` pending.

## 2026-11-27 — Opt-in public read-only demo mode & guided tour (`DEMO-001`, realigned on `7b667a4` + review fixes)

- On `feat/demo-001-readonly-tour` realigned on `origin/main` `7b667a4` (post Batch 14b, writer
  `antigravity-demo-001`). No database migration and zero impact on standard production
  authentication (`FLORABASE_DEMO_READONLY` defaults to `false`, `G-SEC`/`ENG-03` public allowlist
  and `MOBILE-003` `runtime_config` preserved).
- Backend: added `demo_readonly: bool = False` (`FLORABASE_DEMO_READONLY`) in `core/config.py` and
  single-source `uvicorn_workers_from_environment` (`FLORABASE_WORKERS` `1..8`, default `1`) in
  `db/release_schema.py`; added `auth/demo_readonly.py` with explicit non-symlink startup marker
  verification (`verify_demo_marker` requiring `.florabase-demo-readonly.marker` in both
  `release_schema serve` and FastAPI `lifespan`, logging `PUBLIC READ-ONLY DEMO: no login required`),
  `DemoReadOnlyMiddleware` rejecting all non-`GET`/`HEAD`/`OPTIONS` HTTP requests with `403`
  `demo_read_only` (`Cache-Control: no-store`), transient in-memory `resolve_demo_actor` (zero
  `auth_sessions` DB writes), neutral `Demo visitor` session response (`owner: false`,
  `login_name: ""`), empty `GET /api/v1/auth/device-sessions`, cache-only `external_botany` GETs
  (`external-taxa/search`, `occurrence-map/summary`, `occurrence-map/tiles` making zero outbound
  GBIF calls and zero cache writes on miss), public demo thumbnail cache headers without
  `Vary: Cookie`, and `"demo-readonly"` capability in `GET /api/v1/system/info`. Regenerated
  `backend/openapi.json` and `frontend/src/api/schema.d.ts`.
- Frontend: skipped `POST /api/v1/auth/csrf` in `auth/AuthProvider.tsx` when `session.demo_readonly`
  is `true` and surfaced `403` `demo_read_only` responses via `shell/demo/readonlyNotice.ts`; updated
  `shell/WorkbenchShell.tsx` to display `Demo visitor (read-only)` and hide Sign out, `Record`,
  `+ New`, saved-view removal and owner-only Settings links (`Account`, `Media`, `Import / Export`);
  lazy-loaded `shell/demo/DemoExperience.tsx` in `App.tsx` only in demo mode, rendering the
  semantic-token `Read-only demo` banner, polite read-only mutation notices, and a 7-step interactive
  guided tour (`shell/demo/tourSteps.ts`, `shell/demo/demo.css`) linking to GitHub
  `docs/installation.md` with `Escape`/Skip/Restart, `?tour=1`, and resilient `sessionStorage`.
- Docs & manifests: added [docs/operate/demo-mode.md](operate/demo-mode.md) (with full GET route side-effect audit
  and caching/rate-limit notes), documented `FLORABASE_WORKERS` in [docs/operate/installation.md](operate/installation.md),
  linked in `docs/README.md`, registered `DEMO-001` (`implemented`, proposed class `best-effort`) in
  `docs/features.json` and `docs/release/scope-v1.json`, and recorded evidence in
  [evidence.md](archive/DEMO-001/evidence.md).
- Checks: `make api-generate` / `make api-check`, `scripts/check-features.py`, `scripts/check-doc-links.py`,
  focused unit & PostgreSQL integration suites (`test_demo_readonly.py`, `test_demo_readonly_api.py`,
  `DemoExperience.test.tsx`), and canonical FULL gate (`make verify-full AGENT_ID=antigravity-demo-001`).

## 2026-11-27 — Android release APK: apksigner output format (MOBILE-003)

- Second `v0.1.0-beta.10` APK run (45981312380) built and signed the APK but
  `scripts/mobile-android-release.sh` picked the runner's preinstalled build-tools 37.0.0 apksigner,
  which prints `V2 Signer: certificate SHA-256 digest:` instead of `Signer #1 certificate ...`, so the
  certificate check aborted. The workflow now removes build-tools newer than the declared 36.0.0 on
  the ephemeral runner before running the tag's script, and the script parses both formats for future
  tags. Contract tests cover both.

## 2026-11-27 — Android release APK: Corepack pnpm version (MOBILE-003)

- `mobile-android-release.yml` failed for `v0.1.0-beta.10` (run 45965802666) with
  `ERR_PNPM_BAD_PM_VERSION`: `corepack enable` plus `pnpm --dir frontend` from the repository root
  (no root `package.json`) made Corepack fetch its default pnpm 12 instead of the pinned
  `pnpm@11.19.0`. The build step now runs pnpm from `frontend/` and `mobile/`; the workflow contract
  test rejects `pnpm --dir`. Re-dispatch with `tag=v0.1.0-beta.10` attaches the APK to the existing
  release; images and the release itself are unchanged.

## 2026-11-27 — v0.1.0-beta.10 release preparation

- On `docs/release-beta-10` from `origin/main` `7b667a4` (writer `claude-release-beta10`). Version
  surfaces move to `0.1.0-beta.10` (`release/inputs.json`, backend package and module, frontend and
  mobile packages, both Dockerfiles, OpenAPI `info.version`). The Unreleased CHANGELOG section
  becomes the `v0.1.0-beta.10` entry covering Batch 13 (`PROPAGATION-BATCH-001`, `CARE-BULK-001`,
  `FN-03`, `UX-SORT-001`, `MEDIA-FETCH-001`, `DOCS-004`), `MOBILE-002` and Batch 14b (`IMPORT-002`,
  `REF-SETUP-001`, `ABOUT-001`, `UX-SORT-002`, `MEDIA-SETTINGS-001`, `MOBILE-003`, `DOC-04`,
  `UI-POLISH-002`–`005`, `BETA-SECURITY-001`), with beta.9 upgrade notes: three migrations since
  beta.9 (head `20261125_0050`), PostgreSQL `18.6-alpine-florabase.6`, and `compose.yaml` enabling
  `FLORABASE_REFERENCES_SETUP=auto`. `docs/beta-data-001.md` names beta.10. Test fixtures that use
  beta.9 as sample data are unchanged.
- No feature status changes. Tag, protected publication and publication evidence remain operator
  actions.
