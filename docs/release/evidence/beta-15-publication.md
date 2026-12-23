# v0.1.0-beta.15 publication record

Published on 2026-12-22 through the
[Protected Florabase release](https://github.com/alessandrorossato/florabase/actions/runs/51168573388)
workflow (run `51168573388`, attempt 2, succeeded). The annotated tag `v0.1.0-beta.15` (object
`c110cdebcfd97dd354d9e3a7b42e4bd669b864ae`, 2026-12-22T21:00:19Z) was created on `main`
`283a0f33a2ecd9ee517082ff9d24c548e5029d7e` (PR #312) on the operator's instruction, and the workflow
was dispatched from that commit. Its `verify` job ran at 2026-12-22T21:00:27Z–21:00:51Z. In attempt
1 the `publish` job (2026-12-22T21:18:41Z–21:19:00Z) failed at the explicit approval step before
building anything: the `beta-release` environment secret `RELEASE_APPROVED_SHA` still named the
beta.14 commit. After the environment secret was set to `283a0f3`, the failed job was rerun; in
attempt 2 `publish` ran at 2026-12-22T22:30:21Z–22:41:54Z (approval time not recorded). Before
tagging, `ci.yml`
([run `51164233518`](https://github.com/alessandrorossato/florabase/actions/runs/51164233518),
attempt 1) and the non-publishing rehearsal
([run `51164233657`](https://github.com/alessandrorossato/florabase/actions/runs/51164233657),
attempt 1) had succeeded on that exact commit.

This record was written on 2026-12-23, after publication, from the Release API, the GHCR registry
(anonymous pull-scope manifest requests), the GitHub Actions API and the GitHub attestations API.

## Release

[GitHub Release `v0.1.0-beta.15`](https://github.com/alessandrorossato/florabase/releases/tag/v0.1.0-beta.15):
prerelease, not a draft, published 2026-12-22T22:41:44Z. `compose.yaml` is taken from the release
tag in Git; its SHA-256 `29c7cd863e851d908cbbc3ed8b0dd04a3eef40a23b33368af3e2c1081f6755d7` equals
the `compose_template` field of `release-manifest.json` (unchanged since `v0.1.0-beta.12`).

| Asset | SHA-256 |
| --- | --- |
| `release-manifest.json` | `a067b4904ecd4a8378e6a2af9f1ae82e9ceee74e28e9937361516957cabe891d` |
| `RELEASE.md` | `c36658277d906ba0ad2b73f3a2d06d05f01ce239fe3b24bdd7f0bcadf5c91e3d` |
| `postgresql-sbom.cdx.json` | `753c5c0eb932c6fad558e6292c1729440e0abe9ccf9769e55e62800b91687a99` |
| `florabase-0.1.0-beta.15-source.tar.gz` | `a0e6af4d95ea9d4f51dad49dd3377307b94e43b170979dcda18333c95276b6c6` |
| `florabase-0.1.0-beta.15.apk` | `fdf9caf80cb1beef9b064a71f907e4747360a0a3867f20c6a9fb7f2f2618c493` |
| `florabase-0.1.0-beta.15.apk.sha256` | `c2b3e29511ece1140edea3198d80b67b623eba341a33f3fe1c91457b50d0a84b` |

The downloaded `release-manifest.json` and `.apk.sha256` files hash to the Release API asset
digests, and the `.apk.sha256` file names the APK digest above.

## Images

`release-manifest.json` (schema version 3) names version `0.1.0-beta.15`, source revision
`283a0f33a2ecd9ee517082ff9d24c548e5029d7e` (clean), platform `linux/amd64` and Alembic head
`20261220_0063`. On 2026-12-23 each GHCR tag and `:latest` resolved to the manifest's index digest,
and each index's `linux/amd64` entry to the manifest's platform digest:

| Image | Tags | Index digest | Platform digest (`linux/amd64`) |
| --- | --- | --- | --- |
| `ghcr.io/alessandrorossato/florabase-backend` | `0.1.0-beta.15`, `latest` | `sha256:a2966810bf8f168c7bd9890ffb847d1d3c7430b4457943cb976fe648ef6a8c3e` | `sha256:26cc07894c950eda51a7a11e6095e6f47762b04c4ec270449e55d2427505a314` |
| `ghcr.io/alessandrorossato/florabase-frontend` | `0.1.0-beta.15`, `latest` | `sha256:3ccdef8f65115160015a50ac75c99a873044731cf0e8794c652aec527d000568` | `sha256:b4c6f635ca6e22fdd4695c944ca465d6d79ed39f7129d44e56a922db955e8cd4` |
| `ghcr.io/alessandrorossato/florabase-postgres` | `18.6-alpine-florabase.9`, `latest` | `sha256:9887fad72def98cd92c50826e17d3735f9401a1b3006442fd23990ce6d28ed03` | `sha256:230c878eda2f4d32f757cd1d517073b500b9e761f8b2bec94f72323e6a7da840` |

PostgreSQL moves from `18.6-alpine-florabase.8` to `18.6-alpine-florabase.9` with this release
(same PostgreSQL 18.6; see the `v0.1.0-beta.15` notes in [CHANGELOG.md](../../../CHANGELOG.md)). It
is built from
`docker.io/library/postgres:18.6-alpine@sha256:123b17998ccaf47e53b502e8c6a1e79afd8f579c6f3eec83c563da026f957395`,
as named in the manifest.

## Attestations

The GitHub attestations API returns one SLSA provenance v1 attestation for `release-manifest.json`
and for each of the backend, frontend and PostgreSQL index digests, naming workflow
`.github/workflows/beta-images.yml` at `refs/heads/main` of `alessandrorossato/florabase`, source
commit `283a0f33a2ecd9ee517082ff9d24c548e5029d7e` and run `51168573388` attempt 2. This record
reads the statements; it does not repeat the cryptographic `gh attestation verify` check, which the
operator can run as documented in
[Install Florabase — Verify the release provenance](../../operate/installation.md#verify-the-release-provenance-optional-digest-pinning)
with `sha=283a0f33a2ecd9ee517082ff9d24c548e5029d7e` and the digests above.

## Android APK

The first
[Mobile Android release APK](https://github.com/alessandrorossato/florabase/actions/runs/51172536197)
run (`51172536197`), triggered by the failed attempt 1, was skipped because no Release existed yet.
The run that followed the successful attempt 2
([run `51189164165`](https://github.com/alessandrorossato/florabase/actions/runs/51189164165),
attempt 1, 2026-12-22T22:41:59Z–22:45:54Z) succeeded and attached the signed
`florabase-0.1.0-beta.15.apk` and its `.sha256` (both created 2026-12-22T22:45:49Z) to the Release.
Its `versionCode` is `100315` as computed by `scripts/mobile_version.py` for this version; the value
inside the APK was not read for this record. Obtainium installs it from this prerelease when
"Include prereleases" is on. The operator reported on 2026-12-22 that his NAS and phone were
updated to this release.

## Known issues

None recorded. Upgrading from `v0.1.0-beta.14` applies 2 database migrations (`20261214_0061` →
`20261220_0063`) and pulls the `.9` PostgreSQL image (same PostgreSQL 18.6, no dump and restore);
follow the `v0.1.0-beta.15` upgrade notes in [CHANGELOG.md](../../../CHANGELOG.md).
`backend/alembic/release-upgrade-from.json` in `v0.1.0-beta.15` declares `0.1.0-beta.14` /
`20261214_0061`.

## Scope

This record provides remote evidence for the publication criteria of BETA-IMAGE-001 for
`v0.1.0-beta.15`. It changes no feature status. Host installation with the release
`compose.yaml`, real-data onboarding and the beta soak remain BETA-DATA-001 and
BETA-ACCEPTANCE-001.
