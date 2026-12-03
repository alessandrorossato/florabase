# ADR 0014: Acquisitions, ITF2 provenance and accession numbers

Status: accepted (`ACQUISITION-001`, batch 16c).

## Context

Botanic-garden practice (ITF2, the International Transfer Format for botanic garden records) groups
the material received together under one **accession**: a number, a provenance type (`W` wild
collected, `Z` propagated from wild material, `G` garden origin, `U` unknown) and, for wild
material, the collector, the collector's number and the permit. Florabase records origin on each
material record (`seed_lots.source_kind`, `plants.direct_origin_kind`, `vegetative_lots.source_kind`,
supplier, order, provenance place and site) and lineage through concrete edges
([lineage-integrity.md](../architecture/lineage-integrity.md)), but had no accession and no way to
say that a seed lot and a plant bought in the same parcel belong together.

The owner chose **model A**: an additive acquisition record that material can point at, without
moving any existing origin data. Supplier, order, place, site and origin kinds stay on the material
record. No PDF or file storage is added for permits.

## Decision

### 1. Schema (`20261129_0054_acquisitions`)

Alembic revision `20261129_0054_acquisitions.py` (`down_revision = "20261129_0053"`, UUIDv7 keys per
[ADR 0004](0004-identifier-strategy.md)) adds:

- **`acquisitions`**: optional `accession_number` (1 to 64 characters, single line, unique
  regardless of case through `uq_acquisitions_accession_number` on `lower(accession_number)`),
  `provenance_type` in `W | Z | G | U` (default `U`), partial `received_on_*` date, `collector`,
  `collector_number`, `permit_reference` (text only), `notes`, `created_by_user_id`
  (`ON DELETE SET NULL`), timestamps.
- **`accession_sequences`**: one counter row per year (`scope_year` 0 when the template has no
  `{year}`), used only by the template allocator.
- **`acquisition_id`** on `plants`, `plant_groups`, `seed_lots` and `vegetative_lots`
  (`ON DELETE RESTRICT`, indexed), with `ck_<table>_acquisition_direct`: a record with a parent
  edge (sowing, rooting attempt, plant group, seed producer, mother specimen) holds no acquisition.
- **`application_settings.accession_template`** with a CHECK that allows exactly one `{seq}` or
  `{seq:0N}` (N 1 to 9), at most one `{year}`, and no other braces.

Every new column is nullable, so existing rows need no backfill. Downgrade fires deferred
constraint checks (`SET CONSTRAINTS ALL IMMEDIATE`), then drops the columns and tables in reverse.

### 2. Accession numbering

A typed number always wins. With no number and a template set, the service allocates with
`INSERT … ON CONFLICT (scope_year) DO UPDATE SET last_value = last_value + 1 RETURNING`, so
concurrent creates serialise on the row and a rolled-back create rolls the counter back. `{year}` is
the year of `received_on` when given, otherwise the current UTC year; each year counts from 1. A
number already taken by a manual entry is skipped (at most 1000 tries, then
`accession_allocation_failed`). Changing the template never renumbers existing acquisitions.

### 3. Inheritance through primary lineage only

Derived records do not store an acquisition; they **show** the nearest ancestor's.
`acquisitions.service.resolve` runs one recursive CTE per page over the primary edges (seed lot →
producer, sowing → seed lot, plant or group → sowing, plant group or rooting attempt, attempt →
cuttings lot, cuttings lot → mother) and stops at the first record with an `acquisition_id`. The
CROSS-001 **pollen edge is deliberately excluded**: a pollen parent's accession is not the
offspring's. A unit test pins the edge list against `lineage._CHILD_EDGES` minus pollen. Every
material list and detail response carries
`acquisition: {id, accession_number, provenance_type, inherited, source_kind, source_id} | null`.

### 4. API and writes

- `/api/v1/acquisitions`: list (`q` over accession, collector and collector number;
  `provenance_type`), `accession-preview`, create, detail with directly linked materials, update,
  delete (409 `acquisition_in_use` while linked).
- Links are explicit per-kind routes, `PUT|DELETE /api/v1/acquisitions/{id}/{plants|plant-groups|seed-lots|vegetative-lots}/{record_id}`.
  `PUT` on a linked record moves it. Derived records are refused with 409
  `acquisition_on_derived_record`, mirroring the CHECK.
- Material **create** payloads (plain create, purchase-lot create from an Order, cuttings
  fast-create) accept `acquisition_id` or an inline `acquisition`, never both, in the same
  transaction. Material **update** payloads do not take them; an update that would give a linked
  record a parent edge is refused with `acquisition_on_derived_record` (unlink first).
- Search gains the `acquisition` kind; data export gains `acquisitions` (`accession_sequences` is
  excluded as a derivable counter).

### 5. Forms: "Where did it come from?"

Create forms for plants, plant groups, seed lots and cuttings open with one question. Each answer
maps only to the origin columns the record already had, so the payloads equal the old ones:

| Answer | Seed lot `source_kind` | Plant / group `direct_origin_kind` | Cuttings `source_kind` |
|---|---|---|---|
| Bought | `purchased` (`purchased_fruit` with "Seeds from purchased fruit") | `purchased` | `purchased` |
| Gift or swap | `gift_exchange` | `gift_exchange` | `gift_exchange` |
| My own seed or cutting | `collection_produced` (`self_collected` with "collected outside my collection") | `collection_produced`, or a recorded Sowing | `collection_produced` + mother |
| Collected in the wild | `self_collected` | `other`, empty detail | `self_collected` |
| Unknown | `unknown` | `unknown` | `unknown` |
| Something else… | `other` + detail | `other` + detail | `other` + detail |

"Collected in the wild" always records a `W` acquisition with collector, collector number and
permit. Other answers record one only when the collapsed "Accession details" get a number or an
ITF2 type (suggested `G` for My own, `U` otherwise). A plant shown as `other` with no detail and its
own `W` acquisition reads "Collected in the wild", never "Other". Edit forms keep their fields and
add an Acquisition row with Change… and Unlink (read-only when inherited). Labels add one
`Accession:` metadata line.

## Consequences

- No origin data moved, and no new origin enum value was added; the wild plant mapping relies on
  the `W` acquisition. A `wild_collected` origin kind remains possible later.
- Converting a linked direct record into a derived one fails until the link is removed.
- Inheritance costs one extra query per material page (performance tests count it).
- Quick add and import are unchanged; import of accessions is left to a later feature.

## Alternatives considered

- **Model B** (move supplier, order and provenance onto the acquisition): cleaner ITF2 shape, but a
  large data migration and a rewrite of every origin screen, rejected for beta.
- **Storing inherited acquisitions on derived records**: denormalised and stale after lineage
  corrections; rejected in favour of resolving through lineage.
- **Following the pollen edge**: would give a crossed seedling two accessions; rejected.
