# Beta publication preflight

On a clean committed checkout, run:

```sh
python3 scripts/beta_release.py upgrade-from
make release-preflight-local
```

As a release-prep step:

1. Update `backend/alembic/release-upgrade-from.json` to the previous published release's `version`
   and Alembic head, and verify it with `python3 scripts/beta_release.py upgrade-from`. This guard
   fails closed (never skips) if Git tags are absent, if `version` is not the newest published
   `v0.1.0-beta.N` tag below `release/inputs.json`, or if `alembic_head` differs from the Alembic
   head at that tag. The same guard also runs in `make release-preflight-local`, hosted rehearsal
   (`beta-release-rehearsal.yml`) and protected publication (`beta-images.yml`), whose checkouts
   fetch Git tags explicitly.
2. Fill the new release's 3–6 plain-language user-facing highlights in
   `frontend/src/whats-new/releases.json` (no internal feature IDs, migration jargon, or PR
   numbers) alongside `CHANGELOG.md` and the version bump. The Vitest guard in
   `frontend/src/whats-new/whatsNew.test.tsx` (`validateShippedReleases`) fails automatically if
   any entry whose version is `<= frontend/package.json` still contains `TODO` or has fewer than 3
   or more than 6 highlights. If a patch release has no user-facing entry in `releases.json`,
   `WHATS-NEW-001` advances `lastSeenVersion` silently without popping up.

Use the default local Docker socket on native Linux (amd64 or arm64) with Compose. The publisher requires
exactly Buildx **v0.38.1**, the version every release workflow pins in `docker/setup-buildx-action`.
`make release-preflight-local` does not depend on the host's Buildx plugin: `scripts/local-buildx.py`
downloads the official Buildx release binary for this computer once into
`${XDG_CACHE_HOME:-~/.cache}/florabase/buildx/v0.38.1/`, verifies its size and the SHA-256 pinned
in that script, and runs the preflight with a temporary private `DOCKER_CONFIG` that contains only
`cli-plugins/docker-buildx`. The global Docker configuration, contexts and builders are neither read
nor changed, the default context and socket stay selected, and the publisher still checks the
version and refuses `DOCKER_HOST`, `DOCKER_CONTEXT` and `BUILDX_BUILDER`. A cached binary that no
longer matches the pin is refused, never replaced; with `FLORABASE_RELEASE_OFFLINE=1` an absent
binary fails instead of downloading. Protected publication and hosted rehearsal are unchanged and
keep installing v0.38.1 through the workflow pin.

The command prints a new temporary evidence directory. It uses the hash-locked Python tooling,
pinned BuildKit, Dockerfile frontend, registry, Syft and Trivy. The first run needs network access
for pinned images and dependencies, the pinned Buildx binary, Alpine and Trivy databases. A warm
hash-locked Python cache and cached Buildx binary support `FLORABASE_RELEASE_OFFLINE=1` for
tooling bootstrap. The builds and scanner still have their normal network requirements.

The local preflight and hosted rehearsal call the same publisher function as protected publication.
Each uses a fresh, uniquely owned loopback registry and explicitly selected builder. When the pinned
PostgreSQL version is **already published** in GHCR (checked anonymously, read-only, by tag and
pinned `index_digest`), rehearsal copies that published image by its pinned `index_digest` into the
disposable registry, verifies both `index_digest` and `platform_digests` against
`release/inputs.json`, and runs the Trivy scan, SBOM and smoke gates on those exact bytes without
rebuilding. When the pinned PostgreSQL version is **not yet published** (a new `.N`), rehearsal
rebuilds PostgreSQL natively in a scratch registry and requires exact reproducibility against the pinned
digest of that platform; the join then has to produce the pinned index. If GHCR is unreachable, or the pinned digest is absent
while the version tag is published, rehearsal fails closed and never falls back to a rebuild.
Informational drift checks (`beta_release.py postgres-identity --report-drift`) run in the separate
non-required workflow `.github/workflows/postgres-reproducibility.yml` (weekly on `schedule` and on
`workflow_dispatch`) and never block PRs; the rehearsal workflow itself is unchanged. On drift for
an already-published version, take no action (create a new `.N` only when a security fix requires
new packages).

The same workflow captures the digests a new PostgreSQL pin needs on both architectures. Two native
jobs run `scripts/postgres_capture.py build`, and a last job joins their platform manifests under one
index in a loopback registry and prints the `postgresql` block for `release/inputs.json`. It reads the
version from `postgres/Dockerfile`, so a new `.N` is committed there first. Nothing is published. Run
the workflow twice on the same commit: both blocks must be equal, and any later change under
`postgres/` needs a new capture. A block for the version already pinned is a trial only: that version is
never pinned again.

## Two platforms, one release

`platforms` in `release/inputs.json` lists what a release holds. Nothing is built under emulation.

1. **Build**, once per platform on a native runner (`ubuntu-24.04`, `ubuntu-24.04-arm`), without secrets or
   write access: build, scan, SBOM and every smoke test, in a loopback registry. Its result is a *handoff*:
   the registry content, a manifest of that platform, the PostgreSQL SBOM and `handoff.json`, which names the
   commit, the workflow run and the SHA-256 of each file. The job reports the SHA-256 of
   `handoff.json` as an output, separately from the uploaded files. Handoffs are kept for 7 days,
   but the scan is as old as the build: approve `publish` within a day, or start a new run.
2. **Join**, in the protected `publish` job (in `rehearse` for the rehearsal): requires one handoff for
   exactly every listed platform, from the same commit and run, unchanged. It loads them in a loopback
   registry and creates one index per image there. Every image and BuildKit attestation must still be there,
   and each attestation must describe an image of the same index. The PostgreSQL index must equal the pinned one. Only then are
   the indexes copied to GHCR and promoted.

`rehearse` is a required check. It always runs and fails when a platform failed, was cancelled or was skipped;
for a documentation-only change it passes without building. After a failed platform, *Re-run failed jobs* is
enough: the finished handoff of the other platform is reused within the same run.

A local preflight builds and joins the platform of this computer only and never counts as publication evidence.

**What arm64 does not prove.** There is no published arm64 beta before this one, so its PostgreSQL 18 to 19
conversion test starts from a cluster made with the official 18.7 image and the beta.17 start scripts, not from
a beta.17 installation. No real arm64 host has run Florabase over time.

**Release for amd64 only.** When arm64 blocks an urgent release, for example because Alpine has a security
package for one architecture only, set `platforms` to `["linux/amd64"]` in `release/inputs.json`: both workflows
then build and join amd64 alone. A PostgreSQL version already published for both
platforms is reused as it is. A version not yet published must be pinned for amd64 alone, under its own `.N`:
the join refuses an index without a platform that its pin names. The capture workflow needs both platforms, so
take that pin by hand, on native amd64:

1. Change `postgres/`, and in `release/inputs.json` the `version` and the same version inside `reference`. Commit.
2. Run this twice, with the pinned Buildx that also writes the published index, and require equal digests:
   `python3 scripts/local-buildx.py -- python3 scripts/release-tools.py scripts/beta_release.py postgres-identity`.
3. Write the index digest to `index_digest` and to the end of `reference`, and the platform digest to
   `platform_digests`. Leave only `linux/amd64` in the `platform_digests` of `postgresql`, `upstream` and `converter`.

Hosts on arm64 cannot update to such a release: say so in the release notes.

## Text of the release page

The release preparation writes `release/notes/<version>.md`: what is new, what to do before updating and
the steps, in the plain words of the [beta.18 text](../../../release/notes/0.1.0-beta.18.md). It is reviewed
like any other file. Publication and rehearsal refuse a missing or unfinished text and links to files of
another version, then add the technical details of the build below it (`RELEASE.md`).

## Output and checkpoints

| Stage | Evidence and refusal behavior |
| --- | --- |
| PREPARE | Version, platform and tool pins, `backend/alembic/release-upgrade-from.json` match against the newest published `v0.1.0-beta.N` Git tag below `release/inputs.json` (`python3 scripts/beta_release.py upgrade-from`), exact clean checkout and native local daemon |
| VALIDATE | Definite application-tag absence and pinned or absent PostgreSQL tag. Protected runs also recheck the selected Git tag and GitHub Release absence |
| CANDIDATES (build) | Digest references, BuildKit metadata and first-time PostgreSQL raw OCI evidence under `diagnostics/postgres-reproducibility/` |
| SCAN/SMOKE (build) | Pinned Trivy vulnerability and secret verdicts, configuration and layer identities, BuildKit SBOMs and PostgreSQL CycloneDX, artifact-only migration, owner login and media smoke |
| HANDOFF (build), HANDOFFS (join) | Files and SHA-256 of one platform; the join refuses a missing, altered or foreign handoff |
| JOIN | One index per image with every platform image and attestation; the PostgreSQL index equals its pin |
| VALIDATE ASSETS | Exact inventory of the release files (one PostgreSQL SBOM per platform) with sizes and SHA-256 digests, exact attestation subjects, draft request and upload verification, and a fresh version-absence check |
| PROMOTE | Verify each newly written version tag by digest and record each successful write. A running or failed write may have reached the registry |
| ATTEST | Protected Actions issues provenance for the tested image indexes, manifest and bundle files. The runner records the action outcomes |
| RELEASE | Create a private draft using the exact validated file list, verify its identity and uploaded asset digests, then mark it public as a prerelease |

`output/assets/` is the only distribution directory (`output/join/assets/` in a local preflight, whose build
writes to `output/candidate/`). It holds the manifest, source
archive, release notes and one PostgreSQL SBOM per platform (`postgresql-sbom-<arch>.cdx.json`). Internal diagnostics and stage state are
retained separately, including incomplete output on failure. `output/diagnostics/publication-state.json`
records stage outcomes, validated subjects and asset digests. The workflow uploads both directories
for investigation. The release request uploads the exact validated filenames.

The failed beta.4 workflow ([run 42508727559](https://github.com/alessandrorossato/florabase/actions/runs/42508727559))
left `publication-state.json` at `smoke_passed` and contained two files nested under
`postgres-reproducibility/` beside the release assets. The archive, notes and bundle had already
been generated when `prepare_release_assets()` called `release_asset_inventory()`. Putting that
directory in the asset directory reproduces the rejection in the focused suite. Run
`make test-beta-images` independently to test this boundary, malformed and changed assets,
security and smoke failures, a tag appearing during preparation, partial promotion and draft
digest mismatch.

## Verification coverage

| Gate | Before | After |
| --- | --- | --- |
| Local canonical FULL | Workflow checks, product static checks and unit suites, API drift, both production builds, PostgreSQL integration and forced migration cycle | Same, including the focused release regressions |
| PR CI | Exact PR merge SHA, impact policy, complete product suites and builds for product changes, workflow checks for high-risk changes | Same, plus the publisher-compatible rehearsal in its existing separate workflow |
| Main push CI | Exact main SHA, full workflow and product checks, integration and both production builds | Same plus a forced migration cycle against the preceding main SHA |
| Hosted rehearsal | Read-only GHCR probe, registry build/scan/smoke and a separately assembled output layout | Read-only GHCR probe and the actual publisher pipeline, on PR and exact main push SHA. No exhaustive application suite |
| Protected publication | Exact main CI evidence, then another `make ci` and forced migration cycle before protected publisher | Require successful exact-SHA main CI and main-push rehearsal, including the named migration job. Reuse this evidence during publication retries |

Main CI evidence comes from a successful platform workflow run and its latest completed jobs.
Successful jobs from the same run and SHA can be reused when only failed jobs are rerun. A PR merge revision, prior SHA, another workflow, a missing job or an incomplete run
cannot authorize publication. Main CI and local FULL remain distinct trust boundaries. The image
build and scanner inside protected publication still run on the bytes actually being published.

## Remote boundaries and retry policy

The local command simulates promotion only in the disposable registry. Hosted rehearsal adds GHCR
read-only credential and version checks. Protected-only operations include the approved-SHA
environment secret, package write policy, GitHub-issued attestations and actual draft creation,
asset upload and finalization. The protected run needs the exact main commit, its matching immutable
version tag, successful main CI, successful hosted rehearsal and separate environment approval.

Before PROMOTE, correct the failed stage and rerun preflight. An unchanged source can reuse its
successful CI evidence. After any PROMOTE write starts, inspect the retained journal and the
registry before taking action. A partial promotion, attestation or draft requires operator review.
The publisher refuses an occupied application version, an existing release/draft or reused
checkpoint. Use a new version for new source and leave existing Git tags, digests, attestations and
releases intact. The registry API has no conditional tag creation in this path. Protected workflow
concurrency serializes this publisher, and release package write permissions must remain exclusive
to it while publishing.

**Operator ruleset rule:** never add `bypass_actors` to the protected branch ruleset (even
temporarily to work around a failing check). `make feature-deliver` refuses any ruleset with
non-empty `bypass_actors`.
