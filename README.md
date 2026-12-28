<p align="center">
  <img src="docs/assets/florabase-logo.png" alt="Florabase" width="300">
</p>

<p align="center">
  <img src="docs/assets/readme-showcase.png" alt="Florabase screens: Today, a botanical identity, native ranges, the photo library, a lineage tree, the Journal and two phone views" width="100%">
</p>

<p align="center"><sub>Invented demonstration data. Photos from Wikimedia Commons under their own licences: <a href="scripts/fixtures/showcase/CREDITS.md">authors and licences</a>.</sub></p>

Florabase is a self-hosted application for managing a personal botanical collection, in the browser
and on Android. It keeps botanical reference information separate from the seeds, cuttings and
plants you own, and preserves where each of them came from.

> **Status: public beta.** Florabase is usable today by one owner per installation, but there is no
> stable release yet. The beta series (`v0.1.0-beta.N`) leads to release candidates
> (`v1.0.0-rc.N`) and then v1.0.0, the first stable release. The
> [v1.0.0 release scope](docs/release/scope-v1.md) defines its contents, gates and exclusions.

[Install](docs/operate/installation.md) · [User guide](docs/user-guide/README.md) ·
[Android app](docs/operate/mobile.md#installing-and-updating-with-obtainium) ·
[Changelog](CHANGELOG.md) · [Roadmap](docs/product/product-roadmap.md)

## What works today

**Every day**

- **Today**: overdue and upcoming work, recent activity, what you hold, global search and saved views
- **+ Record**: one page to add a plant, sowing, harvest, journal entry or other item in short steps;
  its search also finds plants by any common name, in any language
- **Field capture**: record wild-collected material on the spot with photo and position; without a
  connection, captures wait on the device and are sent later
  ([guide](docs/features/collection/field-capture.md))
- **Offline**: the Android app keeps your whole collection on the phone; without a connection you can
  read it, write journal entries, log care, complete activities, move plants, record sowings and count
  germinated seeds, which are sent once later

**Collection**

- **Seeds, Sowings and Cuttings**: source, partial dates, quantity, storage, cultivation details,
  germination and rooting observations (Cuttings certification for v1.0.0 is still open)
- **Plants and Plant groups**: individual plants and counted groups, with extraction, height
  measurements, transfers and bulk actions
- **Harvests and Stored material**: harvests, stored inventory and conversion into new seed lots
  ([guide](docs/features/collection/harvests.md))
- **Locations**: a hierarchy of places, with moves of many items at once

**Activity**

- **Journal**: one timeline by day. **Diary** shows care, observations and phenology; **Everything**
  adds sowings, germination, harvests, moves and completed work
- **Schedule and Calendar**: planned work as a list or a month calendar

**Explore**

- **Botanical identities**: profiles you can leave incomplete, names in several languages, synonyms
  and accepted-name history; an **About** tab keeps the species' Wikipedia article on your server,
  in the languages you choose, beside your own notes
- **Enrichment**: fills only empty fields from local World Flora Online (WFO) and Kew WCVP reference
  data; GBIF, Wikidata, Wikipedia and Wikimedia Commons are optional and off by default
- **Taxonomy and Lineage**: a classification tree, and the ancestry from seed or cutting to plant
- **Media**: a shared photo library with captions, covers and guarded deletion
  ([guide](docs/features/explore/media-library.md))
- **Geography**: three maps in one page layout, with a switch between them: collection origins, native
  ranges by country, and species distribution (GBIF density areas saved on your server and refreshed
  only when you ask), on a plain, relief or optional satellite background

**Suppliers and your data**

- **Suppliers, Orders and Acquisitions**: purchases, spending and provenance linked to the material
  received; a provenance site can be placed by tapping a map, with an offline list of towns
- **Labels**: printable QR labels that open the matching item after sign-in
- **Import and export**: guided CSV and spreadsheet import that starts from an Excel example, CSV
  export and a full data export
  ([guide](docs/features/tools/import-export.md))
- **Public API**: a declared subset of `/api/v1` with personal access tokens
  ([reference](docs/reference/public-api.md))

**On your phone**

- **Android app**: the same interface, plus QR label scanning, sharing photos to Florabase, pull to
  refresh, swipe actions on rows and optional local reminders. Signed APKs come with each GitHub
  Release and can be updated with
  [Obtainium](docs/operate/mobile.md#installing-and-updating-with-obtainium); update the server first
- **Installable web app ([PWA](docs/operate/pwa.md))**: installation on physical phones is not yet
  verified

Implementation and verification status is tracked in the [feature backlog](docs/features.json) and
its [reconciliation against the release scope](docs/release/feature-reconciliation-v1.md).

## Install

You need a linux/amd64 or 64-bit ARM (linux/arm64) Docker host with Engine 24+ and Compose 2.20+. Follow
[Install Florabase](docs/operate/installation.md) with the `compose.yaml` from the latest release tag,
not from `main`:

1. Run the one-time
   [folder setup block](docs/operate/installation.md#1-create-the-folders-and-set-owners-once) on the
   host **before the first deploy**.
2. Set your folder paths, passwords and HTTPS address in `compose.yaml`, then deploy it. A new
   installation initializes itself; no container runs as root.
3. Put it behind an HTTPS reverse proxy, or Tailscale Serve, with your exact HTTPS origin.

**Upgrades and backups:** take a
[paired backup](docs/operate/installation.md#paired-backup) of database and photos before each
[upgrade](docs/operate/installation.md#upgrade). Florabase also writes a verified database dump before
a schema upgrade, but that dump does not include your photos.

## Architecture

Florabase is a modular monolith:

- React and strict TypeScript in the browser
- FastAPI and typed Python for the versioned `/api/v1` API
- PostgreSQL as the relational source of truth
- Alembic as the only schema migration path
- Docker Compose for development and self-hosting
- backend-owned OpenAPI with committed generated TypeScript declarations

The production-oriented Compose stack publishes only the frontend proxy on `127.0.0.1`.
PostgreSQL and the backend publish no ports (and can be isolated on a separate `internal: true`
network via the optional hardened override in [docs/operate/security.md](docs/operate/security.md#optional-container-hardening)).

## Quick start for development

Development requires Docker Engine with Docker Compose **2.24.4 or newer** (the development overlay
uses the `!override` [merge tag](https://docs.docker.com/reference/compose-file/merge/)), GNU Make,
Python 3 and `curl`. Host Node.js is needed only for the Android app.
[Building from a source checkout](docs/operate/deployment.md) is for development only.

Run this in the primary checkout:

```bash
make setup
```

`make setup` copies `.env.example` to the ignored `.env` file and preserves an existing
configuration. Review the file and replace its example credentials before starting DEV.

```bash
make dev-up &&
make dev-upgrade &&
make dev-bootstrap-owner LOGIN=owner
```

- `make dev-up` builds and starts persistent DEV from the primary checkout. It preserves existing
  data and leaves schema migration to the next step.
- `make dev-upgrade` applies pending Alembic migrations to DEV and verifies that its database reaches
  the code's migration head.
- `make dev-bootstrap-owner LOGIN=owner` creates the initial DEV owner and prompts for the password
  without echoing it.

Open `http://localhost:5173` with the default development port.

## Development

`make check` runs formatting checks, lint, strict Python and TypeScript typing, backend and frontend
tests, and generated API drift checks. PostgreSQL integration tests run separately with
`make test-integration`. See [development.md](docs/develop/development.md) for focused workflows, migrations,
code generation, and Git practices.

For a source checkout, `make backup` and `make restore` handle the database and photos together.
Restore replaces both, so read [backup-restore.md](docs/operate/backup-restore.md) first.

## Project information

- [Documentation index](docs/README.md)
- [v1.0.0 release scope](docs/release/scope-v1.md)
- [End-user guide](docs/user-guide/README.md)
- [Installation, upgrade, backup and restore](docs/operate/installation.md)
- [Source-build deployment and upgrades](docs/operate/deployment.md) (development)
- [Development guide](docs/develop/development.md)
- [Domain model](docs/architecture/domain-model.md)
- [Architecture](docs/architecture/architecture.md)
- [Security architecture](docs/operate/security.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Third-party notices](THIRD-PARTY-NOTICES.md)
- [Changelog](CHANGELOG.md)
- [Versioning and compatibility](docs/operate/versioning.md)
- [Product roadmap](docs/product/product-roadmap.md)
- [Engineering progress](docs/progress.md)

## License

Copyright (C) 2026 Alessandro Rossato

Florabase is free and open-source software licensed under the
GNU Affero General Public License v3.0 or later.

SPDX-License-Identifier: AGPL-3.0-or-later

See [LICENSE](LICENSE) for the full license text. Bundled assets and external data sources keep
their own licences; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
