# Backup and restore

> Summary: Paired PostgreSQL and attachment-volume backup, verification, and destructive restore procedures.

This page covers the source-build installation (`make backup`/`make restore`). A release
installation uses the [paired backup and isolated restore](installation.md#paired-backup) of the
installation guide (run over SSH in the folder holding the stack's `compose.yaml`), and its
`compose.yaml` also writes a verified dump before every schema upgrade when the database revision
changes ([ADR 0008](../decisions/0008-self-initializing-single-compose.md); image-only updates at the
same Alembic head write none, so the paired backup remains the required recovery point).

The **Export all data** ZIP in Tools → Import / Export
([DATA-EXPORT-001](../features/tools/import-export.md#full-data-export-data-export-001)) is a
readable copy of your records for spreadsheets or other tools, **not a backup**: it cannot be
restored or imported back. Use the procedures below for recovery.

## Coordinated database and attachment backup

With the stack running:

```bash
make backup
```

The command stops the backend to quiesce application writes, verifies every managed attachment's
stored size and SHA-256 against PostgreSQL metadata, then creates two same-timestamp artifacts under
ignored `backups/`:

- `florabase-<timestamp>.dump` — a validated custom-format PostgreSQL dump;
- `florabase-<timestamp>.attachments.tar` — the validated contents of the backend-only attachment
  volume.

The backend restarts after successful backup or ordinary backup failure. The command refuses to
overwrite either artifact and removes an incomplete pair. Protect both as sensitive data and copy
both off-host according to the desired recovery point objective. The pair is application-consistent
because writes are stopped, but it is not an atomic PostgreSQL/filesystem snapshot; direct writes to
the database or Docker volume are unsupported and outside this guarantee.

Validate a dump without restoring it:

```bash
python3 ./scripts/workflow_environment.py prod compose -- exec -T db pg_restore --list < backups/example.dump >/dev/null
```

Validate the paired attachment archive without extracting it:

```bash
python3 ./scripts/workflow_environment.py prod compose -- run --rm --no-deps -T backend \
  python scripts/attachment_artifacts.py validate-archive \
  < backups/example.attachments.tar
```

The validator accepts only the server-owned `objects/<shard>/<opaque-key>` layout and rejects
absolute paths, traversal, links, devices, duplicate members, and unrelated files.

## Backup during a source-build upgrade

The routine `make backup` restarts the backend, even if you stopped it before invoking the target.
For the final upgrade backup, use the following procedure instead. Start from the running version's
checkout after completing the [upgrade quiescence steps](deployment.md#safe-upgrade). Confirm that
frontend and backend are stopped, all other writers are disabled, and PostgreSQL is running.

This uses the same artifact and validation commands as `make backup`. The one-shot backend
containers verify or read files without launching the API. Run the block from the deployment
checkout in Bash.

```bash
(
  set -e
  umask 077
  prod() { python3 ./scripts/workflow_environment.py prod compose -- "$@"; }

  mkdir -p backups
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  backup_dir=$(mktemp -d "backups/pre-upgrade-$stamp.XXXXXX")
  dump="$backup_dir/florabase-$stamp.dump"
  media="$backup_dir/florabase-$stamp.attachments.tar"

  prod run --rm --no-deps -T backend python scripts/attachment_artifacts.py verify
  prod exec -T db sh -c \
    'pg_dump --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --format=custom --no-owner --no-privileges' \
    > "$dump"
  prod run --rm --no-deps -T backend python scripts/attachment_artifacts.py archive > "$media"

  test -s "$dump"
  test -s "$media"
  prod exec -T db pg_restore --list < "$dump" > /dev/null
  prod run --rm --no-deps -T backend \
    python scripts/attachment_artifacts.py validate-archive < "$media"
  printf 'Validated backup pair in %s\n' "$backup_dir"
)
```

Continue the upgrade only after the block succeeds, prints the validated pair's directory and you
have copied the pair off-host. A failed or interrupted attempt can leave partial files in its new
directory. Discard that attempt as a recovery set, keep writers stopped and diagnose before retrying.

## Destructive restore

Restore replaces the configured database and attachment content, and keeps the current data until the
new data is complete:

1. It validates both artifacts and checks the exact database confirmation.
2. It loads the dump into a second database beside the current one, in one transaction, while the
   application keeps running. A dump that does not load changes nothing.
3. It stops the backend and copies the current database and photos to
   `backups/before-restore-<timestamp>/`. That folder holds an ordinary matched pair, so `make restore`
   can bring it back.
4. It exchanges the two databases, replaces the attachment files and verifies active stored sizes and
   SHA-256 digests.
5. It removes the replaced database and starts the backend.

If a step fails, restore puts the previous database and photos back, and starts the backend again if it
was running. Ctrl-C does the same until step 4, which cannot be interrupted. During the restore PostgreSQL holds both databases, so allow free space
for a second copy of the database and for the safety copy. Delete the `before-restore-` folder when you no
longer need it: it is as sensitive as any backup.

Substitute the paths to your actual pair in the example:

```bash
make restore \
  FILE=backups/florabase-20261108T120000Z.dump \
  ATTACHMENTS_FILE=backups/florabase-20261108T120000Z.attachments.tar \
  CONFIRM_REPLACE=yes \
  CONFIRM_DATABASE=florabase
```

`CONFIRM_DATABASE` must exactly match `POSTGRES_DB` inside the running database container; the restore script checks it before changing anything. Confirm the target `.env` first. Test restore procedures against an isolated disposable stack before relying on them in production.

The safety copy does not check digests, so a collection with a damaged photo can still be copied. If the
current data cannot be copied at all, for example because the database is missing, restore stops
and changes nothing. Add `SAFETY_COPY=no` only when you accept losing the current data: a failure after
the photos were replaced then cannot be undone. When restore cannot put the previous data back, it leaves
the backend stopped and names the databases and the safety copy to recover from; delete none of them
before you have checked the data.

After success, bring up the frontend if it was stopped and run `make health` before reopening
traffic. For upgrade recovery, follow the [source-build guide](deployment.md#safe-upgrade) to
select the compatible backend image before running restore.

Never mix artifacts from different timestamps: restore rejects names that do not match the
`florabase-<timestamp>.dump` and `florabase-<timestamp>.attachments.tar` pair. An attachment row in
`pending_delete` may validly have a file or may already have no file; it remains inaccessible and the
next authenticated DELETE finishes its deterministic cleanup. Active metadata with missing,
size-mismatched, or digest-mismatched content fails verification, and restore puts the previous data back.

## Isolated restore drill

This existing example validates only the database portion. It does **not** prove complete collection
recovery. The [beta runtime acceptance contract](../archive/BETA-FOUNDATION-001/beta-foundation-001.md) requires a separate isolated
restore of both DB and original media, digest/relationship checks and authenticated application use;
the [image-only beta smoke](../archive/BETA-RUNTIME-001/beta-runtime-001.md#disposable-verification) exercises that separate runtime.

The following smoke test uses a network-isolated, tmpfs-backed PostgreSQL container. It does not connect to or replace the Compose database. Set `dump_file` to the custom-format dump being tested:

```bash
dump_file=backups/example.dump
restore_container=florabase-restore-smoke

test -f "$dump_file"
test -z "$(docker ps --all --quiet --filter name="^/${restore_container}$")"
docker run --detach \
  --name "$restore_container" \
  --network none \
  --tmpfs /var/lib/postgresql:rw \
  --env POSTGRES_DB=restore_smoke \
  --env POSTGRES_USER=restore_smoke \
  --env POSTGRES_PASSWORD=<restore-smoke-only> \
  postgres:18.7-alpine3.24
trap 'docker rm --force "$restore_container" >/dev/null 2>&1 || true' EXIT

for attempt in $(seq 1 30); do
  docker exec "$restore_container" \
    pg_isready --username restore_smoke --dbname restore_smoke && break
  test "$attempt" -lt 30
  sleep 1
done

docker exec --interactive "$restore_container" \
  pg_restore --username restore_smoke --dbname restore_smoke \
  --no-owner --no-privileges < "$dump_file"
docker exec "$restore_container" \
  psql --username restore_smoke --dbname restore_smoke --tuples-only --no-align \
  --command "SELECT version_num FROM alembic_version; SELECT key, value FROM app_metadata ORDER BY key;"
python3 ./scripts/workflow_environment.py prod compose -- exec -T db sh -c \
  'psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --tuples-only --no-align --command "SELECT version_num FROM alembic_version; SELECT key, value FROM app_metadata ORDER BY key;"'
docker logs "$restore_container"

docker rm --force "$restore_container"
trap - EXIT
```

Compare the isolated and source query output. The Alembic revision and infrastructure metadata must match. The final removal is safe because the drill container is explicitly named, has no network, and stores its database only in tmpfs.

## Complete recovery set

From `ATTACHMENT-002` onward a PostgreSQL dump alone is not a complete Florabase backup. Coordinate
and protect:

- the matching PostgreSQL custom-format dump and attachment-volume tar archive;
- deployment configuration and secrets stored in an appropriate secrets backup;
- the exact application image/source version and migration revision.

The attachment archive intentionally excludes transient upload/restore files. A crash in the narrow
window after permanent-file rename but before metadata commit can leave an unreferenced object; the
archive retains such objects rather than silently deleting data. Automated orphan reconciliation is
not part of ATTACHMENT-002.

Encryption, retention, off-site copies, restore drills, and access control are operator responsibilities.

## Shared media upgrade

Before `20261001_0027`, take the existing coordinated database/original-file backup. Upgrade
preserves original keys and moves only metadata. Gallery assets, record links and cover references
are part of the database dump. Private `.thumbnails` derivatives are excluded from the original
archive and regenerate after restore; they are not irreplaceable data. Populated schema downgrade
is intentionally blocked: restore the paired pre-upgrade artifacts to return to exclusive ownership.
Unlinked Gallery assets are retained originals and must remain in complete backups. No orphan purge
or automatic cleanup is part of this feature.

Persistent external copies (0028) are application originals in the same `objects/` archive as uploads.
The database records their canonical URL, fetched-at metadata and Attachment reference. Include them
in every coordinated backup and restore; only their `.thumbnails` derivatives are expendable. Never
refetch external URLs as part of migration or restore. Pending explicit copy cleanup is preserved in
the database and may be retried through the original action after recovery.
