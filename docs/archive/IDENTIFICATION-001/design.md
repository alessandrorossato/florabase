# IDENTIFICATION-001 Design Note: Identification History & Provisional IDs

- **Branch**: `feat/identification-001` (base `524da276`, migration `20261128_0051`, `down_revision = 20261125_0050`)
- **ADR draft**: [ADR 0012: Identification history and provisional IDs](../../decisions/0012-identification-history.md)
- **Batch 16a note**: `DATA-EXPORT-001` is not on `main` yet; wiring `identifications` into its export registry is left as a TODO for batch integration.

## 1. Scope confirmation (material records)

Audited every `model.py` in `backend/src/florabase/`. Exactly **four** collection material tables own `botanical_identity_id`: `plants`, `plant_groups`, `seed_lots`, and `vegetative_lots`. `sowings` (from `seed_lots`), `propagation_attempts` (from `vegetative_lots`), and `harvests` (from `plants`/`plant_groups`) derive identity from their parent and are out of scope.

## 2. Table DDL (`identifications`)

```sql
CREATE TABLE identifications (
  id uuid PRIMARY KEY,                                  -- UUIDv7 (ADR 0004)
  plant_id uuid NULL REFERENCES plants(id) ON DELETE RESTRICT,
  plant_group_id uuid NULL REFERENCES plant_groups(id) ON DELETE RESTRICT,
  seed_lot_id uuid NULL REFERENCES seed_lots(id) ON DELETE RESTRICT,
  vegetative_lot_id uuid NULL REFERENCES vegetative_lots(id) ON DELETE RESTRICT,
  botanical_identity_id uuid NOT NULL REFERENCES botanical_identities(id) ON DELETE RESTRICT,
  determined_by varchar(200) NULL,
  determined_on_precision varchar(8) NULL,              -- 'year' | 'month' | 'day'
  determined_on_year smallint NULL,
  determined_on_month smallint NULL,
  determined_on_day smallint NULL,
  basis varchar(32) NOT NULL,                           -- enum below
  qualifier varchar(16) NOT NULL DEFAULT 'none',        -- none|cf|aff|sp|provisional
  verification_level smallint NULL,                     -- ITF2 vlev 0..4
  remarks text NULL,
  received_as boolean NOT NULL DEFAULT false,
  is_backfilled boolean NOT NULL DEFAULT false,
  superseded_at timestamptz NULL,                       -- NULL = current row
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by_user_id uuid NULL REFERENCES users(id) ON DELETE SET NULL,

  CONSTRAINT ck_identifications_target_exclusive
    CHECK (num_nonnulls(plant_id, plant_group_id, seed_lot_id, vegetative_lot_id) = 1),
  CONSTRAINT ck_identifications_basis CHECK (basis IN (
    'unknown', 'received_label', 'lineage_default', 'morphology', 'flowers',
    'fruit', 'dna', 'expert', 'reference_key', 'other')),
  CONSTRAINT ck_identifications_qualifier CHECK (qualifier IN (
    'none', 'cf', 'aff', 'sp', 'provisional')),
  CONSTRAINT ck_identifications_verification_level CHECK (
    verification_level IS NULL OR verification_level BETWEEN 0 AND 4),
  CONSTRAINT ck_identifications_determined_on CHECK ( /* standard Florabase PartialDate check */ ),
  CONSTRAINT ck_identifications_determined_by CHECK (
    determined_by IS NULL OR (char_length(determined_by) BETWEEN 1 AND 200
    AND determined_by = regexp_replace(btrim(determined_by), '[[:space:]]+', ' ', 'g')
    AND determined_by !~ '[[:cntrl:]]')),
  CONSTRAINT ck_identifications_remarks CHECK (
    remarks IS NULL OR (char_length(remarks) BETWEEN 1 AND 20000
    AND remarks = btrim(remarks) AND regexp_replace(remarks, E'[\\n\\t]', '', 'g') !~ '[[:cntrl:]]')),
  CONSTRAINT ck_identifications_superseded_order CHECK (
    superseded_at IS NULL OR superseded_at >= created_at)
);
```

- **Current-row uniqueness (4 partial unique indexes)**: `uq_identifications_current_{plant,plant_group,seed_lot,vegetative_lot}` on `(<fk>) WHERE <fk> IS NOT NULL AND superseded_at IS NULL`. Guarantees at most one current row per record and gives O(1) joins for lists/details.
- **History & lookup indexes**: 4 partial `(fk, created_at DESC, id DESC) WHERE fk IS NOT NULL` indexes, plus `ix_identifications_botanical_identity_id` and `ix_identifications_created_by_user_id`.
- **`basis` enum**: Adds `lineage_default` (per decision #8) to distinguish inherited initial IDs from `unknown` or `received_label`.

## 3. DB cache-coherence guard

Follows Florabase's `harvests` (0029) and `harvest_seed_conversions` (0032) trigger pattern:

1. **Per-target serialization + immutability (`BEFORE INSERT OR UPDATE OR DELETE` on `identifications`)**: locks the target parent row `FOR UPDATE` (preventing concurrent write-skew on the same record without needing a global advisory lock like 0030's cross-table lineage graph). On `UPDATE`, forbids changing any target FK or `is_backfilled`.
2. **Deferred cache-coherence (`DEFERRABLE INITIALLY DEFERRED` `CONSTRAINT TRIGGER`)** on all 4 parent tables (`AFTER INSERT OR UPDATE OF botanical_identity_id`) and on `identifications` (`AFTER INSERT OR UPDATE OR DELETE`):
   - Fetches `target.botanical_identity_id`; if parent row no longer exists (e.g., `DELETE /vegetative-lots/{id}` in the same tx), returns cleanly.
   - Verifies a current row (`superseded_at IS NULL`) exists in `identifications` for that target and its `botanical_identity_id` equals `target.botanical_identity_id`; otherwise raises SQLSTATE `23514` (`ck_identification_cache_coherence`).

## 4. Honest backfill rule (migration 0051)

Upgrade locks `plants, plant_groups, seed_lots, vegetative_lots` in `SHARE ROW EXCLUSIVE MODE` (matching 0030), backfills 1 row per existing record, then installs triggers:
- `id = uuidv7()` (PostgreSQL 18 native), `botanical_identity_id = record.botanical_identity_id`, `basis = 'unknown'`, `qualifier = 'none'`, `determined_on_* = NULL`, `determined_by = NULL`, `verification_level = NULL`, `remarks = NULL`, `is_backfilled = true`, `superseded_at = NULL`, `created_at = updated_at = record.created_at`, `created_by_user_id = NULL`. **Zero invented dates.**
- **Exact `received_as` rule**: `true` **only** where the record's origin is explicitly external receipt (`plants`/`plant_groups`: `direct_origin_kind IN ('purchased', 'gift_exchange')`; `seed_lots`: `source_kind IN ('purchased', 'purchased_fruit', 'gift_exchange')`; `vegetative_lots`: `source_kind IN ('purchased', 'gift_exchange')`). `false` for propagated records (`originating_*`), `collection_produced`, `self_collected`, `other`, and `unknown`.
- **Downgrade**: drops triggers, functions, and `identifications`. Current `botanical_identity_id` on all four material tables remains intact.

## 5. Exhaustive write-path audit (`botanical_identity_id`)

| Path | Kind(s) | Identification written / behavior |
|---|---|---|
| `plants/service.py::create_plant`, `create_plant_group` | Plant, PlantGroup | Initial row in same tx: `basis='received_label'` + `received_as=True` for `purchased`/`gift_exchange`; `basis='lineage_default'` if `originating_sowing_id`/`propagation_attempt_id`; else `basis='unknown'`, `received_as=False`. Overridable by internal callers. |
| `plants/service.py::extract_plant` (incl. batch split) | Plant | Initial row: `basis='lineage_default'` (inheriting source group's current `qualifier`) when identity matches group, else `basis='unknown'` (`qualifier='none'`); `received_as=False`. |
| `seed_lots/service.py::create_seed_lot` | SeedLot | Initial row: `basis='received_label'` + `received_as=True` for `purchased`/`purchased_fruit`/`gift_exchange`; `basis='lineage_default'` when `collection_produced` with producer; else `basis='unknown'`. |
| `cuttings/service.py::create_lot` (incl. `fast_create`) | VegetativeLot | Initial row: `basis='lineage_default'` (inheriting mother's current `qualifier` when omitted) if `mother_plant_id`/`mother_plant_group_id` set; `basis='received_label'` + `received_as=True` for `purchased`/`gift_exchange`; else `basis='unknown'`. |
| `quick_add/service.py::quick_add` | Plant, PlantGroup | Delegates to `create_plant` / `create_plant_group` with `actor_user_id`; gets initial row automatically. |
| `propagation/service.py::create_plant_from_sowing`, `create_plant_group_from_sowing`, `create_plants_from_sowing_batch` | Plant, PlantGroup | Delegates with `basis='lineage_default'` (inheriting source `SeedLot` qualifier when identity matches `SeedLot`, else `basis='unknown'`), `received_as=False`. |
| `cuttings/service.py::establish` | Plant, PlantGroup | Delegates with `basis='lineage_default'` inheriting `VegetativeLot`'s current `qualifier`, `received_as=False`. |
| `harvests/conversion_service.py::create` | SeedLot | Delegates with `basis='lineage_default'` inheriting producer `Plant`/`PlantGroup`'s current `qualifier` when identity matches, else `basis='unknown'`, `received_as=False`. |
| `import_export/service.py` (IMPORT-001) & `import_wizard/service.py` (Sheet wizard) | SeedLot, Plant, PlantGroup | Uses the same `create_*` initial-row rule (no blanket override): `basis='received_label'` + `received_as=True` only for `purchased`/`purchased_fruit`/`gift_exchange`; otherwise `basis='unknown'`, `received_as=False`. |
| `update_plant`, `update_plant_group`, `update_seed_lot`, `update_lot` (`PUT` edit endpoints) | All 4 | UI edit forms show identity read-only with a "Re-identify…" link. At the API layer, if a caller changes `botanical_identity_id`, supersedes current row and appends a new row (`basis='unknown'`, `qualifier='none'`, `received_as=False`, `created_by_user_id=actor_user_id`). Unchanged identity writes no row. |
| `identifications/service.py` (`POST`/`PATCH`/`DELETE`) | All 4 | Primary path: `POST` supersedes current + inserts new + updates cache & `updated_at` (same-taxon re-ID allowed to confirm/change qualifier; refused only on `reversed` records); `PATCH` edits latest metadata only (not `botanical_identity_id`); `DELETE` removes latest non-backfilled row when a predecessor exists and restores predecessor as current + cache. |
| `cuttings/service.py::delete_lot` (`DELETE /vegetative-lots/{id}`) | VegetativeLot | Deletes lot's `identifications` rows before `database.delete(lot)` in the same tx (rolls back if any FK restricts). |
| `botanical_identities/reconciliation.py::merge_duplicate_identity` | All 4 + Identifications | After repointing the 4 material tables, bulk-updates `identifications.botanical_identity_id` from `duplicate.id` to `survivor.id` (current and historical rows) and records `"identification_ids"` in `evidence["repointed_records"]`. |
| `botanical_identities/service.py::delete_botanical_identity` | Reference guard | Checks `identifications` for references so historical-only references return clean `409` instead of raw FK error. |
| **Reversals audit**: `propagation/reversal.py::reverse`, `plants/service.py::reintegrate_plant`, `harvests/conversion_service.py::reverse`, `bulk/care_service.py::undo_batch` | None mutate identity | **Zero reversal paths overwrite `botanical_identity_id`** (results stay historical `reversed`/`reintegrated` with history intact). `evaluate()` already checks `result_botanical_identity_id` / `source_botanical_identity_id` snapshots; we also block `propagation/reversal.py::evaluate` if a post-receipt identification row exists on a `Plant`/`PlantGroup` result (deleting that latest ID restores eligibility). `evaluate_reintegration` already blocks via `updated_at > receipt.created_at`. |

## 6. API shapes

Explicit per-kind prefixes (matching `events/api.py` and avoiding `check_api_routes.py` wildcard shadowing), all owner-gated for writes (CSRF + owner) and authenticated for reads:
- `GET /api/v1/{plants|plant-groups|seed-lots|vegetative-lots}/{record_id}/identifications` → `IdentificationHistoryResponse { current: IdentificationResponse, items: list[IdentificationResponse], total: int }` (newest first: `created_at DESC, id DESC`).
- `POST /api/v1/{...}/{record_id}/identifications` → `201 Created` (`Location` header), body `IdentificationCreate { botanical_identity_id, basis, qualifier='none', determined_by=None, determined_on=None, verification_level=None, remarks=None, received_as=False }` → `IdentificationResponse`.
- `PATCH /api/v1/{...}/{record_id}/identifications/{identification_id}` → `200 OK`, body `IdentificationUpdate` (same optional metadata fields, **no** `botanical_identity_id`) → `IdentificationResponse`. `409 identification_immutable` for superseded rows.
- `DELETE /api/v1/{...}/{record_id}/identifications/{identification_id}` → `204 No Content`. `409` for `identification_immutable`, `cannot_delete_backfilled_identification`, or `cannot_delete_only_identification`.
- **Additive field on record responses**: `identification_qualifier: IdentificationQualifier = "none"` added to `PlantCommonResponse`, `SeedLotResponse`, and `VegetativeLotResponse` (via single `LEFT JOIN identifications ... AND superseded_at IS NULL`).

## 7. UI sketch (in words)

- **Action bar** (Plant, PlantGroup, SeedLot, VegetativeLot detail pages): add **"Re-identify…"** button opening a `TaskDialog` containing `ReferencePicker` (with WFO search + `UX-ENTRY-002` `IdentityCreateDialog`), `qualifier` select (`Confirmed / none`, `cf. (compare with)`, `aff. (affinity to)`, `sp. (species undetermined)`, `Provisional`), `basis` select (all 10 values with plain labels), `PartialDateField` (`Determined on`), `Determined by` input, `Verification level` select (ITF2 0–4 with plain descriptions), `Received as` checkbox, and `Remarks` textarea.
- **Overview section** (left column of `RecordOverview`): new **"Identification"** card showing the current qualified name, basis, date, determined by, verification level, "Received as" tag (when true), remarks, an **"Edit details"** button (opens metadata-only dialog for the latest row), and a **"History (n)"** toggle expanding the newest-first timeline (each row shows identity + qualifier, basis, date, determined by, remarks, "Backfilled" / "Current" pills; backfilled rows display `"Recorded when the record was created (date of determination unknown)"` rather than a determination date; only the latest non-backfilled row when `n > 1` shows a confirmed **"Remove"** button).
- **Edit forms**: the four record edit forms render botanical identity read-only with a **"Re-identify…"** link next to it so collectors use the Re-identify dialog with an explicit basis.
- **Provisional display**: shared `formatQualifiedName(name, qualifier)` (`Hoya cf. australis`, `Hoya aff. australis`, `Hoya sp.`, `Hoya australis (provisional)`) wired into `recordPresentation.ts`, the four record detail/list components, and labels; `BotanicalIdentity` records themselves remain untouched.

## 8. Risks & Phase 2 scope confirmations

1. **Existing `database_engine` integration tests bypassing services (17 test files scan)**: Several existing real-commit tests insert `Plant`/`PlantGroup`/`SeedLot`/`VegetativeLot` via direct ORM `db.add(...)` + `commit()`. Under the strict deferred `CONSTRAINT TRIGGER`, raw commits without an `Identification` row will fail `ck_identification_cache_coherence`. **Requesting approval** to update only those failing test fixtures in Phase 2 (use service or add an initial `Identification`) rather than weakening the DB guard.
2. **Provisional qualifier on secondary read surfaces**: Adding `identification_qualifier` to the 4 record schemas covers all 4 detail screens, all 4 directories, and labels. Secondary read APIs (`search/`, `events/`, `lineage/`, `collection_views/`) are outside the brief's `Files you may touch`. **Confirm**: keep Phase 2 strictly to the 4 record APIs + `recordPresentation.ts`, or also propagate `identification_qualifier` to `search`/`events`/`lineage`?
3. **Small wiring files implicitly needed**: `backend/alembic/env.py` (register `Identification` model), `backend/src/florabase/api/router.py` (mount router), `backend/src/florabase/botanical_identities/service.py` (reference check in `delete_botanical_identity`), `frontend/src/components/recordPresentation.ts` (provisional title formatting).
4. **Lock ordering**: `merge_duplicate_identity` already updates the 4 parent tables before repointing `identifications`, so parent locks are held before `identifications`'s `BEFORE` trigger runs (no lock inversion).
5. **Golden migration round-trip**: Phase 2 will test `0050 → 0051 → 0050 → 0051` on the golden dataset asserting `count(identifications) == sum(4 material tables)`, zero non-null `determined_on_*`, and `alembic check` clean.
