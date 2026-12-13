# Unified Entry Flow (`ENTRY-FLOW-001`) — Phase 1 Design Note

> Summary: Phase 1 design specification for ENTRY-FLOW-001 (unified + Record page, guided acquisition flows, deep-link parent pickers, UX-02/10/12/15/23, and Settings/Export doc-tag links) prepared against origin/main 3cad9755 (DB head 20261213_0060; zero migrations).

**Branch:** `feat/entry-flow-001`  
**Base:** `origin/main` `3cad9755` (DB head `20261213_0060`)  
**Migrations:** None  
**API stability:** New endpoint classified `internal` under `API-001` (`backend/src/florabase/api/stability.py`).  
**Scope boundaries:** Implements `ENTRY-FLOW-001` (Phase 2) and prepares `frontend/src/record/` cleanly for `MOBILE-UX-001` slice d (Phase 3 on the same branch). Does **not** alter Schedule's completion flow (batch 17f), label printing, or non-inventory i18n catalogues (`UX-COPY-001`, batch 17f).

---

## 1. Inventory

### 1.1 Current creation and recording entry points

Every creation or recording trigger verified in `frontend/src/` on `3cad9755`:

| Surface | Location (`file:line`) | Current trigger / target | Disposition in `ENTRY-FLOW-001` |
| --- | --- | --- | --- |
| **Desktop rail `+ Record` button** | `frontend/src/shell/WorkbenchShell.tsx:712-724` | `openRecord()` → opens `RecordSheet` dialog (`aria-haspopup="dialog"`) | **Redirected to `#/record`** via `openRecord()` navigating to `#/record` (button stays in rail, `aria-haspopup` removed, `aria-current="page"` when on `#/record`). |
| **Phone bottom bar centre `+ Record` button** | `frontend/src/shell/WorkbenchShell.tsx:932-950` | `openRecord()` → opens `RecordSheet` | **Redirected to `#/record`** (same single `openRecord` hook defined by `MOBILE-UX-001` slice a; outbox waiting badge preserved). |
| **Phone header Scan button (web fallback)** | `frontend/src/shell/WorkbenchShell.tsx:789-802` | Native calls `requestNativeScan()`; web calls `openRecord()` | **Redirected to `#/record?flow=scan-label`** on web; native keeps `requestNativeScan()` unchanged. |
| **Desktop panel `+` New menu** | `frontend/src/shell/WorkbenchShell.tsx:826-851` & `frontend/src/shell/navigation.ts:257-277` (`createActions`) | `OverflowMenu` (`ariaLabel="New record"`) listing 11 create links | **Removed** (UX-02). `createActions` removed from `navigation.ts`. |
| **`RecordSheet` dialog** | `frontend/src/shell/RecordSheet.tsx:37-59, 240-433`, mounted at `WorkbenchShell.tsx:1134-1144` | Modal with context actions, 3-kind search, label link/camera scan, and 5 workflow links | **Removed** (UX-02). Camera/label-link scanner (`CameraScan`, `NativeScanButton`, `labelRoute`) extracted into `frontend/src/record/LabelScanFlow.tsx` for the "Open a label (scan / paste link)" choice. |
| **Command palette Create group** | `frontend/src/shell/CommandPalette.tsx:20, 160-172, 224, 244` | Lists `createActions` | **Redirected to `#/record` choices**: replaces `createActions` with the unified `#/record` choice list (each pointing to `#/record?flow=<id>` or `#/field-capture`, filtered by `hasFieldCapture` and search query/synonyms). |
| **Today header "Quick add plant" button** | `frontend/src/collection/DashboardScreen.tsx:517-521` | `<ActionLink href="#/quick-add">Quick add plant</ActionLink>` | **Removed** (UX-02). |
| **Today "Record" side panel** | `frontend/src/collection/DashboardScreen.tsx:374-407` & `frontend/src/events/recordWorkflows.ts:7-16` | Hardcoded links (`#/events`, `#/harvests?action=create`, `#/sowings?action=create`, `#/cuttings/new`, `#/plants`, `#/schedule`, `#/schedule?action=create`) | **Replaced** by the shared `RecordChoiceGrid` component (`frontend/src/record/RecordChoiceGrid.tsx`) showing the exact same choices as `#/record` (UX-15: every tile opens its real flow or form). |
| **Journal "+ Record" menu** | `frontend/src/events/GlobalEventsScreen.tsx:111`, `frontend/src/events/RecordLauncher.tsx:11-134`, `frontend/src/events/recordWorkflows.ts:7-16` | `OverflowMenu` mixing journal target picker + global `recordWorkflows` | **Global workflow menu removed** (UX-02). `recordWorkflows.ts` deleted. `GlobalEventsScreen` primary action becomes `<ActionLink icon="add" variant="primary" href="#/record?flow=journal">` (or `#/record` — see Open Question 1). `RecordLauncher.tsx` removed. |
| **`#/quick-add` route** | `frontend/src/App.tsx:205-210, 476, 947-948`, `frontend/src/quick-add/QuickAddScreen.tsx` | Standalone Quick add plant form | **Compatibility alias**: `#/quick-add` renders `<RecordScreen initialFlow="got-plant" />` (old bookmarks/links open the "I got a plant" flow). `QuickAddNameField` (`frontend/src/quick-add/NameField.tsx`) is reused by the species step. `POST /api/v1/quick-add/plant` remains unchanged. |
| **WorkspaceHome section tile quick actions** | `frontend/src/workspaces/WorkspaceHome.tsx:64-184` | Per-section "New seed lot", "New sowing", "New plant", "Record harvest", "New location", "Plan work", "New botanical identity", "New supplier", "New order" | **Kept** (scoped to the workspace overview tile for that section). |
| **Per-page directory create buttons** | `SeedLotScreen.tsx:2871`, `SowingScreen.tsx:2038`, `PlantScreen.tsx:3729`, `HarvestScreen.tsx:616,1051`, `Cuttings.tsx:320`, `LocationScreen.tsx:971`, `BotanicalIdentityScreen.tsx:2703`, `SupplierScreen.tsx:1522`, `OrderScreen.tsx:1344`, `AcquisitionsScreen.tsx:213`, `ScheduleScreen.tsx:850`, `GeographyWorkspace.tsx` | Directory header/empty-state create buttons (`#/seeds?action=create`, etc.) | **Kept** (scoped to the directory page you are on). |
| **Plant / Plant group detail header actions** | `frontend/src/plants/PlantScreen.tsx:647-750, 864-885, 3956, 4149-4163` | Primary: "Record harvest" (Plant) / "Extract plant" (active Group); menu: Move, Re-identify, Cross, Take cuttings, Split, Transfer, Print, Edit, Undo | **Kept and reordered per UX-10** (first/primary action becomes "Add journal entry"; "Record harvest" and "Extract plant" move to secondary Actions menu; see §4). |
| **Other record-scoped detail actions** | `BotanicalIdentityScreen.tsx:697-730, 941-967, 2852-2886`, `IdentityCollectionHub.tsx:28-96`, `IdentitySourceAction.tsx:94, 201-214`, `OrderScreen.tsx:426`, `OrderPicker.tsx:228`, `CuttingDetails.tsx:452, 552, 787, 863, 1816, 2057`, `RecordTimeline.tsx:255, 388`, `EventJournal.tsx:537-598`, `shell/recordContext.ts:27-89` | Actions scoped to the currently open record (add seed lot for identity/order, start sowing, start rooting attempt, schedule activity, add journal entry) | **Kept** (scoped to that record). |
| **Android shortcuts & post-scan / share sheets** | `frontend/src/mobile/NativeLabelScan.tsx:249`, `frontend/src/mobile/NativeShareSheet.tsx:339`, `mobile/android/.../shortcuts.xml` | `#/field-capture?camera=1`, `#/field-capture`, `SCAN_LABEL`, `FIELD_CAPTURE`, post-scan actions | **Kept unchanged**. |

---

### 1.2 UI strings using "record" as a noun (in-scope surfaces vs deferred)

"Record" as a **verb** (e.g., `+ Record`, `Record harvest`, `Record sowing`, `Record phenology`, `Record a cross`) stays. Every **noun** occurrence on the shell, Today, the Record page, RecordSheet (removed), CommandPalette, creation menus, and reused BulkCare/EventJournal strings touched by this increment:

#### In-scope changes (changed or removed in `ENTRY-FLOW-001`)

| Catalogue (`frontend/src/i18n/locales/en/`) | Key | Current English text | Action / replacement |
| --- | --- | --- | --- |
| `shell.json` | `app.selfHostedBotanicalRecords` | `Self-hosted botanical records` | `Self-hosted botanical collection` |
| `shell.json` | `commandPalette.jumpToAnySectionOr` | `Jump to any section or start a new record.` | `Jump to any section or record something new.` |
| `shell.json` | `commandPalette.matchingRecords` | `{count, plural, one {{count} matching record.} other {{count} matching records.}}` | `{count, plural, one {{count} matching item.} other {{count} matching items.}}` |
| `shell.json` | `commandPalette.matchingRecordsShowing` | `{count, plural, one {{count} matching record, showing {shown}.} other {{count} matching records, showing {shown}.}}` | `{count, plural, one {{count} matching item, showing {shown}.} other {{count} matching items, showing {shown}.}}` |
| `shell.json` | `commandPalette.noRecordsMatch` | `No records match “{trimmed}”.` | `No items match “{trimmed}”.` |
| `shell.json` | `commandPalette.recordSearchIsUnavailableRight` | `Record search is unavailable right now. Sections and actions still work.` | `Collection search is unavailable right now. Sections and actions still work.` |
| `shell.json` | `commandPalette.records` | `Records` | `Collection items` |
| `shell.json` | `commandPalette.searchRecordsSectionsAndActions` | `Search records, sections and actions` | `Search your collection, sections and actions` |
| `shell.json` | `commandPalette.searchingRecords` | `Searching records…` | `Searching your collection…` |
| `shell.json` | `commandPalette.typeAtLeastTwoCharacters` | `Type at least two characters to search records.` | `Type at least two characters to search your collection.` |
| `shell.json` | `workbenchShell.newRecord` | `New record` | **Removed** (panel `+` New menu deleted) |
| `shell.json` | `recordSheet.anotherRecord` | `Another record` | **Removed** (`RecordSheet` deleted) |
| `shell.json` | `recordSheet.countMatchingRecordsCount` | `{count, plural, one {{count} matching record} other {{count} matching records}}` | **Removed** (`RecordSheet` deleted) |
| `shell.json` | `recordSheet.matchingRecords` | `Matching records` | **Removed** (`RecordSheet` deleted) |
| `shell.json` | `recordSheet.searchIsUnavailableOpenThe` | `Search is unavailable. Open the record from Plants or Sowings.` | **Removed** (`RecordSheet` deleted) |
| `shell.json` | `savedViewRemoval.removeFromCollectionAndReference` | `Remove “{name}” from {surface}? Collection and reference records are kept.` | `Remove “{name}” from {surface}? Your collection items are kept.` |
| `shell.json` | `sectionDescriptions.bringRecordsInFromCsv` | `Bring records in from CSV and export them back out.` | `Bring items in from CSV and export them back out.` |
| `shell.json` | `sectionDescriptions.printedLabelsAndQrCodes` | `Printed labels and QR codes for your records.` | `Printed labels and QR codes for your plants and seed lots.` |
| `shell.json` | `sectionDescriptions.whatHappenedToEachRecord` | `What happened to each record, derived from its changes.` | `What happened across your collection, derived from its changes.` |
| `collection.json` | `dashboardScreen.activeIndividualRecords` | `Active individual records` | `Active individual plants` |
| `collection.json` | `dashboardScreen.activePropagationRecords` | `Active propagation records` | `Active sowings` |
| `collection.json` | `dashboardScreen.activeRecords` | `Active records` | `Active items` |
| `collection.json` | `dashboardScreen.collectionWideNotTiedTo` | `Collection-wide · not tied to a record` | `Collection-wide · not tied to a specific item` |
| `collection.json` | `dashboardScreen.derivedCountsOfCurrentRecords` | `Derived counts of current records. Prompts to review, not tasks or conclusions.` | `Derived counts of your current collection. Prompts to review, not tasks or conclusions.` |
| `collection.json` | `dashboardSearch.noRecordsMatchThisSearch` | `No records match this search and its filters.` | `No items match this search and its filters.` |
| `collection.json` | `dashboardSearch.record` | `Record` | `Item` |
| `collection.json` | `dashboardSearch.recordType` | `Record type` | `Item type` |
| `collection.json` | `dashboardSearch.records` | `{count, plural, one {record} other {records}}` | `{count, plural, one {item} other {items}}` |
| `events.json` | `recordLauncher.recordType` | `Record type` | **Removed** (`RecordLauncher` deleted) |
| `events.json` | `eventJournal.chooseObservationOrOtherFor` | `…Use the owning Harvest or operation workflow for structured records.` | Rewritten for UX-12 (no noun "record") |
| `events.json` | `eventJournal.creatingThisEntryAlsoChanges` | `Creating this entry also changes the current Location of this record.` | `Creating this entry also changes the current location of this plant.` |
| `events.json` | `eventJournal.creatingThisEntryAlsoChangesThe` | `Creating this entry also changes the current lifecycle of this record to {localeLowerCase}.` | `Creating this entry also changes the current status to {localeLowerCase}.` |
| `events.json` | `eventJournal.deletingThisEntryRemovesIt` | `…previously made to the record’s current Location or lifecycle.` | `…previously made to the current location or status.` |
| `events.json` | `eventJournal.editingChangesHistoryOnlyIt` | `Editing changes history only. It does not move the record again…` | `Editing changes history only. It does not move the plant again…` |
| `events.json` | `eventJournal.theEntryWasAddedAnd` | `…could not refresh the current record. Reload the record…` | `…could not refresh this page. Reload the page…` |
| `events.json` | `eventJournal.theEntryWasAddedBut` | `…reload the record before making another change.` | `…reload the page before making another change.` |
| `events.json` | `eventJournal.theEntryWasDeletedAnd` | `…could not refresh the current record. Reload the record…` | `…could not refresh this page. Reload the page…` |
| `events.json` | `eventJournal.thisEntryCannotBeDeletedHarvest` | `This entry belongs to a harvest record. Delete the harvest from its record page instead.` | `This entry belongs to a harvest. Delete the harvest from its own page instead.` |
| `bulk.json` | `bulkCare.records` | `{count, plural, one {{count} record} other {{count} records}}` | `{count, plural, one {{count} plant} other {{count} plants}}` *(or `item` / `items` — plants & groups)* |
| `bulk.json` | `bulkCare.selectedRecords` | `{count, plural, one {{count} selected record} other {{count} selected records}}` | `{count, plural, one {{count} selected item} other {{count} selected items}}` |
| `bulk.json` | `bulkCare.skippedRecords2` | `{count, plural, one {{count} skipped record} other {{count} skipped records}}` | `{count, plural, one {{count} skipped item} other {{count} skipped items}}` |
| `bulk.json` | `careApi.ownedByAHarvestRecord` | `Owned by a Harvest record` | `Owned by a harvest` |
| `bulk.json` | `careApi.records` | `{count, plural, one {{count} record} other {{count} records}}` | `{count, plural, one {{count} item} other {{count} items}}` |

*(Verb uses that remain untouched: `shell.json`: `workbenchShell.record`, `navigation.recordHarvest`; `collection.json`: `dashboardScreen.record`, `dashboardScreen.recordChoices`; `events.json`: `eventJournal.recordObservationsNotesAndActions`, `eventJournal.recordPhenology`, `eventJournal.recordWhatYouSawFlorabase`, `eventJournal.entriesRecordObservationsCultivationWork`, `globalEventsScreen.noJournalEntriesYetChoose`, `globalEventsScreen.recordCollectionWorkAndKeep`, `phenologyHistory.noPhenologyObservationsRecordedYet`, `phenologyHistory.recordPhenology`. New catalogue `frontend/src/i18n/locales/en/record.json` will use zero noun-"record" strings.)*

#### Deferred catalogue occurrences (batch 17f — `UX-COPY-001`, untouched in this batch)

All remaining `\brecord(s)?\b` matches in the other 37 English locale files (376 keys total, mix of noun and verb uses — audited and left untouched for `UX-COPY-001`):

| File | Keys | File | Keys | File | Keys |
| --- | --- | --- | --- | --- | --- |
| `acquisitions.json` | 10 | `identifications.json` | 4 | `plants.json` | 25 |
| `botanicalIdentities.json` | 32 | `importExport.json` | 13 | `propagation.json` | 11 |
| `components.json` | 30 | `labels.json` | 18 | `provenanceMap.json` | 17 |
| `crosses.json` | 5 | `lineage.json` | 18 | `provenanceSites.json` | 2 |
| `cuttings.json` | 4 | `locations.json` | 8 | `savedViews.json` | 2 |
| `enrichmentSources.json` | 3 | `media.json` | 38 | `schedule.json` | 16 |
| `fieldCapture.json` | 22 | `mobile.json` | 6 | `seedLots.json` | 4 |
| `geographicPlaces.json` | 1 | `move.json` | 4 | `settings.json` | 6 |
| `geography.json` | 14 | `nativeRanges.json` | 7 | `sowings.json` | 7 |
| `harvests.json` | 12 | `occurrenceMap.json` | 12 | `speciesDistribution.json` | 4 |
| `history.json` | 4 | `orders.json` | 2 | `suppliers.json` | 3 |
| `photos.json` | 16 | `taxonomy.json` | 6 | `timeline.json` | 2 |
| `workspaces.json` | 3 | *(also `bulk.json` `bulkLocation.*`)* | 5 | | |

---

## 2. Backend Design (`POST /api/v1/entry/acquire`)

### 2.1 Module layout and API-001 classification

- New package: `backend/src/florabase/entry/` (`__init__.py`, `schemas.py`, `service.py`, `api.py`), mounted on `api_router` in `backend/src/florabase/api/router.py`.
- Endpoint: `POST /api/v1/entry/acquire`, `status_code=201`, `operation_id="entryAcquire"`, tags `["entry"]`.
- **Auth & demo guard:** Owner-only write (`require_csrf` + `require_owner(actor)`), identical to `POST /api/v1/quick-add/plant`.
- **API-001 stability:** `operation_id="entryAcquire"` is **not** added to `STABLE_OPERATIONS` in `backend/src/florabase/api/stability.py`, so `apply_stability_metadata()` automatically marks it `x-florabase-stability: "internal"` and omits it from `docs/reference/openapi-stable.json`.
- **Database schema:** Zero new tables, zero migrations. Every entity is created through its owning domain service.

### 2.2 Request & response schemas

```python
# backend/src/florabase/entry/schemas.py

class EntrySupplierChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    existing_id: UUID | None = None
    new: SupplierCreate | None = None
    # model_validator: exactly one of existing_id or new

class EntryOrderCreate(BaseModel):
    """Minimal-to-full order payload without supplier_id (derived from top-level supplier)."""
    model_config = ConfigDict(extra="forbid")
    ordered_on: PartialDate | None = None
    order_reference: str | None = Field(default=None, max_length=255)
    total_price: Money | None = None
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    notes: str | None = Field(default=None, max_length=20_000)
    # Reuses OrderWrite's validators (reference, notes_text, exact_price, price_currency)

class EntryOrderChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    existing_id: UUID | None = None
    new: EntryOrderCreate | None = None
    # model_validator: exactly one of existing_id or new

class EntryAcquisitionChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")
    existing_id: UUID | None = None
    new: AcquisitionCreate | None = None
    # model_validator: exactly one of existing_id or new
```

Material discriminated union (`Annotated[..., Field(discriminator="kind")]`, all with `ConfigDict(extra="forbid")`):

1. `EntrySeedLotMaterial` (`kind: Literal["seed_lot"]`):
   - `label`, `source_kind: SeedLotSourceKind = SeedLotSourceKind.UNKNOWN`, `source_detail`, `material_provenance_place_id`, `provenance_site_id`, `acquisition_date`, `harvest_date`, `quantity: SeedQuantity | None`, `expected_viability_until`, `location_id`, `notes`.
   - Rejects `source_kind == SeedLotSourceKind.COLLECTION_PRODUCED` (collection-produced seed lots belong to Harvest, not "I got seeds") and rejects `quantity.value == 0` (new active lot cannot start exhausted).
2. `EntryPlantMaterial` (`kind: Literal["plant"]`):
   - `label`, `direct_origin_kind: DirectOriginKind = DirectOriginKind.UNKNOWN`, `direct_origin_detail`, `material_provenance_place_id`, `provenance_site_id`, `collection_entry_date`, `location_id`, `notes`.
3. `EntryPlantGroupMaterial` (`kind: Literal["plant_group"]`):
   - Same fields as `EntryPlantMaterial` + `quantity: PlantGroupQuantity | None = None` (rejects `quantity.value == 0` for a new active group).
4. `EntryVegetativeLotMaterial` (`kind: Literal["vegetative_lot"]`):
   - `label`, `material_type: MaterialType`, `source_kind: Literal["purchased", "gift_exchange", "wild_collected", "other", "unknown"] = "unknown"`, `source_detail`, `material_provenance_place_id`, `provenance_site_id`, `location_id`, `taken_on`, `initial_quantity: PositiveCuttingQuantity | None`, `notes`.

Top-level request:

```python
class EntryAcquireRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    identity: QuickAddIdentity
    supplier: EntrySupplierChoice | None = None
    order: EntryOrderChoice | None = None
    acquisition: EntryAcquisitionChoice | None = None
    material: EntryMaterial  # discriminated union on "kind"
```

Cross-field validators on `EntryAcquireRequest`:
- `order` is only allowed when `material.kind in {"seed_lot", "vegetative_lot"}` (Plants and PlantGroups have no `order_id` column).
- When `order` is supplied with `seed_lot`, `material.source_kind` must be `purchased` or `purchased_fruit` (defaulting `unknown` → `purchased` or rejecting with a clear 422; **proposal:** reject invalid explicit non-purchased `source_kind` with 422, matching `SeedLot` / `VegetativeLot` rules, while the UI automatically sets `source_kind = "purchased"` when an order is chosen).
- When `order` is supplied with `vegetative_lot`, `material.source_kind` must be `"purchased"` (matching `LotSource.validate_source` at `cuttings/schemas.py:88-89`).

Response:

```python
class EntryAcquireResponse(BaseModel):
    record_kind: Literal["seed_lot", "plant", "plant_group", "vegetative_lot"]
    record_id: UUID
    identity_id: UUID
    identity_display_label: str
    identity_created: bool
    wfo_linked: bool
    supplier_id: UUID | None = None
    supplier_created: bool = False
    order_id: UUID | None = None
    order_created: bool = False
    acquisition_id: UUID | None = None
    acquisition_created: bool = False
```

`Location` header set on `201 Created`:
- `seed_lot` → `/api/v1/seed-lots/{record_id}`
- `plant` → `/api/v1/plants/{record_id}`
- `plant_group` → `/api/v1/plant-groups/{record_id}`
- `vegetative_lot` → `/api/v1/vegetative-lots/{record_id}`

### 2.3 Transaction choreography and atomicity

All called domain services (`create_botanical_identity`, `taxonomy.confirm`, `create_supplier`, `create_order`, `create_seed_lot`, `create_plant`, `create_plant_group`, `create_lot`, `acquisitions.attach_on_create`) **flush only** — verified by auditing every `database.commit()` call across `backend/src/florabase/`. The request-scoped `Depends(get_database_session, scope="function")` (`backend/src/florabase/db/session.py:74-89`) owns the single transaction and rolls back every flush if any step raises:

1. **Identity + WFO link:** `resolved = resolve_identity(database, payload.identity, source)` (reused from `florabase.quick_add.service:124`). Creates or reuses exact-duplicate `BotanicalIdentity`, confirms picked WFO taxon via `TAXONOMY-001` without replacing an existing link.
2. **Supplier:**
   - If `payload.supplier.new`: `supplier = create_supplier(database, payload.supplier.new)` (`supplier_created = True`).
   - If `payload.supplier.existing_id`: fetch `Supplier` (404 `supplier_not_found` if missing).
3. **Order (only for `seed_lot` / `vegetative_lot`):**
   - If `payload.order.new`: build `OrderCreate(supplier_id=supplier_id, ...)` and call `create_order(database, order_create)` (checks supplier active via `_supplier()`, raising 409 `supplier_retired` if retired).
   - If `payload.order.existing_id`: fetch `Order` (404 `order_not_found` if missing). If `order.supplier_id` is set and `supplier_id` is also set and differs → 409 `order_supplier_conflict`. If `supplier_id is None` and `order.supplier_id is not None`, inherit `supplier_id = order.supplier_id` so the lot carries the order's supplier consistently.
4. **Material:** Validate into the authoritative create schema (`SeedLotCreate`, `PlantCreate`, `PlantGroupCreate`, or `VegetativeLotCreate`) injecting `botanical_identity_id`, `supplier_id`, `order_id` (where applicable), and call the owning domain service (`create_seed_lot`, `create_plant`, `create_plant_group`, `create_lot`) with `actor_user_id=actor.user_id`.
5. **Acquisition:** Call `acquisitions.service.attach_on_create(database, kind, record, acquisition_id=..., acquisition=..., actor_user_id=actor.user_id)` (`backend/src/florabase/acquisitions/service.py:422`). If `payload.acquisition.new` was provided, `acquisition_created = True` and `acquisition_id = record.acquisition_id`.

### 2.4 Error code mapping

Consistent with `quick_add/api.py`, every domain error returns `{"code": ..., "message": ...}`:

| HTTP status | Sources |
| --- | --- |
| `404` | `QuickAddError(404)` (`botanical_identity_not_found`), `TaxonomyNotFoundError`, `SupplierGeographicPlaceError`, missing `supplier_id` / `order_id`, `SeedLotReferenceNotFoundError`, `PlantReferenceNotFoundError`, `PropagationNotFoundError`, `LocationNotFoundError`, `AcquisitionNotFoundError` |
| `409` | `QuickAddError(409)` (`identity_conflict`), `TaxonomyConflictError`, `OrderError(409)` (`supplier_retired`, `order_supplier_conflict`), `SeedLotDomainConflictError`, `PlantDomainConflictError`, `PropagationConflictError`, `LocationIntegrityError`, `AcquisitionConflictError` (e.g., duplicate `accession_number`) |
| `422` | Pydantic validation errors, `QuickAddError(422)` (`wfo_name_mismatch`, `wfo_not_linkable`, `invalid_record`), `OrderError(422)` |
| `503` | `SourceUnavailableError` (`taxonomy_unavailable`) |

### 2.5 Refactoring `quick_add/service.py`

**Recommendation: Yes, delegate `quick_add()` to `entry_acquire()`.**  
`POST /api/v1/quick-add/plant` keeps its exact URL, `QuickAddRequest`, `QuickAddResponse`, `operation_id="quickAddPlant"`, and `Location` header, while `quick_add()` constructs an `EntryAcquireRequest` (`supplier=EntrySupplierChoice(existing_id=payload.supplier_id)` if set, `order=None`, `acquisition=None`, `material=EntryPlantMaterial|EntryPlantGroupMaterial`) and maps `EntryAcquireResponse` back to `QuickAddResponse`. This eliminates duplicate plant/plant-group construction logic and guarantees `QUICK-ADD-001` and `ENTRY-FLOW-001` share one tested path (including `resolve_identity`).

### 2.6 Idempotency (`Idempotency-Key`)

**Recommendation: Do not attach `Idempotency-Key` to `POST /api/v1/entry/acquire`.**  
The existing `FieldCaptureIdempotency` table (`backend/src/florabase/field_captures/model.py:38-72`) is dedicated to the offline field-capture outbox (`POST /api/v1/field-captures`, ADR 0018), carrying field-capture-specific columns (`photo_sha256`, `draft` status, 90-day retention). Adding a general idempotency ledger would require a new table/migration, which is explicitly out of scope for this batch. `POST /api/v1/entry/acquire` is an online interactive flow (like `POST /api/v1/quick-add/plant`, `POST /api/v1/seed-lots`, and `POST /api/v1/plants`); duplicate submissions from double-clicks are prevented client-side by disabling submit actions while a request is in flight (`saving === true`).

---

## 3. Frontend Design (`frontend/src/record/`)

### 3.1 Folder structure and routing

New folder `frontend/src/record/` (started from the UI System v1 page archetype, reusing `PageHeader`, `TaskDialog`, `BottomSheet`, `ConfirmDialog`, `ActionLink`, and declared semantic tokens only):

```
frontend/src/record/
├── api.ts                 # POST /api/v1/entry/acquire client + recordHref helper
├── choices.ts             # Declarative registry of all 13 choices (id, label, description, icon, synonyms, flow kind, capability gate)
├── storage.ts             # Server+user scoped localStorage for Recently Used (top 3) + smart defaults (last supplier, location, order)
├── flowState.ts           # Pure reducer / step-flow state machine for acquisition flows + "Save and record another" reset
├── RecordChoiceGrid.tsx   # Shared choice grid rendered by BOTH #/record and Today's Record panel (option A)
├── RecordScreen.tsx       # #/record page (and #/quick-add alias): Recently Used, synonym search, choice grid, active flow host, demo read-only notice
├── AcquireFlow.tsx        # Stepper shell (1–3 fields/step, live summary panel, collapsible on phone, Review & Save + Save & record another)
├── steps/
│   ├── SpeciesStep.tsx    # Reuses QuickAddNameField + "Species" label + "What's this?" disclosure + UX-23 CommonNamesField
│   ├── SourceStep.tsx     # Supplier (existing / inline new / none), optional Order (existing / inline new), origin, date
│   ├── MaterialStep.tsx   # Material-specific fields (seed quantity, plant vs group + count, cutting material_type + count, location, label) + "More details" (accession/acquisition, permits, collector, notes)
│   └── ReviewStep.tsx     # Review & Save + Save and record another
├── ParentPickerFlow.tsx   # Reusable searchable parent picker for deep-link & dialog flows (sowed, took-cuttings, harvested, cross, journal, moved)
├── AddSpeciesFlow.tsx     # "Just add a species" compact flow (WFO search + link to #/reference-catalog and #/identities?action=create)
├── SupplierOrderFlow.tsx  # "A new supplier / order" two-action handoff (#/suppliers?action=create, #/orders?action=create)
├── LabelScanFlow.tsx      # Extracted from RecordSheet: paste label link + BarcodeDetector CameraScan / lazy NativeScanButton
├── record.css             # Uses only declared semantic tokens (passes cssTokens.test.ts)
└── RecordScreen.test.tsx  # Comprehensive Vitest suite (+ flowState.test.ts, storage.test.ts)
```

Routing & shell integration:
- Add `"record"` to `Section` in `frontend/src/shell/navigation.ts` (NOT added to `workspaces` — no new workspace in the rail; `workspaceOfTask["record"] = "today"` or dedicated non-workspace highlighting so Today/Collection tabs stay clean; on `#/quick-add`, `workspaceOfTask["quick-add"] = "collection"` stays as verified in `MOBILE-UX-001`).
- In `frontend/src/App.tsx`:
  - `#/record` and `#/record?flow=<id>` render `<RecordScreen initialFlow={route.recordFlow} />`.
  - `#/quick-add` renders `<RecordScreen initialFlow="got-plant" aliasFromQuickAdd />` (keeps old bookmarks working).
- Keyboard shortcut `N` in `WorkbenchShell.tsx` (alongside `Ctrl+K`/`Cmd+K`/`/` at lines 576-602): when `!event.defaultPrevented && !document.querySelector("dialog[open]") && !isEditable(event.target) && !event.metaKey && !event.ctrlKey && !event.altKey && !demoReadOnly && event.key.toLowerCase() === "n"`, `event.preventDefault(); onNavigate("#/record")`.
- Demo read-only mode: rail/phone `+ Record` buttons remain hidden (or if a user navigates directly to `#/record` in demo mode, `#/record` renders the existing read-only notice and shows all choices disabled).

### 3.2 Declarative choice registry and deep-link parameter matrix

All 13 approved choices are declared in `frontend/src/record/choices.ts` as a single typed array `RECORD_CHOICES`, consumed by `#/record`, Today's `RecordChoiceGrid`, and `CommandPalette`:

| `id` | Choice (English UI) | Mode | Target / action | Existing query params used | New query params / wiring needed |
| --- | --- | --- | --- | --- | --- |
| `got-seeds` | I got seeds | Inline step flow | `AcquireFlow` (`seed_lot`) → `POST /api/v1/entry/acquire` | — | — |
| `got-plant` | I got a plant | Inline step flow | `AcquireFlow` (`plant` \| `plant_group`) → `POST /api/v1/entry/acquire` | `#/quick-add` alias | — |
| `got-cuttings` | I got cuttings / plant material | Inline step flow | `AcquireFlow` (`vegetative_lot`) → `POST /api/v1/entry/acquire` | — | — |
| `wild-capture` | I collected in the wild | Direct link | `#/field-capture` (hidden if `!hasFieldCapture`) | `?camera=1`, `?draft=`, `?outbox=` | None |
| `sowed` | I sowed | Pick parent → deep-link | Pick active `SeedLot` → `#/sowings?action=start&seedLot=<id>` (`SeedLotSowingWizard`) + secondary link "Sow without a seed lot" → `#/sowings?action=create` | `action=start&seedLot=<id>` (`App.tsx:822-829`), `action=create` | None |
| `took-cuttings` | I took cuttings | Pick parent → deep-link | Pick `Plant`/`PlantGroup` → `#/cuttings/new?sourceType=<plant\|plant_group>&source=<id>&identity=<identityId>` **or** pick active `VegetativeLot` → `#/cuttings/lots/<id>?action=start-attempt` | `CuttingForm`: `sourceType`, `source`, `identity` (`App.tsx:410-417, 876-885`) | Add `action=start-attempt` support on `LotPage` (`CuttingDetails.tsx`) to auto-open `StartDialog` once (cleared via `replaceState`, like `entryRequest.ts`) |
| `harvested` | I harvested seeds / fruit from my plant | Pick parent → deep-link | Pick `Plant` or `PlantGroup` → `#/harvests?action=create&sourceType=<plant\|plant_group>&source=<id>` | `action=create`, `sourceType`, `source` (`App.tsx:844-851`) | None |
| `cross` | I made a cross | Pick seed parent → `CrossDialog` | Pick seed parent (`Plant` or `PlantGroup`) → mount existing `CrossDialog` (`frontend/src/crosses/CrossDialog.tsx`) inline with `seedParent`; on save, show success notice with link to `#/{plants\|plant-groups}/{id}?tab=lineage` | Reuses `CrossDialog` directly | None (no route duplication) |
| `journal` | Something happened to my plants | Pick 1+ `Plant`/`PlantGroup` | 1 target → deep-link to `entryHref("#/{plants\|plant-groups}/{id}?tab=activity")` (`?entry=new`, opens full `EventJournal` form); 2+ targets → mount existing `BulkCareDialog` (`frontend/src/bulk/BulkCare.tsx`) with `BulkCareSuccessNotice` (`batch_id` undo). Bulk care by Location stays available from the Location page. | `entryHref` (`?entry=new`) already opens `EventJournal` create dialog (`EventJournal.tsx:229-234`); `BulkCareDialog` accepts `targets` | None |
| `moved` | I moved something | Pick 1+ movable items → `MoveDialog` | Pick 1+ active `plant` / `plant_group` / `seed_lot` / `sowing` / `vegetative_lot` / `harvest_inventory` → mount existing `MoveDialog` (`frontend/src/move/MoveDialog.tsx`) directly with `targets` | `MoveDialog` already accepts `targets: MoveTarget[]` (`MoveDialog.tsx:48-60`) | None |
| `add-species` | Just add a species | Inline compact flow + catalogue links | `QuickAddNameField` (WFO search + duplicate check) → creates via `POST /api/v1/botanical-identities` (+ WFO link if picked), with direct links to `#/reference-catalog` ("Browse WFO catalogue") and `#/identities?action=create` | `#/reference-catalog`, `#/identities?action=create` | None |
| `supplier-order` | A new supplier / order | Two-action chooser | "New supplier" → `#/suppliers?action=create`; "New order" → `#/orders?action=create` | `action=create` on both (`App.tsx:852-857, 924-929`) | None |
| `scan-label` | Open a label (scan / paste link) | Inline tool | `LabelScanFlow`: paste URL (`labelRoute`) + `CameraScan` (web) / lazy `NativeScanButton` (Android) | — | `#/record?flow=scan-label` |

### 3.3 Step-flow state machine and choreography

`frontend/src/record/flowState.ts` implements a pure `useReducer` state machine shared across the 3 acquisition flows (`got-seeds`, `got-plant`, `got-cuttings`):

- **Steps (each 1–3 primary fields, advanced fields behind collapsible `<details>` "More details"):**
  1. **Species** (`species`): `QuickAddNameField` (labelled **"Species"** with a small inline `"What's this?"` disclosure at first occurrence: *"The plant's botanical name; Florabase calls it a botanical identity."*). When creating a new species, cultivar / cultivar group / trade name / authorship / UX-23 `CommonNamesField` sit cleanly under an optional expandable section so common cases stay 1–2 fields.
  2. **Where it came from** (`source`):
     - Origin choice (purchased / gift or exchange / wild-collected / other / I don't know).
     - Supplier picker (existing supplier, **"+ New supplier"** inline sub-form with `name` + `kind` + optional website/notes, or "None / I don't know").
     - Optional Order picker (for `got-seeds` and `got-cuttings` when purchased): existing order filtered by supplier, **"+ New order"** inline sub-form (`order_reference`, `ordered_on`, optional price/currency), or "None".
     - Date received / acquired (`PartialDateField`, defaults to **Today**, allows "I don't know").
  3. **Details & placement** (`details`):
     - `got-seeds`: quantity (seed count / weight / **"I don't know"**), storage location, optional label.
     - `got-plant`: one plant vs a group of plants (+ count & approximate toggle when group), location, optional label.
     - `got-cuttings`: material type (`stem_cutting`, `leaf_cutting`, etc.), count (**"I don't know"** allowed), location, optional label.
     - **"More details"** `<details>` disclosure: acquisition / accession number (link existing acquisition or create new with `accession_number`, `provenance_type`, `collector`, `collector_number`, `permit_reference`), notes, viability date (seeds), provenance place/site.
  4. **Review and save** (`review`):
     - Summary of every entity that will be created ("Will create: 1 new species (linked to WFO), 1 new supplier, 1 new order, 1 seed lot").
     - Primary button **"Save and open"**; secondary button **"Save and record another"**.
- **Persistent summary panel:** Rendered beside the step form on desktop (`>= 48rem`) and as a collapsible `<details>` summary directly above the sticky footer on phones (`< 48rem`), updating live as steps progress.
- **"Save and record another" retention rule:**
  - Keeps: `species` (updated to `existing_id` pointing to the just-created species so the next packet reuses it!), `supplier` (updated to `existing_id` if newly created), `order` (updated to `existing_id` if newly created), `locationId`, `date`, `origin`.
  - Clears: `label`, `quantity` / `count`, `notes`, `acquisition` accession/collector/permit details.
  - Shows an inline `role="status"` success notice with a clickable link to the item just created, refreshes local reference lists with any newly created species/supplier/order, and returns to Step 1 (or Step 3 when entering 20 packets of the same species — see Open Question 2!).
- **Phase 3 (`MOBILE-UX-001` slice d) readiness:** `AcquireFlow` renders its step footer inside a dedicated slot (`data-phone-action-bar` on phone width in Phase 3) so Phase 3 can make the footer sticky & `VisualViewport`-aware without refactoring `flowState.ts` or any step component.

### 3.4 Per-device storage (`Recently used`, search synonyms, smart defaults)

`frontend/src/record/storage.ts` stores preferences in `window.localStorage` (works identically in web/PWA and Android WebView, matching `READ-CACHE-001` in `frontend/src/cache/readCache.ts`):

- **Scope key:** `scope = `${resolveCurrentServerUrl()}|${session.user_id}`` (reusing `resolveCurrentServerUrl()` from `frontend/src/field-capture/outbox/types.ts`, the exact same server+user boundary as `READ-CACHE-001` and `FIELD-OUTBOX-001`). Never sent to the server.
- **Keys:**
  - `florabase.record.recent.v1:<scope>` → JSON `{ counts: Record<ChoiceId, number>, lastUsed: Record<ChoiceId, number> }`. Selecting/completing a choice increments its count and updates timestamp; **"Recently used"** displays the top 3 choices sorted by `(count desc, lastUsed desc)` (hidden until at least 1 choice has been used).
  - `florabase.record.defaults.v1:<scope>` → JSON `{ supplierId?: string, plantLocationId?: string, seedLocationId?: string, cuttingLocationId?: string }`. Updated on successful save; validated against currently loaded active references before pre-filling (if a remembered supplier/location was deleted or retired, silently ignored).
- **Search & English synonyms:** Each choice in `choices.ts` defines a `keywords: readonly string[]` list (English catalogue only), e.g.:
  - `got-seeds`: `["seed", "seeds", "packet", "seed lot", "buy", "purchase", "order", "gift"]`
  - `got-plant`: `["plant", "group", "pot", "nursery", "buy", "quick add", "tree", "shrub"]`
  - `got-cuttings`: `["cutting", "cuttings", "scion", "rhizome", "bulb", "offset", "vegetative", "material"]`
  - `wild-capture`: `["wild", "field", "collect", "gps", "photo", "hike", "native", "provenance"]`
  - `sowed`: `["sow", "sowing", "sowed", "germinate", "seedling", "tray"]`
  - `took-cuttings`: `["cutting", "cuttings", "propagate", "rooting", "clone", "layer"]`
  - `harvested`: `["harvest", "fruit", "pod", "seed", "collect"]`
  - `cross`: `["cross", "pollinate", "hybrid", "breed", "pollen"]`
  - `journal`: `["water", "watering", "feed", "fertilize", "prune", "repot", "spray", "treat", "flower", "bloom", "fruit", "height", "measure", "note", "observe", "phenology", "care", "bulk", "dead", "lost"]`
  - `moved`: `["move", "relocate", "location", "bench", "greenhouse", "shelf", "spot"]`
  - `add-species`: `["species", "taxon", "botanical", "identity", "wfo", "catalogue", "name"]`
  - `supplier-order`: `["supplier", "nursery", "vendor", "shop", "order", "invoice", "receipt"]`
  - `scan-label`: `["scan", "qr", "label", "barcode", "camera", "paste", "link"]`
- **Notice:** Add `florabase.record.` to `EXCLUDED_PRIOR_USE_KEYS`? No — actually using `#/record` *is* genuine prior use, so leaving it normal is right for `WHATS-NEW-001`.

### 3.5 Folded-in UX-23 and Docs-audit items

- **UX-23 (`frontend/src/botanical-identities/CommonNamesField.tsx`):**
  - Replace the header `<span>` + raw `ghost small` button and lone `★`/`☆` button (`CommonNamesField.tsx:109-216`) with:
    - Label (`Common names`) + help text directly under the label (`"Names you use alongside the botanical name. Mark one per language as preferred."`).
    - One clean row per name: name `<input>` · language `<select>` · explicit labelled toggle button (`aria-pressed={row.is_preferred}` showing `"Preferred"` text + icon, no lone `★`/`☆`, no raw `•` bullet) · `"Remove"` button.
    - Secondary `"+ Add name"` (`className="button--secondary"`) below the list (or in header, secondary variant).
    - Keeps all existing behavior (one preferred per language, blank-row bootstrap, `commonNamesToPayload` contract) so `BotanicalIdentityScreen` and the new `#/record` species step both benefit.
- **Docs-audit links (running release tag):**
  - Extract a small helper `releaseDocsBase(release)` (shared by `AboutScreen.tsx`, `HelpScreen.tsx`, `FullExportCard.tsx`) building `${project}/blob/${tag}` where `tag = \`v${release?.version ?? __FLORABASE_APP_VERSION__}\`` and `project` defaults to `PROJECT_URL` (`https://github.com/alessandrorossato/florabase`), reusing `fetchReleaseInfo()` from `frontend/src/pwa/releaseWatcher.ts` (same logic as `AboutScreen.tsx:66-71, 118`).
  - **Settings → Help (`frontend/src/settings/HelpScreen.tsx`):** Add a **"User guide"** section/link pointing to `${project}/blob/${tag}/docs/user-guide/README.md` (`target="_blank" rel="noopener noreferrer"`).
  - **Import / Export full-export card (`frontend/src/import-export/FullExportCard.tsx:21-22, 167`):** Replace hardcoded `blob/main/docs/operate/backup-restore.md` with `${project}/blob/${tag}/docs/operate/installation.md#paired-backup`.

---

## 4. UX-10 and UX-12 Proposal

### 4.1 UX-10 — Plant and Plant group detail header actions

| Surface | Before (`PlantScreen.tsx:647-750, 864-885, 4149-4163`) | After (proposed) |
| --- | --- | --- |
| **Plant detail — primary CTA** | `Record harvest` (`#/harvests?action=create&sourceType=plant&source=<id>`) | **`Add journal entry`** — one click switches to `activity` tab (if not already active) and immediately opens `EventJournal`'s Add Entry dialog (via an explicit `openJournalEntryNonce` prop / `entryHref` so it works on both first click and repeated clicks even when already on `activity`). |
| **Plant group detail — primary CTA** | `Extract plant` (active) / `Record harvest` (inactive) | **`Add journal entry`** (same one-click behavior on every Plant group). |
| **Plant detail — Actions menu** | Move, Re-identify, Record a cross, Take cuttings, Transfer, Print label, Edit plant, Undo creation | **Record harvest** (when active, placed first in Actions menu), Move, Re-identify, Record a cross, Take cuttings, Transfer, Print label, Edit plant, Undo creation. |
| **Plant group detail — Actions menu** | Record harvest, Move, Re-identify, Record a cross, Take cuttings, Split into plants, Transfer group, Print label, Edit plant group, Undo creation | **Extract plant** (when active), **Record harvest** (when active), Move, Re-identify, Record a cross, Take cuttings, Split into plants, Transfer group, Print label, Edit plant group, Undo creation. |

**Why "Record harvest" should stay secondary even when the plant already has harvests:**  
1. `harvests` loads asynchronously (`PlantScreen.tsx:553`); mutating the primary CTA label after fetch causes a jarring button-swap under the user's pointer/thumb.
2. Everyday care and observations outnumber harvests even on mature fruiting plants; a predictable primary button across all Plants and Plant groups builds muscle memory, while "Record harvest" remains one tap away in `Actions` and on the `Harvests` tab. (Listed in Open Question 3 in case Claude prefers conditional promotion.)

### 4.2 UX-12 — Journal entry type list (Before / After)

All 18 backend `EventKind` enum values remain valid in the database, API, timeline display, filters, `PhenologyHistory`, and Edit mode (zero data migration, zero loss of historical entries).

| `EventKind` | Label | Before (Create `<select>`) | After (Create `<select>`) | After (Edit existing entry) | After (Display & Filter) |
| --- | --- | --- | --- | --- | --- |
| `observation` | Observation | Shown (with growth/dormancy phenophases) | **Shown** (with **unified Phenological stage** `<select>` covering all 3 groups: Leaves/growth/dormancy, Flowering, Fruiting) | Shown | Unchanged |
| `watering` | Watering | Shown | **Shown** | Shown | Unchanged |
| `feeding` | Feeding | Shown | **Shown** | Shown | Unchanged |
| `repotting` | Repotting | Shown | **Shown** | Shown | Unchanged |
| `pruning` | Pruning | Shown | **Shown** | Shown | Unchanged |
| `treatment` | Treatment | Shown | **Shown** | Shown | Unchanged |
| `measurement` | Measurement *(Plant only)* | Shown | **Shown** *(Plant only)* | Shown | Unchanged |
| `other` | Other | Shown | **Shown** | Shown | Unchanged |
| `death` | Death | Shown | **Shown** *(under Lifecycle `<optgroup>`, see Open Question 4)* | Shown | Unchanged |
| `loss` | Loss | Shown | **Shown** *(under Lifecycle `<optgroup>`, see Open Question 4)* | Shown | Unchanged |
| `discarded` | Discarded | Shown | **Shown** *(under Lifecycle `<optgroup>`, see Open Question 4)* | Shown | Unchanged |
| `flowering` | Flowering | Shown as separate type | **Removed from Create** — merged into the unified Phenological stage selector (`flowering_onset` / `flowering_ongoing` / `flowering_end` submits `kind: "flowering"` via existing `kindOfPhase()`) | **Shown when editing an existing `flowering` entry** | Unchanged (renders & plots in `PhenologyHistory`) |
| `fruiting` | Fruiting | Shown as separate type | **Removed from Create** — merged into the unified Phenological stage selector (`fruit_set` / `fruit_ripening` / `fruit_ripe` submits `kind: "fruiting"` via existing `kindOfPhase()`) | **Shown when editing an existing `fruiting` entry** | Unchanged (renders & plots in `PhenologyHistory`) |
| `movement` | Movement | Shown | **Removed from Create** — routed to dedicated **Move** workflow (`onMove` link/button in dialog helper row) | **Shown when editing an existing `movement` entry** (with destination field) | Unchanged |
| `harvest` | Harvest | Shown | **Removed from Create** — routed to dedicated **Record harvest** workflow (`#/harvests?action=create&sourceType=...&source=...`) | **Shown when editing an existing `harvest` entry** | Unchanged |
| `transfer` | Transfer | Shown | **Removed from Create** — routed to dedicated **Transfer** workflow (`onTransfer` button in dialog helper row) | **Shown when editing an existing `transfer` entry** (with recipient field) | Unchanged |
| `extraction` | Extraction | Hidden on create | Hidden on create | Shown only if editing (already non-editable) | Unchanged |
| `reintegration` | Reintegration | Hidden on create | Hidden on create | Shown only if editing (already non-editable) | Unchanged |

**Important detail for Phenology merge:** When the user selects `Observation` in Create mode, the **Phenological stage** `<select>` renders all three `<optgroup>`s (*Leaves, growth and dormancy*, *Flowering*, *Fruiting*) with `"No stage (note only)"` as default. Selecting a flowering or fruiting stage sets `form.phenophase` and derives the submitted `kind` (`"flowering"` or `"fruiting"`) via `kindOfPhase(phase)` (already implemented at `EventJournal.tsx:90-93`), while keeping the Entry type `<select>` showing `"Observation"` so the dropdown never jumps to a hidden value.

---

## 5. Test Plan and `docs/features.json` Acceptance Criteria

### 5.1 Test plan

1. **Backend unit tests (`backend/tests/unit/test_entry_schemas.py`):**
   - `EntryAcquireRequest` discriminated union validation for `seed_lot`, `plant`, `plant_group`, `vegetative_lot`.
   - Mutual exclusion on `identity`, `supplier`, `order`, `acquisition` (`existing_id` vs `new`).
   - Rejection of `order` on `plant` / `plant_group`, `order` with non-purchased `source_kind`, `collection_produced` on `seed_lot` / `vegetative_lot`, zero quantity on active `seed_lot` / `plant_group`, unknown extra fields (`extra="forbid"`).
   - `API-001` stability check (`test_api_stability.py`): verify `POST /api/v1/entry/acquire` (`entryAcquire`) is classified `internal` and absent from `openapi-stable.json`.
2. **Backend PostgreSQL integration tests (`backend/tests/integration/test_entry_acquire.py`):**
   - Happy paths:
     - `got-seeds` creating new species (with WFO link + common names) + new supplier + new order + new acquisition + `SeedLot` in one request (`201`, `Location` header, all flags true).
     - `got-plant` creating `Plant` and `PlantGroup` with existing species/supplier/acquisition.
     - `got-cuttings` creating `VegetativeLot` with new supplier + new order + acquisition.
     - Exact duplicate species reuse (never relinks an already-linked WFO identity).
     - Existing order with supplier inherited when `supplier` is omitted.
   - Error paths:
     - `404`: unknown `identity.existing_id`, `supplier.existing_id`, `order.existing_id`, `location_id`, `acquisition.existing_id`, supplier `geographic_place_id`.
     - `409`: retired supplier with new order, order/supplier mismatch, location scope conflict, duplicate acquisition `accession_number`.
     - `422`: WFO name mismatch, unplaced WFO taxon, invalid nested schema.
     - `503`: WFO index unavailable when WFO choice supplied.
     - `403` / CSRF / demo read-only rejection.
   - **Atomicity / rollback test:** Monkeypatch the final step (`create_seed_lot` or `acquisitions.attach_on_create`) to raise after `BotanicalIdentity` + `WfoLink` + `Supplier` + `Order` have been flushed; assert the response fails and **zero** rows were committed in `botanical_identities`, `wfo_links`, `suppliers`, `orders`, `acquisitions`, or `seed_lots`.
   - Regression: existing `backend/tests/integration/test_quick_add.py` runs in full and passes without weakening.
3. **Frontend Vitest tests:**
   - `frontend/src/record/RecordScreen.test.tsx`:
     - Rail `+ Record`, phone centre `+ Record`, and keyboard `N` (ignored inside `<input>` and when `<dialog open>` is present) open `#/record`.
     - Panel `+` New menu and Today "Quick add plant" button no longer render; Today's Record section renders the shared `RecordChoiceGrid`.
     - Every choice opens its flow or deep-links with parent preselected (`sowed`, `took-cuttings` plant & lot, `harvested`, `cross`, `journal` 1-target & multi-target `BulkCare`, `moved` `MoveDialog`, `wild-capture`, `add-species`, `supplier-order`, `scan-label`).
     - "I got seeds" multi-step flow with inline new species + new supplier + new order + More details submits one `POST /api/v1/entry/acquire` request and navigates to the created lot (or stays on "Save and record another" keeping species, supplier, order, location, date while clearing label/quantity/notes).
     - "Recently used" shows top 3 choices and isolates strictly per `(serverUrl, userId)`; search filters choices by English synonyms (`"water"`, `"cutting"`, `"seed"`, `"move"`).
     - `#/quick-add` alias opens the "I got a plant" flow.
     - Demo read-only mode renders disabled choices with read-only notice.
     - "Species" label and `"What's this?"` explanation appear on `#/record` flows.
   - `frontend/src/record/flowState.test.ts` & `frontend/src/record/storage.test.ts`: pure reducer transitions, "Save and record another" retention, server+user isolation.
   - `frontend/src/events/EventJournal.test.tsx` (or extend existing) & `frontend/src/plants/PlantScreen.test.tsx`:
     - UX-10: Plant & Plant group primary CTA is "Add journal entry" (one click opens entry form); "Record harvest" is in Actions menu.
     - UX-12: Create `<select>` excludes `harvest`, `transfer`, `movement`, `flowering`, `fruiting`; unified Phenological stage selector submits `flowering`/`fruiting`/`observation` correctly; dialog shows workflow links; existing stored `harvest`/`transfer`/`movement`/`flowering`/`fruiting` entries still display and edit cleanly.
   - `frontend/src/botanical-identities/CommonNamesField.test.tsx` (or extend existing): UX-23 layout (no lone `★`, explicit `"Preferred"` toggle, help text under label, secondary `"+ Add name"`).
   - `frontend/src/settings/HelpAndSources.test.tsx` & `frontend/src/import-export/FullExportCard.test.tsx`: User guide link in Help and `#paired-backup` link in `FullExportCard` both point to the running release tag.
   - `frontend/src/appearance/cssTokens.test.ts` & `HeadingContract.test.tsx`: no undeclared CSS custom properties; single `<h1>` on `#/record` and `#/quick-add`.
   - Catalogue guard test asserting no noun-"record" strings remain on the in-scope surfaces (`shell`, `collection`, `record`, `events` journal/launcher, `bulk` care).
4. **Impact map (`scripts/verification-impact.json`):** Register `entry-flow` scope covering `backend/src/florabase/entry/`, `backend/tests/unit/test_entry_schemas.py`, `backend/tests/integration/test_entry_acquire.py`, and `frontend/src/record/`.

### 5.2 Proposed `docs/features.json` entry (`ENTRY-FLOW-001`, inserted right after `QUICK-ADD-001`)

- **ID:** `ENTRY-FLOW-001`
- **Release class (`docs/release/scope-v1.json`):** `best-effort`
- **Dependencies:** `["QUICK-ADD-001", "ACQUISITION-001", "CARE-BULK-001", "MOVE-001", "CROSS-001", "MOBILE-UX-001"]`
- **Acceptance criteria:**
  1. `+ Record` (desktop rail, phone centre button, keyboard `N`) opens `#/record` with "What do you want to record?", Recently used (top 3 per server + user), synonym search, and all 13 event-framed choices; Today's Record section renders the same choice grid; the panel `+` New menu, Today "Quick add plant" button, old `RecordSheet` workflow list, and global `RecordLauncher` menu are removed (UX-02, UX-15); `#/quick-add` remains a working alias for "I got a plant"; demo read-only mode disables choices with the read-only notice.
  2. `POST /api/v1/entry/acquire` (classified `internal` under `API-001`, zero migrations) atomically resolves/creates botanical identity (with optional WFO link), supplier, optional order, acquisition, and one `seed_lot`, `plant`, `plant_group`, or `vegetative_lot` in a single PostgreSQL transaction that rolls back completely on any failure; `POST /api/v1/quick-add/plant` remains compatible.
  3. The three "I got…" step flows run in short 1–3 field steps with a live summary panel, inline creation of missing species/supplier/order, per-device server+user smart defaults, "I don't know" options, "More details" for advanced/acquisition fields, "Species" wording with a "What's this?" explanation, UX-23 common names rows, and "Save and record another" keeping species, supplier, order, location, and date.
  4. Non-acquisition choices deep-link to existing forms with the chosen parent preselected (`sowed`, `took-cuttings`, `harvested`, `wild-capture`, `supplier-order`, `add-species`) or reuse existing dialogs (`CrossDialog`, `MoveDialog`, `BulkCareDialog` for multi-plant journal with `batch_id` undo, and extracted label scan); no duplicate forms are introduced.
  5. Plant and Plant group detail pages make "Add journal entry" the first one-click primary action with "Record harvest" in the Actions menu (UX-10); Journal entry creation hides redundant workflow/phenology types (`harvest`, `transfer`, `movement`, `flowering`, `fruiting`), merges flowering/fruiting into the phenology selector, routes Move/Harvest/Transfer to their workflows, and still displays and edits existing entries of all 18 types without data changes (UX-12).
  6. No UI string on the shell, Today, Record page, CommandPalette, or touched Journal/BulkCare surfaces uses "record" as a noun; Settings → Help links the User guide at the running tag, and `FullExportCard` links `docs/operate/installation.md#paired-backup` at the running tag.
  7. Backend schema unit tests, PostgreSQL integration tests (success, 404/409/422/503, forced rollback), and Vitest suites pass with backend coverage ≥ 90% and zero OpenAPI drift (`make api-check`).

---

## 6. Open Questions (with recommended answers)

1. **Journal page (`#/events`) primary action target:** When removing `RecordLauncher` from `GlobalEventsScreen.tsx:111`, should the "+ Record" button link to `#/record?flow=journal` (straight to the plant/group event picker) or to `#/record` (the full choice grid)?
   - **Recommended:** `#/record?flow=journal` (with a one-click "← All record choices" back link at the top of the flow). That keeps Journal's "+ Record" immediately relevant to recording an event while routing 100% through `#/record`.
2. **"Save and record another" step jump:** When entering 20 seed packets from one supplier, if the user clicks "Save and record another", we keep species, supplier, order, location, and date. Should the flow return to **Step 1 (Species)** (pre-filled with the last species, easy to type the next species name immediately — most 20-packet orders have 20 different species!) or **Step 3 (Details)**?
   - **Recommended:** Return to **Step 1 (Species)** with the last species pre-selected (so a single backspace/typing replaces it for a different species, or one tap on Next keeps the same species), while Supplier, Order, Location, and Date stay preserved on Steps 2–3. (Matches `QuickAddScreen`'s proven workflow while honouring the brief's retention list.)
3. **UX-10 — "Record harvest" on plants that already have harvests:** Should "Add journal entry" **always** be the primary action on Plant and Plant group pages (with "Record harvest" in `Actions` and on the `Harvests` tab), or should "Record harvest" become primary when `harvests.length > 0`?
   - **Recommended:** Always make **"Add journal entry"** the primary CTA and **"Record harvest"** secondary (`Actions` menu + `Harvests` tab). Avoids async button-swapping after `GET /api/v1/harvests` settles and keeps muscle memory uniform.
4. **UX-12 — `death`, `loss`, `discarded` in the Journal Create list:** Unlike Harvest, Transfer, and Movement, there is no separate dedicated workflow for recording a dated death/loss/discarded event today. Should `death`, `loss`, and `discarded` stay in the Journal Create `<select>` under a `<optgroup label="Lifecycle">` (removing only `harvest`, `transfer`, `movement`, `flowering`, `fruiting`), or should they be removed from Journal Create and given a new "Mark dead / lost / discarded" action in the Plant Actions menu?
   - **Recommended:** Keep `death`, `loss`, `discarded` in a separated `<optgroup label="Status change">` at the bottom of the Journal Create `<select>` (and remove `harvest`, `transfer`, `movement`, `flowering`, `fruiting`), since no dedicated workflow exists for them yet and `EventJournal` already owns their dated lifecycle transition.
5. **Command palette (`Ctrl+K` / `/`) after removing `createActions`:** Should the Command Palette's Create group show the 13 `#/record` choices directly (pointing to `#/record?flow=<id>`), or a single `"Record something…"` (`#/record`) item?
   - **Recommended:** Show the 13 `#/record` choices directly in the palette's **Record** group (with synonym matching), so keyboard power users can still press `Ctrl+K` → `"seed"` → Enter to jump straight into `#/record?flow=got-seeds`.
6. **`WorkspaceHome` tile quick actions (`WorkspaceHome.tsx:64-184`):** Keep them as per-section shortcuts (matching per-page directory buttons), or remove them?
   - **Recommended:** Keep them unchanged; each tile is scoped to its own workspace section (just like the directory page button inside that section) and is not a global creation menu.

---

## 7. Rulings (2026-12-13)

Phase 1 design approved with the following binding rulings for Phase 2 and Phase 3:

- **Q1 (Journal page action):** `#/record?flow=journal` with a visible back-link to all choices; label `"+ Record"` (verb only).
- **Q2 ("Save and record another"):** Return to Step 1 with the last species preselected; retain supplier, order, location, date, and origin; focus moves to the species field.
- **Q3 (UX-10):** `"Add journal entry"` is always primary on Plant and Plant group detail pages when the Journal accepts a new entry on that state; `"Record harvest"` and `"Extract plant"` move into `Actions` (first items) with their exact existing availability conditions (including inactive groups). Do not change what the Journal accepts.
- **Q4 (UX-12):** Keep `death`, `loss`, `discarded` under a separate `"Status change"` `<optgroup>` at the bottom of Create; remove `harvest`, `transfer`, `movement`, `flowering`, `fruiting` from Create only, showing short links to Move / Record harvest / Transfer in the dialog.
- **Q5 (Command palette):** Show the 13 choices in the palette's **Record** group matched by label and synonyms; rank an exact label match above collection search hits without reworking the rest of palette ranking.
- **Q6 (`WorkspaceHome` tiles):** Keep unchanged.
- **R1 (Quick add delegation):** `POST /api/v1/quick-add/plant` keeps its exact request/response schema, status codes, error codes/messages, and `Location` header; `backend/tests/integration/test_quick_add.py` must pass **unchanged**. Share `resolve_identity` + common helpers (or delegate only where behaviour is 100% identical).
- **R2 (Idempotency):** No `Idempotency-Key`, no new table; client disables every submit control while saving (`"Save and open"` and `"Save and record another"`), verified by a double-click Vitest test.
- **R3 (Order + `source_kind`):** API rejects an explicit non-purchased `source_kind` with an order (`422`); UI sets `purchased` automatically when an order is chosen and hides the order picker for non-purchased origins.
- **R4 (Existing order without supplier):** Inherit the order's supplier; cover order/supplier mismatch `409` in integration tests.
- **R5 (Copy):** `bulkCare.records` → `{count} item(s)`; `dashboardScreen.activePropagationRecords` → `"Active sowings"`; `activeIndividualRecords` → `"Active individual plants"`; `commandPalette.records` → `"Your collection"`; catalogue guard test covers the explicit in-scope key list from §1.2.
- **R6 (Scan button on web):** `#/record?flow=scan-label`; native keeps `requestNativeScan()`; post-scan sheet and Android shortcuts unchanged.
- **R7 (`N` shortcut):** Also ignored while command palette, any `BottomSheet`, or any `[aria-modal="true"]` element is open, and inside `contenteditable`.
- **R8 (Rail state):** On `#/record` and `#/quick-add`, rail and phone centre `+ Record` buttons get `aria-current="page"` and no other rail/bar item is current; update the `MOBILE-UX-001` acceptance line and test that previously said `#/quick-add` highlights Collection.
- **R9 ("I took cuttings" `action=start-attempt`):** Open `StartDialog` once and clear the query parameter with `history.replaceState` (like `entryRequest.ts`), with a test verifying Back does not reopen it.
- **R10 (CHANGELOG):** Add an `## Unreleased` entry in this branch.
- **R11 (Docs):** Update `docs/user-guide/` where it points to Quick add or `+ New` (point to `+ Record`), and `docs/develop/ui-contract.md` only if it names removed menus; no screenshots.
- **R12 (Scope guard):** Do not change Schedule completion, label printing, or catalogue strings outside §1.2.

