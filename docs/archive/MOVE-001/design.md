# MOVE-001 Design Note: unified dated Move with history

- **Branch**: `feat/move-001` (base `97b0943`, migration `20261129_0052`, `down_revision = 20261128_0051`)
- **Writer**: `claude-move-001`. Review by a different thread. Single source in batch 16b (normal `feature-deliver`).
- **Scope**: the six material kinds: Plant, Plant group, Seed lot, Sowing, Stored material (`harvest_material_inventory`), Cuttings lot (`vegetative_lots`). Propagation attempts keep their own location field and are out of scope.

## 1. Table vs extending Events: new table

Extending `events` means widening its exactly-one-target CHECK from 2 to 6 FKs and teaching every Event reader (Journal, History projection, Schedule completion, timeline, export, measurement and lifecycle side effects, which are Plant/Plant-group only) to ignore or handle four new target kinds. That is a large blast radius for one event kind. A dedicated `material_movements` table is isolated, has only movement columns and constraints, and needs no change to Event semantics. Cost: history has two sources (Events for Plant/Plant group, the table for the other four); the per-kind history endpoint hides this behind one response shape. **Choice: new table.** Plants and plant groups keep `movement` Events unchanged; no event data migration.

## 2. DDL (`material_movements`, migration 0052)

```sql
CREATE TABLE material_movements (
  id uuid PRIMARY KEY,                                   -- UUIDv7
  seed_lot_id uuid NULL REFERENCES seed_lots(id) ON DELETE RESTRICT,
  sowing_id uuid NULL REFERENCES sowings(id) ON DELETE RESTRICT,
  harvest_inventory_id uuid NULL REFERENCES harvest_material_inventory(id) ON DELETE CASCADE,
  vegetative_lot_id uuid NULL REFERENCES vegetative_lots(id) ON DELETE CASCADE,
  from_location_id uuid NULL REFERENCES locations(id) ON DELETE RESTRICT,
  to_location_id uuid NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  occurred_on_precision varchar(8) NOT NULL,             -- year | month | day (same CHECK as events)
  occurred_on_year smallint NOT NULL,
  occurred_on_month smallint NULL,
  occurred_on_day smallint NULL,
  reason text NULL,                                      -- trimmed, 1..2000, no control chars
  batch_id uuid NULL,                                    -- one Move call; same id on the Events it creates
  created_at timestamptz NOT NULL,
  created_by_user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT ck_material_movements_target_exclusive
    CHECK (num_nonnulls(seed_lot_id, sowing_id, harvest_inventory_id, vegetative_lot_id) = 1),
  CONSTRAINT ck_material_movements_changed CHECK (from_location_id IS DISTINCT FROM to_location_id)
);
-- one index per target column (target, created_at DESC), plus from/to location indexes
INSERT INTO app_metadata (key, value) VALUES ('movement_history_started_at', now()::text);
```

- No backfill. Seed lots and sowings are never hard-deleted (RESTRICT). Stored material (`remove_tracking`) and cuttings lots (`delete_lot`) can be deleted today, so their move rows cascade with them.
- The `app_metadata` row makes "No moves recorded before <date>" cheap; downgrade drops the table and the row.
- `delete_location` counts `material_movements` references in its `location_in_use` guard, like Event destinations.
- Export: `ExportTable("material_movements", {"created_by_user_id": _OWNER})` in the registry.
- No operation receipt: moves are not undoable (rule 6), so a receipt column would stay empty.

## 3. Write paths that change `location_id`

| Kind | Path | Today | After MOVE-001 |
|---|---|---|---|
| Seed lot | `PUT /seed-lots/{id}` (`update_seed_lot` → `assign_location`) | silent overwrite | row with reason "Edited", unless `location_correction: true` |
| Seed lot | bulk apply | silent overwrite | `moves.move` → row |
| Sowing | `PUT /sowings/{id}` (`update_sowing` → `assign_location`) | silent overwrite | as Seed lot |
| Sowing | bulk apply | silent overwrite | `moves.move` → row |
| Stored material | `PUT /harvest-inventory/{id}` (`correct` → `assign_location`) | silent overwrite | as Seed lot |
| Stored material | bulk apply | silent overwrite | `moves.move` → row |
| Cuttings lot | `PUT /vegetative-lots/{id}` (`update_lot` via `_lot_values`) | silent overwrite | as Seed lot |
| Cuttings lot | bulk | not supported | added to `BulkKind` (scope `vegetative_lots`) |
| Plant | `PUT /plants/{id}` (`location_id` in values) | **silent overwrite, no Event** | `movement` Event, notes "Edited", unless `location_correction: true` |
| Plant / Plant group | Journal `POST …/events` kind movement | Event + location | unchanged |
| Plant / Plant group | bulk apply | Event via `create_event` | `moves.move` → same Event, plus reason as notes and `batch_id` |
| Plant / Plant group | Schedule completion of a "move" activity | Event via `create_event` | unchanged |
| Plant group | `PUT /plant-groups/{id}` | silent overwrite | as Plant |

Creation paths keep their initial-location rules and write no row (rule 7): create forms, quick add, import wizard, `import_export`, sowing and descendant wizards, harvest conversion, cutting takes, plant extraction from a group, propagation establishment.

PUT that **clears** the location (to null) writes no row: `to_location_id` is NOT NULL, as for Event destinations. Clearing is treated as a correction; Move always needs a destination.

## 4. Service and API

`backend/src/florabase/moves/{service,schemas,api}.py`. `move(database, targets, to_location_id, occurred_on, reason, actor)` locks exactly like bulk does today (lineage write lock, Harvest before inventory, rows ordered by id, target Location `FOR UPDATE`), validates every target first (exists, `active`, scope from `SCOPES`, `expected_updated_at`), then writes. Any conflict refuses the whole call with no partial writes. Bulk `preview`/`apply` delegate to it and keep their request and response shapes.

- `POST /api/v1/moves/preview` `{targets:[{kind,id}], to_location_id}` → the per-target rows bulk preview returns today (`move|unchanged|conflict`, current location, `updated_at`). MoveDialog needs it because its contract only receives `{kind, id}`.
- `POST /api/v1/moves` `{targets:[{kind,id,expected_updated_at}], to_location_id, occurred_on (PartialDate, required; UI default today), reason|null}` → `200 {batch_id, moved_count, unchanged_count, results:[{kind,id,status,from_location,to_location,updated_at}]}`. `409 {code, message, rows}` with the bulk codes: `selection_conflict`, `stale_preview`, `all_unchanged`, `target_location_not_found`.
- `kind` ∈ `plant | plant_group | seed_lot | sowing | harvest_inventory | vegetative_lot` (bulk names).
- History, explicit per-kind routes (operation ids `list<Kind>Moves`): `GET /plants/{id}/moves`, `/plant-groups/{id}/moves`, `/seed-lots/{id}/moves`, `/sowings/{id}/moves`, `/harvest-inventory/{id}/moves`, `/vegetative-lots/{id}/moves` → `{items:[{id, occurred_on, from_location, to_location, reason, created_at, created_by}], recorded_since}`, newest first. For Plant/Plant group, items come from `movement` Events (`notes` → reason) and `from_location` is derived from the previous movement Event's destination (null for the first one).

## 5. Frontend

- `frontend/src/move/MoveDialog.tsx`, props `targets: Array<{kind, id}>`, `onDone()`: Location picker filtered by the scopes of all target kinds, partial date (default today), reason, preview rows, then per-target result.
- "Move…" in the action bars of the six record screens. `BulkLocation.tsx` keeps its selection/preview UX but its form body becomes the shared Move form (dated, with reason). Cuttings list gets the bulk selection needed for `vegetative_lot`.
- A "Moves" list on each material Overview: newest first, from → to, date, reason, and "No moves recorded before <date>".
- **Edit forms**: location becomes read-only text with a "Move…" link. A collapsed "Correct location without history" disclosure, with a warning, shows the old picker and sends `location_correction: true`. PUT schemas gain `location_correction: bool = false`; API clients that still send `location_id` keep working and get an "Edited" row.
- QR: Move button in `NativeScanLayer` as in the brief (`plant-group→plant_group`, `seed-lot→seed_lot`, `stored-material→harvest_inventory`), hidden for missing records, `onDone → scanSession.closeSheet()`.

## 6. Reversals (rule 6)

- Propagation reversal (`propagation/reversal.py`) compares `source.location_id` with `receipt.source_location_id` and the result snapshot's `result_location_id`. A move after a propagation blocks its undo with `source_structural_state_changed` / result snapshot mismatch, exactly like today's overwrite; moving back re-enables it. Move rows are not touched by a reversal.
- Harvest conversion and plant extraction/reintegration snapshots do not read the moved record's location; unchanged.
- Moves only accept `active` records (the bulk rule), so reversed or reintegrated records cannot be moved.

## 7. Risks

1. Plant and Plant group edit now create Events where they were silent: existing tests that expect no Event after a PUT location change will need updating.
2. Derived `from_location` for plants depends on movement Event order (partial dates, then `created_at`); editing or deleting a movement Event changes the derived chain. Acceptable for display.
3. Six edit forms change (plus tests). Kept to a shared `LocationField` component to avoid six variants.
4. Mixed-kind Moves: a Location must support every selected kind's scope, otherwise those rows conflict and nothing moves (same as bulk today).
5. The global History page does not show non-plant moves in this feature (plant moves already appear as Events). Proposed follow-up MOVE-002, to keep 16b small.
