# WF-04 batch 17b integration evidence (candidate `ci/batch-17b2`)

Integration branch `ci/batch-17b2`, base `origin/main` `15dcb2c46a4d3212a6d32cda6abd253a6e25a143`,
writer `claude-batch-17b2`. Manifest: [batch-17b2.json](batches/batch-17b2.json). Replaces the
`ci/batch-17b` candidate `31fbaaf3` (PR #258); see Candidates below.

## Sources (merge order)

| # | Feature | Branch | Tip | Writer | Source evidence | Release class |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | BACKEND-SQLITE-CVE-001 (Alpine `sqlite-libs` 3.54.1-r0 pin) | `fix/backend-sqlite-cve` | `f58c1e2c` | `claude-sqlite-cve` | `docs/progress.md` | security fix (no backlog ID) |
| 1 | CI-ANDROID-PR-001 (Android PR build, Dependabot coverage) | `ci/android-pr-build` | `07ec2393` | `claude-android-ci` | `docs/develop/workflow/verification-and-gates.md` | tooling (no backlog ID) |
| 2 | BOTANY-003 | `feat/botany-003` | `a008f4a6` | `claude-botany-003` | `docs/features/explore/botanical-profile-enrichment.md` | best-effort |
| 3 | PHOTO-RESIZE-001 | `feat/photo-resize-001` | `b947375b` | `claude-photo-resize-001` | `docs/operate/mobile.md` | best-effort |
| 4 | MOBILE-UX-001 slices a + b (contains `eb8ceec5`) | `feat/mobile-ux-001-shell` | `417ca524` | `claude-mobile-ux-001` | `docs/operate/mobile.md` | best-effort |

Each source has an independent review by a reviewer other than its writer. No source ran its own
FULL; the batch FULL covers all five.

- BACKEND-SQLITE-CVE-001: `backend/Dockerfile` runtime pins `sqlite-libs=3.54.1-r0` for
  CVE-2026-119373, CVE-2026-119374 and CVE-2026-119379 (HIGH, Trivy 0.69.3), base digest unchanged;
  the built image scans with 0 HIGH or CRITICAL findings.

- CI-ANDROID-PR-001: review PASS at `07ec2393`. Path-filtered PR workflow builds the debug APK as a
  signal only (never a required check); Dependabot covers the Dockerfile folders and GitHub Actions.
- BOTANY-003: final review PASS (3 nits) at `638b370e`. Local WCVP profile enrichment and text-field
  provenance; unit coverage 90.10% at the source. `a008f4a6` (after the first candidate, below) only
  adds the two provenance tables to the integration schema inventory test.
- PHOTO-RESIZE-001: review CHANGES REQUESTED at `6bd1e482` (Media → Add / Take photo skipped the
  resize); fixed and re-reviewed PASS at `eb8ceec5`. `b947375b` (after the first candidate) makes the
  golden, review v5 and UAT fixture scripts call the now synchronous upload helpers directly.
- MOBILE-UX-001: review CHANGES REQUESTED (Android Back on a fullscreen map also navigated back);
  fixed at `e09b56b9`. `a5c79064` merges `eb8ceec5` to resolve the `NativeLabelScan.tsx` import and
  `docs/progress.md` overlap at the source; `417ca524` moves the `MOBILE-UX-001` scope entry next to
  `PHOTO-RESIZE-001` so it no longer collides with BOTANY-003's mobile scope lines. Source gate
  re-run after the merge: `tsc -b`, `eslint .`, `prettier --check .`, Vitest 1887 tests, build.

## Conflict handling and candidates

- A pre-integration simulation found `NativeLabelScan.tsx` and `docs/release/scope-v1.json`
  conflicts; both were resolved at the MOBILE-UX-001 source (above), not here.
- Preparation merged all five sources with only the additive `docs/progress.md` conflicts.
  `docs/features.json`, `docs/release/scope-v1.json` and `scripts/verification-impact.json`
  auto-merged; `scripts/check-features.py` reports the graph valid.
- This is the third candidate. The first (`d0b40d2a`) passed the integration review, but its fresh
  FULL failed in `integration` (4 failed, 14 errors): the fixture scripts still wrapped the upload
  helpers in `asyncio.run`, and the schema inventory test missed migration 0057's tables. Both were
  fixed at the sources (`b947375b`, `a008f4a6`); the batch worktree was reset to the base and
  prepared again. Full `make test-integration` on that merge: 1014 passed, 64 skipped; `make golden-dataset-check` passed.
- The second candidate (`31fbaaf3`, branch `ci/batch-17b`) passed its review and a fresh FULL, but
  the PR #258 release rehearsal blocked on the SQLite findings above (Trivy database update). A
  batch correction may only touch `scripts/` and `docs/`, so the pin is a new source and this
  candidate uses a new integration branch; PR #258 is closed unmerged.

## Shared files and migrations

- One Alembic migration: `20261208_0057_profile_field_provenance` (BOTANY-003). Upgrades run it;
  the pre-upgrade backup applies.
- New Android plugins `@capacitor/status-bar` 8.0.4 and `@capacitor/haptics` 8.0.2 (MIT, no Google
  Play Services); haptics adds the normal `VIBRATE` permission.

## Reconciliation (this commit)

- `docs/progress.md`: the batch 17b milestone added at the top; the five source milestones are
  ordered newest-first with their text unchanged.
- `docs/release/evidence/wf-04-batch-17b2.md`: this file.

## Open items (not part of this batch)

- MOBILE-UX-001: on-device check (Back, status bar, haptics, safe areas) and a 360 / 390 px
  overflow pass with real data; optional swipe row actions and pull-to-refresh not implemented.
