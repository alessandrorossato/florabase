# RECORD-DELETE-002: Cascade deletion with impact preview (Phase 1 design note)

> Summary: Design note for previewed, explicitly confirmed cascade deletion of material records and their dependent lineage, activity, and media, building on ADR 0017 (`RECORD-DELETE-001`) without schema migrations.

Status: **Phase 1 design note (no code)** — awaiting review and `(DECIDE)` rulings before Phase 2 (batch 17d / `beta.14`).

## 1. Scope of roots `(DECIDE)`

- **Recommendation (minimum for Phase 2):** the **five material kinds** already covered by [`RECORD-DELETE-001`](../decisions/0017-mistaken-material-record-deletion.md) (`plant`, `plant_group`, `seed_lot`, `sowing`, `vegetative_lot`).
- **Keep zero-dependent-only (not cascade roots):**
  - **Locations** (`locations`): deleting a shelf/greenhouse should never wipe all housed plants; bulk-move already exists.
  - **Botanical identities** (`botanical_identities`): reference data shared across the collection; too high blast radius.
  - **Suppliers / Orders** (`suppliers`, `orders`): deleting a vendor/order should not destroy surviving plants or seed lots.
  - **Acquisitions** (`acquisitions`): per [ADR 0014](../decisions/0014-acquisitions.md) and [ADR 0017](../decisions/0017-mistaken-material-record-deletion.md), acquisitions are decoupled from material deletion and keep their existing zero-dependent `DELETE`.
- **DECIDE:** Confirm the 5 material kinds only for Phase 2, or add any non-material root.

## 2. Impact graph (every `BLOCKER_REGISTRY` FK + transitive & soft refs)

Traversal runs a **visited-set BFS/DFS** from the root `(kind, id)` so diamonds (e.g. a cross whose two parents both descend from the root) are visited once and counted once.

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
| **Journal events** | `events` (`plant_id`, `plant_group_id`, `resulting_plant_id`); `event_measurements.event_id` (`ON DELETE CASCADE`) | **Delete** | Extraction/reintegration events (`resulting_plant_id`) cannot be nulled (`ck_events_extraction_result` + composite FK), so deleting an extracted plant deletes its extraction/reintegration events. |
| **Harvests & conversions** | `harvests` (`plant_id`, `plant_group_id`, `event_id`), `harvest_items`, `harvest_material_inventory`, `harvest_material_dispositions`, `material_movements.harvest_material_inventory_id`, `harvest_seed_lot_conversions` (`inventory_id`, `disposition_id`, `seed_lot_id`) | **Delete** | Deleting a plant/group deletes its harvests, paired harvest events, inventory, dispositions, and conversions (whose `seed_lot_id` is already in the cascade set via `producer_plant_id`). Deleting only a converted `seed_lot` deletes its `harvest_seed_lot_conversions` row and leaves the surviving harvest/inventory/disposition intact. |
| **Crosses** | `crosses` (`seed_plant_id`, `seed_plant_group_id`, `pollen_plant_id`, `pollen_plant_group_id`) | **Delete** (seed parent) / **Detach** (pollen parent; see §3) | Seed parent is required (`ck_crosses_seed_parent`) and any `seed_lots.cross_id` shares that producer (composite FK), so deleting the seed parent deletes the cross. If only the pollen parent is deleted, detach pollen (`pollen_kind='unknown'`, clear pollen FK). |
| **Movements & observations** | `material_movements` (`seed_lot_id`, `sowing_id`, `vegetative_lot_id`, `harvest_material_inventory_id`), `germination_observations.sowing_id`, `rooting_observations.propagation_attempt_id` | **Delete** | Includes `material_movements.vegetative_lot_id` (`ON DELETE CASCADE`). |
| **Schedules** | `scheduled_activities` (`plant_id`, `plant_group_id`, `seed_lot_id`, `sowing_id`, `vegetative_lot_id`, `propagation_attempt_id`, `linked_event_id`) | **Delete** | `ck_schedule_event_target` guarantees any `linked_event_id` targets a plant/group already in the deleted set. |
| **Identifications** | `identifications` (`plant_id`, `plant_group_id`, `seed_lot_id`, `vegetative_lot_id`) | **Delete** | All rows for deleted material records; PG deferred coherence trigger returns early when the owning row is deleted in the same transaction. |
| **Operation receipts** | `operation_receipts` (`seed_lot_id`, `sowing_id`, `plant_id`, `plant_group_id`, `vegetative_lot_id`, `source_vegetative_lot_id`, `propagation_attempt_id`, `event_id`) | **Delete** | Delete `events` referencing `reversed_operation_receipt_id` first, then `operation_receipts`, then remaining events. |
| **Photos / media** | `collection_primary_photos`, `record_media_links` (on material records, `events`, `harvests`, `propagation_attempts`); `media_assets`, `attachments` + files on disk | **Delete links**; **Keep** shared assets; **Pending-delete** unreferenced assets + files | See §3 & §5. |
| **Field captures** *(soft refs, no FK)* | `field_capture_drafts` (`completed_record_kind`, `completed_record_id`), `field_capture_idempotency` (`record_kind`, `record_id`) | **Detach** drafts (`status='discarded'`, clear target cols); **Delete** idempotency rows | Satisfies `ck_field_capture_drafts_completed_state`; prevents stale idempotency replay returning a deleted ID. |
| **Labels (`LABEL-001`)** | *(none — stateless printable QR/HTML)* | **None** | Printed QR codes for deleted records resolve to `404`. |
| **Still blocks** | Size cap exceeded, stale preview token, demo read-only (plus any §3 hard case if ruled "block") | **409 / 403** | Never silently truncates or skips FKs. |

## 3. Hard cases `(DECIDE each)`

| Case | Recommendation | Alternatives |
| --- | --- | --- |
| **Crosses where the other parent survives** | **Seed parent deleted → delete cross** (its seed lots already belong to the seed parent). **Pollen parent deleted (seed parent survives) → detach** by setting `pollen_kind='unknown'` and clearing `pollen_plant_id`/`pollen_plant_group_id` (already valid under `POLLEN_KIND_CHECK`), listed under "Updated / detached" in preview. | (a) Delete cross + surviving seed parent's seed lots; (b) block deletion until user edits/deletes cross. |
| **Acquisitions shared with surviving records** (or last linked record) | **Never delete acquisitions** (preserves ADR 0014 & ADR 0017). Shared acquisitions stay linked to surviving records; an acquisition whose last record is deleted remains intact for manual cleanup. | Auto-delete acquisition when 0 linked records remain. |
| **Media shared between records** | **Unlink only when shared; delete asset + disk file only when refcount reaches 0** across surviving `record_media_links`, `botanical_identity_cover_images`, and `open` `field_capture_drafts.photo_attachment_id`. Preview separates `media_links_unlinked` vs `media_files_deleted`. | Always keep `MediaAsset` rows in library (orphan cleanup manual). |
| **Reversible creation operations** (`_is_reversible_creation`) | **Offer "Reverse instead" first** in the preview dialog (reusing existing `reverse_instead` preflight) as the primary non-destructive option, while still allowing cascade delete with a clear warning that cascade removes the receipt without restoring the parent's quantity/lifecycle. | Block cascade delete while reversible (forces reversal first). |
| **Size cap per single deletion** | **Cap at 500 total impacted rows (or 100 primary collection records)**; refuse with `409 cascade_limit_exceeded` + counts so one click on an ancestral plant cannot wipe a whole collection or stall the DB. | Higher cap (e.g. 1 000 rows), or no cap. |

## 4. API contract

- **Zero-dependent `DELETE` unchanged:** `DELETE /api/v1/{plants|plant-groups|seed-lots|sowings|vegetative-lots}/{id}` without `?cascade=true` keeps its exact ADR 0017 contract (`204 No Content` or `409 record_has_dependents`).
- **Impact preview:** `GET /api/v1/{resource}/{id}/delete-preview` (owner session auth; refused in demo read-only mode with `403 demo_read_only`):
  ```json
  {
    "root": {"kind": "seed_lot", "id": "...", "label": "SL-042", "href": "#/seeds/..."},
    "tree": [{"kind": "sowing", "id": "...", "label": "SOW-12", "href": "#/sowings/...", "action": "delete", "count": 1, "children": [...]}],
    "detached": [{"kind": "cross", "id": "...", "label": "CR-03", "href": "#/crosses/...", "reason": "pollen_parent_cleared"}],
    "totals": {"records_deleted": 6, "rows_deleted": 24, "detached": 1, "media_files_deleted": 3, "media_links_unlinked": 1, "by_kind": {"sowings": 2, "plants": 3, "events": 8}},
    "reverse_instead": false,
    "exceeds_cap": false,
    "cap_limit": 500,
    "preview_token": "<hmac-sha256-token>"
  }
  ```
  - Non-navigable leaves (`movements`, `identifications`, `operation_receipts`, `germination_observations`, etc.) carry `href: null` and group as `{kind, count}` summaries under their parent node.
  - `preview_token` is a stateless HMAC-SHA256 (signed with the app secret, short TTL e.g. 15 min) over `(root_kind, root_id, sha256(sorted impacted (table, id, action) + media_asset_ids))` — no server-side preview table needed.
- **Cascade execution:** `DELETE /api/v1/{resource}/{id}?cascade=true` (owner + CSRF) with header `X-Delete-Preview-Token: <token>` (header keeps tokens out of access logs).
  - Recomputes the exact impacted set & digest inside `lock_lineage_writes`; if the digest differs or the token expired, refuses with `409 delete_preview_stale` (`detail.code = "delete_preview_stale"`). If cap exceeded, refuses with `409 cascade_limit_exceeded`.
  - Returns `200 OK` with `{deleted_count, detached_count, media_files_deleted}` for the result toast.

## 5. Transaction, media cleanup, and safety

- **Locking & atomicity:** Acquire `lock_lineage_writes(database)` and `SELECT ... FOR UPDATE` on the root (ADR 0017), recompute the graph, verify token + cap, and execute all detaches and deletes in **one PostgreSQL transaction** in two phases:
  1. **Leaf/activity tables & detaches:** delete `collection_primary_photos`, `record_media_links`, `scheduled_activities`, `germination_observations`, `rooting_observations`, `material_movements`, `harvest_seed_lot_conversions`, `harvest_material_dispositions`, `harvest_material_inventory`, `harvest_items`, `harvests`, reintegration `events` (`reversed_operation_receipt_id`), `operation_receipts`, remaining `events`, `identifications`, and `field_capture_idempotency`; detach `field_capture_drafts` and surviving pollen-parent `crosses`.
  2. **Lineage DAG (leaves-first row order):** because multi-generation lineage can form table-level cycles (`plants → seed_lots → sowings → plants` or `plants → vegetative_lots → propagation_attempts → plants`), delete lineage nodes (`plants`, `plant_groups`, `sowings`, `propagation_attempts`, `seed_lots`, `vegetative_lots`, and deleted `crosses`) in **reverse-topological (post-order) row order** — children before parents (and `seed_lots` before their `crosses`).
- **Post-commit media file removal:** Inside the main transaction, mark newly unreferenced `MediaAsset` and `Attachment` rows `state = 'pending_delete'` (reusing the existing `media/service.py` two-phase state). **Only after `database.commit()` succeeds**, unlink each file + thumbnail via `AttachmentStorage` and delete the `MediaAsset` + `Attachment` rows in a short follow-up transaction. If any disk unlink fails, log a structured `WARNING` (`cascade_media_cleanup_deferred`, IDs only) and leave those rows in `pending_delete` for idempotent retry/sweeper — never fail or roll back the committed cascade.
- **Audit log:** One structured `INFO` entry `material_record_cascade_deleted` with `root_kind`, `root_id`, `counts_by_kind`, `detached_count`, `media_files_deleted` — **no user text** (no labels, notes, or species names).
- **Demo & API-001:** `DELETE` is refused by `DemoReadOnlyMiddleware` (`403 demo_read_only`); `GET .../delete-preview` also explicitly calls `raise_demo_readonly()`. Both endpoints stay **outside** the `API-001` personal-token stable subset (session + CSRF owner-only).

## 6. UI (detail overflow menu & 390 px mobile)

- **Entry point:** Existing `Delete…` item (`button--danger`, separated last) in the detail-page `Actions ▾` overflow menu ([UI-POLISH-008](../develop/ui-contract.md)).
- **Preview dialog:** Extends `MaterialDeleteDialog` (house dialog primitive). Opens by fetching `GET .../delete-preview`:
  - **0 dependents:** keeps the existing one-step `ConfirmDialog` calling plain `DELETE` (no `cascade=true`).
  - **≥ 1 dependents:** shows (1) a prominent **"Reverse instead"** banner/action when `reverse_instead=true`, (2) a single-column grouped collapsible impact tree with per-kind counts and clickable links (`href`) for navigable records, plus a separate **"Updated / detached"** group, and (3) a scrollable modal body with a sticky footer CTA that fits **390 px** phones with zero horizontal overflow.
- **Final confirmation `(DECIDE)`:**
  - **Recommendation:** type the root record's label (trimmed, case-insensitive; fallback to code/ID if unlabeled) to enable the `button--danger` submit button.
  - **Alternative:** an explicit confirmation checkbox ("I understand N records and M photos will be permanently deleted") — lower friction on 390 px phones, slightly lower accidental-click barrier.
- **Stale conflict & result:** `409 delete_preview_stale` shows an inline banner with **Refresh preview** (re-fetches token, preserves dialog). On success, navigates to the parent directory and shows a result toast ("Deleted *<label>* and N dependent items").

## 7. Contract test

Extend `test_every_material_fk_is_registered_or_allowlisted` in `backend/tests/test_material_deletion.py` to introspect `Base.metadata` for **all FKs targeting any of the 5 material tables AND any transitively cascade-deleted table** (`propagation_attempts`, `events`, `harvests`, `harvest_items`, `harvest_material_inventory`, `harvest_material_dispositions`, `crosses`, `operation_receipts`, `record_media_links`, `media_assets`). Every discovered FK must declare an explicit `CascadeAction` (`DELETE_CASCADE`, `DETACH_CUSTOM`, `KEEP_EXTERNAL`, `BLOCK`) in `CASCADE_REGISTRY`, with assertions against both missing and stale FKs, plus an explicit list of soft-ref tables (`field_capture_drafts`, `field_capture_idempotency`).

## 8. Migration, ADR, and size estimate

- **Database migration:** **None expected.** All existing `RESTRICT` FKs remain intact; `MediaAsset`/`Attachment` already have `state = 'pending_delete'`, `Cross` already allows `pollen_kind = 'unknown'`, and `FieldCaptureDraft` already allows `status = 'discarded'`.
- **ADR number:** `docs/decisions/` currently ends at `0019-field-capture-offline-outbox.md` and `0020` is reserved for `NAMES-001`; expected **ADR 0021** (re-verify at Phase 2 start).
- **Size estimate:** **M (~3–4 days, 1 PR in batch 17d)** — ~1.5 d backend (DAG walker, `CASCADE_REGISTRY`, HMAC preview token, preview + cascade endpoints, post-commit media cleanup, unit + PG integration + extended `Base.metadata` contract tests), ~1 d frontend (preview dialog, grouped tree, 390 px layout, confirmation control, stale refresh, toast, Vitest), ~0.5 d OpenAPI regen, ADR 0021, docs, and UAT/QA.

## Summary of `(DECIDE)` points

1. **Roots (§1):** 5 material kinds only (recommended), or add Locations / Identities / Suppliers / Orders / Acquisitions?
2. **Pollen-parent cross (§3):** detach (`pollen_kind='unknown'`) (recommended), delete cross + surviving seed parent's lots, or block?
3. **Shared / last acquisition (§3):** always keep intact (recommended), or delete when last linked record is deleted?
4. **Shared media (§3):** unlink when shared, delete file only at refcount 0 (recommended), or always keep asset?
5. **Reversible operations (§3):** offer "Reverse instead" first while still allowing cascade (recommended), or block cascade while reversible?
6. **Size cap (§3):** 500 impacted rows / 100 primary records (recommended), different number, or uncapped?
7. **Confirmation control (§6):** type record label (recommended), or explicit checkbox (or hybrid threshold)?
