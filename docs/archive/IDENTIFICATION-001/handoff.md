# IDENTIFICATION-001 — Implementation Handoff (Batch 16a)

- **Feature ID:** `IDENTIFICATION-001`
- **Branch:** `feat/identification-001` (from `origin/main` `524da276`)
- **Writer:** `neon-identification-001`
- **Migration owned:** `20261128_0051_identification_history.py` (`down_revision = "20261125_0050"`)
- **Release scope proposal:** `"IDENTIFICATION-001": "best-effort"` in `docs/release/scope-v1.json` (`status: "implemented"` in `docs/features.json`, placed after `IDENTITY-001` off the tail to avoid batch 16a merge conflicts with `DATA-EXPORT-001`)
- **ADR:** [ADR 0012: Identification history and provisional IDs](../../decisions/0012-identification-history.md) (`Status: accepted`)

---

## Summary of Implemented Behavior

1. **Schema, honest backfill, and DB coherence guard (`20261128_0051`)**:
   - New append-only `identifications` table targeting exactly one of `plants`, `plant_groups`, `seed_lots`, or `vegetative_lots` (`ON DELETE RESTRICT`, `num_nonnulls(...) = 1`), with `botanical_identity_id` (`ON DELETE RESTRICT`), `determined_by`, partial `determined_on` (`precision`/`year`/`month`/`day`), controlled `basis` (`unknown`, `received_label`, `lineage_default`, `morphology`, `flowers`, `fruit`, `dna`, `expert`, `reference_key`, `other`), controlled `qualifier` (`none`, `cf`, `aff`, `sp`, `provisional`), optional ITF2 `verification_level` (`0`–`4`), `remarks`, `received_as`, `is_backfilled`, `superseded_at`, UTC timestamps, and `created_by_user_id` (`ON DELETE SET NULL`).
   - Four partial unique indexes (`uq_identifications_current_*`) enforce exactly one current row (`superseded_at IS NULL`) per material record.
   - `BEFORE` trigger locks the target record and forbids reassigning target FKs or `is_backfilled`; `DEFERRABLE INITIALLY DEFERRED` `CONSTRAINT TRIGGER` on the four material tables and `identifications` enforces that every committed material record has a current `Identification` row matching its cached `botanical_identity_id`.
   - Honest backfill creates one `is_backfilled = true` row per existing material record with `basis = 'unknown'`, `qualifier = 'none'`, `determined_on = NULL`, `determined_by = NULL`, `created_at = record.created_at`, and `received_as = true` only for externally received origins (`purchased`, `purchased_fruit`, `gift_exchange`). Zero invented dates.
   - Clean `downgrade()` flushes deferred constraints (`SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED`) before dropping triggers and table while preserving each material record's latest `botanical_identity_id`.

2. **Backend package & write-path hooks (`backend/src/florabase/identifications/`)**:
   - Endpoints mounted in `backend/src/florabase/api/router.py`:
     - `GET /api/v1/{kind}/{id}/identifications` (newest-first history)
     - `POST /api/v1/{kind}/{id}/identifications` (re-identify, including same-taxon confirmation per R4)
     - `PATCH /api/v1/{kind}/{id}/identifications/{identification_id}` (metadata correction on current row only; older rows immutable)
     - `DELETE /api/v1/{kind}/{id}/identifications/{identification_id}` (current non-backfilled row only when a predecessor exists; restores previous row and cached `botanical_identity_id`)
   - All four record APIs (`plants`, `plant-groups`, `seed-lots`, `vegetative-lots`) expose additive `identification_qualifier`.
   - Initial-row hooks wired across `plants/service.py`, `seed_lots/service.py`, `cuttings/service.py`, `quick_add/service.py`, `propagation/service.py`, `harvests/conversion_service.py`, `import_export/service.py`, and `import_wizard/service.py`:
     - Direct creates and imports (`IMPORT-001` & sheet wizard, per R1) share the exact origin-based rule (`received_label` + `received_as = true` only for `purchased` / `purchased_fruit` / `gift_exchange`; otherwise `unknown` + `received_as = false`).
     - Lineage creates (`sowing -> plant/group`, `plant_group -> extraction`, `harvest -> seed_lot`, `vegetative_lot -> cutting establishment`) write `basis = 'lineage_default'`, inheriting parent's current qualifier only when child identity equals parent identity (per R6; both cases tested).
     - Legacy `PUT` endpoints remain API-compatible and append a `basis = 'unknown'` row on identity change (R2).
     - `cuttings/service.py::delete_lot` explicitly deletes the lot's identification rows under `ON DELETE RESTRICT` without deadlocking with the `BEFORE` trigger (R3; tested with 2+ rows).
     - `botanical_identities/reconciliation.py::merge_duplicate_identity` repoints current and historical `identifications` rows and records `identification_ids` in reconciliation evidence; `botanical_identities/service.py` rejects deleting identities referenced by any identification row (`409`).
     - `propagation/reversal.py` blocks reversing `Plant`/`PlantGroup` creation after post-receipt re-identification with an actionable message telling the user to remove the newer identification first, and restores eligibility once removed (R7).
   - OpenAPI (`backend/openapi.json`) and TypeScript (`frontend/src/api/schema.d.ts`) regenerated with zero drift (`make api-check`).

3. **Frontend (`frontend/src/identifications/`) & UI wiring**:
   - `IdentificationCard` rendered on Plant, PlantGroup, SeedLot, and VegetativeLot overviews with current determination summary, provisional badge, `Edit details` / `Re-identify…` actions, collapsible `History (n)` newest-first list, delete-latest confirmation, and R5 backfilled wording (`"Recorded when the record was created (date of determination unknown)"`).
   - `ReidentifyDialog` reuses `ReferencePicker` + `IdentityCreateDialog` (WFO search + inline identity creation), pre-fills the current identity for same-taxon confirmation (R4), shows live formatted provisional preview, and captures basis, qualifier, partial date, determiner, ITF2 verification level, `received_as`, and remarks.
   - `Re-identify…` added to record action bars; all four edit forms (`Plant`, `PlantGroup`, `SeedLot`, `VegetativeLot`) render botanical identity read-only with a `Re-identify…` link (R2).
   - Provisional qualifier formatted via `formatQualifiedName` across `recordPresentation.ts`, the four record directories and detail headers, edit modal context headers, and physical labels (`frontend/src/labels/labelData.ts`).

---

## Non-Test Writers & DEV Golden Snapshot Audit (Phase 1 Q1)

- Audited all non-test writers across `scripts/` and `backend/src/` (`scripts/golden_dataset.py`, `scripts/uat_fixture.py`, `scripts/review_dataset_v5.py`, demo/seed helpers): all insert material records exclusively through the canonical domain services and pass the deferred identification guard without workarounds.
- Updated golden baselines in `scripts/fixtures/golden/scenarios.json` (`schema_revision: "20261128_0051"`, `smoke`: `identifications = 57`, `comprehensive`: `identifications = 780`; zero diffs across all pre-existing tables, `unresolved_uuids: 0`) and adjusted total row count expectations in `backend/tests/integration/test_golden_comprehensive.py`.
- **`scripts/dev_golden_snapshot.py` note:** Fresh snapshot generation builds directly at `20261128_0051` and matches `scenarios.json`. Restoring an older pre-0051 DEV database requires running `make dev-upgrade` afterwards so migration `0051` backfills `identifications` (or regenerating the local snapshot on `0051` via `make dev-golden-reset`).
- Verified `make uat-instance-up PROFILE=comprehensive`, `make uat-instance-seed PROFILE=comprehensive` (`3181` records, `domain: valid`), and `make uat-instance-validate` (`state: baseline-verified`, `baseline_differences: []`).

---

## Follow-up Surfaces (`IDENTIFICATION-002`, Phase 1 Q2)

Per Phase 1 Q2, provisional qualifier rendering was intentionally limited to the four material record APIs, their directories, detail screens, labels, and `recordPresentation.ts`. The following secondary read surfaces were **not** modified and should be tracked in a small follow-up (`IDENTIFICATION-002`):

- `backend/src/florabase/search/` (global search results)
- `backend/src/florabase/events/` (journal event target identity summaries)
- `backend/src/florabase/lineage/` (lineage graph / explorer node titles)
- `backend/src/florabase/collection_views/` (saved views / explore projections)

---

## Batch 16a Integration TODO (`DATA-EXPORT-001`, Phase 1 R8)

- `DATA-EXPORT-001` is developed in parallel on `feat/data-export-001`. No export registry changes were made on this branch.
- **Action during batch 16a integration:** Register the `identifications` table in `DATA-EXPORT-001`'s export table registry.

---

## Touched Existing Test Files (Phase 1 Q1)

All existing test updates were strictly for the new deferred identification coherence guard (using shared helper `backend/tests/support/identifications.py::attach_initial_identification`), `ON DELETE RESTRICT` teardown order, merge receipt `identification_ids`, query-count bounds, or `identification_qualifier` fixture fields:

### New test & helper files
- `backend/tests/support/__init__.py`
- `backend/tests/support/identifications.py`
- `backend/tests/test_identifications.py`
- `backend/tests/integration/test_identifications_api.py`
- `backend/tests/integration/test_identifications_migration.py`
- `frontend/src/identifications/identifications.test.tsx`

### Existing backend integration test files touched (34)
1. `backend/tests/integration/events/test_event_care_migration.py`
2. `backend/tests/integration/propagation/test_propagation_batch_api.py`
3. `backend/tests/integration/test_botanical_identities.py`
4. `backend/tests/integration/test_botanical_identity_api.py`
5. `backend/tests/integration/test_cuttings_api.py`
6. `backend/tests/integration/test_event_api.py`
7. `backend/tests/integration/test_event_migration.py`
8. `backend/tests/integration/test_germination.py`
9. `backend/tests/integration/test_golden_comprehensive.py`
10. `backend/tests/integration/test_golden_dataset.py`
11. `backend/tests/integration/test_harvest_inventory.py`
12. `backend/tests/integration/test_harvest_inventory_migration.py`
13. `backend/tests/integration/test_harvest_migration.py`
14. `backend/tests/integration/test_harvest_seed_conversion.py`
15. `backend/tests/integration/test_harvest_seed_conversion_migration.py`
16. `backend/tests/integration/test_harvests.py`
17. `backend/tests/integration/test_import_wizard_api.py`
18. `backend/tests/integration/test_lineage_integrity_migration.py`
19. `backend/tests/integration/test_measurement_api.py`
20. `backend/tests/integration/test_orders.py`
21. `backend/tests/integration/test_performance_responses.py`
22. `backend/tests/integration/test_phenology_api.py`
23. `backend/tests/integration/test_plant_api.py`
24. `backend/tests/integration/test_primary_photo_concurrency.py`
25. `backend/tests/integration/test_propagation_api.py`
26. `backend/tests/integration/test_propagation_reversal.py`
27. `backend/tests/integration/test_propagation_reversal_migration.py`
28. `backend/tests/integration/test_schedule.py`
29. `backend/tests/integration/test_shared_media.py`
30. `backend/tests/integration/test_shared_media_concurrency.py`
31. `backend/tests/integration/test_shared_media_migration.py`
32. `backend/tests/integration/test_supplier_media_migration.py`
33. `backend/tests/integration/test_taxonomy_concurrency.py`
34. `backend/tests/integration/test_transaction_lifecycle.py`

### Existing backend unit test files touched (11)
1. `backend/tests/propagation/test_propagation_batch.py`
2. `backend/tests/test_botanical_identity_service.py`
3. `backend/tests/test_cuttings.py`
4. `backend/tests/test_harvest_seed_conversion.py`
5. `backend/tests/test_import_export.py`
6. `backend/tests/test_import_export_api.py`
7. `backend/tests/test_import_wizard.py`
8. `backend/tests/test_plant.py`
9. `backend/tests/test_propagation.py`
10. `backend/tests/test_propagation_reversal.py`
11. `backend/tests/test_seed_lot.py`

### Existing frontend test files touched (1)
1. `frontend/src/propagation/PotOnDialog.test.tsx`

---

## Visual QA Summary (1440px Desktop & 390px Mobile)

Exercised live on the per-worktree UAT comprehensive instance (upgraded through `0050 -> 0051` backfill and re-identified a purchased plant to a provisional `cf.` determination with `basis = flowers`, `determined_on = 2026-11-02`, `determined_by = A. Collector`, `verification_level = 2`, and remarks). Screenshots were captured and visually inspected at `1440×900` and `390×844` (retained uncommitted in the agent scratch directory; never committed to the repo):

- **First-pass visual QA findings fixed before freeze:**
  1. Replaced non-native `.secondary-action` / `.text-action` / `.danger-action` / `.checkbox-field` classes in `IdentificationCard.tsx` and `ReidentifyDialog.tsx` with Florabase's native `.button--secondary`, `.button--quiet`, `.button--danger`, and `.checkbox-label` classes so buttons use crisp outline/quiet hierarchy and the checkbox sits inline beside its label.
  2. Applied `formatQualifiedName` to the `Edit Plant` and `Edit SeedLot` modal header subtitles (`DetailContext`) so provisional qualifiers stay consistent across header and form body.
- **Second-pass visual QA confirmed:** Clean layout and zero overflow/clipping at both 1440px and 390px across the record header (`Achillea cf. millefolium`), Identification card, expanded `History (2)` showing the backfilled row (`Agapanthus africanus`, `Received as`, `Backfilled`, `Recorded when the record was created (date of determination unknown)`), open `Re-identify record` dialog, and read-only `Edit Plant` modal.
- Per-worktree UAT instance was removed afterwards via `make uat-instance-remove`.

---

## Verification Evidence

- Backend lint, format, strict mypy, unit tests (1,516 passed, 90.40% coverage).
- Frontend format, lint (`--max-warnings 0`), `tsc -b`, Vitest (159 files, 1,581 passed).
- Full PostgreSQL integration suite (`./scripts/test-integration.sh` + focused 135-test re-run after fixing 3 teardown/raw-fixture tests; zero failures), including `test_identifications_api.py` (7 passed) and `test_identifications_migration.py` (2 passed, covering golden `0050 -> 0051 -> 0050 -> 0051` round-trip with exact counts and zero invented dates).
- Golden dataset checks: `make golden-dataset-check` (35 passed) and `make golden-dataset-comprehensive-check` (29 passed).
- `make api-check`, `python3 scripts/check-features.py` (213 features valid), `make doc-links` (438 documents), `python3 scripts/test-verification-impact.py`.
- UAT comprehensive seed & validation: `make uat-instance-up PROFILE=comprehensive`, `make uat-instance-seed PROFILE=comprehensive`, `make uat-instance-validate` (`baseline-verified`), followed by clean `make uat-instance-remove`.
- Canonical FULL gate (`env -u REUSE FRESH=1 make verify-full AGENT_ID=neon-identification-001`) executed on the frozen committed HEAD.
