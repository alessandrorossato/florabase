# ADR 0026: Botanical identity usage inspection and safe permanent delete (`IDENTITY-USAGE-001`)

> Summary: Unused botanical identities can be permanently deleted even after automatic local enrichment by purging source-derived provenance through a transaction-local UUID-scoped trigger guard, while collection records, reconciliation history, and merged tombstones remain protected.

Status: accepted (`IDENTITY-USAGE-001`). Extends [ADR 0007](0007-accepted-name-reconciliation.md) and
`BOTANY-003` provenance immutability.

## Context

Automatic WCVP enrichment creates rows in `native_range_applications` and
`botanical_profile_field_applications`, both protected by `ON DELETE RESTRICT` foreign keys and
`BEFORE UPDATE OR DELETE` immutability triggers (`20261009_0039`, `20261208_0057`). As a result,
any newly created botanical identity that was automatically enriched could never be deleted even
with zero collection items, and the generic `409 botanical_identity_referenced` refusal did not
explain which dependency blocked deletion.

## Decision

1. **Single source of truth for usage and delete blockers.** `inspect_botanical_identity_usage`
   powers both `GET /api/v1/botanical-identities/{id}/usage` (authenticated read/owner) and
   `DELETE /api/v1/botanical-identities/{id}` (owner + CSRF), grouping every dependency by `kind`
   and `category` (`collection`, `media`, `history`, `enrichment`).
2. **Structured delete refusals.** `DELETE` returns `409 Conflict` with `blockers: [{kind, category,
   count}]`. When `cover_image` is the sole blocker and `remove_cover=false`, the error code stays
   `botanical_identity_has_cover` (with `blockers`) to preserve compatibility with older mobile
   clients; passing `?remove_cover=true` removes the cover link row in the same transaction without
   deleting the underlying `MediaAsset`.
3. **Scoped `DELETE`-only bypass for source-derived enrichment provenance.** Migration
   `20261220_0062` updates `guard_native_range_evidence()` and
   `guard_profile_field_application()` so `DELETE` on `native_range_applications` and
   `botanical_profile_field_applications` is permitted only when
   `current_setting('florabase.allow_identity_evidence_purge', true)` equals the deleted row's
   identity UUID (`OLD.identity_id::text` / `OLD.botanical_identity_id::text`). `UPDATE` remains
   unconditionally blocked on both tables and on `native_range_proposals`.
   `delete_botanical_identity` sets the GUC with `set_config(..., true)` (transaction-local) only
   after acquiring the identity lock and confirming zero blocking references, deletes the
   identity's own `botanical_profile_field_attributions` first, purges the application rows, and
   resets the GUC immediately. A static test confines the GUC name to
   `botanical_identities/service.py` and migration `0062`.
4. **History and reconciliation remain blocking.** Merged tombstones (`merged_into`), identities
   with merged duplicates (`merged_identities`), `reconciliation_history`, and
   `historical_names_origin` continue to block permanent deletion so ADR 0007 audit integrity and
   survivor profile attributions are preserved.
5. **External parents included in usage and merge.** `external_parents` (`ON DELETE RESTRICT`) is
   surfaced as a `collection` blocker and repointed in `merge_duplicate_identity`.

## Consequences

- Unused enriched identities can be deleted cleanly without weakening `UPDATE` immutability or
  allowing broad deletes of provenance tables.
- Downgrading migration `20261220_0062` restores the original unconditional trigger functions.
