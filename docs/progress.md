# Engineering progress

> Earlier milestones through `v0.1.0-beta.6` are archived in [archive/progress-until-beta-7.md](archive/progress-until-beta-7.md). Milestones before the `v0.1.0-beta.10` release preparation are in [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md), and milestones before the `v0.1.0-beta.11` release preparation are in [archive/progress/v0.1.0-beta.11.md](archive/progress/v0.1.0-beta.11.md). Per-beta rotation started at `v0.1.0-beta.11` release prep (see [workflow/verification-and-gates.md](develop/workflow/verification-and-gates.md#documentation-and-review-artifact-placement)).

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
