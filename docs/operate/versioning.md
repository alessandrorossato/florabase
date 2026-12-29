# Versioning and compatibility

> Summary: Beta, release-candidate, and v1.x versioning, compatibility, and upgrade policy.

This page states how Florabase releases are numbered and what a 1.x release promises. The
[v1.0.0 release scope](../release/scope-v1.md) is authoritative; where this page and the scope
disagree, the scope applies.

## Release line

| Stage | Version | Tag | Meaning |
| --- | --- | --- | --- |
| Private beta | `0.1.0-beta.N` | `v0.1.0-beta.N` | Prereleases for the operator's own use. No compatibility promise, except between the [Android app and server](#android-app-and-server). |
| Release candidate | `1.0.0-rc.N` | `v1.0.0-rc.N` | A candidate for v1.0.0, evaluated against the release gates and run for the soak period. |
| Stable | `1.0.0` | `v1.0.0` | The first public stable release. |

There is no public 0.1 stable release between the beta series and the release candidates. `N`
starts at 1 and increases by one. A tag is the version prefixed with `v`. Every version surface
of one release (package versions, image labels, `/release.json`, the release manifest and the
tag) carries the same version. The [release tooling](../release/rel-01-tooling.md) checks this
for beta, release candidates and stable releases. Hosted v1 rehearsal and protected v1
publication also require the release-scope checker to pass. Python package metadata shows
the PEP 440 normalised form (for example `1.0.0rc1`). The source text and every other surface
use `1.0.0-rc.1`.

Beta and release-candidate publications are GitHub prereleases; stable publication uses the
protected release workflow. A tag alone does not establish that a GitHub Release was published.
[CHANGELOG.md](../../CHANGELOG.md) distinguishes planned, tagged and published versions.

## What 1.x promises

From 1.0.0 onward, within the 1.x series:

- **Database upgrades.** A database created by any 1.x release can be upgraded forward by the
  documented procedure in the [installation guide](installation.md#upgrade). The start-up guard
  accepts any single revision in the image's migration history back to the `oldest_supported`
  release declared in `backend/alembic/release-upgrade-from.json`, takes a verified pre-upgrade
  dump named from the revision found, and upgrades to head in one transaction; older, unknown or
  multi-head databases are refused without changing the database.
- **Backups.** A paired database and media backup made by the documented procedure can be
  restored by it.
- **CSV.** The documented [CSV import and export](../features/tools/import-export.md) columns keep their meaning.
- **The stable API subset.** The operations listed in the
  [stable API reference](../reference/public-api.md) keep their paths, fields, types, meanings and
  success status codes. A 1.x release may add optional request fields, response fields,
  operations and enum values, so clients must ignore what they do not know.

## What 1.x does not promise

- **The rest of the HTTP API.** Every `/api/v1` operation outside the stable subset is the
  application's own boundary between its frontend and backend. It may change in any release, within
  the limits for the [Android app and server](#android-app-and-server).
- **In-place downgrades.** The documented installation procedures never migrate a database
  backwards. Returning to an earlier release means restoring the paired backup taken before
  the upgrade, with the earlier release's images, into fresh paths.
- **Other installations.** Only the release `compose.yaml` on linux/amd64 is certified. The
  linux/arm64 images are built and tested with every release but not yet certified on a real host
  (see [Platform availability and certification](installation.md#platform-availability-and-certification)). Building
  from source is for development. The controller bundle was withdrawn by
  [ADR 0008](../decisions/0008-self-initializing-single-compose.md).
- **Betas.** They carry none of the promises above; only the app and server rule below covers them. The upgrade path that v1.0.0 certifies
  from the beta series is the one recorded by its release gates (G-MIGRATE, G-UPGRADE).
- Multi-user use, architectures other than linux/amd64 and linux/arm64, and full use without a connection. The
  Android app reads your collection offline and queues selected actions to send when you reconnect; see
  [Daily use](../user-guide/daily-use.md#field-capture-and-saving-for-later) for offline capabilities, limits
  and conflicts.

## Android app and server

The Android app and the server are updated separately, so their versions can differ. A release
series is the major version: the betas (`0.1.0-beta.N`), then 1.x including `1.0.0-rc.N`, then 2.x.

- **Same series: compatible.** From `0.1.0-beta.15` onward, the app and the server work together with
  the basic functions of the older of the two. Newer functions need both sides updated.
- **Different series: not guaranteed.** The app shows a notice. It still signs in if the server
  accepts it, but some functions may fail.

Whenever the versions differ, the app shows a notice that can be dismissed. Within a series it names
the side to update.

Every change to the app or to an operation the app uses follows these rules:

1. Within a series, the server keeps the operations that released apps of that series use. This
   is a rule for Florabase's own app, not a public API promise: only the stable subset is for other
   clients.
2. An app function that needs a newer server is announced as a capability in
   `GET /api/v1/system/info` and stays hidden, or explains that the server needs an update, when the
   capability is missing.
3. `min_client_version` refuses sign-in to older apps. Within a series it is raised only when an
   older app could damage data or security, and the release notes say so. Captures waiting on the
   phone must survive the refusal. A new series may raise it.

## Supported versions

Security fixes and corrections are made on `main` and released in the next version. Once
v1.0.0 exists, the latest 1.x release is the supported version; earlier releases, betas and
release candidates are not patched. See the [security policy](../../SECURITY.md).
