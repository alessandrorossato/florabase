# PostgreSQL 18 to 19 upgrade design (post-1.0)

> Design note for moving existing Florabase installations (including NAS deployments) from
> PostgreSQL 18 to PostgreSQL 19 without data loss. Document only; no runtime change is made here.

## Why PostgreSQL 19 is deferred until after 1.0

PostgreSQL 19 changes the on-disk cluster format. Florabase's database entrypoint
(`postgres/florabase-postgres-entrypoint.sh`) intentionally refuses to start when
`data/state/installation.env` records `FLORABASE_PG_MAJOR=18` and the image carries `PG_MAJOR=19`
(`the installation uses PostgreSQL 18, this image 19`). In addition, `backend/Dockerfile` pins
`postgresql18-client`, and `pg_dump` 18 refuses to dump a PostgreSQL 19 server, which would break
the automatic pre-upgrade backup in `florabase-start` (`backend/src/florabase/db/release_schema.py`).
PostgreSQL 18 remains supported through 2030, so deferring 19 until after 1.0 carries no risk.

## Current installation layout and guards

A production installation (`compose.yaml`, ADR 0008 / ADR 0009) mounts two separate host folders:

- `DATA` (`/var/lib/postgresql` in `db`, `/var/lib/florabase/data` in `backend`):
  - `postgres/18/docker/` (owned `70:70`, mode `0700`) — PostgreSQL 18 cluster (`PGDATA`)
  - `media/` (owned `10001:10001`, mode `0700`) — stored photos and attachments (untouched by a PG upgrade)
  - `state/installation.env` (in `state/`, owned `10001:10001`, mode `0755`) — records
    `FLORABASE_INSTALLATION_ID`, `FLORABASE_PG_MAJOR=18`, and `FLORABASE_PG_SYSTEM_ID=<64-bit id>`
- `BACKUP` (`/var/lib/florabase/backup` in `backend`):
  - `pre-upgrade/` (owned `10001:10001`, mode `0700`) — automatic `pg_dump --format=custom` backups
    taken by `release_schema.py` before any Alembic schema upgrade.

Both `florabase-postgres-entrypoint.sh` (at container start) and `release_schema.py deploy` verify
that `FLORABASE_PG_MAJOR` and `FLORABASE_PG_SYSTEM_ID` match the running cluster before serving or
migrating.

## Options compared: dump/restore vs. `pg_upgrade`

| Criterion | Logical dump and restore (`pg_dump` / `pg_restore`) | Binary `pg_upgrade` (`--link` or copy) |
| --- | --- | --- |
| **Container / image footprint** | No extra server binaries. Uses existing `florabase-postgres` 18 and 19 images (or `pg_dump` 19 against PG 18). | Requires an image containing **both** PostgreSQL 18 and 19 server binaries and matching Alpine/musl libraries, or a third-party multi-version image. |
| **NAS compatibility** | Works on any NAS filesystem (ext4, Btrfs, ZFS, SMB/NFS-backed local volumes) and with non-root `70:70` ownership. | `--link` requires same filesystem and hardlink support; copy mode still doubles disk usage and is sensitive to locale/collation mismatches across Alpine releases. |
| **Downtime for Florabase size** | Seconds to ~1 minute for a personal/botanical collection (typically <100 MB; media lives in `data/media/`, not in PostgreSQL). | Seconds, but only meaningfully faster for multi-tens-of-GB databases. |
| **Data & index health** | Rebuilds every table and index cleanly under PG 19 (avoids musl/glibc collation drift). | Preserves existing heap/index files; still requires `REINDEX` if Alpine collation changed. |
| **Pre-upgrade safety artifact** | The custom-format dump in `BACKUP` *is* a verified, portable backup before PG 19 is touched. | Does not produce a logical backup; a separate `pg_dump` is still needed before upgrading. |
| **Rollback** | Trivial: `data/postgres/18/docker` is never modified; revert `compose.yaml` + marker and start PG 18. | With `--link`, rollback is impossible once PG 19 starts; copy mode matches dump/restore disk cost without giving a portable dump. |

## Recommendation: logical dump and restore

Use **logical dump and restore** with a dedicated, explicit upgrade release (or helper command) and
keep `data/postgres/18/docker` untouched until the operator verifies the upgraded PG 19 instance.

### Client version in the backend image

`pg_dump` follows PostgreSQL's forward-compatibility rule: **a newer `pg_dump` can dump an older
server, but an older `pg_dump` refuses a newer server.**

- In the release that introduces PostgreSQL 19, update `backend/Dockerfile` from
  `postgresql18-client` to `postgresql19-client` in the same release.
- Never ship a PostgreSQL 19 `db` image while `backend` still ships `postgresql18-client`; doing so
  would break `release_schema.py`'s automatic pre-upgrade `pg_dump` on every subsequent schema
  migration.
- Avoid combining a PostgreSQL major upgrade with an Alembic schema migration in the same step:
  upgrade the database engine at a fixed Alembic head so `release_schema.py`'s pre-upgrade backup
  is not triggered concurrently, and let the operator take the PG 18 dump cleanly first.

### Step-by-step upgrade procedure (host / NAS)

1. **Preflight & disk space:** Confirm free space on `BACKUP` (at least 1× compressed dump, ~20–40%
   of `data/postgres/18/docker`) and on `DATA` (at least 1.5× the current `data/postgres/18/docker`
   size so `postgres/18/docker` and `postgres/19/docker` can coexist). `data/media/` is not copied.
2. **Stop writes (`backend` and `frontend`), keep `db` (PG 18) running:** Ensures a consistent dump
   with no concurrent writes.
3. **Create and verify the PG 18 backup:** Run `pg_dump --format=custom` into
   `BACKUP/pre-upgrade/florabase-pg18-to-pg19-<timestamp>.dump`, then verify the archive with
   `pg_restore --list` (same verification `release_schema.py` uses). Stop `db` (PG 18).
4. **Initialize `data/postgres/19/docker` and restore:** Start a one-shot PG 19 container pointing
   at `PGDATA=/var/lib/postgresql/postgres/19/docker` (leaving `postgres/18/docker` untouched),
   restore with `pg_restore --single-transaction --no-owner --no-privileges --exit-on-error`, and
   run `ANALYZE`.
5. **Update the installation marker atomically:** Read the new cluster's `system_identifier` from
   `pg_controldata /var/lib/postgresql/postgres/19/docker` (or `SELECT system_identifier FROM
   pg_control_system()`). Preserve the existing `FLORABASE_INSTALLATION_ID`, copy the old marker to
   `data/state/installation.env.pg18.bak`, and atomically replace `data/state/installation.env`
   (write temp + `fsync` + rename) with `FLORABASE_PG_MAJOR=19` and the new
   `FLORABASE_PG_SYSTEM_ID`.
6. **Start the PG 19 stack (`db`, `backend`, `frontend`):** `florabase-postgres-entrypoint.sh`
   verifies `FLORABASE_PG_MAJOR=19` and the new `FLORABASE_PG_SYSTEM_ID`; `release_schema.py`
   verifies exact Alembic head and cluster identity and starts Uvicorn.
7. **Post-upgrade cleanup:** After verifying the application, the operator may remove
   `data/postgres/18/docker` and `data/state/installation.env.pg18.bak` to reclaim disk space.

### Failure half-way and rollback

- **Failure during dump (step 3):** Nothing on `DATA` has changed. Restart the existing PG 18 stack.
- **Failure during PG 19 init or `pg_restore` (step 4):** Because `--single-transaction` is used
  and `data/state/installation.env` still points to `FLORABASE_PG_MAJOR=18`, `postgres/18/docker`
  is untouched. Remove `data/postgres/19/docker` and restart the PG 18 stack.
- **Failure after marker swap (step 5–6):** Stop the PG 19 stack, move
  `data/state/installation.env.pg18.bak` back to `data/state/installation.env`, keep or remove
  `data/postgres/19/docker`, and start the previous PG 18 `compose.yaml`. No data written before
  step 2 is lost. (If `release_schema.py` wrote `state/upgrade-failed.env`, resolve the cause and
  remove it before redeploying.)

## Empirical evidence (2026-12-23, disposable containers)

Tested on isolated disposable containers (`postgres:18.6-alpine` and `postgres:19.0-alpine`) on an
ephemeral Docker network with no DEV or real data:

- **Servers:** `PostgreSQL 18.6 on x86_64-pc-linux-musl` → `PostgreSQL 19.0 on x86_64-pc-linux-musl`.
- **Migration & dump:** Ran `alembic upgrade head` on PG 18.6, dumped with `pg_dump --format=custom`
  (416 KiB archive), and restored cleanly into PG 19.0 using PG 19 `pg_restore --single-transaction
  --no-owner --no-privileges --exit-on-error` (exit 0; `alembic_version` matched).
- **Client mismatch confirmed:** Running `pg_dump` from `postgres:18.6-alpine` against the
  `postgres:19.0-alpine` server exited non-zero as expected.
- **Backend integration suite on restored PG 19.0:** `1,045 passed, 1 failed, 6 skipped` in 350.66 s.
  The sole failure was `tests/integration/test_database.py::test_postgresql_18_has_current_migrations`,
  which explicitly asserts `int(server_version) // 10000 == 18` (observed `190000 // 10000 == 19`).
  All 1,045 schema, migration, query, constraint, and API integration tests passed without changes.
