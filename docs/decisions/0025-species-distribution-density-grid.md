# ADR 0025: Stored regional species distribution density grid

Status: accepted (`MAPS-DISTRIBUTION-002`, batch 17f). Supersedes the raster tile proxy and on-disk PNG cache of `MAPS-DISTRIBUTION-001`; extends [ADR 0024](0024-online-enrichment-sources.md).

## Context

`MAPS-DISTRIBUTION-001` displayed GBIF occurrence density by proxying raster PNG tiles (`/v2/map/occurrence/adhoc/{z}/{x}/{y}@Hx.png`) through the backend and caching viewed tiles under `attachment_storage_root/occurrence-cache-v1`, synchronized with summary snapshots in `external_provider_cache` via a generation UUID. That approach had four structural drawbacks:

1. **Incomplete offline coverage:** only tiles previously panned and zoomed by the user were cached on disk; panning or zooming offline produced missing-tile gaps, and `attachment_artifacts.py` archived only `objects/`, so cached tiles did not survive coordinated backup/restore.
2. **Ongoing upstream tile traffic:** every new pan or zoom level issued live GBIF tile requests, exposing viewing activity and failing whenever GBIF returned transient `503`s.
3. **Unbounded zoom granularity:** Leaflet allowed zooming to `z=16`, encouraging false precision over GBIF occurrence coordinates.
4. **Hardcoded provider palette:** raster PNGs used GBIF's `purpleYellow` ramp regardless of Florabase's light/dark theme.

## Decision

1. **Compute and store one regional density grid per linked GBIF taxon (`occurrence_density_grids`).**
   - Migration `20261214_0061` adds `occurrence_density_grids` keyed by `UNIQUE (provider, external_taxon_id)` with UUIDv7 primary key (`id`, [ADR 0004](0004-identifier-strategy.md)). Summary counts (`total_matching_records`, `eligible_mapped_records`, metadata) and the density grid live atomically in one row, eliminating the multi-artifact `generation` UUID.
   - Grid projection is `EPSG:3857` (Web Mercator) with default resolution `R = 512` (`512 × 512` squares: ~78 km at the equator, ~55 km at 45° latitude, ~39 km at 60°).
   - Occupied cells (`count >= 1`) are bucketed on write into **5 fixed logarithmic density classes** (`1–5`, `6–25`, `26–100`, `101–500`, `501+` records per regional cell) and stored as sorted flat indices (`row * R + col`) grouped by class. Raw per-cell counts and exact coordinates are discarded.
   - **Per-row storage bound (no global LRU eviction):** Each row is capped at `30,000` occupied cells and `256 KiB` serialized JSON. If an ultra-cosmopolitan taxon exceeds `30,000` cells at `R = 512`, the builder coarsens 2×2 to `R = 256` before bucketing so global coverage stays complete without truncation. Rows are never evicted globally on refresh; storage is bounded by linked taxa and pruned transactionally when a link is removed or replaced and no other `external_taxon_links` row references the old taxon.
   - **Zero eligible records is a saved state:** When GBIF reports `eligible_mapped_records == 0`, Florabase skips MVT fetches and still upserts a row with `cell_count = 0`, `bounds = NULL`, and empty `cells` so the UI displays "No mapped occurrence records" with its retrieval date.
   - **Always persisted:** Because the grid is a coarse derived aggregate computed only on explicit owner action, Florabase persists it regardless of upstream `Cache-Control` headers.

2. **Bounded GBIF MVT fetch with a zero-dependency pure-Python decoder.**
   - Manual refresh queries GBIF's two `/v1/occurrence/search?limit=0` counts plus the four `z = 1` tiles of `/v2/map/occurrence/adhoc/1/{x}/{y}.mvt?srs=EPSG:3857&bin=square&squareSize=16&mode=GEO_BOUNDS` with the fixed Catalogue of Life eXtended Release `checklistKey`, `occurrenceStatus=PRESENT`, `hasCoordinate=true`, and `hasGeospatialIssue=false`. Both HTTP `204` and GBIF's empty-quadrant HTTP `400` (`Tile is missing the expected layer: occurrence`) are treated as empty tiles.
   - Tiles are fetched sequentially with pacing (`0.15 s`), per-process in-flight deduplication per taxon, and an overall refresh timeout (`30 s`). On `429` / `5xx` / transport / timeout errors, any previously saved grid is retained with `refresh_error` recorded (HTTP `200`).
   - Decoding uses a small, strictly typed, bounds-checked pure-Python MVT v2.1 wire-format decoder (`florabase/external_botany/mvt.py`), adding zero new PyPI dependencies or native wheels.

3. **Explicit owner-only refresh behind ADR 0024 Online sources; never automatic.**
   - `GET /api/v1/botanical-identities/{id}/occurrence-map/grid` (with optional `include_cells=false`) is an authenticated local database read only; it never contacts GBIF.
   - `POST` and `DELETE` require owner role and CSRF. `POST` is gated by the master Online sources switch (`application_settings.online_enrichment_enabled`; returns `409 online_sources_disabled` with zero outbound requests when off). Disabling the per-source automatic `gbif` enrichment toggle does not block manual distribution refresh.
   - Grids are never fetched automatically during `ENRICHMENT-005` enrichment, GBIF link confirmation, taxonomy recheck, page load, or staleness (30-day display-only indicator).
   - All legacy internal endpoints (`/occurrence-map/tiles/{z}/{x}/{y}.png`, `/occurrence-map/summary`, `/occurrence-map/cache`) are removed. All `/occurrence-map/grid` endpoints remain `internal` under `API-001`.

4. **Frontend Canvas rendering, regional zoom cap, and safe legacy cleanup.**
   - `EvidenceTiles` is replaced by a batched Leaflet Canvas layer (`DensityGridLayer`) styled with five semantic CSS tokens (`--occurrence-density-1..5`) in `tokens.css` for light, dark, print, and forced-colors modes, paired with a discrete 5-class legend.
   - Leaflet zoom is capped at `maxZoom: 6` (initial `fitBounds` capped at `5`) inside `WORLD_BOUNDS` with `scrollWheelZoom: false`
     (on the Geography page the wheel zooms since v0.1.0-beta.17; on the identity page it still scrolls).
   - Migration `20261214_0061` removes legacy `external_provider_cache` `occurrence-v1:%` rows (leaving taxon lookup caches intact). A non-recursive, pattern-only, symlink-refusing helper removes legacy `occurrence-cache-v1` files during `release_schema deploy` and once at server startup without touching `objects/`.
   - `occurrence_density_grids` is included automatically in PostgreSQL backup/restore and listed in `data_export.registry.EXCLUDED` as derived external-provider cache data.

## Consequences

- Saved species distribution maps render instantaneously offline, survive restarts and backup/restore, and never send browser or backend tile requests during viewing.
- Updating a species' distribution is an explicit, bounded owner action (at most 6 GBIF requests).
- No new Python or npm dependencies are added.
- Downgrading migration `20261214_0061` cleanly drops `occurrence_density_grids` without touching collection records or `external_taxon_links`.

## Amendment (2026-12-25, `MAPS-DISTRIBUTION-003`)

- **Zoom-4 fetch with pruned descent at `R = 1024`:** GBIF groups `z = 1..3` square MVT tiles onto a ~1.406° lattice, leaving every second column empty on a 512 grid. Manual refreshes now start from the 16 `z = 2` tiles, request the four children of each non-empty tile down to `z = 4`, and build an `R = 1024` grid (~28 km at 45° latitude) from the `z = 4` tiles only. Up to 4 tile requests run concurrently over one reused HTTP client per refresh, with one retry after a short pause on transport/5xx errors, no retry on `429`, and a 25 s overall timeout (below nginx's 30 s proxy timeout). No database migration is required because `occurrence_density_grids` already permits resolutions `256`, `512` and `1024`.
- **High-latitude fill and single-counted coarsening:** Above ~60° latitude, a 1024 cell is shorter than GBIF's 0.17578125° latitude lattice. Each square contributes its count to every row in the same column whose centre lies within `0.17578125 / 2` degrees of latitude, plus half the square's own height, from the square's centre (always including its own row). The extra margin covers GBIF snapping lattice points to its squares; without it some rows between 60° and 70° stay sparse. If the resulting grid exceeds 30,000 cells or 256 KiB of JSON, the builder coarsens 2×2 from the unfilled per-square counts (so each square is counted once) to `512`, and if needed again to `256`, before assigning the five fixed density classes.
- **Older saved grids and smooth area rendering:** `OccurrenceDensityGridResponse` adds `finer_data_available: bool` (true for non-empty `512` or `256` grids with fewer than 7,500 cells) so owners see a quiet refresh hint without any automatic fetch; `summary.binning` reflects the saved resolution (~28 km, ~55 km, or ~110 km at 45°). `DensityGridLayer` precomputes cumulative blurred masks (separable `0.25 / 0.5 / 0.25` kernel with max-pooled mip levels down to 256 so isolated cells stay at least 4 CSS px wide at every zoom 1..6), renders smooth ~85%-opaque areas with soft edges onto an oversized canvas that pans without redrawing during normal drags, and `OccurrenceDensityMap` raises `basemap-names` above `occurrence-grid`.

## Note (2026-12-28, `MAPS-IDENTITY-001`)

- On a botanical identity's **Maps** tab, all three maps (Collection origins, Native range and GBIF occurrences) now enable `scrollWheelZoom` (`wheelZoom: true`) as on the Geography pages, and the Maps tab fits the viewport above `64rem` width and `720px` height (from `900px` height between `48rem` and `64rem`) so the side panel scrolls inside itself while nothing below the map requires page scroll. Embedded maps elsewhere retain `scrollWheelZoom: false`, and the `maxZoom: 6` regional cap for GBIF occurrences and Native range is unchanged.
