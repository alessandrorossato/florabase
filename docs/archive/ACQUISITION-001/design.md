# ACQUISITION-001 — Design note (batch 16c)

Writer `claude-acquisition-001`. Read from `origin/main` 97b0943. Decisions: model A, template yes, no PDFs, question-first form (ADR draft). Phase 2 goes on `feat/acquisition-001`, stacked on CROSS-001's gated tip. Migration `20261129_0054_acquisitions`, `down_revision` = CROSS-001's 0053. ADR `docs/decisions/0014-acquisitions.md`.

## 1. DDL (migration 0054)

```
acquisitions
  id uuid PK (uuid7)
  accession_number varchar(64) NULL     -- trimmed, inner spaces collapsed, no cntrl, 1..64
  provenance_type  varchar(1) NOT NULL DEFAULT 'U'  CHECK IN ('W','Z','G','U')
  received_on_{precision,year,month,day} NULL        -- same partial-date CHECK as identifications
  collector        varchar(200) NULL    -- house text CHECK
  collector_number varchar(64)  NULL    -- house text CHECK
  permit_reference varchar(255) NULL    -- house text CHECK (text only, no files)
  notes text NULL                       -- house multiline CHECK, ≤ 20000
  created_at, updated_at timestamptz NOT NULL; created_by_user_id uuid NULL FK users SET NULL
  UNIQUE INDEX uq_acquisitions_accession ON (lower(accession_number)) WHERE accession_number IS NOT NULL
  INDEX ix_acquisitions_collector (lower(collector)) -- search

accession_sequences                     -- allocation counter for the template
  scope_year smallint PK  CHECK 0..9999 (0 = template without {year})
  last_value integer NOT NULL CHECK > 0

plants, plant_groups, seed_lots, vegetative_lots
  + acquisition_id uuid NULL FK acquisitions(id) ON DELETE RESTRICT, indexed
  + CHECK "derived records hold no acquisition":
      plants/groups:  acquisition_id IS NULL OR num_nonnulls(originating_sowing_id,
                      originating_propagation_attempt_id, originating_plant_group_id*) = 0
      seed_lots:      acquisition_id IS NULL OR num_nonnulls(producer_plant_id, producer_plant_group_id) = 0
      vegetative_lots: acquisition_id IS NULL OR num_nonnulls(mother_plant_id, mother_plant_group_id) = 0
application_settings
  + accession_template varchar(64) NULL  CHECK: contains exactly one {seq} or {seq:0N} (N 1..9),
    at most one {year}, no other braces, house text rules
```
(*plant_groups has no `originating_plant_group_id`; that term applies to plants only.)

No backfill: every new column is NULL, so all existing rows pass. Downgrade drops the columns, then the tables, in reverse order. Up/down tested on golden.
Case-insensitive uniqueness (`lower()`) is my choice, so that "ab-1" and "AB-1" cannot coexist. Tell me if exact-case uniqueness is preferred.

## 2. Accession template allocation

When an acquisition is created with no number and the template is set, the service runs `INSERT INTO accession_sequences … ON CONFLICT (scope_year) DO UPDATE SET last_value = last_value + 1 RETURNING last_value`. The row lock serialises concurrent creates, and a rollback also rolls the counter back, so there are no gaps from failed saves. `{year}` is the year of `received_on` when it has one, otherwise the current UTC year. Each year has its own sequence (year rollover gives a fresh counter starting at 1). If a manual number already uses the formatted value, the service increments again (bounded at 1000 tries, then `accession_allocation_failed`). The DB unique index is the final guard. An empty template means numbers are typed by hand or left blank. A typed number always wins over the template. Changing the template never renumbers anything.

## 3. Inheritance through lineage (cheap)

`acquisitions/service.py::resolve(database, keys)` uses **one recursive CTE for a whole page**. It is seeded with `unnest(:kinds, :ids)` and walks only the **primary** edges, using the same per-edge LATERAL pattern as `lineage._WALK`: seed producer, sowing→seed lot, plant→sowing/plant group/attempt, attempt→vegetative lot, vegetative lot→mother. It stops at the first node with a non-null `acquisition_id` and returns `DISTINCT ON (root) ORDER BY depth`. The **pollen edge from CROSS-001 is deliberately not followed**, because a pollen parent's accession is not the offspring's accession. If CROSS-001 changes `_WALK`, my CTE is unaffected because it has its own edge list. A test pins the edge list against `_CHILD_EDGES` minus pollen. Cost: one query per detail page and one per list page, using the existing FK indexes; depth is typically under 10. Responses: detail **and** list responses of the 4 kinds gain `acquisition: {id, accession_number, provenance_type, inherited: bool, source_kind?, source_id?} | null`.

## 4. API (`backend/src/florabase/acquisitions/`, `/api/v1`)

- `GET /acquisitions?q=&provenance_type=&offset=&limit=` searches accession, collector and collector number. `GET /acquisitions/{id}` returns detail plus `materials` grouped by kind (direct links only, each with id, label, identity, lifecycle).
- `POST /acquisitions`, `PATCH /acquisitions/{id}`, and `DELETE /acquisitions/{id}`, which returns 409 `acquisition_in_use` while any material links to it. All writes require owner and CSRF.
- Links use explicit per-kind routes, as IDENTIFICATION-001 did: `PUT|DELETE /acquisitions/{id}/plants/{plant_id}`, and the same for `/plant-groups/`, `/seed-lots/` and `/vegetative-lots/`. They refuse with `acquisition_on_derived_record` (409) for a derived record, mirroring the DB CHECK. PUT on a material that is already linked moves it (this is "Change…").
- Material **create** payloads (4 kinds) accept either `acquisition_id` or an inline `acquisition: AcquisitionCreate` (mutually exclusive). The material and its acquisition are created in one transaction. Material update payloads do **not** take `acquisition_id`: links are changed only through the link routes, so there is one writer.
- Settings: `accession_template` is added to the existing settings GET/PATCH, with a preview string in the response, e.g. "next: 2026-0007".
- Search: new `SearchKind.ACQUISITION`, route `#/acquisitions/{id}`, matching accession, collector and collector number.
- Export: `ExportTable("acquisitions", {"created_by_user_id": _OWNER})`; `accession_sequences` goes in EXCLUDED ("allocation counter, derivable from accession numbers"); the FK columns appear in the 4 material CSVs; reviewed-columns fixture updated. Import wizard: unchanged.

## 5. Forms

**Create forms (plant, plant group, seed lot, cuttings lot).** The first question is "Where did it come from?". Each answer maps to existing columns only:

| Answer | Seed lot `source_kind` | Plant / group `direct_origin_kind` | Cuttings `source_kind` | Fields revealed |
|---|---|---|---|---|
| Bought | `purchased` (or `purchased_fruit` via "seeds / fruit" toggle) | `purchased` | `purchased` | supplier, order (where it exists today), date |
| Gift or swap | `gift_exchange` | `gift_exchange` | `gift_exchange` | supplier/person, date |
| My own seed or cutting | `collection_produced` + producer picker; or "collected elsewhere" → `self_collected` | "from a recorded sowing" (today's sowing mode, inherits) or "not recorded" → `collection_produced` | `collection_produced` + mother picker | parent picker |
| Collected in the wild | `self_collected` | `other` (detail empty) | `self_collected` | place, site, date + **acquisition W**: collector, collector number, permit |
| Unknown | `unknown` | `unknown` | `unknown` | none |

An "Other…" link under the answers keeps today's `other` + detail. For every answer except wild, the collapsed "Accession details" disclosure (number, ITF2 type, received date) creates an acquisition only if something is filled in. The defaults follow the ADR: Bought/Gift → U, My own → G. The disclosure is hidden when the record is derived. Payloads for Bought, Gift, My own and Unknown are tested to be byte-identical to today's form payloads. Quick add is unchanged.

**Edit forms** keep today's fields and add an "Acquisition" row: the linked accession and type, plus "Change…" (record picker over acquisitions) and "Unlink". On derived records it shows the inherited one read-only, with a link to the source record.

**Pages.** `#/acquisitions` is a list built with PageHeader and DirectoryTools (search, ITF2 filter). `#/acquisitions/{id}` is the detail page with facts, materials grouped by kind, and "Link material…" using the existing record pickers. "New acquisition" opens a form and then the linking step. Settings gets a template field with a preview. The record Overview fact block gets an "Accession" fact (direct, or "inherited from …").

**Labels.** This is cheap: label data already comes from the list endpoints, so the accession (direct or inherited) can be added as one `metadata` line. This is in scope unless you object.

## 6. Risks

1. **The O-12 form rewrites the create half of the three largest screens** (PlantScreen 4.1k lines, SeedLotScreen 2.9k, CuttingForm). Mitigation: a shared `ProvenanceQuestion` component that only produces the existing payload fields; payload-equality tests per answer; edit forms untouched apart from the acquisition row.
2. **Wild for plants maps to `other`** because there is no wild origin kind. The meaning lives on the acquisition (W). The alternative would be a new `wild_collected` enum value in 3 CHECKs, which also touches the import wizard and IDENTIFICATION's `received_as` rule. I recommend not doing that now.
3. **Stacking on CROSS-001**: `features.json` (right after CROSS-001), `scope-v1.json`, the search kinds, the export registry and the fixture are shared files. Only append next to CROSS-001's lines.
4. **The derived-record CHECK** makes "convert a direct plant into a sowing-derived one" fail if it is linked. The service refuses it with a clear error (unlink first), and this is tested.
5. **No PG18 in the cloud**: integration tests, migration up/down and the FULL run on Alessandro's machine. In the cloud I run unit tests, ruff, mypy and frontend tests only.

## 7. Questions for Alessandro (my default applies if no answer)

a. Should accession numbers be unique regardless of case? Default **yes**.
b. Should `{year}` come from the received date or the creation date? Default **received date, otherwise today**.
c. Should the accession go on labels in this feature? Default **yes** (one metadata line).

## 8. Phase 1 rulings (batch 16 thread, 2026-11-29)

- Design approved as written; defaults (a) case-insensitive uniqueness, (b) `{year}` from the
  received date, else today, (c) one label metadata line, all accepted.
- Plant "Collected in the wild" maps to `direct_origin_kind = other` with an empty detail; the UI
  shows "Collected in the wild" for `other` + empty detail + an own `W` acquisition.
- `ProvenanceQuestion` is the only new form component; no refactor of the rest of PlantScreen,
  SeedLotScreen or CuttingForm (I18N-001 follows). Payload-equality tests per answer are mandatory.
- Converting a linked direct record into a derived one is refused with
  `acquisition_on_derived_record`, with a test.
- Shared registries: lines next to CROSS-001's, never at the tail.

## 9. As built (differences from the note above)

- `PUT /acquisitions/{id}` (full replace, like the other house resources) instead of `PATCH`.
- `accession_template` is edited from **Sourcing → Acquisitions → Accession numbering…** (through
  the existing application-settings `PUT`, which keeps the template when an older client omits it),
  and `GET /acquisitions/accession-preview` gives the next number for the form placeholder.
- The inline acquisition is also accepted by the Order purchase-lot create
  (`POST /orders/{id}/seed-lots`) and cuttings fast-create, so "Bought" from an Order and
  "Take cuttings" with an immediate rooting attempt record the accession too.
- Seed lots keep the Material provenance and site pickers in their own "Origin" section; the
  question reveals the supplier, order, detail and the own/fruit toggles.
- Migration downgrade starts with `SET CONSTRAINTS ALL IMMEDIATE` (as `0051` does) so that a
  populated downgrade guard of an older revision is not masked by pending deferred FK triggers.
