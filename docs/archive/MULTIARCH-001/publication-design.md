# Multi-architecture publication design (`MULTIARCH-001`)

> Status: historical design (Part 2 of `MULTIARCH-001`), implemented with changes by `MULTIARCH-002`. The current
> procedure is in the [publication preflight](../../security/beta-distribution-001/release-publication-preflight.md#two-platforms-one-release).

## 1. File-by-file changes for multi-arch publication

| File | Current `linux/amd64` restriction | Required change |
| --- | --- | --- |
| `release/inputs.json` | `platforms: ["linux/amd64"]`; `postgresql` and `postgresql.upstream` store one `platform` and one `platform_digest`. | Set `platforms: ["linux/amd64", "linux/arm64"]`. Replace single `platform` + `platform_digest` on `postgresql` and `postgresql.upstream` with a `platforms` map keyed by `linux/amd64` and `linux/arm64`, each holding its `platform_digest`; keep `index_digest` as the single joined OCI index digest. |
| `release/platform.json` | `candidate_platform: "linux/amd64"` (schema 1). | Bump `schema` to `2` and replace `candidate_platform` with `candidate_platforms: ["linux/amd64", "linux/arm64"]`. Keep `deployment_acceptance` per-host and separate from publication. |
| `release/manifest.schema.json` | `schema_version: const 3`; five `const` constraints pin `linux/amd64` (`platforms`, `postgresql.platform`, `postgresql.upstream.platform`, `images.backend.platform`, `images.frontend.platform`). | Bump `schema_version` to `4`. Change top-level `platforms` to an ordered array of supported platforms (`enum: ["linux/amd64", "linux/arm64"]`, `uniqueItems: true`, `minItems: 1`). Replace single `platform`/`platform_digest` on `postgresql`, `postgresql.upstream`, `images.backend`, and `images.frontend` with a `platforms` map (`linux/amd64`, `linux/arm64` -> `{platform_digest}`) alongside the joined `index_digest` and `reference`. |
| `scripts/beta_release.py` | Hardcodes `"linux/amd64"` in `check_platform`, `inputs`, `build_postgres_image`, `build_application_image`, `registry_record`, `validate_manifest`, `manifest`, and PostgreSQL reproducibility checks. | Accept a list of target platforms from `release/inputs.json`. Build each platform natively (single-arch manifest pushed by digest), then assemble one OCI image index per image (`backend`, `frontend`, `postgres`) with `docker buildx imagetools create` using deterministic platform order (`linux/amd64`, `linux/arm64`). Update `registry_record`, `validate_manifest`, `scan_images`, and `software_bill_of_materials` to iterate every platform digest in the index. |
| `scripts/publish-beta-images.py` & `.github/workflows/beta-images.yml` | Single `ubuntu-24.04` `publish` job builds, scans, smokes, promotes, and attests `amd64` only. | Split the protected workflow into: (1) `verify` (unchanged); (2) parallel native build+scan+smoke jobs on `ubuntu-24.04` (`linux/amd64`) and `ubuntu-24.04-arm` (`linux/arm64`, free for public repos per [GitHub-hosted runners reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)), each pushing an untagged per-platform candidate digest, running Trivy (`--platform`) and Syft SBOM on that exact platform digest, and executing native registry-pull smoke; (3) a `join-and-promote` job (`environment: beta-release`) that creates the joined OCI index for `postgres`, `backend`, and `frontend`, promotes version and `:latest` tags atomically, attests both each platform digest and the joined index digest (plus `release-manifest.json`), and publishes the GitHub Release. |
| `scripts/build-beta-candidate.py` | Hardcodes `--platform linux/amd64`. | Default to the host's native platform (refusing emulation), so local candidate builds work natively on either `amd64` or `arm64` workstations. |
| `scripts/smoke-beta-images.py` | Refuses anything other than `linux/amd64` and checks one `platform_digest`. | Accept `--platform` (must still equal native `docker version` `Server.Os/Server.Arch`; emulation remains refused), pull `reference` for that platform, verify `manifest[...]["platforms"][native]["platform_digest"]`, and run the existing disposable smoke suite. |
| `scripts/local-buildx.py` | Pins only `buildx-v0.38.1.linux-amd64` (URL, SHA-256, size). | Add a per-arch pin table (`linux/amd64` and `linux/arm64`) with verified SHA-256 and byte size from `docker/buildx` `checksums.txt`, selected from `platform.machine()`. |
| `scripts/test-beta-images.py` | Asserts `schema_version == 3`, single `linux/amd64` platform, and single-job workflow structure. | Update manifest v4 fixtures, multi-platform index assembly/verification tests, per-platform Trivy/SBOM/smoke tests, and multi-job workflow policy assertions. |

**Trivy, SBOM, smoke, and attestation per platform:** Scanning or generating an SBOM only for the
default index entry would silently miss architecture-specific binaries or Alpine rebuilds. Each
native runner scans its own platform digest (`trivy image --platform <arch>`), extracts an SBOM per
platform (`*-<arch>.spdx.json`), runs native registry-pull smoke, and records both the per-platform
digest and the joined index digest for `actions/attest-build-provenance`.

## 2. Handling Alpine `apk` version skew without blocking an `amd64` security release

Alpine builders occasionally publish a security rebuild on `x86_64` hours before `aarch64` (or vice
versa). Because Florabase pins exact `pkg=ver-rN` versions in `postgres/Dockerfile`,
`backend/Dockerfile`, and `frontend/Dockerfile` (all on Alpine `v3.24`; all 13 unique pins matched
identically on `x86_64` and `aarch64` on 2026-12-23):

1. **Normal path:** Wait for both `x86_64` and `aarch64` `APKINDEX.tar.gz` to carry the same fixed
   version before cutting a regular release. The weekly/PR `arm64-images.yml` check detects skew
   early.
2. **Urgent `amd64` security release path:** Do **not** loosen `apk` pins or build `arm64` with an
   unfixed vulnerable package. Instead, support an explicit, audited `platforms` override in
   `release/inputs.json` (temporarily `["linux/amd64"]`) for an emergency security tag, or allow
   per-architecture `ARG` pins only when both architectures carry a fixed version (different `-rN`
   rebuild suffix for the same upstream CVE fix). If an emergency release ships `amd64`-only, its
   `release-manifest.json` explicitly lists `platforms: ["linux/amd64"]`, and a follow-up patch
   re-enables `linux/arm64` once Alpine `aarch64` catches up.

## 3. Real `arm64` host certification (Raspberry Pi 2 GB vs 4 GB)

CI on `ubuntu-24.04-arm` (4 vCPU, 16 GB RAM, 14 GB SSD) proves native `arm64` build and functional
correctness, but **not** host deployment certification (`BETA-RUNTIME-001` / `deployment_acceptance`
in `release/platform.json`). Certifying a real `arm64` host requires running the published
`compose.yaml` bundle on target hardware and measuring:

- **Memory headroom:** PostgreSQL 18 + FastAPI/uvicorn + Argon2id password hashing + Pillow
  thumbnail decoding + nginx, plus background WFO/WCVP SQLite index import if
  `FLORABASE_REFERENCES_SETUP=auto`.
  - **2 GB RAM (e.g., Raspberry Pi 4 2 GB / Pi 5 2 GB):** Tight. Idle footprint of the three
    containers fits comfortably (~150–250 MiB), but concurrent large photo uploads (Pillow),
    Argon2id sign-ins, and `FLORABASE_REFERENCES_SETUP=auto` can spike memory and trigger OOM or
    heavy SD-card swap thrashing. Certification on 2 GB requires testing peak upload + reference
    setup, setting explicit `mem_limit` / `shm_size` guidance or recommending
    `FLORABASE_REFERENCES_SETUP=off` and swap/zram, or explicitly declaring **4 GB minimum** for
    supported operation.
  - **4 GB RAM (e.g., Raspberry Pi 4/5 4 GB, ARM VPS):** Comfortable headroom for PostgreSQL shared
    buffers, Pillow, Argon2id, and WFO/WCVP reference setup without swap pressure.
- **Storage & durability:** Verify bind-mount permissions (`70:70` / `10001:10001`), SD-card/USB-SSD
  `fsync` latency during PostgreSQL initdb and `pg_dump` pre-upgrade backups, power-loss/restart
  recovery, and HTTPS reverse-proxy headers.
- **Docker/Compose versions:** Record exact `docker --version`, `docker compose version`, kernel,
  and OS in `release/platform.json` under `deployment_acceptance.candidate_hosts`.

## 4. Compatibility for existing `linux/amd64` installations

- **`:latest` and version tags:** Replacing a single-arch OCI index with a multi-arch OCI index
  (`application/vnd.oci.image.index.v1+json`) is transparent to every Docker Engine and Compose
  client. Existing `linux/amd64` hosts pulling `:latest` or `:1.1.0` automatically resolve the
  `linux/amd64` manifest inside the index with zero configuration change.
- **Immutable digest pins:** Previously published `amd64`-only index digests and platform digests
  remain immutable in GHCR and are never overwritten. New releases publish a new multi-arch index
  digest plus explicit per-platform digests in `release-manifest.json`, so operators pinned by
  digest can keep their existing pin or upgrade intentionally to either the multi-arch index digest
  or the `linux/amd64` platform digest.

## 5. Implementation plan and recommendation

| Step | Scope | Size | Risk |
| --- | --- | --- | --- |
| 1 | Update `release/manifest.schema.json` (v4), `release/inputs.json`, `release/platform.json` (v2), and `scripts/local-buildx.py` (arm64 pin). | Small | Low |
| 2 | Update `scripts/beta_release.py`, `scripts/build-beta-candidate.py`, `scripts/smoke-beta-images.py`, and `scripts/test-beta-images.py` for per-platform builds, index join, Trivy/SBOM/smoke per arch. | Medium | Medium (touches core release logic) |
| 3 | Split `.github/workflows/beta-images.yml` into `verify` -> native `amd64` + `arm64` jobs -> `join-and-promote` + per-platform attestations; rehearse end-to-end on `beta-release-rehearsal.yml`. | Medium | High (protected publication workflow & GHCR promotion) |
| 4 | Run real-host `arm64` deployment acceptance (4 GB and 2 GB memory tests) and update `docs/operate/installation.md` and `compose.yaml` header. | Small | Low |

**Recommendation: ship multi-arch publication in `1.1` (post-1.0), not before `1.0`.**
The `1.0` release candidate is imminent, and changing `manifest.schema.json`, `beta_release.py`,
`publish-beta-images.py`, and the protected `beta-images.yml` workflow introduces high release-day
risk for zero benefit to the existing `amd64` baseline. Meanwhile, Part 1's informational
`.github/workflows/arm64-images.yml` workflow on `ubuntu-24.04-arm` already guards every Dockerfile
and dependency change against `arm64` regressions at zero runner cost, making `1.1` publication a
clean, low-surprise follow-up.
