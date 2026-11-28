# ADR 0012: Identification history and provisional IDs

Status: proposed (`IDENTIFICATION-001`, batch 16a).

## Context

In living plant and seed collections, botanical determinations are hypotheses that evolve over time.
A collector routinely acquires material under a vendor or donor label (for example *Hoya carnosa*),
holds an uncertain working name (*Hoya* cf. *australis*, *Hoya* sp.), and later re-identifies the
specimen from flowers, fruit, reference keys, expert review, or DNA.

Previously, `Plant`, `PlantGroup`, `SeedLot`, and `VegetativeLot` stored only a single mutable
`botanical_identity_id` foreign key. Editing that field silently overwrote the earlier name, losing
what the material was received as, when and why it was re-identified, and whether the current
determination is provisional or verified. Conversely, encoding qualifiers such as `cf.` or `aff.`
onto `BotanicalIdentity` would pollute the shared reference catalog because certainty is a property
of a specific specimen's determination, not of the taxon itself.

## Decision

### 1. Append-only `identifications` table scoped to material records

- Introduce an `identifications` table (Alembic revision `20261128_0051`, UUIDv7 primary key per
  [ADR 0004](0004-identifier-strategy.md)) targeting exactly one material record via four explicit
  nullable foreign keys (`plant_id`, `plant_group_id`, `seed_lot_id`, `vegetative_lot_id`,
  `ON DELETE RESTRICT`, `num_nonnulls(...) = 1`).
- `Sowing`, `PropagationAttempt`, and `Harvest` derive botanical identity from their parent record
  and do not own independent identifications.
- Each row records `botanical_identity_id` (`ON DELETE RESTRICT`), optional `determined_by`,
  optional Florabase `PartialDate` (`determined_on_*`), `basis` (`unknown`, `received_label`,
  `lineage_default`, `morphology`, `flowers`, `fruit`, `dna`, `expert`, `reference_key`, `other`),
  `qualifier` (`none`, `cf`, `aff`, `sp`, `provisional`), optional ITF2 `verification_level` (`0`–`4`),
  optional `remarks`, `received_as`, `is_backfilled`, `superseded_at`, UTC `created_at` /
  `updated_at`, and optional `created_by_user_id` (`ON DELETE SET NULL`).
- Exactly one current row (`superseded_at IS NULL`) per material record is enforced by four partial
  unique indexes (`uq_identifications_current_*`).

### 2. Retain `botanical_identity_id` on material records as a DB-guarded cache

- `plants`, `plant_groups`, `seed_lots`, and `vegetative_lots` keep their non-null
  `botanical_identity_id` column as the current-identification cache so existing queries, lists,
  search, lineage, labels, and filters keep working without rewriting read paths.
- Services update `identifications` and the cached `botanical_identity_id` in the same transaction
  under a `FOR UPDATE` lock on the target material record.
- A `BEFORE` trigger on `identifications` locks the target row and forbids reassigning target FKs
  or `is_backfilled`. A `DEFERRABLE INITIALLY DEFERRED` `CONSTRAINT TRIGGER` on the four material
  tables and `identifications` (matching the existing `harvests` / `harvest_seed_conversions`
  aggregate-coherence pattern) rejects any committed transaction where an existing material record
  lacks a current `Identification` row or where its cached `botanical_identity_id` differs from
  that current row.

### 3. Re-identification vs correction vs legacy edit paths

- **Re-identification (`POST /api/v1/{kind}/{id}/identifications`)** is the primary path: it
  supersedes the current row, inserts a new current row with basis, qualifier, date, and determiner,
  and updates the cached `botanical_identity_id`. Re-identifying to the same taxon is permitted
  (for example, confirming a `cf.` specimen from flowers).
- **Correction**: `PATCH` edits metadata only on the current row (never `botanical_identity_id`).
  `DELETE` is permitted only on the current non-backfilled row when a predecessor exists, restoring
  the immediately preceding row as current and restoring the cached `botanical_identity_id`.
  Superseded historical rows are immutable.
- **Legacy edit endpoints (`PUT`)**: in the UI, the four record edit forms display botanical
  identity read-only with a **Re-identify…** link so collectors record a basis. For API
  compatibility, changing `botanical_identity_id` through an existing `PUT` endpoint appends a new
  `Identification` row (`basis = 'unknown'`, `qualifier = 'none'`) instead of silently overwriting
  history.

### 4. Honest backfill, lineage independence, merges, and reversals

- Migration `0051` creates one `is_backfilled = true` row per existing material record from its
  current `botanical_identity_id` with `basis = 'unknown'`, `qualifier = 'none'`, `determined_on =
  NULL`, `determined_by = NULL`, and `received_as = true` only for explicitly externally received
  origins (`purchased`, `purchased_fruit`, `gift_exchange`). No determination dates are invented.
- Offspring records remain taxonomically independent: propagation, extraction, cutting
  establishment, and harvest conversion each write an initial `Identification` row on the child
  with `basis = 'lineage_default'` (inheriting the source's current provisional qualifier only when
  the child identity equals the parent's current identity; otherwise `qualifier = 'none'`). Imports
  (`IMPORT-001` and the sheet wizard) follow the same origin-based initial-row rule as `create_*`
  (`basis = 'received_label'` and `received_as = true` only for `purchased`, `purchased_fruit`, or
  `gift_exchange`; otherwise `basis = 'unknown'` and `received_as = false`).
- `TAXONOMY-001` duplicate identity merge (`merge_duplicate_identity`) repoints both current and
  historical `identifications` rows from duplicate to survivor and records `identification_ids` in
  its reconciliation evidence. Deleting a `BotanicalIdentity` still referenced by any
  identification row is rejected (`409`).
- Existing reversal paths do not overwrite `botanical_identity_id`; propagation reversal guards
  block reversing a `Plant`/`PlantGroup` creation after post-receipt re-identification (and become
  eligible again if that latest identification is deleted).

### 5. Provisional display without changing `BotanicalIdentity`

- `BotanicalIdentity` stores only clean taxon names. The current record's `qualifier` is exposed
  additively as `identification_qualifier` on material record responses and rendered next to the
  taxon name wherever the record title is shown (for example *Hoya* cf. *australis*, *Hoya* aff.
  *australis*, *Hoya* sp., or *Hoya australis* (provisional)).

## Consequences

- Collectors retain full determination provenance ("bought as X, re-identified as Y from flowers")
  and visible provisional status without breaking existing list, filter, search, lineage, or label
  queries.
- The strict deferred `CONSTRAINT TRIGGER` prevents silent cache drift across application code and
  SQL maintenance, at the cost of requiring every committed insert into the four material tables
  (including real-commit integration tests) to create a matching `Identification` row.
- Downgrading migration `0051` drops `identifications` and the coherence triggers while preserving
  each record's latest `botanical_identity_id`.
