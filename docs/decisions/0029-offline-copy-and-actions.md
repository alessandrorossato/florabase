# ADR 0029: The whole collection on the phone, and actions recorded without a connection

Status: accepted (`OFFLINE-PACK-001`, `OFFLINE-ACTIONS-001`). Extends [ADR 0019](0019-field-capture-offline-outbox.md).

## Context

ADR 0019 lets Field capture wait on the device and keeps pages that were already opened readable. In the
garden that is not enough: the plant in front of you is often one you never opened on this phone, and
what you do there is water it, note something or finish a planned activity. The owner decided that full
offline use comes before 1.0. This is its first stage.

## Decision

1. **The app downloads the collection, not the pages.** The Android app keeps the lists, one compact
   answer with the details of every record (`GET /api/v1/offline/details`) and small photos in IndexedDB
   (`florabase-offline-pack`). When the server cannot be reached, `offline-pack/resolve.ts` builds the
   answers of the ordinary read endpoints from it, so pages need no offline version. A contract test
   compares those answers with the server's for every record of the golden data. What the copy cannot
   answer says so; nothing is guessed.
2. **A new copy replaces the old one whole.** An update is written beside the copy in use, which stays
   until the new one is complete. It runs when the app opens or comes back and the copy is 6 hours old,
   or 15 minutes after a change. Photos come last, two at a time, up to 300 MB, and only on Wi-Fi unless
   the owner allows mobile data.
3. **Three actions, one endpoint.** `POST /api/v1/offline-actions` accepts a journal entry, care for up to
   500 plants, or a completed activity. It calls the same services as the ordinary endpoints. The lock,
   the lookup of the `Idempotency-Key`, the change and the stored answer share one transaction, so a
   repeated request returns the first answer and changes nothing. Keys are kept 400 days, longer than a
   device session can last. A refusal stores nothing.
4. **Connected or not, the same path.** The form writes the action to the queue of ADR 0019 before it
   sends it. A connection lost during a save therefore ends in one entry, not in none or two. An action
   that may already have reached the server is not edited before the server says so, and is discarded only
   after a warning. The queue claims a row, and an edit or a discard withdraws it, in one step that looks
   at what is stored, so an entry is either sent as it is or not at all.
5. **What changed meanwhile is never overwritten.** An activity that somebody already completed stays as
   it is, and notes written with it can be added as a journal entry. Care skips plants that are gone or no
   longer active and says which. An activity now about another plant, or a deleted plant, waits under
   **Waiting to send** for the owner to decide.
6. **Only what can be sent safely is offered.** Editing, deleting and entries that change a
   plant's status need the server. Moves, sowings and germination counts extend this decision in
   [ADR 0031](0031-offline-moves-sowings-germination.md).

## Consequences

- The copy is readable by whoever can unlock the phone. It is separated by server and user, deleted at
  sign-out and when the server says the session has ended, and not used after 30 days without the server.
  Florabase does not encrypt it.
- A lost phone takes unsent entries with it.
- The web app has no such copy: it queues the three actions only while it is already open.
- The demo has neither. An older server without the `offline-details` or `offline-actions` capability
  keeps the behaviour of ADR 0019, and an older app is not affected.
- Migration `0067` adds `offline_actions`. No business table changes.
