# BETA-SECURITY-001 — Alpine OpenSSL 3.5.10-r0 and BusyBox 1.37.0-r32 refresh (`18.6-alpine-florabase.7`)

Measured 2026-12-04. Branch `fix/alpine-openssl-busybox`, writer
`neon-alpine-openssl-busybox` (claim `e0360e4d4162`), base `main`
`6022c4d1d05217317cef14552b607bb11a9a1f72`. This is pre-commit evidence, not publication, host or
gate approval. No finding is suppressed and no VEX is used.

## Defect

The [PR #240 hosted rehearsal](https://github.com/alessandrorossato/florabase/actions/runs/47292443367)
blocked every pull request after the Trivy vulnerability database updated: the pinned scanner
(`aquasec/trivy:0.69.3`) reported seven HIGH findings in all three images — PostgreSQL
(`18.6-alpine-florabase.6`), backend (`python:3.14-alpine`), and frontend
(`nginx/nginx-unprivileged:1.30.7-alpine3.24-slim`):

| CVE | Severity | Packages | Installed | Fixed |
| --- | --- | --- | --- | --- |
| `CVE-2026-107494` | HIGH | `libssl3`, `libcrypto3` | `3.5.9-r0` | `3.5.10-r0` |
| `CVE-2026-124709` | HIGH | `libssl3`, `libcrypto3` | `3.5.9-r0` | `3.5.9-r2` (fixed in `3.5.10-r0`) |
| `CVE-2026-140044` | HIGH | `busybox`, `busybox-binsh`, `ssl_client` | `1.37.0-r31` | `1.37.0-r32` |

`apk info` on all three unchanged pinned base images confirmed all five packages (`libssl3`,
`libcrypto3`, `busybox`, `busybox-binsh`, `ssl_client`) were already installed in each base, and
`apk policy` confirmed Alpine 3.24 `main` currently offers `3.5.10-r0` and `1.37.0-r32` alongside
all existing pinned versions. [summary.json](summary.json) records the local before and after scan
hashes and findings for all three images on the same 2026-12-04 Trivy vulnerability database
(`UpdatedAt: 2026-12-04T07:08:40.772872489Z`).

## Change

- `postgres/Dockerfile` adds `libssl3=3.5.10-r0 libcrypto3=3.5.10-r0 busybox=1.37.0-r32
  busybox-binsh=1.37.0-r32 ssl_client=1.37.0-r32` to the existing exact Alpine pin line and sets
  the version label to `18.6-alpine-florabase.7`. Upstream base, other pins (`zlib=1.4-r0`,
  `krb5-libs=1.22.3-r0`, `libxslt=1.1.43-r4`, `libxml2=2.13.9-r5`), gosu removal, user 70:70,
  `ENV`, `HEALTHCHECK`, `CMD` and entrypoint guards are unchanged.
- `backend/Dockerfile` (`runtime` stage) adds the same five exact Alpine pins next to `zlib=1.4-r0`
  and `postgresql18-client=18.7-r0`. Base digest and Python dependencies are unchanged.
- `frontend/Dockerfile` (`runtime` stage) adds the same five exact Alpine pins next to
  `musl=1.2.6-r3`, `musl-utils=1.2.6-r3` and `zlib=1.4-r0`. Base digest and frontend build are
  unchanged.
- `release/inputs.json` pins PostgreSQL version `18.6-alpine-florabase.7`, index
  `sha256:cf0e898fb54eac6aec0672007690605c81ad80556c1a04d535e88944e9cc3fc7` and linux/amd64
  manifest `sha256:979631ed79e6bbd69aaad7d976e588247b011ce0ed1eef498a22f6ee61e0e807`.
  `upstream`, `base_images` and `source_date_epoch` are unchanged.

Three independent `scripts/beta_release.py postgres-identity` builds with the pinned BuildKit
(`moby/buildkit:v0.34.2`, `--no-cache`) produced these exact digests; the second and third ran
with `--check` and printed `POSTGRES_IDENTITY_REPRODUCED`. GHCR is untouched.

Rejected: refreshing the three upstream base digests (which would replace unrelated base layers
for five Alpine package fixes), unpinning versions, or adding any exception.

## Measured result

`scripts/build-beta-candidate.py --security-dir` passed artifact-only smoke (`BETA_IMAGE_SMOKE_PASSED`)
and the pinned Trivy `0.69.3` gate (`LOCAL_BETA_CANDIDATE_PASSED`) with zero HIGH, CRITICAL and
secret findings across all three rebuilt images. An additional pinned Trivy `0.69.3` scan with
`--scanners vuln,misconfig,secret` (all severities) confirmed zero misconfigurations and zero
secrets in all three images (and zero vulnerabilities of any severity in PostgreSQL; backend has 2
non-blocking MEDIUM findings and frontend has 1 non-blocking MEDIUM finding).

| Image | Alpine | Before (CRIT / HIGH / Secrets) | After gate (CRIT / HIGH / Secrets) | After misconfigs | Pinned packages verified |
| --- | --- | --- | --- | ---: | --- |
| `postgresql` (`.6` -> `.7`) | 3.24.4 | 0 / 7 / 0 | 0 / 0 / 0 | 0 | `libssl3=3.5.10-r0`, `libcrypto3=3.5.10-r0`, `busybox=1.37.0-r32`, `busybox-binsh=1.37.0-r32`, `ssl_client=1.37.0-r32` |
| `backend` (runtime) | 3.24.3 | 0 / 7 / 0 | 0 / 0 / 0 | 0 | `libssl3=3.5.10-r0`, `libcrypto3=3.5.10-r0`, `busybox=1.37.0-r32`, `busybox-binsh=1.37.0-r32`, `ssl_client=1.37.0-r32` |
| `frontend` (runtime) | 3.24.4 | 0 / 7 / 0 | 0 / 0 / 0 | 0 | `libssl3=3.5.10-r0`, `libcrypto3=3.5.10-r0`, `busybox=1.37.0-r32`, `busybox-binsh=1.37.0-r32`, `ssl_client=1.37.0-r32` |

The local candidate path builds PostgreSQL with a different index digest (`sha256:42fb6769…`) than
the deterministic pinned `.7` identity (`sha256:cf0e898f…`), from the same Dockerfile. The local
release rehearsal (`make release-preflight-local`) exercises the deterministic pinned `.7` build
and scans against an owned local registry on the clean commit, and the hosted CI rehearsal
(`beta-release-rehearsal.yml`) runs on the PR.

## Open

The scanner vulnerability database and the Alpine 3.24 repository remain moving inputs, so a later
package withdrawal or advisory can block any SHA again. Independent review, canonical FULL on the
operator machine, the hosted rehearsal on the exact fix commit, and operator delivery are pending.

## 2026-12-05 identity re-pin (`fix/pg-identity-repin`)

On 2026-12-05, `Non-publishing Florabase release rehearsal / rehearse` (run `47511329176` on PR #246,
twice) failed because `beta_release.py postgres-identity` produced `index_digest`
`sha256:a91ddb879b29152e3881724389f7c4e77aeedb5af2a12385b92214ea72792fc8` (`platform_digest`
`sha256:91488ffc786739d834389458b4f031f7a74a09c9437e8c7b25503cfe3c739707`, config `sha256:a7bb19d0…`)
instead of the 2026-12-04 pin (`sha256:cf0e898f…` / `sha256:979631ed…`).

- **Root cause**: Four independent `--no-cache` builds with `moby/buildkit:v0.34.2` and
  `SOURCE_DATE_EPOCH=1762387200` (two in CI run `47511329176`, two locally) produced byte-identical
  digests, ruling out non-deterministic files in the layer. Diffing `/lib/apk/db/installed` against the
  unchanged `postgres:18.6-alpine` base shows only the 9 pinned packages changed (`zlib=1.4-r0`,
  `krb5-libs=1.22.3-r0`, `libxslt=1.1.43-r4`, `libxml2=2.13.9-r5`, `libssl3=3.5.10-r0`,
  `libcrypto3=3.5.10-r0`, `busybox=1.37.0-r32`, `busybox-binsh=1.37.0-r32`, `ssl_client=1.37.0-r32`),
  and all 9 `C:` checksums match the current Alpine 3.24 `APKINDEX` (upstream package republish at
  the same version; the specific republished package cannot be named because yesterday's
  `postgres-identity` layer/checksums were not preserved).
- **Re-pin (`18.6-alpine-florabase.7` kept — `status: absent` in GHCR)**:
  - Old: index `sha256:cf0e898fb54eac6aec0672007690605c81ad80556c1a04d535e88944e9cc3fc7`,
    platform `sha256:979631ed79e6bbd69aaad7d976e588247b011ce0ed1eef498a22f6ee61e0e807`.
  - New: index `sha256:a91ddb879b29152e3881724389f7c4e77aeedb5af2a12385b92214ea72792fc8`,
    platform `sha256:91488ffc786739d834389458b4f031f7a74a09c9437e8c7b25503cfe3c739707`.
  - Three independent `python3 scripts/beta_release.py postgres-identity` builds on
    `fix/pg-identity-repin` (2nd and 3rd with `--check`) all printed `POSTGRES_IDENTITY_REPRODUCED`.
- **Candidate & Trivy 0.69.3 check**: `python3 scripts/build-beta-candidate.py` passed
  (`BETA_IMAGE_SMOKE_PASSED`, `LOCAL_BETA_CANDIDATE_PASSED`) on `VulnerabilityDB.UpdatedAt:
  2026-12-05T07:03:35.145195347Z` with zero HIGH, CRITICAL, or secret findings across `postgresql`,
  `backend`, and `frontend`; no `apk` pin is superseded.

## 2026-12-07 drift note (published `.7` unchanged)

On 2026-12-07, `Non-publishing Florabase release rehearsal / rehearse` (run `47776392105` on batch
PR #251) failed because rebuilding `18.6-alpine-florabase.7` drifted again to index
`sha256:1dc27bdb…` / platform `sha256:0beb2529…` against the published pin `sha256:a91ddb87…`
(`v0.1.0-beta.12`, published 2026-12-05). Because `18.6-alpine-florabase.7` is already published in
GHCR at `sha256:a91ddb879b29152e3881724389f7c4e77aeedb5af2a12385b92214ea72792fc8`, re-pinning `.7`
is not allowed; `fix/rehearsal-published-postgres` updates rehearsal mode to copy and verify the
published GHCR image by digest instead of rebuilding it, and moves published-identity
reproducibility checks to the separate informational workflow
`.github/workflows/postgres-reproducibility.yml` (weekly + manual; rehearsal workflow unchanged).
