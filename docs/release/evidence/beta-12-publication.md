# v0.1.0-beta.12 publication record

Published on 2026-12-05 through the
[Protected Florabase release](https://github.com/alessandrorossato/florabase/actions/runs/47544265376)
workflow (run `47544265376`, attempt 1, succeeded). The operator created the annotated tag
`v0.1.0-beta.12` (object `ad5aa00f1f6a6becf26c5028fcf2abd6f235701d`, 2026-12-05T16:49:38Z) on
`main` `b5a1d7c538718b5e716adb1af7b255ec3cf53cfd` (PR #248) and dispatched the workflow. Before
tagging, `ci.yml`
([run `47542346914`](https://github.com/alessandrorossato/florabase/actions/runs/47542346914)) and
the non-publishing rehearsal
([run `47542346898`](https://github.com/alessandrorossato/florabase/actions/runs/47542346898)) had
succeeded on that exact commit.

This record was written on 2026-12-07, after publication, from the Release API, the GHCR registry,
the GitHub Actions API and the GitHub attestations API.

## Release

[GitHub Release `v0.1.0-beta.12`](https://github.com/alessandrorossato/florabase/releases/tag/v0.1.0-beta.12):
prerelease, not a draft, published 2026-12-05T17:04:07Z. `compose.yaml` is taken from the release
tag in Git; its SHA-256 `29c7cd863e851d908cbbc3ed8b0dd04a3eef40a23b33368af3e2c1081f6755d7` equals
the `compose_template` field of `release-manifest.json`.

| Asset | SHA-256 |
| --- | --- |
| `release-manifest.json` | `fa3a0de087f46c5efe936af9eb28ab325d5fb7afa7d8a675f111a04553014b6a` |
| `RELEASE.md` | `e884803abdd81ff5feec6a7e7fa054dfce57a576e318035280cb68d6c765f83d` |
| `postgresql-sbom.cdx.json` | `fe2d3f7581a6ab8e9bf1136e7773e88c74340aeb103ccefb8b473b96f3fa369c` |
| `florabase-0.1.0-beta.12-source.tar.gz` | `3d65615b0f34ffde607dbc0efbe169f67b3069dec09e151387f369cd2f21497d` |
| `florabase-0.1.0-beta.12.apk` | `44273325aa2713ee0d7c6e835cf1d6b75a6bf92a3c42549adffca56365026ec6` |
| `florabase-0.1.0-beta.12.apk.sha256` | `3bf1599e73e3e4118c6eda974011f8833933f71b024f614e57730af5ab051953` |

The downloaded `release-manifest.json` and `.apk.sha256` files hash to the Release API asset
digests, and the `.apk.sha256` file names the APK digest above.

## Images

`release-manifest.json` (schema version 3) names version `0.1.0-beta.12`, source revision
`b5a1d7c538718b5e716adb1af7b255ec3cf53cfd` (clean), platform `linux/amd64`, Alembic head
`20261129_0054`, and workflow run `47544265376` attempt 1. On 2026-12-07 each GHCR tag and
`:latest` resolved to the manifest's index digest:

| Image | Tags | Index digest | Platform digest (`linux/amd64`) |
| --- | --- | --- | --- |
| `ghcr.io/alessandrorossato/florabase-backend` | `0.1.0-beta.12`, `latest` | `sha256:9e30d08444f982a5ef49b9fb73a9f21524e7fd567e4f87e3839c13290cd95042` | `sha256:830842bf53322a02e027ad28c37e7192748ff3e84eacced1aea2846c1564efd0` |
| `ghcr.io/alessandrorossato/florabase-frontend` | `0.1.0-beta.12`, `latest` | `sha256:a7706a060714749baf0a8166c050cfd083fe8200bdc15316948d77a77f9623cb` | `sha256:c5099fe5dfc7e0ec27b8b6a7eff6a5baa662fb5b75cbfa5f30e580bc066d3d4e` |
| `ghcr.io/alessandrorossato/florabase-postgres` | `18.6-alpine-florabase.7`, `latest` | `sha256:a91ddb879b29152e3881724389f7c4e77aeedb5af2a12385b92214ea72792fc8` | `sha256:91488ffc786739d834389458b4f031f7a74a09c9437e8c7b25503cfe3c739707` |

PostgreSQL moved from `18.6-alpine-florabase.6` to `18.6-alpine-florabase.7` (Alpine OpenSSL and
BusyBox security refresh), matching the pin in `release/inputs.json` at `b5a1d7c`, built from
`docker.io/library/postgres:18.6-alpine@sha256:123b17998ccaf47e53b502e8c6a1e79afd8f579c6f3eec83c563da026f957395`.

## Attestations

The GitHub attestations API returns a SLSA provenance v1 attestation for `release-manifest.json`
and for each of the three image index digests naming workflow `.github/workflows/beta-images.yml`
at `refs/heads/main` of `alessandrorossato/florabase` and source commit
`b5a1d7c538718b5e716adb1af7b255ec3cf53cfd`. This record reads the statements; it does not repeat
the cryptographic `gh attestation verify` check, which the operator can run as documented in
[Install Florabase — Verify the release provenance](../../operate/installation.md#verify-the-release-provenance-optional-digest-pinning)
with `sha=b5a1d7c538718b5e716adb1af7b255ec3cf53cfd` and the digests above.

## Android APK

The automatic
[Mobile Android release APK](https://github.com/alessandrorossato/florabase/actions/runs/47545659150)
run (`47545659150`) that followed the protected release failed on attempt 1 due to a Maven Central
HTTP 429 rate limit; the rerun (attempt 2, 2026-12-05T17:07:14Z–2026-12-05T17:11:12Z) succeeded
and attached the signed `florabase-0.1.0-beta.12.apk` (`versionCode` `100312`,
2026-12-05T17:11:07Z) and its `.sha256` (2026-12-05T17:11:07Z) to the Release. Obtainium installs
it from this prerelease when "Include prereleases" is on.

## Known issue: upgrade guard (`release-upgrade-from.json`)

`backend/alembic/release-upgrade-from.json` in `v0.1.0-beta.12` was not bumped after `v0.1.0-beta.6`
and still declared `0.1.0-beta.6` / `20261110_0047`. As a result, the `v0.1.0-beta.12` backend
refused to upgrade a `v0.1.0-beta.11` database (Alembic head `20261125_0050`) on startup. The
operator worked around this during deployment by bind-mounting a corrected
`release-upgrade-from.json` over `/app/alembic/release-upgrade-from.json`.

This is fixed in `v0.1.0-beta.13` by updating `backend/alembic/release-upgrade-from.json` to
`0.1.0-beta.12` / `20261129_0054` and enforcing a fail-closed release guard
(`beta_release.py upgrade-from`) during release preflight, hosted rehearsal and protected
publication. Operators who applied the bind-mount workaround must remove it before upgrading to
`v0.1.0-beta.13`.

## Scope

This record provides remote evidence for the publication criteria of BETA-IMAGE-001 for
`v0.1.0-beta.12`. It changes no feature status. Host installation with the release
`compose.yaml`, real-data onboarding and the beta soak remain BETA-DATA-001 and
BETA-ACCEPTANCE-001.
