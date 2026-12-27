# v0.1.0-beta.19 publication record

Published on 2026-12-27 through the
[Protected Florabase release](https://github.com/alessandrorossato/florabase/actions/runs/52081579163)
workflow (run `52081579163`, attempt 1, succeeded). It is the first release for two platforms, `linux/amd64` and
`linux/arm64`. The annotated tag `v0.1.0-beta.19` (object `25b3e3eb6e68982907765483eae41014c1d41458`,
2026-12-27T08:28:58Z) was created on `main` `730c59ac8a78447ddaaea35c7e3d14a05236a960` (PR #346) on the operator's
instruction. The repository rule that restricts creating version tags was bypassed with the operator's own account,
as GitHub reported on the push. The `verify` job ran at 2026-12-27T08:29:21Z–08:29:41Z, `build (amd64)` and
`build (arm64)` until 08:44:14Z and, after the operator's environment approval, `publish` at
2026-12-27T08:48:46Z–08:51:00Z.

Before the tag, both workflows had succeeded on that exact commit, each at attempt 1: `ci.yml`
([run `52025110311`](https://github.com/alessandrorossato/florabase/actions/runs/52025110311)) with `quality`, `integration`, `build`, `restore-smoke` and
`release-migration`, and the non-publishing rehearsal
([run `52025110361`](https://github.com/alessandrorossato/florabase/actions/runs/52025110361)) for both platforms.

This record was written on 2026-12-27, after publication, from the Release API, the GHCR registry
(anonymous pull-scope manifest requests), the GitHub Actions API and the GitHub attestations API.

## Release

[GitHub Release `v0.1.0-beta.19`](https://github.com/alessandrorossato/florabase/releases/tag/v0.1.0-beta.19): prerelease, not a draft, published
2026-12-27T08:50:52Z. Its text is the reviewed `release/notes/0.1.0-beta.19.md` followed by the generated technical
details; nobody edited it by hand. `compose.yaml` is taken from the release tag in Git; its SHA-256
`eb31a20b2c502b56141d07c53ab61f756ecae0178b033d0162e7d327cf10764a` equals the `compose_template` field of
`release-manifest.json`. Only its opening comment changed since `v0.1.0-beta.18`.

| Asset | SHA-256 |
| --- | --- |
| `release-manifest.json` | `6d8e3ff3ba239740d721f22d41a45c1712290bef4c38eb47bdca58a33197c2bc` |
| `RELEASE.md` | `5bc01b47378565e22b8202e8064f01adc4495fe28db44e92d55a0edd68f56167` |
| `postgresql-sbom-amd64.cdx.json` | `6d8c14d1e08e7390fa0ed4bf76a72ccf398fca597ce64b0dfa412e132467464f` |
| `postgresql-sbom-arm64.cdx.json` | `515ade794e8373215e4e69ccd95b9f529b60ef280d9db472fc6c1a2c5f3e8fd1` |
| `florabase-0.1.0-beta.19-source.tar.gz` | `ee19ad2473677388c2a799c6279342deb79b861e25f9236f174472fbf9698b81` |
| `florabase-0.1.0-beta.19.apk` | `7fd67ca35abb53a442c7711cd72ce8908a12008cc8ccaa876073be33588ebe55` |
| `florabase-0.1.0-beta.19.apk.sha256` | `75c7c1af89374bf2880994891d1a8102002189e8e6c2b5498c2071389190f693` |

The downloaded `release-manifest.json` hashes to the Release API asset digest, and the downloaded APK to the digest
its `.apk.sha256` names.

## Images

`release-manifest.json` (schema version 4) names version `0.1.0-beta.19`, source revision
`730c59ac8a78447ddaaea35c7e3d14a05236a960` (clean), both platforms and Alembic head `20261226_0068`. On 2026-12-27
each GHCR tag and `:latest` resolved to the manifest's index digest, and each platform entry of the index to the
manifest's platform digest:

| Image | Tags | Index digest | `linux/amd64` | `linux/arm64` |
| --- | --- | --- | --- | --- |
| `ghcr.io/alessandrorossato/florabase-backend` | `0.1.0-beta.19`, `latest` | `sha256:e82c66bcc33c6fd6ae58f9a77e6596c474a1d9d64ca73e8bb29dc804031ed1a0` | `sha256:bc47a84dcc35ab1347d7da1b32e0ce38bddc174638efbcd6070c14f81c1269da` | `sha256:1bae2562b2db715a56e45b32a2c2a7285a7bd54157fe565f1b850d9c3851d85f` |
| `ghcr.io/alessandrorossato/florabase-frontend` | `0.1.0-beta.19`, `latest` | `sha256:291e02159206cb50d5f362b0713188cee9f6e39daa80cfc46d557fb5f2d34d39` | `sha256:8e4aebf601c1dbff92a769845d52321fdb77be12f4ebe1fe60e9efa9ab54461e` | `sha256:cebb0a846e2a012fc22f09f619fc8136323a609dd786008a621108bf0ef31783` |
| `ghcr.io/alessandrorossato/florabase-postgres` | `19.0-alpine3.25-florabase.3`, `latest` | `sha256:2f1f82fc9ac7dbd97827444d142af4f19eba84cd531bee46ae442985314ddc94` | `sha256:48d8f8f4ab1732fabb24e023f31d1b635d68554a3763a308efc5a1387b0741ae` | `sha256:547a66950fdaca50a5ce9fdc8278c6d7a2c77be42c7a489f75bad4255c7ffeea` |

## Attestations

The GitHub attestations API returns one SLSA provenance attestation for `release-manifest.json` and for each of the
backend, frontend and PostgreSQL index digests, naming workflow `.github/workflows/beta-images.yml` at
`refs/heads/main` of `alessandrorossato/florabase`, source commit `730c59ac8a78447ddaaea35c7e3d14a05236a960` and run
`52081579163` attempt 1. This record reads the statements; it does not repeat the cryptographic
`gh attestation verify` check, which the operator can run as documented in
[Install Florabase — Verify the release provenance](../../operate/installation.md#verify-the-release-provenance-optional-digest-pinning)
with `sha=730c59ac8a78447ddaaea35c7e3d14a05236a960` and the digests above.

## Android APK

The run that followed the publication ([run `52083952579`](https://github.com/alessandrorossato/florabase/actions/runs/52083952579), attempt 1,
2026-12-27T08:51:02Z–08:53:54Z) succeeded and attached the signed `florabase-0.1.0-beta.19.apk` and its `.sha256`
(both created 2026-12-27T08:53:50Z) to the Release. Read from the published APK: package
`io.github.alessandrorossato.florabase`, `versionCode` `100319`, `versionName` `0.1.0-beta.19`, and a valid signature
with certificate SHA-256 `068de17f7df0070c50864e5dbf18048232028c54b04089fee3ce4f42e0f0865d`.

## Published images check

On 2026-12-27 two disposable installations with a copy of the DEV data, one on `v0.1.0-beta.18` and one on
`v0.1.0-beta.17`, were updated with the three published `:latest` images on `linux/amd64`. Both became healthy at
`20261226_0068` with no row lost and identical photos; the beta.17 one also converted PostgreSQL 18 to 19. The automatic
dump written before the migration, with the media backup, restored the previous version with identical contents, and
a paired backup of the updated installation restored into an empty one.

Before publication the operator tried a debug build of the app on a real phone: a journal entry written without the
server reached it once after reconnecting.

## Known issues

None recorded in the product. The database is upgraded from Alembic `20261224_0066` to `20261226_0068` on the first
start. `backend/alembic/release-upgrade-from.json` declares `0.1.0-beta.18` / `20261224_0066`, the head
`v0.1.0-beta.17` also has. Older versions follow the
[installation guide](../../operate/installation.md#postgresql-18-to-19-automatic-conversion).

## Scope

This record provides remote evidence for the publication criteria of BETA-IMAGE-001 for `v0.1.0-beta.19`. It changes
no feature status. A real NAS, a real ARM host and the published APK on a real phone were not verified for this
record. Host installation with the release `compose.yaml`, real-data onboarding and the beta soak remain BETA-DATA-001
and BETA-ACCEPTANCE-001.
