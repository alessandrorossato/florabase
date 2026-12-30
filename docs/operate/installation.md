# Install Florabase

> Summary: Self-hosting Florabase with the single compose.yaml, folder setup, upgrades, HTTPS reverse proxy, backup and restore.

Florabase is installed with one directly usable `compose.yaml` file
([ADR 0008](../decisions/0008-self-initializing-single-compose.md),
[ADR 0009](../decisions/0009-minimal-production-compose.md),
[ADR 0010](../decisions/0010-deployable-latest-compose.md)). Take `compose.yaml` from the **latest
release tag** (`https://github.com/alessandrorossato/florabase/blob/<latest-tag>/compose.yaml` —
see [Florabase releases](https://github.com/alessandrorossato/florabase/releases)) rather than
`main`, because `main` may be ahead of the published `:latest` images. Create the data and backup
folders with their container owners once, edit the host folder paths, database password and
canonical origin in `compose.yaml`, and deploy in a Compose manager such as Dockhand or with
`docker compose up -d`. Building from source is for development only
([development](../develop/development.md)).

This guide applies from `v0.1.0-beta.8` (and upgrades `v0.1.0-beta.7` installations in place). Use
the documentation at the `v0.1.0-beta.6` tag for that release's manual procedure.
[Florabase releases](https://github.com/alessandrorossato/florabase/releases)

> **Before you start:** Run the one-time
> [folder setup block](#1-create-the-folders-and-set-owners-once) on the Docker host **before** the
> first deploy. If the folders or their owners are missing, `db` and `backend` refuse to start.

## What you install

`compose.yaml` references three `:latest` images (`ghcr.io/alessandrorossato/florabase-*`), each published
for linux/amd64 and linux/arm64; Docker picks the one for your host. It
defines three non-root services. No container runs as root:

| Service | Container | Role |
| --- | --- | --- |
| `db` | `florabase-db` (`70:70`) | PostgreSQL 19 (`florabase-postgres:latest`, currently `19.0-alpine3.25-florabase.4`). Refuses the `change-me` placeholder password, validates folder owners, modes, empty-folder rules, marker and cluster identity before PostgreSQL starts; pins session `timezone` to `UTC`. |
| `backend` | `florabase-backend` (`10001:10001`) | Runs `florabase-start`: refuses `change-me`, waits for `db`, runs the guarded deploy step (mount separation via `stat` and `/proc/self/mountinfo`, backup checks, advisory lock, init/keep/verified pre-upgrade dump and upgrade, atomic marker, one-time first owner), scrubs owner variables, then `exec`s the exact-head API server (`release_schema serve`). |
| `frontend` | `florabase-frontend` (`101:101`) | The web app and the only published port, bound to `127.0.0.1:8080`. |

Stopping or restarting services keeps all data. Docker restarts `db`, `backend` and `frontend`
after a host reboot; all image guards and the exact-head schema check still apply. Operators who
want `internal: true` database network isolation, read-only root filesystems and dropped
capabilities can layer the optional
[hardened Compose override](security.md#optional-container-hardening).

## Prerequisites

- A linux/amd64 or linux/arm64 Docker host with Engine 24+ and Compose 2.20+. Other architectures,
  32-bit ARM included, are not built. See [ARM hosts](#arm-hosts-linuxarm64) before you install on ARM.
- A Compose manager such as Dockhand or Synology Container Manager, or the Docker CLI on the host.
- Local storage for a data folder and a separate backup folder.
- A hostname dedicated to Florabase and an HTTPS reverse proxy on the Docker host with a
  certificate for it, or [Tailscale Serve](#tailscale-and-https). Florabase is served at the root
  of that origin, not under a subpath.
- Pull access to GHCR (`ghcr.io/alessandrorossato/florabase-*`) from the Docker host.
- Private storage, off the host, for backups and for the credentials needed to restore them.

### Platform availability and certification

Image availability and release certification are distinct (see [versioning and compatibility](versioning.md#what-1x-does-not-promise)):

| Platform / path | Images published | Verification level | Notes |
| --- | --- | --- | --- |
| `linux/amd64` with release `compose.yaml` | Yes (GHCR) | **Certified** | Official self-hosted installation path. |
| `linux/arm64` with release `compose.yaml` | Yes (GHCR) | **Built and smoke-tested in CI; not yet certified on a real host** | Same `compose.yaml`; treat ARM as new in the betas and keep off-host [paired backups](#paired-backup). See [ARM hosts](#arm-hosts-linuxarm64). |
| 32-bit ARM and other architectures | No | Not supported | Not built. |
| Building from source (`compose.dev.yaml`) | — | Development only | Not a supported production installation path. |

### Verify the release provenance (optional digest pinning)

Every published release attests its three OCI image indexes (`backend`, `frontend`, `postgresql`)
and `release-manifest.json` (which records the exact immutable `@sha256:...` digests and the
SHA-256 of `compose.yaml`). On an admin workstation with the GitHub CLI (`gh`), verify
`release-manifest.json` against the protected release workflow and the approved source SHA:

```bash
repo=alessandrorossato/florabase
gh attestation verify release-manifest.json --repo "$repo" \
  --signer-workflow "$repo/.github/workflows/beta-images.yml" \
  --source-ref refs/heads/main --source-digest '<approved-40-character-commit>' \
  --deny-self-hosted-runners
```

You can also verify any pulled image directly with `gh attestation verify oci://<image>@sha256:...`.
Operators who prefer digest pinning over `:latest` replace the three `image:` lines in
`compose.yaml` with the `reference` values from `release-manifest.json`.

## Quick start

### 1. Create the folders and set owners once

Create a data folder and a separate backup folder **inside** a storage volume, never at a volume
mountpoint itself. Even though short bind syntax lets Docker auto-create a missing host folder
(empty, root-owned), the in-image guards in `db` and `backend` refuse to start until these folders
and owners exist, so an empty database is never silently initialized on the wrong disk.

```bash
DATA=/volume1/docker/florabase/data
BACKUP=/volume1/docker/florabase/backup

mkdir -p "$DATA/postgres" "$DATA/media" "$DATA/state" "$BACKUP/pre-upgrade"
chmod a+rx "$DATA" && chmod a+x "$BACKUP"
chown 70:70 "$DATA/postgres" && chmod 0700 "$DATA/postgres"
chown 10001:10001 "$DATA/media" "$DATA/state" "$BACKUP/pre-upgrade"
chmod 0700 "$DATA/media" "$BACKUP/pre-upgrade" && chmod 0755 "$DATA/state"
```

This matches the `v0.1.0-beta.7` layout exactly. If any folder is missing or has the wrong owner
or mode, `db` or `backend` refuses to start and prints a message pointing back to this block.

### 2. Edit `compose.yaml`

Download `compose.yaml` from the latest release tag
(`https://github.com/alessandrorossato/florabase/blob/<latest-tag>/compose.yaml`) into your stack
directory or paste it into Dockhand, then edit these values in place (no `.env` file is required).
Generate the database password with `openssl rand -hex 32`:

| Field | Required | Meaning |
| --- | --- | --- |
| Volume left-hand paths | yes | Absolute host paths for your data folder (same path on `db` and `backend`) and separate backup folder (on `backend`). Change only the left side of each `:` mount. |
| `FLORABASE_DB_PASSWORD` | yes | PostgreSQL password, identical in both `db` and `backend`, fixed when the database is created. Both services refuse to start while it is still `change-me`. |
| `FLORABASE_CANONICAL_ORIGIN` | yes | The exact HTTPS origin, for example `https://florabase.example.org`, without a trailing slash or path. `backend` refuses to start while it is still the placeholder `https://florabase.example.org`. |
| `frontend` port | no | Loopback port of the frontend, default `127.0.0.1:8080:8080`. Keep the `127.0.0.1:` prefix. |
| `TZ` | no | IANA timezone for container logs, default `Europe/Rome` (database storage and sessions always stay in UTC). |
| `FLORABASE_WORKERS` | no | Uvicorn worker processes (`1`–`8`), default `1`. Keep `1` on single-owner NAS hosts: each extra worker adds ~150–200 MiB RAM and runs its own `ReferenceSetupCoordinator` (serialized by the build file lock). |
| `FLORABASE_ONLINE_CONTACT` | no | Your own contact for the online sources, an email address or an `https://` URL, empty by default. **It is sent to GBIF, Wikidata, Wikipedia and Wikimedia Commons** with every request; see [Contact for online sources](deployment.md#contact-for-online-sources). |
| `FLORABASE_REFERENCES_SETUP` | no | Set `auto` (as in the shipped `compose.yaml`) to download and build the WFO and Kew WCVP v16 reference indexes in the background, or `off` (backend default when unset) to make no outbound reference requests; see [Optional botanical reference datasets](#optional-botanical-reference-datasets). |
| `FLORABASE_OWNER_LOGIN` | once | Uncomment on first deploy to create the first owner: 3 to 64 lowercase letters, digits, `.`, `_` or `-`, starting with a letter or digit. |
| `FLORABASE_OWNER_PASSWORD` | once | Uncomment on first deploy: password of the first owner, at least 12 characters. |

Set both owner variables or neither. Without them, the stack still starts and you create the owner
offline with `docker compose --project-name florabase run --rm --no-deps backend python -m
florabase.auth.bootstrap <login>`, using the stack's own name.

### 3. Deploy

In Dockhand, create a stack from `compose.yaml` and its environment, and deploy it. On the command
line:

```bash
docker compose --project-name florabase up -d --wait
```

The first deployment creates the database cluster, initializes the schema, records the
installation and creates the owner. If it fails, for example because of a wrong owner variable,
correct the variable and deploy again: the pending installation is resumed without emptying the
folder (`db` keeps `postgres/installation.pending` until `state/installation.env` is written, and
`backend` keeps `state/installation.pending` across initial schema creation).

On each start, `backend` prints a plain-ASCII startup banner as its first stdout lines (version,
image revision, scheme and authority of `FLORABASE_CANONICAL_ORIGIN`, environment, log format, and
project URL; passwords, database URLs and owner variables are never printed). Container image health
checks run every 30 s once healthy (`backend` probes `/api/v1/health`; `/api/v1/ready` stays the
operator database readiness endpoint). Docker Engine 25+ honours the shorter `start-interval`
(`1s`–`2s`) during startup; Engine 24 ignores `start-interval`, so a cold start on Engine 24 can
take up to one 30 s interval per service in the `db` → `backend` → `frontend` chain.

### 4. Sign in as the owner

Sign in at the HTTPS address, then remove `FLORABASE_OWNER_PASSWORD` (and the login) from the stack
environment and change the password from the account page. `florabase-start` removes both
variables from the API server process before starting `uvicorn`, but until you remove them from
the stack environment they remain visible in the manager's configuration, `docker inspect` and
manager exports; the password is never logged. Later deployments ignore the variables once any
user exists and say so in the `backend` log. A restored database never gets a new owner.

### 5. Put Florabase behind HTTPS and check readiness

Forward your HTTPS hostname to `http://127.0.0.1:<port>` on the same host, where `<port>` is the
host port of the `frontend` mapping (default `8080`). The proxy must terminate TLS for exactly
`FLORABASE_CANONICAL_ORIGIN` at the root path, pass the original `Host` header, allow request
bodies of at least **32 MiB**, and replace any forwarding headers sent by clients. Florabase never
derives its origin, scheme or user identity from forwarded headers.

```nginx
server {
    listen 443 ssl;
    server_name florabase.example.org;
    ssl_certificate     /etc/ssl/florabase/fullchain.pem;
    ssl_certificate_key /etc/ssl/florabase/privkey.pem;
    client_max_body_size 32m;
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Forwarded "";
    }
}
```

The bundled frontend sends the [baseline security headers](security.md); pass them through. Add
HSTS once HTTPS works for every client, plus a source-address limit for `/api/v1/auth/` if the
proxy is reachable from untrusted networks. Then check readiness and sign in:

```bash
curl --fail --show-error https://florabase.example.org/api/v1/ready
```

> **Docker Engine older than 28** may let other machines on the same local network reach ports
> published on `127.0.0.1`. On such hosts, confirm from another device that
> `http://<host-lan-address>:8080` is **not** reachable, and block the port in the host firewall
> if it is.

Once Florabase answers on its HTTPS origin, browsers can install it as an app: it stays a client for
your server, while pages already opened stay readable and field captures can be queued from an open
window if the connection drops. See [Install Florabase as an app](pwa.md).

## ARM hosts (linux/arm64)

A Raspberry Pi 4 or 5, or another 64-bit ARM computer, uses the same `compose.yaml` and the same steps.

- The operating system must be 64-bit: `uname -m` prints `aarch64` and
  `docker version --format '{{.Server.Arch}}'` prints `arm64`. 32-bit systems are not supported.
- Plan for at least 4 GB of memory. 2 GB has not been measured.
- Keep the database on an SSD rather than an SD card.

Every release builds these images on native ARM computers, scans them, starts them from `compose.yaml` and
backs up and restores a small collection. They have not yet been used for a real installation over time, so
treat ARM as new in the betas and keep [paired backups](#paired-backup) off the host.

Raspberry Pi OS on a Raspberry Pi 5 uses 16 KB memory pages (`getconf PAGESIZE` prints `16384`), which has not
been tested. If a container does not start there, `kernel=kernel8.img` in `/boot/firmware/config.txt` and a
restart select the 4 KB kernel.

A paired backup should also restore on a host of the other architecture, but this has not been tested. Do not copy the PostgreSQL data folder
between architectures: use a backup.

## Synology NAS

The DS224+ is an amd64 target with Container Manager. Check the Engine and Compose versions it
actually installs; Engine 24.0.2 and Compose 2.20.1 are the baseline. Backups, restores and the
offline password reset need SSH access with the `docker compose` CLI on the NAS.

1. Run the [folder setup block](#1-create-the-folders-and-set-owners-once) inside a local Btrfs or
   ext4 shared folder, for example `/volume1/docker/florabase/data` and
   `/volume1/docker/florabase/backup`. Keep them out of SMB and NFS exports and avoid recursive ACL
   or ownership resets on them.
2. Deploy `compose.yaml` with Dockhand or Container Manager using the variables above.
3. Set up HTTPS with [Tailscale Serve](#tailscale-and-https) or the DSM reverse proxy, verify that
   LAN peers cannot reach the raw port, and repeat the readiness and sign-in check after a planned
   reboot.
4. Schedule the [paired backup](#paired-backup) and copy completed sets off the NAS. A snapshot of
   a running database folder alone is not a backup.

## Tailscale and HTTPS

For private access, run Tailscale on the same host as Docker, enable MagicDNS and HTTPS
certificates, and use the full device name as the canonical origin, for example
`https://<device>.<tailnet>.ts.net`. Keep Funnel disabled and restrict access with the tailnet
policy. [Tailscale HTTPS setup](https://tailscale.com/docs/how-to/set-up-https-certificates)

```bash
tailscale serve --bg --https=443 http://127.0.0.1:8080
tailscale serve status
```

Confirm Serve prints the expected origin and target, then test readiness, owner sign-in and an
upload from a permitted tailnet client, and again after a reboot.
[Tailscale Serve reference](https://tailscale.com/docs/reference/tailscale-cli/serve)

## Upgrade

1. Read the release notes (and optionally verify `release-manifest.json`). Note that
   `florabase-postgres:latest` carries PostgreSQL 19 with automatic non-destructive conversion from
   PostgreSQL 18 (see [ADR 0028](../decisions/0028-postgresql-19-automatic-conversion.md)); it
   never crosses to a later major version without verified converter programs.
2. Take a [paired backup](#paired-backup) with the current release and copy it off the host before
   upgrading.
3. Pull and redeploy the stack (`docker compose --project-name florabase pull && docker compose
   --project-name florabase up -d --wait`, or use your Compose manager's update action). When
   upgrading from `v0.1.0-beta.7`, replace `compose.yaml` with the new file edited with your
   existing folder paths, password and origin; existing beta.7 folder owners and modes already
   match.

Before migrating, `backend`'s guarded deploy step writes
`florabase-<from>-to-<to>-<UTC time>.dump` to `pre-upgrade/` in the backup folder and verifies it
with `pg_restore --list`. This automatic pre-upgrade dump is written only when the database
revision changes; an image-only update (same Alembic head) writes none, so the paired backup in
step 2 is the only recovery point. If the backup folder is missing or unwritable, or the dump
cannot be written or verified, nothing is migrated. Deleting old dumps is your decision.

The upgrade runs in one PostgreSQL transaction. If it fails, the database stays at the previous
release, `backend` writes `state/upgrade-failed.env` (recording the revisions and dump filename)
and refuses to start or write duplicate dumps on subsequent restarts. Fix the cause (or restore
from backup), remove `state/upgrade-failed.env` inside your data folder (the left side of the
`/var/lib/florabase/data` mount), and deploy again. A database
from a newer or unknown release is refused and nothing starts. To go back after a successful
upgrade, restore the pre-upgrade backup into a new data folder with the previous release. For
`v0.1.0-beta.6`, which has no self-initializing layout, follow that tag's documentation; the
pre-upgrade dump holds the database only, so restore it together with the paired media backup.

**PostgreSQL 18.6 to 18.7** (image `18.7-alpine3.24-florabase.10`) uses the same data folder, without
dump and restore, and Florabase's own indexes need no `REINDEX`. There are two exceptions, both for
work done by hand outside Florabase:

- If you ever ran `REINDEX CONCURRENTLY` or `reindexdb --concurrently` on this database, or see a
  `missing chunk number` error, take a paired backup, then rebuild the indexes with the
  application stopped:

  ```bash
  docker compose --project-name florabase stop backend
  docker compose --project-name florabase exec -T db \
    psql -U florabase -d florabase -c 'REINDEX DATABASE florabase'
  docker compose --project-name florabase up -d --wait
  ```

- If you take incremental backups with `pg_basebackup`, take a new full one after the update: the
  PostgreSQL project advises not to trust older incremental files. Florabase's paired backup is not
  affected.

The checks behind this are in the
[image notes](../security/beta-distribution-001/postgresql-image.md#which-indexes-need-reindex).

### PostgreSQL 18 to 19 automatic conversion

Starting with `v0.1.0-beta.18`, `florabase-postgres:latest` runs PostgreSQL 19.0 and converts an
existing `v0.1.0-beta.17` PostgreSQL 18 cluster automatically on first start without editing
`compose.yaml`:

1. **Take a paired backup first and copy it off the host.** The conversion keeps the old database
   folder untouched, but an off-host paired backup is your complete recovery point.
2. **Check free disk space.** The conversion requires at least 1.5× the size of
   `data/postgres/18/docker` to start, and uses up to roughly 2× the database folder while keeping
   both the new `data/postgres/19/docker` cluster and the verified dump in
   `data/postgres/upgrade-18-to-19/`.
3. **Pull and start normally.** `db` logs one plain line per step (`step 1/9` through `step 9/9`):
   verifying the PG 18 cluster and free space, starting temporary PG 18 read-only on a private
   socket, checking `alembic_version`, dumping and verifying the dump, initializing PG 19 in
   `19/docker.partial`, restoring and running `ANALYZE`, verifying every table's row count,
   syncing and renaming to `19/docker`, and printing where the old PG 18 folder and verified dump
   are kept. Any custom `postgresql.conf`, `pg_hba.conf`, extra databases, extra roles, or
   `ALTER DATABASE/ROLE SET` settings are named in warnings and remain in `18/docker`.
4. **Updating from before `v0.1.0-beta.17`.** `v0.1.0-beta.15` and `v0.1.0-beta.16` must
   update to `v0.1.0-beta.17` first, and older versions one release at a time up to it (so `alembic_version` reaches the accepted revision before
   converting). Temporarily pin the three `image:` lines in `compose.yaml` to `v0.1.0-beta.17`
   (these images remain published on GHCR), deploy once until healthy, then switch back to
   `:latest`:

   ```yaml
   image: ghcr.io/alessandrorossato/florabase-backend:0.1.0-beta.17
   image: ghcr.io/alessandrorossato/florabase-frontend:0.1.0-beta.17
   image: ghcr.io/alessandrorossato/florabase-postgres:18.7-alpine3.24-florabase.10
   ```

5. **Optional cleanup some weeks later.** Florabase never deletes `data/postgres/18/docker` or
   `data/postgres/upgrade-18-to-19/` automatically. Once you have used the upgraded installation
   for a few weeks and taken fresh paired backups on PostgreSQL 19, you may remove those two
   folders manually to reclaim disk space.

### Going back to `v0.1.0-beta.17` (PostgreSQL 18)

> **Version-specific rule:** Always check the release notes for both your starting version and your target version (for example [`release/notes/0.1.0-beta.20.md`](../../release/notes/0.1.0-beta.20.md)). Returning to an earlier release involves two separate checks: **PostgreSQL major-version conversion** (18 → 19) and **application Alembic schema compatibility**. Do not infer a rollback procedure by analogy across releases.

- **If `backend` never started on `v0.1.0-beta.18`:** put the three `v0.1.0-beta.17` image lines
  above back in `compose.yaml` and start the stack; `state/installation.env` still points to
  PostgreSQL 18 and `data/postgres/18/docker` was never modified.
- **Later, giving up changes entered after the upgrade:** stop the stack, restore the saved
  marker with owner `10001:10001` (`cp -a data/state/installation.env.pg18 data/state/installation.env && chown 10001:10001 data/state/installation.env`), put the three `v0.1.0-beta.17` image lines back, and start the stack. Note that photos uploaded after the upgrade are not rolled back by this step; restoring your pre-upgrade paired backup is the complete return.
- **Later, keeping data entered on PostgreSQL 19:** take a [paired backup](#paired-backup) on
  PostgreSQL 19, then restore it into a fresh empty data folder with the three `v0.1.0-beta.17`
  images using [Isolated restore](#isolated-restore). This works only while both releases share
  the same Alembic schema head: from `v0.1.0-beta.18` it does, from `v0.1.0-beta.19` it does not.

## Paired backup

The automatic pre-upgrade dump protects against a failed migration; the paired database and media
backup remains the recovery procedure. Take both together while the application is stopped. Over
SSH in a Bash shell, run this block in the folder that holds the stack's `compose.yaml`
(`docker compose ls` shows the stack's project name and config file path; Dockhand keeps its own
copy of `compose.yaml`). If you want `release-manifest.json` archived with the backup, download it
from the release assets of the deployed tag next to `compose.yaml` first; the block includes it
when present and continues without error when it is absent. Set `project` to the stack name and run
this as a block:

```bash
project=florabase
dc() { docker compose --project-name "$project" --file compose.yaml "$@"; }
backup='/absolute/path/to/a/new/backup-directory'
(
  set -euo pipefail
  umask 077
  mkdir "$backup"
  dc stop frontend backend
  dc exec -T db sh -ec '
    export PGPASSWORD="$FLORABASE_DB_PASSWORD"
    exec pg_dump -Fc --no-owner --no-privileges -U "$POSTGRES_USER" "$POSTGRES_DB"
  ' > "$backup/database.dump"
  dc run --rm --no-deps -T backend python /app/scripts/attachment_artifacts.py verify
  dc run --rm --no-deps -T backend python /app/scripts/attachment_artifacts.py archive \
    > "$backup/media.tar"
  test -s "$backup/database.dump"
  test -s "$backup/media.tar"
  dc exec -T db pg_restore --list < "$backup/database.dump" > /dev/null
  dc run --rm --no-deps -T backend \
    python /app/scripts/attachment_artifacts.py validate-archive < "$backup/media.tar"
  files=(database.dump media.tar compose.yaml)
  cp compose.yaml "$backup/"
  if [ -f release-manifest.json ]; then
    cp release-manifest.json "$backup/"
    files+=(release-manifest.json)
  fi
  cd "$backup"
  sha256sum "${files[@]}" > SHA256SUMS
)
backup_status=$?
dc up -d --wait
if [ "$backup_status" -eq 0 ]; then
  echo "Verified backup written to $backup"
else
  echo "BACKUP FAILED: this run did not write a usable backup to $backup" >&2
fi
```

Treat a partially written backup directory as incomplete. Keep encrypted off-host copies of the set
and store the credentials separately. A restore drill is part of validating a backup.

## Isolated restore

Restore into a **new, empty data folder** (prepared with the
[folder setup block](#1-create-the-folders-and-set-owners-once)) under a distinct stack name,
never over the live one. This is also how a `v0.1.0-beta.6` installation moves to this layout:
take its paired backup with the beta.6 procedure, then restore it here. On a normal Linux host (for
example when running a restore drill on a laptop), the folder setup block needs `sudo` for `chown`,
and because the production backend refuses a non-`https://` `FLORABASE_CANONICAL_ORIGIN`, a restore
drill on another host needs an HTTPS origin too (see [Tailscale and HTTPS](#tailscale-and-https)).

Because `compose.yaml` sets fixed `container_name: florabase-<role>` names and binds the default
loopback port `127.0.0.1:8080:8080`, create a temporary local override file next to the restore
stack's `compose.yaml` so the restore containers do not collide with the live stack. When restoring
on the **same** host, edit the `frontend` port directly in the restore copy of `compose.yaml` (for
example `"127.0.0.1:8081:8080"`), or on Compose 2.24.4 or later add `ports: !override` to
`restore-override.yaml` as shown in the optional comment below (on a different host, the default
port needs no change):

```yaml
# restore-override.yaml (local only, never committed)
services:
  db:
    container_name: florabase-restore-db
  backend:
    container_name: florabase-restore-backend
  frontend:
    container_name: florabase-restore-frontend
    # Optional on Compose 2.24.4 or later when restoring on the same host
    # (instead of editing compose.yaml directly):
    # ports: !override
    #   - "127.0.0.1:8081:8080"
```

1. Deploy the restore stack with its own prepared empty data folder, a backup folder, a distinct
   host port for the `frontend` mapping (default `8080`; needed only when restoring on the same
   host), and a new database password, **without** the owner variables, and wait until it is
   healthy:

   ```bash
   project=florabase-restore
   dc() {
     docker compose --project-name "$project" --file compose.yaml --file restore-override.yaml "$@"
   }
   dc up -d --wait
   ```

2. Stop the application services and replace the empty schema with the dump:

   ```bash
   dc stop frontend backend
   dc exec -T db sh -ec '
     export PGPASSWORD="$FLORABASE_DB_PASSWORD"
     psql -XAq -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
       -c "DROP SCHEMA public CASCADE" -c "CREATE SCHEMA public"
     exec pg_restore --single-transaction --exit-on-error --no-owner --no-privileges \
       -U "$POSTGRES_USER" -d "$POSTGRES_DB"
   ' < /path/to/backup/database.dump
   dc run --rm --no-deps -T backend python /app/scripts/attachment_artifacts.py restore \
     < /path/to/backup/media.tar
   dc run --rm --no-deps -T backend python /app/scripts/attachment_artifacts.py verify
   ```

3. Deploy again (`dc up -d --wait`). The guarded deploy step leaves a current schema unchanged, or
   backs up and upgrades a dump from any release back to `v0.1.0-beta.17`. Sign in with the restored credentials
   and check the media, then switch traffic. Reset the owner password first if the backup may hold
   old credentials.

## Recover a forgotten owner password

From a trusted, unrecorded terminal on the host, with `dc` selecting the deployed stack and the
database healthy, stop the application services and reset offline:

```bash
dc stop frontend backend
dc run --rm --no-deps backend python -m florabase.auth.reset_password '<login-name>'
dc up -d --wait
```

The command commits the new password, revokes all sessions and clears the sign-in backoff. It never
migrates. Automation can use `-T` and `--password-json-stdin` with exactly one UTF-8 JSON string
from a protected pipe; keep the password out of arguments, environment variables and logs.

## Optional botanical reference datasets

Florabase uses two local SQLite reference indexes built by Florabase's own builders from pinned
official archives ([SQLite reference indexes](../security/beta-distribution-001/sqlite-reference-indexes.md)):
**WFO 2026-06** (taxonomy) and **Kew WCVP v16** (native-range proposals). WCVP v15 stays
manual-only.

### Automatic background setup (default in `compose.yaml`)

The shipped `compose.yaml` sets:

```yaml
    environment:
      - FLORABASE_REFERENCES_SETUP=auto
```

Start-up never waits for indexes: the stack becomes healthy and usable immediately while WFO and
WCVP v16 lookups report that reference data is being prepared. Once `backend` is serving, a
low-priority background worker downloads each pinned official archive in turn (WFO first, then
WCVP v16), verifies its exact SHA-256 checksum before parsing, builds and seals the SQLite index
in a temporary directory inside `/var/lib/florabase/data/state/reference/` (mode `0700`, owned by
the backend user `10001:10001`), atomically moves the sealed index into place, and deletes the
downloaded archive. No extra host folder or mount is required.

- **Disk and time:** Allow at least **3 GiB** free on the data volume (`~1.27 GiB` steady state:
  `394 MiB` WFO + `909 MiB` WCVP v16; `~1.7 GiB` fresh build peak). On a low-power NAS (for example
  a Synology DS224+), expect roughly **15–30 minutes** on first start. If free space is below the
  pre-check threshold, download is skipped and the index reports `failed: disk`.
- **Offline or transient errors:** The app stays healthy, logs one summary line per failure
  (`network`, `checksum`, `size`, `build`, or `disk`), leaves no partial files, and retries on the
  next restart or at most once every 6 hours while running.
- **`failed: checksum`:** The downloaded archive is not the pinned release Florabase was reviewed
  against, which usually means upstream no longer serves that release. Florabase does not retry it
  while running (only on the next restart); a newer Florabase release that pins the new archive is
  needed, or provide the index in [manual read-only mode](#manual-read-only-mode). Once both indexes are `ready`, no
  background task keeps running and no outbound reference requests are made.
- **Status:** Open **Settings → Data sources** to view the read-only status of each index (`off`,
  `preparing`, `ready`, `ready (setup off)`, `failed: <reason>`, or `manual`).
- **Backups and upgrades:** `state/reference/` is excluded from pre-upgrade database dumps and from
  paired media backups (indexes can always be rebuilt from the pinned official archives).

**Upgrading an existing `compose.yaml`:** Existing stacks without `FLORABASE_REFERENCES_SETUP=auto`
stay in `off` mode (no outbound reference requests) until you add
`- FLORABASE_REFERENCES_SETUP=auto` to `backend`'s `environment:` and redeploy. No new host folders
or commands are needed.

**Turning automatic setup off:** Set `- FLORABASE_REFERENCES_SETUP=off` (or remove the line) and
redeploy. Florabase makes zero outbound requests for reference indexes. If sealed managed indexes
were already built earlier under `auto`, Florabase keeps using them and reports `ready (setup off)`;
if they are absent, lookups stay unavailable and report `off`.

### Manual read-only mode

To keep reference indexes on a separate read-only host folder (for example
`/volume1/docker/florabase/reference/`), keep each index next to its `.sha256` seal:

```text
reference/wfo-2026-06.sqlite
reference/wfo-2026-06.sha256
reference/wcvp-v16/index.sqlite
reference/wcvp-v16/index.sha256
```

The files must be readable by the backend container user (`10001`). In `compose.yaml`, add the two
`environment` lines and the `volumes` line to the existing lists of the `backend` service (do not
add a second `environment:` or `volumes:` key), then redeploy:

```yaml
  backend:
    # ...
    environment:
      # ...existing entries stay...
      - FLORABASE_WFO_SNAPSHOT_PATH=/var/lib/florabase/reference/wfo-2026-06.sqlite
      - FLORABASE_WCVP_V16_SNAPSHOT_PATH=/var/lib/florabase/reference/wcvp-v16/index.sqlite
    volumes:
      # ...existing entries stay...
      - /volume1/docker/florabase/reference:/var/lib/florabase/reference:ro
```

Automatic setup skips any index whose configured path differs from its managed path under
`/var/lib/florabase/data/state/reference/` (a path equal to the managed path is treated as
managed), never writes to manual paths, and reports that index as `manual`. Leave out the line for any index
you want provisioned automatically (or do not want). A missing or unreadable file never stops the
stack: the matching lookups stay unavailable.

## Troubleshooting

Read the `db` or `backend` log: every refusal says why, and nothing was changed.

| Message | Meaning and action |
| --- | --- |
| `bind source path does not exist` | A folder is missing or its volume is not mounted. Mount or create it; never let it be created empty elsewhere. |
| `missing required folder ...` / `has owner ..., expected ...` / `has mode ..., expected ...` / `is missing or not writable; run the folder setup commands in docs/installation.md` | A required subfolder is missing or has the wrong owner/mode. Run the [folder setup block](#1-create-the-folders-and-set-owners-once) and deploy again. |
| `... exists and there is no installation marker; use an empty data folder` | The data folder holds something that is not this installation. Use a new empty folder, or restore into one. |
| `the installation marker exists but its database folder is missing or empty` | The database files are gone or the wrong folder is mounted. Fix the mount or restore from a backup. |
| `the installation uses PostgreSQL N, this image M` | A PostgreSQL major-version change needs its own migration. Deploy the previous release. |
| `the database folder belongs to another PostgreSQL cluster` | The marker and the database files come from different installations. Restore the matching pair. |
| `the data and backup folders are the same` / `the data folder is inside the backup folder` / `the backup folder is inside the data folder` | Use a backup folder (the left side of the `/var/lib/florabase/backup` mount) outside your data folder (the left side of the `/var/lib/florabase/data` mount). |
| `set both FLORABASE_OWNER_LOGIN and FLORABASE_OWNER_PASSWORD, or neither` / `first owner refused` | Fix the owner variables and deploy again. |
| `pre-upgrade backup failed` / `backup directory ... is missing or not writable` | Fix your backup folder (the left side of the `/var/lib/florabase/backup` mount) or free space and deploy again. Nothing was migrated. |
| `previous upgrade from ... to ... failed ... remove state/upgrade-failed.env before redeploying` | A prior upgrade failed after writing a verified pre-upgrade dump. Inspect the earlier log, resolve the database issue or restore, remove `state/upgrade-failed.env` inside your data folder (the left side of the `/var/lib/florabase/data` mount), and deploy again. |
| `database revision ... is older than the oldest release this image upgrades from ...` / `... appears older than ...` | The database is older than the oldest release this image upgrades from. Bring it to the release named in the message first, then update to `:latest`. That release may not accept it directly either: follow [updating from before `v0.1.0-beta.17`](#postgresql-18-to-19-automatic-conversion), point 4. Nothing was changed. |
| `database revision ... is not known to this image ...` / `database has multiple revisions ...` / `database has tables or objects without a schema revision ...` | The database probably comes from a newer or different release, or has an unexpected schema state. Deploy the matching release, or restore a verified backup into a new data folder; nothing was changed. |
| `differs from image head` (`release_schema serve`) | The schema does not match the backend image; the guarded deploy step did not complete. Read the `backend` log. |

### Finding a server error by request ID

Every HTTP response carries an `X-Request-ID` header, and the bundled nginx (`frontend`) and
FastAPI (`backend`) share the same identifier for every proxied request. When an unexpected server
error occurs, the interface displays the error reference and the backend writes one structured
`ERROR` log entry containing that identifier and no credentials.

Search both container logs for the reference ID:

```bash
docker compose logs frontend backend | grep <request-id>
```

The matching `frontend` line shows the nginx proxy status and timing, and the matching `backend`
lines show the access record and the structured error entry with the exception type and traceback.

## Uninstalling without losing data

Stop or remove the stack; containers and networks hold no data. The data folder and the backup
folder stay as they are. Delete them only after verifying an off-host backup.

## Known limitations of this beta

- linux/arm64 images are new and not yet proven on a real installation ([ARM hosts](#arm-hosts-linuxarm64)).
- Direct upgrades work across multiple releases back to `v0.1.0-beta.18` (and `v0.1.0-beta.17`,
  which shares its schema revision `20261224_0066` and converts automatically from PostgreSQL 18).
  `v0.1.0-beta.15` and `v0.1.0-beta.16` must update to `v0.1.0-beta.17` first, and older versions
  one release at a time up to it: the PostgreSQL 18-to-19 conversion refuses older revisions before
  `backend` starts.
- The first owner password stays in the stack environment (and `florabase-backend`'s container
  configuration) until you remove it; `florabase-start` scrubs it from the `uvicorn` process
  environment before serving requests.
- `florabase-backend` mounts your backup folder (the left side of the `/var/lib/florabase/backup`
  mount) read-write so its guarded start step can write pre-upgrade dumps without a separate
  `migrate` container; keep off-host encrypted copies of paired backups.
