# CROSS-001 — Crosses (pollinations), external parents and pedigree design

> Summary: Approved design and Phase 1 rulings for recording crosses, pollen lineage edges, and bounded two-parent pedigrees (`CROSS-001`, batch 16c).

This note captures the implemented design for `CROSS-001` (migration `20261129_0053_crosses.py`,
[ADR 0013](../../decisions/0013-crosses-and-pedigree.md)).

## Scope and Phase 1 rulings

- **R1 (Harvest-conversion reversal):** Reversing a harvest-to-seed-lot conversion keeps
  `seed_lots.cross_id` on the reversed lot as historical truth and recomputes the cross's `status`.
  When no non-reversed seed lot remains linked, `status` returns from `harvested` to `set`.
  Explicitly clearing `cross_id` through `update_seed_lot` applies the same recomputation; omitting
  `cross_id` from `model_fields_set` preserves the existing link.
- **R2 (Lineage roles and two-parent view):** The linear upstream path stays on the seed line, with
  a `cross` evidence block on each linked seed-lot node. Descendants, the identity graph, and data
  export carry `role` (`seed` / `pollen` / `NULL`). The two-parent view lives in the dedicated
  pedigree endpoint (`GET /api/v1/{plants|plant-groups|seed-lots}/{id}/pedigree?generations=2..6`).
  The database cycle guard (`florabase_lineage_has_cycle`) walks both seed and pollen edges.
- **R3 (ADR numbering and stacking stability):** `CROSS-001` owns ADR `0013`; `ACQUISITION-001`
  (migration `0054`) is reserved ADR `0014` and stacks on `0053`. The `role` column name and its
  values (`seed` / `pollen` / `NULL`) are stable and must not be renamed.

## Database schema (`20261129_0053`)

- **`external_parents`**: `id` (UUIDv7), `name` (1–255 trimmed single-line, unique on
  `lower(name)`), nullable `botanical_identity_id` (`RESTRICT`), nullable `notes`, `created_at`,
  `updated_at`, `created_by_user_id` (`SET NULL`).
- **`crosses`**: `id` (UUIDv7), nullable `code` (1–64), `seed_plant_id` XOR `seed_plant_group_id`
  (`RESTRICT`), `pollen_kind` (`plant` | `plant_group` | `external` | `open` | `unknown` | `self`),
  nullable `pollen_plant_id`, `pollen_plant_group_id`, `pollen_external_parent_id` (`RESTRICT`),
  required partial `occurred_on_*`, `status` (`pollinated` | `set` | `failed` | `harvested`),
  nullable `notes`, timestamps, `created_by_user_id`.
  - **Not-self CHECK (`NOT_SELF_BY_ID_CHECK`):** Uses explicit `IS NULL` / `<>` logic
    (`(pollen_plant_id IS NULL OR seed_plant_id IS NULL OR pollen_plant_id <> seed_plant_id)` and
    the matching group clause) rather than `IS DISTINCT FROM`, because `IS DISTINCT FROM` evaluates
    to `false` when both columns are `NULL` (for example on a PlantGroup seed parent or an external
    pollen parent).
- **`seed_lots.cross_id`**: nullable FK to `crosses.id` (`RESTRICT`), plus composite FKs
  `(cross_id, producer_plant_id)` → `crosses(id, seed_plant_id)` and
  `(cross_id, producer_plant_group_id)` → `crosses(id, seed_plant_group_id)` enforcing that the
  cross's seed parent matches the seed lot's producer.
- **Lineage triggers:** `florabase_lineage_has_cycle` adds the pollen edge join from `seed_lots`
  through `crosses` to `pollen_plant_id` / `pollen_plant_group_id`. `seed_lots` triggers include
  `cross_id`; `crosses` installs statement-level lock and row-level cycle triggers. Downgrade
  restores the exact `0047` function and `seed_lots` triggers. After review F1 the function is a
  visited-set reachability check (recursive `UNION` on `(kind, id)` from the subject's parents)
  instead of path enumeration, so reconverging inbred lines stay linear; the service guard uses the
  same shape. See ADR 0013 §3.

## Backend API and pedigree

- `backend/src/florabase/crosses/`: CRUD for `/api/v1/crosses` (create, list with parent/seed/status
  filters, detail, optimistic-lock `PUT`, delete guard) and `/api/v1/external-parents` (search/list
  and inline creation/reuse).
- `backend/src/florabase/lineage/pedigree.py`: `GET /api/v1/{plants|plant-groups|seed-lots}/{id}/pedigree?generations=2..6`
  (default 4), executing in at most 9 statements.
  - Member keys are `"kind:uuid"`.
  - Pedigree link roles cover `seed`, `pollen`, `clone` (cutting from mother), `group` (extracted
    from a `PlantGroup`), and `origin` (direct origin / single-parent link where no separate seed
    and pollen split applies).
  - Non-collection pollen parents (`external`, `open`, `unknown`, `self`) and unrecorded parents
    render as explicit `leaf` descriptors. Repeated ancestors are emitted once with their parents
    and noted in the UI; deeper recorded generations set `truncated: true`.
- `harvests/conversion_service.py`: accepts optional `cross_id` on conversion and applies R1 status
  recomputation on reversal.
- `propagation/reversal.py` & `plants/service.py`: block propagation reversal and plant
  reintegration when a cross references the record.
- `data_export/registry.py` & `service.py`: register `external_parents` and `crosses` and include
  the lineage `role` column.

## Frontend UX

- `frontend/src/crosses/CrossDialog.tsx`: "Record a cross…" modal opened from active Plant and
  PlantGroup pages; locks the current record as seed parent and supports all six pollen kinds,
  including case-insensitive datalist reuse of external parent names.
- `frontend/src/crosses/CrossesCard.tsx`: Overview card on Plant and PlantGroup showing crosses in
  both seed and pollen roles, linked seed lots (noting reversed lots), and inline status changes for
  non-harvested crosses.
- `frontend/src/harvests/ConversionDialog.tsx`: optional "From a cross?" select populated with
  `seedOnly` crosses (`pollinated`, `set`, `harvested`) for the harvest producer; hidden when none
  exist.
- `frontend/src/seed-lots/SeedLotScreen.tsx`: "Cross" fact group in Overview and `PedigreePanel` in
  the Lineage tab.
- `frontend/src/crosses/PedigreePanel.tsx`: generations selector (`2`–`6`), recursive tree/list
  rendering both parents, leaves, "Shown above; see its parents there." for repeated ancestors, and
  the truncation note.
