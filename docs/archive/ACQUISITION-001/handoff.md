# ACQUISITION-001 — Implementation Handoff (Batch 16c)

- **Feature ID:** `ACQUISITION-001`
- **Branch:** `feat/acquisition-001`, created from `CROSS-001` `5974863` and merged with the
  reviewed `CROSS-001` fix `3db6d4a`. **The branch delivers `CROSS-001` (reviewed at `3db6d4a`) and
  `ACQUISITION-001` together** in one PR and one FULL; the independent review covers only the
  delta over `3db6d4a`.
- **Writer:** `claude-acquisition-001`
- **Migration owned:** `20261129_0054_acquisitions.py` (`down_revision = "20261129_0053"`)
- **ADR:** [ADR 0014 — Acquisitions, ITF2 provenance and accession numbers](../../decisions/0014-acquisitions.md)
- **Design note and rulings:** [design.md](design.md)
- **Registration:** `docs/features.json` right after `CROSS-001` (`implemented`),
  `docs/release/scope-v1.json` `"ACQUISITION-001": "best-effort"`.

## What changed

1. **Schema (`20261129_0054_acquisitions.py`):** `acquisitions`, `accession_sequences`,
   `acquisition_id` (`ON DELETE RESTRICT`, indexed, `fk_<table>_acquisition_id`) with
   `ck_<table>_acquisition_direct` on `plants`, `plant_groups`, `seed_lots`, `vegetative_lots`,
   and `application_settings.accession_template` with `ck_application_settings_accession_template`.
   No backfill. Downgrade starts with `SET CONSTRAINTS ALL IMMEDIATE`, then drops everything in
   reverse; origin columns are never touched.
2. **Backend:**
   - `backend/src/florabase/acquisitions/` (`model.py`, `schemas.py`, `service.py`, `http.py`,
     `api.py`): list/search/ITF2 filter, `accession-preview`, create (template allocation through
     `INSERT … ON CONFLICT … RETURNING`), detail with linked materials, `PUT`, delete refused while
     linked, `PUT|DELETE /acquisitions/{id}/{plants|plant-groups|seed-lots|vegetative-lots}/{record_id}`.
   - Material create payloads take `acquisition_id` or an inline `acquisition`: plain creates,
     `POST /orders/{id}/seed-lots` (purchase lot) and `POST /propagation-attempts/fast-create`.
     Updates refuse giving a linked record a parent (`acquisition_on_derived_record`).
   - `resolve`/`decorate`: one recursive CTE per page over the 11 primary edges, pinned against
     `lineage._CHILD_EDGES` minus the 2 pollen edges.
   - Application settings carry `accession_template`; an older client that omits it keeps it.
   - Search kind `acquisition`; data export table `acquisitions` (`accession_sequences` excluded).
   - Regenerated `backend/openapi.json` and `frontend/src/api/schema.d.ts`.
3. **Frontend:**
   - `frontend/src/acquisitions/`: `api.ts`, `provenance.ts` (the single answer → column mapping),
     `ProvenanceQuestion.tsx`, `LinkedAcquisition.tsx`, `AcquisitionsScreen.tsx`,
     `acquisitions.css`, tests.
   - Create forms (`PlantScreen` plant and group, `SeedLotScreen`, `Cuttings/CuttingForm`) open the
     origin part with "Where did it come from?"; edit forms keep their fields and add the
     Acquisition row; Overview facts show the accession (own or "inherited from …").
   - Wild plants read "Collected in the wild" (Overview and the edit select), never "Other".
   - Route `#/acquisitions[/{id}]` under **Sourcing** (navigation, icon, description, App).
   - Labels add one `Accession:` metadata line; global search shows Acquisitions under Sourcing.
4. **Golden pins & verification impact & docs:** `scripts/fixtures/golden/scenarios.json`
   (`smoke`, `comprehensive` at `20261129_0054`), `scripts/verification-impact.json`
   (`acquisitions` and `acquisitions-regression`), ADR 0014, `docs/README.md`,
   `docs/user-guide/acquisitions.md` (+ index), `docs/progress.md`, this archive.

## Verification completed in the writer session (cloud, PostgreSQL 16 with a `uuidv7()` shim)

- Whole-tree `ruff check .`, `ruff format --check .`, `mypy`, `tsc -b`, `eslint .`,
  `prettier --check .`, `check-features.py`, `make doc-links`, `test-verification-impact.py`.
- Backend unit and PostgreSQL integration results: see the delivery report to the batch thread.
  Environment-only failures that also fail on the base (PG18 version check, owner reset lock
  tests, attachment storage 503) are excluded.
- Frontend Vitest: see the delivery report; the protected-image blob tests fail the same way on
  the base in this sandbox.

## Remaining operator steps

- Full PG18 integration suite, independent delta review over `3db6d4a`, then a fresh canonical FULL
  (`env -u REUSE FRESH=1 make verify-full AGENT_ID=claude-acquisition-001`).
- Screenshots (do **not** commit) at **1440 px** and **390 px**:
  1. Plant create form, "Where did it come from?" with **Collected in the wild** selected.
  2. Seed lot create form with **Bought** and the open **Accession details**.
  3. **Sourcing → Acquisitions** list, and one acquisition page with linked materials.
  4. A seedling's Overview showing an inherited accession.
