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
| Node image / frontend engine      | 24.19.0 / `>=24 <25`     |
| pnpm / TypeScript                 | 11.19.0 / 5.9.3          |
| React / React DOM                 | 19.2.8 / 19.2.8          |
| React / DOM declarations          | 19.2.18 / 19.2.5         |
| Vite / plugin-react               | 8.3.4 / 6.1.2            |
| ESLint / typescript-eslint        | 10.12.0 / 8.71.1         |
| react-refresh / Prettier          | 0.5.7 / 3.9.9            |
| jsdom / Node declarations         | 30.0.1 / 24.13.3         |
| Leaflet declarations / user-event | 1.9.22 / 14.6.7 (PR #86) |
| Python image / supported Python   | 3.14.7 / `>=3.14,<3.15`  |
| FastAPI / Uvicorn                 | 0.162.0 / 0.54.0         |
| SQLAlchemy / Alembic              | 2.0.57 / 1.20.1          |
| psycopg / binary                  | 3.3.8 / 3.3.8            |
| PostgreSQL                        | 18.6-alpine              |
| mypy / Ruff / pip-tools           | 2.4.1 / 0.17.4 / 7.6.2   |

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
