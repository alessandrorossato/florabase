# v0.1.0-beta.13 publication record

Published on 2026-12-07 through the
[Protected Florabase release](https://github.com/alessandrorossato/florabase/actions/runs/47882320634)
workflow (run `47882320634`, attempt 1, succeeded). The operator created the annotated tag
`v0.1.0-beta.13` (object `c10b32e7c608b023ddb3650989bfb4655e3abd91`, 2026-12-07T17:44:02Z) on
`main` `b7f497b5720577e7eb05bd6326344348dd826a68` (PR #256) and dispatched the workflow. Its
`verify` job ran at 2026-12-07T17:44:14Z–17:44:34Z; the `publish` job waited for the
`beta-release` environment approval and ran at 2026-12-07T22:35:47Z–22:50:32Z (approval time not
recorded). Before tagging, `ci.yml`
([run `47873134665`](https://github.com/alessandrorossato/florabase/actions/runs/47873134665),
attempt 2; attempt 1's `quality` job failed and its cause is not recorded) and the non-publishing
rehearsal
([run `47873134576`](https://github.com/alessandrorossato/florabase/actions/runs/47873134576)) had
succeeded on that exact commit.

This record was written on 2026-12-19, after publication, from the Release API, the GHCR registry
(anonymous pull-scope manifest requests), the GitHub Actions API and the GitHub attestations API.

## Release

[GitHub Release `v0.1.0-beta.13`](https://github.com/alessandrorossato/florabase/releases/tag/v0.1.0-beta.13):
prerelease, not a draft, published 2026-12-07T22:50:23Z. `compose.yaml` is taken from the release
tag in Git; its SHA-256 `29c7cd863e851d908cbbc3ed8b0dd04a3eef40a23b33368af3e2c1081f6755d7` equals
the `compose_template` field of `release-manifest.json` (unchanged since `v0.1.0-beta.12`).

| Asset | SHA-256 |
| --- | --- |
| `release-manifest.json` | `53f91814081c8899c4380a3fddfd3243e8073b65dcdb119e93880fcef2efe96b` |
| `RELEASE.md` | `e2beeab4a59c94110626fced8a7611e200b7423380b9adc59e61d3797f6681da` |
| `postgresql-sbom.cdx.json` | `3c3291fb7a06d83fd618b8eb68142a84081e10794030fdfd456a3a7eeedf833f` |
| `florabase-0.1.0-beta.13-source.tar.gz` | `6d3d2dce1748433aaa66dbdafb986c39c74f32f6942247dee825010764df0a8b` |
| `florabase-0.1.0-beta.13.apk` | `a331ab972d89e7db047ea08b3bfce969813ea18de60291a8938fc7870b245d9c` |
| `florabase-0.1.0-beta.13.apk.sha256` | `4645f214a43368e4ae40219c616259f2457c3587254152d2ce5ebd16a603f103` |

The downloaded `release-manifest.json` and `.apk.sha256` files hash to the Release API asset
digests, and the `.apk.sha256` file names the APK digest above.

## Images

`release-manifest.json` (schema version 3) names version `0.1.0-beta.13`, source revision
`b7f497b5720577e7eb05bd6326344348dd826a68` (clean), platform `linux/amd64`, Alembic head
`20261205_0055`, and workflow run `47882320634` attempt 1. On 2026-12-19 each GHCR tag and
`:latest` resolved to the manifest's index digest, and each index's `linux/amd64` entry to the
manifest's platform digest:

| Image | Tags | Index digest | Platform digest (`linux/amd64`) |
| --- | --- | --- | --- |
| `ghcr.io/alessandrorossato/florabase-backend` | `0.1.0-beta.13`, `latest` | `sha256:9a3f8c1d2f0af70d823bf12db7bf21209361418f7578ed2dc44d29cdc2007bc2` | `sha256:fa538f3b9f49f7f2e024342ccc0ed7cdd89c2facff55d9dc6488904065a32baa` |
| `ghcr.io/alessandrorossato/florabase-frontend` | `0.1.0-beta.13`, `latest` | `sha256:73327478975bfd0f771366c3cc1477f40df1e2d1981dee3ec04a0ca1ca6daea8` | `sha256:b0b14b028577bb3aa9fdfc8e84f47c78586fb6a44af6b2f88d7469ff395f0952` |
| `ghcr.io/alessandrorossato/florabase-postgres` | `18.6-alpine-florabase.7`, `latest` | `sha256:a91ddb879b29152e3881724389f7c4e77aeedb5af2a12385b92214ea72792fc8` | `sha256:91488ffc786739d834389458b4f031f7a74a09c9437e8c7b25503cfe3c739707` |

PostgreSQL stayed at `18.6-alpine-florabase.7`, the identity first published with
`v0.1.0-beta.12`, matching the pin in `release/inputs.json` at `b7f497b`, built from
`docker.io/library/postgres:18.6-alpine@sha256:123b17998ccaf47e53b502e8c6a1e79afd8f579c6f3eec83c563da026f957395`.

## Attestations

The GitHub attestations API returns a SLSA provenance v1 attestation for `release-manifest.json`
and for the backend and frontend index digests naming workflow `.github/workflows/beta-images.yml`
at `refs/heads/main` of `alessandrorossato/florabase`, source commit
`b7f497b5720577e7eb05bd6326344348dd826a68` and run `47882320634` attempt 1. The PostgreSQL index
digest carries both that attestation and the earlier one from the `v0.1.0-beta.12` run
`47544265376` (source commit `b5a1d7c538718b5e716adb1af7b255ec3cf53cfd`). This record reads the
statements; it does not repeat the cryptographic `gh attestation verify` check, which the operator
can run as documented in
[Install Florabase — Verify the release provenance](../../operate/installation.md#verify-the-release-provenance-optional-digest-pinning)
with `sha=b7f497b5720577e7eb05bd6326344348dd826a68` and the digests above.

## Android APK

The automatic
[Mobile Android release APK](https://github.com/alessandrorossato/florabase/actions/runs/47938319676)
run (`47938319676`, attempt 1, 2026-12-07T22:50:40Z–2026-12-07T22:53:51Z) that followed the
protected release succeeded and attached the signed `florabase-0.1.0-beta.13.apk` and its
`.sha256` (both 2026-12-07T22:53:47Z) to the Release. Its `versionCode` is `100313` as computed by
`scripts/mobile_version.py` for this version; the value inside the APK was not read for this
record. Obtainium installs it from this prerelease when "Include prereleases" is on.

## Known issues

None recorded. `backend/alembic/release-upgrade-from.json` in `v0.1.0-beta.13` declares
`0.1.0-beta.12` / `20261129_0054`, the fail-closed upgrade guard introduced with this release.
Operators who applied the `v0.1.0-beta.12` bind-mount workaround described in
[beta-12-publication.md](beta-12-publication.md) remove it before upgrading.

## Scope

This record provides remote evidence for the publication criteria of BETA-IMAGE-001 for
`v0.1.0-beta.13`. It changes no feature status. Host installation with the release
`compose.yaml`, real-data onboarding and the beta soak remain BETA-DATA-001 and
BETA-ACCEPTANCE-001.
