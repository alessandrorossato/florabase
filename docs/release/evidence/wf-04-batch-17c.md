# WF-04 batch 17c integration evidence (`ci/batch-17c`)

Integration branch `ci/batch-17c`, base `origin/main` `9874c03755631ec74375bc55894bbfbc6c82614b`,
writer `claude-batch-17c`. Manifest: [batch-17c.json](batches/batch-17c.json).

## Sources (merge order)

| # | Feature | Branch | Tip | Writer | Source evidence | Release class |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | API-001 (stable public API, personal access tokens, opt-in pagination) | `feat/api-001-public-api` | `39773e9f` | `claude-api-001` | `docs/reference/public-api.md`, `docs/progress.md` | best-effort |
| 2 | MOBILE-UX-001 slice c (phone record details, post-scan and share sheets) | `feat/mobile-ux-001-c` | `126aa7c1` | `claude-mobile-ux-c` | `docs/progress.md` | best-effort |
| 3 | PROD-FIX-001 (beta.13 production feedback P1-P6) | `fix/prod-fix-001` | `c0ff854f` | `claude-prod-fix` | `docs/progress.md` | best-effort |
| 4 | DEV-REFERENCES-001 (DEV reference cache reports ready) | `fix/dev-references-managed` | `9c7481b5` | `claude-dev-references` | `docs/develop/dev-references.md`, `docs/progress.md` | tooling (no backlog ID) |

Each source has an independent review by a reviewer other than its writer. No source ran its own
FULL; the batch FULL covers all four.

- API-001: first review FAIL (a throttled bucket also blocked valid tokens; failures recorded on a
  side session; malformed cursor anchors answered 500); fixed at `3bbc9856`, re-review PASS;
  `021a960b` treats a deeply nested cursor as invalid and clarifies the back-off wording.
  Migration `20261212_0058` adds `personal_access_tokens`; golden pins refreshed.
  `252ba755`, `9ccf2ebc` and `87b7154e` (after the first candidate, below) add unit tests for
  pagination, the token helpers and the token actor, and list `personal_access_tokens` in the
  schema inventory test; test-only, reviewed PASS. `39773e9f` registers the two new unit test
  files in the `security-regression` scope of `scripts/verification-impact.json`.
- MOBILE-UX-001 slice c: review PASS with should-fix items (a shared photo while Field capture is
  open, a leftover draft, the CTA bar on short landscape viewports), all fixed at `126aa7c1`.
  No device pass yet.
- PROD-FIX-001: review FAIL (a coordinate too large to quantize answered 500, also through CSV
  import); fixed at `c0ff854f`, re-review PASS.
- DEV-REFERENCES-001: review PASS with nits, nits applied at `9c7481b5`. `compose.dev.yaml` and the
  DEV role only; Quality/Review/UAT/Sourcing unchanged.

## Conflict handling

- A trial merge of the four tips in a throwaway detached checkout conflicted only in the additive
  `docs/progress.md` milestones. On that merge: `make format-check`, `make lint`, `make typecheck`
  (mypy 506 files) and `make api-check` passed.
- Preparation merged all four sources with only the additive `docs/progress.md` conflicts.
  `docs/features.json` and `docs/release/scope-v1.json` auto-merged; `scripts/check-features.py`
  reports the graph valid.

## Candidates

- First candidate (`a4ab442d`, never pushed) passed the integration review, but on its merge the
  backend unit coverage was 89.76% (below the 90% gate: token helpers and pagination were covered
  only by integration tests) and `make test-integration` had 1 failure (1021 passed): the schema
  inventory test did not list `personal_access_tokens`. Both were fixed at the API-001 source and
  the batch worktree was reset to the base and prepared again. On the fixed merge: backend unit
  1698 passed (90.11%), `make test-integration` 1022 passed, 64 skipped; `make golden-dataset-check`
  35 passed on the equivalent trial merge.
- The second candidate (`97363602`, never pushed) passed its review, but the fresh FULL refused
  the selected gate: the two new unit test files had no verification scope. `39773e9f` registers
  them and the batch was prepared a third time.

## Shared files and migrations

- One Alembic migration: `20261212_0058` (API-001, `personal_access_tokens`). Upgrades run it;
  the pre-upgrade backup applies.
- PROD-FIX-001 has no migration and no OpenAPI change; provenance-site CSV rows with more than 6
  decimals are now rounded instead of refused.

## Reconciliation (this commit)

- `docs/progress.md`: the batch 17c milestone added at the top; the four source milestones keep
  their text and order.
- `docs/release/evidence/wf-04-batch-17c.md`: this file.

## Open items (not part of this batch)

- MOBILE-UX-001 slice c: on-device check of the record CTA bar, the Actions sheet and the share
  sheet hand-off to Field capture.
