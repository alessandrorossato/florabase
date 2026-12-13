# WF-04 batch 17e integration evidence (`ci/batch-17e`)

Integration branch `ci/batch-17e`, base `origin/main` `3cad9755e51d993b27487b0859aa98b68da2333b`,
writer `claude-batch-17e`. Manifest: [batch-17e.json](batches/batch-17e.json).

## Sources (merge order)

| # | Feature | Branch | Tip | Writer | Reviewer | Source evidence | Release class |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | RELEASE-SEMVER-001 (post-1.0 SemVer release tooling, `set-version`, mobile version cross-check) | `ci/release-semver-001` | `6294c8f2` | `neon-release-semver` | `claude-release-semver-001-review` | `docs/release/rel-01-tooling.md` | best-effort |
| 2 | ENTRY-FLOW-001 + MOBILE-UX-001 slice d (single "+ Record" page and guided entry flows, phone flows, Today work-first, multi-plant "Log event", outbox status) | `feat/entry-flow-001` | `e6d73f9a` | `neon-entry-flow-001` | `claude-entry-flow-001-review` | `docs/design/entry-flow-001/README.md` | best-effort |

Each source has an independent read-only review by a reviewer other than its writer. No source ran
its own FULL; the batch FULL covers both.

- RELEASE-SEMVER-001: review of `6294c8f2` PASS (no findings). The version stays `0.1.0-beta.13`;
  the beta.14 release prep is the first real use of `make release-set-version`.
- ENTRY-FLOW-001: Phase 1 design note `9d1ee596` approved with rulings (Q1-Q6, R1-R12). Phase 2+3
  `0bf56299` review PASS WITH FIXES: cuttings flow used the Plants location scope (409 on save),
  the Journal entry dialog reopened after a tab switch, hardcoded English in the success banner and
  picker, an English origin detail saved into plant data, and a rollback test that failed before
  the last insert, plus nine nits. Fixed at `5b66c8de`; delta review PASS. Open nit: the plant
  flow's "collected in the wild" hint links to Field capture even where it is unavailable.
- `e6d73f9a` merges `ci/release-semver-001` into `feat/entry-flow-001` to resolve the
  `docs/progress.md` and `docs/release/scope-v1.md` conflicts once at the source (both rows and
  both milestones kept); writer gates `make check`, `make workflow-check` and the touched
  integration tests passed on it.

## Conflict handling

- The first prepare (ENTRY-FLOW-001 at `5b66c8de`) refused unsupported conflicts in
  `docs/progress.md` and `docs/release/scope-v1.md`; nothing was committed. After the source merge
  `e6d73f9a`, RELEASE-SEMVER-001 is an ancestor of the ENTRY-FLOW-001 tip, so the integrated tree
  before reconciliation equals the `e6d73f9a` tree.
- Reconciliation edits `docs/progress.md` (batch milestone), strips trailing whitespace in `docs/design/entry-flow-001/README.md` (first FULL stopped at the whitespace stage), and adds this file.

## Shared files and migrations

- No Alembic migration (head stays `20261213_0060`); no golden pin change.
- New internal API operation `entryAcquire` (`POST /api/v1/entry/acquire`), classified
  `internal`; the API-001 stable set and `docs/reference/openapi-stable.json` are unchanged.
  `POST /api/v1/quick-add/plant` is unchanged and its integration test file is untouched.
- Removed UI entry points (replaced by "+ Record" / `#/record`): the panel "+" New menu, the Today
  "Quick add plant" button, the Record sheet and the Journal "+ Record" menu. `#/quick-add` stays as
  an alias of the "I got a plant" flow. Desktop Today no longer lists "Schedule activity" /
  "Complete scheduled work" in its Record panel, and "+ Record" no longer shows the old sheet's
  "This plant" context actions (still in the command palette and on detail pages).
- Release tooling (`scripts/beta_release.py`, `release/manifest.schema.json`, `Makefile`) changes
  are covered by `make workflow-check`.
