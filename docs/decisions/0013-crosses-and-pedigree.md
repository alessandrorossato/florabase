# ADR 0013: Crosses (pollinations), external parents, and two-parent pedigree

Status: accepted (`CROSS-001`, batch 16c).

## Context

Florabase's concrete-edge lineage model (`LINEAGE-002`, `LINEAGE-003`, `LINEAGE-004`, and
[lineage-integrity.md](../architecture/lineage-integrity.md)) tracks material descent along the seed
producer line (`Plant` / `PlantGroup` → `SeedLot` → `Sowing` → `Plant` / `PlantGroup`, plus
cuttings and group extractions). That model records one producer per collection-produced seed lot,
which is sufficient for open-pollinated or single-parent seed saving, but cannot record deliberate
crosses, name a pollen parent (inside or outside the collection), or display a two-parent pedigree.

At the same time, Florabase must preserve its concrete-edge discipline: shared botanical identity
never implies parentage, existing linear upstream paths must stay unambiguous and bounded, and no
cycle may be formed through either parent line.

## Decision

### 1. `external_parents` and `crosses` tables (`20261129_0053`)

Alembic revision `20261129_0053_crosses.py` (`down_revision = "20261129_0052"`, UUIDv7 primary keys
per [ADR 0004](0004-identifier-strategy.md)) adds:

- **`external_parents`**: reusable named pollen donors outside the collection (`name` with
  case-insensitive uniqueness on `lower(name)`, optional `botanical_identity_id` `ON DELETE
  RESTRICT`, optional `notes`, `created_by_user_id` `ON DELETE SET NULL`).
- **`crosses`**: one recorded pollination event per row:
  - Exactly one seed parent (`seed_plant_id` XOR `seed_plant_group_id`, both `ON DELETE RESTRICT`).
  - `pollen_kind` in `('plant', 'plant_group', 'external', 'open', 'unknown', 'self')`, guarded by a
    `CHECK` constraint requiring the matching pollen foreign key (`pollen_plant_id`,
    `pollen_plant_group_id`, or `pollen_external_parent_id`) to be non-null and all other pollen
    columns to be null.
  - A non-self `CHECK` constraint using explicit `IS NULL` / `<>` predicates
    (`(pollen_plant_id IS NULL OR seed_plant_id IS NULL OR pollen_plant_id <> seed_plant_id)` and
    the matching group clause) so a self-pollination is always recorded as `pollen_kind = 'self'`
    rather than a self-edge. (PostgreSQL `IS DISTINCT FROM` evaluates to `false` when both columns
    are `NULL`, so explicit `IS NULL` / `<>` logic is required.)
  - Required partial `occurred_on_*` (`year`, `month`, `day`, `precision`), optional `code` and
    `notes`, and `status` in `('pollinated', 'set', 'failed', 'harvested')`.

### 2. Linking `seed_lots` to a cross and harvest-conversion reversal (R1)

- `seed_lots` gains a nullable `cross_id` foreign key (`ON DELETE RESTRICT`) plus composite foreign
  keys (`(cross_id, producer_plant_id)` → `crosses(id, seed_plant_id)` and
  `(cross_id, producer_plant_group_id)` → `crosses(id, seed_plant_group_id)`) backed by unique
  constraints on `crosses`. PostgreSQL therefore enforces that a seed lot's `cross_id` can only
  reference a cross whose seed parent is that exact producer.
- Linking a non-reversed seed lot to a cross (during harvest-to-seed-lot conversion or via
  `update_seed_lot`) promotes the cross's `status` to `harvested`.
- **Ruling R1 (reversal and unlinking):** When a harvest-to-seed-lot conversion is reversed,
  `seed_lots.cross_id` is **retained** on the reversed seed lot as historical evidence, and the
  cross's `status` is recomputed: if no non-reversed seed lot remains linked to that cross, `status`
  returns from `harvested` to `set`. Clearing `cross_id` explicitly through `update_seed_lot`
  likewise recomputes `status` (`harvested` → `set`), while omitting `cross_id` from
  `model_fields_set` preserves the existing link.
- Propagation reversal and plant reintegration check for referencing crosses and block compensation
  while a cross depends on the record.

### 3. Lineage roles, cycle guard, and two-parent pedigree (R2)

- **Linear upstream path unchanged on the seed line:** Existing upstream lineage traversal continues
  to walk the single seed-producer line so the linear path stays unambiguous; each seed-lot node
  gains an additive `cross` evidence block when `cross_id` is set.
- **Edge `role` across descendants, identity graph, and export:** Descendant edges, identity
  lineage graphs, and data export carry the `role` attribute (`seed` / `pollen` / `NULL`). These
  column names and values are part of the stability contract for downstream batch features
  (`ACQUISITION-001`, migration `0054`).
- **Two-parent pedigree endpoint:** `GET /api/v1/{plants|plant-groups|seed-lots}/{id}/pedigree`
  (`generations=2..6`, default `4`) returns a bounded two-parent graph (`members` keyed by
  `"kind:uuid"`, `links` with roles `seed`, `pollen`, `clone`, `group`, `origin`, plus `leaf`
  descriptors for external/open/unknown/self/unrecorded parents and a `truncated` flag). It runs in
  at most 9 SQL statements independent of depth (one recursive CTE, bounded per-type summary
  batches, one cross batch, and one external-parent batch).
- **Database cycle guard:** `florabase_lineage_has_cycle` is extended to walk both seed-producer
  edges and pollen edges (`seed_lots.cross_id` → `crosses.pollen_plant_id` /
  `pollen_plant_group_id`). Statement-level advisory locks and row-level cycle triggers cover
  `seed_lots` (including `cross_id`) and `crosses` (`pollen_*`; a cross's seed parent cannot drift
  from its lots' producer because of the composite foreign keys). Downgrade restores the exact
  `20261120_0047` cycle function and `seed_lots` triggers.
- **Visited-set reachability, not path enumeration (review F1):** with two parents per seed lot an
  inbred line reconverges, and the `0047` walk (every path, `UNION ALL` with a path array) doubles
  its work with each sib-mated generation (1.3 s per write measured at generation 14). Because the
  triggers run for each changed row and the lineage was acyclic before the statement, every new
  cycle passes through that row, so the guard only asks whether the subject is reachable from its
  own parents. The recursive CTE uses `UNION` on `(kind, id)`, so it ends on cycles and stays
  linear in the ancestors reached. The service guard (`validate_source_assignment`) asks the same
  question with the same shape; the ordered seed-line walk used for display is unchanged. An
  integration test builds 20 sib-mated generations and bounds the last generation's writes.

### 3a. Manual cross status (review F2, F3)

- **Correction-friendly manual status (F2):** while no non-reversed seed lot is linked, the manual
  status may move freely among `pollinated`, `set` and `failed` (for example `set` → `pollinated`).
  The design's transition list describes the usual flow, not an enforced state machine: the status
  records the grower's current judgement and must be easy to correct. `harvested` is never set
  manually; it follows linked live seed lots.
- **`failed` with only reversed lots (F3):** when every linked seed lot is reversed, the cross may be
  set to `failed` and still lists those reversed lots as history (R1 keeps `cross_id`). This is
  intended: the reversal says the harvest did not stand, and the reversed lots remain evidence.
  A new link to a `failed` cross is still refused (`cross_failed`).

### 4. ADR numbering (R3)

- `CROSS-001` owns ADR `0013` (`0013-crosses-and-pedigree.md`).
- `ACQUISITION-001` (migration `0054`) is reserved ADR `0014` and stacks directly on `0053`.

## Consequences

- Collectors can record controlled pollinations, reuse external pollen parent names, link harvested
  seed lots to a cross, and inspect multi-generation two-parent pedigrees without inventing
  inferred parentage or breaking existing linear ancestry views.
- Reversing a harvest conversion preserves historical cross attribution while keeping cross status
  honest (`harvested` → `set` when no active seed lot remains).
- Cycle prevention holds atomically across both seed and pollen lines under concurrent writes.
