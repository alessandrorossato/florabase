# v0.1.0-beta.17 publication record

Published on 2026-12-25 through the
[Protected Florabase release](https://github.com/alessandrorossato/florabase/actions/runs/51777657830)
workflow (run `51777657830`, attempt 1, succeeded). The annotated tag `v0.1.0-beta.17` (object
`910435e7df8346281e2ac396f8b03482f73c9c47`, 2026-12-25T11:26:18Z) was created on `main`
`bc2769287131ccb32ab5fe712c5c3669d8a01d38` (PR #327) on the operator's instruction. The repository
rule that restricts creating version tags was bypassed with the operator's own account, as GitHub
reported on the push. The `verify` job ran at 2026-12-25T11:26:26Z–11:26:41Z and, after the operator's
environment approval, `publish` at 2026-12-25T11:37:39Z–11:50:00Z.

Before the tag, both workflows had succeeded on that exact commit, each at attempt 1: `ci.yml`
([run `51775441681`](https://github.com/alessandrorossato/florabase/actions/runs/51775441681))
with `quality`, `integration`, `build` and `release-migration`, and the non-publishing rehearsal
([run `51775441892`](https://github.com/alessandrorossato/florabase/actions/runs/51775441892)).

This record was written on 2026-12-25, after publication, from the Release API, the GHCR registry
(anonymous pull-scope manifest requests), the GitHub Actions API and the GitHub attestations API.

## Release

[GitHub Release `v0.1.0-beta.17`](https://github.com/alessandrorossato/florabase/releases/tag/v0.1.0-beta.17):
prerelease, not a draft, published 2026-12-25T11:49:52Z. `compose.yaml` is taken from the release
tag in Git; its SHA-256 `29c7cd863e851d908cbbc3ed8b0dd04a3eef40a23b33368af3e2c1081f6755d7` equals
the `compose_template` field of `release-manifest.json` (unchanged since `v0.1.0-beta.12`).

| Asset | SHA-256 |
| --- | --- |
| `release-manifest.json` | `9e7f96f9785310939024e403a78b70df676adc3415f93140eeb9f600aad43d50` |
| `RELEASE.md` | `7ab4d4181abd3ba9f0577e33fbaaed8e8855a3a2a996ce1b1cdbcf10aa7828c7` |
| `postgresql-sbom.cdx.json` | `8cd009743044aa882f5a9b760ff330329afd19c1757e5716189b848e87f68d3c` |
| `florabase-0.1.0-beta.17-source.tar.gz` | `8e3a5a9a6fec1095032a14dfb7b9b056305c0e6918f516df3f10be3a62fa344f` |
| `florabase-0.1.0-beta.17.apk` | `859aa44de2391d170d295c5a9519ee7f6617e045ac9955feeb31ee5559051865` |
| `florabase-0.1.0-beta.17.apk.sha256` | `e57c685cc6ff76672e0fe4121b06fb603571b40f9bec20c2c61a62b755b83771` |

The downloaded `release-manifest.json` and `.apk.sha256` files hash to the Release API asset
digests, and the `.apk.sha256` file names the APK digest above.

## Images

`release-manifest.json` (schema version 3) names version `0.1.0-beta.17`, source revision
`bc2769287131ccb32ab5fe712c5c3669d8a01d38` (clean), platform `linux/amd64` and Alembic head
`20261224_0066`. On 2026-12-25 each GHCR tag and `:latest` resolved to the manifest's index digest,
and each index's `linux/amd64` entry to the manifest's platform digest:

| Image | Tags | Index digest | Platform digest (`linux/amd64`) |
| --- | --- | --- | --- |
| `ghcr.io/alessandrorossato/florabase-backend` | `0.1.0-beta.17`, `latest` | `sha256:410c02bc005f703b7fc7360bde2a40d84371111b8cb50a7ef10e7ab67decba63` | `sha256:2a9142e9c82f5d680f6a9d21d11950c6197c439d846c75b328a5bb3a085936b2` |
| `ghcr.io/alessandrorossato/florabase-frontend` | `0.1.0-beta.17`, `latest` | `sha256:fb3d7d433165bc2a8b91bd56a43af71834f29b8684b4e34e4550cb0279a1e102` | `sha256:e65d30cd4f35b483b95a643bc5685600ea472eab8955cf0db2870da19ac2415b` |
| `ghcr.io/alessandrorossato/florabase-postgres` | `18.7-alpine3.24-florabase.10`, `latest` | `sha256:901cebc81916a9efce06b71f6d06844cd5a7e087095c1e5ac5331e8ab56f6b8c` | `sha256:e2dbf6d5ef7354e67a14370a4bd0a6066ba41e9d75e61895e0cee8d81c966379` |

The PostgreSQL image is the one published with `v0.1.0-beta.16`, unchanged.

## Attestations

The GitHub attestations API returns one SLSA provenance v1 attestation for `release-manifest.json`
and for each of the backend and frontend index digests, naming workflow
`.github/workflows/beta-images.yml` at `refs/heads/main` of `alessandrorossato/florabase`, source
commit `bc2769287131ccb32ab5fe712c5c3669d8a01d38` and run `51777657830` attempt 1. The PostgreSQL
index digest has two: that one, and the one of run `51591405040` for `v0.1.0-beta.16`. This record
reads the statements; it does not repeat the cryptographic `gh attestation verify` check, which the
operator can run as documented in
[Install Florabase — Verify the release provenance](../../operate/installation.md#verify-the-release-provenance-optional-digest-pinning)
with `sha=bc2769287131ccb32ab5fe712c5c3669d8a01d38` and the digests above.

## Android APK

The run that followed the publication
([run `51780469526`](https://github.com/alessandrorossato/florabase/actions/runs/51780469526),
attempt 1, 2026-12-25T11:50:02Z–11:52:40Z) succeeded and attached the signed
`florabase-0.1.0-beta.17.apk` and its `.sha256` (both created 2026-12-25T11:52:36Z) to the Release.
Its `versionCode` is `100317` as computed by `scripts/mobile_version.py` for this version; the value
inside the APK was not read for this record.

## Known issues

None recorded in the product. Upgrading from `v0.1.0-beta.16` applies the three migrations
`20261224_0064` to `20261224_0066`, and the first start writes the automatic pre-upgrade dump of the
database. `backend/alembic/release-upgrade-from.json` in `v0.1.0-beta.17` declares `0.1.0-beta.16` /
`20261220_0063`.

## Scope

This record provides remote evidence for the publication criteria of BETA-IMAGE-001 for
`v0.1.0-beta.17`. It changes no feature status. The upgrade of a real NAS and a real phone was not
verified for this record. Host installation with the release `compose.yaml`, real-data onboarding and
the beta soak remain BETA-DATA-001 and BETA-ACCEPTANCE-001.
