# Species Distribution Density Grid (`MAPS-DISTRIBUTION-002`) — Phase 1 Design Note

> Summary: Phase 1 design specification for MAPS-DISTRIBUTION-002 replacing saved GBIF raster tiles with a stored regional density grid per species (migration 20261214_0061, ADR 0025), prepared against origin/main b4d0591a.

**Branch:** `feat/maps-distribution-002`
**Base:** `origin/main` `b4d0591a` (DB head `20261213_0060`, last ADR `0024`)
**Planned migration:** `20261214_0061` (`down_revision = "20261213_0060"`)
**Planned ADR:** `docs/decisions/0025-species-distribution-density-grid.md`
**API stability:** All occurrence-map endpoints (removed and new) are `internal` under `API-001` (`backend/src/florabase/api/stability.py`).

## Fixed decision (already taken)

Replace the saved GBIF raster tiles (`MAPS-DISTRIBUTION-001`) with a saved density grid per species:

- Florabase computes a regional density grid **once** per species from GBIF counts (cells of a few tens of km), stores it in PostgreSQL, and the frontend draws it directly on Leaflet.
- A manual **Refresh from GBIF** action recomputes the stored grid.
- **No raster tiles are saved or proxied** and the browser never requests occurrence tiles from GBIF or the backend.
- Zoom is capped at a regional level (`maxZoom`), staying inside one world.
- All outbound GBIF requests stay behind the existing **Online sources** owner switch ([ADR 0024](../../decisions/0024-online-enrichment-sources.md)) and owner-only refresh.

---

## 1. Data source

### 1.1 Candidate evaluation

| GBIF API option | Supports CoL XR (`checklistKey`) + quality filters? | Raw records downloaded? | Requests per species | Verdict |
| --- | --- | --- | --- | --- |
| **`/v2/map/occurrence/adhoc/{z}/{x}/{y}.mvt`** (`bin=square`) | **Yes.** Backed by the live occurrence search index; supports `taxonKey`, `checklistKey`, `occurrenceStatus=PRESENT`, `hasCoordinate=true`, `hasGeospatialIssue=false`, `mode=GEO_BOUNDS`. | **No.** Server-binned cell totals only. | **6 total** (2 count queries + 4 `z=1` tiles) | **Selected.** Only public unauthenticated endpoint that honors Florabase's exact CoL XR + quality filters with spatial binning. |
| `/v2/map/occurrence/density/{z}/{x}/{y}.mvt` | **No.** Pre-aggregated against the discontinued legacy GBIF Backbone; accepts only a small fixed set of pre-indexed parameters (`taxonKey`, `datasetKey`, `country`, `publishingOrg`, `publishingCountry`, `year`, `basisOfRecord`) and cannot filter by CoL XR `checklistKey` or `hasGeospatialIssue=false`. | No. | 1–4 | **Rejected.** Incompatible with Florabase's CoL XR taxon IDs (`7ddf754f-d193-4cc9-b351-99906754a03b`, [ADR 0007](../../decisions/0007-accepted-name-reconciliation.md)). |
| `/v1/occurrence/search` with `facet=...` | Yes for filters, **no spatial grid facet**. Only supports administrative facets (`country`, `gadmGid`, `year`, etc.). Issuing per-cell `geometry=POLYGON(...)` queries would require thousands of HTTP calls per species. | No (with `limit=0`). | 1 (country only) or 1,000s (grid) | **Rejected.** Administrative polygons duplicate Native ranges visually and are not a uniform density grid. |
| `/v1/occurrence/search` record pagination | Yes. | **Yes** (capped at 100,000 records, 300/page). | Up to 334 | **Rejected.** Violates no-raw-records boundary, leaks exact point coordinates, and fails for common species (> 100,000 records). |
| `/v1/occurrence/download/request` (Species Cubes / SQL) | Yes. | Aggregated cube, but asynchronous job (minutes) requiring GBIF account credentials. | Async job + polling | **Rejected.** Requires GBIF credentials and is unsuitable for interactive single-species refresh in a self-hosted app. |

### 1.2 Exact requests per species refresh

A manual **Refresh from GBIF** executes **at most 6 HTTP GET requests** against `https://api.gbif.org` (and short-circuits to **2 requests** if `eligible_mapped_records == 0`, skipping MVT fetches entirely):

1. **Total matching present records** (unchanged from `MAPS-DISTRIBUTION-001`):
   ```text
   GET https://api.gbif.org/v1/occurrence/search
     ?taxon_key=<external_id>
     &checklistKey=7ddf754f-d193-4cc9-b351-99906754a03b
     &occurrenceStatus=PRESENT
     &limit=0
   ```
2. **Eligible mapped records** (unchanged from `MAPS-DISTRIBUTION-001`):
   ```text
   GET https://api.gbif.org/v1/occurrence/search
     ?taxon_key=<external_id>
     &checklistKey=7ddf754f-d193-4cc9-b351-99906754a03b
     &occurrenceStatus=PRESENT
     &hasCoordinate=true
     &hasGeospatialIssue=false
     &limit=0
   ```
3. **Four regional binned vector tiles** at `z = 1`, `(x, y) ∈ {(0, 0), (1, 0), (0, 1), (1, 1)}` (only if `eligible_mapped_records > 0`):
   ```text
   GET https://api.gbif.org/v2/map/occurrence/adhoc/1/{x}/{y}.mvt
     ?srs=EPSG:3857
     &bin=square
     &squareSize=16
     &mode=GEO_BOUNDS
     &taxonKey=<external_id>
     &checklistKey=7ddf754f-d193-4cc9-b351-99906754a03b
     &occurrenceStatus=PRESENT
     &hasCoordinate=true
     &hasGeospatialIssue=false
   ```

**Why 4 tiles at `z = 1` instead of 1 tile at `z = 0`?**
- Splitting the globe into 4 quadrants bounds the per-tile MVT response size and Elasticsearch aggregation load for cosmopolitan species (e.g., *Plantago major* or *Taraxacum officinale*).
- Empty quadrants return HTTP `204 No Content` immediately (0 bytes).
- Using `bin=square` with a `squareSize` that divides the MVT `4096` tile extent cleanly guarantees exact tessellation across tile edges with zero clipped/split polygons (unlike `bin=hex`, where border hexagons split across tile seams).
- **Phase 2 verification note:** GBIF documents `squareSize` as a factor of `4096` (`8, 16, 32, 64, 128, 256, 512`). At the start of Phase 2 we will confirm against one live GBIF `/v2/map/occurrence/adhoc/1/{x}/{y}.mvt` response whether `squareSize=16` yields `4096 / 16 = 256` cells per tile side (giving a `512 × 512` global grid across `z=1`) or is scaled relative to a 512 px base tile (in which case `z=2` or a smaller `squareSize` yields the same `512 × 512` grid), and record a fixture from the exact wire structure. Because the MVT decoder reads each tile's `extent` and feature coordinates directly and projects them into Florabase's canonical `(col, row)` grid, the stored grid contract is insulated from upstream coordinate scaling.

### 1.3 Payload sizes, rate limiting, and etiquette

- **Expected payload size:** Count responses are ~1–2 KB JSON each. Each MVT tile is typically `0 bytes` (HTTP `204` for empty quadrants) to `2–60 KB` for typical species, and `~100–350 KB` for cosmopolitan taxa. Enforce `MAX_MVT_TILE_BYTES = 2_000_000` (2 MB) on compressed HTTP bodies and `MAX_MVT_UNCOMPRESSED_BYTES = 8_000_000` (8 MB) on gzip-decoded payloads to prevent memory exhaustion or zip bombs.
- **Rate limiting and request etiquette:**
  - Use the existing `botanical_provider_connect_timeout_seconds` / `botanical_provider_read_timeout_seconds` timeouts and non-identifying User-Agent `Florabase/<version> occurrence-grid (+https://florabase.eu)` (plus the operator's optional contact, [ADR 0024](../../decisions/0024-online-enrichment-sources.md#amendments)) (no cookies, credentials, or collection metadata sent).
  - Fetch the 4 tiles **sequentially** (or with concurrency capped at 2 and a short pacing delay, e.g. `0.15 s` between tiles) so a single refresh never bursts GBIF.
  - Deduplicate concurrent refresh requests for the same `(provider, external_taxon_id)` per process (reusing the `WeakKeyDictionary` in-flight pattern from `occurrence_cache.py`) so repeated button clicks never stampede GBIF.
  - Honor HTTP `429` (`ProviderRateLimitedError`, no tight retry loop), `5xx` (`ProviderError`), `404` (`ProviderNotFoundError`), and `httpx.TransportError` (`ProviderError`).
  - Preserve conservative upstream `Cache-Control` handling: if any response carries `no-store`, `no-cache`, or `must-revalidate`, return the computed grid ephemerally for the current visit (`persisted: false`) without writing it to PostgreSQL.

### 1.4 GBIF documentation references

- [GBIF Maps API v2 OpenAPI specification](https://techdocs.gbif.org/en/openapi/v2/maps)
- [GBIF Occurrence API v1 OpenAPI specification](https://techdocs.gbif.org/en/openapi/v1/occurrence)
- [GBIF Taxonomy Interpretation (`checklistKey` / CoL XR)](https://techdocs.gbif.org/en/data-processing/taxonomy-interpretation)
- [GBIF Maps API usage and citation guidance](https://data-blog.gbif.org/post/2023-03-24-maps-api/)
- [GBIF Data User Agreement](https://www.gbif.org/terms/data-user)
- [Mapbox Vector Tile Specification v2.1](https://github.com/mapbox/vector-tile-spec/tree/master/2.1)

---

## 2. Dependencies

### Evaluation

| Option | Transitive deps | Licence | Approximate installed size | Lockfile / notices impact |
| --- | --- | --- | --- | --- |
| **Pure-Python MVT v2.1 decoder in `florabase/external_botany/mvt.py`** | **None** (Python 3.14 stdlib: `gzip`, `struct`, `io`) | Project licence (`AGPL-3.0-or-later`) | ~140 lines of Python (~5 KB) | **Zero changes** to `pyproject.toml`, `requirements*.lock`, Docker image size, or `THIRD-PARTY-NOTICES.md`. |
| `mapbox-vector-tile` (PyPI) | `protobuf`, `shapely` (bundles GEOS C++ library), `pyclipper` (C++ extension) | MIT (`protobuf` BSD-3-Clause, `shapely` BSD-3-Clause, GEOS LGPL-2.1, `pyclipper` MIT) | ~25–35 MB of compiled native wheels | Requires `pyproject.toml` + `make dependency-update` + `make license-check` + `THIRD-PARTY-NOTICES.md` review. |
| `protobuf` only + generated `vector_tile_pb2.py` | `protobuf` | BSD-3-Clause | ~3–5 MB | Requires `pyproject.toml` + `make dependency-update` + generated `.pyi` stubs for `mypy --strict`. |

### Recommendation

Write a **small, zero-dependency, strictly typed pure-Python MVT v2.1 decoder** (`backend/src/florabase/external_botany/mvt.py`).

The MVT v2.1 schema (`vector_tile.proto`) consists of just four flat protobuf messages (`Tile`, `Layer`, `Feature`, `Value`). Decoding a tile requires only:
1. Optional gzip detection (`b"\x1f\x8b"`) with bounded streaming decompression (`<= 8 MB`).
2. Protobuf wire-type reader (varint `0`, 64-bit `1`, length-delimited `2`, 32-bit `5`, skipping unknown fields safely).
3. Packed tag pair resolution (`[key_idx, val_idx, ...]`) extracting the integer `total` count property per feature.
4. Packed geometry command decoding (`MoveTo=1`, `LineTo=2`, `ClosePath=7`) with ZigZag delta decoding to extract each cell's centroid/bounding box in `[0, extent]` tile space.

Hard bounds (`MAX_LAYERS = 16`, `MAX_FEATURES_PER_TILE = 100_000`, `MAX_GEOM_COMMANDS = 1_000_000`, `MAX_VARINT_BYTES = 10`) guarantee safe handling of malformed or adversarial responses, keep `mypy --strict` clean, and avoid pulling GEOS/C++ extensions into the backend container.

---

## 3. Grid specification

### 3.1 Shape, projection, and resolution

- **Projection:** `EPSG:3857` (Web Mercator) — matches Leaflet's native CRS, Natural Earth vector reprojection, and optional online basemaps in `OccurrenceDensityMap.tsx`.
- **Cell shape:** **Squares** in `EPSG:3857` grid coordinates `(col, row)` with `0 <= col < R` and `0 <= row < R`, where `R = grid_resolution`. Because Web Mercator is conformal, every cell renders as an exact visual square at every latitude, with deterministic WGS 84 bounds:
  - Longitude: $\lambda_0 = -180 + \frac{\text{col}}{R}\cdot 360$, $\lambda_1 = -180 + \frac{\text{col}+1}{R}\cdot 360$
  - Latitude: $\varphi(\text{row}) = \frac{180}{\pi}\arctan\!\left(\sinh\!\left(\pi\left(1 - \frac{2\cdot\text{row}}{R}\right)\right)\right)$
- **Default resolution:** **`R = 512`** (`512 × 512` global grid; equivalent to Web Mercator zoom 9):
  - At $0^\circ$ (equator): `~78 km × 78 km`
  - At $30^\circ$ N/S (Mediterranean / subtropics): `~68 km × 68 km`
  - At $45^\circ$ N/S (Central Europe / Northern US / NZ): `~55 km × 55 km`
  - At $60^\circ$ N/S (Scandinavia / Canada): `~39 km × 39 km`
- **No exact points:** Only regional grid cell indices and discrete density classes are stored or served. Raw coordinates and exact per-cell record counts are discarded during grid construction.

### 3.2 Count bucketing (density classes)

Raw GBIF cell counts are strongly right-skewed (a few botanical-garden or urban cells can hold thousands of observations while most cells hold 1–20). During server-side grid construction, every occupied cell (`count >= 1`) is mapped into one of **5 fixed logarithmic density classes**, and the raw per-cell integer count is **not stored**:

| Class (`level`) | Records per regional cell | Meaning |
| --- | --- | --- |
| `1` | `1–5` | Very low recording density |
| `2` | `6–25` | Low recording density |
| `3` | `26–100` | Moderate recording density |
| `4` | `101–500` | High recording density |
| `5` | `501+` | Very high recording density |

**Why fixed logarithmic classes?**
- Consistent visual semantics across species: a rare endemic with 3 records per cell renders in class `1` rather than lighting up in the darkest "Very high" band.
- Avoids false precision: neither the database nor the API exposes exact per-cell counts, only coarse order-of-magnitude bands alongside the species-level aggregate summary counts.
- Empty cells are omitted (not stored) and remain explicitly distinguished from proven absence in the legend and Data details copy.

### 3.3 Maximum stored size per species and coarsening guard

- **Compact encoding:** Each occupied cell is stored as a single flat integer index `idx = row * R + col` grouped by density class:
  ```json
  {"1": [45120, 45121], "2": [45632], "3": [], "4": [], "5": []}
  ```
  Each class list is sorted ascending and deduplicated.
- **Typical size:** 50 to 3,000 occupied cells → **0.5–25 KB** JSONB (typically **< 10 KB** TOAST-compressed in PostgreSQL).
- **Bounded worst case:** Hard cap `MAX_GRID_CELLS = 30_000` per species.
  - If an ultra-cosmopolitan taxon exceeds `30,000` occupied cells at `R = 512`, the grid builder **automatically coarsens** by merging 2×2 adjacent cells (`R = 512 → 256`, summing raw counts before bucketing). At `R = 256`, total land cells on Earth are ~19,000, guaranteeing 100% global coverage with zero silent truncation.
  - Worst-case serialized payload at `30,000` cells is **~210 KB** uncompressed JSON (hard guard `MAX_STORED_JSON_BYTES = 256 * 1024`, ~60 KB TOAST-compressed on disk).
  - Global table cap: keep at most `MAX_STORED_GRIDS = 2_000` rows (evicting oldest `fetched_at` on refresh if exceeded), bounding total database storage to well under ~100 MB even in very large collections.

### 3.4 Regional zoom cap in Leaflet

- `minZoom: 1`, **`maxZoom: 6`**, `maxBounds: WORLD_BOUNDS` (`[[-85.0511, -180], [85.0511, 180]]`), `maxBoundsViscosity: 1`, `scrollWheelZoom: false`, `worldCopyJump: false`.
- At `maxZoom: 6` (regional scale — roughly Italy, France, California, or Japan filling the map viewport), each `R = 512` cell renders at `32 × 32 CSS px` (and `64 × 64 CSS px` if coarsened to `R = 256`): crisp, legible regional blocks that match Natural Earth 1:110m coastline fidelity and never imply street-level precision.
- On initial grid display (or when switching species), the map fits `grid.bounds` with gentle padding (`fitBounds(bounds, { padding: [24, 24], maxZoom: 5 })`) so narrow endemics frame their region automatically while global species remain at world view. Manual refresh preserves the user's current viewport.
- Optional operator-configured online basemap (if enabled via `runtime-config.js` and explicitly toggled on by the user) sets `noWrap: true` and `maxZoom: 6` so no basemap request can leave one world or exceed the regional cap.

---

## 4. Storage and migration `20261214_0061`

### 4.1 New table: `occurrence_density_grids`

A single dedicated table stores the summary counts and the density grid **atomically** in one row, eliminating the multi-artifact generation synchronization that `MAPS-DISTRIBUTION-001` needed between PostgreSQL summaries and on-disk PNG files.

| Column | PostgreSQL type | Constraints / notes |
| --- | --- | --- |
| `id` | `UUID` | Primary key (`uuid7`, [ADR 0004](../../decisions/0004-identifier-strategy.md)) |
| `provider` | `VARCHAR(32)` | `NOT NULL`, `CHECK (provider = lower(provider) AND char_length(provider) BETWEEN 1 AND 32)` (currently `'gbif'`) |
| `external_taxon_id` | `VARCHAR(255)` | `NOT NULL`, `CHECK (char_length(external_taxon_id) BETWEEN 1 AND 255)` |
| `checklist_key` | `VARCHAR(64)` | `NOT NULL` (CoL XR UUID) |
| `taxon_scientific_name` | `VARCHAR(500)` | `NOT NULL` |
| `total_matching_records` | `INTEGER` | `NOT NULL`, `CHECK (total_matching_records >= 0)` |
| `eligible_mapped_records` | `INTEGER` | `NOT NULL`, `CHECK (eligible_mapped_records >= 0)` |
| `projection` | `VARCHAR(32)` | `NOT NULL`, `CHECK (projection = 'EPSG:3857')` |
| `grid_resolution` | `INTEGER` | `NOT NULL`, `CHECK (grid_resolution IN (256, 512, 1024))` |
| `cell_count` | `INTEGER` | `NOT NULL`, `CHECK (cell_count BETWEEN 0 AND 30000)` |
| `bucket_thresholds` | `JSONB` | `NOT NULL` (e.g. `[1, 6, 26, 101, 501]`) |
| `bounds` | `JSONB` | `NULL` (`[south, west, north, east]` WGS 84 bbox; `NULL` when `cell_count = 0`) |
| `cells` | `JSONB` | `NOT NULL` (`{"1": [...], "2": [...], "3": [...], "4": [...], "5": [...]}`) |
| `fetched_at` | `TIMESTAMPTZ` | `NOT NULL` (UTC timestamp of last successful grid build) |
| `last_refresh_attempt_at` | `TIMESTAMPTZ` | `NOT NULL` (UTC timestamp of most recent refresh attempt) |
| `refresh_error` | `TEXT` | `NULL` (error code when last refresh failed while retaining previous grid) |

Constraints and indexes:
- `UNIQUE (provider, external_taxon_id)` (`uq_occurrence_density_grids_provider_taxon`).
- `INDEX ix_occurrence_density_grids_fetched_at (fetched_at)` (for bounded LRU eviction).

### 4.2 Relation to `external_taxon_links`, legacy snapshots, and staleness

- **Shared by `(provider, external_taxon_id)`:** Multiple `BotanicalIdentity` rows (for example, cultivars of the same species) linked to the same GBIF taxon share one stored density grid without duplicating storage or re-fetching from GBIF.
- **Link lifecycle:**
  - Confirming a replacement GBIF link on an identity immediately points that identity at the new `(provider, external_id)` grid (no stale data leakage).
  - Unlinking a GBIF taxon (`external_botany.service.unlink`) deletes the corresponding `occurrence_density_grids` row **only if no other `external_taxon_links` row** still references `(provider, external_id)`.
- **Generation UUID removed:** Because summary counts and grid cells live in one PostgreSQL row updated transactionally, the separate `generation` UUID used to fence raster files is no longer needed (and no non-key UUID column is introduced, so `golden_dataset.py` needs no `BATCH_UUID_COLUMNS` / `VERSION_UUID_COLUMNS` addition).
- **Staleness policy:** Mark `stale = fetched_at < utc_now() - timedelta(days=30)` (Florabase display policy, not a GBIF expiry claim; see Question 5).

### 4.3 Upgrade cleanup of legacy tile files and cache rows

1. **Database cleanup (inside migration `20261214_0061` `upgrade()`):**
   ```sql
   DELETE FROM external_provider_cache
   WHERE provider = 'gbif' AND resource_key LIKE 'occurrence-v1:%';
   ```
   Leaves `match-v2-colxr:*` and `taxon-v2-colxr:*` taxon lookup cache rows completely untouched.
2. **Filesystem cleanup (safe, bounded, zero `rm -rf` / `shutil.rmtree`):**
   A dedicated idempotent helper `cleanup_legacy_tile_cache(storage_root: Path)` runs:
   - in `backend/src/florabase/db/release_schema.py` at the end of `deploy` (production `compose.yaml` upgrades), and
   - once during FastAPI lifespan startup (`main.py`, a single `stat()` no-op once absent) so `make dev-upgrade` and non-Compose upgrades also clean up.

   Safety invariants:
   - Operates **only** on `cache_dir = storage_root / "occurrence-cache-v1"`. Never touches `storage_root / "objects"` or any sibling path.
   - Refuses and logs a warning if `storage_root` or `cache_dir` is a symlink or `cache_dir` is not a directory.
   - Iterates **non-recursively** (`os.scandir(cache_dir)`) up to a hard bound of `10,000` entries (`TileCache.max_files` was `4,096`).
   - Unlinks **only** regular, non-symlink files matching the exact legacy `TileCache` patterns:
     - `^[a-f0-9]{64}\.[a-f0-9]{32}\.\d+\.\d+\.\d+\.tile\Z`
     - `^\.writing-`
     - `^\.lock\Z`
   - Calls `cache_dir.rmdir()` (non-recursive; succeeds only if completely empty; logs and leaves directory alone if any unrecognized file exists).
3. **Migration downgrade (`20261214_0061` → `20261213_0060`):**
   - Drops `occurrence_density_grids` (`op.drop_table("occurrence_density_grids")`).
   - Disposable `occurrence-v1:%` cache rows removed during upgrade are not restored (consistent with `MAPS-DISTRIBUTION-001` treating cache misses as "not downloaded yet"). No user collection records or `external_taxon_links` are affected.

### 4.4 Backup, restore, and data export impact

- **Backup & restore (`scripts/backup.sh`, `scripts/restore.sh`):**
  - `pg_dump` / `pg_restore` automatically includes `occurrence_density_grids`. Saved density grids now survive coordinated backup/restore and container restarts automatically (an improvement over `MAPS-DISTRIBUTION-001`, where `attachment_artifacts.py` archived only `objects/` and discarded cached PNG tiles).
  - `backend/scripts/attachment_artifacts.py` requires no changes.
- **Full Data Export (`DATA-EXPORT-001`, `backend/src/florabase/data_export/registry.py`):**
  - Add `"occurrence_density_grids"` to `EXCLUDED` with reason:
    `"cached GBIF occurrence density grids derived from external provider data; refreshable from GBIF"`.
  - `external_taxon_links` continues to be exported (provider IDs only).

---

## 5. API design

All occurrence-map routes live under `/api/v1/botanical-identities/{botanical_identity_id}/occurrence-map/...` and are classified **`internal`** under `API-001` (verified in `backend/src/florabase/api/stability.py`: none of `getBotanicalOccurrenceMapTile`, `getBotanicalOccurrenceMapSummary`, `getCachedOccurrenceEvidence`, `refreshCachedOccurrenceEvidence`, or `clearCachedOccurrenceEvidence` are in `STABLE_OPERATIONS`).

### 5.1 Removed legacy endpoints

| Legacy endpoint | Operation ID | Stability | Disposition |
| --- | --- | --- | --- |
| `GET .../occurrence-map/tiles/{z}/{x}/{y}.png` | `getBotanicalOccurrenceMapTile` | `internal` | **Removed.** No raster tile proxy. |
| `GET .../occurrence-map/summary` | `getBotanicalOccurrenceMapSummary` | `internal` | **Removed.** Was a live uncached GBIF read bypassing local-first persistence. |
| `GET`/`POST`/`DELETE .../occurrence-map/cache` | `*CachedOccurrenceEvidence` | `internal` | **Replaced** by `.../occurrence-map/grid` below. |

### 5.2 New density grid endpoints (all `internal`)

| Method & Path | Operation ID | Auth / Guards | Behavior |
| --- | --- | --- | --- |
| `GET /api/v1/botanical-identities/{botanical_identity_id}/occurrence-map/grid` | `getOccurrenceDensityGrid` | `require_authenticated_actor` | **Local DB read only; zero outbound GBIF calls.** Optional query param `include_cells: bool = True` (`false` omits `grid.cells` for lightweight summary checks in `IdentityMaps`). Returns `404` if identity missing, `409 external_taxon_link_required` if no GBIF link. Sets `Cache-Control: private, no-store`. |
| `POST /api/v1/botanical-identities/{botanical_identity_id}/occurrence-map/grid` | `refreshOccurrenceDensityGrid` | `require_csrf` + `require_owner` | Checks `demo_readonly` (`403`) and `online_enrichment_enabled(database)` (`409 online_sources_disabled`, zero GBIF requests). Otherwise fetches GBIF counts + 4 MVT tiles, builds & buckets the grid, atomically upserts `occurrence_density_grids`, and returns `OccurrenceDensityGridResponse`. On `ProviderError`: if a saved grid exists, records `last_refresh_attempt_at` + `refresh_error` and returns HTTP `200` with the retained grid; if none exists, returns `404`/`502`/`503` via `_provider_http_error`. |
| `DELETE /api/v1/botanical-identities/{botanical_identity_id}/occurrence-map/grid` | `clearOccurrenceDensityGrid` | `require_csrf` + `require_owner` | Deletes the `occurrence_density_grids` row for `(link.provider, link.external_id)`. Returns `204 No Content`. |

### 5.3 Response schema (`OccurrenceDensityGridResponse`)

```json
{
  "online_sources_enabled": true,
  "summary": {
    "source": "GBIF occurrence records",
    "provider": "gbif",
    "external_taxon_id": "2927051",
    "taxon_scientific_name": "Ocimum basilicum",
    "taxon_provider_url": "https://www.gbif.org/species/2927051",
    "checklist_key": "7ddf754f-d193-4cc9-b351-99906754a03b",
    "checklist_name": "Catalogue of Life eXtended Release",
    "total_matching_records": 41200,
    "eligible_mapped_records": 38910,
    "retrieved_at": "2026-12-14T08:00:00Z",
    "quality_policy": {
      "occurrence_status": "PRESENT",
      "has_coordinate": true,
      "has_geospatial_issue": false
    },
    "binning": "Regional square density grid (~55 km at 45° latitude, 5 logarithmic classes)",
    "attribution": "GBIF.org and the contributing data publishers",
    "provider_url": "https://www.gbif.org",
    "licensing_url": "https://www.gbif.org/terms"
  },
  "grid": {
    "projection": "EPSG:3857",
    "resolution": 512,
    "cell_count": 1420,
    "bounds": [-38.1, -122.4, 60.2, 151.2],
    "buckets": [
      { "level": 1, "min_count": 1, "max_count": 5 },
      { "level": 2, "min_count": 6, "max_count": 25 },
      { "level": 3, "min_count": 26, "max_count": 100 },
      { "level": 4, "min_count": 101, "max_count": 500 },
      { "level": 5, "min_count": 501, "max_count": null }
    ],
    "cells": {
      "1": [102401, 102402],
      "2": [102913],
      "3": [],
      "4": [],
      "5": []
    }
  },
  "fetched_at": "2026-12-14T08:00:00Z",
  "last_refresh_attempt_at": "2026-12-14T08:00:00Z",
  "stale": false,
  "refresh_error": null,
  "persisted": true
}
```

When no grid has been fetched yet for the linked taxon, `summary`, `grid`, `fetched_at`, `last_refresh_attempt_at`, and `refresh_error` are `null`, `stale` is `false`, and `online_sources_enabled` reflects the current owner switch.

After contract changes, run `make api-generate` and commit both `backend/openapi.json` and `frontend/src/api/schema.d.ts` (`make api-check` clean).

---

## 6. Frontend design

### 6.1 Grid rendering (`DensityGridLayer` + `OccurrenceDensityMap.tsx`)

- **Delete `EvidenceTiles.ts` and `EvidenceTiles.test.ts`.** Remove all tile URL building, failed/missing tile retry notices, and `localOnly` mode flags.
- **Custom Leaflet Canvas layer (`frontend/src/occurrence-map/DensityGridLayer.ts`):**
  - Mounts a `<canvas>` in a dedicated `occurrence-grid` pane (`zIndex: 250`, `pointer-events: none`), above the offline Natural Earth 1:110m vector land layer (`occurrence-context`, `zIndex: 150`) and optional online basemap (`occurrence-basemap`, `zIndex: 180`).
  - Redraws on `move`, `zoom`, `resize`, grid change, and theme/appearance change (`MutationObserver` on `document.documentElement` `data-appearance` / `data-palette`).
  - Batches all cells of each density class (`1..5`) into 5 canvas fill paths using exact Web Mercator pixel projection (`x = col * worldPx / R - origin.x`, `y = row * worldPx / R - origin.y`, `size = worldPx / R`), scaled by `devicePixelRatio` with a minimum 1 px crisp draw floor. Renders 20,000 cells in < 2 ms without creating thousands of Leaflet layer objects.
  - Non-interactive: no hover popups or exact cell counts (no false precision).
- **Theme density tokens (`frontend/src/styles/tokens.css`):**
  - Replace the hardcoded `#5e0063 → #ffebaa` gradient in `frontend/src/styles.css` with five semantic tokens declared in `tokens.css` (zero hex literals outside `tokens.css`, passing `cssTokens.test.ts` / `UI-TOKENS-001`):
    - `--occurrence-density-1` through `--occurrence-density-5`
  - Distinct warm amber-to-plum sequential palette (deliberately different from Native ranges' botanical green `--native-count-*` so users never confuse observed recording density with structured native range), tuned for clear figure-ground contrast against both `--surface` (land) and `--surface-subtle` (ocean) in light and dark modes, with explicit declarations in `:root`, `:root[data-appearance="dark"]`, `@media (prefers-color-scheme: dark)`, `@media print`, and `@media (forced-colors: active)`.
- **Discrete class legend:**
  - Replaces the old continuous bar with an accessible `<ul className="occurrence-density-legend">` rendering one swatch + range label per bucket (`1–5`, `6–25`, `26–100`, `101–500`, `501+` records/cell), followed by the interpretation note ("Recording density per regional cell, not abundance or native range. Blank areas do not prove absence.").

### 6.2 UI states

| State | Map pane | Controls & feedback |
| --- | --- | --- |
| **No / incompatible GBIF link** | Existing placeholder + **Link botanical source** (`#/identities/<id>?tab=source`). | No GBIF request. |
| **Checking local grid** | `role="status"` ("Checking saved distribution grid…"). | Controls disabled until read settles. |
| **Never fetched + Online sources ON (owner)** | Empty state explaining no density grid is saved yet + primary **Load from GBIF** button. | No implicit GBIF call on load. |
| **Never fetched + Online sources ON (non-owner / demo)** | Empty state explaining no saved grid exists and only the collection owner can refresh from GBIF. | No refresh button. |
| **Online sources OFF, no saved grid** | Empty state explaining Online sources are turned off so Florabase will not contact GBIF + link to **Settings → Data sources** (`#/data-sources`). | Zero GBIF requests. |
| **Online sources OFF, saved grid present** | **Renders saved grid normally** (fully offline). | Notice explaining Online sources are off with link to **Settings → Data sources** (`#/data-sources`); **Refresh from GBIF** disabled; **Clear saved grid** remains available to owner. |
| **Refreshing (in-progress)** | Previously saved map stays visible without resetting viewport; empty state shows progress status. | Button disabled (`aria-busy="true"`) with label "Refreshing from GBIF…" and polite live announcement. |
| **Saved & fresh** | Interactive Leaflet grid (capped at `maxZoom: 6`) + discrete 5-class legend + summary counts + retrieval timestamp + Data details disclosure. | Owner sees **Refresh from GBIF** and **Clear saved grid** (confirmed via shared `ConfirmDialog`, never `window.confirm`). |
| **Saved & stale (> 30 days)** | Renders saved grid normally. | Non-blocking status ("Saved locally · potentially outdated") + **Refresh from GBIF**. |
| **Zero eligible mapped records** | Dedicated placeholder ("No mapped occurrence records") noting zero eligible georeferenced records (never implies absence). | **Refresh from GBIF** and **Clear saved grid** still available. |
| **Refresh failed** | If a prior grid exists, keeps it rendered; otherwise stays on empty state. | `role="alert"` error banner (distinct messages for rate limit, unavailable, taxon not found) + retry action when online sources are on. |

### 6.3 Surfaces and responsive / phone behaviour

- **Explore → Geography → Species distribution (`SpeciesDistributionScreen.tsx`):** Preserves the existing `PageHeader`, `DirectoryTools`, `SavedViews`, inline species chooser, and `MapWorkspace` 70/30 split; hosts the updated `OccurrenceMapPanel`.
- **Botanical Identity detail (`IdentityMaps.tsx` + `ExternalBotanicalDataPanel.tsx`):**
  - `IdentityMaps.tsx` calls `GET .../occurrence-map/grid?include_cells=false` on mount (local read only, tiny payload) for the GBIF occurrences toggle badge.
  - Selecting the "GBIF occurrences" layer renders `ExternalBotanicalDataPanel view="occurrences"` → `OccurrenceMapPanel`.
- **Phone (`<= 48rem`, verified at 360, 768, and 1440 px in light and dark):**
  - Reuses `MapWorkspace`'s mounted Map / Inspector switcher (`ResizeObserver` resizes the canvas without resetting viewport).
  - Discrete 5-swatch legend wraps cleanly into rows with zero horizontal overflow at `360 px`.
  - Touch targets `>= 44 px` on Refresh, Clear, Settings link, Fullscreen, and Leaflet zoom controls.
  - All user-facing strings added to `frontend/src/i18n/locales/en/occurrenceMap.json` (and regenerated catalogues). One `<h1>` per page; `ConfirmDialog` uses `<h2>`.

---

## 7. Testing, golden pins, and CI isolation

### 7.1 Tests to add and update

1. **Backend unit tests** (zero network; recorded/deterministic MVT fixtures via `httpx.MockTransport`):
   - `backend/tests/test_mvt_decoder.py`: protobuf wire parsing, varint/zigzag decoding, polygon commands, gzip decompression + zip-bomb guard, malformed inputs, feature/layer caps.
   - `backend/tests/test_occurrence_grid.py`: multi-tile `z=1` aggregation, 5-class bucketing boundaries (`1, 5, 6, 25, 26, 100, 101, 500, 501`), empty `204` tiles, zero-eligible short-circuit, `MAX_GRID_CELLS` 2×2 coarsening fallback, WGS 84 bounds math, `no-store` non-persistence, and `cleanup_legacy_tile_cache` safety (deletes only `.tile`/`.writing-`/`.lock`, refuses symlinks, preserves unexpected files and `objects/`).
   - Update `backend/tests/test_external_botany_provider.py`, `backend/tests/test_external_botany_api.py`, `backend/tests/test_data_export.py`, `backend/tests/product/test_demo_readonly.py`; remove `backend/tests/test_occurrence_cache.py` (replaced by `test_occurrence_grid.py`).
2. **Backend PostgreSQL integration tests:**
   - `backend/tests/integration/test_occurrence_grid_migration.py`: upgrade `20261213_0060 → 20261214_0061`, assert table/constraints exist, assert legacy `external_provider_cache` `occurrence-v1:%` rows are deleted while `match-v2-colxr:*` and `taxon-v2-colxr:*` rows survive, downgrade to `20261213_0060`, re-upgrade to `20261214_0061`.
   - Update `backend/tests/integration/test_external_botany_api.py` and `backend/tests/integration/product/test_demo_readonly_api.py`: grid persistence across sessions, owner-only refresh, `409 online_sources_disabled` with zero provider calls when Online sources is off, failed refresh preserving previous grid + recording `refresh_error`, clear deleting row, unlink pruning unreferenced grid while preserving grid shared by another linked identity, and `404` on removed `/occurrence-map/tiles/...` and `/occurrence-map/summary`.
3. **Frontend tests (Vitest):**
   - `frontend/src/occurrence-map/DensityGridLayer.test.ts`: Web Mercator cell-to-pixel math, `WORLD_BOUNDS`, `maxZoom: 6` cap, theme token resolution, zero tile network calls.
   - Update `OccurrenceDensityMap.test.tsx`, `OccurrenceMapPanel.test.tsx`, `SpeciesDistributionScreen.test.tsx`, `IdentityMaps.test.tsx`, `ExternalBotanicalDataPanel.test.tsx`, `NativeRangesScreen.test.tsx`, `SessionRecovery.test.tsx` (remove deleted `EvidenceTiles` cases while keeping session-recovery coverage intact), and `cssTokens.test.ts`.
   - Cover every state in §6.2 including Online sources off (with and without saved grid) linking to `#/data-sources`, discrete legend swatches/ranges, and `ConfirmDialog` for clearing.
4. **Performance harness & impact mapping:**
   - Update `scripts/perf/browser.mjs` and `scripts/perf/measure.py` (which currently stub `/occurrence-map/cache`, `/occurrence-map/tiles/`, and `/occurrence-map/summary`) to use `/occurrence-map/grid`.
   - Register every new test file in `scripts/verification-impact.json` next to related `external_botany` / `occurrence-map` entries (never appended at the tail).

### 7.2 Golden pins and digest refresh

- Migration `20261214_0061` advances the Alembic head (`20261213_0060 → 20261214_0061`) and adds `occurrence_density_grids` to the schema.
- In Phase 2, refresh golden dataset pins/digest (`scripts/fixtures/golden/scenarios.json` and `make golden-dataset-check`).
- No non-key UUID column is planned on `occurrence_density_grids` (only PK `id`), so `BATCH_UUID_COLUMNS` / `VERSION_UUID_COLUMNS` in `scripts/golden_dataset.py` requires no new entry unless a non-key UUID column is added by ruling.

### 7.3 How CI avoids network calls

- Backend unit and integration tests inject `httpx.MockTransport` with static recorded MVT bytes into `GbifBotanicalProvider`. Quality Docker runs without outbound internet (`DEV_COMPOSE`).
- Frontend tests mock `occurrence-map/api` / `fetch` and never contact `api.gbif.org` or basemap tile servers.

---

## 8. Questions for Claude / Alessandro

1. **Grid resolution & projection:** Approve **`EPSG:3857` square grid at `512 × 512`** (`~55 km` at 45° latitude, `~78 km` at equator, `~39 km` at 60°; 4 `z=1` MVT tile fetches per refresh; automatic 2×2 coarsening to `256 × 256` if `cell_count > 30,000`)?
   - *Recommendation:* Yes (`512 × 512` `EPSG:3857`). Alternative: `1024 × 1024` (~28 km at 45°, up to 4× larger stored payloads) or `EPSG:4326` degree squares (visually stretched at high latitudes on Leaflet).
2. **Count bucketing:** Approve **5 fixed logarithmic classes** (`1–5`, `6–25`, `26–100`, `101–500`, `501+` records/cell), discarding raw per-cell counts on save?
   - *Recommendation:* Yes (consistent visual scale across rare and common species, zero false precision). Alternative: per-species quantile/log-spaced classes derived from each species' max cell count.
3. **Regional zoom cap:** Approve Leaflet **`maxZoom: 6`** (regional view; `32 × 32 px` cells at `R = 512`, aligned with Natural Earth 1:110m coastlines)?
   - *Recommendation:* Yes (`maxZoom: 6`). Alternative: `maxZoom: 7` (`64 × 64 px` cells).
4. **Storage keying:** Approve keying `occurrence_density_grids` by **`UNIQUE (provider, external_taxon_id)`** (shared across cultivars linked to the same GBIF taxon, pruned on `unlink` when unreferenced, global cap `2,000` rows)?
   - *Recommendation:* Yes (matches `MAPS-DISTRIBUTION-001` deduplication). Alternative: 1:1 FK to `external_taxon_links.id` (`ON DELETE CASCADE`), duplicating grids when multiple cultivars share a GBIF taxon.
5. **Staleness threshold:** Approve marking a saved density grid `stale` after **30 days**?
   - *Recommendation:* Yes (30 days; regional distributions change slowly). Alternative: keep `1 day` (as in `MAPS-DISTRIBUTION-001`) or `7 days`.
6. **Interaction with ADR 0024 per-source `gbif` switch:** Should manual **Refresh from GBIF** be gated only by the master **Online sources** switch (`application_settings.online_enrichment_enabled`), or also blocked when automatic `gbif` enrichment is unchecked in `disabled_enrichment_sources`?
   - *Recommendation:* Gate manual refresh by the master **Online sources** switch only, so an owner can turn Online sources on for manual distribution refreshes without enabling automatic background GBIF linking.
7. **Endpoint replacement:** Approve replacing `/occurrence-map/tiles/{z}/{x}/{y}.png`, `/occurrence-map/summary`, and `/occurrence-map/cache` with a single `internal` resource `/occurrence-map/grid` (`GET`, `POST`, `DELETE`, with `?include_cells=false`)?
   - *Recommendation:* Yes (all three legacy routes are `internal` under `API-001`, and `/occurrence-map/grid` accurately reflects the stored-grid contract). Alternative: retain the `/occurrence-map/cache` URL path while removing `/tiles` and `/summary`.
8. **MVT decoder dependency:** Approve a **zero-dependency pure-Python MVT v2.1 decoder** (~140 lines in `external_botany/mvt.py`) instead of adding `mapbox-vector-tile` (`protobuf` + `shapely`/GEOS + `pyclipper`) to `pyproject.toml`?
   - *Recommendation:* Yes (zero lockfile/container/licence footprint, strictly typed and bounds-checked).

---

## 9. Rulings and live fixture verification

All eight questions in §8 were approved as recommended, with the following binding rulings for Phase 2 (also recorded in [ADR 0025](../../decisions/0025-species-distribution-density-grid.md)):

- **R1 (Always persist):** Persist the derived density grid regardless of upstream `Cache-Control`; remove the ephemeral `persisted: false` path.
- **R2 (No global LRU eviction):** Remove `MAX_STORED_GRIDS = 2000` and eviction on refresh. Storage is bounded per row (`cell_count <= 30,000`, `<= 256 KiB` serialized JSON) and by linked taxa.
- **R3 (Link replacement pruning):** Replacing a botanical identity's GBIF link with a different taxon deletes the old taxon's grid row in the same transaction if no other `external_taxon_links` row references it.
- **R4 (Zero eligible records saved):** When `eligible_mapped_records == 0`, skip MVT tile requests and still upsert a row with `cell_count = 0`, `bounds = NULL`, and empty `cells` so the UI shows "No mapped occurrence records" with its retrieval date.
- **R5 (Never automatic):** No grid fetch from `ENRICHMENT-005` auto-enrichment, link confirmation, Recheck, page load, or staleness. Only the owner's manual Load / Refresh from GBIF contacts GBIF, gated by the master Online sources switch (`online_enrichment_enabled`).
- **R6 (Live fixture verification):** Captured on `2026-12-14` for *Welwitschia mirabilis* Hook.f. (CoL XR taxon key `5BX2Q`, `1,539` total / `1,011` eligible records):
  - Occupied quadrant URL: `https://api.gbif.org/v2/map/occurrence/adhoc/1/1/1.mvt?srs=EPSG:3857&bin=square&squareSize=16&mode=GEO_BOUNDS&taxonKey=5BX2Q&checklistKey=7ddf754f-d193-4cc9-b351-99906754a03b&occurrenceStatus=PRESENT&hasCoordinate=true&hasGeospatialIssue=false`
  - Response: HTTP `200`, `Content-Type: application/x-protobuf`, `567` bytes, uncompressed MVT v2 (`layer="occurrence"`, `extent=4096`, `21` polygon features, property key `"total"`). Each square spans `16 × 16` extent units (`4096 / 16 = 256` cells per `z=1` tile → exact `R = 512` global grid). Committed as `backend/tests/fixtures/gbif/welwitschia_mirabilis_1_1_1.mvt`.
  - Empty quadrant (`1/0/1.mvt`, same query parameters): GBIF returned HTTP `400` with body `Tile is missing the expected layer: occurrence` (verified identically on *Wollemia nobilis*, key `5C32P`). The provider therefore treats both HTTP `204` and HTTP `400` with exact body `"Tile is missing the expected layer: occurrence"` as an empty quadrant, while rejecting all other `400` responses as `ProviderResponseError`. Ruling (14/12): this narrow match satisfies R6; the exact `400` body is committed as `backend/tests/fixtures/gbif/empty_quadrant_epsg3857.400.txt` in place of a `204` fixture, and tests cover both the `204` and the `400` empty cases.
- **R7 (Bounded refresh):** Fetch tiles sequentially with pacing (`0.15 s`), per-process in-flight deduplication per taxon, and an overall refresh timeout (`30 s`). On `429` / `5xx` / transport / timeout errors, retain any existing grid, persist `refresh_error`, and return HTTP `200`.
- **R8 (End-to-end raster removal & safe cleanup):** Remove `tile_cache.py`, `occurrence_cache.py`, `EvidenceTiles.ts`, and all `/occurrence-map/tiles`, `/occurrence-map/summary`, `/occurrence-map/cache` routes and references. Run non-recursive, pattern-only, symlink-refusing cleanup of `occurrence-cache-v1` in `release_schema.py` `deploy` and once at startup.
- **R9–R11 (Docs, golden pins, batch merge):** Add ADR 0025, update user guide and `THIRD-PARTY-NOTICES.md`, refresh golden pins/digest (`make golden-dataset-check`), and merge the tip of `feat/ui-polish-009-lists` before stopping at `READY_FOR_DELIVERY`.
