# v0.1.0-beta.16 publication record

Published on 2026-12-24 through the
[Protected Florabase release](https://github.com/alessandrorossato/florabase/actions/runs/51591405040)
workflow (run `51591405040`, attempt 1, succeeded). The annotated tag `v0.1.0-beta.16` (object
`6749a46e2eda151e18f6e58ab1bccefdf0a555fc`, 2026-12-24T12:51:56Z) was created on `main`
`e3402c647c704a4bd84cf95ebaafd76bc63884aa` (PR #321) on the operator's instruction. The `verify` job
ran at 2026-12-24T13:07:45Z–13:08:00Z and, after the operator's environment approval, `publish` at
2026-12-24T13:14:03Z–13:30:01Z.

The tag was created too early. Attempt 1 of `ci.yml`
([run `51585008859`](https://github.com/alessandrorossato/florabase/actions/runs/51585008859)) had
failed in `quality` on one frontend test out of 2,335 (`src/cache/readCache.test.ts`, "still answers a
successful read when storage is full"), and the tag and a first dispatch followed before that result
was read. The first dispatch
([run `51588870081`](https://github.com/alessandrorossato/florabase/actions/runs/51588870081)) was
refused by `verify` because CI had not succeeded on that commit; `publish` was skipped and nothing
was built. The failure is attributed to a race in the test: the save that runs when the browser is
idle can finish after the simulated full storage has been removed. Only the failed job was rerun, on
the same commit, and attempt 2 succeeded before the second dispatch. The non-publishing rehearsal
([run `51585008896`](https://github.com/alessandrorossato/florabase/actions/runs/51585008896),
attempt 1) had succeeded on that exact commit.

This record was written on 2026-12-24, after publication, from the Release API, the GHCR registry
(anonymous pull-scope manifest requests), the GitHub Actions API and the GitHub attestations API.

## Release

[GitHub Release `v0.1.0-beta.16`](https://github.com/alessandrorossato/florabase/releases/tag/v0.1.0-beta.16):
prerelease, not a draft, published 2026-12-24T13:29:51Z. `compose.yaml` is taken from the release
tag in Git; its SHA-256 `29c7cd863e851d908cbbc3ed8b0dd04a3eef40a23b33368af3e2c1081f6755d7` equals
the `compose_template` field of `release-manifest.json` (unchanged since `v0.1.0-beta.12`).

| Asset | SHA-256 |
| --- | --- |
| `release-manifest.json` | `f9e823fc9853e3337f82986134182969273cc236a5a0c68a771f2dcba017521c` |
| `RELEASE.md` | `6d39c27700ca4e3cacc2498f5c5eed9df2c6f0fdfff60cab7550eb219bc6e0b0` |
| `postgresql-sbom.cdx.json` | `6e13cef6af53e906e2e137594e711f087c96bb494b420038991a753ed17baaa6` |
| `florabase-0.1.0-beta.16-source.tar.gz` | `b2ad82ae8fa35781216432ba8edab0feac33f0fe3b8cf8ad5ef0a7031118934f` |
| `florabase-0.1.0-beta.16.apk` | `489c658eec3ad4c6285adaa7ec4396018cbf9391cf345c62928b832ae77e4228` |
| `florabase-0.1.0-beta.16.apk.sha256` | `9c3b05b1d0200dd89e227dbfbde6235ef3506aa36fa20b452d977a522de3d43a` |

The downloaded `release-manifest.json` and `.apk.sha256` files hash to the Release API asset
digests, and the `.apk.sha256` file names the APK digest above.

## Images

`release-manifest.json` (schema version 3) names version `0.1.0-beta.16`, source revision
`e3402c647c704a4bd84cf95ebaafd76bc63884aa` (clean), platform `linux/amd64` and Alembic head
`20261220_0063`. On 2026-12-24 each GHCR tag and `:latest` resolved to the manifest's index digest,
and each index's `linux/amd64` entry to the manifest's platform digest:

| Image | Tags | Index digest | Platform digest (`linux/amd64`) |
| --- | --- | --- | --- |
| `ghcr.io/alessandrorossato/florabase-backend` | `0.1.0-beta.16`, `latest` | `sha256:fdc8df9771f1906a39e44607d73b6f86ae9dc7613fc37693e544ac2647480454` | `sha256:3d1759277a3e89d189788a9c75632aeb1a3e5de04954a53810d234300105c3f6` |
| `ghcr.io/alessandrorossato/florabase-frontend` | `0.1.0-beta.16`, `latest` | `sha256:0ac7c27aca2392b754e7bcb178257217d0cf1db5b03af54cd707e5457fec5818` | `sha256:10b2e51e5a63b5177229fa5a45a77a6573247ce3825bd3a6fcd2b52e4edd382d` |
| `ghcr.io/alessandrorossato/florabase-postgres` | `18.7-alpine3.24-florabase.10`, `latest` | `sha256:901cebc81916a9efce06b71f6d06844cd5a7e087095c1e5ac5331e8ab56f6b8c` | `sha256:e2dbf6d5ef7354e67a14370a4bd0a6066ba41e9d75e61895e0cee8d81c966379` |

PostgreSQL moves from `18.6-alpine-florabase.9` to `18.7-alpine3.24-florabase.10` with this release
(PostgreSQL 18.6 to 18.7; see the `v0.1.0-beta.16` notes in [CHANGELOG.md](../../../CHANGELOG.md)).
It is built from
`docker.io/library/postgres:18.7-alpine3.24@sha256:35e905948140421ac0f2eb620a4c387d3d9de12d20e6654f14917dbd2851e0df`,
as named in the manifest.

## Attestations

The GitHub attestations API returns one SLSA provenance v1 attestation for `release-manifest.json`
and for each of the backend, frontend and PostgreSQL index digests, naming workflow
`.github/workflows/beta-images.yml` at `refs/heads/main` of `alessandrorossato/florabase`, source
commit `e3402c647c704a4bd84cf95ebaafd76bc63884aa` and run `51591405040` attempt 1. This record
reads the statements; it does not repeat the cryptographic `gh attestation verify` check, which the
operator can run as documented in
[Install Florabase — Verify the release provenance](../../operate/installation.md#verify-the-release-provenance-optional-digest-pinning)
with `sha=e3402c647c704a4bd84cf95ebaafd76bc63884aa` and the digests above.

## Android APK

The run triggered by the refused first dispatch
([run `51588927971`](https://github.com/alessandrorossato/florabase/actions/runs/51588927971)) was
skipped. The run that followed the publication
([run `51595061972`](https://github.com/alessandrorossato/florabase/actions/runs/51595061972),
attempt 1, 2026-12-24T13:30:04Z–13:33:08Z) succeeded and attached the signed
`florabase-0.1.0-beta.16.apk` and its `.sha256` (both created 2026-12-24T13:32:52Z) to the Release.
Its `versionCode` is `100316` as computed by `scripts/mobile_version.py` for this version; the value
inside the APK was not read for this record.

## Known issues

None recorded in the product. Upgrading from `v0.1.0-beta.15` applies no database migration, so the
start does not create the automatic pre-upgrade dump: take a paired backup of database and photos
first, as the `v0.1.0-beta.16` upgrade notes in [CHANGELOG.md](../../../CHANGELOG.md) say.
`backend/alembic/release-upgrade-from.json` in `v0.1.0-beta.16` declares `0.1.0-beta.15` /
`20261220_0063`. The test race described above is still open.

## Scope

This record provides remote evidence for the publication criteria of BETA-IMAGE-001 for
`v0.1.0-beta.16`. It changes no feature status. The upgrade of a real NAS and a real phone was not
verified for this record. Host installation with the release `compose.yaml`, real-data onboarding and
the beta soak remain BETA-DATA-001 and BETA-ACCEPTANCE-001.
