# ADR 0016: Narrow catalogue auto-enrichment exception (`CATALOG-001`)

Status: accepted (`CATALOG-001`, batch 16e).

## Context

Florabase treats external and local reference datasets (WFO, Kew WCVP, GBIF) as **proposal-based** by default ([user guide](../user-guide/reference-data.md), [ADR 0007](0007-accepted-name-reconciliation.md)): for an existing `BotanicalIdentity`, a reference source proposes a link or native range and the owner explicitly reviews and confirms each write. That rule protects manually curated collection records, cultivar distinctions, and hand-entered native ranges from silent overwrites or heuristic mismatches.

With `CATALOG-001`, the owner can browse the locally provisioned, SHA-256-sealed WFO 2026-06 index (1.66M names) and select one or more taxa to add directly to their collection via **Add to collection** (`POST /api/v1/botanical-identities/from-catalog`). Requiring the owner to re-confirm WFO, then manually confirm WCVP, then manually propose and apply native ranges one-by-one for every freshly added catalogue entry would add repetitive multi-step friction for a case where:

1. The owner has **already explicitly selected** the exact WFO taxon ID from the catalogue.
2. The `BotanicalIdentity` is **brand new** — it has no pre-existing manual native ranges, notes, or links that could be overwritten.
3. All data comes exclusively from locally installed, checksum-verified reference snapshots (WFO 2026-06 and Kew WCVP v16), with **zero network calls**.

## Decision

Introduce a deliberate, **narrow exception** to the "external data is only a proposal" rule, scoped strictly to `POST /api/v1/botanical-identities/from-catalog`:

### 1. Explicit WFO confirmation by catalogue selection

- Picking a WFO taxon ID in the catalogue constitutes the owner's explicit confirmation of the `WfoLink` for the newly created identity (if a synonym is chosen, confirmation resolves to its accepted WFO taxon, as shown in the catalogue row).
- The write flows through the existing `taxonomy.service.confirm()` path and records full immutable provenance in `wfo_links.evidence`, including `"method": "catalog_selection"`, the WFO release version, archive checksum, taxon record, classification path, and `identity_updated_at`.
- Existing identities with colliding names are **never** auto-linked or duplicated: name collisions return `conflict` so the owner can explicitly invoke the existing `PUT /api/v1/botanical-identities/{id}/taxonomy/link` confirmation flow.

### 2. Strictly gated WCVP auto-linking and empty-only native-range application

- After creating the identity and confirming its `WfoLink`, Florabase runs the existing deterministic `botanical_matching` classifier (`classifier.py` + `combine_identity_outcomes`) on the WFO accepted name against the local WCVP v16 snapshot (no fuzzy fallback).
- **Only** when the classifier returns `outcome == "auto_eligible"` (`auto_confirm_eligible=True`, unique exact accepted species/infraspecific match with no cross-source conflict and no synthetic Golden fixture evidence) does Florabase:
  1. Confirm the `WcvpLink` through `native_range_enrichment.service.confirm_link()`.
  2. Generate the frozen `NativeRangeProposal` through `native_range_enrichment.service.propose()`.
  3. If the owner kept the bulk option `apply_native_range=True` **and** the identity's recorded native range is empty **and** the proposal contains at least one mappable `ADD` place, apply the proposal through the existing `native_range_enrichment.service.apply()` service.
- Any other WCVP outcome (`review_required`, `ambiguous`, `ineligible`, `no_match`, cross-source `conflict`, `source_unavailable`, or `source_disabled` when the owner switched WCVP off) creates **no** `WcvpLink`, **no** proposal, and **no** native-range write; the identity is still created with its confirmed `WfoLink` and surfaced for manual review.

### 3. Boundaries that remain unchanged

- **Only catalogue-created identities**: manual identity creation, CSV/XLSX imports, edits, and existing identities keep the strict manual proposal-and-confirm workflow.
- **No cultivar identities**: the catalogue never creates cultivar identities (`cultivar_name` is always `NULL`); cultivar entries remain manual.
- **Only empty fields**: native ranges are never overwritten, merged into non-empty ranges, or removed automatically.
- **Local-only**: zero outbound network calls. GBIF linking, occurrence prefetch, descriptions, media, and common names remain out of scope.
- **Full provenance & standard undo**: every applied range carries the standard frozen `NativeRangeProposal` and immutable `NativeRangeApplication` provenance rows. The owner undoes links or applied ranges through the existing **Unlink WFO**, **Unlink WCVP**, and **Native range removal** controls without any special-case mechanism.
- **Owner-only, CSRF-protected, read-only in demo**: `POST /api/v1/botanical-identities/from-catalog` requires an authenticated owner with valid CSRF/Origin (or Bearer device session) and is rejected under `FLORABASE_DEMO_READONLY`.

## Consequences

- **Positive**: Adding 1 to 200 species from the local WFO catalogue yields immediately classified, WCVP-linked, native-range-populated identities in one action while preserving every existing provenance invariant and service boundary.
- **Positive**: Ambiguous, conflicting, non-exact, or higher-rank WCVP cases fail safe to manual review with zero silent guessing.
- **Trade-off**: An identity whose WCVP native range was applied via `apply()` holds an immutable `NativeRangeApplication` row (`ON DELETE RESTRICT`), matching manual Apply behavior; skipping `apply()` when there are zero mappable `ADD` places avoids unnecessary delete restrictions on unmapped taxa.
- **Trade-off**: Two documentation surfaces (`docs/user-guide/reference-data.md` and the CATALOG-001 feature guide) must explicitly explain this narrow exception so operators understand why catalogue additions auto-apply empty native ranges while manual entries stay proposal-only.

## Amendment (2026-12-05) — Empty-only `origin_distribution` auto-fill (`BOTANY-003`)

- Status: accepted (`BOTANY-003`, batch 16f / `beta.15`).
- **Context:** `BOTANY-003` adds `geographic_area` to the local Kew WCVP SQLite index and
  introduces generic text-field provenance (`botanical_profile_field_applications` and
  `botanical_profile_field_attributions`). Brand-new identities created via
  `POST /api/v1/botanical-identities/from-catalog` that already satisfy the strict WCVP
  `auto_eligible` gate have an empty `origin_distribution` field and a confirmed local WCVP link.
- **Decision:** Reuse the existing single bulk option (`apply_native_range: bool = True`, labelled
  **"Fill from local reference data"** in the catalogue UI) to cover both empty-only native ranges
  and empty-only `BotanicalProfile.origin_distribution`:
  1. Immediately after the native-range step on an `auto_eligible` entry, inside its own inner
     savepoint (`database.begin_nested()`), read `geographic_area` from the confirmed local WCVP
     v16 taxon (normalizing with the existing profile text rules).
  2. If `origin_distribution` is empty and the normalized WCVP value is non-empty, write
     `BotanicalProfile.origin_distribution` together with the exact same immutable
     `BotanicalProfileFieldApplication` (`action="apply"`) and
     `BotanicalProfileFieldAttribution` (`modified=False`) provenance rows produced by a manual
     Apply, and report `origin_distribution_status="applied"` in `BulkCatalogAddEntry`.
  3. If `geographic_area` is empty, skip writing (creating no empty `BotanicalProfile` and no
     `botanical_profile_field_applications` row, avoiding unnecessary delete restrictions) and report
     `origin_distribution_status="not_available"`.
  4. If the bulk toggle is off, report `origin_distribution_status="skipped_by_option"`.
- **Unchanged boundaries:** Applies strictly to newly created catalogue identities when WCVP is
  `auto_eligible` (zero network, empty-only, no cultivar auto-fill, read-only demo rejected).
  Display-only traits (`lifeform_description`, `climate_description`) are never copied into
  `BotanicalProfile`. Manual edits to the filled text preserve CC BY 3.0 attribution with
  `modified=true`; clearing the field or choosing **Replace with my own text** removes the active
  attribution while keeping immutable provenance history.
