# WF-04 batch 17d integration evidence (`ci/batch-17d`)

Integration branch `ci/batch-17d`, base `origin/main` `2ceec91c1ff6aa0b2bc58e70a5165d7775fbaabf`,
writer `claude-batch-17d`. Manifest: [batch-17d.json](batches/batch-17d.json).

## Sources (merge order)

| # | Feature | Branch | Tip | Writer | Reviewer | Source evidence | Release class |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | ENRICHMENT-005 (automatic local WFO/WCVP sources, Sources panel, per-source switches) | `feat/enrichment-005` | `1d89d19a` | `claude-enrichment-005` | `claude-review-17d-enrichment` | `docs/decisions/0022-automatic-enrichment-sources.md`, `docs/progress.md` | best-effort |
| 2 | RECORD-DELETE-002 (previewed cascade deletion) | `feat/record-delete-002` | `9d3646f0` | `claude-record-delete-002` | `claude-review-17d-delete` | `docs/decisions/0023-previewed-cascade-deletion.md`, `docs/progress.md` | best-effort |
| 3 | READ-CACHE-001 (on-device read cache) | `feat/read-cache-001` | `f108e66e` | `claude-read-cache-001` | `claude-review-17d-cache` | `docs/progress.md` | best-effort |
| 4 | OVERVIEW-FLASH-001 (overview cards keep their last summary on revisit) | `fix/overview-flash` | `60024cc7` | `claude-overview-flash` | `claude-review-17d-overview` | `docs/progress.md` | fix (no backlog ID) |

Each source has an independent review by a reviewer other than its writer. No source ran its own
FULL; the batch FULL covers all four.

- ENRICHMENT-005: first review FAIL (a homonym could be linked although the user's authorship
  named another homonym); fixed at `e3a73a31` with WCVP-vs-WFO reporting, stored-reason,
  per-source availability, toggle-lock and empty-proposal fixes. Re-review FAIL on one new
  should-fix (cross-source disagreements dropped out of review), fixed at `baf4a474`, PASS.
  `1d89d19a` refreshes the golden pins for migration `20261212_0059`, reviewed PASS.
- RECORD-DELETE-002: review PASS WITH NITS; four should-fix items (reversed conversions, locked
  stock restore, cross status refresh, phone-typeable confirmation) and three nits fixed at
  `9d3646f0`, re-review PASS. Open nit: a label with no letters or digits cannot be typed to
  confirm.
- READ-CACHE-001: first review FAIL (Android sign-out did not clear the cache); fixed at
  `5f9c7039` with session-end purge, UUID-only record paths, a size budget and a capability
  re-check. Re-review PASS with one should-fix (a full storage failed a successful read), fixed at
  `f108e66e`, PASS.
- OVERVIEW-FLASH-001: a first review by the coordinator's thread passed; the batch review
  (`claude-review-17d-overview`) gave PASS WITH NITS. Open: the in-memory dashboard copy is not
  cleared on writes, so with the server unreachable right after a write a revisit shows the
  pre-write counts; after midnight a failed re-read keeps yesterday's lists. Both are queued for
  17d2.

## Conflict handling

- Trial merges in throwaway checkouts conflicted in `docs/release/scope-v1.md` and
  `docs/release/feature-reconciliation-v1.md` (adjacent row inserts). The rows were moved at the
  sources so only the additive `docs/progress.md` conflicts remain.
- `docs/features.json`, `docs/release/scope-v1.json` and `scripts/verification-impact.json`
  auto-merged.

## Candidates

- First candidate (`cf054784`, never pushed): `make check` EXIT 0 (backend coverage 90.27%,
  Vitest 1922 passed), `make test-integration` 1028 passed, 64 skipped; `make golden-dataset-check`
  failed 6 of 35 because the pins predated migration 0059. The pins were refreshed at the
  ENRICHMENT-005 source (`make golden-dataset-check` 35 passed, `make
  golden-dataset-comprehensive-check` 29 passed) and the batch was prepared again.

## Shared files and migrations

- One Alembic migration: `20261212_0059` (ENRICHMENT-005: `enrichment_source_states`,
  `application_settings.disabled_enrichment_sources`). Upgrades run it; the pre-upgrade backup
  applies. After merge, DEV needs `make dev-upgrade`.
- RECORD-DELETE-002 adds internal API operations (delete previews, `?cascade=true`); the public
  API-001 stable set is unchanged. READ-CACHE-001 and OVERVIEW-FLASH-001 are frontend-only.

## Open items

- 17d2: online sources (Wikimedia, GBIF) behind one switch, OFF by default and offered at first
  setup; a cross-identity enrichment page with per-source states, filters, bulk runs (covering
  quick add and CSV import) and the review queue; the two OVERVIEW-FLASH-001 follow-ups.
- Device check of the read cache and the cascade-delete dialog on Android.
