# v0.1.0-beta.11 publication record

Published on 2026-11-28 through the
[Protected Florabase release](https://github.com/alessandrorossato/florabase/actions/runs/46136213400)
workflow (run `46136213400`, attempt 2, succeeded). The operator created the annotated tag
`v0.1.0-beta.11` (object `f37b45319acf71d9e1ca049b265c7586b1b3b2be`, 2026-11-28T10:39:29Z) on
`main` `524da27641adb9b7d9223f5117b645125033fd60` (PR #236) and dispatched the workflow. Before
tagging, `ci.yml`
([run `46134146118`](https://github.com/alessandrorossato/florabase/actions/runs/46134146118)) and
the non-publishing rehearsal
([run `46134146078`](https://github.com/alessandrorossato/florabase/actions/runs/46134146078)) had
succeeded on that exact commit.

This record was written on 2026-12-05, after publication, from the Release API, the GHCR registry
and the GitHub attestations API.

## Release

[GitHub Release `v0.1.0-beta.11`](https://github.com/alessandrorossato/florabase/releases/tag/v0.1.0-beta.11):
prerelease, not a draft, published 2026-11-28T10:54:23Z. The Release API reports
`immutable: false`, as for earlier betas. `compose.yaml` is taken from the release tag in Git; its
SHA-256 `29c7cd863e851d908cbbc3ed8b0dd04a3eef40a23b33368af3e2c1081f6755d7` equals the
`compose_template` field of `release-manifest.json`.

| Asset | SHA-256 |
| --- | --- |
| `release-manifest.json` | `d5b3a2a105c67ee62ccf1324d6aaae57b2e0036a7a5c05c89c5d5bb4dbf3a43e` |
| `RELEASE.md` | `0d304aa7fce7c1f8d59497958e723815419ad9f232368374211a0451f493e368` |
| `postgresql-sbom.cdx.json` | `c56be13ab1a65477c32f0d64362ba9754f002a4b8c561ddf851002e27bf0d503` |
| `florabase-0.1.0-beta.11-source.tar.gz` | `1f01fa3df7e32fcf864946db2ab1beb00e24e95bd41833ea65f595420e2e734f` |
| `florabase-0.1.0-beta.11.apk` | `3f1226f5ce27be0647094ed5e99b79cfec33fb7ba822de7d1b4926c78f16a0e7` |
| `florabase-0.1.0-beta.11.apk.sha256` | `8c468d6fa198a79823f30d2b67fd67bd5a703a75868a8651a69ed06ffd5c36c6` |

The downloaded `release-manifest.json`, `RELEASE.md` and `.apk.sha256` files hash to the Release
API asset digests, and the `.apk.sha256` file names the APK digest above.

## Images

`release-manifest.json` (schema version 3) names version `0.1.0-beta.11`, source revision
`524da27641adb9b7d9223f5117b645125033fd60` (clean), platform `linux/amd64`, Alembic head
`20261125_0050`, and workflow run `46136213400` attempt 2. On 2026-12-05 each GHCR tag and
`:latest` resolved to the manifest's index digest:

| Image | Tags | Index digest | Platform digest (`linux/amd64`) |
| --- | --- | --- | --- |
| `ghcr.io/alessandrorossato/florabase-backend` | `0.1.0-beta.11`, `latest` | `sha256:f0a25f58ed65ea6889782a69c24790c32fd2f11afb3b2e1a69039c701d86f09d` | `sha256:587142ec9b636d1175a4a7c5959a581b4735a9ca358e75cb8d1ae103032a0f24` |
| `ghcr.io/alessandrorossato/florabase-frontend` | `0.1.0-beta.11`, `latest` | `sha256:cd4e78012adc7a816ef66e849a011084aad0c11c1cc65109fd81bc565f0ffd16` | `sha256:7319206771d5f008a8f7e866e26097b776c4305b5c2251dfa0aa59f98511ee88` |
| `ghcr.io/alessandrorossato/florabase-postgres` | `18.6-alpine-florabase.6`, `latest` | `sha256:fa3d79573aca9e4558876fd82337d6892ebaa8ce3219444c793f481ddf88de9b` | `sha256:b61292b44712e5d8c695486d62c17cf58af99939535721d7be9e710fc65f1a3d` |

The PostgreSQL index is unchanged from `v0.1.0-beta.10` and equals the `18.6-alpine-florabase.6`
pin in `release/inputs.json` at `524da27`, built from
`docker.io/library/postgres:18.6-alpine@sha256:123b17998ccaf47e53b502e8c6a1e79afd8f579c6f3eec83c563da026f957395`.

## Attestations

The GitHub attestations API returns a SLSA provenance v1 attestation for `release-manifest.json`
and for each of the three image index digests naming workflow `.github/workflows/beta-images.yml`
at `refs/heads/main` of `alessandrorossato/florabase` and source commit
`524da27641adb9b7d9223f5117b645125033fd60` (the unchanged `18.6-alpine-florabase.6` PostgreSQL
digest also retains its prior `v0.1.0-beta.10` attestation at
`4111ed8eed08e5d4286e84d4bbdc5b0634239bb2`). This record reads the statements; it does not repeat
the cryptographic `gh attestation verify` check, which the operator can run as documented in
[Install Florabase — Verify the release provenance](../../operate/installation.md#verify-the-release-provenance-optional-digest-pinning)
with `sha=524da27641adb9b7d9223f5117b645125033fd60` and the digests above.

## Android APK

The automatic
[Mobile Android release APK](https://github.com/alessandrorossato/florabase/actions/runs/46137367609)
run (`46137367609`, attempt 1, 2026-11-28T10:54:36Z–2026-11-28T10:57:26Z) that followed the
protected release succeeded and attached the signed `florabase-0.1.0-beta.11.apk` (`versionCode`
`100311`, 2026-11-28T10:57:23Z) and its `.sha256` (2026-11-28T10:57:22Z) to the Release. Obtainium
installs it from this prerelease when "Include prereleases" is on.

## Scope

This record provides remote evidence for the publication criteria of BETA-IMAGE-001 for
`v0.1.0-beta.11`. It changes no feature status. Host installation with the release
`compose.yaml`, real-data onboarding and the beta soak remain BETA-DATA-001 and
BETA-ACCEPTANCE-001.
