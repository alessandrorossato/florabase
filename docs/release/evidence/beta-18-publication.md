# v0.1.0-beta.18 publication record

Published on 2026-12-26 through the
[Protected Florabase release](https://github.com/alessandrorossato/florabase/actions/runs/51938059513)
workflow (run `51938059513`, attempt 1, succeeded). The annotated tag `v0.1.0-beta.18` (object
`3f940bc57ef897a9c7376878e583f74efe35a4f5`, 2026-12-26T10:59:50Z) was created on `main`
`667c7410e2f2214aa29f956589d9964cb416172c` (PR #339) on the operator's instruction. The repository
rule that restricts creating version tags was bypassed with the operator's own account, as GitHub
reported on the push. The `verify` job ran at 2026-12-26T10:59:57Z–11:00:11Z and, after the operator's
environment approval, `publish` at 2026-12-26T11:15:19Z–11:29:04Z.

Before the tag, both workflows had succeeded on that exact commit, each at attempt 1: `ci.yml`
([run `51935915988`](https://github.com/alessandrorossato/florabase/actions/runs/51935915988))
with `quality`, `integration`, `build` and `release-migration`, and the non-publishing rehearsal
([run `51935916029`](https://github.com/alessandrorossato/florabase/actions/runs/51935916029)).

This record was written on 2026-12-26, after publication, from the Release API, the GHCR registry
(anonymous pull-scope manifest requests), the GitHub Actions API and the GitHub attestations API.

## Release

[GitHub Release `v0.1.0-beta.18`](https://github.com/alessandrorossato/florabase/releases/tag/v0.1.0-beta.18):
prerelease, not a draft, published 2026-12-26T11:28:54Z. `compose.yaml` is taken from the release
tag in Git; its SHA-256 `29c7cd863e851d908cbbc3ed8b0dd04a3eef40a23b33368af3e2c1081f6755d7` equals
the `compose_template` field of `release-manifest.json` (unchanged since `v0.1.0-beta.12`).

| Asset | SHA-256 |
| --- | --- |
| `release-manifest.json` | `e36724e7e296f1da8bbd505e30799b1dc12953f3a2043bfd3209a16605aed9da` |
| `RELEASE.md` | `84635d004377b2955818db73e2de9e7173074570fa185edc7d013f18a9e90e07` |
| `postgresql-sbom.cdx.json` | `4467e4ed5053efbb7337066828844476b3b7c5e8106ce9eb91b17f782f21b586` |
| `florabase-0.1.0-beta.18-source.tar.gz` | `eba38fb8c614bbb592624b6df02001f06ce97d6a53dc04b443b2fbae455454d8` |
| `florabase-0.1.0-beta.18.apk` | `e4f4d2b089550e3e675749df39080076848305907445cb648ec97a3e1be84166` |
| `florabase-0.1.0-beta.18.apk.sha256` | `273d01e25d3db41d008364f5b8395ee153065fbc9d99346e63d44cf2b1453f39` |

After publication the operator's account replaced the generated Release description with a readable one; the
assets did not change.

The downloaded `release-manifest.json` and `.apk.sha256` files hash to the Release API asset
digests, and the `.apk.sha256` file names the APK digest above.

## Images

`release-manifest.json` (schema version 3) names version `0.1.0-beta.18`, source revision
`667c7410e2f2214aa29f956589d9964cb416172c` (clean), platform `linux/amd64` and Alembic head
`20261224_0066`. On 2026-12-26 each GHCR tag and `:latest` resolved to the manifest's index digest,
and each index's `linux/amd64` entry to the manifest's platform digest:

| Image | Tags | Index digest | Platform digest (`linux/amd64`) |
| --- | --- | --- | --- |
| `ghcr.io/alessandrorossato/florabase-backend` | `0.1.0-beta.18`, `latest` | `sha256:ec47141a191e713aada064850cfa54915d83f4405d4876e79eb40aaf96c4ae87` | `sha256:2466b676ddc7c717419f1739311fdd2651b1ee3eda1fb8c692aab266b7527c33` |
| `ghcr.io/alessandrorossato/florabase-frontend` | `0.1.0-beta.18`, `latest` | `sha256:2fa7e2aa3a3ee68d207cbeed6bb9b26d1b402a3e6d769b1933fbe7da885239b2` | `sha256:27ac499923226089e187c529eb191bbfb04075854f8ae9198a427f35833a6694` |
| `ghcr.io/alessandrorossato/florabase-postgres` | `19.0-alpine3.25-florabase.1`, `latest` | `sha256:eb10d824ea196683c17b6c6771d1a270ca57183d2ec8d905c41f01515a8a1b1f` | `sha256:173e8e2398c4c2416902f6ca498766f14245d79063787d61312f7d0c30aebda6` |

The PostgreSQL image is new: it runs PostgreSQL 19.0 and carries the PostgreSQL 18.7 programs that convert an
existing `v0.1.0-beta.17` database on the first start.

## Attestations

The GitHub attestations API returns one SLSA provenance v1 attestation for `release-manifest.json`
and for each of the backend, frontend and PostgreSQL index digests, naming workflow
`.github/workflows/beta-images.yml` at `refs/heads/main` of `alessandrorossato/florabase`, source
commit `667c7410e2f2214aa29f956589d9964cb416172c` and run `51938059513` attempt 1. This record
reads the statements; it does not repeat the cryptographic `gh attestation verify` check, which the
operator can run as documented in
[Install Florabase — Verify the release provenance](../../operate/installation.md#verify-the-release-provenance-optional-digest-pinning)
with `sha=667c7410e2f2214aa29f956589d9964cb416172c` and the digests above.

## Android APK

The run that followed the publication
([run `51941257542`](https://github.com/alessandrorossato/florabase/actions/runs/51941257542),
attempt 1, 2026-12-26T11:29:07Z–11:31:53Z) succeeded and attached the signed
`florabase-0.1.0-beta.18.apk` and its `.sha256` (both created 2026-12-26T11:31:48Z) to the Release.
Its `versionCode` is `100318` as computed by `scripts/mobile_version.py` for this version; the value
inside the APK was not read for this record.

## Published images check

On 2026-12-26 a disposable `v0.1.0-beta.17` installation with a copy of the DEV data was started with the three
published `:latest` images. `db` converted PostgreSQL 18 to 19 through step 9 of 9, every container became
healthy, and the contents of every table were identical before and after.

## Known issues

None recorded in the product. There is no database migration after `v0.1.0-beta.17`: Alembic stays at
`20261224_0066`. The first start converts the database to PostgreSQL 19 and keeps the PostgreSQL 18 folder.
Versions older than `v0.1.0-beta.17` are refused and must install it first
([installation guide](../../operate/installation.md#postgresql-18-to-19-automatic-conversion)).
`backend/alembic/release-upgrade-from.json` in `v0.1.0-beta.18` declares `0.1.0-beta.17` / `20261224_0066`.

## Scope

This record provides remote evidence for the publication criteria of BETA-IMAGE-001 for
`v0.1.0-beta.18`. It changes no feature status. The upgrade of a real NAS and a real phone was not
verified for this record. Host installation with the release `compose.yaml`, real-data onboarding and
the beta soak remain BETA-DATA-001 and BETA-ACCEPTANCE-001.
