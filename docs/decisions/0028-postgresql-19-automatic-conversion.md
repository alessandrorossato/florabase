# ADR 0028: PostgreSQL 19 with automatic 18-to-19 conversion

> Summary: Amends ADR 0009 and ADR 0010 to allow `florabase-postgres:latest` to move to PostgreSQL 19 with automatic, non-destructive dump-and-restore conversion inside the `db` container while keeping `compose.yaml` unchanged.

## Status

Accepted — 2026-12-25. Amends [ADR 0009](0009-minimal-production-compose.md) and [ADR 0010](0010-deployable-latest-compose.md) (rule 2).

## Context

Florabase ships a minimal three-service `compose.yaml` that tracks `:latest` tags so self-hosters update by pulling new images and restarting. Under [ADR 0010](0010-deployable-latest-compose.md) rule 2, `florabase-postgres:latest` was forbidden from crossing a PostgreSQL major version.

Moving to PostgreSQL 19.0 without breaking `:latest` users requires either a manual host-side migration procedure or an automatic, safe conversion inside `db`. A manual procedure breaks the single-pull update contract; an unsafe automatic upgrade could corrupt or hide an existing collection.

## Decision

1. **Automatic dump-and-restore conversion inside `db`:**
   - The `florabase-postgres` 19 image (`postgres:19.0-alpine3.25` base) embeds the PostgreSQL 18.7 server binaries (`postgres`, `pg_ctl`, `pg_controldata`, and shared libraries without `bitcode`, `pgxs`, or `llvmjit*`) from the matching Alpine 3.25 image under `/opt/postgresql-18/`.
   - `compose.yaml` keeps its three services (`db`, `backend`, `frontend`) and requires no operator edits.
   - When `db` starts with an existing `state/installation.env` marker for PostgreSQL 18, `florabase-postgres-upgrade-18-to-19` verifies the PG 18 cluster's system identifier, checks free space (at least `1.5x` the PG 18 folder), starts temporary PG 18 read-only on a private Unix socket, verifies `alembic_version` against the tracked accepted-revisions list before converting, dumps `florabase` with PG 19 `pg_dump --format=custom`, verifies the dump with `pg_restore --list`, counts rows on all tables, initializes a new PG 19 cluster in `postgres/19/docker.partial`, restores with `--single-transaction --exit-on-error`, runs `ANALYZE`, compares all table row counts and `alembic_version`, records `florabase.converted_from = '18:<old_system_id>'`, runs `initdb --sync-only`, atomically renames `19/docker.partial` to `19/docker`, finalizes the verified dump in `postgres/upgrade-18-to-19/`, and writes `completed.env` atomically.
   - The PostgreSQL 18 folder (`postgres/18/docker`) is **never modified by user transactions and never deleted**. Any earlier or unrecorded `19/docker` folder (including when PG 18 was used again, detected via checkpoint location or non-`shut down` cluster state) is preserved under `19/docker.superseded-<UTC>`.
2. **Backend marker transition:**
   - `release_schema.deploy` accepts an 18 marker on a 19 cluster **only** when `current_setting('florabase.converted_from', true)` equals `18:<marker_system_id>`.
   - After schema checks pass, it copies the old marker to `state/installation.env.pg18` and atomically replaces `state/installation.env` with the PG 19 marker (preserving `FLORABASE_INSTALLATION_ID`). Every other mismatch remains refused.
3. **Minimum prerequisite release:**
   - Installations older than `v0.1.0-beta.17` must install `v0.1.0-beta.17` first. The conversion script checks `alembic_version` before converting and refuses with the required release name if the revision is not accepted.
4. **Release gate and `:latest` major-crossing rule (amends ADR 0010 rule 2):**
   - `florabase-postgres:latest` may cross a PostgreSQL major version **only** when the candidate image carries the previous major's converter programs (recorded in `release/inputs.json` and image labels) **and** the automated conversion smoke test from the published `v0.1.0-beta.17` images passes in `SCAN/SMOKE` (shared by rehearsal and protected publication).
   - The PG 18.7 converter binaries stay in the image for all of 1.x so late updaters can convert, and must follow upstream 18.x security releases.
   - Beta.18, `1.0.0-rc.1`, and `1.0` ship on PostgreSQL 19.0; 19.1+ arrives later as a routine minor update.
5. **Health check start period (amends ADR 0009):**
   - `postgres/Dockerfile` raises `HEALTHCHECK --start-period` to `15m` so large or slow-disk conversions finish before Docker marks `db` unhealthy.

## Consequences

- Existing beta.17 users pull the new images and restart without manual commands; their PG 18 folder and verified dump remain on disk for rollback or later manual removal.
- The derived PostgreSQL image grows by ~21 MB for `/opt/postgresql-18/`, and its Trivy-invisible converter binaries are tracked in `release/inputs.json` and `docs/security/beta-distribution-001/postgresql-image.md`.
- Local `DEV` volumes use the official `postgres:19.0-alpine3.25` image directly (without a production marker); `make dev-up` detects PG 18-only DEV volumes and directs the operator to `make dev-postgres-upgrade`.
