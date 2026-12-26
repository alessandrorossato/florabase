# Release tooling for v1.0.0

The supported sequence is `v0.1.0-beta.N` → `v1.0.0-rc.N` → `v1.0.0`, and `MAJOR.MINOR.PATCH(-rc.N)`
(with a leading `v` on the Git tag) after 1.0. Beta and RC releases are GitHub prereleases. Stable
uses the same protected workflow and immutable assets. Each application image is promoted under its
exact version tag. Portable Compose selects all three images by digest and explicitly targets
`linux/amd64`. PostgreSQL retains its independent version and pinned index and platform digests.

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
4. From the clean commit on native Linux amd64 with the workflow-pinned Docker Buildx, run
   `make release-preflight-local`. The command prints the directory holding the log, release
   assets, image smoke output, security reports and proposed publication request. It uses only
   disposable local registries to write and test images. The generated Compose file refers to that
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
`quality`, `integration`, `build`, `release-migration` and hosted `rehearse` jobs, the approved
version tag at that SHA, and the existing protected `beta-release` environment approval for that
same SHA. The workflow requires unused application version identities, validates the image scans
and smokes before promotion, then requires provenance for the exact images and assets before
publishing. Complete the [release scope gates](scope-v1.md#release-gates) for REL-03, including the
RC soak before stable.
