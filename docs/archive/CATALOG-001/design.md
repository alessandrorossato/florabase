# CATALOG-001 Phase 1 Design Note: Browsable Botanical Catalogue & Local One-Click Enrichment

- **Branch**: `feat/catalog-001` (base `origin/main` `524da276`; realign onto `origin/main` after batch 16e `I18N-001` merges before Phase 2)
- **Batch**: 16f · **Alembic migration**: None · **Network calls**: None · **SQLite schema changes**: None
- **ADR draft**: [ADR 0014 (provisional): Narrow catalogue auto-enrichment exception](../../decisions/0014-catalog-auto-enrichment.md)
- **Status**: Phase 1 approved with rulings folded in below; awaiting batch 16e (`I18N-001`) on `origin/main` to start Phase 2.

---

## 1. Browse Queries, Exact SQL, Bounded Scans & `EXPLAIN QUERY PLAN`

Both sealed SQLite schemas (`taxonomy/source.py::SCHEMA`, `native_range_enrichment/source.py::SCHEMA`) and their SHA-256 seal checks remain untouched. All browse and bulk endpoints are plain synchronous `def` handlers (FastAPI threadpool) so SQLite reads and the cold `FamilyGeneraCache` build never block the ASGI event loop.

All browse endpoints cap `limit` at `100` (default `50`) and use opaque URL-safe base64 JSON keyset cursors (`{"s": search_name, "a": authorship, "i": source_taxon_id}` for SQLite queries; integer index for in-memory lists) — no `OFFSET` scans and no `parent_source_taxon_id` scans.

### 1.1 Bounded filtered scan rule (`SCAN_CAP = 5000`)

When a SQLite range query applies post-index filters (`rank=` or `include_synonyms=false`, or homonym-genus ancestor checks), the endpoint streams rows in index order up to a hard cap of **`SCAN_CAP = 5,000` examined rows** (`LIMIT 5001` to detect whether more rows exist in the range):

- If `limit + 1` matching rows are collected before reaching `SCAN_CAP`, stop early and return the first `limit` items with `partial: false` and `next_cursor` at `items[-1]`.
- If `SCAN_CAP` rows are examined before `limit + 1` matches are found and the 5,001st row exists, stop and return the matches found so far with `partial: true` and `next_cursor` positioned at the **last examined key** so the UI can show **"Load more"** and resume cleanly without skipping or repeating rows.
- Unfiltered searches (`include_synonyms=true`, `rank=None`) use `LIMIT limit + 1` directly (`partial: false`).

### 1.2 `GET /api/v1/reference-catalog/wfo/search?q=&rank=&include_synonyms=&cursor=&limit=`

- `q`: trimmed, casefolded prefix (`min_length=2`, `max_length=200`); `upper = prefix + "\U0010ffff"`.
- **Page 1** (and **Page 2+** with keyset tuple `(search_name, authorship, source_taxon_id) > (?, ?, ?)`):
  ```sql
  SELECT source_taxon_id, parent_source_taxon_id, scientific_name, authorship,
         rank, taxonomic_status, accepted_source_taxon_id, search_name
  FROM taxa
  WHERE search_name >= ? AND search_name < ?          -- page 2+: (search_name,authorship,source_taxon_id) > (?,?,?) AND search_name < ?
  ORDER BY search_name, authorship, source_taxon_id
  LIMIT ?;                                            -- limit+1 when unfiltered; SCAN_CAP+1 (5001) when filtered
  ```
- **`EXPLAIN QUERY PLAN`** (verified on real `wfo-2026-06.sqlite`, 1,663,770 rows):
  - Page 1: `SEARCH taxa USING INDEX search_taxa (search_name>? AND search_name<?)`
  - Page 2+: `SEARCH taxa USING INDEX search_taxa ((search_name,authorship,source_taxon_id)>(?,?,?) AND search_name<?)`
  - *Fast path*: when `rank='family'` and `include_synonyms=false`, filter the in-memory family cache directly (`<0.1 ms`).

### 1.3 `GET /api/v1/reference-catalog/wfo/families?cursor=&limit=` and `.../families/{id}/genera?cursor=&limit=`

Served from the lazy process-memory `FamilyGeneraCache` (section 3), sorted by `(search_name, authorship, source_taxon_id)`. `families/{id}/genera` returns `404` if `{id}` is not an accepted family.

### 1.4 `GET /api/v1/reference-catalog/wfo/genera/{id}/taxa?rank=&include_synonyms=&cursor=&limit=`

1. Validate `{id}` by PK (`SEARCH taxa USING INDEX sqlite_autoindex_taxa_1 (source_taxon_id=?)`); require `rank = 'genus'` and `taxonomic_status = 'accepted'` (else `404`).
2. Indexed range on `search_taxa` with `lo = genus.search_name + " "` (`0x20`) and `hi = genus.search_name + "!"` (`0x21`) — covers all 415 hybrid genera (`× achicodonia `..`× achicodonia!`) as well as standard genera, with the same `SCAN_CAP = 5,000` bound:
   ```sql
   SELECT source_taxon_id, parent_source_taxon_id, scientific_name, authorship,
          rank, taxonomic_status, accepted_source_taxon_id, search_name
   FROM taxa
   WHERE search_name >= ? AND search_name < ?          -- page 2+: (search_name,authorship,source_taxon_id) > (?,?,?) AND search_name < ?
   ORDER BY search_name, authorship, source_taxon_id
   LIMIT ?;
   ```
   - **`EXPLAIN QUERY PLAN`**: `SEARCH taxa USING INDEX search_taxa (search_name>? AND search_name<?)` (page 2+: `((search_name,authorship,source_taxon_id)>(?,?,?) AND search_name<?)`).
   - *Homonym genera*: WFO 2026-06 has 14 homonym accepted genus pairs sharing `search_name`. Only for those 14 flagged pairs does the stream filter candidates against the ancestor chain containing `genus_id` (bounded by `SCAN_CAP`).

### 1.5 Page Enrichment (Family, Accepted Target, `in_collection_identity_id`)

- **WFO hierarchy** (once per page, ≤100 IDs): reuse `WfoSource._hierarchy_on(db, page_ids)` (`SEARCH t USING INDEX sqlite_autoindex_taxa_1 (source_taxon_id=?)`) for `family`, `accepted_id`, `accepted_name`, and `selectable` (`unplaced` without accepted target → `selectable=false`, `unselectable_reason="unplaced_no_accepted_target"`).
- **Collection membership** (one bounded PostgreSQL query per page, ≤100 resolved accepted WFO IDs):
  ```sql
  SELECT w.external_id, w.identity_id
  FROM wfo_links w
  JOIN botanical_identities bi ON bi.id = w.identity_id
  WHERE bi.merged_into_id IS NULL AND w.external_id = ANY(:resolved_wfo_ids);
  ```

---

## 2. Measured PC Timings & NAS Estimates

Measured read-only against real sealed local artifacts (`wfo-2026-06.sqlite`: 413 MB, 1,663,770 rows; `wcvp-v16/index.sqlite`: 953 MB, 1,448,984 taxa) on PC SSD; NAS estimates assume low-power ARM/Celeron + HDD (~5–15× slower cold I/O):

| Operation | PC measured (run1 / run2) | NAS estimate (cold / warm) |
| --- | --- | --- |
| Unfiltered search `q='quercus'`, limit 51 (p1 / p2) | 0.26 / 0.06 ms · 0.13 / 0.09 ms | 3–10 ms / 0.5–2 ms |
| Filtered search `q='quercus'`, `rank='species'` (445 examined) | 7.30 ms | 40–100 ms / 10–25 ms |
| **Bounded worst-case** `q='a'`, `rank='form'` (`SCAN_CAP=5000` hit) | **152.7 ms / 9.75 ms** (2 matches, `partial=true`) | **0.5–1.5 s / 50–150 ms** |
| Genus children `Carex` (11,032 rows; 2,931 accepted), limit 51 | 0.22 / 0.10 ms (p2: 0.30 / 0.24 ms) | 3–12 ms / 1–3 ms |
| Page hierarchy CTE (`_hierarchy_on`, 50 rows) | 0.33 / 0.20 ms | 3–10 ms / 1–3 ms |
| **One-time Family→Genera cache build** (single `SCAN taxa`) | **175 ms** (158 ms SQL + 17.5 ms Py) | **1.5–4 s** once per worker |
| WCVP v16 exact batch lookup (200 names) / single + 60 dist rows | 17.7 ms / 1.8 ms | 100–300 ms / 10–25 ms |
| End-to-end bulk `from-catalog` (200 taxa, per-entry commits) | ~0.6–1.6 s (est.) | ~2–6 s (est.; lock held ~10–30 ms/entry) |

---

## 3. Lazy `FamilyGeneraCache` Design

- **Key**: `(resolved_path, stat.st_mtime_ns, stat.st_size, seal_mtime_ns, metadata.checksum)` — single active entry per worker, auto-invalidated on replacement. Guarded by a `threading.Lock` (double-checked locking) so concurrent cold requests share one build.
- **Build**: one SQL pass over `taxa` for `taxonomic_status = 'accepted'` and `rank IN (higher ranks + 'genus')` (18,171 rows); walk `parent_source_taxon_id` in Python to nearest `rank == 'family'` (0 orphans across 16,252 genera and 738 families; ~4.7 MiB compact tuples).

---

## 4. Bulk Add Service Flow & Per-Entry Commit / Transaction Plan

`POST /api/v1/botanical-identities/from-catalog` (sync `def`; `{wfo_ids: list[str] (1..200, ^wfo-[0-9]{10}$), apply_native_range: bool = True}`).

1. **Pre-flight (read-only, before DB writes)**:
   - Open WFO source once (verifies seal + schema). Preparing → `503` (`code="taxonomy_preparing"`); missing/invalid → `503` (`code="taxonomy_unavailable"`).
   - Batch-resolve `wfo_ids` via `WfoSource.hierarchy(wfo_ids)` and `safe_path()`. Synonyms resolve to accepted `classification[-1]`; missing/unplaced/broken paths become pre-flight failures (`wfo_taxon_not_found`, `wfo_taxon_unplaced`, `wfo_path_unresolved`).
   - Probe WCVP v16 once. If available, run batched `botanical_matching` (`include_fuzzy_advisory=False`) + `combine_identity_outcomes` against the explicitly selected WFO accepted taxon across all unique resolved names.
2. **Per-entry transaction loop** (commits after **each** entry so `pg_advisory_xact_lock` is released immediately after ~2–30 ms rather than held for 200 entries, and completed entries survive worker timeout/restart):
   - **Step A — Pre-flight invalid**: emit `status="failed"` (no DB write).
   - **Step B — Existing WFO link**: query active `WfoLink` (`merged_into_id IS NULL AND external_id == resolved_wfo_id`). If found (including an earlier item in the same batch resolving to the same accepted taxon), emit `status="already_in_collection"` with `identity_id` and skip.
   - **Step C — Create identity**: inside `with database.begin_nested():` call `create_botanical_identity(database, BotanicalIdentityCreate(scientific_name=accepted.scientific_name))`. On `BotanicalIdentityConflictError(existing_id)`: roll back entry, read `existing.updated_at`, emit `status="conflict"` with `existing_identity_id`, `existing_identity_updated_at`, and `wfo_checksum` for the UI's "Link this identity instead" button (`PUT /api/v1/botanical-identities/{id}/taxonomy/link`).
   - **Step D — Confirm WFO link**: call `taxonomy.service.confirm(database, identity.id, TaxonomyLinkWrite(...), wfo_source, method="catalog_selection")`. Extend `TaxonomyEvidence` (`extra="forbid"`) with optional `method: Literal["manual_confirm", "catalog_selection"] | None = None` (`exclude_none=True` when `None` for 100% backward compatibility).
   - **Step E — WCVP link, proposal & optional apply**: per section 5, reusing `native_range_enrichment.service.{confirm_link, propose, current_ids, apply}`.
     - Skip `apply()` if `ADD` choices is empty (avoids an empty `NativeRangeApplication` with `ON DELETE RESTRICT`; report `native_range_status="no_mappable_ranges"`).
     - Wrap `apply()` in an inner `with database.begin_nested():` so an `EnrichmentConflictError` (e.g. withdrawn mapping) preserves identity + WFO + WCVP link + proposal and reports `native_range_status="failed"`.
   - **Step F — Commit / rollback boundary**: on entry completion call `database.commit()` (releasing `pg_advisory_xact_lock` immediately); on unexpected error call `database.rollback()` (rolling back *only* that entry), emit `status="failed"` with safe code/message, and continue remaining entries.

---

## 5. Classifier Outcome → Action Table (WCVP v16)

| `wcvp_v16` outcome (after `combine_identity_outcomes`) | `WcvpLink` created? | Proposal created? | `apply()` called? | Entry `status` | `wcvp_status` |
| --- | --- | --- | --- | --- | --- |
| `auto_eligible` (`auto_confirm_eligible=True`, no conflict) | Yes | Yes | Only if `apply_native_range=True`, native range empty, and `ADD` choices > 0 | `created` | `linked` |
| `source_unavailable` (WCVP missing or preparing) | No | No | No | `created` | `unavailable` / `preparing` |
| `review_required` (rank/hybrid/authorship/cross-source conflict) | No | No | No | `needs_review` | `needs_review` |
| `ambiguous` (homonyms / multiple WCVP hits) | No | No | No | `needs_review` | `needs_review` |
| `ineligible` (WCVP synonym / higher rank / unplaced) | No | No | No | `needs_review` | `needs_review` |
| `no_match` | No | No | No | `needs_review` | `needs_review` |

*Synthetic Golden rule*: unchanged — synthetic Golden fixtures never count as verified evidence.

---

## 6. API Shapes

- **`CatalogTaxonRow`**: `{id, scientific_name, authorship, rank, status, accepted_id, accepted_name, family, selectable, unselectable_reason, in_collection_identity_id}`.
- **`CatalogPageResponse`**: `{items: list[CatalogTaxonRow], next_cursor: str | None, partial: bool, source: WfoMetadata, wcvp_available: bool, wcvp_preparing: bool}`.
- **`POST /api/v1/botanical-identities/from-catalog`** → `200 OK` **`BulkCatalogAddResponse`**:
  - `{summary: {requested, created, needs_review, already_in_collection, conflict, failed}, wfo_version, wfo_checksum, wcvp_available, results: list[BulkCatalogAddEntry]}`
  - **`BulkCatalogAddEntry`**: `{requested_wfo_id, resolved_wfo_id, scientific_name, status, identity_id, existing_identity_id, existing_identity_updated_at, wfo_status, wcvp_status, wcvp_classifier_outcome, wcvp_reason_codes, native_range_status, applied_place_count, error_code, message}`.
- **`BotanicalIdentityResponse` addition**: `needs_enrichment_review: bool = False`, pure DB derivation via `OUTER JOIN wfo_links` + `OUTER JOIN wcvp_links` (`wfo_links.evidence->>'method' = 'catalog_selection' AND wcvp_links.identity_id IS NULL`) — zero new tables, zero SQLite calls on identity listing.
- **Unavailable / preparing**: `GET /wfo/*` and `POST /from-catalog` return `503` (`code="taxonomy_preparing"` or `"taxonomy_unavailable"`). Frontend reads `GET /api/v1/system/references` to render the same state as Settings → Data sources.

---

## 7. UI Sketch & `FLORABASE_DEMO_READONLY` Handling

- **Entry points**: `Botanical identities` `PageHeader` ("Browse catalogue") and `Explore → Taxonomy` ("Browse catalogue") → lazy route `#/reference-catalog` (`frontend/src/reference-catalog/`), reusing `PageHeader`, `DirectoryTools`, `DirectorySearch`, and `TaskDialog` (UI System v1). All strings via the `I18N-001` catalog.
- **Controls & states**: search input + rank `<select>` + "Show synonyms" toggle, OR Family → Genus → Taxa drill-down with breadcrumb (`All families › Family › Genus`); checkbox rows + "Select page"; `"→ Accepted name"` on synonyms; disabled checkbox + reason on unplaced names; `"In collection"` link on linked taxa; **"Load more"** button when `next_cursor !== null` (with note when `partial: true`).
- **Selection tray & result dialog**: sticky bottom tray (`selected.size > 0`) with `"N selected"`, `"Apply WCVP native range (when empty)"` (default on; disabled if WCVP unavailable), `"Clear"`, `"Add to collection"`. Result `TaskDialog` shows counts, per-entry outcomes with identity links, and `"Link this identity instead"` on `conflict` entries (`PUT /api/v1/botanical-identities/{existing_id}/taxonomy/link`).
- **"Needs review" badge**: rendered on Botanical identities list/detail when `identity.needs_enrichment_review` is true **and** `GET /api/v1/system/references` reports `wcvp_v16.available === true` (hidden when WCVP is off/missing/preparing; automatically appears once WCVP is installed and clears once a WCVP link is confirmed).
- **Responsive**: checked at `1440×844`, `1024×844`, `390×844`.
- **Demo read-only**: `GET /api/v1/reference-catalog/wfo/*` works (`require_authenticated_actor`); `POST /api/v1/botanical-identities/from-catalog` rejects with `403 demo_read_only` (`DemoReadOnlyMiddleware` + `require_csrf`); UI hides checkboxes, tray, "Add to collection", and "Link this identity instead" under `auth.demoReadOnly`.

---

## 8. Risks & Mitigations

1. **Batch 16e (`I18N-001`) ordering**: Hold Phase 2 until `I18N-001` is on `origin/main`, realign `feat/catalog-001`, then author every new UI string in the i18n catalog.
2. **Broad filtered scans on NAS**: Capped at `SCAN_CAP = 5,000` examined rows (`partial: true` + `next_cursor` at last examined key; ≤1.5 s cold NAS worst-case); covered by fixture-index test.
3. **Lock contention / partial failure on bulk 200**: Per-entry commit + `begin_nested()` releases `pg_advisory_xact_lock` after every entry and preserves completed entries across timeouts/restarts.
4. **Event loop blocking on cold cache build**: Plain sync `def` handlers offload SQLite and cache build to FastAPI's threadpool; double-checked lock prevents duplicate cold builds.
5. **`TaxonomyEvidence` `extra="forbid"`**: Optional `method` with `exclude_none=True` keeps stored rows and tests untouched.
6. **Homonym genera (14 pairs) & empty `apply()`**: Ancestor filtering limited to flagged homonym pairs; skip `apply()` when `ADD` choices is empty.
7. **Route & session-scope checks**: Register in `api/router.py` with `Depends(get_database_session, scope="function")` and `Depends(require_owner)` so `check_api_routes.py` and `test_infrastructure.py` pass; register `CATALOG-001` in `docs/features.json`, `docs/release/scope-v1.json`, `docs/user-guide/reference-data.md`, `docs/progress.md`, and `scripts/verification-impact.json`.
