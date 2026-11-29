# MOVE-001 — Implementation Handoff (Batch 16b)

- **Feature ID:** `MOVE-001`
- **Branch:** `feat/move-001` (from `origin/main` `97b0943`)
- **Writer:** `claude-move-001`
- **Migration owned:** `20261129_0052_material_movements.py` (`down_revision = "20261128_0051"`)
- **Registration:** `docs/features.json` after `BULK-002` (`implemented`), `docs/release/scope-v1.json`
  `"MOVE-001": "best-effort"`.
- **Design note and rulings:** [design.md](design.md); Phase 1 rulings 1–11 applied as listed below.

## What changed

1. **Schema (`20261129_0052`).** New append-only `material_movements` for SeedLot, Sowing, Stored
   material (`harvest_material_inventory`) and cuttings lots (`vegetative_lots`): one target column
   (`ck_material_movements_target_exclusive`, `num_nonnulls = 1`; seed lot and sowing `RESTRICT`,
   inventory and cuttings lot `CASCADE`), nullable `from_location_id`, required `to_location_id`
   (both `RESTRICT`, `_changed` CHECK `IS DISTINCT FROM`), partial `occurred_on_*` (always dated),
   `reason` (1–2000 chars, trimmed, no control characters), `batch_id`, `created_at`,
   `created_by_user_id` (`SET NULL`). Partial history indexes per target. The migration stores
   `app_metadata.movement_history_started_at`; no backfill. `events` is not widened (ruling 2):
   Plant and PlantGroup moves stay movement Events with the reason in notes and no batch id.
   `events.batch_id` exists on main but belongs to bulk-care undo, so it is deliberately not reused.
2. **Service and API (`backend/src/florabase/moves/`).** `POST /api/v1/moves/preview` returns the
   same `BulkLocationPreview` rows as bulk preview (ruling 5); `POST /api/v1/moves` takes targets with
   `expected_updated_at` from the preview, `to_location_id`, required `occurred_on`, optional `reason`
   and `expected_target_updated_at`, locks and applies atomically, and returns per-record results
   with one `batch_id`. Refusals: 404 `target_location_not_found`, 409 with rows for scope, inactive,
   stale and `all_unchanged`, `concurrent_change` on integrity/lock failures.
   `GET /api/v1/{plants|plant-groups|seed-lots|sowings|harvest-inventory|vegetative-lots}/{id}/moves`
   lists history newest first with `recorded_since`; Plant history derives `from_location` from the
   previous movement Event in precision-aware occurrence order, then `created_at` (ruling 6).
   `bulk/service.py` now delegates to the Move service (bulk kind `vegetative_lot` added; refusals
   keep the `BulkConflictError` class name, which golden plans match on).
3. **PUT paths (rulings 3, 4).** SeedLot, Sowing, Plant, PlantGroup, cuttings lot and Stored material
   correction accept `location_correction` (default `false`). For SeedLot, Sowing, Plant,
   PlantGroup and Stored material an omitted `location_id` keeps the current Location (review F1);
   edit forms send `location_id` only when correcting, so a record moved while its form was open
   is never moved back. A changed Location without the flag
   records an `Edited` move dated today (Plants and groups through `create_event`, no other side
   effects); with the flag nothing is recorded; clearing a Location records nothing. Location delete
   counts `material_movements` references; data export registers `material_movements`.
4. **Frontend (`frontend/src/move/`).** Shared `MoveDialog` (`targets`, `onDone(result?)`,
   `onCancel`): Target Location filtered by scope, `When did it happen?` with Today by default and
   Date unknown disabled, optional Reason, Preview, Apply, per-record result and Done. Used by every
   record page (`Move…`), `BulkToolbar` (all bulk directories plus new Cuttings → Material lots
   selection reusing `useBulkSelection`, ruling 7) and the native QR scan sheet (`Move…` for Plant,
   Plant group, Seed lot, Stored material). `MoveHistoryCard` on each Overview (Stored material:
   overflow **Moves history**). `ReadOnlyLocationField` in edit forms with a collapsed, warned
   **Correct location without history** (ruling 8).
5. **Docs.** Domain model (collection concepts, Moves section), bulk operations feature page, user
   guide (daily use, labels quick actions), operate/mobile, verification-impact `moves` scope, golden
   pins.

## Verification done in the writer session

- Backend: ruff, format, mypy clean; unit and PostgreSQL integration (PG16 with a `uuidv7()` shim)
  pass for all MOVE, bulk, PUT and migration tests (`tests/test_moves.py`,
  `tests/integration/test_moves.py` including the `0051 -> 0052 -> 0051 -> 0052` round-trip). Remaining
  local failures are environment-only and also fail on `origin/main` (PG18 version check, auth reset
  lock tests, attachment storage 503).
- Frontend: typecheck, lint, format clean; Vitest 1,570 passed, 60 failed, the same 60 that fail on
  `origin/main` in this sandbox (protected-image blob tests).
- Golden: smoke pin refreshed (`material_movements` 0 rows, other tables unchanged),
  `test_golden_dataset.py` 35 passed; comprehensive pin refreshed (`material_movements` 6 rows from
  the existing bulk-move scenario, other tables unchanged, reviewed totals 4790/5077/4781),
  `test_golden_comprehensive.py` 29 passed. `scripts/golden_dataset.py` labels
  `material_movements.batch_id` like other non-key UUIDs so copies digest identically.
- Not run here: the canonical FULL gate, which runs on the operator machine.

## Follow-ups

- **MOVE-002 (planned, not registered in `docs/features.json`, ruling 9):** show non-plant moves
  (`material_movements`) in the global History page next to the Plant and PlantGroup movement
  Events.
- Ideas outside MOVE-002, not planned: undo of a Move batch through `material_movements.batch_id`,
  and a structured reason on Plant movement Events if `events` is widened later.
- Server `today()` is the UTC day; it dates only moves the user did not date (Edited moves and
  undated legacy bulk calls), so near midnight it can differ from the local day.
- Screenshots of the Move dialog, a history list and the QR sheet for the user guide (DOC-04).
