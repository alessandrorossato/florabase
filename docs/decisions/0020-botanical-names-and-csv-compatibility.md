# ADR 0020: Botanical names model and CSV compatibility rule

Status: accepted (`NAMES-001`, `IMPORT-003`, beta.14 / batch 17a).

## Context

Florabase stored a single `common_name` string on `botanical_identities`, had no structured fields
for taxon authorship, ICNCP cultivar groups, or commercial trade names, and had no optional
geographic place on `suppliers`. Meanwhile, the per-type CSV importer (`IMPORT-001`) rejected any
file whose header set differed from the full template, making additive evolution of CSV columns
impossible without breaking existing templates and operator spreadsheets.

## Decision

### 1. Schema (`20261208_0056_botanical_names_and_supplier_place`)

One Alembic migration (`down_revision = "20261205_0055"`, UUIDv7 keys per
[ADR 0004](0004-identifier-strategy.md)) adds:

- **`botanical_identity_common_names`**: `id`, `botanical_identity_id` (`ON DELETE CASCADE`,
  indexed), `name` (1–160 chars, normalized single-line text, no control characters), `language`
  (nullable 2- or 3-letter lowercase BCP 47 primary tag `^[a-z]{2,3}$`), `is_preferred` (boolean,
  default `false`), `source` (`operator` | `gbif` | `import`), `created_at`. Enforces unique
  `(botanical_identity_id, lower(name), language)` with `NULLS NOT DISTINCT` and a partial unique
  index for at most one preferred row per `(botanical_identity_id, language)` with
  `NULLS NOT DISTINCT`.
- **Backfill**: each existing non-null `botanical_identities.common_name` migrates as one
  preferred row with `language = NULL` and `source = 'operator'`. Settings → Data sources offers a
  one-click bulk tool to preview the count of unlabelled common names and assign a chosen language
  (deduplicating any existing `(identity, name, target_language)` pairs and preserving existing
  preferred flags). No new application setting is added.
- **New nullable columns on `botanical_identities`**: `authorship` (≤255; auto-filled from WFO
  evidence on link confirmation when empty, editable thereafter), `trade_name` (≤120; displayed as
  secondary text), and `cultivar_group` (≤120; displayed per ICNCP between scientific name and
  quoted cultivar, e.g. `Brassica oleracea Capitata Group ‘Cuor di bue’`, quotes added by display
  and never stored). None of these columns enter the identity uniqueness key.
- **Supplier place**: nullable `suppliers.geographic_place_id` (`ON DELETE RESTRICT`, indexed).

### 2. Display cache and legacy write rule

- `botanical_identities.common_name` remains as a deterministic display cache that never depends
  on the request's UI language: first preferred row ordered by
  `(language NULLS LAST, created_at, id)`, else first row in that order, else `NULL`.
- The frontend chooses the locale-appropriate common name via `preferredCommonName(identity,
  locale)` with `common_name` fallback.
- On `PUT /api/v1/botanical-identities/{id}`, when `common_names` is omitted and only `common_name`
  is sent (legacy write), Florabase updates the current cache-source preferred entry's name (or
  inserts one preferred `NULL`-language entry if none exists) and never deletes other common names.

### 3. CSV compatibility from 1.0

- Each per-type CSV kind splits its import headers into **required** and **optional** columns.
  Header presence is checked only for required columns; missing optional columns are treated as
  blank for every row without changing any row-level validation. Unknown and duplicate headers
  remain errors. Templates and examples continue emitting every import column.
- Within 1.x, Florabase may add optional columns and new enum values; names, meanings, units, and
  accepted values of existing columns never change. Newer files may be rejected by older releases.
- `IMPORT-003` adds optional columns for `botanical-identities` (`authorship`, `wfo_id`,
  `synonyms`, `common_names`, `trade_name`, `cultivar_group`), `suppliers`
  (`geographic_place_ref`), `seed-lots` (`order_ref` and `ACQUISITION-001` fields), and
  `plants`/`plant-groups` (`ACQUISITION-001` fields), plus two new CSV kinds: `provenance-sites`
  and `orders` (`supplier_ref` required).
- The full data export ZIP (`DATA-EXPORT-001`) is database-shaped, versioned by its manifest, and
  explicitly outside this CSV compatibility guarantee.

## Consequences

- Pre-`IMPORT-003` CSV templates continue to import unchanged.
- Round-trip export → import → export is verified for all 8 CSV kinds.
- Multilingual common names, ICNCP cultivar groups, trade names, and authorship are searchable in
  global Search and Explore while preserving exact-scientific-name-first ranking.
