# ADR 0031: Offline moves, sowings and germination counts

Status: accepted (`OFFLINE-ACTIONS-002`). Extends [ADR 0029](0029-offline-copy-and-actions.md).

## Context

ADR 0029 introduced `POST /api/v1/offline-actions` with three actions (`journal_entry`, `care`,
`schedule_complete`) and reserved `move`, `sowing_create` and `germination_add` in the
`offline_actions.action_type` check constraint so that no new migration would be needed. Recording
moves, new sowings and germination counts in the garden without a connection is the next stage.

## Decision

1. **Same endpoint, same ledger, new capability.** `POST /api/v1/offline-actions` accepts `move`,
   `sowing_create` and `germination_add` under the existing `Idempotency-Key` transaction and
   400-day ledger. Servers announce support with the `offline-actions-material` capability on
   `GET /api/v1/system/info`. Existing endpoints and the three stage-1 actions stay unchanged.
2. **Moves compare places, not `updated_at`.** Each target carries `seen_location_id` (nullable)
   instead of `updated_at`, so unrelated edits never block a move. Under the locks of
   `moves/service.py`, each record is evaluated individually: matching records move with the
   recorded day and reason; records already at the destination report `already_there`; records in
   a third place, deleted or inactive are reported without holding back valid moves
   (`partly_applied`). If no record can move and at least one changed place, the server refuses
   (`409 move_conflict`) with the present place id and name so the app can ask whether to move it
   anyway. A deleted or incompatible destination refuses the whole move.
3. **Sowings reuse `SowingCreate`.** Creating a sowing does not mutate the seed lot, so concurrent
   sowings from one lot do not conflict. Deleted or reversed seed lots and deleted or incompatible
   locations are refused. The response returns `sowing_id`. In the app only the plain **New sowing**
   form is queued, connected or not. The guided sowing from a seed lot also changes the lot's
   quantity, so it needs the server, and the plain form says offline that the quantity left is not
   changed. A waiting sowing is not a record: the sowings list shows it apart, linked to **Waiting to
   send**, until the answer brings its `sowing_id`. A refused or waiting one is corrected in the whole
   form and saved as a new action with a new key and the first `recorded_at`; a refused lot or place
   has to be chosen again.
4. **Germination counts never add up silently; explicit add-together is compare-and-add.**
   `germination_add` calls `create_observation()` under the parent sowing lock when
   `expected_existing_count` is omitted or null. If an observation for that day already exists, the
   server refuses (`409 observation_date_exists`) and returns `existing_count`,
   `existing_observation_id` and `observed_on` so the app never silently doubles a count recorded
   twice. When the user explicitly chooses to add to an existing count, the app sends a new
   `Idempotency-Key` with `expected_existing_count` set to the seen server count; under the sowing
   lock, the server adds the two counts through `update_observation` rules and commits with the
   ledger row, or refuses with `409 observation_changed` (returning `observed_on`, `existing_count`
   and `existing_observation_id`, both null if deleted) when the row changed or was deleted
   meanwhile. Exact seed count and sowing date bounds are enforced and returned on refusal. In the
   app only **Add observation** is queued, connected or not; editing, deleting and **Align** need the
   server. The section lists a waiting count apart and leaves the server's totals alone, and the form
   says before saving when that day already has a count, on the copy or waiting. A refused day shows
   both numbers with **Add together** and **Keep the server's number**, in the form when connected and
   under **Waiting to send** otherwise. Adding together is a new action with a new key; if the number
   changed again it asks again, and if the count is gone it offers a plain add. A count above the seeds
   sown or before the sowing names the limit and can be corrected; choosing another day drops the
   number it was to be added to.
5. **Database range errors are final refusals.** Values that overflow database column types
   (`DataError`) return `422 value_out_of_range` without writing a ledger row, so a typing mistake
   is surfaced to the user rather than retried forever as a `500`.

## Consequences

- No database migration is required; migration `0067` already allows all six action types.
- `OfflineActionResponse` gains optional `move_records`, `sowing_id` and `observation_id` fields;
  existing fields keep their meaning for released apps.
- The read-only demo refuses all three new actions as before.
