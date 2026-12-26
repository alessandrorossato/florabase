# Saved operator views — VIEW-001

> Summary: Saved operator filter and sort views across directories (VIEW-001), shown as a row above
> each list (SAVED-VIEWS-001).

Saved Views are private named shortcuts to existing operator search/filter state. PostgreSQL stores
that state, never result rows or counts. Reopening uses the normal application URL and queries the
current collection. Operator UAT and independent verification passed. The feature is verified.

## Supported surfaces and audit

All targeted directories had useful stable controls. Global Search already had a URL parser and
serializer (`collection/searchApi.ts`); other directories previously kept most controls locally.
VIEW-001 adds only small URL adapters for those controls (`saved-views/state.ts` and
`useDirectoryView.ts`). Existing default routes, matching predicates, ordering and domain rules stay
intact. Plants already supported `type`; Geography already addressed exact place/site selection,
which remains distinct from a reusable view.

| Surface ID             | Surface                     | Version 1 canonical keys                                                                                                                                        | Prior filter URL support   | Default omitted                              |
| ---------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | -------------------------------------------- |
| `global_search`        | Dashboard Global Search     | `q`, repeated `kind` array, `identity_id`, `lifecycle`, `location_id`, `supplier_id`, `provenance_place_id`, `provenance_site_id`, `event_kind`, numeric `year` | Yes, SEARCH-002            | Empty query/filters/kinds                    |
| `seed_lots`            | Seed lots                   | `q`, `lifecycle` (`active`, `history`, `all`)                                                                                                                   | No                         | `active`                                     |
| `sowings`              | Sowings                     | `q`, `lifecycle` (`active`, `completed`, `all`)                                                                                                                 | No                         | `active`                                     |
| `plants`               | Plants / PlantGroups        | `q`, `lifecycle` (`active`, `history`, `all`), `type` (`all`, `plant`, `group`)                                                                                 | Type only                  | `active`, `all`                              |
| `harvests`             | Harvest records             | `q`, `material`, `source_type`, `identity_id`                                                                                                                   | No                         | All materials/sources/identities             |
| `stored_material`      | Stored Harvest material     | `q`, `state` (`active`, `depleted`, `all`), `material`, `identity_id`, `location_id`                                                                            | `tab=stored-material` only | `active`, all materials/identities/Locations |
| `events`               | Global Journal              | `category` (`all`, `observations`, `cultivation`, `status`)                                                                                                     | No                         | `all`                                        |
| `media`                | Media Library               | `q`, `kind` (`local`, `external`), `association` (`all`, `linked`, `unlinked`), `target` (existing Collection/record types, including Supplier), `visibility` (`shown`, `hidden`, `all`)                 | Exact detail only          | All kinds/associations/targets, `shown`      |
| `species_distribution` | Species distribution | `q`, `scope` (`all`, `living`, `current`, `historical`), `identity` (UUID) | Yes, stable workspace selection | All represented, no selection |
| `native_ranges` | Native ranges workspace | `q`, `scope`, `mode` (`overview`, `species`), `identity` (sorted UUID set, max 20), `record` (OR category set), `withRange` (boolean) | Yes, stable workspace selection | All represented, overview, no selection, with-range filter off |
| `botanical_identities` | BotanicalIdentity directory | `q`                                                                                                                                                             | No                         | Empty text                                   |
| `orders`               | Orders directory            | `q`, `supplier_id`                                                                                                                                              | Yes, ORDER-001             | Empty text, all Suppliers                    |
| `suppliers`            | Supplier directory          | `q`                                                                                                                                                             | No                         | Empty text                                   |
| `locations`            | Location directory          | `q`, `scope` (existing Location usage scopes or `all`)                                                                                                          | Exact detail only          | `all`                                        |
| `geography`            | Geography                   | `q`, `mode` (`places`, `sites`, `map`)                                                                                                                          | Exact place/site only      | `places`                                     |
| `provenance_map`       | Collection origins          | `q` (existing identity text), `seed_lots`, `plants` (booleans)                                                                                                  | No                         | Both record classes enabled                  |

No targeted directory was artificially excluded. Detail tabs, reference/profile editors, native
range and identity-context external-occurrence views, label sheets, imports, and operation wizards
are intentionally unsupported: their state is record/context selection, form input, or an explicit external-data
operation, rather than a reusable directory dataset. Species distribution and Native ranges are first-class
collection-aware workspaces; selection is deliberate stable state, while provider-loaded state, native-range geometry and map internals are never persisted.
Geography's stored-coordinate Map mode remains its existing internal site view; collection-provenance
map controls remain separate. Map center, zoom, selected marker and popup are never saved.

## Canonical state and URLs

Each surface has an explicit allowlist, value types, defaults and version validation on the backend.
Directory UI adapters expose those same existing controls. Text is trimmed, blank/default values
omitted, UUID text lowercased, and repeated Global Search kinds deduplicated in the existing kind
order. Directory text is bounded to 200 characters; Global Search retains its existing 120-character
bound. There is no sort key because these screens expose no stable operator sort selector.

Global Search serialization and opening reuse `readSearchState`, `searchParams` and `searchHash`.
Its backend combination validation is shared with SEARCH-002's endpoint through `validate_filters`;
Saved View code does not implement matching or execute search while listing. The search query
semantics and error messages are preserved.

An example normal route is `#/plants?q=basil&lifecycle=history&type=group`. Stored material opens
`#/harvests?tab=stored-material&...`. Global Search keeps `#/dashboard?...` with repeated `kind` query keys.
Neither a SavedView ID nor an arbitrary stored route participates in the URL. Browser refresh and
Back/Forward use the ordinary parsers; changing controls updates their ordinary URL. Invalid known
values in a manually entered directory URL fall back to that control's default. Persisted state is
validated strictly; unknown or invalid saved keys never open as a broader view.

Pagination, loaded count, transient directory selection, detail/Quick Preview, creation/editing action,
dialog/form state, errors, loading, toasts, tree expansion, focus, scrolling and browser history position are excluded.
Opening starts at offset zero and closes transient selection on the directory. The URL has no
pagination; Species distribution includes its deliberate selected-identity workspace state.
Manual changes never mutate a stored Saved View.

## Persistence, privacy and compatibility

`SavedView` contains an application UUIDv7, `owner_id` referencing the authenticated User, human
`name`, finite `surface`, integer `state_version`, validated JSONB `state`, and UTC creation/update
timestamps. Initial state version is **1**. Names are trimmed, nonempty, Unicode, free of control
characters, and at most 120 characters. A PostgreSQL unique index on owner, surface and `lower(name)`
prevents case-insensitive duplicates on that surface, including racing writes. The same name may be
used by another owner or on another surface. PostgreSQL's normal `lower` behavior follows the
existing identity-name convention; this is not transliteration or fuzzy equivalence.

Every read/write includes the actual session User UUID. A foreign ID returns the same typed 404 as a
missing ID; every mutation uses existing Origin and CSRF protections. No sharing or visibility model
changes the single-owner auth architecture. User removal cascades only that user's private views.
The unique index's owner/surface prefix serves the list access paths; no JSONB GIN index is needed.
Listing is one SavedView SELECT per bounded 100-row page, deterministically ordered by surface, lowercased name and UUID;
it never executes views or resolves referenced records. Each directory reads all pages of its own surface when it opens and keeps them for the session, so
the row does not appear late on the next visit.

Creation and state replacement accept only v1 and reject invalid/unknown keys, enums, UUIDs, types,
combinations, transient fields and empty/default state. PATCH surface is immutable. Rename does not
validate/reinterpret old state. Future versions and invalid persisted v1 state remain listable with
explicit compatibility, renamable and deletable; Open explains incompatibility and does not navigate.
An explicit Update with current view may replace old state with a valid v1 state on the same surface.

Filter UUIDs are saved as exact values, with no foreign-key relationship to the filtered records.
Deleting a referenced record never drops or substitutes its filter. Global Search retains the exact
UUID in active chips; Harvest identity controls show “Unavailable botanical identity” plus its UUID,
and Stored material preserves an unavailable Location option. Existing exact-filter APIs/predicates
return zero matching records when references are missing. Those views remain manageable.

## API and operator flows

- `GET /api/v1/saved-views`: current user's views, optionally filtered by typed `surface`, with bounded 100-row pages and an `offset`.
- `POST /api/v1/saved-views`: name, surface, version and canonical state; 201 on creation.
- `PATCH /api/v1/saved-views/{id}`: rename, or replace `state` and `state_version` together.
- `DELETE /api/v1/saved-views/{id}`: exact owner shortcut only; 204 on success.

A duplicate name returns typed `saved_view_name_conflict` (409). Missing/foreign views return
`saved_view_not_found` (404). Invalid writes return 422. There is no execution endpoint or arbitrary
path input. Generated OpenAPI and TypeScript declarations remain backend-authoritative.

### The row above a list — SAVED-VIEWS-001

Every supported directory shows its views in one row between the toolbar and the results:

- The first entry is the list with no filters. Its label says what that list contains, for example
  **Active plants** or **All media**, and it opens the directory's ordinary route. Global Search has
  no such entry, because without a search it is Today.
- Each view this version can open is a link to its ordinary filtered URL. The entry that matches the
  current filters has `aria-current`. These are links, not ARIA tabs. A long row scrolls sideways.
- **Save as view** appears only while the filters differ from the default and from every view.
- **View actions** renames, updates or deletes the view in use. The view stays in use while its
  filters are being changed, and that is when **Update with current filters** is offered. **Manage
  views** lists every view, including those this version cannot open, with Open, Rename, Update with
  current view and Delete.

There is no row when there are no views and no filters. If the list cannot be loaded, the row says so
and offers Retry. A read-only demo shows the views without the editing controls. Replacing the state
and deleting ask for confirmation, results are announced, and focus returns to the row after a save.

Saved Views are not in the side panel or in the phone section strip. Search and commands (`Ctrl K`)
still finds them by name from any page. The components are `saved-views/SavedViews.tsx`, placed by
the `savedViews` slot of `components/DirectoryTools.tsx`, and `shell/useSavedViewLinks.ts` for the
palette.

Migration `20261006_0034` adds only `saved_views` and its constraints/index. Upgrade preserves all
existing data. Downgrade refuses before DDL while any Saved Views remain, following existing
populated-history safety conventions; after explicit deletion it removes only this persistence.
Database backup/restore naturally includes Saved Views.

Collection productivity v2 remains open. BULK-001 operator UAT and independent final verification
passed. Justified unified operational history follows bulk moves, then Orders/Purchases. Sharing,
favorites, defaults, execution history,
notifications, materialized results, browser-local persistence and BOTANY-003 work remain deferred.

## BULK-001 interaction

BULK-001 selection mode, typed selected IDs, target and move preview are transient local interaction state. They never enter a Saved View or URL. Opening any Saved View, including the identical current view, clears selection; changing filters, rendered membership or navigating also clears it. See [bulk operations](../collection/bulk-operations.md).

## History extension — HISTORY-001

The fourteenth surface, `history`, has an explicit v1 contract: repeated `category` in the stable
Events / Propagation / Germination / Harvests / Stored material order, optional `subject_kind`, and
optional integer `year` (1–9999). Empty/default controls are omitted. Example:
`#/history?category=event&category=harvest&year=2026`. Timeline year follows the date shown, including
explicit Recorded fallback. Invalid URL values fall back consistently; invalid persisted values,
unknown keys and transient pagination/selection are rejected. Opening resets to page one even when
reopening the identical view. Normal rename/update/delete and owner/CSRF protections are reused.
The original thirteen adapters are unchanged. Migration `20261007_0035` extends only the surface
check; downgrade preserves other views and refuses until History views are explicitly deleted.
See [History contract](../activity/operational-history.md).

The global `events` surface is displayed as **Journal** and continues to open `#/events` with the
same category values. Sidebar collapsed groups are a separate browser presentation preference,
never Saved View state. History's empty category set is visibly **All activity**; category chips and
year clearing preserve the existing History v1 state and page-one opening behavior.

## Species distribution integration

EXPLORE-001 adds `species_distribution`, v1, using stable `q`, `scope` and optional `identity` only.
Opening (including reopening the same selection) resets directory pagination and external-loaded state.
Missing/no-longer-represented identities retain their UUID with a clear message; an identity outside
scope shows an explicit mismatch and no map Load until the operator changes scope or selection.
Search may exclude the selected row without substituting it. View management remains usable.
Migration `20261008_0037` extends only the surface constraint; downgrade locks writers and safely
refuses while distribution views exist, preserving other surfaces on compatible downgrade/re-upgrade.
See [Species distribution](../explore/species-distribution.md).

EXPLORE-002 adds the private `native_ranges` v1 adapter with `q`, `scope`, `mode`, selected UUID set
`identity` (maximum 20), OR category set `record` and strict boolean `withRange`. UUIDs are sorted,
deduplicated and lowercased; the original singular UUID v1 form remains supported as a one-item set.
URLs repeat identity/record parameters. Excluded/stale IDs remain explicit and contribute no coverage;
invalid/oversized sets never substitute or truncate species. No migration beyond 0038 is needed. Opening always resets pagination and rereads local
structured data, including reopening the same view. Geometry and transient map state are excluded.
Migration `20261008_0038` extends only the allowed surface constraint and locks/refuses populated
Native ranges downgrade; compatible downgrade/re-upgrade preserves other views.
