# ADR 0019: Offline outbox for field captures and drafts (`FIELD-OUTBOX-001`)

- Status: accepted (`FIELD-OUTBOX-001`)
- Date: 2026-12-06

## Context

Field collection frequently happens without mobile signal. `FIELD-CAPTURE-001` ([ADR 0018](0018-field-capture.md)) established an idempotent two-step API (`POST /api/v1/field-captures` + `/photo` and `POST /api/v1/field-captures/drafts` + `/photo`) with client-supplied day-precision `captured_on`, a 90-day lock-then-lookup idempotency ledger, and lossless server-side GPS stripping. `FIELD-OUTBOX-001` adds a shared client-side offline outbox for those two workflows only; a general offline queue for other actions remains post-1.0.

## Decision

1. **Shared IndexedDB outbox (zero Capacitor plugins, zero backend changes):**
   - A dependency-free IndexedDB layer (`florabase-field-outbox`, schema v1) in shared frontend code (`frontend/src/field-capture/outbox/`) serves both the PWA and the Android app without importing `@capacitor/*`.
   - Object stores:
     - `entries` (`keyPath: "id"`, indexes `by_scope: ["serverUrl", "userId"]` and `by_scope_status: ["serverUrl", "userId", "status"]`) storing discriminated `capture` and `draft` records, their `idempotencyKey`, request payload, photo metadata, `status` (`pending`, `sending`, `photo_pending`, `sent`, `needs_attention`), `remoteId`, `attempts`, `nextAttemptAt`, and `lastError`.
     - `photos` (`keyPath: "entryId"`) storing raw photo `Blob`s separately so list/badge reads never deserialize 5–25 MiB blobs. Photos are validated up front with `validateImageFile` (JPEG/PNG/WebP, ≤ 25 MiB), materialized into standalone `Blob`s before committing an atomic `readwrite` transaction across `entries` + `photos`, and cleaned up from Android WebView temp storage (`cleanupCapturedPhotoIfNative`) once committed.
     - `references` (`keyPath: "scopeKey"`) caching slim botanical identity and location lists for offline form rendering (cleared on sign-out and server change).
     - `meta` (`keyPath: "key"`) storing the atomic fallback sender lease and non-secret Android offline cold-start metadata.
   - `navigator.storage.persist()` is requested best-effort on first enqueue. On `QuotaExceededError`, retained `sent` rows are pruned once and the write is retried; persistent quota exhaustion keeps the form and photo intact and points the user to **Waiting to send**.

2. **State machine, error handling & crash recovery:**
   - Queueing happens when offline (`navigator.onLine === false` or offline cold-start auth) or when a live create/photo request fails with a network error or timeout (15 s JSON / 60 s photo), reusing the same `idempotencyKey` (or queueing at `photo_pending` with `remoteId` if step 1 succeeded). Live `4xx` responses are never queued.
   - Under the single-sender lock, any entry left in `sending` after a crash or process kill resets to `pending` (if `remoteId` is absent) or `photo_pending` (if `remoteId` is stored), replaying safely against the server's idempotency ledger and photo SHA-256 check.
   - `401` reverts `sending` without marking `needs_attention`, pauses the sender, and triggers reauthentication; signing back in as the same `(serverUrl, userId)` resumes flushing.
   - `409` idempotency conflicts, `422`, and `404` on step 1 move to `needs_attention` with **Edit** (rotates `idempotencyKey`) and **Discard** (confirmed).
   - Photo `404` / `410 capture_record_gone` (captures) and `404` / `409 draft_not_open` (drafts) move to `needs_attention` (`record_gone`) with **Discard photo** only.
   - `503 taxonomy_unavailable` retries with exponential backoff like other `5xx` errors and escalates to `needs_attention` after 24 hours of failing attempts so the user can edit and drop the WFO link.
   - Missing native server capabilities (`field-capture` / `field-capture-drafts`) hold matching entries without discarding until `/api/v1/system/info` reports support.
   - On `sent`, the photo `Blob` is deleted immediately; metadata-only `sent` rows are retained for 24 hours (at most 20 per scope, excluded from badge counts) and pruned on startup, flush, quota pressure, and sign-out.

3. **Scoping, locking & sign-out/server-change safety:**
   - Every query filters by `(serverUrl, userId)` and the sender re-checks scope before every HTTP request. Entries are never sent to a different server or user.
   - Single-sender exclusion uses the Web Locks API (`ifAvailable: true`) with an atomic IndexedDB `meta` lease fallback (45 s TTL), plus `BroadcastChannel` for cross-tab UI sync.
   - Sign-out, server change, and forgetting a saved server warn with the unsent count and offer **Cancel**; unsent entries are never silently deleted.

4. **PWA offline shell (Option B) vs Android cold start offline:**
   - The PWA keeps `/sw.js` and every `PWA-001` online-first invariant unchanged. Once signed in, the app prefetches the Field capture, To complete, and Outbox chunks so an already-open PWA tab works offline. Reloading or cold-starting the PWA without network still shows `/offline.html` while queued entries stay safe in IndexedDB until the next online open.
   - The Android app (whose bundle is local on-device) supports cold-starting while offline when a saved server URL, a stored bearer token in `SecureTokenStore`, and cached non-secret `OfflineSessionMeta` (zero tokens, cookies, or CSRF values) exist and `/api/v1/system/info` or `/api/v1/auth/session` fails strictly with a network error (never `401`, HTTP errors, or incompatibility). In `offline` auth state the request gate stays strictly locked (`capability.isAuthorized() === false`), only Field capture and the outbox work (using cached capabilities until live `system/info` replaces them), other routes show an offline notice, cached metadata is cleared on `401`/sign-out/server change, and leaving `offline` requires a live `getSession()` success.

5. **Privacy trade-off (local photo EXIF/GPS retention):**
   - Because lossless location stripping runs on the server (`FIELD-CAPTURE-001`), a photo stored locally in IndexedDB while waiting to send still retains its original EXIF/GPS metadata on the device until upload completes and the local `Blob` is deleted. This is documented in the user guide and UI.

6. **Photo size on the device (`PHOTO-RESIZE-001`):**
   - A per-device setting (**Settings → Media → This device**, stored in `localStorage`, no server setting or migration) reduces photos before they are validated, uploaded or queued: Original, Large (4096 px), **Standard (2560 px, default)** or Small (1600 px) on the longest side. The shared helper `frontend/src/photos/resizePhoto.ts` applies EXIF orientation while decoding, re-encodes as JPEG quality 0.85 (a PNG with transparency stays PNG), keeps a photo that already fits byte-for-byte, and falls back to the original if the browser cannot decode or encode it. Re-encoding removes EXIF on the device, so a reduced photo waiting in the outbox carries no GPS; the field-capture GPS fallback is read from the original before it is released. With **Original** the item 5 trade-off and the server-side stripping apply unchanged.

7. **Reading offline (`OFFLINE-READ-001`, 2026-12-23):**
   - Item 4 limited the Android offline state to Field capture and the outbox. Today, workspace homes, lists and record pages now also open there, read-only, from the copies the app keeps of earlier reads (`frontend/src/cache/readCache.ts`, IndexedDB `florabase-read-cache`). Creating, editing and every other page still show that they need the server.
   - The request gate stays locked exactly as before. A page shown offline gets a second capability from `AuthProvider`, `offlineReading`, bound to the signed-in user of that offline state. It answers `GET`s from this device's copies only, sends no request, refuses writes and files, and stops working as soon as the offline state ends. It is handed out through the auth context; the auth module exports no way to create one.
   - Copies are separated by server URL and user. Sign-out, session end and a server change replace an epoch mark synchronously, so no copy is served from that moment, and then delete the stored data. A successful write only marks the copies outdated: they are then used when the server cannot be reached, never because it is slow.
   - Recording care or journal entries offline is not part of this decision; Field capture remains the only offline write. *Extended 2026-12-26 by [ADR 0029](0029-offline-copy-and-actions.md): the app keeps the whole collection, and three more actions can wait here.*
