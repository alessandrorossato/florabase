# WF-04 FIELD batch integration evidence (candidate `ci/batch-field`)

Integration branch `ci/batch-field`, base `origin/main` `b5a1d7c538718b5e716adb1af7b255ec3cf53cfd`,
writer `claude-batch-field`. Manifest: [batch-field.json](batches/batch-field.json). Target release:
`v0.1.0-beta.13`.

## Sources (merge order)

| # | Feature | Branch | Tip | Writer | Source evidence | Release class |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | DEPS-2026-12 | `fix/deps-2026-12` | `bb0e5936` | `neon-deps-2026-12` | `docs/develop/dependency-maintenance-baseline.md` | maintenance |
| 2 | TAXONOMY-004 | `feat/taxonomy-004-recheck` | `561df71e` | `neon-taxonomy-004` | `docs/features/explore/collection-taxonomy.md` | best-effort |
| 3 | FIELD-CAPTURE-001 | `feat/field-capture-001` | `1b7d1ff1` | `neon-field-capture-001` | `docs/decisions/0018-field-capture.md` | best-effort |
| 4 | FIELD-OUTBOX-001 (contains `1b7d1ff1` and `bb0e5936`) | `feat/field-outbox-001` | `3979ee15` | `neon-field-outbox-001` | `docs/decisions/0019-field-capture-offline-outbox.md` | best-effort |

Each source has an independent review by a reviewer other than its writer:

- DEPS-2026-12: Dependabot PRs #249, #235 and #219 consolidated with regenerated lockfiles. Review
  PASS at `bb0e5936`. No separate FULL by design; the batch FULL covers it.
- TAXONOMY-004: review CHANGES REQUESTED at `6ebbe05c`, then delta PASS at `77c9ee77` and at
  `1656004c` (test-only fix). FULL passed at `1656004c`. `561df71e` adds unit tests only
  (`backend/tests/test_taxonomy_recheck_unit.py`, +410 lines, with no production change and no
  coverage exclusions), checked by the reviewer. Reason: on the first integrated candidate
  (`966393e3`), every unit test passed but total coverage was 89.89%, under the 90% gate
  (`taxonomy/recheck.py` was at 77%). The branch now reports `recheck.py` at 96.42% and a total
  of 90.51%.
- FIELD-CAPTURE-001: Phase 1 rulings, then reviews of `1a53d8ed` and `071d237b`, the D1 device fix
  `2d0328a0`, Save-for-later drafts `3057481b`, the photo fix `29a254f0`, server capabilities
  `c132f439`, and two FULL-failure fixes (`e43346d2` schema table list, `1b7d1ff1` golden pins).
  All PASS. FULL passed at `1b7d1ff1`. Device test passed (operator).
- FIELD-OUTBOX-001: Phase 1 rulings (PWA cold-start offline out of scope, Android only), then
  review PASS at `5676dbf8` (two polish nits deferred). FULL passed at `5676dbf8`.
  `3979ee15` only merges `bb0e5936`: `frontend/package.json` keeps the deps versions plus
  `fake-indexeddb 6.2.9`, and the lockfile is regenerated (+9 lines). Checked by the reviewer:
  the diff `5676dbf8..3979ee15` equals the deps changes plus those lines.

## Conflict handling

- A pre-integration simulation found a `frontend/package.json` / `frontend/pnpm-lock.yaml`
  conflict between DEPS-2026-12 and FIELD-OUTBOX-001. It was resolved at the source
  (`3979ee15`), not here.
- During preparation only `docs/progress.md` conflicted, and the tool resolved it additively.
  `backend/openapi.json`, `frontend/src/api/schema.d.ts`, `docs/features.json`,
  `docs/release/scope-v1.json` and `scripts/verification-impact.json` auto-merged (TAXONOMY-004
  and FIELD-CAPTURE-001 both add API operations).
- This is the second candidate. The first (`966393e3`) was dropped because of the coverage gate
  above, and the batch worktree was reset to the base and prepared again with the new
  TAXONOMY-004 tip.

## Shared files and migrations

- One Alembic migration: `20261205_0055_field_captures` (down_revision `0054`): the
  `field_capture_idempotency` ledger, `field_capture_drafts`, and the provenance-site coordinate
  index. Upgrades from beta.12 run it; the pre-upgrade backup applies.
- `field_capture_drafts` is registered in the data export; golden pins were refreshed at the
  source for 0055.
- `/api/v1/system/info` advertises `field-capture` and `field-capture-drafts`. The native app
  hides the field features on older servers. `min_client_version` is unchanged.

## Reconciliation (this commit)

- `docs/progress.md`:
  - the FIELD batch integration milestone added at the top;
  - the source milestones newest-first, as in the rest of the file (FIELD-OUTBOX-001,
    TAXONOMY-004 and DEPS-2026-12 on 12-06, FIELD-CAPTURE-001 on 12-05);
  - the duplicate DEPS-2026-12 milestone brought in through FIELD-OUTBOX-001 removed.
- `docs/release/evidence/wf-04-batch-field.md`: this file.

## Follow-ups (not part of this batch)

- Photo size setting in Settings → Media (default 2560 px) and the two FIELD-OUTBOX-001 polish
  nits: held until after beta.13.
- After merge: close Dependabot PRs #249, #235 and #219 as superseded.
- Device evidence for the field features on the beta.13 server (operator).
