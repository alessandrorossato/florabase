# Dependency-maintenance baseline — 2026-10-11

> Summary: Dependency deferral and reopening criteria referenced by .github/dependabot.yml.

This closes the maintenance sweep before DASHBOARD-001. The sweep started from
`bc84fa403d09d2ac1f0012ecc43b8ddb0f32d7e7` after PR #86; this final isolated
pip-tools increment starts from `d31d6681bc7bf2f050608786ed6d75f6d22e9e52`
(PR #98). CI-003 / PR #85 is present. No product work or new schema migration is
included, and DASHBOARD-001 remains planned.

## Delivered groups before closure

Each group used a new branch from the preceding merged main, canonical FULL
verification, an exact-tree receipt, protected quality/integration/build checks,
repository delivery and repository feature-finish. Their GitHub merge identities
and successful protected checks were refreshed during closure; their maintenance
changes were not repeated.

| Group                | Versions before → after                                                                                          | PR                                                            | Reviewed commit                            | Merge commit                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------ |
| Frontend lint/format | ESLint 10.9.1 → 10.12.0; typescript-eslint 8.68.0 → 8.71.1; refresh plugin 0.5.5 → 0.5.7; Prettier 3.9.6 → 3.9.9 | [#88](https://github.com/alessandrorossato/florabase/pull/88) | `5a37084664d7b69952db4f4372cde7213a7449ac` | `1299d0cd973839c156e348c7b3bf14d264c85c79` |
| Vite toolchain       | Vite 8.2.2 → 8.3.4; plugin-react 6.1.0 → 6.1.2                                                                   | [#90](https://github.com/alessandrorossato/florabase/pull/90) | `2abd7ca942583953e1f1ecddc9695b5fbfa86576` | `9594b7157cd0f93a46d9249693d9d76f94cea77a` |
| Backend tooling      | mypy 2.3.1 → 2.4.0; Ruff 0.16.5 → 0.17.0                                                                         | [#92](https://github.com/alessandrorossato/florabase/pull/92) | `5dc0976f4cf7be9bc026b53698b3ddeed7ce02c8` | `a16172c88855fdac60ac006c1bd7861b4853b210` |
| PostgreSQL driver    | psycopg/binary 3.3.4 → 3.3.6                                                                                     | [#94](https://github.com/alessandrorossato/florabase/pull/94) | `eddffd0ee78445ba52afeb996547198584f1ab2b` | `106d2a622e77885eb71afcd1fc04e8b4c9841d9a` |
| Framework/server     | FastAPI 0.141.1 → 0.143.0; Uvicorn 0.52.4 → 0.54.0                                                               | [#96](https://github.com/alessandrorossato/florabase/pull/96) | `a2a2535feb522fd0be8ce0c54c270194ec11d3d2` | `48e9c4d4f5b3ba6aa6c21a51e8ee188460e098e8` |
| ORM/migrations       | SQLAlchemy 2.0.52 → 2.0.54; Alembic 1.19.1 → 1.20.0                                                              | [#98](https://github.com/alessandrorossato/florabase/pull/98) | `10a074ad50b450859d31f99c24a1d653bda5f122` | `d31d6681bc7bf2f050608786ed6d75f6d22e9e52` |

The recorded canonical suites were 910 backend, 557 frontend (57 files), and 711
PostgreSQL tests for #88–#96; #98 included 713 PostgreSQL tests after adding two
named-CHECK autogenerate regressions. All groups included workflow/static checks,
API drift, production backend/frontend builds, forced complete migration-cycle
verification and scoped disposable cleanup. Migration head stays `20261009_0041`.
No DEV migration upgrade is required.

## Final isolated pip-tools increment

Only `pip-tools==7.6.1 → 7.6.2` changes in the backend development dependencies.
The release was uploaded 2026-10-07, exceeding the 24-hour age policy. Upstream
supports Python 3.14; the actual Quality container runs Python 3.14.7,
pip-tools 7.6.2 and Click 8.5.0, with `pip check` clean.

[pip-tools 7.6.2 release notes](https://pip-tools.readthedocs.io/en/stable/changelog/)
identify Click 8.5 compatibility and incorrectly recorded `--no-index` command
headers as patch fixes relevant to this repository.

Both backend locks were regenerated through the existing Quality Compose
`pip-compile --strip-extras` workflow, using a writable temporary compiler cache
and an explicit backend workspace mount. Regeneration was repeated with the new
compiler and both SHA-256 checks matched byte-for-byte. Production lock pins are
identical to the base; the development lock changes only pip-tools. Both generated
command headers now correctly omit `--no-index`, which was never passed. No
transitive package, runtime dependency, application source or lint policy changed.

CI-003 automatically selects **FULL** for `backend/pyproject.toml`,
`backend/requirements.lock` and `backend/requirements-dev.lock`; migration mode is
`full-cycle`, both production builds and all backend/frontend/PostgreSQL/workflow
suites are selected. This baseline is accepted for delivery only after canonical
`make feature-verify` produces its exact-tree receipt and repository delivery
passes protected quality/integration/build checks. The Git commit and PR carrying
this record provide the final closure delivery identity.

## Deferred decisions

### SQLAlchemy 2.1

**SQLALCHEMY_2_1_DEFERRED.** The 2.1.4 trial produced 51 production typing
errors across 12 files (56 including new test diagnostics). Variadic Select/Row
and query-result typing require broader migration than this maintenance scope.
SQLAlchemy 2.0.54 was independently delivered instead. Reconsider 2.1 in a
separate typed-query and unconditional-autoflush/transaction review with complete
PostgreSQL concurrency verification; do not weaken mypy to force adoption.
See the [SQLAlchemy migration guide](https://docs.sqlalchemy.org/en/21/changelog/migration_21.html).

Alembic 1.20.0 was accepted with an equivalent online/offline registration of
`alembic.ext.checkconstraint_byname`, preserving the named-CHECK detection policy
from 1.19.1. Two disposable PostgreSQL tests detect adding/removing a named CHECK;
both fail without that plugin and pass with it. No autogenerate migration was
applied. Existing model/migration metadata differences and legacy configuration
warnings still require manual migration review; they are not hidden by this update.
See the [Alembic changelog](https://alembic.sqlalchemy.org/en/latest/changelog.html).

### jsdom

**JSDOM_DEFERRED_NODE_CONTRACT.** Latest reviewed 30.1.2 requires
`^22.22.2 || ^24.15.0 || >=26.0.0`, which excludes part of the declared
`>=24 <25` support range. Keep 30.0.1; do not silently narrow Node support.
The existing 30.0.1 engine has the same floor, while the actual 24.19.0 image
satisfies it. Reconsider when a supported release fully covers the declared
contract or a separate explicit platform decision resolves that existing mismatch.
Registry metadata was refreshed during closure.

### React 19.3

**REACT_19_3_DEFERRED_BROWSER_VERIFICATION.** Keep React/DOM 19.2.8,
@types/react 19.2.18 and @types/react-dom 19.2.5. The uncommitted 19.3.0 candidate
was reviewed and only its two dependency files restored to the current main;
no candidate remains.

Candidate focused evidence included frozen install, format/lint/strict TypeScript,
96 tests in App, lazy/transition, provenance-map screen and Schedule suites, and
frontend compilation. The profile clear test correctly activates Uses & warnings
before clearing the field and required no repair. This was insufficient browser
runtime evidence: map screen tests mock the map implementation. Existing
`scripts/perf/browser.mjs` and `verify-chunk-recovery.mjs` are benchmark/navigation
and chunk-recovery automation targeting the separate benchmark fixture; they do
not prove representative create/edit, profile clear/focus and Schedule flows.
Existing UAT automation proves boot/authentication/persistence, not those browser
interactions. No heavy browser framework was introduced and no protected benchmark
environment was repurposed. Reconsider when a repository-owned reproducible
acceptance path proves those flows, a real Leaflet interaction and no runtime
exceptions, followed by canonical FULL verification and protected CI.

### Node declarations

Node 26 types remain inappropriate for the Node 24 runtime contract.
@types/node stays 24.13.3. Reconsider only with an explicit runtime/platform upgrade.

### Deferred major versions

These major or mainline lines cannot be adopted yet, so Dependabot does not open a pull request for
them. Each ignore covers only the line that was reviewed: the next one (Node 27, nginx 1.32 stable,
TypeScript 8) is proposed again and reopens the question. Nothing else is hidden: updates within the
current supported line are still proposed.

| Dependency | Now | Ignored | Why | Reopen when |
| --- | --- | --- | --- | --- |
| Node (`frontend/Dockerfile`) | 24 | 25 and 26 | Node 26 no longer ships Corepack, so the image build fails (#262) | pnpm is installed and pinned without Corepack, or Node 24 approaches its end of life |
| nginx (`frontend/Dockerfile`) | 1.30.9 | 1.31.x | Florabase follows the stable nginx branch (even minor); 1.31.x is mainline (#293) | nginx 1.32 stable is published |
| TypeScript (`/mobile`) | 6.0 | 7.x | TypeScript 7 removes the JavaScript compiler API that `cap config` relies on: it failed under Node 22, while `cap sync` passed under Node 24 through Capacitor's fallback (#270) | The frontend and mobile toolchains move to TypeScript 7 together |
| Python (`backend/Dockerfile`) | 3.14 | 3.15.x | Image build fails on the newer Alpine base (`apk` pins missing), `requires-python` is `>=3.14,<3.15`, and Python 3.14 remains supported for years (#304) | After 1.0, when a planned Python 3.15 runtime bump updates `requires-python`, `apk` pins and wheels together |
| PostgreSQL (`postgres/Dockerfile`) | 19.0 | 20.x | On-disk cluster format changes: a new major needs its own converter, a matching backend client and the conversion smoke ([ADR 0028](../decisions/0028-postgresql-19-automatic-conversion.md)) | After 1.0, when a 19→20 conversion is planned |

**Review this table, and the deferrals above it, when preparing each release.** An `ignore` with
`versions` also hides a security update inside the ignored range, so check the advisories of the
version in use at the same time. Also run read-only `make dependency-outdated` to notice stale
indirect backend packages that Dependabot does not propose because `backend/pyproject.toml` does not
name them directly.

## Dependabot defer policy

[`.github/dependabot.yml`](../../.github/dependabot.yml) now encodes the approved deferrals per
dependency. SQLAlchemy `>=2.1,<2.2` waits for the dedicated ORM typing/application migration review;
2.0.x remains eligible. React/DOM and their matching declarations ignore `>=19.3.0 <20.0.0` until
repository-supported real-browser acceptance covers the flows above; 19.2.x maintenance remains
eligible. jsdom `>=30.1.0` waits for complete Node-contract compatibility or an explicit platform
decision. Node declarations `>=25.0.0` wait until the runtime/support contract moves beyond 24;
24.x remains eligible. React's remaining 19.x minors share the browser gate; future React/SQLAlchemy
major proposals remain separately reviewable, not automatically accepted.

Remove each rule only during the review that supplies its missing evidence, and update this record
and the lightweight policy regression together. Ignores are documented decisions, not unexplained
permanent freezes. No current pin/lockfile or runtime range changes with this policy.

Both `backend-minor-patches` and `frontend-minor-patches` retain minor/patch grouping and weekly
scheduling; ignored versions are filtered per dependency and unrelated useful updates remain
eligible. GitHub's
[options reference](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference#ignore)
defines the native version-range syntax and ignore filtering. The repository check uses the
existing pinned YAML parser, validates names/ranges/groups and delivered contracts, and runs with
`make test-dependabot-policy` through Quality and `make workflow-check`.

## Dependabot coverage

Dependabot watches every manifest the release ships from: `pip /backend`, `npm /frontend`,
`docker` in `/backend`, `/frontend` and `/postgres`, `github-actions /` (actions pinned by SHA),
`npm /mobile` (Capacitor), `gradle /mobile/android` (AGP and the Gradle wrapper) and
`pip /release` (`release/requirements.txt`), all weekly with minor/patch grouped. The Android PR
build workflow builds the APK on any `mobile/` proposal before it can merge.

Dependabot PRs are signal-only: fold them into one `make dependency-update` sweep instead of
merging them one by one. pip proposals touch only `pyproject.toml`, not the hashed locks, so the
sweep regenerates `requirements.lock` and `requirements-dev.lock`. A Docker base-image bump fails
the `beta_release.py` "base image identity drift" check until `release/inputs.json` `base_images`
and the PostgreSQL identity are updated in the same sweep.

## Changing the PostgreSQL version

`compose.dev.yaml` (`services.db.image`) is the single tracked source for the PostgreSQL server
image used by DEV and every disposable workflow stack. Keeping it in `compose.dev.yaml` keeps
`docker compose -f compose.dev.yaml` standalone with no extra dependency or Compose file.

- **Derived automatically from `compose.dev.yaml`:** `scripts/compose_stacks.py`
  (`dev_postgres_image`, `dev_postgres_major`, `dev_postgres_pgdata`, and the standalone
  `integration` stack), `scripts/disposable_workflow.py` (`FLORABASE_EXPECTED_PG_MAJOR` for
  integration runs), `scripts/dev_golden.py` (`PGDATA`), `scripts/perf/measure.py`,
  `scripts/perf/test_measure.py`, `scripts/smoke-workflow-cleanup.py`, and
  `scripts/test-stage-evidence.py`.
- **Integration server guard:** `backend/tests/integration/test_database.py`
  (`test_postgresql_server_matches_expected_major_and_migrations`) compares the running server's
  major version against the expected major from `compose.dev.yaml` (never from the server itself),
  so an integration run against the wrong server fails.
- **To bump the DEV/disposable version (minor or major):**
  1. Update `services.db.image` in `compose.dev.yaml`.
  2. Update the production image (`postgres/Dockerfile` `FROM`, labels, and `ENV PGDATA` on a major
     bump) together with `backend/Dockerfile` (`postgresql<major>-client`), `release/inputs.json`,
     and any live operator guide references (for example `docs/operate/backup-restore.md`).
  3. On a major bump, update the Dependabot deferral and policy check
     (`.github/dependabot.yml`, `scripts/test-dependabot-policy.mjs`) and follow the major upgrade
     path for existing persistent clusters.
  4. Run `make test-postgres-version` (also run by `make test-environment-workflow` and
     `make workflow-check`) and `make test-integration`. `scripts/test-postgres-version.py` fails
     if DEV and `postgres/Dockerfile` have different major versions, if any live non-excluded file
     names another PostgreSQL server version, or if a derived consumer hardcodes a version.
     Changing `compose.dev.yaml` also escalates `verification_impact.py` to `full` and invalidates
     integration stage evidence.

## Bot proposals and post-delivery cleanup

Earlier proposals #24/#46/#68/#91/#99 were closed during the delivered baseline. Read-only inspection
for INFRA-MAINT-001 confirmed equivalent new proposals #102/#103/#104 are open. The implementation
owner leaves them untouched: the policy becomes authoritative only after this infrastructure
candidate is independently verified and merged to main.

After delivery, QA must re-read and close [#102](https://github.com/alessandrorossato/florabase/pull/102)
as deliberately deferred SQLAlchemy 2.1, [#103](https://github.com/alessandrorossato/florabase/pull/103)
as deliberately deferred React 19.3/types and jsdom, and
[#104](https://github.com/alessandrorossato/florabase/pull/104) as incompatible with the Node 24
contract. List all open Dependabot PRs to confirm no equivalent proposal remains; inspect the next
weekly run for compatible updates. Closure alone never substitutes for the source-controlled policy.

## Final dependency/runtime contract

| Component                         | Pin or contract          |
| --------------------------------- | ------------------------ |
| Node image / frontend engine      | 24.24.0 / `>=24 <25`     |
| pnpm / TypeScript                 | 11.19.0 / 5.9.3          |
| React / React DOM                 | 19.2.8 / 19.2.8          |
| React / DOM declarations          | 19.2.18 / 19.2.5         |
| Vite / plugin-react               | 8.4.6 / 6.4.0            |
| ESLint / typescript-eslint        | 10.17.0 / 8.77.0         |
| react-refresh / Prettier          | 0.5.7 / 3.9.9            |
| jsdom / Node declarations         | 30.0.1 / 24.13.3         |
| Leaflet declarations / user-event | 1.9.22 / 14.6.7 (PR #86) |
| Python image / supported Python   | 3.14.11 / `>=3.14,<3.15` |
| FastAPI / Uvicorn                 | 0.162.0 / 0.54.0         |
| SQLAlchemy / Alembic              | 2.0.57 / 1.20.1          |
| psycopg / binary                  | 3.3.8 / 3.3.8            |
| PostgreSQL                        | 19.0-alpine3.25          |
| mypy / Ruff / pip-tools           | 2.5.0 / 0.17.4 / 7.6.2   |
| Gradle / AGP (mobile)             | 9.9.4 / 9.4.1            |

FastAPI, SQLAlchemy/Alembic, psycopg, mypy and Ruff rows were refreshed on 11 November 2026 by
the backend dependency alignment that recovered Dependabot PR #153; see `docs/progress.md`.

Framework-required OpenTelemetry API is not an adopted telemetry feature: no SDK
or exporter extras were installed and automatic instrumentation stays disabled.
Production Uvicorn still uses `--no-server-header --no-proxy-headers`.

## Dependabot sweep 2026-12

Consolidated Dependabot PRs #249, #235, and #219 on `fix/deps-2026-12` from `origin/main`
`b5a1d7c5` (no product change, no migration, no feature ID); all `.github/dependabot.yml`
deferrals (`sqlalchemy >=2.1,<2.2`, `react`/`react-dom`/`@types/react* >=19.3.0`, `jsdom >=30.1.0`,
`@types/node >=25.0.0`) remain untouched.

- **Backend pins (`backend/pyproject.toml`, PRs #249 and #219):** `setuptools` `80.9.0 → 84.2.1`
  (`[build-system] requires`), `fastapi` `0.163.2 → 0.165.0`, `httpx` `0.28.1 → 0.29.0`, `uvicorn`
  `0.54.0 → 0.55.0`, and `ruff` `0.17.5 → 0.17.6`.
- **Frontend pins (`frontend/package.json`, PR #235):** `@testing-library/user-event`
  `14.6.8 → 14.6.14`, `@types/leaflet` `1.9.22 → 1.9.23`, `@types/node` `24.19.2 → 24.19.4`,
  `@vitejs/plugin-react` `6.2.1 → 6.3.1`, `eslint` `10.14.0 → 10.16.0`,
  `eslint-plugin-react-refresh` `0.5.7 → 0.5.8`, `prettier` `3.9.10 → 3.10.1`, `typescript-eslint`
  `8.72.1 → 8.74.0`, and `vite` `8.3.6 → 8.4.1`.
- **Lock regeneration (`make dependency-update`):** regenerated `backend/requirements.lock`
  (`pip-compile --generate-hashes --strip-extras`), `backend/requirements-dev.lock`
  (`pip-compile --strip-extras --extra dev`), and `frontend/pnpm-lock.yaml` (`pnpm install
  --lockfile-only`, passing the 24-hour `minimum-release-age=1440` supply-chain check across 321
  entries). Zero transitive Python packages moved (`starlette==1.6.0`, `anyio==4.14.2`,
  `httpcore==1.0.9`, `h11==0.16.0` unchanged); frontend transitive updates stayed within the
  ESLint/oxc/rolldown/postcss/minimatch/brace-expansion/source-map-js toolchain.
- **ESLint & test updates:** `typescript-eslint` 8.74.0 `strictTypeChecked` enables
  `@typescript-eslint/no-unsafe-class-instance-assignment`, which flagged 14 `{ ... } as Coords`
  literals in the former `frontend/src/occurrence-map/EvidenceTiles.test.ts`; replaced with a
  `tileCoords(x, y, z)` helper constructing real Leaflet `new Point(x, y)` instances (historical:
  that file was retired with the raster tiles in MAPS-DISTRIBUTION-002). `@testing-library/user-event`
  14.6.14 preserves typed valid floating-point strings on `<input type="number">` instead of
  coercing via `Number()`, so two existing test expectations were updated to the exact typed strings
  (`"0.0000000001"` in `frontend/src/harvests/HarvestScreen.test.tsx` and `"13.350000"` in
  `frontend/src/provenance-sites/ProvenanceSiteManager.test.tsx`).
- **Runtime compatibility (`FastAPI`, `Uvicorn`, `httpx`):** FastAPI 0.164/0.165 add optional
  `max_body_size` (default unlimited) and `form_limits` (`max_fields=1000`, `max_files=1000`,
  `max_part_size=1 MiB` for non-file fields, HTTP 400). Starlette 1.6.0 already enforced those exact
  form-parser defaults on `await request.form()`; across all 7 multipart/form endpoints (`attachments`,
  `media-assets/local`, `cover-image/local`, `photos/local`, `sheet-imports/{inspect,preview,apply}`),
  binary uploads use `UploadFile` (subject to 25 MiB `attachment_max_bytes` / 2 MiB `MAX_BYTES` and
  nginx `client_max_body_size 32m`, not `max_part_size`) and text fields stay far below 1 MiB
  (`SheetImportOptions` is a column-mapping JSON object well under `_MAX_OPTIONS_BYTES = 1 MiB`), so
  no route-level `form_limits` override is required. Uvicorn 0.55.0 (`--host`, `--port`,
  `--no-server-header`, `--no-proxy-headers`, `--workers`) and `NativeAppCorsMiddleware` keep
  supported flags/behavior; all `httpx` clients use `ASGITransport(app=app)` or supported options
  with no removed kwargs (`proxies=`, `app=`, string `verify=`).
- **`setuptools` 84.2.1 result:** backend production `builder` (`python:3.14-alpine`) and `runtime`
  builds succeeded with zero deprecation errors, `pip check` clean, and unchanged `florabase-backend`
  `0.1.0b12` (`AGPL-3.0-or-later`) package metadata and `florabase/*` layout.

## Dependabot sweep 2026-12b

Folded Dependabot PRs #287, #281, #264, #260, #276, #273, #272, #268, #269, #267 and #265 on
`fix/deps-2026-12b` from `origin/main` `672be822` (v0.1.0-beta.14; no product change, no migration,
no feature ID). All `.github/dependabot.yml` deferrals remain untouched.

- **Frontend pins (`frontend/package.json`, PR #287):** `@fontsource-variable/instrument-sans`
  `5.3.0 → 5.3.1`, `@fontsource-variable/newsreader` `5.3.0 → 5.3.1`,
  `@fontsource-variable/source-sans-3` `5.3.1 → 5.3.2`, `@fontsource-variable/source-serif-4`
  `5.3.1 → 5.3.2`, `@fontsource/ibm-plex-mono` `5.3.0 → 5.3.2`,
  `@testing-library/user-event` `14.6.14 → 14.6.15`, `@types/node` `24.19.4 → 24.19.5`, `eslint`
  `10.16.0 → 10.17.0`, `prettier` `3.10.1 → 3.10.3`, `typescript-eslint` `8.74.0 → 8.76.0`, and
  `vite` `8.4.1 → 8.4.4`.
- **Backend pins (`backend/pyproject.toml`, PR #281):** `fastapi` `0.165.0 → 0.168.1`,
  `psycopg[binary]` `3.3.9 → 3.3.10`, `pydantic-settings` `2.16.3 → 2.16.4`, `sqlalchemy`
  `2.0.58 → 2.0.59`, `uvicorn` `0.55.0 → 0.57.0`, and `ruff` `0.17.6 → 0.17.7`.
- **Generated API contract:** FastAPI `0.168.1` describes uploaded files with `"format": "binary"`
  next to `contentMediaType`, so `backend/openapi.json` and `frontend/src/api/schema.d.ts` were
  regenerated. Nine upload request bodies gain that annotation; no path, field or type changes. The
  source branch's `make check` had passed against a backend quality image still holding FastAPI
  `0.165.0`; the batch run on the updated image found the drift.
- **Release lockfile (`release/requirements.txt`, PR #264):** `jsonschema` `4.25.1 → 4.26.0` with
  refreshed SHA-256 hashes; `scripts/test-release-tools-lock.py` passes.
- **Mobile pins (`mobile/package.json`, PRs #276, #273 and #272):** `@capacitor/core`
  `8.6.2 → 8.7.1`, `@capacitor/filesystem` `8.1.5 → 8.1.6`, `@capacitor/android`
  `8.6.2 → 8.7.1` (exceeding PR #276's `8.6.3` target), and `@capacitor/cli` `8.6.2 → 8.7.1`
  (staying on 8.x; PR #274's 9.x proposal remains untouched). `@capacitor/android` `8.7.1` leaves
  the vulnerable range `8.4.0–<8.7.0` of critical advisory GHSA-7h4g-wwcm-g79w, which covers
  cross-origin frame bridge/cookie/media access on iOS and cookie writes/media capture on Android.
  8.7.0 also changes Android behaviour so https `allowNavigation` pages get the bridge and media
  capture in third-party iframes is denied. This app's config sets no `server.url` or
  `allowNavigation` and its app source embeds no iframes; `LabelScanFlow` requests `getUserMedia`
  from the main app frame, so those behavioural changes do not alter its flow. No exploitability
  of Florabase is claimed. `mobile/pnpm-lock.yaml` and `mobile/android/capacitor.settings.gradle`
  were regenerated with the pinned Node 24.19.0 / pnpm 11.19.0 toolchain and `cap sync android`.
- **Runtime base (`frontend/Dockerfile` and `release/inputs.json`, PR #260):**
  `nginx/nginx-unprivileged:1.30.7-alpine3.24-slim` moves to the stable line
  `1.30.9-alpine3.24-slim@sha256:2f4941bde3c236817a85477f838e0a327cca4f221a20d01bcd49d5b34153636f`
  (Docker Hub index digest resolved 2026-12-19). Dependabot #260 proposed mainline
  `1.31.11-alpine3.24-slim`, but the maintainer chose stable `1.30.9` on 2026-12-19; stable 1.30.8
  and 1.30.9 carry the security fixes for excessive CPU with `ssl_early_data` (CVE-2026-132779),
  use-after-free while discarding a request body in a subrequest (CVE-2026-137663), TLSv1.3
  keepalive segfault (CVE-2026-141128), `underscores_in_headers` proxy buffer overflow
  (CVE-2026-141132), `$document_root` variable uninitialized-memory disclosure (CVE-2026-141133),
  HTTP/3 OCSP stapling use-after-free (CVE-2026-141135), and crafted-MP4 buffer overflow
  (CVE-2026-141138). This is not a claim that Florabase was exploitable. The existing `apk` pins
  resolve unchanged on the new Alpine 3.24.4 base (BusyBox, `ssl_client` and `zlib` upgrade inside
  the base); no Dockerfile `apk` pin changes were required.
- **GitHub Actions (PRs #268, #269, #267 and #265):** `actions/checkout` v7.0.1
  (`3d3c42e5aac5ba805825da76410c181273ba90b1`), `actions/setup-node` v7.2.0
  (`8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`), `actions/setup-java` v6.3.0
  (`d1374f8ac74474200d16ef8ecee22c7ae7a51880`) and `actions/attest-build-provenance` v3.0.0
  (`977bb373ede98d70efdf65b84cb5f73e068dcc2a`), each by full SHA with a version comment. Release
  notes showed no required input changes: checkout v7's fork `pull_request_target`/`workflow_run`
  safety change does not affect these workflows, setup-node v7 keeps its inputs, setup-java v6.3.0
  makes its Java problem matcher opt-in (these workflows do not consume compiler annotations), and
  attest-build-provenance v3 moves to the Node 24 runtime with unchanged inputs.
  `scripts/test-beta-images.py` only updated the asserted `checkout` SHA.
- **Lock regeneration (`make dependency-update`):** regenerated `backend/requirements.lock` and
  `backend/requirements-dev.lock` (`pip-compile` with hashes) and `frontend/pnpm-lock.yaml` with the
  pinned pnpm 11.19.0 toolchain; `release/requirements.txt` and `mobile/pnpm-lock.yaml` were refreshed
  with the locked Node 24 / pnpm 11.19.0 chain. Backend transitive versions did not move
  (`starlette==1.6.0`, `anyio==4.14.2`, `httpcore==1.0.9`, `h11==0.16.0` unchanged).
- **Changelog review (`FastAPI`, `Starlette`, `SQLAlchemy`, `Uvicorn`, `psycopg`,
  `pydantic-settings`):** FastAPI 0.166–0.168.1 only adds optional lifespan/`Annotated`/
  context-manager dependencies and documentation; Starlette is unchanged; SQLAlchemy 2.0.59 fixes
  ORM DML/`synchronize_session`/`WHERE NULL` edge cases; psycopg 3.3.10 fixes binary COPY, range,
  JSON, segfault and concurrency issues; pydantic-settings 2.16.4 hardens `secrets_dir`, CLI and GCP
  secret handling; Uvicorn 0.56/0.57 adds opt-in `--limit-connection-max-age` and
  `--timeout-lame-duck` with existing defaults and production flags unchanged. No request
  body/form-limit, upload, lifespan or async-session behavior change affects Florabase; no route
  overrides are required.
- **Lint updates:** ESLint 10.17.0 / typescript-eslint 8.76.0 findings were fixed with optional
  chaining in `frontend/src/photos/useProtectedImage.ts` and
  `frontend/src/settings/CommonNamesLanguagePanel.tsx` (no disables). Ruff 0.17.7 passed on backend;
  its new findings across `scripts/` (import order, `capture_output`, exception chaining,
  `zip(strict=...)`, f-string manifest fixtures and loop-bound lambdas) were fixed in
  `scripts/feature-deliver.py`, `scripts/perf/{fixture,plans,profile}.py`,
  `scripts/test-check-features.py`, `scripts/test-feature-workflow.py` and
  `scripts/test-preview-workflow.py`.
- **Dropped (PR #262):** Node 26.15.0 is not adopted; the one-line runtime base bump failed with
  `corepack: not found` (exit 127) because Node 26 drops bundled Corepack. A temporary
  `npm install --global corepack@0.35.0` workaround built the image but would introduce an unpinned
  bootstrap and the repository Node contract remains `>=24 <25` with `@types/node` 24.x; keep
  Node 24.19.0 in `frontend/Dockerfile` and `release/inputs.json`.
- **Evaluated only (PR #270):** TypeScript 7.0.2 in `/mobile` was not applied. `tsc --noEmit` and
  `cap sync android` pass under Node 24.19.0 with `@capacitor/cli` 8.6.2 (Capacitor's TS7 fallback),
  but `cap config` fails under the repository host's Node 22.22.1 with `ERR_NO_TYPESCRIPT` and
  TypeScript 7 removes the JavaScript compiler API. Defer to a coordinated TypeScript 7 toolchain
  increment that aligns `frontend`, host Node 24 enforcement and CI.
- **Evaluated only (PR #282):** Gradle 9.9.4 in `/mobile/android` was not applied. The module uses
  Android Gradle Plugin 8.13.0 (minimum Gradle 8.13); Gradle 9.9.4 is tested with AGP 9.0 through
  9.5.0-alpha10 and is incompatible with AGP 8.13 (upstream issue #38073). Keep Gradle 8.14.3 until
  an AGP 9 migration is planned.
- **Untouched:** PR #274 (`@capacitor/cli` 9.x) and PR #263 (PostgreSQL base digest) remain open for
  separate review.
- **Later the same day (PR #291):** `uvicorn` `0.57.0 → 0.58.0` with both backend lockfiles. Its only
  behaviour change prefers `zttp` and `zuvloop` when they are installed; Florabase installs neither.
- **Capacitor 9 (PRs #274 and #290, same day):** `@capacitor/cli`, `core` and `android` `8.7.1 → 9.2.0`
  with the matching plugins, Android Gradle Plugin 9.4.1 and Gradle 9.8.2, which closes the Gradle 9
  deferral. Compile SDK 37, minimum SDK 26, target SDK 36 on purpose
  ([why](../operate/mobile.md#android-17-and-a-server-on-the-home-network)).

## Lifecycle and next work

All cleanup uses CI-003 positive ownership. Protected DEV, Review, persistent UAT,
Stable Preview, production and unrelated workloads are preserved; historical unknown
resources and shared builder cache are retained. Host restarts during earlier
interruptions prevent a claim that pre-restart container start timestamps remained
unchanged; closure compares protected identities/mounts against its own fresh
snapshot. Primary main is updated only by authorized `make feature-finish` after
`DELIVERY_COMPLETE`, then checked clean and equal to origin/main. No new worktree
or manual primary fast-forward is used.

The next product increment is **DASHBOARD-001**. It has not been started here.

## Dependabot sweep 2026-12d

Folded Dependabot PR #303 on `fix/deps-2026-12d` from `origin/main` `2dc05929` (after v0.1.0-beta.15;
no product change, no migration, no feature ID). Python 3.15 (#304) and PostgreSQL 19 (#302) are left
for after 1.0.

- **Backend pins (`backend/pyproject.toml`):** `fastapi` `0.168.1 → 0.168.3`, `python-multipart`
  `0.0.34 → 0.0.37` and `ruff` `0.17.7 → 0.17.8`. Both lockfiles were regenerated with `pip-compile`;
  no transitive version moved.
- **Changelog review:** FastAPI fixes `Depends(max_concurrency=...)` with postponed annotations, which
  Florabase does not use. python-multipart scans adversarial bodies faster and parses more strictly:
  it rejects line breaks in boundaries and bare LF bytes in part headers, and ignores text before the
  first boundary. Its new `FormParser` field limits do not apply, because Starlette drives
  `MultipartParser` with its own limits.
- **Generated API contract:** unchanged under FastAPI 0.168.3.

### Indirect backend refresh and Python 3.15 / PostgreSQL 19 deferrals (2026-12d)

On `fix/deps-2026-12d` from `origin/main` `874a2f26` (no product change, no migration, no feature ID):

- **Direct patch and indirect backend upgrades (three isolated commits, >24 h release-age filter):**
  - Commit 1: `fastapi` `0.168.3 → 0.168.4` (`backend/pyproject.toml`), plus indirect runtime packages
    `annotated-doc` `0.0.5 → 0.0.7`, `anyio` `4.14.2 → 4.16.0`, `argon2-cffi-bindings`
    `26.1.0 → 26.2.0`, `certifi` `2026.10.18 → 2026.11.20`, `click` `8.5.0 → 8.5.1`, `greenlet`
    `3.5.5 → 3.5.6`, `idna` `3.19 → 3.22`, `mako` `1.4.1 → 1.4.3`, `markupsafe` `3.0.3 → 3.0.4`,
    `opentelemetry-api` `1.45.1 → 1.46.2`, `pycparser` `3.0 → 3.12`, `python-dotenv`
    `1.2.3 → 1.2.4`, `typing-inspection` `0.4.4 → 0.4.5`, and dev-only indirect packages `build`
    `1.5.0 → 1.6.1`, `coverage` `7.15.4 → 7.18.0`, `iniconfig` `2.3.0 → 2.3.1`, `packaging`
    `26.3 → 26.4`, `pluggy` `1.6.0 → 1.7.0`, `pyproject-hooks` `1.2.0 → 1.3.3`.
  - Commit 2: `starlette` `1.6.0 → 1.11.2`.
  - Commit 3: `pydantic` `2.13.4 → 2.14.4` and `pydantic-core` `2.46.4 → 2.50.5`.
  - **Excluded (<24 h old on 2026-12-23):** `pygments` `2.21.1` (kept `2.21.0`) and `psycopg` /
    `psycopg-binary` `3.3.11` (kept `3.3.10`). `sqlalchemy` stays on `2.0.59`.
- **Release-note and security review:**
  - **Starlette `1.6.0 → 1.11.2`:** Form/upload limits unchanged (`max_fields=1000`,
    `max_files=1000`, `max_part_size=1 MiB`); 1.7.0 returns HTTP 400 on invalid multipart input;
    1.10.0 streamlines URL-encoded `FormParser`; 1.11.0 decodes multipart text as UTF-8 with
    `latin-1` fallback regardless of outer `charset`. Florabase uses pure ASGI middlewares in
    `main.py` (no `BaseHTTPMiddleware`). `FileResponse` (used by `attachments/api.py`) stops on
    client disconnect (1.8.0), ignores `Range` on non-200 / non-GET-HEAD / weak `If-Range`
    (1.7.0–1.10.0), and uses descriptor-based `os.fstat(fd)` (1.11.1). `StreamingResponse` (used by
    `data_export/api.py`) normalizes typed `memoryview` chunks (1.11.0). `TestClient` streams
    responses (1.9.0) and drops deprecated AnyIO `BlockingPortal` imports (1.7.0). Security/hardening
    fixes: trailing-newline route anchor `\Z` (1.11.1), bounded compound route parameter matching
    against regex backtracking (1.11.2), Windows `StaticFiles` colon rejection (1.11.2, not used).
  - **Pydantic `2.13.4 → 2.14.4` / `pydantic-core` `2.46.4 → 2.50.5`:** Includes four upstream
    security fixes — `GHSA-gj4f-r7mf-jjxh` (CVE-2026-133426, `Fraction` unbounded exponent),
    `GHSA-955g-x97g-8mcp` (CVE-2026-133428, `MultiHostUrl` quadratic parsing), `GHSA-qpmf-fgh3-ff25`
    (CVE-2026-133429, `extra='allow'` JSON key validation bypass) and `GHSA-3r8g-cqwr-jr29`
    (CVE-2026-133424, aliased `TypedDict`/dataclass extra-data overwrite); Florabase does not use
    those constructs (no exploitability claimed). `SecretStr`/`SecretBytes` gain constant-time
    comparison (2.14.0). Validation behaviour and error messages are unchanged for Florabase.
  - **Generated API contract:** Pydantic 2.14 removes the non-standard lookahead regex `pattern`
    from `Decimal` string branches in JSON Schema (`backend/openapi.json`: 43 removed `pattern`
    lines; `backend/tests/fixtures/openapi-public-v1.json`: 6 removed `pattern` lines;
    `frontend/src/api/schema.d.ts`: 0 changes). Runtime `Decimal` validation and public API meaning
    are unchanged (`test_public_api_contract.py` reports zero breaking changes).
- **Stale indirect detection:** Added read-only `make dependency-outdated` (mounts `backend`
  read-only and runs `pip-compile --upgrade --dry-run`) and linked it in the release-preparation
  checklist ([rel-01-tooling.md](../release/rel-01-tooling.md)).
- **Docker deferrals:** Added bounded Dependabot ignores in `.github/dependabot.yml` for `python`
  (`>=3.15, <3.16`, #304) and `library/postgres` (`>=19, <20`, #302), with boundary and pin
  assertions in `scripts/test-dependabot-policy.mjs`. Python 3.14 and PostgreSQL 18.x updates
  (including digest bumps) remain eligible.
- **PostgreSQL 19 upgrade design:** Recorded in
  [postgresql-19-upgrade.md](../archive/DEPENDENCY-MAINTENANCE/postgresql-19-upgrade.md) (historical
  options comparison; superseded by [ADR 0028](../decisions/0028-postgresql-19-automatic-conversion.md)).

## PostgreSQL 19.0 adoption (2026-12)

- **Server and client versions:** Production (`postgres/Dockerfile`), DEV/tests (`compose.dev.yaml`),
  and the backend client (`postgresql19-client` in `backend/Dockerfile`) moved to PostgreSQL 19.0 on
  Alpine 3.25 (`postgres:19.0-alpine3.25`, `19.0-alpine3.25-florabase.1`, then `.2` for amd64 and arm64). Beta.18, `1.0.0-rc.1`,
  and `1.0` ship on PostgreSQL 19.0; 19.1+ arrives later as a routine minor update.
- **Dependabot policy:** `.github/dependabot.yml` now allows PostgreSQL 19.x updates and defers
  `library/postgres` `>=20, <21` (so PostgreSQL 21 is proposed again when ready), enforced by
  `scripts/test-dependabot-policy.mjs`.
- **Embedded 18.7 converter:** `postgres/Dockerfile` copies the PostgreSQL 18.7 binaries from
  the official PostgreSQL 18.7 Alpine 3.25 image into `/opt/postgresql-18/` for automatic 18-to-19 conversion. Because
  Trivy does not inspect copied binaries, the converter version and digest are pinned in
  `release/inputs.json` and `postgres/Dockerfile` labels and must follow upstream 18.x security
  releases alongside 19.x.

## Dependabot sweep 2026-12f

Folded Dependabot PRs #335, #336, #337, and #347 (which replaced #338) on `fix/deps-2026-12f` from
`origin/main` `730c59ac` (v0.1.0-beta.19; no product change, no migration, no feature ID). All
`.github/dependabot.yml` deferrals remain untouched.

- **Python development base (`backend/Dockerfile`, PR #335):** `python:3.14-slim-bookworm` in
  `development-builder` moves from `sha256:516b51cb9db2ef061e465c803e50f64361b82cefd91e525b889b967b83e83527`
  to the multi-platform OCI index digest
  `sha256:4d84f2ac464feeb211ba2fdc3e8766446938404b01ab71b16171404119d20b85` (`linux/amd64` and
  `linux/arm64/v8`, Python `3.14.11`). Both `python:3.14-alpine3.25` stages (`builder`, `runtime`)
  stay on `sha256:9d944bbbe74e157fd2489f44c5217fdf29c5edde90a11f1a99626570ae0ce193` (still current).
- **nginx runtime base (`frontend/Dockerfile` and `release/inputs.json`, PR #336):**
  `nginx/nginx-unprivileged:1.30.9-alpine3.24-slim` moves from
  `sha256:2f4941bde3c236817a85477f838e0a327cca4f221a20d01bcd49d5b34153636f` to the multi-platform
  OCI index digest `sha256:68069c02fe0c6c463c156022a2f082488504adef547c2423e94e01e1d92646fd`
  (`linux/amd64` and `linux/arm64`) on the stable 1.30 line. All exact `apk` pins in
  `frontend/Dockerfile` continue to install cleanly on Alpine `3.24.4`.
- **Frontend toolchain (`frontend/package.json` and `frontend/pnpm-lock.yaml`, PR #347):** `vite`
  `8.4.4 → 8.4.6` (pulls `rolldown` `1.5.1 → 1.6.0` + platform bindings, `@oxc-project/types`
  `0.163.0 → 0.164.0`, `@rolldown/pluginutils@1.1.2`), `@vitejs/plugin-react` `6.3.1 → 6.4.0`,
  `typescript-eslint` `8.76.0 → 8.77.0` (with its 10 sibling `@typescript-eslint/*` packages), and
  `stylelint` `18.2.0 → 18.3.0`. Backend lockfiles (`backend/requirements*.lock`) were
  unchanged by `make dependency-update`. Removed the unused `quality?: number` property from the
  `convertToBlob` fake parameter type in `frontend/src/photos/resizePhoto.test.ts` to satisfy the
  new `@typescript-eslint/no-unused-destructure-type-properties` rule without disabling it. The
  production `dist/` output keeps the same 344 files (total `6,970,463 → 6,966,726` bytes,
  `-3,737` bytes) and the `no-parser.js` alias in `frontend/vite.config.ts` still excludes
  `@formatjs/icu-messageformat-parser` from the browser bundle.
- **Android shell (`mobile/package.json`, `mobile/pnpm-lock.yaml`, and
  `mobile/android/capacitor.settings.gradle`, PR #337):** `@capacitor/core`, `@capacitor/android`,
  and `@capacitor/cli` `9.2.0 → 9.2.1`; `@capacitor/app`, `@capacitor/preferences`,
  `@capacitor/share`, and `@capacitor/status-bar` `9.0.2 → 9.0.3` (`filesystem`, `haptics`, and
  `local-notifications` unchanged). Lockfile regenerated with the pinned Node `24.24.0` / pnpm
  `11.19.0` toolchain and `mobile/android/capacitor.settings.gradle` regenerated via
  `make mobile-sync`. Capacitor 9.2.1's native HTTP bridge base64 encoding for binary request bodies
  does not affect Florabase: `mobile/capacitor.config.ts` does not enable `CapacitorHttp` fetch/XHR
  patching, only `frontend/src/mobile/healthProbe.ts` calls `CapacitorHttp` (unauthenticated `GET`
  probes with no request body), and all photo uploads use standard browser/WebView `fetch` with
  `FormData`.
