# Architecture

> Summary: Modular monolith boundaries across React/TypeScript frontend, FastAPI backend, PostgreSQL, and Docker Compose.

## System boundary

Florabase is a self-hosted modular monolith. A React browser application calls a versioned FastAPI
REST API, and the API is the only application component that reads or writes PostgreSQL.

```text
Browser → frontend nginx → /api/v1 → FastAPI → PostgreSQL
                    └────→ static React application
```

The host, HTTPS reverse proxy, DNS, TLS material, database backups, and host hardening remain operator
responsibilities.

## Responsibilities

- The backend owns validation, authentication and authorization, business rules, transactions,
  OpenAPI, and structured logs.
- The frontend owns accessible interactions and explicit loading, empty, success, and failure states.
  It uses relative API URLs and never connects to PostgreSQL. Workspaces and propagation wizards
  load on navigation through React lazy/Suspense; optional maps and Labels/QR remain lazy. Failed
  workspace downloads retain the authenticated shell with a reload action. Public static assets
  and JSON API responses use nginx compression; `/api/v1/auth/` (CSRF token, credentials) and media
  responses are sent uncompressed.
  See [PERF-001 measurements](../performance/PERF-001.md).
  LABEL-001's temporary browser composer derives SeedLot, Plant, and PlantGroup labels from existing
  protected APIs, generates SVG QRs locally, and prints through CSS physical units. Lookup uses the
  application's existing hash detail routes and configured canonical origin; no public endpoint,
  new URL setting, persistence, worker, external image request, or PDF service is added. See
  [labels.md](../features/collection/labels.md).
- PostgreSQL is the source of truth for accounts, sessions, reference data, collection data,
  constraints, timestamps, and migration state.
- The production frontend nginx serves built assets and proxies `/api/`; it is not the public TLS
  boundary.

## Runtime and configuration

The release `compose.yaml` is the only installation: image-only, PostgreSQL and FastAPI internal,
the frontend alone publishes a port, services have health checks, and application containers run
non-root. `compose.dev.yaml` is the standalone development stack with bind-mounted source, hot reload
and loopback-only ports. Every other workflow stack (the source-built production targets, review,
UAT, quality, preview, sourcing, performance and the isolated tmpfs PostgreSQL integration project)
is derived from it at run time by `scripts/compose_stacks.py` (ADR 0008, WF-09).

Backend settings are centralized in `florabase.core.config`. Production requires an exact HTTPS
canonical origin, secure cookies, and empty CORS configuration for the same-origin application.
The authenticated session returns that configured canonical origin to UI features that need to
construct stable public links; request Host and forwarded headers do not select it.
Development explicitly uses `http://localhost:5173` and a loopback-only cookie mode. See
[deployment.md](../operate/deployment.md).

## Persistence and migrations

PostgreSQL uses `postgres_data`; guarded local attachments use the separate `attachment_data` named
volume mounted only by the backend at `/var/lib/florabase/attachments`. The image prepares that
mount point for the existing non-root UID/GID 10001 runtime account. Server-generated storage keys
remain beneath one centrally configured trusted root, and neither uploaded filenames nor URL values
select filesystem paths. Nginx does not mount or expose the volume. Container layers hold no durable
state. See [ADR 0006](../decisions/0006-local-attachment-storage.md).

Alembic is the only schema-change path, and migrations run explicitly rather than at application
startup. Application-generated UUIDv7 identifiers and UTC timestamps follow
[ADR 0004](../decisions/0004-identifier-strategy.md).

Each HTTP request owns one SQLAlchemy Session from `get_database_session`, always declared as
`Depends(get_database_session, scope="function")` with FastAPI's default dependency caching.
Function scope commits after the endpoint and response serialization but before the response is
sent, so a 2xx is never observable before its transaction commits and a commit failure becomes an
error response; exceptions roll back. Endpoints may still commit explicitly when they need an
intermediate durable step (login throttling, Harvest aggregates, media/attachment storage phases);
the final dependency commit then covers only remaining work (TX-001).

At most `MAX_REQUEST_SESSIONS` requests own a Session at once; the others wait on the event loop,
without a worker thread or a connection. Authentication and the endpoint are separate worker-thread
steps and the connection is kept between them, so without this limit a burst (about 50 simultaneous
requests) left every worker thread waiting for a connection and every connection waiting for a
thread, and requests failed with 500 after the 30-second pool timeout. The limit stays below the
pool size, so exports, the online enrichment worker, the automatic About round, reference jobs and the short
second connection that records an API token's last use never wait for the requests that queue.

Session lifetime rules for future endpoints:

- Shared transaction identity depends on every Session node in a route's resolved dependency tree,
  including application- and router-level dependencies and nested authentication/CSRF dependencies,
  being function-scoped and cached. FastAPI's dependency cache key includes the scope, and an
  uncached node is solved again, so `use_cache=False` silently opens a second, independently
  committed Session. A route-tree test in `tests/test_infrastructure.py` rejects it; keep it passing
  rather than special-casing a route. FastAPI itself refuses request scope when the route is created.
- The Session is closed before the response is sent. Response bodies, streaming responses and
  their iterators must be fully built from already-loaded data and must not read the request Session
  (or lazy-load ORM attributes) after dependency teardown.
- Background tasks and any work that outlives the request must open, commit and close their own
  Session; they must not receive or capture the request's Session or its ORM instances.

## API and generated types

All application routes are under `/api/v1`. The backend generates committed `backend/openapi.json`;
`openapi-typescript` generates committed `frontend/src/api/schema.d.ts`. `make api-generate` refreshes
both and `make api-check` detects drift.

## Implemented domain modules

The application currently persists and exposes BotanicalIdentity, BotanicalProfile, structured
BotanicalProfile native ranges, external botanical reference links, Supplier, Location,
GeographicPlace, ProvenanceSite, SeedLot, Sowing, Plant, PlantGroup, Event, and typed authoritative
operation receipts. Direct foreign keys express the supported workflow lineage: SeedLot to Sowing
to Plant/PlantGroup, PlantGroup extraction to Plant, and Plant/PlantGroup production of a
collection-produced SeedLot. Events record Plant and PlantGroup history without making the system
event-sourced; operation receipts support the deliberately bounded reintegration and propagation
reversals. Shared MediaAsset stores reusable local/external media; RecordMediaLink uses the existing
six concrete collection-target foreign keys for caption/order. Collection primary and identity cover
remain distinct references. Guarded binary storage, shared thumbnails, retained unlinked assets and
reference-aware deletion are described in [the media contract](../features/explore/media-library.md). This remains a
bounded capability, without a generic graph, polymorphic collection item or generic event framework.
The [lineage integrity audit](lineage-integrity.md) documents the concrete edge contract, isolated
reference relationships, guarded corrections and retained compensated results. Revision 0030 adds
acyclic lineage-write enforcement and insertion-time receipt-reference correlation without changing
the domain relationships. Lineage queries use one recursive walk plus at most four summary batches.

Location usage uses one batched PostgreSQL query for direct and descendant-inclusive counts across
SeedLot, Sowing, Plant, PlantGroup and managed Harvest material. A recursive CTE derives distinct `(ancestor, descendant)` pairs,
including each Location itself. Recursive `UNION` deduplicates pairs and terminates even with malformed
cycles; the existing hierarchy guards and fail-closed path validation remain authoritative. Each
record table is grouped by its canonical current `location_id` before joining containment pairs,
avoiding row multiplication across record types. Conditional sums produce direct counts; full sums
produce inclusive counts with identical lifecycle rules. Only count rows reach application memory.
There are no persisted counters or synchronization jobs; HARVEST-002 adds only its current storage FK index.

A Location directory request uses two domain queries regardless of tree size: one Location read for
hierarchy/display paths and one batched aggregate for all Locations/types. Authentication/session
queries are separate. Individual Location reads use the same batched strategy plus the existing
single-record lookup. No Location row issues its own recursive or record-table query. Existing indexes
on `locations.parent_id` and canonical `location_id` columns remain available; planner evidence
and bounded integration query-count checks are recorded in
[location-descendant-aggregation.md](../features/collection/location-descendant-aggregation.md).

Later capabilities each have their own router in `backend/src/florabase/api/router.py` and their own
contract: purchase [Orders](../features/sourcing/orders.md), [Schedule](../features/activity/schedule.md), [Saved Views](../features/tools/saved-views.md),
[bulk operations](../features/collection/bulk-operations.md), the classification [Taxonomy tree](../features/explore/collection-taxonomy.md),
[Explore native ranges](../features/explore/native-ranges-explore.md), [Cuttings](../features/collection/cuttings.md) and CSV
[Import/Export](../features/tools/import-export.md). Accepted-name correction and synonyms
([ADR 0007](../decisions/0007-accepted-name-reconciliation.md)) are served by the BotanicalIdentity
router. Plant height [Measurements](../features/activity/measurements.md) are Events and use the Events routers.

See [domain-model.md](domain-model.md) for semantics and current limitations.

## Authentication and observability

FastAPI owns local accounts and opaque PostgreSQL-backed sessions. Production uses a Secure,
HttpOnly, SameSite=Strict cookie; state changes additionally require exact-Origin and session-bound
CSRF validation. Reverse-proxy headers never assert identity. See
[ADR 0005](../decisions/0005-authentication-and-sessions.md) and [security.md](../operate/security.md).

Application logs go to stdout. Production defaults to JSON. At container start,
`release_schema wait-db` prints a plain-ASCII startup banner (version, image revision, scheme and
authority of `FLORABASE_CANONICAL_ORIGIN`, environment, log format, and project URL; never secrets)
directly to stdout before connecting to PostgreSQL. `/api/v1/health` is liveness and is what the
backend image `HEALTHCHECK` probes (the `release_schema serve` guard already proves database
connectivity and exact schema head before `uvicorn` listens); `/api/v1/ready` executes a database
readiness check for operators and `make health`, which reaches both through the frontend proxy.
Loopback 2xx `GET` probes to `/api/v1/health` and `/api/v1/ready` are filtered from
`uvicorn.access`; probes from other hosts and non-2xx responses stay logged.

## Deliberately deferred

Supplier media, saved views, bulk operations, [PWA installability](../operate/pwa.md) and operator-reviewed
accepted-name reconciliation are delivered. Richer Event payloads, analytical dashboards,
multi-user collaboration, provider-backed profile enrichment, and additional external integrations
remain backlog items. Their storage and service infrastructure will be designed only when a
concrete feature requires it.

ATTACHMENT-005 external snapshots remain external-reference assets. Explicit copy endpoints perform
bounded SSRF-protected fetches with validated socket destinations and hostname-verified TLS, then use
the ordinary Attachment store and shared thumbnails. Reads never fetch remotely; snapshot pointer
swaps and retryable pending cleanup serialize under the asset lock. See [media library](../features/explore/media-library.md).

HARVEST-001 adds the `harvests` capability as an atomic historical aggregate. Concrete source FKs,
ordered material lines and a unique owned Event relationship are protected by checks and deferred
PostgreSQL integrity triggers. No event replay or source-state mutation is involved. Harvest extends
shared record-media/primary infrastructure and batched presentation projections, deriving identity
through its source. Revision 0029 preserves ordinary Events/media and guards populated downgrade.
See [structured Harvests](../features/collection/harvests.md) for correction, deletion, precision and future inventory scope.

HARVEST-002 extends only the Harvest capability with one optional current inventory per item and
typed disposition facts. Current writes serialize on Harvest → inventory → storage Location, refreshing
locked ORM state. Source context uses a restrictive composite item/Harvest/material FK. Disposition
and current balance commit atomically; history is not replayed and ordinary history CRUD is absent.
Directory reads join inventory/item and use a correlated history-existence flag, one batched Harvest
projection and one Location hierarchy read. They never fetch dispositions per directory row. History
loads only in requested detail. Location adds a grouped inventory arm to its existing single recursive
aggregation. Revision 0031 creates no inventory and guards populated downgrade. Inventory adds no
lineage edge, Event effect or media target. See [inventory contract](../features/collection/harvest-inventory.md).

ENRICHMENT-001 keeps the optional pinned WCVP SQLite index outside canonical PostgreSQL state and
application startup. Only an explicit standalone provisioning command accesses the fixed official
archive. Authenticated APIs read bounded local source data; reviewed Apply atomically writes the
existing profile-range relation and immutable source evidence. Missing source data cannot affect
app health or operator-authored knowledge. See [the contract](../features/explore/native-range-enrichment.md).

## Local workflow ownership and verification

CI-003 owns both environment orchestration and its Docker resource lifecycle. Disposable integration,
migration, verification-build and smoke projects register positive ownership before creation and
verify retirement; worktree-scoped Quality remains reusable until explicit cleanup or proven finish.
Persistent operator environments retain their existing independent ownership/state contracts.
The repository-owned impact map selects bounded local regression suites or escalates full for high
risk/unknown paths. Exact-tree receipts additionally prove the selected completed gate; protected
remote PR quality/integration/build stay exhaustive. Shared builder cache and ambiguous images remain
reported, without global cleanup. See [the workflow contract](../develop/development-workflow.md).
