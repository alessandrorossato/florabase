# WF-04 Batch 16a integration evidence (candidate `ci/batch-16a`)

Integration branch `ci/batch-16a`, base `origin/main` `524da27641adb9b7d9223f5117b645125033fd60`,
writer `claude-batch-16a`. Manifest: [batch-16a.json](batches/batch-16a.json).

## Sources (merge order)

| # | Feature | Branch | Tip | Writer | Source evidence | Proposed release class |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | DATA-EXPORT-001 | `feat/data-export-001` | `5e8ebd9e` | `claude-data-export-001` | `docs/archive/DATA-EXPORT-001/design.md` | best-effort |
| 2 | IDENTIFICATION-001 (contains `5e8ebd9e`) | `feat/identification-001` | `f6c1f723` | `neon-identification-001` | `docs/archive/IDENTIFICATION-001/handoff.md` | best-effort |
| 3 | MOBILE-005 | `feat/mobile-005-qr-scanner` | `43583dbd` | `claude-mobile-005` | `docs/operate/mobile.md` | post-1.0 |

Each source tip has an independent review by a reviewer other than its writer and a canonical
FULL on its exact tip on the operator workstation:

- DATA-EXPORT-001: review PASS WITH FIXES, then three delta reviews PASS covering `5e8ebd9e`;
  FULL passed at `5e8ebd9e` (28/11 ~19:12Z).
- IDENTIFICATION-001: Neon's implementation `78ebbdc6` reviewed PASS WITH FIXES (three small
  should-fix items); the follow-up commits `36dc1bbd`, `393af222`, `f6c1f723` (written by Claude in
  the batch-16 thread: merge of DATA-EXPORT-001, export registration, the review fixes) reviewed
  separately PASS by `claude-identification-001-delta-review`; FULL passed at `f6c1f723`
  (28/11 ~20:35Z, writer claim `neon-identification-001`).
- MOBILE-005: review PASS (documentation nits fixed in `43583dbd`); FULL passed at `43583dbd`
  (28/11 ~18:30Z); debug APK tested on a device by the operator. The Move quick action is left to
  MOVE-001 (batch 16b).

## Conflict handling

- Pre-integration simulation: DATA-EXPORT-001 and MOBILE-005 both appended their registry entry
  at the tail of `docs/features.json` (after `MOBILE-004`), which preparation refuses. Resolved at
  the source without a new gate for either gated source: IDENTIFICATION-001 merged
  DATA-EXPORT-001 and moved the `DATA-EXPORT-001` entry right after `TRANSFER-001` (its own entry
  sits after `IDENTITY-001`), so the tail is byte-identical to the base and MOBILE-005's append
  merges cleanly.
- The export contract test requires every table to be exported or excluded. The new
  `identifications` table is registered at the source (IDENTIFICATION-001 `393af222`:
  `data_export/registry.py`, `reviewed_columns.json`, export README), not in this reconciliation.
- Preparation: only `docs/progress.md` conflicted (MOBILE-005) and was resolved additively by the
  batch tool. `docs/features.json`, `docs/release/scope-v1.json`, `backend/openapi.json`,
  `frontend/src/api/schema.d.ts` and `scripts/verification-impact.json` auto-merged.

## Shared files and migrations

- One Alembic migration: `20261128_0051_identification_history` (IDENTIFICATION-001,
  `down_revision` `20261125_0050`). It backfills one identification row per existing plant, plant
  group, seed lot and cuttings lot (no invented dates) and installs deferred cache-coherence
  triggers. Upgrades from beta.11 run it; the pre-upgrade backup applies.
- MOBILE-005 changes `frontend/src/shell/RecordSheet.tsx`, `WorkbenchShell.tsx`,
  `scripts/test-beta-runtime.py` (MobileReleaseContract) and the Android manifest/Gradle files;
  no backend change.

## Reconciliation (this commit)

- `docs/progress.md`: source milestones put back in merge order (DATA-EXPORT-001,
  IDENTIFICATION-001, MOBILE-005) and a Batch 16a integration milestone prepended.
- `docs/release/evidence/wf-04-batch-16a.md`: this file.

## Pre-review checks on the integrated tree (a58791e1 + reconciliation)

Run in a cloud replica of the integrated tree (no PostgreSQL 18 there, so integration tests
are left to the canonical FULL):

- `backend/scripts/export_openapi.py --check`: pass (OpenAPI snapshot matches).
- `scripts/check-features.py`: pass (215 features, all in `docs/release/scope-v1.json`).
- `scripts/test-beta-runtime.py`: pass (22 tests).
- `scripts/check-doc-links.py`: pass (only the existing size warning on `docs/develop/ui-contract.md`).
- Frontend `tsc -b`, `prettier --check .`, `eslint src`: pass.
- Frontend `vitest run`: pass (165 files, 1622 tests).
- Backend unit tests (non-integration): 1496 passed, 12 failed. The same 12 tests fail on the
  base `524da27` in the same environment (CORS/system-info tests and two unwritable-directory
  checks that cannot fail when run as root), so they are environment-only, not batch regressions.
  The canonical FULL runs the whole suite on the operator machine.

## Follow-ups (not part of this reconciliation)

- IDENTIFICATION-002: provisional qualifier on secondary read surfaces (search, events, lineage,
  collection views).
- DATA-EXPORT-001: on Android a fast tap before the size summary loads can still request photos.
- MOVE-001 (16b) adds the Move quick action to the QR scanner.
