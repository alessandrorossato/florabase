# Field capture (`FIELD-CAPTURE-001`)

> Summary: Mobile-first field capture workflow combining photo, GPS provenance, botanical identity, and wild (W) acquisition in one idempotent flow.

## Overview

Open **Field capture** (`#/field-capture`) from the **Record** sheet or the **New** menu (and Command Palette). In one screen you can:

1. Take or pick a photo (`<input type="file" accept="image/*" capture="environment">`).
2. Choose what you collected: **Seeds** (`seed_lot`), **Cutting** (`vegetative_lot`: stem, leaf, or root), or **Whole plant** (`plant` or `plant_group`).
3. Pick an existing botanical identity, a local WFO suggestion, or type a new scientific name (exact matches reuse the existing identity even offline).
4. Record your GPS position (`navigator.geolocation`) or enter coordinates manually.
5. Optionally adjust capture date, collector, collector number, provenance site name, collection location, label, or notes, then save.

## Saving for later (`#/field-capture/drafts`)

When photographing something whose botanical identity or material type you want to decide later (or at a desktop computer):

1. Capture a photo, a GPS/manual position, or both, then tap **Save for later** (no species or material choice required). The draft photo has location tags stripped before storage just like direct captures.
2. Open **To complete** (`#/field-capture/drafts`) via the badge-counted link on **Field capture** on your phone or desktop browser. Each draft shows its thumbnail, date, position (with accuracy), and notes, and offers three actions:
   - **Create new item:** opens **Field capture** prefilled with the draft's date, position, notes, and saved photo so you can pick the species/material and create the collection record, provenance site, and wild (`W`) acquisition.
   - **Attach to existing record:** links the saved photo to any `uploadCollectionPhoto`-supported record (via search or native label scan) without altering its provenance or overwriting an existing primary photo.
   - **Discard:** marks the draft discarded and deletes its stored photo if nothing else references it.
3. Open drafts and their metadata are included in full collection exports (`field_capture_drafts.csv`).

## Offline outbox (`FIELD-OUTBOX-001`)

When you lose signal in the field, **Field capture** and **Save for later** save your entry and photo locally in IndexedDB (`florabase-field-outbox`) and send them automatically when connectivity returns:

- **Offline form:** `#/field-capture` opens without waiting on the network using your last cached species and locations list (or free-text species with optional collection location when no cache exists yet). Exact species matches reuse your existing botanical identity when sent.
- **Scoping & safety:** entries are scoped to `(serverUrl, userId)` and never sent to another server or account. Signing out, switching servers, or forgetting a saved server warns with the waiting count and offers **Cancel** without silently deleting unsent entries.
- **Waiting to send (`#/field-capture/outbox`):** lists pending captures and drafts with status (`Waiting`, `Sending…`, `Photo waiting`, `Needs attention`, `Sent`), **Send now**, **Retry**, **Edit** (for `Needs attention` conflicts/validation errors), and confirmed **Discard** / **Discard photo** (when the server record or draft was already deleted or closed). **To complete** also shows a banner whenever offline drafts are waiting to send.
- **Photo location metadata while queued:** photos stored locally in IndexedDB keep their original EXIF/GPS metadata on the device until upload completes and the server losslessly strips location tags (at which point the local photo blob is deleted immediately).

## Provenance, privacy & EXIF handling

- **Where coordinates are stored:** exact 6-decimal WGS-84 coordinates and accuracy (`coordinate_accuracy_m`) are stored only in `provenance_sites` on your self-hosted PostgreSQL database.
- **No coordinates in default site names:** newly created sites are named `Field site YYYY-MM-DD` (with `#2`, … suffixes as needed) so coordinates never leak into labels or exports.
- **Photo location stripping:** photos uploaded through Field capture have EXIF GPS, XMP, and IPTC location metadata stripped losslessly before storage (preserving JPEG orientation and pixel bytes). Appended HDR gain maps, MPF secondary images, and motion photo clips after the primary image are also dropped from field-capture photos. Generated thumbnails never carry EXIF or GPS.
- **Permission scope:** location is requested only while on `#/field-capture` or when tapping **Use my position** — never at app startup or in the background.

## Related documents

- [ADR 0018: Idempotent field capture](../../decisions/0018-field-capture.md)
- [ADR 0019: Offline outbox for field captures and drafts](../../decisions/0019-field-capture-offline-outbox.md)
- [ADR 0014: Acquisitions and ITF2 provenance](../../decisions/0014-acquisitions.md)
- [Android mobile shell](../../operate/mobile.md)
