# Florabase PostgreSQL image (`florabase-postgres`)

## `19.0-alpine3.25-florabase.4` (2026-12-27, for beta.20)

Same image as `.3`, for `linux/amd64` and `linux/arm64`. The automatic conversion now also accepts databases at
Alembic revisions `20261227_0069` (`TAXONOMY-007`) and `20261227_0070` (`SCHEDULE-003`).

- Index digest: `sha256:2a433b7422ad5999c90199a7c93d473f46e903d7a218911f5b02bd8b360d4855`
- linux/amd64 digest: `sha256:3b1c12d194aed847ef1bdcee5bea8f9ff96f539bf8d3fad20990a77c7a96bc28`
- linux/arm64 digest: `sha256:4982b80ecb3a021dc438f6430fd9c580e24e2ab56b4a349c357023b095bbf78a`
- Captured twice on GitHub's native runners from commit `067bded9` (runs 52179304076 and 52179319503), with equal
  digests.

## `19.0-alpine3.25-florabase.3` (2026-12-26, for beta.19)

Same image as `.2`, for `linux/amd64` and `linux/arm64`. The automatic conversion now also accepts databases at
Alembic revision `20261226_0068` (`MEDIA-HIDE-001`).

- Index digest: `sha256:2f1f82fc9ac7dbd97827444d142af4f19eba84cd531bee46ae442985314ddc94`
- linux/amd64 digest: `sha256:48d8f8f4ab1732fabb24e023f31d1b635d68554a3763a308efc5a1387b0741ae`
- linux/arm64 digest: `sha256:547a66950fdaca50a5ce9fdc8278c6d7a2c77be42c7a489f75bad4255c7ffeea`
- Captured twice on GitHub's native runners from commit `9d4589e5` (runs 51999829618 and 51999843848), with equal
  digests.

## `19.0-alpine3.25-florabase.2` (2026-12-26, never published)

First revision for both `linux/amd64` and `linux/arm64`. Same PostgreSQL 19.0, same converter and same package
pins as `.1`. The automatic conversion now also accepts databases at Alembic revision `20261226_0067`.

- Index digest: `sha256:00832e60dbfb132f98db3e325cc13e0d87f3b34ab16f46f47b0c5e6ff13e795e`
- linux/amd64 digest: `sha256:d6183893b9b4f857b6f24ef71fc9117961ec9424782a9e0a63e3ce16d6c0db8a`
- linux/arm64 digest: `sha256:dab40f91cd3e983253bc7cc14b362a2b25bca5dcb06fd68e2a0f5e09476fb028`
- Upstream arm64 digests, in the same indexes as below: server
  `sha256:0a6a3fe9e27c605e85f49b658b856f706475584e952a82c9bed449220966b537`, converter
  `sha256:b9b4c4309aca6f72bd8a820ebfd61a03fe45a1362d54c79e79aa11145ecf1fd1`
- Captured twice on GitHub's native runners from commit `2144d0b9` (runs 51982056247 and 51982074797), with equal
  digests. How the two platforms are joined:
  [publication preflight](release-publication-preflight.md#two-platforms-one-release).

## `19.0-alpine3.25-florabase.1` (2026-12-25, beta.18)

`19.0-alpine3.25-florabase.1` moves the server from PostgreSQL 18.7 on Alpine 3.24 to PostgreSQL
19.0 on Alpine 3.25, and copies the PostgreSQL 18.7 server binaries (`postgres`, `pg_ctl`,
`pg_controldata`, `lib/postgresql` without `bitcode`/`pgxs`/`llvmjit*`, and `share/postgresql`) from
`docker.io/library/postgres:18.7-alpine3.25` into `/opt/postgresql-18` so existing PostgreSQL 18
installations convert automatically via dump and restore at first start. Both stages use Alpine
3.25.1 so they share the exact same ICU, OpenSSL, and `libxml2` ABIs.

| Package | 19.0 base (Alpine 3.25.1) | Alpine 3.25 now | Pin (`.1`) |
| --- | --- | --- | --- |
| `zlib` | 1.4-r0 | 1.4-r0 | 1.4-r0 |
| `krb5-libs` | 1.22.4-r0 | 1.22.5-r0 | 1.22.5-r0 |
| `libxslt` | 1.1.43-r4 | 1.1.43-r4 | 1.1.43-r4 |
| `libxml2` | 2.13.9-r5 | 2.13.9-r5 | 2.13.9-r5 |
| `libssl3`, `libcrypto3` | 3.5.10-r0 | 3.5.10-r0 | 3.5.10-r0 |
| `busybox`, `busybox-binsh`, `ssl_client` | 1.38.0-r9 | 1.38.0-r13 | 1.38.0-r13 |

- Upstream server base `docker.io/library/postgres:19.0-alpine3.25`:
  - index digest: `sha256:6b82e2d3451fb17269ec8993e3aaad8e02f8d729c8c207a0a3cb83a3e938b6b8`
  - linux/amd64 digest: `sha256:89b4108c50afe016d8515d3476fe68f73c8b2a316d445b08498e14e74451448e`
- Upstream converter stage `docker.io/library/postgres:18.7-alpine3.25` (copied into
  `/opt/postgresql-18`, recorded in `io.florabase.postgres.converter.*` labels and
  `release/inputs.json`):
  - index digest: `sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5`
  - linux/amd64 digest: `sha256:e36f9d7e8a6e720033ec2c0e2592d0bcbdd805a9dc76f03345ff107388c4af79`
- **Scanner visibility note:** Trivy scans Alpine APK metadata and does **not** see the binaries
  copied into `/opt/postgresql-18`. Because those binaries remain in the image throughout 1.x for
  late updaters, the `pg18` stage in `postgres/Dockerfile` **must follow PostgreSQL 18.x security
  releases** (and stay on the same Alpine release as the 19.x base).
- `gosu` removal, `USER 70:70`, entrypoint root refusal, `/etc/shadow` day normalisation (`20398`),
  and `source_date_epoch` are preserved. `HEALTHCHECK --start-period` is raised to `15m` so a slow
  conversion does not fail health before PostgreSQL 19 starts.
- Reproduced identity (two independent builds, `postgres-identity --check`), pinned in
  `release/inputs.json`:
  - index digest: `sha256:eb10d824ea196683c17b6c6771d1a270ca57183d2ec8d905c41f01515a8a1b1f`
  - linux/amd64 digest: `sha256:173e8e2398c4c2416902f6ca498766f14245d79063787d61312f7d0c30aebda6`
- Trivy reported no vulnerabilities or secrets; it does not see the converter, as noted above.

## `18.7-alpine3.24-florabase.10` (2026-12-23, beta.16)

`18.7-alpine3.24-florabase.10` moves the server from PostgreSQL 18.6 to 18.7, the minor release of
12 November 2026 that fixes 52 CVEs ([security page](https://www.postgresql.org/support/security/),
[release notes](https://www.postgresql.org/docs/18/release-18-7.html)). The backend image already
shipped `postgresql18-client` 18.7. No dump and restore.

**Why Alpine 3.24.** The upstream tag `18.7-alpine` (Dependabot #318) is built on Alpine 3.25. The
image stays on 3.24 through the explicit upstream tag `18.7-alpine3.24`, so a security update does not
also change the Alpine release. DEV and the test stacks use the same upstream tag.

| Package | 18.6 base | 18.7 base | Alpine 3.24 now | Pin (`.9` and `.10`) |
| --- | --- | --- | --- | --- |
| `zlib` | 1.3.2-r1 | 1.4-r0 | 1.4-r0 | 1.4-r0 |
| `krb5-libs` | 1.22.2-r1 | 1.22.4-r0 | 1.22.5-r0 | 1.22.5-r0 |
| `libxslt` | 1.1.43-r3 | 1.1.43-r4 | 1.1.43-r4 | 1.1.43-r4 |
| `libxml2` | 2.13.9-r2 | 2.13.9-r5 | 2.13.9-r5 | 2.13.9-r5 |
| `libssl3`, `libcrypto3` | 3.5.9-r0 | 3.5.10-r0 | 3.5.10-r0 | 3.5.10-r0 |
| `busybox`, `busybox-binsh`, `ssl_client` | 1.37.0-r31 | 1.37.0-r31 | 1.37.0-r35 | 1.37.0-r35 |

No pin changes and none is older than the base. Pins equal to the base stay, so a withdrawn version
fails the build instead of passing unnoticed. `musl` and ICU have the same versions in both bases.
`gosu` removal, `USER 70:70`, `ENV`, `HEALTHCHECK`, `CMD`, entrypoint guards, the `/etc/shadow` day
normalisation and `source_date_epoch` are unchanged.

- Upstream `docker.io/library/postgres:18.7-alpine3.24`:
  - index digest: `sha256:35e905948140421ac0f2eb620a4c387d3d9de12d20e6654f14917dbd2851e0df`
  - linux/amd64 digest: `sha256:f8268a942c5954345f4fdd8b424c2006f17a950e6c8124ece804ba525d06e54f`
- Reproducible identity (`beta_release.py postgres-identity`, then `--check` twice):
  - index digest: `sha256:901cebc81916a9efce06b71f6d06844cd5a7e087095c1e5ac5331e8ab56f6b8c`
  - platform digest: `sha256:e2dbf6d5ef7354e67a14370a4bd0a6066ba41e9d75e61895e0cee8d81c966379`
- Trivy (scanner pinned in `release/inputs.json`): 0 CRITICAL, 0 HIGH
  and 0 secrets, with the vulnerability database of 2026-12-23

### Cluster data compatibility

Rehearsed on disposable stacks from `compose.yaml` with synthetic data (golden dataset, profile
`comprehensive`, Alembic head `20261220_0063`):

- A data folder written by the published `18.6-alpine-florabase.9` opened on the new image after a
  clean stop. No warning or error in the database log, identical row counts (apart from the new
  sign-in session), application ready, `pg_amcheck --heapallindexed --parent-check` clean.
- The paired backup (database dump and media archive) made on 18.7 restored into a new installation
  on 18.7: identical row counts, 32 media files verified, application ready.
- Going back works: `.9` opened a copy of the folder after 18.7 had written to it, with a clean
  `pg_amcheck` and the application ready. The paired backup remains the supported way back.

### Which indexes need `REINDEX`

None in a Florabase database. The 18.7 notes ask to reindex indexes that some old bugs may have
damaged; each entry was compared with the catalogs of a database at head (264 public indexes):

| 18.7 entry | Affects | In Florabase |
| --- | --- | --- |
| B-tree de-duplication on `bpchar` | Columns declared `bpchar` without a length | No `bpchar` column, domain or index, `CHAR(n)` included |
| GIN: `VACUUM`, posting tree deletion, parallel build | GIN indexes | Every index is a B-tree |
| `gist_trgm_ops` | GiST indexes of `pg_trgm` | No GiST index; the only extension is `plpgsql` |
| Indexes of TOAST tables | TOAST tables whose index was rebuilt by `REINDEX CONCURRENTLY` | 49 tables have a TOAST table, but no Florabase code runs `REINDEX` |

The TOAST entry can matter only to an operator who ran `REINDEX CONCURRENTLY` (or
`reindexdb --concurrently`) by hand. The table data is intact; the symptom is a `missing chunk number`
error. The repair, with `backend` stopped, is in the
[installation guide](../../operate/installation.md#upgrade). Florabase never runs it automatically.

```sql
-- Access methods, then every non-B-tree index in the database
SELECT am.amname, count(*) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_am am ON am.oid = c.relam JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' GROUP BY 1;                                        -- btree 264
SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_am am ON am.oid = c.relam WHERE am.amname <> 'btree';                 -- 0
-- bpchar table columns, index columns or operator classes, and domains
SELECT count(*) FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND a.attnum > 0
  AND NOT a.attisdropped AND a.atttypid IN ('bpchar'::regtype, 'bpchar[]'::regtype);          -- 0
SELECT count(*) FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indexrelid
  WHERE a.atttypid = 'bpchar'::regtype OR EXISTS (SELECT 1 FROM unnest(i.indclass::oid[]) o
  JOIN pg_opclass p ON p.oid = o WHERE p.opcname LIKE 'bpchar%');               -- 0
SELECT count(*) FROM pg_type WHERE typtype = 'd' AND typbasetype = 'bpchar'::regtype;         -- 0
-- Extensions, tables with a TOAST table, invalid indexes
SELECT extname FROM pg_extension;                                               -- plpgsql
SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.reltoastrelid <> 0;                          -- 49
SELECT count(*) FROM pg_index WHERE NOT (indisvalid AND indisready AND indislive);            -- 0
```

## `18.6-alpine-florabase.9` (2026-12-20, batch beta.15 C)

`18.6-alpine-florabase.9` moves `krb5-libs` from `1.22.4-r0` to `1.22.5-r0` because Alpine 3.24
withdrew `1.22.4-r0`: the `.8` Dockerfile no longer builds (`apk add` refuses the pin). The Trivy
scan of the published `.8` image (scanner pinned in `release/inputs.json`) found no HIGH or
CRITICAL finding on 2026-12-20, so this is an availability change, not a security fix. Upstream
base digest, every other Alpine pin, `gosu` removal, `USER 70:70`, `ENV`, `HEALTHCHECK`, `CMD`,
entrypoint guards, the `/etc/shadow` day normalisation and `source_date_epoch` are unchanged.

- Reproducible identity (`beta_release.py postgres-identity`, then `--check` twice):
  - index digest: `sha256:9887fad72def98cd92c50826e17d3735f9401a1b3006442fd23990ce6d28ed03`
  - platform digest: `sha256:230c878eda2f4d32f757cd1d517073b500b9e761f8b2bec94f72323e6a7da840`
- Cluster data compatibility: identical PostgreSQL 18.6 binary and `postgres/18/docker` layout.

## `18.6-alpine-florabase.8` (2026-12-17, batch 17g)

`18.6-alpine-florabase.8` moves BusyBox (`busybox`, `busybox-binsh`, `ssl_client`) from
`1.37.0-r32` to `1.37.0-r35` for HIGH CVE-2026-38754 and `krb5-libs` from `1.22.3-r0` to
`1.22.4-r0` for HIGH CVE-2026-137717, after the Trivy scan blocked rehearsal run `50175093581` on
PR #285; Alpine 3.24 had also withdrawn `-r32`. Upstream base digest, the other Alpine pins
(`zlib=1.4-r0`, `libxslt=1.1.43-r4`, `libxml2=2.13.9-r5`, `libssl3`/`libcrypto3=3.5.10-r0`),
`gosu` removal, `USER 70:70`, `ENV`, `HEALTHCHECK`, `CMD`, entrypoint guards and
`source_date_epoch` are unchanged.

- Build-day independence (re-pinned 2026-12-19 before publication, keeping the unpublished `.8`
  label): BusyBox's install script adds the `klogd` user, and `/etc/shadow` recorded the UTC build
  day in its last-password-change field, so the first `.8` pin (index `sha256:63049ef7…`, made
  and reproduced on 2026-12-17) could not be rebuilt on any other day. The `RUN` step now sets
  that field of every entry `apk` adds to `20398`, the day of `source_date_epoch`, finding new
  entries by comparison with a copy taken before `apk` runs (no clock involved), and
  `scripts/beta_release.py` refuses a Dockerfile whose value differs from the pinned epoch.
  Evidence: builds that force `klogd` to days `21000` and `30000` before the normalisation give
  the same `RUN` layer (`sha256:71e9bef4…`) as the normal build, and that layer differs from the
  unnormalised one only in the content of `/etc/shadow` (same entries, owner `0:42`, mode `0640`).
- Reproducible identity (`beta_release.py postgres-identity`, then `--check` twice, three builds):
  - index digest: `sha256:9147dd524165401c8378b196bfa1bfa04cca3dbf9674443a918ee38b8fa6a08e`
  - platform digest: `sha256:b77e8b99f468fa86934e44cf2431c8a6aff8b2b4f26c11e545fa5cfee6d31a74`
- Cluster data compatibility: identical PostgreSQL 18.6 binary and `postgres/18/docker` layout.

## `18.6-alpine-florabase.7` (2026-12-04, BETA-SECURITY-001)

`18.6-alpine-florabase.7` adds exact Alpine 3.24 security pins for OpenSSL (`libssl3=3.5.10-r0`,
`libcrypto3=3.5.10-r0` for HIGH CVE-2026-107494 and CVE-2026-124709) and BusyBox
(`busybox=1.37.0-r32`, `busybox-binsh=1.37.0-r32`, `ssl_client=1.37.0-r32` for HIGH
CVE-2026-140044) after the Trivy vulnerability database update blocked rehearsal run `47292443367`
on PR #240. Upstream base digest, the other Alpine pins (`zlib=1.4-r0`, `krb5-libs=1.22.3-r0`,
`libxslt=1.1.43-r4`, `libxml2=2.13.9-r5`), `gosu` removal, `USER 70:70`, `ENV`, `HEALTHCHECK`,
`CMD`, entrypoint guards and `source_date_epoch` are unchanged. See the
[Alpine OpenSSL + BusyBox evidence](../beta-security-001/alpine-openssl-busybox-2026-12/README.md).

- Reproducible identity (`beta_release.py postgres-identity`, pinned `moby/buildkit:v0.34.2`,
  `--no-cache`, three independent builds; re-pinned 2026-12-05 after an upstream Alpine package
  republish at the same versions, keeping unpublished `.7` label):
  - index digest: `sha256:a91ddb879b29152e3881724389f7c4e77aeedb5af2a12385b92214ea72792fc8`
  - platform digest: `sha256:91488ffc786739d834389458b4f031f7a74a09c9437e8c7b25503cfe3c739707`
- Cluster data compatibility: identical PostgreSQL 18.6 binary and `postgres/18/docker` layout.

## `18.6-alpine-florabase.6` (2026-11-26, BETA-SECURITY-001)

`18.6-alpine-florabase.6` changes only the `libxml2` pin from `2.13.9-r3` to `2.13.9-r5`: the
Alpine 3.24 `main` repository no longer offers `r3`, so the `.5` Dockerfile stopped building
(`libxml2-2.13.9-r2 breaks world[libxml2=2.13.9-r3]`). Upstream base digest, the other Alpine pins
(`zlib=1.4-r0`, `krb5-libs=1.22.3-r0`, `libxslt=1.1.43-r4`), `gosu` removal, `USER 70:70`, `ENV`,
`HEALTHCHECK`, `CMD`, entrypoint guards and `source_date_epoch` are unchanged. See the
[libxml2 r5 evidence](../beta-security-001/postgres-libxml2-2.13.9-r5/README.md).

- Reproducible identity (`beta_release.py postgres-identity`, pinned `moby/buildkit:v0.34.2`,
  `--no-cache`):
  - index digest: `sha256:fa3d79573aca9e4558876fd82337d6892ebaa8ce3219444c793f481ddf88de9b`
  - platform digest: `sha256:b61292b44712e5d8c695486d62c17cf58af99939535721d7be9e710fc65f1a3d`
- Cluster data compatibility: identical PostgreSQL 18.6 binary and `postgres/18/docker` layout.

## `18.6-alpine-florabase.5` (2026-11-23, RUNTIME-IDLE-001)

`18.6-alpine-florabase.5` keeps the exact same upstream `postgres:18.6-alpine` base digest, Alpine
security package pins, `gosu` removal, `USER 70:70`, `ENV`, `CMD`, and entrypoint guards as `.4`,
changing only the image `HEALTHCHECK` cadence to reduce idle container exec overhead on low-power
hosts:

- `HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --start-interval=1s --retries=4`
  (effective failure tolerance `4 × 30s = 120s`, `150s` with start period, ≥ previous `24 × 5s`;
  Docker Engine 24 safely ignores `StartInterval` in OCI image configs and polls every `30s`).
- Reproducible identity (`beta_release.py postgres-identity --check`, two fresh `--no-cache`
  `moby/buildkit:v0.34.2` builds):
  - index digest: `sha256:8397c577a71bd78dc3240a0b34f7d90e05039d474b438c0f46d9cf646df329ad`
  - platform digest: `sha256:8b9e11085ae6949e9020958704ca478e7c6e5309bc016814ffb77acdc46adfe4`
- Cluster data compatibility: identical PostgreSQL 18.6 binary and `postgres/18/docker` layout.

## `18.6-alpine-florabase.4` (2026-11-22, INSTALL-002 / ADR 0009)

`18.6-alpine-florabase.4` keeps the exact same upstream `postgres:18.6-alpine` base digest, Alpine
security package pins (`zlib=1.4-r0`, `krb5-libs=1.22.3-r0`, `libxslt=1.1.43-r4`,
`libxml2=2.13.9-r3`), `gosu` removal, `USER 70:70`, and exit 64 root refusal through every entry
point, while moving the production database defaults and pre-start data-directory guard inside the
image so `compose.yaml` carries no inline shell scripts or root `prepare` container:

- Image `ENV`: `PGDATA=/var/lib/postgresql/postgres/18/docker`, `POSTGRES_DB=florabase`,
  `POSTGRES_USER=florabase`.
- Image `HEALTHCHECK`: `pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"`.
- Image `CMD`: `["postgres", "-c", "timezone=UTC"]` (pins SQL/session timezone to `UTC` even when
  `TZ` is set for local log timestamps).
- `florabase-postgres-entrypoint`: refuses root (`exit 64`), maps `FLORABASE_DB_PASSWORD` →
  `POSTGRES_PASSWORD`, refuses the placeholder `change-me` password before touching disk,
  validates required subfolder owners/modes (`postgres` `70:70` `0700`,
  `media` `10001:10001` `0700`, `state` `10001:10001` `0755`), enforces the empty-folder /
  `postgres/installation.pending` retry rule, and validates `state/installation.env` (PG major,
  cluster existence and `pg_controldata` system identifier) before PostgreSQL starts.
- Reproducible identity (`beta_release.py postgres-identity --check`, two fresh `--no-cache`
  `moby/buildkit:v0.34.2` builds):
  - index digest: `sha256:2d843bd2ac7e9cebc4b4aaed2d24bb6f7717261fa27e798fe1f28583e853d625`
  - platform digest: `sha256:c677e9e20e56d6c32c2d359f66b44b66e2ead27d51fcaa64528f78a88299589d`
- Cluster data compatibility: identical PostgreSQL 18.6 binary and `postgres/18/docker` layout;
  `v0.1.0-beta.7` clusters open unchanged. Existing installations still treat the digest switch as
  PostgreSQL maintenance with a paired backup before upgrading.

## November 2026 security rebuild

`18.6-alpine-florabase.3` (20 November) adds `libxml2=2.13.9-r3` for HIGH CVE-2026-86144 and
keeps every other pin. See the [libxml2 evidence](../beta-security-001/postgres-libxml2-2.13.9-r3/README.md).
It was first published to GHCR with `v0.1.0-beta.6` on 2026-11-21
([publication record](../../release/evidence/beta-6-publication.md)). The `.2` text below is historical.

[Rehearsal 42988505037, job 130415337490](https://github.com/alessandrorossato/florabase/actions/runs/42988505037/job/130415337490)
blocked the `18.6-alpine-florabase.1` index recorded below. The retained Trivy JSON reported 16 HIGH
findings in `krb5-libs` 1.22.2-r1 and two in `libxslt` 1.1.43-r3. There were zero CRITICAL
findings and zero secrets. The application images had zero HIGH or CRITICAL findings.

`18.6-alpine-florabase.2` keeps the approved PostgreSQL 18.6 base and pins Alpine 3.24 packages
`krb5-libs=1.22.3-r0` and `libxslt=1.1.43-r4` alongside `zlib=1.4-r0`. The current index and
linux/amd64 manifest digests are in [release inputs](../../../release/inputs.json). The scan
policy, gosu removal, user 70:70 and entrypoint guards continue to apply. The publisher
checks the new version tag and copies only the bytes that match both pins. Existing .1
installations require separately approved PostgreSQL maintenance with a paired backup and
restore rehearsal before switching digests. The controller refuses that switch during an
application upgrade.

The 17 November exact-main hosted rehearsal reproduced both .2 pins in a disposable registry.
Its retained Trivy report showed zero HIGH, CRITICAL and secret findings on those bytes, and its
PostgreSQL CycloneDX SBOM includes all three updated Alpine packages. A read-only GHCR check on
18 November found the .2 version tag and both pinned digests absent. Publication and maintenance
each require operator authorization. See the [digest-bound evidence](../../release/evidence/batch-06-security-baseline.md).

The sections below record the original .1 image and its historical verification. GHCR
served .1 at its original digest during the 11 November 2026 read-only preflight.

## What it is

`ghcr.io/alessandrorossato/florabase-postgres:18.6-alpine-florabase.1` is the official PostgreSQL
image the operator approved, with three changes and nothing else:

| Change | Why |
| --- | --- |
| `/usr/local/bin/gosu` removed | Its embedded Go 1.24.6 stdlib carries 1 CRITICAL / 25 HIGH advisories; no fixed official artifact exists (see [remediation evaluation](postgresql-gosu-remediation.md)) and Florabase never runs PostgreSQL as root |
| `zlib` 1.3.2-r1 → 1.4-r0 | CVE-2026-4738 (Critical), reported by Grype but not by the pinned Trivy; fixed in Alpine 3.24 |
| `USER 70:70`, the `florabase-postgres-entrypoint` guard and a root refusal on line 2 of the upstream `docker-entrypoint.sh` | Without gosu the upstream root branch cannot work. Root is refused (exit 64) before anything is created, chowned or initialized, through the image entrypoint and through an overridden `--entrypoint docker-entrypoint.sh` or `docker-ensure-initdb.sh`/`docker-enforce-initdb.sh` (which source it first) |

Inputs ([`postgres/`](../../../postgres/)): the base
`docker.io/library/postgres:18.6-alpine@sha256:123b17998ccaf47e53b502e8c6a1e79afd8f579c6f3eec83c563da026f957395`
(amd64 `sha256:300ebd02c6d4de9ee27ad7f6855d5d21b4d3a4a5117767c1197d284c635d9736`, docker-library
`e00e1bd`), the Dockerfile, the entrypoint and root-refusal scripts and the repository license. Labels record the base
name and digest, the image version and source; there is deliberately no per-commit label.

## Release contract

- **Pinned by content.** `release/inputs.json` `postgresql` holds the expected index
  `sha256:4edc079088c3f78b69fc8f9473e33881ebabea7fea2d82b3227b70a69ae3b7de` and platform manifest
  `sha256:55b1969a7fddad118ca07a15058a43a5916dec3e4dbab38029e671225b392b91`, the
  `source_date_epoch` (1762387200) and the exact `upstream` identity. `beta_release.py check`
  refuses a Dockerfile whose base, base-digest label or version differs, or that uses `ARG`.
- **Deterministic build.** The recorded `moby/buildkit:v0.34.2` image digest builds with `--no-cache`,
  `rewrite-timestamp`, the fixed epoch and no in-index provenance/SBOM (those embed build times);
  `/var/log/apk.log` is removed because it records install times. `imagetools create` then wraps the
  single amd64 manifest in a bare index. Two fresh local builders reproduced both pins. The beta.3
  GitHub publication used a different BuildKit image (0.33.1) and reported a different platform
  manifest and config. The old workflow retained no raw manifest/config or layer descriptors, so its
  first differing byte/component is not established. `release/inputs.json` is restored to the exact
  previously recorded 0.34.2 image, while the new GitHub-hosted rehearsal compares that toolchain
  with the failed run's exact 0.33.1 image and retains raw OCI documents and layer descriptor hashes.
  This change is a candidate correction until that hosted evidence passes. The workflow pins the
  Buildx client (`docker/setup-buildx-action` with `version: v0.38.1`) and BuildKit daemon image.
  The rehearsal also exercises shared application build, scan, manifest, smoke, asset and
  digest-preserving promotion helpers against an owned disposable registry. Remote GHCR writes,
  GitHub attestations and Release API finalization remain publication-only. The publisher continues
  to call `require_pinned_postgres` before copying any image to GHCR; it does not accept a new digest.
  Reproducibility deliberately does not run in every release's verify job, where a superseded Alpine
  pin would block application releases.
- **Same release manifest, same identity every release.** Manifest schema v2 records the derived
  image and its upstream base in `postgresql`. Every application release references the identical
  PostgreSQL index, so the controller's rule that `promote` never changes PostgreSQL still holds, and
  the pair plus PostgreSQL are bound to one manifest by immutable digests.
- **Protected publication only; built once, re-verified always.** When the pinned version is not yet
  published, the existing manual, environment-approved workflow builds it in a disposable loopback
  registry, `require_pinned_postgres` refuses anything that does not reproduce the pins, and only
  then copies those exact bytes (`imagetools create --prefer-index=false`) to a GHCR candidate tag;
  nothing unverified reaches GHCR. When `18.6-alpine-florabase.1` already exists it must point at the
  pinned index (registry manifest digest, verified against the returned bytes; anything other than a
  definite `MANIFEST_UNKNOWN`/`NAME_UNKNOWN` 404 refuses), and it is not rebuilt.
  Either way every release re-verifies the published bytes: registry identity, the unchanged
  fail-closed scan gate, SBOM (pinned Trivy CycloneDX, release asset `postgresql-sbom.cdx.json`,
  one per platform since beta.19),
  artifact smoke with the pair and `actions/attest-build-provenance`; the version tag is written only
  on first publication.
- **Consumers verify it.** The controller requires the Florabase repository, the recorded upstream
  base, a reference tag equal to the version, user `70:70`, the guard entrypoint and the base-digest
  and version labels on the pulled image, and checks the platform digest; the artifact smoke
  additionally checks gosu absence and root refusal through every entry point.

## Verification evidence

[`postgresql-image/registry-verification.json`](postgresql-image/registry-verification.json):
built with the pinned BuildKit into a disposable loopback registry, pulled by the pinned index
digest, then:

| Check | Result |
| --- | --- |
| Registry identity | index `4edc0790…` holding exactly the amd64 manifest `55b1969a…`; equal to the pins |
| Release gate (pinned Trivy 0.69.3, vuln+secret, HIGH/CRITICAL, no ignore file) on the pulled bytes | PASSED: 0 / 0, 0 secrets; Alpine 3.24 package inventory present; no gosu target |
| Grype v0.121.1, squashed filesystem | 0 Critical / 0 High; 3 Medium (busybox CVE-2025-60876, no fix) |
| Grype v0.121.1, `--scope all-layers` | identical: 3 Medium, no gosu or Go stdlib findings |
| SBOM | 54 components, none is gosu |
| Root start | exit 64 with an explicit message before any directory or data change |

**Runtime smoke** ([evidence](../../archive/BETA-DISTRIBUTION-001/beta-distribution-001-evidence.json)) runs on an image built from
`postgres/` with the local builder and served from the nested test registry, so its digest differs
from the pins; it proves behavior, not the pinned identity: fresh install, persistence, daemon
restart, backup, isolated and replacement restore, explicit-migration upgrade, failure drills, and
the `postgres-image` step (uid 70, gosu absent, root refused with exit 64 through the default,
`docker-entrypoint.sh` and `docker-ensure-initdb.sh` entry points with the live data directory
byte-identical, previous official-pin data directory opens).

The local candidate (`build-beta-candidate.py`) likewise builds the image with the local builder; it is not
authoritative for the pinned identity, which only `beta_release.py postgres-identity --check` and
the protected publisher prove.

## Residual: gosu's bytes remain in an upstream layer

The removal is **runtime removal, not physical elimination.** Layer 2 of the image (upstream,
`sha256:63677b2e…`) still contains `usr/local/bin/gosu` (1,769,900 bytes, sha256
`52c8749d0142edd234e9d6bd5237dff2d81e71f43537e2f4f66f75dd4b243dd0`, the official gosu 1.19 release
binary). Layer 12 (Florabase) contains the whiteout `usr/local/bin/.wh.gosu`. No container started
from the image can see or execute the file.

Assessment:

- **Runtime:** none. The file is absent from every container filesystem; nothing in the image or
  the stack references it after the guard; the stack also drops all capabilities and sets
  `no-new-privileges`.
- **Extraction:** anyone who pulls the image can extract the binary from the layer tarball. They
  obtain only the unmodified, publicly released gosu 1.19 that Docker Hub already distributes in the
  same layer; it gives no access to Florabase data and would have to be run deliberately outside the
  image.
- **Scanners:** neither the pinned Trivy (filesystem scan) nor Grype in `all-layers` mode reported
  it. Other tools that inspect each layer independently may still report the 26 Go stdlib
  advisories against this image; such a report is accurate about the bytes and should be answered
  with this record, not suppressed.
- **Alternative not taken:** flattening the image would remove the bytes but discard the upstream
  layer identity that lets anyone verify the image against the official digest.

The image is therefore **not** "vulnerability-free": it passes the release gate and Grype at
HIGH/CRITICAL on its filesystem, retains unreachable upstream bytes, and carries Medium findings
without fixes.

## Image and vulnerability report (all three images, 7 November 2026)

| Image | Trivy gate (HIGH/CRITICAL, secrets) | Grype v0.121.1 |
| --- | --- | --- |
| Backend | 0 / 0 / 0 | **4 High in `sqlite-libs` 3.53.4-r0, no Alpine fix** (CVE-2026-119373, -119374, -119379, -119586); 12 Medium, 2 Low. The zlib Critical is fixed by the new `zlib=1.4-r0` pin |
| Frontend | 0 / 0 / 0 | 0 Critical / 0 High; 3 Medium (busybox) |
| PostgreSQL (derived) | 0 / 0 / 0 | 0 Critical / 0 High; 3 Medium (busybox) |

SQLite applicability: -119586 concerns the `sqlite3` shell's `.recover`, which `sqlite-libs` does
not contain; -119373/-119374 need FTS5 and -119379 the session extension, neither of which Florabase
uses. Florabase opens SQLite only for its own optional WFO/WCVP reference indexes, read-only. They
are unfixed, and the release gate (Trivy) does not see them. Case-by-case triage and the reference
index hardening that closes the crafted-index path QA demonstrated:
[sqlite-reference-indexes.md](sqlite-reference-indexes.md). Reduced reports:
[`postgresql-image/second-scanner.json`](postgresql-image/second-scanner.json).

## Maintenance responsibility (new)

Florabase now owns a third published image. The owner of the release process must:

1. **Monitor upstream:** docker-library/postgres 19 updates (new `19.0-alpine3.25` rebuilds, 19.x
   minor releases), PostgreSQL 18.x security releases for the converter, Alpine 3.25 security fixes for the packages listed in the release SBOM, gosu
   releases, and both scanners' findings on the published digest.
2. **Rebuild only deliberately:** when the base or a pinned package must change:
   - update `FROM`, the base-name/base-digest labels and `release/inputs.json` `postgresql.upstream`;
     bump `org.opencontainers.image.version` and `postgresql.version` to the next
     `19.0-alpine3.25-florabase.N` (never reuse a tag; the counter `N` continues across PostgreSQL
     minor releases);
   - run `python3 scripts/release-tools.py scripts/beta_release.py postgres-identity`, record the
     printed digests as the new pins, and confirm with `--check` from a second fresh run (digests for
     both architectures: see the
     [capture workflow](release-publication-preflight.md));
   - rerun the scans, `make test-beta-images`, `make test-beta-runtime` and the release
     `compose.yaml` smoke (`scripts/smoke-portable-compose.py`);
   - treat it as PostgreSQL maintenance under the BETA-RUNTIME-001 rule: a new PostgreSQL identity
     needs reviewed compatibility, a paired backup/restore rehearsal and operator approval; it never
     rides on an application release.
3. **Superseded pins and Alpine package republishes:** Alpine occasionally republishes a package at
   the same version string, changing the rebuilt layer bytes and digest without a version bump.
   - **Already-published PostgreSQL version:** do nothing. Neither protected publication nor the
     required `rehearse` check rebuilds an already-published PostgreSQL version: both reuse the
     published image by its pinned `index_digest` (rehearsal copies it into the disposable registry
     and verifies both pinned digests, then runs Trivy and smoke on those exact bytes). Re-pinning
     an already-published `.N` tag is never allowed. Reproducibility of the published identity is
     tracked informatively by the separate non-required workflow
     `.github/workflows/postgres-reproducibility.yml` (`--report-drift` weekly on `schedule` and on
     `workflow_dispatch`), which prints drifted package checksums and never blocks PRs.
   - **Unpublished PostgreSQL version (a new `.N`):** both rehearsal and first-time publication
     rebuild `postgres/` and require exact reproducibility against `release/inputs.json`. Create a
     new `.N` only when a security fix or base/config change requires new packages.
   - **Superseded pins:** an exact pin fails a *rebuild* once Alpine supersedes it. Application
     releases do not rebuild an already-published PostgreSQL version, so they are not blocked; the
     next PostgreSQL identity simply needs the current package version. The backend and frontend
     carry the same kind of exact pins and are rebuilt for every release, so a superseded pin there
     does block application releases until the pin is updated (fail closed, by design).
4. **Keep the record:** retain the build/scan/SBOM evidence and this document's digests for every
   published version; never delete or overwrite a published PostgreSQL version.

## Owner-facing implications

- Installations pull PostgreSQL from GHCR (`florabase-postgres`) instead of Docker Hub.
- The database runs PostgreSQL 19 as 70:70. A PostgreSQL 18 data directory is converted at first
  start and kept unchanged ([ADR 0028](../../decisions/0028-postgresql-19-automatic-conversion.md)).
- Starting the database container as root is no longer possible; it stops with an explicit message.
- Application upgrades change the PostgreSQL image only when the release notes say so. A new `florabase-postgres` version is a
  separately announced database maintenance step with its own backup.
