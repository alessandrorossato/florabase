# WF-04 batch 17a integration evidence (candidate `ci/batch-17a`)

Integration branch `ci/batch-17a`, base `origin/main` `b7f497b5720577e7eb05bd6326344348dd826a68`,
writer `claude-batch-17a`. Manifest: [batch-17a.json](batches/batch-17a.json). Target release:
`v0.1.0-beta.14`.

## Sources (merge order)

| # | Feature | Branch | Tip | Writer | Source evidence | Release class |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | NAMES-001 + IMPORT-003 | `feat/names-layouts-001` | `554a0343` | `neon-names-layouts-001` | `docs/decisions/0020-botanical-names-and-csv-compatibility.md` | best-effort |
| 2 | MOBILE-UX-001 (Phase 1 design, docs only) | `docs/mobile-ux-001` | `624d1440` | `neon-mobile-ux-001` | `docs/design/mobile-ux-001/README.md` | design |
| 3 | WHATS-NEW-001 (contains `32c12e09`) | `feat/whats-new-001` | `ca5ec17b` | `neon-whats-new-001` | `docs/security/beta-distribution-001/release-publication-preflight.md` | best-effort |

Each source has an independent review by a reviewer other than its writer. No source ran its own
FULL; the batch FULL covers all three.

- NAMES-001 + IMPORT-003: Phase 1 rulings (2026-12-04), then review CHANGES REQUESTED at
  `13be1c21`: identity PUT cleared `authorship` / `trade_name` / `cultivar_group` for clients
  that omit them (the beta.13 Android app), accepted-name correction wrote the `common_name` cache
  outside the names table, and merge did not carry the duplicate's names. Delta PASS at
  `32c12e09`: omitted fields are unchanged (`model_fields_set`), correction and rollback go through
  the names service, merge copies names additively. Delta PASS at `554a0343` after the first
  candidate's FULL (see below): `test_migration_0055_downgrade_and_upgrade` now upgrades back to
  head, the supplier directory keeps its query bound, and deleting a geographic place used by a
  supplier is refused with `geographic_place_has_suppliers` (new `supplier_count`). Source gates:
  whole-backend ruff/format/mypy, `make test-backend` 1666 passed with coverage 90.00%, full
  `make test-integration` 1006 passed, golden checks, `make api-check`.
- MOBILE-UX-001: Phase 1 review PASS WITH 4 DOC FIXES at `83b52d6c`; fixes and owner decisions
  (CARE-BULK-001 reuse for multi-plant Journal, README index, real paths, `activity` tab id,
  READ-CACHE-001 as slice f, first-boot "Can't reach your server" screen) and a re-alignment
  against `b7f497b5` reviewed PASS at `624d1440`. Docs only.
- WHATS-NEW-001: review PASS WITH 2 FIXES at `52666bfd`; delta PASS at `b7d002e4` (guard against
  shipped TODO highlights, baseline `0.1.0-beta.13` for devices with prior use so the beta.14
  highlights show once). `ca5ec17b` only merges `32c12e09` and resolves `CHANGELOG.md` and
  `docs/progress.md` (checked by the reviewer). Source gates: `tsc -b`, `eslint .`,
  `prettier --check .`, Vitest full suite, build, check-features, doc links, verification impact.

## Conflict handling and candidates

- A pre-integration simulation found `CHANGELOG.md` and `docs/progress.md` conflicts between
  NAMES-001 and WHATS-NEW-001. They were resolved at the source (`ca5ec17b`), not here.
- Preparation merged all three sources without conflicts. `docs/features.json`,
  `docs/release/scope-v1.json`, `scripts/verification-impact.json`, `frontend/src/App.test.tsx`
  and `frontend/src/api/schema.d.ts` auto-merged.
- This is the second candidate. The first (`a34a28da`, NAMES at `32c12e09`) passed the
  integration review but its fresh FULL failed in `integration` (10 tests: a migration test left
  the shared database at 0055, a supplier query bound, a pinned supplier column set). Fixed at the
  source (`554a0343`); the batch worktree was reset to the base and prepared again. The merged tree
  equals an independent simulation (`dc718efc`).

## Shared files and migrations

- One Alembic migration: `20261208_0056_botanical_names_and_supplier_place` (down_revision
  `20261205_0055`). Existing common names become one preferred row each with language unknown;
  Settings → Data sources assigns a language in one click. Upgrades from beta.13 run it; the
  pre-upgrade backup applies.
- New table and columns registered in the data export (`reviewed_columns.json`); golden pins
  refreshed at the source for 0056.
- Identity PUT keeps omitted fields unchanged, so the beta.13 Android app stays compatible.
- CSV import: required vs optional headers per kind, new kinds `provenance-sites` and `orders`.
  The 1.0 column compatibility rule is in `docs/features/tools/import-export.md`.

## Reconciliation (this commit)

- `docs/progress.md`: the batch 17a integration milestone added at the top; the source milestones
  (WHATS-NEW-001, NAMES-001 + IMPORT-003) stay newest-first and unchanged.
- `docs/release/evidence/wf-04-batch-17a.md`: this file.

## Follow-ups (not part of this batch)

- `releases.json` beta.14 highlights are TODO placeholders; the release-prep guard forces the fill.
- Supplier directory: load only the referenced geographic places instead of all of them.
- Batch 17b: BOTANY-003 (merge main, migration 0057), MOBILE-UX-001 slices a+b, PHOTO-RESIZE-001.
