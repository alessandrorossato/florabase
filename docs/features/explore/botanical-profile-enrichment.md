# Local WCVP BotanicalProfile enrichment & text-field provenance (`BOTANY-003`)

> Summary: Local Kew WCVP profile enrichment (`origin_distribution`, display-only traits) and generic text-field provenance foundation (`BOTANY-003`).

BOTANY-003 is **implemented** (`best-effort`) as the offline half of Option A decided on
2026-12-05 (see [source decisions](botanical-profile-enrichment-sources.md)). It performs **zero
runtime network calls** and builds the generic text-field provenance foundation that future opt-in
online enrichment (`ENRICHMENT-004`) reuses without adding new tables.

## Local WCVP index v2

- `native_range_enrichment/snapshot.py` stores three additional `TEXT NOT NULL` columns on `taxa`
  (`geographic_area`, `lifeform_description`, `climate_description`; empty string allowed) for both
  reviewed releases (`v16` default, `v15` manual CLI) and updates the frozen `SCHEMA` contract in
  `native_range_enrichment/source.py`.
- `Taxon` fields remain unchanged so existing PostgreSQL `wcvp_links.taxon` and
  `native_range_proposals.evidence` rows stay valid and non-stale after upgrading the index.
- On upgrade of an existing `FLORABASE_REFERENCES_SETUP=auto` installation, `reference_setup`
  detects the schema mismatch, marks `wcvp_v16` as `preparing` (while `WcvpSource._connect()`
  raises `SourcePreparingError` instead of a generic error), downloads the pinned ~88 MB `wcvp.zip`
  once, builds and seals the v2 index (~933 MiB / 978,141,184 bytes), and swaps the bundle
  atomically. Manual/`off` setups (v15 or v16) can rebuild in place via the snapshot CLI, which
  recognizes the hardened `LEGACY_SCHEMA_V1` layout for the exact same release.

## Origin & distribution proposals and catalogue auto-fill

- `GET /api/v1/botanical-identities/{id}/profile/enrichment/wcvp` reads the confirmed `WcvpLink`'s
  release (`v16` or `v15`), resolves synonym links to the accepted taxon, and returns:
  - Display-only **Reference traits** (`lifeform_description`, `climate_description`) with Kew WCVP
    and CC BY 3.0 links (never written to PostgreSQL; hidden when WCVP is unavailable, unlinked, or
    both values are empty; remains visible in `FLORABASE_DEMO_READONLY`).
  - Live `origin_distribution` proposal (`status`: `available`, `unchanged`, or `not_available`
    when `geographic_area` is empty — never "absent").
- `POST /api/v1/botanical-identities/{id}/profile/enrichment/apply` (owner-only, CSRF-protected,
  refused in demo read-only) validates `expected_current_hash`, `expected_link_version`,
  `expected_source_record_id`, `expected_source_checksum`, and `action` (`apply` for empty,
  `replace` for populated) under `SELECT ... FOR UPDATE`, returning `409 Conflict`
  (`profile_enrichment_stale`) on drift. **Keep** closes the review dialog without writing.
- In `POST /api/v1/botanical-identities/from-catalog` ([ADR 0016 amendment](../../decisions/0016-catalog-auto-enrichment.md#amendment-2026-12-05--empty-only-origin_distribution-auto-fill-botany-003)),
  when WCVP is `auto_eligible` and the bulk option (**Fill from local reference data**, API field
  `apply_native_range`) is enabled, empty `origin_distribution` is filled inside an inner savepoint
  with identical provenance.

## Generic text-field provenance foundation

Migration `20261208_0057_profile_field_provenance.py` introduces two tables generic across all five
profile text fields (`description`, `origin_distribution`, `cultivation`, `uses`, `warnings`):

1. **`botanical_profile_field_applications`** (immutable, `BEFORE UPDATE OR DELETE` trigger,
   `botanical_identity_id` `ON DELETE RESTRICT`): records `field`, `provider` (`CHECK ('wcvp')`
   now; `ENRICHMENT-004` extends to `'wikipedia'`), `source_record_id`, `source_version`,
   `source_checksum`, `retrieved_at`, `applied_at`, `applied_value_hash`, `previous_value_hash`,
   `action` (`apply`/`replace`), `licence_label`, `licence_url`, `attribution_text`, `source_url`,
   `language`, and `applied_by_user_id`. Blocks identity deletion with `409` like
   `native_range_applications`.
2. **`botanical_profile_field_attributions`** (mutable current state, PK
   `(botanical_identity_id, field)`, FK `botanical_profiles` `ON DELETE CASCADE`): points to
   `application_id` with `modified` boolean.
   - Manual edits via `PUT /profile` keep the attribution and recompute `modified` against
     `applied_value_hash` (reverting to the exact original applied text clears `modified`).
   - Clearing a field removes its attribution row while retaining immutable application history.
   - Explicitly choosing **Replace with my own text** (`clear_attribution_fields`) removes the
     attribution only if the submitted text hash differs from `applied_value_hash` (`422`
     `profile_attribution_verbatim_clear` otherwise).
   - Duplicate-identity merge copies active attributions for any copied profile fields onto the
     survivor while preserving immutable applications on the retired tombstone.
   - Both tables are exported in full data export (`data_export/registry.py`) so licence and
     attribution notices accompany exported profile text.

Cultivation, uses, and warnings remain manual (`BOTANY-004`), online sources remain separate
(`ENRICHMENT-004`), and bulk collection enrichment remains deferred
(`ENRICHMENT-003`). `ENRICHMENT-002` refreshes Wikipedia articles only, never profile fields.
