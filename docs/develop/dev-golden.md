# Persistent Showcase DEV

> Summary: Deterministic Showcase dataset initialization, verification, reset, and recovery for persistent DEV.

DEV at `http://localhost:5173` runs the primary `main` checkout. Its PostgreSQL and original media
volumes persist across app restarts and main updates. Persistent DEV uses the unified **Showcase**
collection (`DEMO-002` / `DEMO-004`) — the same realistic dataset that powers the public read-only
demo — so visual review on `main` exercises every collection, propagation, activity, and explore
surface with realistic species and relative dates. Ordinary CI and branch UAT continue to use the
synthetic Golden `smoke` dataset unless an operator explicitly selects `PROFILE=showcase`.

## First operator-authorized initialization

1. After integration, bring the primary checkout to clean, current `origin/main`. Run
   `make dev-status`. If DEV is behind the code, run `make dev-upgrade`, then run `make dev-up`
   to refresh both application containers. Start an empty installation the same way and create
   its private owner with `make dev-bootstrap-owner LOGIN=<login>` before loading the collection.
2. Run `make dev-golden-status` from primary main. Check that the source, project `florabase`,
   database revision, durable attachment volume and loopback frontend are the expected DEV
   resources. Resolve a reported pending operation before proceeding.
3. Choose the authorized operation. An empty, migrated DEV collection with its owner and only
   default properties (or only the verified conversion provenance described below) can use
   `make dev-golden-init CONFIRM_DEV_GOLDEN=initialize-florabase-dev`.
   An occupied DEV collection (including an earlier Golden `comprehensive` baseline) requires
   explicit replacement:
   `make dev-golden-reset CONFIRM_DEV_GOLDEN=replace-florabase-dev`.
   Pass optional `PHOTOS=/absolute/photo/pack` (downloaded once via `make showcase-photos`) and
   `GBIF_PACK=/absolute/gbif-grids.json` to load local copies of the credited Wikimedia photos and
   offline GBIF occurrence grids; without `PHOTOS=`, Showcase stores credited external image links.
   Schedule a brief DEV outage. The command creates the coordinated recovery pair, restores it
   in scratch, checks the originals against database metadata and verifies artifact checksums
   before replacing data.
4. Retain the reported backup ID and its directory. Run `make dev-golden-status` and
   `make dev-golden-verify`, then sign in with the existing DEV login and password. Promotion
   retains the enabled owner's login, display name and password hash, while preserving the
   seeded owner UUID for internal references, so sign in again after replacement. UAT's public
   fixture passwords are rejected for the promoted owner.

The commands use the workstation Docker socket and exact primary DEV resources, including
`florabase_postgres_data`, `florabase_attachment_data` and `florabase_internal`. They refuse
foreign source mounts, network and volume consumers, nonstandard PostgreSQL database properties,
role-level setting overrides, unexpected database-level settings, and incompatible code or
database revisions. The maintenance transaction holds the regular DEV lifecycle lock and one
shared heavy capacity slot (see [worktrees and agents](workflow/worktrees-and-agents.md)). It
stops the identified DEV services and starts the exact PostgreSQL image on the validated volume
without a network or published port. Keep direct Docker and PostgreSQL maintenance idle while
using these cooperative commands.

Golden recognizes a pristine DEV volume by its `19/docker` layout and absence of conversion
artifacts and settings. A retained `18` tree, upgrade directory, partial target or unexpected
volume entry prevents classification as pristine. DEV uses the official PostgreSQL image and has
no production installation marker.

For converted DEV, Golden checks the private `upgrade-18-to-19/completed.env` against the
running PG19 system identifier and the retained `18/docker` system identifier, clean shutdown
state and latest checkpoint. The source check uses the locally available PG18 image pinned in
`release/inputs.json` with a read-only volume and networking disabled. Keep that image available
alongside the retained source and dump. Golden requires the single all-roles setting
`florabase.converted_from = '18:<original system identifier>'` on `florabase`, effective in a
fresh connection. Replacement and restore reapply the recorded setting before restoring media.

The record names a private custom archive `florabase-pg18-<UTC stamp>.dump` or, on a filename
collision, `florabase-pg18-<UTC stamp>-<PG19 system identifier>.dump`. Golden checks the
timestamp, reads the table of contents and streams the archive through `pg_restore` without
applying it. It checks the archive date, database name, PG18 source, PG19 dump tool and Alembic
table data. The historical completion record contains no dump hash. These checks detect missing,
unreadable and inconsistent artifacts. A substituted archive with matching metadata can still
pass. Removing every trace of conversion can also leave a layout indistinguishable from pristine.

## Backup and recovery

Verified pre-change snapshots are kept under
`$(git rev-parse --git-common-dir)/info/florabase-dev-golden/<backup-id>/`. Keep `before.json` and
the entire `before/` directory together. The manifest binds the dump, original media archive,
Golden ledger and conversion provenance to the local cluster and storage identities. The backup
directory also contains `conversion.json` with either the verified `18:<system identifier>` origin
or `null` for a pristine cluster. These private files include the owner hash and session records.
Use private storage if copying them for retention. The backup covers the supported single-owner DEV
database and local attachment originals. Thumbnail derivatives regenerate from the originals.

Archived backups created before conversion provenance tracking remain restorable on pristine
clusters. On a converted cluster they are refused with guidance: keep the legacy backup, but create
a fresh DEV Golden backup from the current converted cluster before relying on archived restore.
Archived restores also refuse a recorded provenance that differs from the current cluster.

An interrupted operation leaves `pending.json` in the same parent directory. Keep the primary
checkout and DEV containers at that operation's source and revision. Use:

```bash
make dev-golden-reset RECOVER=1 CONFIRM_DEV_GOLDEN=recover-florabase-dev
```

Recovery rejects duplicate JSON keys, including nested keys. It checks the journal against
source, containers, storage, schema and the physical cluster. When a verified backup exists,
it checks `before.json`, the artifact hashes and conversion metadata against the journal.
Preflight can precede backup creation. Recovery at that point checks the preserved database
before restarting it. Startup after replacement requires a verified pair and a matching
effective setting on converted DEV.

During replacement the database may be absent or newly created without its setting. Recovery
checks the retained conversion evidence and restores the pre-change pair, reapplies provenance
and verifies the database, originals and ledger by capturing and loading another pair before
starting DEV. A legacy pending operation requires pristine provenance. If validation refuses,
retain the pending journal, backup directory and Docker diagnostics for investigation.

To return to a verified pair after a completed cutover, use the printed backup ID and the same
DEV cluster, volumes and schema. This takes another verified pair of the current DEV before
restoring the selected one. The archived backup's recorded conversion provenance must match the
current cluster. Archived restores retain the current private owner credentials and invalidate
sessions from the archive:

```bash
make dev-golden-reset RECOVER=1 BACKUP=<backup-id> CONFIRM_DEV_GOLDEN=recover-florabase-dev
```

## Verification and main updates

`make dev-golden-verify` compares a read-only capture of DEV against the Showcase ledger
(`profile=showcase`, `schema_revision`, `plan_sha256`, and logical `content_sha256`) in scratch.
Run it while the collection is idle, because an application edit between the database and media
reads can produce a transient inconsistency. Output distinguishes an exact baseline (`exit 0`),
modified content (`exit 3`), failed invariants (`exit 1`), and an unavailable or superseded
baseline (`exit 4`, such as a pre-Showcase DEV collection or an updated Showcase plan/schema).
Verification does not repair or reload DEV.

After synchronizing primary `main`, check `make dev-status` and use `make dev-upgrade` for pending
forward migrations, then `make dev-up`. Existing DEV collections remain usable after forward
migrations; run `make dev-golden-reset CONFIRM_DEV_GOLDEN=replace-florabase-dev` only when you
explicitly want to refresh DEV to the latest Showcase content.

## Showcase v2 coverage (`DEMO-004`)

| Measure | Value |
| --- | ---: |
| Botanical identities | 78 (42 original + 36 Wikimedia-licensed additions) |
| Locations / suppliers / orders / sites | 16 / 10 / 13 / 9 |
| Acquisitions / seed lots / sowings | 24 / 59 (51 direct + 8 harvest conversions) / 54 |
| Plants / plant groups / cutting lots / attempts | 80 / 28 / 40 / 43 |
| Crosses / harvests / identifications | 7 / 16 / 5 |
| Scheduled activities (incl. routines) / moves | 41 / 6 |
| Identity notes / saved views / measurement corrections | 8 / 8 / 2 |
| Credited Wikimedia Commons photos (CC/PD) | 131 (incl. 2 `hidden_from_gallery`) |
| Frozen Wikipedia species / taxon articles / summaries | 41 / 12 / 88 |

All botanical names are real; suppliers, orders, collectors, and cultivation histories are invented.
All 131 photo entries come from Wikimedia Commons under public domain, CC0, CC BY, or CC BY-SA
licences with full attribution in `scripts/fixtures/showcase/CREDITS.md`. Local WFO and WCVP
indexes remain separately managed via [DEV reference indexes](dev-references.md).

### Reviewed baseline at `20261110_0047`

Earlier DEV Golden installations (`DEV-GOLDEN-001`, superseded by `DEMO-004`) seeded the synthetic
Golden `comprehensive` profile (~4,000 records, 115 identities, canonical digest
`5f59cc7ff3829517a5957c9b0972957d17c6eb2825fc023ba0be455ae047dfd0`). Existing DEV collections still
holding that baseline report `baseline-unavailable` under `make dev-golden-verify` until replaced
with `make dev-golden-reset CONFIRM_DEV_GOLDEN=replace-florabase-dev`.
