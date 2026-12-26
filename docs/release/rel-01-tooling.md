# Release tooling for v1.0.0

The supported sequence is `v0.1.0-beta.N` → `v1.0.0-rc.N` → `v1.0.0`, and `MAJOR.MINOR.PATCH(-rc.N)`
(with a leading `v` on the Git tag) after 1.0. Beta and RC releases are GitHub prereleases. Stable
uses the same protected workflow and immutable assets. Each application image is promoted under its
exact version tag. Each image is one index for the platforms listed in `release/inputs.json` (`linux/amd64`
and `linux/arm64`). PostgreSQL retains its independent version and its pinned index and platform digests.

## Prepare and rehearse

1. Before bumping the version, review the
   [deferred major versions](../develop/dependency-maintenance-baseline.md#deferred-major-versions)
   table and run `make dependency-outdated` to notice stale indirect backend packages.
2. In an isolated checkout, run `make release-set-version VERSION=<version>` (without the leading
   `v`; wrapper around `python3 scripts/beta_release.py set-version <version>`). It updates the 8
   synchronized version files, prints the expected `backend/alembic/release-upgrade-from.json`
   content (write it with `WRITE_UPGRADE_FROM=1` / `--write-upgrade-from`), and reminds you to
   regenerate OpenAPI. Across a release bump, all 10 version surfaces stay synchronized:
   - `release/inputs.json`
   - `backend/pyproject.toml`
   - `backend/src/florabase/__init__.py`
   - `backend/Dockerfile` (`ARG VERSION`, 1 occurrence)
   - `frontend/Dockerfile` (`ARG VERSION`, 2 occurrences)
   - `frontend/package.json`
   - `mobile/package.json`
   - `backend/tests/fixtures/openapi-public-v1.json` (only `info.version`)
   - `backend/openapi.json` (regenerated in step 3)
   - `backend/alembic/release-upgrade-from.json` (previous published release tag and Alembic head)
   Then check the [app and server rules](../operate/versioning.md#android-app-and-server) for the
   changes since the previous release: capabilities for app functions that need this server, and a
   release note if `min_client_version` was raised.
3. Write `release/notes/<version>.md`, the text of the release page, and have it reviewed
   ([rules](../security/beta-distribution-001/release-publication-preflight.md#text-of-the-release-page)).
   Run `make api-generate`, check the generated artifacts, and commit the synchronized version locally.
4. From the clean commit on native Linux (amd64 or arm64) with the workflow-pinned Docker Buildx, run
   `make release-preflight-local`. The command prints the directory holding the log, release
   assets, image smoke output, security reports and proposed publication request. It uses only
   disposable local registries to write and test images. It builds the platform of this computer only; the
   hosted `rehearse` job builds and joins every platform. The generated Compose file refers to that
   run's local registry. The protected workflow renders the public asset from the same template
   with GHCR digest references.
5. Compare `output/assets/release-manifest.json`, `output/assets/compose.yaml`,
   `output/diagnostics/image-smoke.log` and `output/diagnostics/publication-state.json`.
   The package, module, label, Compose header and manifest versions should agree. Python package
   metadata uses its normalized spelling, such as `1.0.0rc1` for `1.0.0-rc.1`.
   The intended Git tag adds the leading `v`.

## DOC-02 interface and publication prerequisites

DOC-02 owns `scripts/check-features.py` and the release-scope data. REL-01 calls
`scripts/check-features.py --release-candidate` for v1 hosted rehearsal and protected publication.
The release tooling first confirms that the checker advertises this flag, then requires it to pass.
The checker rejects unsupported arguments and exits nonzero while any `certify` or
`release-work` feature remains `planned` or `in_progress`. Beta follows its existing path.
Artifact-only local rehearsal can run while release-scope certification is still open.

An operator cutting a release needs the candidate on protected `main`, exact-SHA successful
`quality`, `integration`, `build`, `release-migration`, `restore-smoke` and hosted `rehearse` jobs,
the approved version tag at that SHA, and the existing protected `beta-release` environment
approval for that same SHA. The workflow requires unused application version identities, validates
the image scans and smokes before promotion, then requires provenance for the exact images and
assets before publishing. Complete the [release scope gates](scope-v1.md#release-gates) for REL-03,
including the RC soak before stable.

## Withdrawing a bad release

A published release is never deleted or overwritten, and neither are its images: people may
have pinned their digests, and the release evidence must stay verifiable. A bad release is
withdrawn by marking it and moving `:latest` back, then fixed forward with a new version. There is
no withdrawal tooling today; every step below is manual and done by the owner.

1. **Mark the GitHub release.** Edit its notes to start with a warning that names the problem and
   the version to use instead, and, for a stable release, tick *Set as a pre-release* so that it
   stops being *Latest*. Assets stay attached. *Manual* (GitHub web UI or `gh release edit`).
2. **Point `:latest` back.** For each image whose `:latest` moved, copy the previous release's
   digest from that release's `release-manifest.json` and retag it, for example
   `docker buildx imagetools create --prefer-index=false --tag ghcr.io/alessandrorossato/florabase-backend:latest ghcr.io/alessandrorossato/florabase-backend@sha256:<previous digest>`,
   then check the tag with `docker buildx imagetools inspect`. This is what `promote_image()` in
   `scripts/beta_release.py` runs during publication, but the tooling has no command for a rollback:
   it needs a GHCR token with `packages: write` and is *manual*. Leave the bad version's own tags
   in place. Move `florabase-postgres:latest` back only if the bad release changed it; the
   PostgreSQL major-version guard does not apply to a hand-made tag, so never move it back across a
   major version that installations may already have converted to.
3. **People who already updated.** If the bad release had no migration (same Alembic head), the
   previous images start on the same database: redeploying after step 2 is enough. If it had a
   migration, the previous `backend` refuses the newer database revision and nothing starts, so
   pulling `:latest` again does not help them. Their way back is the verified pre-upgrade dump in
   `pre-upgrade/` (or their paired backup), restored with the previous release through
   [Isolated restore](../operate/installation.md#isolated-restore); data entered after the upgrade
   is lost that way. Prefer a fixed release that upgrades forward from the bad one, and say in the
   notes which of the two paths applies.
4. **Android app through Obtainium.** Obtainium offers whatever GitHub lists as the newest
   matching release; users who do not include prereleases stop being offered a stable release
   that is marked as a pre-release, those who include them still are. Android refuses to install a
   lower `versionCode` over a higher one, so an installed bad APK cannot be replaced by the
   previous one without uninstalling, which loses the device session and captures waiting to be
   sent. The only clean fix is a new release with a higher version. Within a series the server
   keeps the operations that released apps use ([app and server rules](../operate/versioning.md#android-app-and-server)),
   so a bad app keeps signing in to a good server; raise `min_client_version` only if the bad app
   could damage data or security.
5. **Fix forward.** Publish the next version through the normal protected workflow, and record the
   withdrawal in `CHANGELOG.md` and `docs/progress.md`.
