<p align="center">
  <img src="docs/assets/florabase-logo.png" alt="Florabase" width="180">
</p>

# Florabase

Keep track of your seeds, cuttings and plants on your own server. Two packets can share a botanical
name and still keep separate suppliers, sowing dates and descendants.

**Public beta · One owner per installation · Web and Android**<br>
Requires a Docker host (`linux/amd64` or `linux/arm64`) and an HTTPS address. The Android app
connects to your Florabase server. There is no stable release yet; `v1.0.0` will be the first
stable release ([v1.0.0 release scope](docs/release/scope-v1.md)).

[See how it works](https://florabase.eu/#workflow) · [Install Florabase](#install) ·
[Upgrade](#upgrade) · [First steps](docs/user-guide/README.md) ·
[Releases and upgrade notes](https://github.com/alessandrorossato/florabase/releases)

<p align="center">
  <img src="docs/assets/readme-showcase.png" alt="Florabase screens: Today, a botanical identity, native ranges, the photo library, a lineage tree, the Journal and two phone views" width="100%">
</p>

<p align="center"><sub>Invented demonstration data. Photos from Wikimedia Commons under their own licences: <a href="scripts/fixtures/showcase/CREDITS.md">authors and licences</a>.</sub></p>

<a id="what-works-today"></a>
## What you can do

### 1. Follow one seed lot

Record where seeds, cuttings or plants came from — a supplier, an order, an exchange or a wild
capture — and follow each batch through sowings, germination counts, rooting attempts, individual
plants or counted plant groups, locations and harvests. **Lineage** tracks the actual material
ancestry from seed or cutting to plant, separate from the shared botanical name. Print QR labels
for containers and export or import spreadsheets whenever you need them.
([First hour](docs/user-guide/first-hour.md) · [Harvests](docs/features/collection/harvests.md) ·
[Import and export](docs/features/tools/import-export.md))

### 2. Plan the week

Start on **Today** to see what is due, overdue or coming up, record something in a few steps with
**+ Record**, and review recent changes. **Schedule** and repeating **Routines** hold planned care
as a list or month calendar; the **Journal** (**Diary** for care, observations and phenology;
**Everything** for sowings, germination, harvests, moves and completed work) records what actually
happened. Completing a scheduled task marks it done; for eligible activities, recording a
**Journal** entry is optional.
([Daily use](docs/user-guide/daily-use.md) · [Schedule](docs/features/activity/schedule.md))

### 3. Explore a name

Your local botanical identities stay yours even when incomplete, with common names in any language,
synonyms, accepted-name history and your own photo library. Optional local World Flora Online (WFO)
and Kew WCVP indexes fill only empty fields without overwriting your notes; online sources (GBIF,
Wikidata, Wikipedia and Wikimedia Commons) are off by default. On **Geography**, your collection
origins, recorded native ranges and cached GBIF observation density maps stay clearly separated:
an observation map is never treated as a native-range fact.
([Native-range enrichment](docs/features/explore/native-range-enrichment.md) ·
[Media library](docs/features/explore/media-library.md) ·
[Public API](docs/reference/public-api.md))

### 4. Take it outside

The Android app opens your whole collection without a signal and adds QR label scanning, photo
sharing and optional local reminders. Offline, you can save field captures, write journal entries,
log care, complete activities, move items, record new sowings and count germinated seeds; entries
wait on your device and sync once when you reconnect (editing or deleting already sent records
requires a connection, and a pending sowing needs server acceptance before you can print its
label). The browser
[PWA](docs/operate/pwa.md) keeps an open session readable offline, but does not offer the same
cold-start offline guarantees as the Android app and physical-phone installation is not yet
verified.
([Offline guide](docs/user-guide/daily-use.md#field-capture-and-saving-for-later) ·
[Android app and Obtainium](docs/operate/mobile.md#installing-and-updating-with-obtainium))

## Install

Official container images are published for `linux/amd64` (certified) and `linux/arm64` (built and
smoke-tested in CI, not yet certified on a real host; see
[ARM hosts](docs/operate/installation.md#arm-hosts-linuxarm64) and
[compatibility](docs/operate/versioning.md#what-1x-does-not-promise)). You need Docker Engine 24+,
Compose 2.20+, local storage for data and backups, and an HTTPS reverse proxy or Tailscale Serve.

1. Download `compose.yaml` from the **latest published release tag** on
   [GitHub Releases](https://github.com/alessandrorossato/florabase/releases) (do not deploy from
   `main`). All three images default to `:latest`; to deploy a specific release instead, follow
   that release's instructions to pin all three `image:` lines.
2. Run the one-time
   [folder setup block](docs/operate/installation.md#1-create-the-folders-and-set-owners-once) on the
   host **before the first deploy**.
3. Set your folder paths, passwords and exact HTTPS origin in `compose.yaml`, then start the stack.
   A new installation initializes itself; no container runs as root.

Full instructions, digest verification and Synology/ARM notes live in
[Install Florabase](docs/operate/installation.md).

## Upgrade

- **Take a [paired backup](docs/operate/installation.md#paired-backup)** of both the database and
  your photos off the host before every upgrade. Florabase writes an additional verified
  pre-upgrade database dump only when the database revision changes — image-only upgrades at the
  same revision create none, and that dump does **not** include photos.
- **Check the release notes** for your starting and target versions on
  [GitHub Releases](https://github.com/alessandrorossato/florabase/releases). For example,
  [`v0.1.0-beta.20`](release/notes/0.1.0-beta.20.md) is the required bridge release before the
  pre-1.0 migration squash, and installations on `beta.15` or `beta.16` must upgrade via `beta.17`
  first.
- **Update the server before the Android app** so new app capabilities match your server
  ([versioning and compatibility](docs/operate/versioning.md#android-app-and-server)).

Full upgrade and restore procedures live in [Upgrade](docs/operate/installation.md#upgrade).

## Architecture

Florabase is a modular monolith: React and strict TypeScript on the frontend, FastAPI and typed
Python on the `/api/v1` backend, PostgreSQL as the relational source of truth, Alembic as the only
migration path, and backend-owned OpenAPI with committed TypeScript declarations. In production
`compose.yaml`, only the frontend proxy publishes a port (`127.0.0.1:8080`); PostgreSQL and the
backend publish no ports (see [security architecture](docs/operate/security.md#optional-container-hardening)).

## Development

Building from a source checkout is for development only ([source-build guide](docs/operate/deployment.md)).
Development requires Docker Engine with Compose **2.24.4 or newer**, GNU Make, Python 3 and `curl`
(host Node.js is needed only for the Android app).

### Quick start for development

<details>
<summary>Show local DEV setup commands</summary>

Run in the primary checkout:

```bash
make setup
```

Review the generated `.env` file and replace the example credentials before starting DEV:

```bash
make dev-up &&
make dev-upgrade &&
make dev-bootstrap-owner LOGIN=owner
```

- `make dev-up` builds and starts persistent DEV while preserving existing data.
- `make dev-upgrade` applies pending Alembic migrations and verifies the schema head.
- `make dev-bootstrap-owner LOGIN=owner` creates the initial DEV owner without echoing the password.

Open `http://localhost:5173`. Run `make check` for formatting, lint, strict Python/TypeScript
typing, unit tests and API drift checks, and `make test-integration` for PostgreSQL integration
tests. In a source checkout, `make backup` and `make restore` handle DEV database and photos
together ([backup-restore.md](docs/operate/backup-restore.md)).

</details>

See [development.md](docs/develop/development.md) for focused workflows, migrations, code
generation and Git practices, and [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## Project information

- [Documentation index](docs/README.md) · [End-user guide](docs/user-guide/README.md) ·
  [Install & operate](docs/operate/installation.md)
- [v1.0.0 release scope](docs/release/scope-v1.md) · [Feature backlog](docs/features.json) ·
  [Feature reconciliation](docs/release/feature-reconciliation-v1.md)
- [Domain model](docs/architecture/domain-model.md) · [Architecture](docs/architecture/architecture.md) ·
  [Security architecture](docs/operate/security.md)
- [Changelog](CHANGELOG.md) · [Versioning and compatibility](docs/operate/versioning.md) ·
  [Roadmap (After 1.0)](docs/product/product-roadmap.md) · [Engineering progress](docs/progress.md)
- [Security policy](SECURITY.md) · [Contributing](CONTRIBUTING.md) ·
  [Third-party notices](THIRD-PARTY-NOTICES.md)

## License

Copyright (C) 2026 Alessandro Rossato

Florabase is free and open-source software licensed under the
GNU Affero General Public License v3.0 or later.

SPDX-License-Identifier: AGPL-3.0-or-later

See [LICENSE](LICENSE) for the full license text. Bundled assets and external data sources keep
their own licences; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
