# ADR 0017: Guarded hard deletion of mistaken material records (`RECORD-DELETE-001`)

> Summary: Allows permanent deletion of mistaken plants, plant groups, seed lots, sowings and vegetative lots strictly when they have zero dependent history or links, guarded by a metadata-verified FK registry, lineage write locking, and reversible-operation preflight checks.

Status: accepted (`RECORD-DELETE-001`, batch-16 polish).

## Context

Florabase's lineage integrity model ([lineage-integrity.md](../architecture/lineage-integrity.md)) keeps physical material records (`plants`, `plant_groups`, `seed_lots`, `sowings`, `vegetative_lots`) as lifecycle-tracked history once real horticultural activity or propagation depends on them. Previously, no hard-delete API existed for plants, plant groups, seed lots, or sowings, while `DELETE /api/v1/vegetative-lots/{id}` relied on raw FK `IntegrityError` (`cutting_reference_conflict`) and could silently cascade `material_movements.vegetative_lot_id` (`ON DELETE CASCADE`).

In day-to-day collection entry, owners inevitably create mistaken or duplicate material records (wrong species, accidental double-click, test entry) before anything depends on them. Keeping those mistaken rows forever as `discarded`/`dead` pollutes directories and counts without preserving any real history.

## Decision

1. **Zero-dependent hard-delete rule.** Add owner + CSRF-protected `DELETE` endpoints for all five material types (`DELETE /api/v1/{plants|plant-groups|seed-lots|sowings|vegetative-lots}/{id}`), harmonising `vegetative-lots` onto the same guard and response contract (`204 No Content` on success, `409 Conflict` with `code: "record_has_dependents"` on refusal).
2. **Metadata-verified blocker registry.** Centralise the guard in `florabase.lineage.deletion` using an explicit `BLOCKER_REGISTRY` mapping each material kind to `(kind, covered_fks, count)` specs, plus a strict `OWNED_DELETE_ALLOWLIST` containing **only** initial `identifications` rows. A unit contract test (`backend/tests/test_material_deletion.py`) introspects `Base.metadata` for every foreign key targeting any of the five material tables — including `ON DELETE CASCADE` FKs such as `material_movements.vegetative_lot_id` — and fails if any FK is neither registered nor allowlisted. Future tables cannot silently bypass the guard.
3. **Initial identification cleanup only.** When a record has zero blockers and at most one `Identification` row (its creation-time identification), that initial row is deleted in the same transaction before deleting the material row. PostgreSQL's deferred identification coherence trigger returns early when the owning material row no longer exists. If `count(identifications) > 1`, deletion is refused with blocker `{"kind": "identifications", "count": <n>}`.
4. **Never bypass reversible operations.** When a record was created by an `OperationReceipt` (`seed_lot_to_sowing`, `sowing_to_plant`, `sowing_to_plant_group`, `propagation_attempt_to_plant`, `propagation_attempt_to_plant_group`, `plant_group_extraction`) or `HarvestSeedLotConversion`, that receipt/conversion blocks deletion. `detail.reverse_instead` is set to `true` **only** when the existing reversal/reintegration preflight reports the operation is currently reversible (`safe` or `confirmation_required`); otherwise `reverse_instead` is `false` so the UI never points to a reversal that would fail.
5. **Unified 409 conflict contract.** Return `{"detail": {"code": "record_has_dependents", "message": "...", "blockers": [{"kind": "...", "count": <int>}], "reverse_instead": <bool>}}` (matching `LocationDeleteBlocker`'s `{kind, count}` shape) and document both in OpenAPI. Replacing `cutting_reference_conflict` on `DELETE /api/v1/vegetative-lots/{id}` is a pre-1.0 harmonisation.
6. **Concurrency and transaction safety.** Acquire `lock_lineage_writes(database)`, lock the target row with `SELECT ... FOR UPDATE`, re-count all blockers inside the lock, and delete within the same transaction. Existing restrictive FKs remain untouched (no Alembic migration).
7. **Audit and orthogonal records.** Emit one structured `INFO` log (`material_record_deleted`, `record_kind`, `record_id`, no user text); no tombstone table. Deleting a material record linked to an `Acquisition` leaves the `Acquisition` intact even if zero material records remain linked to it.
8. **UI placement.** Offer **Delete permanently** only inside the detail-page overflow menu (`button--danger`, separated at the end), confirmed via the shared `ConfirmDialog` naming the record (label/code + identity). Deep links in refusal blockers appear only for kinds with a tab or page; `operation_receipts`, `identifications`, and `harvest_conversions` render as text only.

## Consequences

- Mistaken material records with no dependents can be removed cleanly without cluttering lifecycle history, while every record with lineage children, moves, events, harvests, crosses, photos, schedules, extra identifications, or receipts remains protected.
- No schema migration is required, existing restrictive FKs stay intact, and the `Base.metadata` contract test guarantees new tables referencing material records must explicitly declare their deletion guard.
