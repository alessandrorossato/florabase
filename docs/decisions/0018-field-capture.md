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
   - Android adds a data-free **Field capture** launcher shortcut (`io.github.alessandrorossato.florabase.FIELD_CAPTURE`) next to **Scan label**, and the post-scan **Label scanned** sheet adds **Take photo** for `uploadCollectionPhoto`-supported scanned records.
