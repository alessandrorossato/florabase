# ADR 0023: Previewed cascade deletion of material records (`RECORD-DELETE-002`)

> Summary: A material record that others depend on can be deleted together with its dependents after the owner reviews an exact impact preview and types the record label; a digest of the previewed set refuses the delete when anything changed.

Status: accepted (`RECORD-DELETE-002`, batch 17d). Builds on
[ADR 0017](0017-mistaken-material-record-deletion.md), whose zero-dependent delete is unchanged.
Design and rulings: [record-delete-002.md](../design/record-delete-002.md).

## Context

ADR 0017 refuses to delete any plant, plant group, seed lot, sowing or cutting lot that something
depends on. Owners who imported or recorded a whole mistaken branch (a test sowing with its
seedlings, a duplicate seed lot that was already sown) had to dismantle it record by record or keep
it as "discarded" forever.

## Decision

1. **Opt-in cascade next to the guarded delete.** `GET /api/v1/{resource}/{id}/delete-preview`
   returns the impact; `DELETE /api/v1/{resource}/{id}?cascade=true` with header
   `X-Delete-Preview-Token` performs it and answers `200 {deleted_count, detached_count,
   media_files_deleted}`. Without `cascade=true` the ADR 0017 contract (`204` or
   `409 record_has_dependents`) is unchanged. Both endpoints are internal, outside the API-001
   stable subset; the preview is refused in demo read-only mode.
2. **Registry-driven impact graph.** `florabase.lineage.cascade.CASCADE_REGISTRY` names an action
   (`delete` or `detach`) for every single-column foreign key into a table a cascade may delete;
   composite foreign keys ride on a registered column to the same parent row. A breadth-first walk
   from the root follows the registry, so diamonds are visited once. A contract test fails on any
   unregistered or stale foreign key and on any new reference to media rows.
3. **What is changed instead of deleted.** A cross loses its pollen parent (`pollen_kind =
   'unknown'`) when only that parent is deleted. Deleting a converted seed lot gives the harvest
   stock back and removes the disposition only when the conversion reversal would be `safe`;
   otherwise the immutable disposition ledger stays. Field capture drafts that completed into a
   deleted record become `discarded`; the idempotency ledger is kept so a phone replay answers
   `410 capture_record_gone`. Acquisitions are never deleted.
4. **Safety.** At most 100 primary records (`plants`, `plant_groups`, `seed_lots`, `sowings`,
   `vegetative_lots`, `propagation_attempts`) per cascade (`409 cascade_limit_exceeded`). The token
   is `v1:` plus a sha256 over the sorted `(table, id, action)` set, media and root; the delete
   recomputes it under `lock_lineage_writes` and the root row lock and refuses a mismatch with
   `409 delete_preview_stale`. Rows are deleted children first (Kahn layers over the row-level
   foreign key graph) in one transaction, and one `INFO` log `material_record_cascade_deleted`
   records counts only.
5. **Media after commit.** Photos linked elsewhere, used as an identity cover, or attached to an
   open field capture draft are kept and only unlinked. Unshared assets are marked
   `pending_delete` in the transaction; their files are removed through the existing media delete
   after commit, and a failure leaves them `pending_delete` for the existing media delete to retry.
6. **UI.** The detail-page **Delete permanently** dialog keeps the one-step confirmation when
   nothing depends on the record. Otherwise it shows the record tree with links, the other deleted
   entries, what is updated instead, acquisitions left empty, **Reverse / Undo** and parent-quantity
   hints, and enables the delete only after the record label is typed (case-insensitive).

## Consequences

- No migration; existing restrictive foreign keys still protect every path that does not go through
  the cascade.
- New tables that reference a deletable table must be added to `CASCADE_REGISTRY` before the unit
  suite passes.
- No undo: the preview and typed confirmation are the only protection, and a backup restore is the
  recovery path for a wrong cascade.
