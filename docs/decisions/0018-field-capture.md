# ADR 0018: Idempotent field capture (`FIELD-CAPTURE-001`)

- Status: accepted (`FIELD-CAPTURE-001`)
- Date: 2026-12-05

## Context

Collecting wild plant material in the field (seeds, cuttings, or whole plants) requires capturing a photo, GPS position, botanical identity, provenance site, and ITF2 `W` acquisition in one fast mobile-first flow that works identically in the PWA and the F-Droid-clean Android app, and is ready for a later offline outbox (`FIELD-OUTBOX-001`).

## Decision

1. **Two-step idempotent API:**
   - `POST /api/v1/field-captures` (JSON, required `Idempotency-Key` header) atomically creates/reuses the botanical identity (via shared `quick_add.service.resolve_identity`), creates/reuses the `ProvenanceSite`, attaches an inline ITF2 `W` acquisition (collector defaulting to the current user), and creates the collection material (`seed_lot`, `vegetative_lot`, `plant`, or `plant_group`) through the existing domain create services so history, initial identifications, and `created_by_user_id` match regular creates.
   - `POST /api/v1/field-captures/{capture_id}/photo` (multipart) attaches the photo idempotently, sets it as the record's primary photo, returns `404` for unknown or foreign captures, and returns `410` (`capture_record_gone`) if the target record was deleted before the photo arrived.
   - `captured_on` (day precision) is required from the client (validated `<= UTC today + 1 day` for time zones) so deferred outbox replays never shift dates.
   - Clients read only the JSON body (including `replayed: boolean`), never relying on `Location` or `Idempotency-Replayed` headers.
2. **Lock-then-lookup 90-day idempotency (`20261205_0055_field_captures`):**
   - Table `field_capture_idempotency` (excluded from `DATA-EXPORT-001`) stores per-user `(user_id, idempotency_key)` entries for 90 days with bounded opportunistic pruning.
   - Requests acquire `pg_advisory_xact_lock` before lookup so concurrent identical requests serialize cleanly under `READ COMMITTED` with zero duplicate records or wasted accession numbers.
3. **Provenance site reuse & coordinate-free default naming:**
   - GPS fixes reuse the nearest existing site within `min(coordinate_accuracy_m, 100 m)` (SQL bounding box + Haversine); manual coordinates without accuracy reuse only on exact 6-decimal match (`R = 0`).
   - Default site names are `Field site YYYY-MM-DD` (with `#2`, … suffixes when taken) and never embed coordinates so future read/export coordinate obfuscation stays effective.
4. **Lossless location metadata stripping (field-capture photo path):**
   - JPEG APP1 Exif is rewritten in-place (where the original Exif sat) to preserve `Orientation` while dropping GPS IFD (`0x8825`), XMP, APP2 MPF (`MPF\0`), and IPTC without re-encoding DCT pixels, and scan copying stops at the first real EOI (`FF D9`) so appended HDR gain maps, vendor trailers, and Motion Photo clips are removed; WebP drops `EXIF` and `XMP ` chunks and clears `VP8X` flags without re-encoding bitstreams; PNG re-encodes only when `eXIf`/text chunks exist. Derivatives never carry GPS.
   - Regular record photo uploads (including `MOBILE-006`) remain untouched for now; a global policy is a later decision.
5. **F-Droid-clean geolocation & camera shortcuts:**
   - Both PWA and Android WebView use `navigator.geolocation` (zero `@capacitor/geolocation` / zero Google Play Services). `AndroidManifest.xml` declares `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` with optional location hardware features, requested only when opening Field capture or tapping **Use my position**.
   - Android adds a data-free **Field capture** launcher shortcut (`io.github.alessandrorossato.florabase.FIELD_CAPTURE`) next to **Scan label**, which navigates to `#/field-capture?camera=1`, strips `camera=1` with `history.replaceState` after consuming it, and displays a full-width, auto-focused **Take photo** button first so one tap opens the camera input with a real user gesture. The post-scan **Label scanned** sheet adds **Take photo** for `uploadCollectionPhoto`-supported scanned records.
6. **Save-for-later drafts (`field_capture_drafts`):**
   - Table `field_capture_drafts` (created in `20261205_0055_field_captures`) stores per-user open/completed/discarded captures with client-supplied day-precision `captured_on`, optional `latitude`/`longitude`/`coordinate_accuracy_m` (matching `provenance_sites` validators), `notes`, nullable `photo_attachment_id`, and completion target (`completed_record_kind`, `completed_record_id`).
   - `field_capture_drafts` is exported in `data_export/registry.py` (dropping `created_by_user_id` for `created_by_display_name`) so saved user field data is never omitted from collection exports.
   - `POST /api/v1/field-captures/drafts` and `POST /drafts/{id}/complete-new` share `field_capture_idempotency` (extending `record_kind` to include `'draft'`) with lock-then-lookup and scoped request hashes; `POST /drafts/{id}/photo` attaches photos idempotently with the same lossless location stripping.
   - `complete-new` inherits draft date/position/notes unless overridden, creates material/identity/site/`W` acquisition via the shared helper, moves the photo as primary, and marks the draft `completed`; `attach` accepts any `uploadCollectionPhoto` target type, links the photo (making it primary only if the record has none), and leaves provenance untouched; `discard` marks `discarded` and deletes the photo asset/attachment/file if unreferenced elsewhere. Foreign drafts return `404`; non-open drafts return `409`.

## Compatibility

- `GET /api/v1/system/info` advertises `field-capture` and `field-capture-drafts` in `capabilities` while leaving `min_client_version` unchanged (new features never raise `min_client_version`).
- Capability names checked by the client live in one typed list (`frontend/src/mobile/capabilities.ts`), verified against `SERVER_CAPABILITIES` by a backend contract test.
- Gating applies **only in the native Android APK shell** (the web/PWA bundle is served same-origin by its backend and keeps zero gating and zero `systemInfo.ts` dependency). The native shell refreshes `/api/v1/system/info` on foreground resume and reconnect so a server upgrade takes effect without reinstalling. When `field-capture` is absent, entry points are hidden and direct navigation or the launcher shortcut shows an update-server notice without blocking the rest of the app; when only `field-capture-drafts` is absent, Field capture works while **Save for later** and **To complete** are gated. Post-scan **Take photo** uses the existing photo upload endpoint and is not gated.

## Related decisions

- [ADR 0019: Offline outbox for field captures and drafts (`FIELD-OUTBOX-001`)](0019-field-capture-offline-outbox.md)
