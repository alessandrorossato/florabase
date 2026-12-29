# Public Read-Only Demo Mode (`DEMO-001` / `DEMO-003`)

> Summary: Opt-in public read-only demo mode (FLORABASE_DEMO_READONLY), marker guard, FLORABASE_WORKERS, exhaustive GET route audit, guarded showcase provisioning, and guided tour (DEMO-001, DEMO-003).

Florabase supports an explicit, opt-in **public read-only demo mode** (`FLORABASE_DEMO_READONLY=true`)
designed for hosting a public showcase instance (such as `https://demo.florabase.eu`) backed by the
curated showcase dataset (`DEMO-002`, regenerated nightly) without exposing owner credentials,
allowing database writes, or forwarding public visitor traffic to external botanical providers.

By default, `FLORABASE_DEMO_READONLY` is `false` and **none** of the demo middleware, auto-session
resolution, or guided-tour UI is active. Standard production authentication (`G-SEC` / `ENG-03`)
remains unchanged.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `FLORABASE_DEMO_READONLY` | `false` | Enables public read-only demo mode. Requires an explicit demo marker file in attachment storage (see below); blocks all non-safe HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`) with `403` (`demo_read_only`); forces external GBIF GET endpoints into cache-only mode; advertises `"demo-readonly"` in `GET /api/v1/system/info`; returns a neutral `"Demo visitor"` identity on `GET /api/v1/auth/session` without writing `auth_sessions` rows. |
| `FLORABASE_WORKERS` | `1` | Optional Uvicorn worker count (`1`–`8`) parsed once by `release_schema serve`. Keep at `1` on single-owner NAS installations; each additional worker adds ~150–200 MiB RAM. When `FLORABASE_WORKERS > 1`, each worker runs its own `ReferenceSetupCoordinator` (serialized by the build file lock, with per-worker retry timers on failure), so pre-provisioning references or setting `FLORABASE_REFERENCES_SETUP=off` is recommended on multi-worker demo hosts. |

## Explicit startup guard (preventing accidental exposure)

Because `FLORABASE_DEMO_READONLY=true` serves read requests without login, setting the environment
variable alone is **refused at startup** (both in `release_schema serve` and in FastAPI `lifespan`).

To start a demo instance, the demo provisioning step must explicitly write a regular, non-symlink
marker file at `<FLORABASE_ATTACHMENT_STORAGE_ROOT>/.florabase-demo-readonly.marker` containing:

```text
florabase-public-read-only-demo-v1
```

If the marker is missing, a symlink, unreadable, or has any other content, the backend exits before
serving requests. When accepted, the backend logs a loud startup warning:
`PUBLIC READ-ONLY DEMO: no login required`.

## Security invariants & GET route audit

1. **Default-off isolation:** When `FLORABASE_DEMO_READONLY=false`, `DemoReadOnlyMiddleware` is not
   mounted, `GET /api/v1/system/info` omits `"demo-readonly"`, `GET /api/v1/auth/session` returns
   `demo_readonly: false` only for authenticated actors, and unauthenticated requests return `401`.
2. **Defense-in-depth write blocking:** When `FLORABASE_DEMO_READONLY=true`:
   - `DemoReadOnlyMiddleware` rejects every non-`GET`/`HEAD`/`OPTIONS` HTTP request at the ASGI
     boundary with HTTP `403`, `Cache-Control: no-store`, and `detail.code = "demo_read_only"`.
   - `require_authenticated_actor` and `require_csrf` independently reject non-safe methods and
     CSRF-protected mutations.
   - `resolve_demo_actor` builds a transient in-memory `AuthSession` placeholder that is never added
     to SQLAlchemy — **zero database rows** are written while visitors browse.
3. **Neutral public identity:**
   - `GET /api/v1/auth/session` returns a neutral identity (`user_id: 00000000-0000-0000-0000-000000000000`,
     `login_name: ""`, `display_name: "Demo visitor"`, `owner: false`, `demo_readonly: true`) instead
     of exposing the real database owner’s login name or UUID.
   - `GET /api/v1/auth/device-sessions` always returns `{"items": []}`.
   - The frontend shell hides `Sign out`, `Record`, `+ New`, saved-view removal buttons, and
     owner-only Settings destinations (`Account`, `Photo storage`, `QR destination`, `Import / Export`), while preserving
     read-only and local client tools (`Appearance`, `Print labels` in Collection, `Data sources`, `Help`, `About`).
4. **Exhaustive GET route side-effect audit (all `/api/v1` GET routes, enforced by automated test):**
   - `backend/tests/product/test_demo_readonly.py` (`test_every_get_route_is_classified_for_demo_mode`)
     fails CI whenever a new `/api/v1` GET route is added without an explicit demo-mode classification.
   - **Explicitly blocked in demo mode (`403 demo_read_only`, zero DB writes, zero heavy work):**
     - `GET /api/v1/exports/full.zip` and `GET /api/v1/exports/full/summary` (refused before export
       slot acquisition or DB snapshot);
     - `GET /api/v1/exports/{kind}.csv`;
     - `GET /api/v1/botanical-identities/{identity_id}/enrichment-sources/diagnostics`;
     - `GET /api/v1/field-captures/drafts` and `GET /api/v1/field-captures/drafts/{draft_id}`;
     - `GET /api/v1/attachments/{attachment_id}` (internal metadata; `GET /api/v1/attachments/{attachment_id}/content`
       remains allowed for public photo viewing).
     The frontend hides/skips these calls in demo mode so visitors never see `403` errors.
   - `external_botany` (`GET /botanical-identities/{id}/external-taxa/search`): strictly
     **cache-only** in demo mode. Cached entries are served normally; cache misses return `403`
     (`demo_external_lookup_disabled`) without calling GBIF or inserting `ExternalProviderCache`
     rows. The species distribution grid is only refreshed by an owner `POST`, which demo mode
     blocks ([ADR 0025](../decisions/0025-species-distribution-density-grid.md)); for the public
     demo, static pre-fetched GBIF grids can be imported offline during nightly provisioning.
   - `external_botany` (`GET /external-taxon-link`, `GET /occurrence-map/grid`),
     `botanical_identities`, `native_range_enrichment`, `taxonomy`, `town_search` (`GET /towns`),
     `history` (`GET /history`), `media` metadata, and `attachments` content: pure local DB, local
     SQLite snapshot, or local original file reads.
   - **Lock-free bounded thumbnail derivatives** (`GET /media-assets/{id}/thumbnail`,
     `GET /botanical-identities/{id}/cover-image/thumbnail`,
     `GET /collection-photos/{id}/thumbnail`): in demo mode, thumbnail reads skip `SELECT ... FOR UPDATE`
     row locks so concurrent anonymous visitors never serialize on database write locks (normal
     installations retain row locking). Thumbnails are pre-warmed during nightly showcase provisioning.
5. **On-device read cache disabled in demo mode:** Because showcase record UUIDs change at every
   nightly reset, `AuthProvider` disables and clears the browser's IndexedDB `readCache` whenever
   `session.demo_readonly === true`, preventing returning visitors from being served stale lists
   referencing yesterday's deleted IDs.
6. **Lazy-loaded demo and tour code:** The frontend lazy-loads `DemoExperience` (slim top banner,
   read-only mutation notice, and 14-step demo guided tour) only when `session.demo_readonly === true`.
   Normal installations load only the small first sign-in tour eligibility check and lazy-load the
   shared `GuidedTour` UI only when a tour actually opens (`TOUR-001`).
7. **No action that cannot be saved:** the pages use one rule, `useCanWrite()` (`demo_readonly` and
   the sign-in state, never the CSRF token), to leave out every control that starts a change:
   create, edit, delete, add photo, bulk selection, record menus, empty-state invitations and the
   command palette's **Create** group. Reading, filters, maps, lineage, QR codes and labels stay,
   and a menu with nothing left is not shown. An address that opens a form (`readOnlyAddress()`)
   opens the page it belongs to; `#/record`, `#/quick-add` and `#/field-capture` show one short
   notice with a link to Today. The **This public demo is read-only** message remains as a safety
   net. A new control that changes data must use the same rule and join the table in
   `frontend/src/shell/demo/demoReadOnly.test.tsx`.

## Guarded nightly showcase provisioning (`DEMO-003`)

To provision the public demo safely inside a one-shot container using the published backend image
without ever risking a real collection:

```bash
FLORABASE_DEMO_PROVISION=1 \
FLORABASE_DEMO_READONLY=false \
FLORABASE_DATABASE_URL=postgresql+psycopg://florabase:<password>@postgres:5432/florabase_demo_next \
FLORABASE_ATTACHMENT_STORAGE_ROOT=/var/lib/florabase/media.next \
python /opt/florabase-demo/scripts/showcase_dataset.py generate \
  --demo-target \
  --photos /opt/florabase-demo/photos \
  --gbif-pack /opt/florabase-demo/gbif-grids.json
```

Safety invariants enforced by `--demo-target`:

- Refuses unless `FLORABASE_DEMO_PROVISION=1` is set and `FLORABASE_DEMO_READONLY` is `false`.
- Accepts **only** an empty (migrated to Alembic head, zero rows) database named `florabase_demo_next`
  and an empty attachment directory named `media.next`. Refuses `florabase`, `florabase_demo`, any
  other name, and any populated target.
- Disables outbound network sockets (`deny_network()`) before generation.
- Generates a random 32-byte owner password, never prints or stores it, and discards it after
  seeding. Never expose a showcase database with `FLORABASE_DEMO_READONLY=false` on a reachable port.
- Runs local WFO/WCVP enrichment via the real `POST /api/v1/enrichment/run` endpoint when local
  reference databases are mounted, imports the validated static GBIF pack (if supplied), and
  pre-warms/verifies all 131 photo thumbnails before exiting `0`.
- The Wikipedia texts of the **About** tab come from `scripts/fixtures/showcase/articles.json`, with
  their credits in `CREDITS.md` beside it. The demo keeps online sources off and its notes and
  article choices are read-only, so no visitor makes it ask Wikipedia.
- Static GBIF packs are fetched once politely from an operator workstation with
  `scripts/showcase_gbif_pack.py fetch --out gbif-grids.json` (identifying itself with the repository
  URL in `User-Agent`, recording fetch date, source, and GBIF attribution) and validated strictly
  before import. Because `--demo-target` requires a complete match across all 78 Showcase species,
  regenerate any older 42-species pack after upgrading to Showcase v2.

## Guided tour entry

- First-time demo visitors automatically see the 14-step demo journey (`TOUR-001`) walking through
  **Today**, the **Plants** gallery, the showcase fig's **Botanical identity** (*Ficus carica* 'Dottato') and its
  **About** article as the example of enrichment, the living plant
  **"Fig, mother tree"**, its **Lineage**, the finished sowing **"Tomatoes, first year"**, **Media**,
  **Geography → Species distribution**, the **Journal**, **Schedule**, **Orders**, **Acquisitions**, and back to **Today** with **Install Florabase** and **Explore freely**. Record IDs are resolved at
  run time via existing read-only endpoints; if a lookup fails or finds nothing, the step opens the
  matching list instead.
- External links can force-open the tour at any time with `/?tour=1#/dashboard`.
- The species distribution step opens on the fig, so the map is never empty.
- Visitors can dismiss the tour with `Esc` or **Skip tour** and restart it anytime from the top
  demo banner or **Settings → Help**. Tour dismissal state uses `sessionStorage`
  (`florabase.demo.tour-dismissed.v1`) wrapped in `try/catch` so private-browsing restrictions
  degrade cleanly.
- Standard self-hosted installations use the same shared `GuidedTour` component for a separate
  11-step first sign-in journey when an owner first lands on an empty collection (`counts.botanical_identities === 0`),
  before the one-time online enrichment prompt, which waits until the tour is closed, and can restart it anytime from
  **Settings → Help**.

## Caching & rate limiting notes

- **Thumbnails:** In demo mode, the three thumbnail GET endpoints send
  `Cache-Control: public, max-age=86400` without `Vary: Cookie`, allowing a reverse proxy or CDN to
  cache them across visitors. In standard mode (`FLORABASE_DEMO_READONLY=false`), thumbnails retain
  `Cache-Control: private, max-age=86400, must-revalidate` and `Vary: Cookie`.
- **Non-cacheable endpoints:** `GET /api/v1/auth/session`, `GET /api/v1/system/info`, and
  `GET /api/v1/botanical-identities/*/occurrence-map/grid` send `no-store`.
- **Rate limiting and periodic resets:** Not implemented inside the application container; per-IP
  rate limiting belongs at the reverse proxy / edge layer today, with dedicated demo security
  hardening, rate limiting, and optional periodic reset tooling planned separately (Batch 17).
- **PostgreSQL major upgrades:** Demo instances are disposable and regenerated from the showcase
  dataset on a fresh PostgreSQL 19 data folder; never run the PostgreSQL 18-to-19 conversion
  against a demo volume.
