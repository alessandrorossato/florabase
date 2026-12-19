# v0.1.0-beta.14 publication record

Published on 2026-12-19 through the
[Protected Florabase release](https://github.com/alessandrorossato/florabase/actions/runs/50471763016)
workflow (run `50471763016`, attempt 1, succeeded). The annotated tag `v0.1.0-beta.14` (object
`39065af50863d09a6c55e40cdc3b5fe77fcb3c39`, 2026-12-19T09:38:03Z) was created on `main`
`672be8229fbad040a12486f21c989f41e86dee28` (PR #288) on the operator's instruction, and the workflow
was dispatched from that commit. Its `verify` job ran at 2026-12-19T09:38:34Z–09:38:48Z; the
`publish` job, which needs the `beta-release` environment approval, ran at
2026-12-19T09:39:34Z–09:54:02Z (approval time not recorded). Before tagging, `ci.yml`
([run `50468630782`](https://github.com/alessandrorossato/florabase/actions/runs/50468630782),
attempt 1) and the non-publishing rehearsal
([run `50468630796`](https://github.com/alessandrorossato/florabase/actions/runs/50468630796),
attempt 1) had succeeded on that exact commit.

This record was written on 2026-12-19, after publication, from the Release API, the GHCR registry
(anonymous pull-scope manifest requests), the GitHub Actions API and the GitHub attestations API.

## Release

[GitHub Release `v0.1.0-beta.14`](https://github.com/alessandrorossato/florabase/releases/tag/v0.1.0-beta.14):
prerelease, not a draft, published 2026-12-19T09:53:53Z. `compose.yaml` is taken from the release
tag in Git; its SHA-256 `29c7cd863e851d908cbbc3ed8b0dd04a3eef40a23b33368af3e2c1081f6755d7` equals
the `compose_template` field of `release-manifest.json` (unchanged since `v0.1.0-beta.12`).

| Asset | SHA-256 |
| --- | --- |
| `release-manifest.json` | `862dbad9e0eb9d7680939b6cad32541bd544d3914e7b6ae4b0feeb9e67877fda` |
| `RELEASE.md` | `d50c5afe16e817df67fa57ea2748db8df31715bdaea9c49aaee39d095f1287f2` |
| `postgresql-sbom.cdx.json` | `e1d967ea05baaed53088f63b58b4b6d274847064000fdfa512d3eec089b7967f` |
| `florabase-0.1.0-beta.14-source.tar.gz` | `e333af8e371fe01b15ae4a7e05d08168f173f5403dcf560eca9b1ef461f94388` |
| `florabase-0.1.0-beta.14.apk` | `27921f0b24d7afa4a16920ff7c2355ab9c3d445f3daa202b0789779d8942abcb` |
| `florabase-0.1.0-beta.14.apk.sha256` | `866fc94842405e5ee5d9a47d2dd040432986789f1fe6f79064d10f536cf3193d` |

The downloaded `release-manifest.json` and `.apk.sha256` files hash to the Release API asset
digests, and the `.apk.sha256` file names the APK digest above.

## Images

`release-manifest.json` (schema version 3) names version `0.1.0-beta.14`, source revision
`672be8229fbad040a12486f21c989f41e86dee28` (clean), platform `linux/amd64`, Alembic head
`20261214_0061`, and workflow run `50471763016` attempt 1. On 2026-12-19 each GHCR tag and
`:latest` resolved to the manifest's index digest, and each index's `linux/amd64` entry to the
manifest's platform digest:

| Image | Tags | Index digest | Platform digest (`linux/amd64`) |
| --- | --- | --- | --- |
| `ghcr.io/alessandrorossato/florabase-backend` | `0.1.0-beta.14`, `latest` | `sha256:60753bd25f4847c7aff3816f447b50f37c5d815c64006ac00839ea4ea87fdc0d` | `sha256:b8613a17f544cd00e8b8d916f767cf91a30742f241cf9c3bc2134818dce09148` |
| `ghcr.io/alessandrorossato/florabase-frontend` | `0.1.0-beta.14`, `latest` | `sha256:208ebdba296b6feae7de2eb1203db392a7ec762c3f0cbb386e340aa613bc43c0` | `sha256:987523067ea3e98782ca55df6d57229f8ed4a1f606d9a1ffc4d02397dc045fd1` |
| `ghcr.io/alessandrorossato/florabase-postgres` | `18.6-alpine-florabase.8`, `latest` | `sha256:9147dd524165401c8378b196bfa1bfa04cca3dbf9674443a918ee38b8fa6a08e` | `sha256:b77e8b99f468fa86934e44cf2431c8a6aff8b2b4f26c11e545fa5cfee6d31a74` |

PostgreSQL moves from `18.6-alpine-florabase.7` to `18.6-alpine-florabase.8` with this release. It
is the first publication of `.8`, re-pinned on 2026-12-19 so that it rebuilds the same on any day
([PostgreSQL image](../../security/beta-distribution-001/postgresql-image.md)). It matches the pin
in `release/inputs.json` at `672be82`, built from
`docker.io/library/postgres:18.6-alpine@sha256:123b17998ccaf47e53b502e8c6a1e79afd8f579c6f3eec83c563da026f957395`.

## Attestations

The GitHub attestations API returns one SLSA provenance v1 attestation for `release-manifest.json`
and for each of the backend, frontend and PostgreSQL index digests, naming workflow
`.github/workflows/beta-images.yml` at `refs/heads/main` of `alessandrorossato/florabase`, source
commit `672be8229fbad040a12486f21c989f41e86dee28` and run `50471763016` attempt 1. This record
reads the statements; it does not repeat the cryptographic `gh attestation verify` check, which the
operator can run as documented in
[Install Florabase — Verify the release provenance](../../operate/installation.md#verify-the-release-provenance-optional-digest-pinning)
with `sha=672be8229fbad040a12486f21c989f41e86dee28` and the digests above.

## Android APK

The automatic
[Mobile Android release APK](https://github.com/alessandrorossato/florabase/actions/runs/50473150378)
run (`50473150378`, attempt 1, 2026-12-19T09:54:04Z–2026-12-19T09:57:13Z) that followed the
protected release succeeded and attached the signed `florabase-0.1.0-beta.14.apk` and its
`.sha256` (both created 2026-12-19T09:57:07Z) to the Release. Its `versionCode` is `100314` as
computed by `scripts/mobile_version.py` for this version; the value inside the APK was not read for
this record. Obtainium installs it from this prerelease when "Include prereleases" is on.

## Known issues

None recorded. Upgrading from `v0.1.0-beta.13` applies 6 database migrations (`20261205_0055` →
`20261214_0061`) and pulls the `.8` PostgreSQL image (same PostgreSQL 18.6, no dump and restore);
follow the `v0.1.0-beta.14` upgrade notes in [CHANGELOG.md](../../../CHANGELOG.md).
`backend/alembic/release-upgrade-from.json` in `v0.1.0-beta.14` declares `0.1.0-beta.13` /
`20261205_0055`.

## Scope

This record provides remote evidence for the publication criteria of BETA-IMAGE-001 for
`v0.1.0-beta.14`. It changes no feature status. Host installation with the release
`compose.yaml`, real-data onboarding and the beta soak remain BETA-DATA-001 and
BETA-ACCEPTANCE-001.
