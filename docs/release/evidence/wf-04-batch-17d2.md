# WF-04 batch 17d2 integration evidence (`ci/batch-17d2`)

Integration branch `ci/batch-17d2`, base `origin/main` `1fe5dffe5cb4415dc2beb5b6d9334b5b603d0ce6`,
writer `claude-batch-17d2`. Manifest: [batch-17d2.json](batches/batch-17d2.json).

## Sources (merge order)

| # | Feature | Branch | Tip | Writer | Reviewer | Source evidence | Release class |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | UI-TOKENS-001 (undeclared CSS custom properties, dark-theme contrast, token guard test) | `fix/ui-tokens-001` | `82034132` | `neon-ui-tokens` | `claude-review-17d2-tokens` | `docs/progress.md` | best-effort |
| 2 | KPI-NO-REMOUNT-001 (steady detail KPI counts, no remount on navigation) | `fix/kpi-no-remount-001` | `9d06d1c3` | `neon-kpi` | `claude-review-17d2-kpi` | `docs/progress.md` | best-effort |
| 3 | ENRICHMENT-006 (online GBIF/Wikidata/Wikipedia/Commons sources behind one owner switch) | `feat/enrichment-006` | `0f3b3a84` | `neon-enrichment-006` | `claude-review-17d2-online` | `docs/decisions/0024-online-enrichment-sources.md`, `docs/progress.md` | best-effort |
| 4 | ENRICHMENT-007 (cross-identity Enrichment page, bulk run, review queue) | `feat/enrichment-007` | `5544897c` | `neon-enrichment-007` | `claude-review-17d2-page` | `docs/progress.md`, `docs/user-guide/reference-data.md` | best-effort |

ENRICHMENT-007 was started by fast-forwarding to the reviewed ENRICHMENT-006 tip `0f3b3a84`, so
its merge adds only its own four commits. Each source has an independent read-only review by a
reviewer other than its writer, run in a detached checkout. No source ran its own FULL; the batch
FULL covers all four.

- UI-TOKENS-001: first review of `9c424a14` FAIL on evidence (light themes do change: the new
  `--space-5` gives eight former zero-spacing sites 1.25rem, radii and badge colours change, and
  the `--space-7` replacement was dead CSS). Fixed at `82034132` with documented light-theme
  changes; re-review PASS WITH NITS. The radii line in its milestone is corrected in this batch.
  Open nit: `collection-visual.css` keeps one more dead phone `.stored-directory-actions` override
  (harmless).
- KPI-NO-REMOUNT-001: review of `529fcc89` PASS WITH NITS (a stale count stayed after a failed
  refresh, count caches never cleared, Geography `?tab=edit` lost on same-section navigation, a
  2ch slot, delayed midnight transition). Fixed at `9d06d1c3`; re-review PASS. Open nit: the
  Geography editor closes on any hash change.
- ENRICHMENT-006: review of `b97b05b0` FAIL ("Checking…" stuck after Dismiss because the pending
  count included status None; Dismiss did not stick; accepting a suggestion could replace a user
  cover; "Checking…" on never-run identities). Fixed at `0f3b3a84` with an explicit pending
  marker in the state `details`; re-review PASS WITH NITS. Open nits: overlapping refresh marker
  race (cosmetic), Wikipedia redirect check compares the host only.
- ENRICHMENT-007: review of `f7bfa52c` PASS WITH NITS with one should-fix treated as blocking:
  a large "Run on all N matching" queued one BackgroundTask per chunk, exhausting the DB pool and
  threadpool and bypassing the per-source politeness delay. `b17404fa` adds one process-wide
  serial online worker (also used by ENRICHMENT-006 single-identity scheduling), aggregates only
  `details->>scheduled_at`, and fixes the empty states, tabs (`RecordTabs`), reset, an undeclared
  `--border-subtle`, the impact path and cancel while preparing. Re-review PASS WITH NITS with two
  should-fix items (an identity could stay in the in-memory pending set after a failed request;
  shutdown drained the whole queue), fixed at `6eab0632` (check-and-add at submit, lazy executor,
  `shutdown_online_worker()` in the lifespan, marker re-stamped at job start). Re-review of
  `6eab0632` PASS WITH NITS; `5544897c` fixes the two first-candidate failures below,
  confirmation review PASS. Open nits: a refresh landing between a job's marker clear and its pending-set
  removal is dropped (shows "Checking…" up to the 300 s TTL); one serial queue per uvicorn worker
  (default 1; demo is read-only); integration tests share one DB connection with the worker thread.

## Conflict handling

- `feature-batch-prepare` resolved the additive `docs/progress.md` conflicts. `docs/features.json`,
  `docs/release/scope-v1.json`, `docs/release/scope-v1.md`, `docs/release/feature-reconciliation-v1.md`,
  `scripts/verification-impact.json` and the shared frontend files (`App.tsx`, `AuthProvider.tsx`,
  `BotanicalIdentityScreen.tsx`, `WorkspaceHome.tsx`) auto-merged.
- Reconciliation edits only `docs/progress.md` (batch milestone and the UI-TOKENS-001 radii
  correction) and adds this file.

## Candidates

- First candidate (`c326c20b`, never pushed): `make golden-dataset-check` and
  `make golden-dataset-comprehensive-check` passed; `make check` failed one Vitest test (the
  UI-TOKENS-001 guard found `--border-subtle` and `--radius-medium` in
  `enrichment-sources.css`, from ENRICHMENT-006) and `make test-integration` failed one test
  (1037 passed, 64 skipped: the demo read-only session body now carries
  `online_enrichment_prompt_needed`). Both were fixed at the ENRICHMENT-007 source (`5544897c`,
  writer `make check` and full `make test-integration` 1038 passed) and the batch was prepared
  again.

## Shared files and migrations

- One Alembic migration: `20261213_0060` (ENRICHMENT-006: owner online switch,
  `online_enrichment_prompted_at`, `online_enrichment_languages`). Golden pins were refreshed at
  the ENRICHMENT-006 source; ENRICHMENT-007 has no schema change. Upgrades run it; the
  pre-upgrade backup applies. After merge, DEV needs `make dev-upgrade`.
- ENRICHMENT-006/007 add internal API operations under `/api/v1/enrichment/...`; the public
  API-001 stable set is unchanged. UI-TOKENS-001 and KPI-NO-REMOUNT-001 are frontend-only.
- Online sources make outbound HTTPS calls only after the owner turns the online switch on
  (ADR 0024); tests use mocked transports, no live third-party call was made.
