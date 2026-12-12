# RECORD-DELETE-002: Cascade deletion with impact preview (Phase 1 design note)

> Summary: Approved design note for previewed, explicitly confirmed cascade deletion of material records and their dependent lineage, activity, and media, building on ADR 0017 (`RECORD-DELETE-001`) without schema migrations.

Status: **IMPLEMENTED** in Phase 2 ([ADR 0023](../decisions/0023-previewed-cascade-deletion.md)); originally **APPROVED for Phase 2** (rulings D1–D7 and R1–R11 incorporated, 2026-12-08). Phase 2 lands as a source of **batch 17d (`beta.14`)** after `API-001` is on `main` (rename branch to `feat/record-delete-002` after merging `origin/main`; no solo FULL, no solo deliver).

## 1. Scope of roots (`D1`)

- **Five material kinds only:** `plant`, `plant_group`, `seed_lot`, `sowing`, `vegetative_lot` (matching [`RECORD-DELETE-001`](../decisions/0017-mistaken-material-record-deletion.md)).
- **Out of scope (keep zero-dependent `DELETE`):** `locations`, `botanical_identities`, `suppliers`, `orders`, and `acquisitions` ([ADR 0014](../decisions/0014-acquisitions.md), [ADR 0017](../decisions/0017-mistaken-material-record-deletion.md)).

## 2. Impact graph (every `BLOCKER_REGISTRY` FK + transitive & soft refs)

Traversal runs a **visited-set BFS/DFS** from root `(kind, id)` so diamonds (e.g. a cross whose two parents both descend from the root) are visited and counted once.

### 2.1 Recursive lineage children (all **Delete**)

| Root / node | Child table & FK | Transitive descent |
| --- | --- | --- |
| `seed_lots` | `sowings.seed_lot_id` | → `plants`, `plant_groups`, `germination_observations`, `material_movements`, `scheduled_activities`, photos, receipts |
| `sowings` | `plants.originating_sowing_id`, `plant_groups.originating_sowing_id` | → full plant / plant-group subgraph |
| `plants` | `seed_lots.producer_plant_id`, `vegetative_lots.mother_plant_id` | → full seed-lot / vegetative-lot subgraph |
| `plant_groups` | `plants.originating_plant_group_id` (extractions), `seed_lots.producer_plant_group_id`, `vegetative_lots.mother_plant_group_id` | → full extracted plant / seed-lot / vegetative-lot subgraph |
| `vegetative_lots` | `propagation_attempts.vegetative_lot_id` | → `plants.originating_propagation_attempt_id`, `plant_groups.originating_propagation_attempt_id`, `rooting_observations` (`ON DELETE CASCADE`), photos, schedules, receipts |

### 2.2 Dependent records, attachments, and non-FK references

| Domain | Tables / FKs | Behaviour | Notes |
| --- | --- | --- | --- |
| **Journal events** | `events` (`plant_id`, `plant_group_id`, `resulting_plant_id`); `event_measurements.event_id` (`ON DELETE CASCADE`) | **Delete** | Extraction/reintegration events (`resulting_plant_id`) cannot be nulled (`ck_events_extraction_result` + composite FK), so deleting an extracted plant deletes them. **R4 (`CARE-BULK`):** deleting events sharing a `batch_id` must leave `undo_bulk_care(batch_id)` working for remaining events. |
| **Harvests & conversions** | `harvests` (`plant_id`, `plant_group_id`, `event_id`), `harvest_items`, `harvest_material_inventory`, `harvest_material_dispositions`, `material_movements.harvest_material_inventory_id`, `harvest_seed_lot_conversions` (`inventory_id`, `disposition_id`, `seed_lot_id`) | **Delete** (see **R3**) | Deleting a plant/group deletes its harvests, paired harvest events, inventory, dispositions, and conversions (whose `seed_lot_id` is already in the cascade set via `producer_plant_id`). **R3 (seed-lot-only delete):** `disposition_id` is 1:1 (`unique=True`), but `harvest_material_dispositions` is an append-only `before`/`after` ledger on `harvest_material_inventory` (`correction_version`); delete the conversion + disposition and restore inventory **only** when it is the latest un-superseded disposition (`conversion_service.evaluate() == "safe"`), otherwise delete only `harvest_seed_lot_conversions` and keep the immutable disposition ledger intact. List under "Updated / detached" in preview. |
| **Crosses (`D2`)** | `crosses` (`seed_plant_id`, `seed_plant_group_id`, `pollen_plant_id`, `pollen_plant_group_id`) | **Delete** (seed parent) / **Detach** (pollen parent) | Seed parent is required (`ck_crosses_seed_parent`) and any `seed_lots.cross_id` shares that producer (composite FK), so deleting the seed parent deletes the cross. When only the pollen parent is deleted and the seed parent survives, detach (`pollen_kind='unknown'`, clear pollen FKs) and list under "Updated / detached". |
| **Movements & observations** | `material_movements` (`seed_lot_id`, `sowing_id`, `vegetative_lot_id`, `harvest_material_inventory_id`), `germination_observations.sowing_id`, `rooting_observations.propagation_attempt_id` | **Delete** | Includes `material_movements.vegetative_lot_id` (`ON DELETE CASCADE`). |
| **Schedules** | `scheduled_activities` (`plant_id`, `plant_group_id`, `seed_lot_id`, `sowing_id`, `vegetative_lot_id`, `propagation_attempt_id`, `linked_event_id`) | **Delete** | `ck_schedule_event_target` guarantees any `linked_event_id` targets a plant/group already in the deleted set. |
| **Identifications** | `identifications` (`plant_id`, `plant_group_id`, `seed_lot_id`, `vegetative_lot_id`) | **Delete** | All rows for deleted material records; PG deferred coherence trigger returns early when the owning row is deleted in the same transaction. |
| **Operation receipts** | `operation_receipts` (`seed_lot_id`, `sowing_id`, `plant_id`, `plant_group_id`, `vegetative_lot_id`, `source_vegetative_lot_id`, `propagation_attempt_id`, `event_id`) | **Delete** | Delete reintegration `events` (`reversed_operation_receipt_id`) first, then `operation_receipts`, then remaining `events`. |
| **Photos / media (`D4`, `R8`)** | `collection_primary_photos`, `record_media_links` (material records, `events`, `harvests`, `propagation_attempts`); `media_assets`, `attachments` + disk files | **Delete links**; **Keep** shared assets; **Pending-delete** refcount-0 assets + files | Keep `MediaAsset` + file if referenced by any surviving `record_media_links`, `botanical_identity_cover_images`, or `open` `field_capture_drafts.photo_attachment_id`. |
| **Acquisitions (`D3`)** | `acquisitions` (inbound FKs from `plants`, `plant_groups`, `seed_lots`, `vegetative_lots`) | **Keep intact** | Never deleted by cascade. Preview includes an informational line ("Acquisition *X* will stay, with no linked records") when a cascade removes the last linked record. |
| **Field captures (`R7`)** *(soft refs)* | `field_capture_drafts` (`completed_record_kind`, `completed_record_id`), `field_capture_idempotency` (`record_kind`, `record_id`) | **Detach** drafts (`status='discarded'`, clear target cols); **Keep** idempotency ledger | Keeping `field_capture_idempotency` rows prevents a phone outbox retry from re-creating a deleted record; both photo attach (already `410 capture_record_gone`) and capture-create replay must check record existence and return `410` (not `500` or stale `201`). |
| **Labels (`LABEL-001`)** | *(none — stateless printable QR/HTML)* | **None** | Printed QR codes for deleted records resolve to `404`. |
| **Still blocks** | Primary-record cap exceeded (`R1`), stale preview digest (`R2`), demo read-only | **409 / 403** | Never silently truncates or skips FKs. |

## 3. Decisions & rulings summary (`D1`–`D7`, `R1`–`R5`)

- **Cap (`D6`, `R1`):** **100 primary collection records** (`plants`, `plant_groups`, `seed_lots`, `sowings`, `vegetative_lots`, `propagation_attempts`) per cascade; activity rows (`events`, `movements`, `observations`, `schedules`, `identifications`, `harvests`) are uncapped but shown in `totals`. Refuses with `409 cascade_limit_exceeded` + counts.
- **Reversible operations & parent side effects (`D5`, `R5`):** offer **"Reverse instead"** first (via existing `reverse_instead` preflight) while still allowing cascade delete. Whenever the root or a descendant was created by an operation that consumed quantity from a surviving parent (e.g. sowing from a seed lot), show a one-line warning in the preview: *"The seed lot's quantity is not given back; use Reverse instead to restore it."*

## 4. API contract (`R2`, `R9`)

- **Zero-dependent `DELETE` unchanged:** `DELETE /api/v1/{plants|plant-groups|seed-lots|sowings|vegetative-lots}/{id}` without `?cascade=true` keeps its exact ADR 0017 contract (`204 No Content` or `409 record_has_dependents`).
- **Impact preview:** `GET /api/v1/{resource}/{id}/delete-preview` (owner session auth; refused in demo read-only mode with `403 demo_read_only`):
  ```json
  {
    "root": {"kind": "seed_lot", "id": "...", "label": "SL-042", "href": "#/seeds/..."},
    "tree": [{"kind": "sowing", "id": "...", "label": "SOW-12", "href": "#/sowings/...", "action": "delete", "count": 1, "children": [...]}],
    "detached": [{"kind": "cross", "id": "...", "label": "CR-03", "href": "#/crosses/...", "reason": "pollen_parent_cleared"}],
    "kept_acquisitions": [{"id": "...", "label": "ACQ-05", "href": "#/acquisitions/...", "remaining_linked": 0}],
    "totals": {"primary_records_deleted": 6, "rows_deleted": 24, "detached": 1, "media_files_deleted": 3, "media_links_unlinked": 1, "by_kind": {"sowings": 2, "plants": 3, "events": 8}},
    "reverse_instead": false,
    "parent_side_effects_warning": false,
    "exceeds_cap": false,
    "cap_limit": 100,
    "preview_token": "v1:<sha256-hex>"
  }
  ```
  - **Token (`R2`):** plain digest `v1:` + `sha256` over the canonical sorted `(table, id, action)` list + `media_asset_ids` + root (no HMAC, no TTL). Stale = digest mismatch under the lock.
- **Cascade execution:** `DELETE /api/v1/{resource}/{id}?cascade=true` (owner + CSRF) with header `X-Delete-Preview-Token: v1:<sha256-hex>`.
  - Recomputes the exact impacted set & digest inside `lock_lineage_writes`; mismatch → `409 delete_preview_stale`; cap exceeded → `409 cascade_limit_exceeded`.
  - Returns `200 OK` with `{deleted_count, detached_count, media_files_deleted}` for the result toast.
- **API-001 (`R9`):** both endpoints stay **outside** the `API-001` personal-token stable subset (marked internal with `API-001`'s marker once on `main`).

## 5. Transaction, media cleanup, and safety (`R8`)

- **Locking & atomicity:** Acquire `lock_lineage_writes(database)` and `SELECT ... FOR UPDATE` on the root (ADR 0017), recompute the graph, verify digest + cap, and execute in **one PostgreSQL transaction** in two phases:
  1. **Leaf/activity tables & detaches:** delete `collection_primary_photos`, `record_media_links`, `scheduled_activities`, `germination_observations`, `rooting_observations`, `material_movements`, `harvest_seed_lot_conversions` (plus disposition & inventory restore only when `safe` per `R3`), `harvest_material_dispositions` (for deleted harvests), `harvest_material_inventory`, `harvest_items`, `harvests`, reintegration `events` (`reversed_operation_receipt_id`), `operation_receipts`, remaining `events`, and `identifications`; detach `field_capture_drafts` and surviving pollen-parent `crosses`.
  2. **Lineage DAG (leaves-first row order):** because multi-generation lineage can form table-level cycles (`plants → seed_lots → sowings → plants`, `plants → vegetative_lots → propagation_attempts → plants`), delete lineage nodes (`plants`, `plant_groups`, `sowings`, `propagation_attempts`, `seed_lots`, `vegetative_lots`, and deleted `crosses`) in **reverse-topological (post-order) row order** — children before parents (`seed_lots` before their `crosses`).
- **Post-commit media file removal (`R8`):** inside the main transaction, mark refcount-0 `MediaAsset` and `Attachment` rows `state = 'pending_delete'`. **Only after `database.commit()` succeeds**, unlink each file + thumbnail via `AttachmentStorage` and delete the `MediaAsset` + `Attachment` rows in a follow-up transaction. On unlink failure, log a structured `WARNING` (`cascade_media_cleanup_deferred`, IDs only) and leave rows in `pending_delete`; hook retry into any existing media cleanup path (no new background runner).
- **Audit log & demo:** one `INFO` log `material_record_cascade_deleted` (`root_kind`, `root_id`, `counts_by_kind`, `detached_count`, `media_files_deleted` — **no user text**). `DELETE` refused by `DemoReadOnlyMiddleware`; `GET .../delete-preview` explicitly calls `raise_demo_readonly()`.

## 6. UI (`D7`, `R6`, `R11`)

- **Entry point:** `Delete…` (`button--danger`, separated last) in the detail-page `Actions ▾` overflow menu ([UI-POLISH-008](../develop/ui-contract.md)).
- **Preview dialog:** extends `MaterialDeleteDialog` (house dialog primitive). Fetches `GET .../delete-preview`:
  - **0 dependents:** keeps today's one-step `ConfirmDialog` calling plain `DELETE`.
  - **≥ 1 dependents:** shows (1) **"Reverse instead"** banner + parent-quantity warning (`R5`) when applicable, (2) single-column grouped collapsible impact tree with counts and links (`href`), plus **"Updated / detached"** (pollen crosses, harvest conversion adjustments, shared photos unlinked) and **"Kept intact"** (empty acquisitions per `D3`), and (3) scrollable modal body with sticky footer fitting **390 px and 360 px** phones with zero horizontal overflow.
- **Confirmation (`D7`, `R6`):** type the root record's label (trimmed, case-insensitive; fallback to record code) with `autocapitalize="off"` and `autocorrect="off"` on the input.
- **i18n & result (`R11`):** all strings through `frontend/src/i18n/catalogs/`. `409 delete_preview_stale` offers inline **Refresh preview**. On success, navigates to the parent directory and shows a result toast.

## 7. Contract test, ADR, registration & Phase 2 scope (`R10`)

- **Contract test:** extend `backend/tests/test_material_deletion.py` to introspect `Base.metadata` for every FK targeting any of the 5 material tables **and** every transitively cascade-deleted table (`propagation_attempts`, `events`, `harvests`, `harvest_items`, `harvest_material_inventory`, `harvest_material_dispositions`, `crosses`, `operation_receipts`, `record_media_links`, `media_assets`). Every FK must declare a `CascadeAction` (`DELETE_CASCADE`, `DETACH_CUSTOM`, `KEEP_EXTERNAL`, `BLOCK`) in `CASCADE_REGISTRY` (no missing/stale FKs), plus explicit coverage of the two soft-ref tables (`field_capture_drafts`, `field_capture_idempotency`).
- **Tests:** unit + PostgreSQL integration covering every root kind with multi-generation trees (including `plants → seed_lots → sowings → plants`), cross diamond, pollen detach, shared media kept, refcount-0 media file removed post-commit, stale digest `409`, cap `409`, demo refusal, zero-dependent `DELETE` unchanged, `R3` conversion disposition, `R4` `CARE-BULK` batch undo, `R7` field-capture outbox replay `410`; Vitest for all dialog states; register new tests in `scripts/verification-impact.json`.
- **Migration / ADR / backlog / size:** **no migration**; next free ADR at Phase 2 start (expected **ADR 0021**, `0020` reserved for `NAMES-001`); register `RECORD-DELETE-002` next to `RECORD-DELETE-001` in `docs/features.json` and `"best-effort"` in `docs/release/scope-v1.json`; estimate **M (~3–4 days, 1 PR in batch 17d)**.
