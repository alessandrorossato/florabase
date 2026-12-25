# Species distribution (EXPLORE-001)

> Summary: Collection-aware species occurrence density maps from a saved per-taxon GBIF density grid (EXPLORE-001, MAPS-DISTRIBUTION-002).

Explore occurrence-density evidence for BotanicalIdentities represented in the collection.
Occurrences describe observed presence; they do not establish native range. Collection origins
(`#/map`) describes recorded provenance of actual material.
[EXPLORE-002 Native ranges](native-ranges-explore.md) is the separate structured botanical-reference
workspace; the shared representation scopes do not mix its evidence with occurrences.

## Representation contract

An identity is represented only through exact stored collection relationships. No name matching,
provider inference, recursive ancestry, or reference-only identities contribute.

| Collection record | Authoritative identity | State | Living | Current | Retained evidence |
| --- | --- | --- | --- | --- | --- |
| SeedLot | `botanical_identity_id` | active | No | Yes, including unknown quantity | Yes |
| SeedLot | same | exhausted, discarded, lost, reversed | No | No | Yes |
| Sowing | `seed_lot_id` → SeedLot identity | active | No | Yes | Yes |
| Sowing | same | completed, failed, abandoned, reversed | No | No | Yes |
| Plant | `botanical_identity_id` | active | Yes | Yes | Yes |
| Plant | same | dead, lost, discarded, transferred, reintegrated, reversed | No | No | Yes |
| PlantGroup | `botanical_identity_id` | active | Yes | Yes | Yes |
| PlantGroup | same | completed, dead, lost, discarded, transferred, reversed | No | No | Yes |
| Managed stored material | inventory → Harvest → exact source Plant/PlantGroup identity | active | No | Yes, including unknown remainder | Yes |
| Managed stored material | same | depleted | No | No | Yes |
| Harvest without managed inventory | exact source Plant/PlantGroup identity | retained | No additional Living | No additional Current | Already represented through retained source |

Current inventory uses HARVEST-002's explicit `active` state: known remainders are constrained
positive and unknown remainder does not mean depleted. Harvest collected quantity alone never proves
current stock. Collection-produced SeedLots use their own identity, not their producer's identity.
Reversal/reintegration retains evidence; it never makes the retained result current.

All represented is the union of Current and Historical. Living is a subset of Current. Historical
means retained evidence with **no** Current representation anywhere in these domains. One row per
identity, even with multiple lots, descendants or both living and historical records. Row counts
count records, not individuals, quantities or independently acquired species.

## Local discovery and map boundary

Authenticated GET `/api/v1/explore/species-distribution/identities` accepts `q` (200 characters),
`scope=all|living|current|historical`, `offset` (0–100000) and `limit` (1–100, default 50).
Literal case-insensitive substring search covers scientific name, cultivar, common name and the
normal display label; `%` and `_` are literal. Ordering is lowercased scientific name, cultivar
(null first), UUID. Totals and occurrence-ready counts describe the filtered result, not the page.
Grouped UNION ALL projections aggregate collection records before identity joins. Two SELECTs serve
count and page, independent of page size. A selected identity has a separate single-SELECT local
read at `/identities/{uuid}?scope=...`; it checks representation independent of search/pagination.

Occurrence-ready means a GBIF link confirmed for the present name exists locally, **not** that eligible occurrences exist.
MAP-002 admits the exact stored opaque ID without checking cached rank/status or refresh age;
EXPLORE-001 preserves that rule. Missing link and unsupported-provider-only link are distinct local
states. Remote removal/network failure is only known after explicit Load.

The occurrence workspace shows one exact linked identity. Opening, searching, filtering, selecting,
reloading and opening a Saved View perform authenticated **local reads only**. A saved density grid
appears automatically; a miss offers the owner an explicit Load from GBIF. Explicit Load/Refresh
fetches the two aggregate counts and the fixed grid tiles, then replaces the saved grid in one
write. No background refresh, staleness refresh or prefetch.

Zero eligible records means no records meet the coordinate/quality policy, never species absence.
Only MAP-002's exact opaque provider taxon identifier and fixed checklist/status/quality filters
leave the backend. No collection metadata, notes, account identity or physical location
is forwarded. The bundled Natural Earth geographic context needs no external request; the optional
configured online basemap requires a separate explicit choice and exposes IP/visible tile area to
its provider. Occurrence evidence does not infer native range or collection provenance.

## URL and Saved Views

`#/species-distribution?q=ocimum&scope=living&identity=<uuid>` stores stable local state only.
Defaults are omitted, invalid manual scope/UUID values fall back safely, and UUIDs are normalized.
Saved Views use `species_distribution`, v1: `scope`, `q`, `identity`. They exclude provider responses,
loaded state, map instance/zoom, errors, offset, scroll and other transient state. Opening restores
page one and local evidence only, including reopening the same state. No view grants permission
to contact GBIF or stores provider results in its JSON. Back/Forward restores ordinary
workspace state. Selection remains explicit when search text excludes it; changing collection scope
shows a mismatch explanation when appropriate, without substituting another identity. Missing or
no-longer-represented selected identities retain their UUID and allow clearing and view management.

Migration `20261008_0037` only extends the SavedView surface constraint. Downgrade locks writers and
refuses while Species distribution views exist, preserving all views; compatible downgrade/re-upgrade
preserves other surfaces.

## Shared map layout

Collection origins, Species distribution and Native ranges have one page structure
(`frontend/src/maps/`): `MapSwitch` beside the title, search and filters, `MapMetrics`, then
`MapWorkspace` with the control bar, the map (`MapFrame`), legend and notes below it, and the side
panel (`MapPanel`). Full screen shows map and panel together. On a phone **Map & evidence** and
**Inspector** switch between them. The frame stays in place while data loads. This replaces the
arrangement described below where they differ.

Provenance sites uses the same frame without the switch, because it manages records. Its number
cards are filters (`aria-pressed`, not saved in views), and the panel shows either the list or the
chosen site. `MapWorkspace` takes the phone's pane from the page (`pane`, `onPaneChange`), so the
saved `mode=sites` and `mode=map` keep their meaning.

## MAPS-DISTRIBUTION-001 presentation

The workspace reuses the delivered Native ranges presentation language: Collection PageHeader
search/actions, Filters, the row of saved views, a bounded TaskDialog chooser and the mounted
MapWorkspace map/inspector switch. The desktop map receives about 70% of the available width;
at tablet/mobile sizes the operator switches panes without unloading the evidence or replacing
Leaflet. A ResizeObserver resizes the revealed canvas without changing its viewport.

The chooser selects **one** identity. Scientific/common/cultivar search is the same durable local
query in the header and chooser. Hover/keyboard focus previews eligibility without selecting or
loading; choosing commits the identity and returns focus to the header trigger. Local totals
count matching represented identities and confirmed eligible GBIF links, never occurrences.
Both count actions open the bounded chooser with per-identity eligibility; they do not claim a
new eligibility filter. Backdrop and Escape dismiss transient search without changing the selected
identity; internal controls do not dismiss. Focus returns to the actual invoking button/KPI.
Search/scope/URL/Saved View changes reset external permission and may restore local evidence.

The inspector provides the selected identity, collection representation, exact linked taxon,
loaded aggregate counts, retrieval time and source. Quality, taxonomy/coordinate uncertainty,
licensing and interpretation share one Data details disclosure. Desktop inspector scrolling is
bounded to the viewport; mobile uses the mounted map/inspector switch. Locally cached summaries
older than 30 days are marked potentially outdated; this is Florabase policy, not a GBIF expiry guarantee.
Missing or incompatible local links remain separate from provider failure after explicit Load.

For an identity without a supported GBIF taxon link, the unavailable state offers **Link botanical
source**. Its `#/identities/<identity-id>?tab=source` route opens that exact identity's Reference →
Botanical source module on direct load and refresh. The source screen reads Florabase's local link
state; it does not search or contact GBIF unless the operator explicitly searches.

Since `MAPS-DISTRIBUTION-002` the map draws a saved regional density grid instead of GBIF raster
tiles ([ADR 0025](../../decisions/0025-species-distribution-density-grid.md)). Five fixed classes
(`1–5`, `6–25`, `26–100`, `101–500`, `501+` records per cell) share a discrete legend and the
`--occurrence-density-1..5` theme tokens. Zoom stops at level 6, where one cell is about 55 km at
45° latitude. Blank cells cannot distinguish missing evidence, filtered-out records and true
absence. No exact locations, hover cell facts, native status or multi-species comparison are shown.
Comparable occurrence overlays remain future work requiring comparable provider data and scales.

See [the visual-review handoff](../../archive/MAPS-DISTRIBUTION-001/maps-distribution-001-handoff.md) for current checks, responsive
browser evidence, Review ownership and operator acceptance items.

## Saved density grid (MAPS-DISTRIBUTION-002)

The raster tile proxy and on-disk PNG cache of the 2026-10-21 refinement are retired. Each linked
GBIF taxon has at most one row in `occurrence_density_grids` (migration `20261214_0061`), shared by
every identity linked to that taxon. The row holds the two species counts, an `EPSG:3857` grid at
`R = 512` (coarsened 2×2 to `256` above 30,000 occupied cells), the occupied cells grouped by
density class, the bounds and the retrieval time. Raw per-cell counts and coordinates are not
stored; each row stays under 256 KiB. There is no global eviction: a grid is deleted when the owner
clears it, or when an unlink or link replacement leaves no identity referencing its taxon.

`GET /api/v1/botanical-identities/{id}/occurrence-map/grid` is an authenticated local read that
never contacts GBIF (`include_cells=false` returns only the summary for the identity Maps tab).
Owner/CSRF `POST` refreshes from GBIF and owner/CSRF `DELETE` clears. `POST` returns
`409 online_sources_disabled` without any outbound request while the Online sources switch is off
([ADR 0024](../../decisions/0024-online-enrichment-sources.md)); the per-source automatic GBIF
setting does not block it. A refresh makes two `limit=0` count queries and, when records exist,
four sequential `z=1` square MVT tiles (at most six requests, 30 s overall, 0.15 s pacing, one
in-flight refresh per taxon). GBIF answers an empty `EPSG:3857` quadrant with HTTP `400`
`Tile is missing the expected layer: occurrence`; only that exact body, or `204`, counts as empty.
Zero eligible records are saved as an empty grid. On `429`, `5xx`, transport errors or timeout
the previous grid stays and `refresh_error` is recorded. Grids are never fetched automatically:
not on link confirmation, Recheck, automatic enrichment, page load or staleness.

Grids are ordinary PostgreSQL rows, so they survive restarts and coordinated backup/restore, and
the full data export lists the table as excluded derived provider data. Upgrading removes the old
`occurrence-v1:` cache rows in the migration and the old `occurrence-cache-v1` files at deploy and
startup, touching only known legacy file names and never following symlinks. See the
[design note](../../design/maps-distribution-002/README.md).

## Smooth distribution areas and finer zoom-4 data (MAPS-DISTRIBUTION-003)

Refreshes descend from the 16 `z = 2` tiles to `z = 4` (pruning empty subtrees, at most four
concurrent requests over one reused HTTP client, one retry on transport/5xx errors, no retry on
`429`, 25 s overall timeout) and save an `R = 1024` grid (~28 km at 45° latitude) without any
schema change. High-latitude rows (above ~60°) whose centres lie within half a lattice step
(`0.17578125 / 2` degrees, plus half the square's height) of a square's centre receive that square's count; if a grid exceeds
30,000 cells or 256 KiB of JSON, it coarsens 2×2 to `512` (and if needed `256`) from the unfilled
per-square counts so each record is counted once before density classes are assigned.

`OccurrenceDensityGridResponse` reports `finer_data_available` for non-empty older `512`/`256`
grids under 7,500 cells, showing owners a quiet hint beside **Refresh from GBIF** when Online
sources are on (never refreshing automatically). `DensityGridLayer` draws precomputed blurred masks
as smooth ~85%-opaque filled areas with country names raised above the grid pane, keeping isolated
cells visible (at least 4 CSS px wide) at zooms 1–6 and moving the pre-rendered canvas during
normal drags.
