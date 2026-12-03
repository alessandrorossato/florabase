# CROSS-001 — Implementation Handoff (Batch 16c)

- **Feature ID:** `CROSS-001`
- **Branch:** `feat/cross-001` (from `origin/main` `6022c4d`)
- **Migration owned:** `20261129_0053_crosses.py` (`down_revision = "20261129_0052"`)
- **ADR:** [ADR 0013 — Crosses (pollinations), external parents, and two-parent pedigree](../../decisions/0013-crosses-and-pedigree.md)
- **Design note:** [design.md](design.md)
- **Registration:** `docs/features.json` right after `LINEAGE-004` (`implemented`),
  `docs/release/scope-v1.json` `"CROSS-001": "best-effort"`.

## What changed

1. **Schema (`20261129_0053_crosses.py`):**
   - `external_parents` (case-insensitive unique `lower(name)`, optional `botanical_identity_id`,
     `notes`, `created_by_user_id`).
   - `crosses` (single seed parent `seed_plant_id` XOR `seed_plant_group_id`, `pollen_kind` in
     `plant | plant_group | external | open | unknown | self` with column-consistency CHECK,
     explicit `IS NULL` / `<>` non-self check, required partial `occurred_on_*`, `status` in
     `pollinated | set | failed | harvested`, optional `code` and `notes`).
   - `seed_lots.cross_id` with composite FKs enforcing that the cross's seed parent matches the
     seed lot's producer.
   - Pollen edges added to `florabase_lineage_has_cycle`, now a visited-set reachability check
     (review F1, linear on inbred lines); `seed_lots` and `crosses` lineage triggers updated;
     downgrade restores exact `0047` function and triggers.
   - Stability note for `ACQUISITION-001` (`0054`): migration filename/revision and the lineage
     `role` column name and values (`seed` / `pollen` / `NULL`) are preserved.
2. **Backend:**
   - `backend/src/florabase/crosses/` (`model.py`, `schemas.py`, `service.py`, `api.py`).
   - `backend/src/florabase/lineage/pedigree.py`:
     `GET /api/v1/{plants|plant-groups|seed-lots}/{id}/pedigree?generations=2..6`, bounded to at
     most 9 statements, with link roles `seed`, `pollen`, `clone`, `group`, `origin`.
   - Linear upstream path stays on the seed line with a `cross` evidence block on linked seed lots;
     descendants, identity graph, and data export carry `role`.
   - Harvest conversion accepts `cross_id`; reversal retains `seed_lots.cross_id` and recomputes
     cross status (`harvested` → `set` when no non-reversed seed lot remains, R1).
   - Propagation reversal and plant reintegration block when referenced by a cross.
   - Regenerated `backend/openapi.json` and `frontend/src/api/schema.d.ts`.
3. **Frontend:**
   - `frontend/src/crosses/`: `api.ts`, `CrossDialog.tsx`, `CrossesCard.tsx`, `PedigreePanel.tsx`,
     `crosses.css`, `Crosses.test.tsx`.
   - `PlantScreen.tsx`: "Record a cross…" action (active records), `CrossesCard` in Overview,
     `PedigreePanel` in Lineage.
   - `ConversionDialog.tsx`: optional "From a cross?" select (hidden when no eligible crosses
     exist), tested in `Conversion.test.tsx`.
   - `SeedLotScreen.tsx`: "Cross" fact group in Overview and `PedigreePanel` in Lineage.
4. **Golden pins, verification impact & docs:**
   - `scripts/fixtures/golden/scenarios.json`: regenerated `smoke` (`0f2a82cf…cd766`) and
     `comprehensive` (`661bf7e5…502b47`) pins on PG18 for `20261129_0053`, including `crosses`,
     `external_parents`, and updated `seed_lots` hashes.
   - `scripts/verification-impact.json`: added `crosses` and `crosses-regression` scopes.
   - Docs updated: `docs/decisions/0013-crosses-and-pedigree.md`, `docs/README.md`,
     `docs/archive/CROSS-001/design.md`, `docs/architecture/lineage-integrity.md`,
     `docs/features/collection/harvest-seed-conversion.md`,
     `docs/user-guide/harvest-and-seed-saving.md`, `docs/progress.md`.

## Verification completed

- Whole-tree lint/format/typecheck: `ruff format --check .`, `ruff check .`, `mypy`,
  `pnpm exec tsc -b`, `pnpm exec eslint .`, `pnpm exec prettier --check .` — all clean.
- API & docs & workflow checks: `make api-check`, `make doc-links`, `python3 scripts/check-features.py`,
  `make test-verification-impact` — all passed.
- Backend unit suite (`make test-backend`): **1,555 passed, 4 skipped, 90.35% coverage**
  (includes new `backend/tests/test_crosses.py`).
- Frontend Vitest (`pnpm test`): **168 test files / 1,636 tests passed** (includes new
  `frontend/src/crosses/Crosses.test.tsx` and `frontend/src/harvests/Conversion.test.tsx` cross
  select tests).
- Golden pins: `smoke` and `comprehensive` digests extracted from PG18 and verified mathematically
  against `canonical_sha256`.

## Remaining operator steps

- Run full PG18 integration suite (`make test-integration`) and `EXPLAIN ANALYZE` on the pedigree
  query.
- Independent review by a different agent, followed by a fresh canonical FULL
  (`env -u REUSE FRESH=1 make verify-full AGENT_ID=<writer>`).
- Capture handoff screenshots (do **not** commit) at **1440 px** and **390 px**:
  1. "Record a cross" dialog (`CrossDialog`)
  2. Harvest conversion step with "From a cross?" (`ConversionDialog`)
  3. Two-parent pedigree view (`PedigreePanel`)
