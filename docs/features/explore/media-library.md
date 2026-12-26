# Shared media library — ATTACHMENT-005

> Summary: Shared media library, local/external attachments, fetch safety, and primary imagery (ATTACHMENT-005).

Implementation on `feat/shared-media-library`; handoff boundary: **READY_FOR_VISUAL_REVIEW**.
This document supersedes the ownership/removal portions of the historical ATTACHMENT-003/004
contracts. Supplier imagery is added by SUPPLIER-003; Harvest remains an explicit shared target.

## Inspected previous contract

The running model supported direct photos on SeedLot, Sowing, Plant, PlantGroup and Event, using
five concrete foreign keys. Supplier had no photo relationship. BotanicalIdentity had a distinct
one-current-cover relationship. LocalCollectionPhoto uniquely owned Attachment; external references
combined asset metadata with exact target and caption. Primary selection was separate and available
only on SeedLot, Plant and PlantGroup. Local removal previously removed its owned binary through
pending-delete retry. Target/source locks, cross-owner advisory guards, restrictive target foreign
keys, authenticated files and fixed 320px WebP responses already existed.

## Current contract

| Concept                       | Persisted responsibility                                                                                                                                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `MediaAsset`                  | UUIDv7, local/external kind, one unique protected Attachment for a local original or optional external snapshot, canonical HTTPS image/source metadata, fetched_at, title, attribution/licence, optional dimensions, state, UTC timestamps |
| `Attachment`                  | Original key, filename, validated MIME, byte size, SHA-256, binary deletion state and creation timestamp; backend-only original file                                                                                                       |
| `RecordMediaLink`             | Asset ID, exactly one of the SeedLot/Sowing/Plant/PlantGroup/Event/Harvest/Supplier target foreign keys, per-record caption, nonnegative display order, UTC timestamps                                                                     |
| `CollectionPrimaryPhoto`      | Exact SeedLot/Plant/PlantGroup/Harvest/Supplier and selected local/external link ID; independent for each target                                                                                                                           |
| `BotanicalIdentityCoverImage` | One exact identity, asset ID and matching source kind; a separate active reference                                                                                                                                                         |

The old local/external Python photo names are compatibility views over one link table. Asset fields
are forwarded to the associated asset; they are not copied into each relationship. Link identity is
immutable: reassociation requires unlink plus a new link. Composite foreign keys enforce asset kind
and exact primary target; a trigger also verifies the primary source kind. Per-target unique
constraints prevent duplicate `(asset, target)` links. Target deletion remains restrictive; Event's
existing delete action is blocked until its record links are removed.

Primary is explicit. No upload, link, unlink or cover mutation guesses a selection or replacement.
The same asset can be primary for A and secondary for B. Unlinking A clears only A's designation.
Sowing and Event remain photo targets without a primary API. BotanicalIdentity remains excluded from
RecordMediaLink and uses its separate cover; Supplier is an ordinary explicit media target.

### Retention and guarded deletion

Unlinked means **zero RecordMediaLinks**. Fully unreferenced means zero record links
**and zero BotanicalIdentity cover references**. Both local and external assets may remain unlinked
indefinitely. A cover-only asset is unlinked, valid in the Gallery, and ineligible for deletion.

Gallery creation may create an unlinked asset. Record upload creates the new asset and record link
in one database transaction; a failure cleans only its newly written original. Removing the last
link retains the asset, original and thumbnail. Cover replacement/removal retains the former asset
and original. There is no age-based cleanup, link-count garbage collection or automatic purge.

Only **Delete media asset** can remove a fully unreferenced asset. The API returns 409 with both
reference counts while any link or cover remains. Local deletion commits asset and Attachment
`pending_delete`, hides content, removes its original and derivative, then removes metadata. Failed
storage cleanup remains visible in the Gallery as pending deletion and can be explicitly retried.
An unexpectedly missing active original reports 409 before the next retry completes. External asset
deletion also removes a saved snapshot and its derivative, using the same guarded lifecycle, and makes no network request. There is no cascade-unlink action.

### Concurrency

Link creation, metadata changes, primary selection and unlink use target → asset → link locks;
local primary selection additionally locks/validates Attachment. Concurrent target selections
serialize. Asset deletion locks the asset before counting references and touching the binary.
Database insert/update reference triggers lock that same asset and reject pending-delete media;
FK restrictions protect actual deletion, and a state transition trigger rejects pending deletion
while references exist. These guards also apply to direct SQL writes. Cover mutations lock the
identity and reference the asset under the same database guard. Link identity cannot change beneath
the discovery/locking sequence. Conflicts roll back and return actionable errors.

## API and compatibility

All reads require an owner session; writes require existing owner, exact-Origin and CSRF guards.
No API reveals original storage keys or paths.

| Operation                            | `/api/v1` route                                                                         |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| Gallery                              | `GET /media-assets` with query, kind, association, target, visibility, bounded limit/offset |
| Detail / metadata / guarded deletion | `GET`, `PATCH`, `DELETE /media-assets/{id}`                                             |
| New local / external asset           | `POST /media-assets/local`, `POST /media-assets/external`                               |
| Paginated record choice              | `GET /media-targets/{target_type}`                                                      |
| Link existing                        | `POST /collection-records/{target_type}/{target_id}/media-links`                        |
| Link context / unlink                | `PATCH`, `DELETE /media-links/{id}`                                                     |
| Save / refresh external snapshot     | `POST /media-assets/{id}/save-local-copy`, `POST /media-assets/{id}/refresh-local-copy` |
| Remove external snapshot             | `DELETE /media-assets/{id}/local-copy`                                                  |
| Shared thumbnail                     | `GET /media-assets/{id}/thumbnail`                                                      |

Existing Photos, cover, content and primary routes remain available. Photo IDs now identify links;
photo/cover responses add `media_asset_id`, and photo responses add `display_order`. Legacy record
photo DELETE now **unlinks** and retains media. Legacy cover replacement/DELETE now changes the
cover reference and retains the former asset; the cover confirmation and success message make this
retention explicit. Direct Attachment DELETE remains guarded and forwards
fully unreferenced assets to the explicit media deletion lifecycle. Integrations must account for
these intentional removal semantics. OpenAPI and generated TypeScript declarations change together.

## User workflows and privacy

Open **Explore → Media**. Search title, original filename or attribution, and filter source,
record-link state or linked record type. Desktop selection deliberately opens a bounded Quick Preview with the complete protected original,
attribution/licence and actual linked-record and separate Identity-cover context. Opening
details shows a prominent original, technical/source metadata, links, captions, order and primary state.
Narrow screens open details directly. Detail URLs preserve search/source/association/target and the
validated 24-row offset; the Media breadcrumb and browser history restore applicable gallery
context and invoking-card focus, with a heading fallback when the card is absent. Offsets remain
navigation state, excluded from Saved Views. Detail supports editing shared metadata, linking one supported
record at a time, editing its context/order, selecting/clearing primary where eligible and unlinking.
Guarded asset deletion is visually separate and unavailable while references remain.

### The gallery — MEDIA-GALLERY-001

- Photos are shown whole, in rows that fill the width. Each keeps the proportions stored with the
  asset, so its space is reserved before it loads. The last row of a month is not stretched. The
  layout is CSS only (`media.css`, `--media-ratio` and `--media-row`): rows are about 160 px high on
  a computer and 110 px on a phone, and more when few photos fit in one. A photo wider than 3:1 or
  taller than 1:2 stays whole inside a tile of that shape.
- With the default order, newest and oldest, photos are grouped under **Added in <month>**. This is
  `created_at` in the reader's time zone, not the date the photo was taken, which Florabase does not
  store. Ordered by name there are no months.
- There is no text under the photos. The name appears on hover and keyboard focus and is always the
  accessible name. The globe icon marks an external reference that is not stored locally. An asset
  without a stored image or thumbnail is a square with an icon and its name.
- **Show more** adds 24 photos below and continues the open month. The address keeps `offset`, the
  start of the last page shown, in the same history entry. Back and refresh load everything up to
  that page (at most 96 assets for each request) and return to the photo that was opened.
- **Hidden photos (`MEDIA-HIDE-001`).** `media_assets.hidden_from_gallery` leaves an asset out of this
  gallery and nowhere else: records, covers, primary photos, global search and **Link existing media**
  still show it. **Hide from gallery** and **Show in gallery** are in Quick Preview and in the details
  page (`PATCH /media-assets/{id}` with `hidden_from_gallery`). The **Gallery** filter shows the hidden
  ones, and a line above the photos says how many match the current search.
  - An image added on a supplier's page starts hidden, because it is mostly a logo. An image added in
    Media and linked to a supplier later stays as it is. Links never change the choice afterwards: an
    image added on a supplier's page and then linked to a plant stays hidden until someone shows it.
  - Migration `20261226_0068` applied a similar rule once to the existing images: it hid the images linked to suppliers only.
    One that is also on another record, or is an identity's cover, stayed in the gallery.
  - `GET /media-assets` takes `visibility` (`shown`, `hidden`, `all`; default `all`) and answers with
    `hidden_total`, the hidden matches of the same search and filters.
- Thumbnails are at most 320 px on the long side, so on a high-density screen the photos of a tall
  row are slightly soft.

Quick Preview offers **Save local copy** only for an external reference without a saved snapshot.
The action tells the operator it contacts the source, uses the existing authenticated copy endpoint,
and updates the open preview and gallery without discarding the selected asset or directory state.
Saved and ordinary local assets do not show that action; Refresh and Remove remain in detail.
Wikipedia and Wikimedia Commons file pages (`/wiki/File:...`, including localized file namespaces)
are accepted as the image address and converted to the direct image address; copies send a
`Florabase/<version> media-copy (+https://florabase.eu)` User-Agent, to which Wikipedia and Wikimedia
requests add the operator's [optional contact](../../operate/deployment.md#contact-for-online-sources),
and any other web page is refused with a request for
the image's own address.

Record Photos offers **Add new media**, **Add external image** and **Link existing media**. Choose
one asset, supply record-specific caption/order, then explicitly designate primary if desired.
This copies no binary. Photos also links to media detail. Shared attribution is labelled as shared;
captions and order remain per record. Native controls and the existing trapped-focus PhotoDialog
provide keyboard navigation, Escape closing and return to the initiating control.

An **external reference** retains its canonical URL and attribution as the history of where the image
came from. Media, Quick Preview and Photos show only the stored copy: they never load the remote
image in the browser. While a stored original loads, its thumbnail stands in with **Loading image…**.
**Save local copy** fetches the image into Florabase's protected storage. It is offered for older
link-only references and for images whose download failed, also on the photo card. The asset stays
external with the same UUID and references. A **local MediaAsset** remains a separate uploaded-image
kind; saving an external snapshot creates no second MediaAsset.

When a saved copy exists, Gallery, Quick Preview, record directories, Dashboard, Events, Photos and
identity covers use protected local content without contacting the external host. Cards distinguish
not stored locally from local copy saved; detail records the saved UTC date. **Refresh local copy**
explicitly fetches the canonical URL and replaces the snapshot and derivatives; a failed fetch,
decode or derivative preparation preserves the previous copy. **Remove local copy** confirms removal
of saved bytes only and retains URL, attribution, links, captions/order, primary selections and covers.
A new identity cover from an address is saved together with its image: when the download fails, the
form says so and neither the cover nor a MediaAsset is stored (`save_local_copy` in
`PUT /botanical-identities/{id}/cover-image/external`). Without `save_local_copy` the API still stores
the link alone, as before. The server announces this as the `identity-cover-copy` capability, and the
hidden photos as `media-hide`. On a server without them, the Android app saves the cover and copies the
image in a second request, and shows neither the **Gallery** filter nor the hide and show buttons.
An absent copy leaves a placeholder and **Save local copy**. Identity covers follow
the same rule on every page: a cover that is still only a link is never loaded from its host.

**Settings → Photo storage** (`UI-POLISH-007`, superseding `MEDIA-SETTINGS-001` form inputs) explains the
fixed media storage policy. Adding an external image URL in Media, Photos or identity covers always
triggers the guarded backend fetch to store a protected local copy in Florabase, while recording the
source URL automatically; the link-only vs. local-copy toggle has been removed from the UI. Existing
link-only media stay as they are (no backfill, no background fetch), and Florabase never fetches
remote images on its own or on import. Attribution and licence inputs are no longer collected in the
UI; any attribution or licence metadata already stored remains in the database, in data exports, and
read-only in media details. The four `media_*` columns in the `application_settings` singleton
remain in place unused by the UI (no schema migration).

### Fetch safety and snapshot concurrency

The backend fetches only for explicit Save/Refresh; metadata writes, reads and migrations never
fetch. Canonical creation retains its HTTPS validation. Each fetch/redirect accepts only HTTP/HTTPS,
rejects credentials/control characters/scoped addresses and resolves all destination addresses.
Any non-global, loopback/private/link-local/multicast/reserved destination is refused, including
mapped/transition IPv6. The TCP socket connects directly to the selected validated numeric IP;
TLS still verifies the original hostname and sends its SNI. DNS is not repeated at connection time.
No environment proxy, credentials, cookies, automatic redirect/retry or content decompression is used.
All redirects are revalidated, with three redirects maximum. DNS and the entire request/stream share
a 15-second deadline; a deadline timer shuts down the socket, including slow response bodies.
Responses are capped at the configured Attachment limit (25 MiB default), require JPEG/PNG/WebP
Content-Type, and then pass the normal signature/MIME, structure, full-decode, animation and pixel-bomb
checks. Fetch failures disclose concise public messages, without internal resolver/connection details.

Asset-row locks serialize save/refresh/remove/delete across processes. Copy endpoints run in request
worker threads so waiting for that lock cannot block a fetch's event loop. Validated new bytes and a
new derivative are finalized before committing the Attachment pointer swap. Old content is marked
pending deletion and retained by one durable `copy_cleanup_attachment_id` until cleanup completes.
The schema requires that cleanup attachment to differ from the currently published snapshot.
This is a retry marker, not media history. Explicit subsequent copy/deletion actions retry interrupted
cleanup; there is no background purge or age/reference heuristic. A removal publishes reference-only
state before deleting pending bytes; failures retain the cleanup pointer and can be retried. A crash
before the new pointer commits has the existing upload pipeline's documented inaccessible-file
recovery boundary. Versioned protected thumbnail URLs prevent a refresh showing a stale browser copy.

## Storage, queries and basic resource impact

Each local asset or saved external snapshot has one protected original and one regenerable WebP derivative, regardless of link count.
Original validation remains JPEG/PNG/WebP, 25 MiB maximum, existing trusted sharded storage and
symlink/path guards. Independent uploads are independent assets even when bytes match. The existing
safe renderer applies orientation, no upscale and a 320px maximum edge. Cache files live under the
backend's private `.thumbnails` directory, keyed by asset ID/digest/transform version. The asset lock
serializes first generation across workers and all three Gallery/photo/cover thumbnail routes.
ETags are private, vary by Cookie, and validate active content before conditional responses.
Uploaded originals, persistent external snapshots and PostgreSQL remain the paired backup; derivatives are disposable and regenerate after
restore. See [backup and restore](../../operate/backup-restore.md).

Gallery uses two SELECTs independent of page size: total and paginated assets with grouped link/cover
counts. It returns counts rather than a linked-record graph. Detail uses batched target reads, at
most one per supported type, plus primary and cover queries; no per-link asset lookup. Record
choices use two SELECTs, with identity labels joined to the requested target; Harvest choices additionally
batch material-derived titles for the bounded page. Primary summaries
retain at most three batched queries; the empty case uses one. Regression instrumentation counts
SELECTs, excluding fixture savepoints and expired-object setup. Linking three records leaves one
original and one derivative; a 640×320 fixture renders 320×160 and repeated reads reuse its bytes.
The synthetic browser fixture stores originals of 4,715/5,484/4,793 bytes and derivatives of
1,140/1,192/1,752 bytes (320×192, 192×320 and 320×320 respectively). These are fixture
measurements, not real-photo compression guarantees. Unnamed record labels and picker options use
the trailing ID characters; UUIDv7 timestamp prefixes cannot distinguish nearby creations.
Frontend workspaces remain lazy chunks and grid/picker images use thumbnails with lazy decoding;
full originals load only for deliberate Quick Preview or dedicated detail. This is basic evidence, not the later resource project.

## Migration and rollback

Alembic revision **20261001_0027**, parent `20260925_0026`, copies existing metadata into assets and
links without accessing or moving binaries. Existing local asset IDs use Attachment IDs; external
asset IDs use former reference IDs, and external-cover assets use cover IDs. Link IDs, exact targets,
caption and timestamps survive; primary IDs/source IDs/timestamps are untouched. Display order
preserves the previous chronological `(created_at, id)` order per exact target. Local cover and
external cover IDs remain, now referencing assets. Existing standalone Attachments become standalone
assets; a former linked/cover-owned original never becomes accidentally unreferenced. Existing
technical file metadata stays byte-for-byte intact. Legacy dimensions remain unknown until a later
explicit processing requirement; migration does no image decoding.

Revision **20261001_0028** adds optional fetched-at and durable pending-copy-cleanup metadata and
allows external assets to reference one Attachment. Existing external copies are absent. No migration
performs network access, moves files or creates references. Its downgrade refuses while external
copies/cleanup remain; explicit copy removal permits rollback to 0027. The 0027 populated-downgrade
guard and complete empty migration cycle remain in force.

A populated downgrade cannot represent shared links or retained assets in the old exclusive model.
It deliberately refuses while media metadata exists and requires restoring the paired pre-upgrade
backup. An empty-schema downgrade recreates the old photo/cover/primary schema; reupgrade is tested.
Take a coordinated backup before the explicit operator migration; startup never migrates.

## Verification and review evidence

Focused backend tests cover atomic upload/rollback, source and target integrity, independent
caption/order/primary, last-unlink retention, cover-only deletion guards, pending retries, thumbnail
reuse, HTTP auth/CSRF and bounded queries. PostgreSQL races prove duplicate linking, link/delete and
primary replacement serialization. A representative legacy fixture proves local files, multiple
photos, external metadata, primary, both cover modes, untouched no-photo records, standalone media
and guarded downgrade. Historical migration tests continue testing their own revision with explicit
legacy SQL rather than using today's ORM against an old schema. Frontend tests cover Gallery,
detail, picker, linker, upload, primary, caption/order, unlink/delete distinction and external opt-in.
External-copy tests cover persistence/read resolution, identity/link/primary/cover retention, byte and
derivative replacement, failed refresh, deletion/removal cleanup and recovery, pixel bombs, MIME/size/
timeout/redirect/IP validation, DNS pinning with hostname TLS verification, and PostgreSQL lock races.

The final `make feature-verify` result and tree receipt are reported in the handoff. It covers full
quality checks, backend/frontend suites, PostgreSQL integration, API drift, feature graph, workflow
helpers, production builds, empty migration cycle and whitespace. No coverage threshold, timeout,
assertion or runner setting is relaxed. Operator visual acceptance is still required.

### Rendered browser review

The isolated `florabase-media-review` Compose project used tmpfs PostgreSQL and synthetic images,
records and external example URLs; no normal operator volumes or media were touched.

| Viewport   | Rendered evidence                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1440 × 844 | Gallery: 29 assets, 24/5 pagination, local three-shape grid and compact preview; landscape detail with three distinct links; Photos primary set/clear                          |
| 1024 × 844 | Gallery opens dedicated detail; local grid; square/landscape detail; Photos and asset picker; record picker including Sowing; last collection unlink retains cover-only square |
| 390 × 844  | Natural scrolling Gallery/detail/Photos; local image containment; asset reuse with caption/order; record picker; wrapped actions; separate cover counts and blocked deletion   |

Search and source/all/linked/unlinked filters were exercised, including a cover-only asset in the
unlinked filter and an empty search. Native keyboard Escape closed pickers and returned focus to
the initiating control. The external detail initially had zero external `<img>` elements; explicit
opt-in to the synthetic inaccessible host showed Image unavailable. Delete confirmation was
inspected and cancelled; actual deletion/retry is proven by integration tests. Reviewed document
widths were 1440/1024/375 at the corresponding viewport widths, with no horizontal overflow.
Desktop compact preview was shortened during review so its detail action remains reachable.
Screenshots are provided with the operator handoff. This is implementation review evidence;
operator visual acceptance is still pending.

### External-copy rendered follow-up

The follow-up used two synthetic external references in the same isolated review project and a public
Python Software Foundation PNG as an explicit inbound fetch fixture. Save and Refresh succeeded
through the real pinned fetcher. The saved external asset retained its UUID, Plant link, caption/order
and primary selection. Reference-only and saved states were reviewed in Gallery at 1440 × 844,
1024 × 844 and 390 × 844; desktop Quick Preview shows the saved date. Detail separates Preview once,
Save, Refresh and Remove copy. Tablet/mobile removal confirmations were inspected and cancelled;
Escape restored focus. Actual removal, retry and byte cleanup are covered by integration tests.

DOM image sources in Gallery, Quick Preview, Plant directory/detail/Photos, Dashboard and Events were
protected `/api/v1` URLs, with no external image URL used to render the saved reference. Reviewed
page widths stayed within 1440, 1024 and 390 pixels respectively, with no horizontal overflow. Copy labels
stay concise; saved metadata and actions wrap naturally on mobile. Screenshots accompany the handoff.
Operator acceptance remains pending.

### Exact changed-file inventory

```text
README.md
backend/alembic/env.py
backend/alembic/versions/20261001_0027_shared_media_library.py
backend/alembic/versions/20261001_0028_external_media_copies.py
backend/openapi.json
backend/src/florabase/api/router.py
backend/src/florabase/attachments/service.py
backend/src/florabase/attachments/storage.py
backend/src/florabase/botanical_identities/service.py
backend/src/florabase/collection_photos/api.py
backend/src/florabase/collection_photos/model.py
backend/src/florabase/collection_photos/primary.py
backend/src/florabase/collection_photos/schemas.py
backend/src/florabase/collection_photos/service.py
backend/src/florabase/media/__init__.py
backend/src/florabase/media/api.py
backend/src/florabase/media/copies.py
backend/src/florabase/media/fetch.py
backend/src/florabase/media/schemas.py
backend/src/florabase/media/service.py
backend/tests/integration/test_attachment_api.py
backend/tests/integration/test_botanical_identities.py
backend/tests/integration/test_collection_photo_migration.py
backend/tests/integration/test_database.py
backend/tests/integration/test_external_media_copies.py
backend/tests/integration/test_primary_photo_api.py
backend/tests/integration/test_primary_photo_concurrency.py
backend/tests/integration/test_primary_photo_migration.py
backend/tests/integration/test_shared_media.py
backend/tests/integration/test_shared_media_concurrency.py
backend/tests/integration/test_shared_media_migration.py
backend/tests/test_attachment_service.py
backend/tests/test_attachment_storage.py
backend/tests/test_collection_photo_api.py
backend/tests/test_collection_photos.py
backend/tests/test_event.py
backend/tests/test_identity_covers.py
backend/tests/test_media.py
backend/tests/test_media_copies.py
backend/tests/test_media_fetch.py
backend/tests/test_primary_photo.py
docs/architecture.md
docs/attachment-004-review.md
docs/backup-restore.md
docs/decisions/0006-local-attachment-storage.md
docs/deployment.md
docs/domain-model.md
docs/features.json
docs/media-library.md
docs/product-roadmap.md
docs/progress.md
frontend/src/App.tsx
frontend/src/api/schema.d.ts
frontend/src/events/EventTargetPhoto.test.tsx
frontend/src/media/MediaEditor.tsx
frontend/src/media/MediaLinker.tsx
frontend/src/media/MediaPicker.tsx
frontend/src/media/MediaPreview.tsx
frontend/src/media/MediaScreen.test.tsx
frontend/src/media/MediaScreen.tsx
frontend/src/media/api.ts
frontend/src/media/helpers.ts
frontend/src/media/targets.ts
frontend/src/photos/BotanicalIdentityCover.test.tsx
frontend/src/photos/BotanicalIdentityCover.tsx
frontend/src/photos/PhotosSection.test.tsx
frontend/src/photos/PhotosSection.tsx
frontend/src/photos/PrimaryPhotoVisual.test.tsx
frontend/src/photos/PrimaryPhotoVisual.tsx
frontend/src/photos/RecordVisual.test.tsx
frontend/src/photos/RecordVisual.tsx
frontend/src/styles.css
```

HARVEST-001 extends supported record targets with Harvest and its independent explicit primary.
Harvest unlink/deletion retains MediaAssets; owned journal Events resolve Harvest imagery through
the aggregate relationship without duplicate media links. SUPPLIER-003 subsequently adds Supplier
as a separate explicit target, described below.
See [Harvest media contract](../collection/harvests.md).

## Supplier media — SUPPLIER-003

Supplier has zero or many ordinary RecordMediaLinks and at most one explicit primary representative.
The designation belongs to the exact Supplier context, with independent state for every other linked
record. Upload/link never guesses primary. Unlink clears only that designation and retains the asset,
its bytes and other links. Supplier retirement retains links; there is no Supplier hard-delete API.
Restrictive foreign keys require explicit unlink before direct SQL deletion. No logo role, category,
SupplierAttachment or acquisition semantics are added. No imagery inherits through Supplier, SeedLot,
Sowing, Plant/PlantGroup, BotanicalIdentity or Dashboard.

Media Target offers All media, Collection media, Suppliers, Seed lots, Sowings, Plants, Plant groups,
Events and Harvests. `target=collection` means an EXISTS link to seed_lot, sowing, plant, plant_group,
event or harvest; `target=supplier` means an EXISTS Supplier link. No title/filename guessing occurs.
Supplier-only media is excluded from Collection. A shared Supplier + Plant asset appears once in both
filters. These predicates compose with query, kind and association, and use the same deterministic
created_at/id pagination and unique-asset total in two SELECTs. The existing API field
`collection_link_count` now counts all RecordMediaLinks, including Supplier; UI labels it Record links
for compatibility. Linked/unlinked likewise considers every supported record target.

Supplier choices use two bounded SELECTs with literal name search and stable name/id ordering.
Supplier list counts and primary summaries use at most four SELECTs (list plus the existing three-query
primary helper), regardless of directory size; an external-only primary directory uses three.
Directory and Quick Preview use protected thumbnails only. Detail reuses shared Photos plus media
detail actions for metadata and Save/Refresh/Remove local copy. Reference-only external primaries show
a neutral placeholder until a local copy is saved; saved copies use authenticated thumbnails. All
existing authentication, owner mutation, CSRF/Origin, attribution/licence and fetch safety apply.

Revision `20261005_0033`, parent `20261004_0032`, adds nullable Supplier FKs, exact-target checks,
duplicate-link/primary uniqueness and exact link/primary composite FKs. It updates the immutable-link
guard for current targets; no assets, files or pre-existing links change and there is no backfill.
Downgrade checks both Supplier links and designations before any DDL and refuses populated history.
Explicit unlink retains MediaAssets; after Supplier state is empty downgrade/re-upgrade preserves
existing collection links. See [handoff and acceptance evidence](../../archive/SUPPLIER-003/supplier-003-handoff.md).
