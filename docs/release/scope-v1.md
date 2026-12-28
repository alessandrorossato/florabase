# Florabase v1.0.0 release scope

This is the authoritative release contract for v1.0.0. It records what the operator approved,
what must be true before the release, what is optional, what is excluded, and how the scope can
change. Where another document disagrees with this one about v1.0.0 scope, this one applies.

Baseline: `main` at `947d77fc8bd2a757cdf49e28ec2e0f85b0374f1b`. A scope entry is not evidence that
work is implemented or verified. Three linked pages are part of this contract:

- [Task acceptance criteria](acceptance-v1.md): when each task named here is done.
- [Page inventory (version 2)](page-inventory-v2.md): the pages gate G-UX evaluates
  ([version 1](page-inventory-v1.md) is kept untouched as history; version 2 will be compared again
  at `1.0.0-rc.1` when the offline pages exist).
- [Feature reconciliation](feature-reconciliation-v1.md): every `features.json` entry against
  this scope.

A feature's status and its release target are separate. Status stays in
[`features.json`](../features.json) and changes only on evidence; the release target says how an
entry relates to this release and is stored in the release-scope manifest
[`scope-v1.json`](scope-v1.json) (scope-change record, 2026-11-15).

## Operator-approved decisions

| # | Decision |
| --- | --- |
| 1 | **Release line.** The existing private beta (`v0.1.0-beta.N`) is followed by `v1.0.0-rc.N` and then `v1.0.0`. There is no intermediate public 0.1 stable release. |
| 2 | **No new domains.** No new roadmap domain is mandatory before 1.0. |
| 3 | **Installation.** Portable Docker Compose on linux/amd64 is the official installation. Building from source is for development only. The controller bundle is advanced and best-effort; it is not a separately certified installation path. *Amended 2026-11-21 ([ADR 0008](../decisions/0008-self-initializing-single-compose.md)): the official installation becomes the single self-initializing `compose.yaml`, and the controller bundle is withdrawn when INSTALL-001 is delivered.* |
| 4 | **Compatibility.** 1.0 supports documented database upgrades, paired database and media backups, and the documented CSV contracts. Compatibility of the HTTP API for outside clients is not guaranteed. *Amended 2026-12-04 ([ADR 0021](../decisions/0021-public-api-and-personal-access-tokens.md)): 1.0 also declares a small stable subset of `/api/v1`, reached with personal access tokens; the rest of `/api/v1` stays internal.* *Amended 2026-12-19: Florabase's own Android app and the server stay compatible within one release series ([versioning](../operate/versioning.md#android-app-and-server)); this is no promise to outside clients.* |
| 5 | **Care entries.** Journal kinds for watering and feeding are wanted before 1.0. They are dropped from 1.0 if their implementation or migration risk threatens the release. |
| 6 | **Cuttings.** Cuttings is finished and certified, not hidden. |
| 7 | **Performance.** Thresholds are set from fresh measurements. No number is adopted before it is measured. |
| 8 | **Soak.** The first release candidate runs 14 days of real use. The period is extended if a meaningful incident or an unresolved risk appears. |
| 9 | **PostgreSQL 19.0 and rc.1 date (decided 2026-12-25).** `1.0.0-rc.1` is cut before 11 February 2027 on PostgreSQL 19.0. Neither `1.0.0-rc.1` nor `1.0.0` waits for PostgreSQL 19.1. |
| 10 | **Full offline use before 1.0 (decided 2026-12-24 and 2026-12-25).** Full offline use goes in before `1.0.0` (first stage in beta.19, second planned for beta.20). |
| 11 | **Migration squash before rc.1 (decided 2026-12-25).** All Alembic migrations are squashed into one initial migration after the last beta and before `1.0.0-rc.1`. |
| 12 | **Kew synonyms and introduced countries before 1.0 (decided 2026-12-26).** WCVP synonyms and introduced countries go in before `1.0.0`. |
| 13 | **Public demo with 1.0 (decided 2026-12-26).** The public demo comes out with `1.0.0` and does not hold `1.0.0-rc.1`. |

Further decisions made after the scope was established are in the
[scope-change record](#scope-change-record).

## What v1.0.0 is

A single-owner, self-hosted application for managing a personal botanical collection, installed
from published linux/amd64 images with the portable Compose file, behind an HTTPS reverse proxy
that the operator provides.

From 1.0.0 onward, within the 1.x series:

- A database created by any 1.x release can be upgraded forward by the documented procedure.
- A paired database and media backup made by the documented procedure can be restored by it.
- The documented CSV import and export columns keep their meaning.
- The [stable API subset](../reference/public-api.md) keeps its operations, fields and meanings.

## What v1.0.0 is not

- A stable API beyond the declared subset. The rest of `/api/v1` is the application's own
  boundary and may change.
- Multi-user.
- Offline editing of everything. The Android app reads the whole collection offline and queues journal
  entries, care, completed activities and field captures (first stage, beta.19), and from beta.20 also moves, new
  sowings and germination counts; other edits need the server.
- Built for architectures other than `linux/amd64` and `linux/arm64`. Only `linux/amd64` is certified on a
  real host; the `linux/arm64` images (`MULTIARCH-002`) are tested with every release and may be cut from 1.0.
- A certified source-build or controller-bundle deployment.
- A commitment to any theme listed as post-1.0 in the [product roadmap](../product/product-roadmap.md).

## Contracts this scope preserves

Release work must not weaken any of these. A change to one of them is a scope change.

- **Golden DEV.** The persistent Golden collection in primary DEV is initialized, replaced and
  verified only by the explicit operator actions in [Golden DEV operations](../develop/dev-golden.md). It
  is never a test target.
- **Provenance.** Explicit lineage, source evidence and the separation of native range, observed
  occurrence and collection origin are kept. Nothing is inferred into a recorded fact.
- **Verification.** Exact-tree receipts, the fail-closed impact plan, protected `quality`,
  `integration` and `build` checks, and operator-only delivery remain as defined in the
  [development workflow](../develop/development-workflow.md). Delivery never accepts reused stage evidence.
- **Data safety.** Application startup never migrates (narrowed by [ADR 0008](../decisions/0008-self-initializing-single-compose.md) on INSTALL-001 delivery: the backend process never migrates, and only the guarded `migrate` one-shot of `compose.yaml` does). No volume is deleted without exact
  identity proof. No shared-daemon prune is automated. Destructive actions keep their explicit
  confirmations.

## Scope classification

Every task has exactly one class. Acceptance criteria for each task are in the
[task acceptance criteria](acceptance-v1.md). A task identifier becomes a `features.json` entry
when its increment is selected.

### 1. Mandatory release blockers

v1.0.0 is not released until each of these is accepted.

| ID | Work |
| --- | --- |
| ENG-01 | Owner password change, and an offline reset command |
| ENG-05 | Disposition of the two TAXONOMY-001 concurrency findings: a two-session PostgreSQL regression, or an operator-approved documented risk disposition |
| ENG-07 | Performance re-measurement, operator thresholds and the supported-size statement |
| FN-01 | Finish and certify Cuttings (decision 6) |
| FN-05 | Preselect Today for new Journal entries (UX-DATE-001 decision D1, approved) |
| FN-06 | Verify the empty-database first run and fix what it shows |
| DOC-01 | One official installation guide for portable Compose; source-build and controller guides labelled per decision 3 |
| DOC-02 | Feature reconciliation and the release-scope manifest ([specification](release-target-schema-followup.md)) |
| DOC-03 | Correct the listed stale statements |
| DOC-04 | An end-user guide, proven by an unassisted trial |
| DOC-05 | Changelog, versioning policy and a vulnerability reporting channel |
| REL-01 | A release-candidate and stable channel in the release tooling |
| REL-02 | The real-host runs for G-INSTALL, G-UPGRADE and G-RESTORE |
| REL-03 | Release candidate, soak and release |

### 2. Required workflow enablers

These do not change the product. They are required because the mandatory work is delivered
through the development workflow, and they are not release gates in themselves.

| ID | Work |
| --- | --- |
| WF-01 | Stop idle Quality networks from consuming Docker address pools |
| WF-02 | Separate product-wide verification from workflow verification, without narrowing any product check |
| WF-03 | Own tests by directory and run the inventory check before the gate |
| WF-04 | A documented batch integration profile with provenance and retirement |
| WF-06 | A report-then-confirm command to retire resources of finished work |
| WF-07 | Human-readable WF-04 batch PR titles from a reviewed manifest summary |
| WF-09 | Exactly two tracked Compose files; workflow stacks derived from `compose.dev.yaml` at run time ([ADR 0008](../decisions/0008-self-initializing-single-compose.md)) |

### 3. Optional PRE-1.0 improvements

Wanted, not required. No mandatory gate depends on any of them. Each may be deferred by a
scope-change record, and a gate clause that mentions one states what applies when it is deferred.
The operator ruled explicitly on ENG-02, ENG-03 (confirmed optional / `best-effort`, 2026-11-22),
FN-02, FN-04 and DOC-06, and on ENG-04, ENG-06 and FN-07 (2026-12-26).

| ID | Work | Note |
| --- | --- | --- |
| BOTANY-003 | Local WCVP profile enrichment (`origin_distribution` proposals, catalogue empty-only fill, display-only traits) and generic text-field provenance foundation | Re-scoped 2026-12-05 (Option A) from `post-1.0` to `best-effort`; offline WCVP half (`ENRICHMENT-004` builds online enrichment on the same provenance tables) |
| ENRICHMENT-005 | Automatic enrichment from a source registry (local WFO and WCVP on identity save, Sources panel, per-record exclusion, per-source switches) | Registered 2026-12-12 (production feedback P7, P8, P16); [ADR 0022](../decisions/0022-automatic-enrichment-sources.md) |
| ENRICHMENT-006 | Online automatic enrichment sources (GBIF, Wikidata, Wikipedia, Wikimedia Commons) behind one off-by-default owner switch, one-time prompt, languages and Commons photo review | Registered 2026-12-13 (batch 17d2); [ADR 0024](../decisions/0024-online-enrichment-sources.md) |
| ENRICHMENT-007 | Cross-identity Enrichment page under Explore: per-source status table, URL filters, chunked bulk run with progress/cancel, and To review tab with Taxonomy links and Commons photo actions | Registered 2026-12-13 (batch 17d2, operator decision 2026-12-12) |
| ENG-02 | Baseline security headers in the bundled nginx | |
| ENG-03 | A test that every route requires authentication | Confirmed optional (`best-effort`) by operator decision on 2026-11-22 |
| ENG-04 | Request identifier logging and an unhandled-error log | Delivered (`best-effort`); activates G-DIAG's logging clause |
| READ-CACHE-001 | On-device read cache for collection reads, per server and user, marked outdated by a write and cleared on sign-out | Registered 2026-12-12 (Phase 2 slice f of `docs/design/mobile-ux-001/phase2-plan.md`) |
| OFFLINE-READ-001 | Today, lists and pages already opened stay readable without a connection, read-only | Registered 2026-12-23 (`best-effort`; no migration) |
| OFFLINE-PACK-001 | The Android app keeps the whole collection and small photos for use without a connection | Registered 2026-12-26 (`best-effort`; no migration) |
| OFFLINE-ACTIONS-001 | Journal entries, care and completed activities recorded without a connection are sent exactly once | Registered 2026-12-26 (`best-effort`; migration 0067) |
| OFFLINE-ACTIONS-002 | Moves, new sowings and germination counts recorded without a connection are sent exactly once | Registered 2026-12-27 (`best-effort`; no migration; [ADR 0031](../decisions/0031-offline-moves-sowings-germination.md)) |
| KPI-NO-REMOUNT-001 | Steady detail KPI/Journal counts without remount flicker, plus overview cache invalidation and midnight Today fallback | Registered 2026-12-13 (depends on `READ-CACHE-001`) |
| ASYNC-STATE-001 | One loading model: skeletons sized like the content, last value kept on refresh and failure, previous page kept during a section change, one connection indicator, one announcer | Registered 2026-12-22 (`best-effort`; depends on `KPI-NO-REMOUNT-001`; beta.15 wave 3b, no migration) |
| TODAY-PANEL-001 | Today opens without the side panel of section links; other sections keep the panel as the user left it | Registered 2026-12-22 (`best-effort`; depends on `SHELL-A11Y-001` and `ASYNC-STATE-001`; no migration) |
| ENG-06 | A real-browser smoke test on the production images | May be deferred past 1.0 (2026-12-26) |
| FN-02 | Sorting in the Seeds, Sowings and Plants directories | |
| FN-03 | Watering and feeding Journal kinds | Delivered with `CARE-BULK-001` (migration `20261125_0049_event_care_kinds.py`; evidence in [`care-bulk-001.md`](evidence/care-bulk-001.md)) |
| FN-04 | Searchable pickers for large reference lists | |
| SHELL-A11Y-001 | Shell accessibility and navigation: page titles, focus on navigation, skip link, one main landmark, heading order, not-found pages, rail as navigation with a Settings overview, phone header title, palette ranks sections first | Registered 2026-12-15 (`best-effort`; UI only, no migration) |
| UI-POLISH-009 | Production feedback and UI audit quick wins: link rows, Edit in a dialog from the detail page, no native confirm dialogs, empty states with actions, list default for Plants and Identities, picker, dialog, popover and layout polish | Registered 2026-12-14 (`best-effort`; three UI slices, no migration) |
| UX-COPY-001 | Copy sweep: "record" only as a verb, one name per concept (Journal entry), ICU plurals and catalogued workspace-home units, matching tab labels and headings, no stray separators; no migration | Registered 2026-12-15 (`best-effort`; catalogue sweep + guard test, no migration) |
| SCHEDULE-UX-002 | Schedule completion adds a Journal entry by default, names every Complete button after its activity, and uses plain wording and ICU count plurals | Registered 2026-12-15 (`best-effort`; no migration) |
| SCHEDULE-003 | Recurring scheduled activities as separate routines, Routines management, quicker Schedule actions with undo, Location bulk care and schedule defaults | Moved from post-1.0 to pre-1.0 by owner decision (2026-12-27, `best-effort`); [ADR 0030](../decisions/0030-schedule-routines.md) |
| MOBILE-NATIVE-001 | Pull to refresh in the Android app, page transitions and swipe actions on rows | Registered 2026-12-23 (`best-effort`; no migration) |
| LABEL-002 | A record's label QR code on screen, from a button beside Actions or the menu, to scan it without printing | Registered 2026-12-19 (`best-effort`; no migration) |
| UI-TOKENS-001 | Resolve undeclared CSS custom properties to semantic tokens, fix Field capture dark-theme contrast, and add a guard test | Registered 2026-12-13 (`best-effort`) |
| UI-GUARDRAILS-001 | Stylelint ratchet, 44px compact touch targets, Theme page and shared appearance control, native-range/Lineage/Abandoned/Import-Export polish, and Taxonomy/Plants density measures | Registered 2026-12-15 (`best-effort`; batch 17g slice E, no migration) |
| UI-FOUNDATIONS-001 | CSS cascade layers, PageFrame, RecordFrame with invariant tab height, explicit button--primary, BotanicalName variants, WorkspaceHome card anatomy, Today type tokens, and updated UI contract/scaffolder | Registered 2026-12-20 (`best-effort`; beta.15 wave 1, no migration) |
| FORM-VALIDATION-001 | One form contract: FormLayout/Field contract for create and edit, errors at their fields with a summary, one action bar, server errors mapped by code and path, FormSteps, no tabs in forms | Registered 2026-12-21 (`best-effort`; beta.15 wave 2, no migration) |
| SETTINGS-UX-001 | One settings contract: SettingsPage, SettingsGroup and SettingRow, the scope of every setting in words, settings in six groups on the overview and side panel, Appearance and Photo storage names, Print labels moved to Collection with only the QR destination left in Settings | Registered 2026-12-22 (`best-effort`; beta.15 wave 3a, no migration) |
| MAPS-DISTRIBUTION-002 | Saved regional GBIF density grid per taxon replacing the raster tile proxy and cache | Registered 2026-12-14 (`best-effort`); [ADR 0025](../decisions/0025-species-distribution-density-grid.md) |
| MAPS-IDENTITY-001 | Wheel and pinch zoom on the three maps of an identity, a Maps tab that fits the window, and one list of native and introduced countries | Registered 2026-12-28 (`best-effort`; no migration) |
| FN-07 | PWA installation verified on physical devices | Deferred (2026-12-26): installation stays labelled experimental |
| RECORD-DELETE-002 | Previewed cascade deletion of a material record and its dependents, typed confirmation | Registered 2026-12-12 (design approved 2026-12-08); [ADR 0023](../decisions/0023-previewed-cascade-deletion.md) |
| DOC-06 | Documentation reorganisation and archive | |

### 4. Deferred to POST-1.0

- **WF-08**, removal of duplicated post-merge CI runs. Deferred: exact-main CI evidence and the
  release safeguards do not yet justify removing the duplicate jobs.
- **Product themes:** plant health workflow; contextual entity timelines;
  receiving and order lines; calendar export; user-provided phylogeny. Recurring care plans were
  moved from post-1.0 to pre-1.0 by owner decision (2026-12-27) as `SCHEDULE-003` (`best-effort`).
- **Feature entries:** PHYLOGENY-001 (source-blocked), BOTANY-004,
  EVENT-003, TUBER-001, WEATHER-001, REMINDER-001, ANALYSIS-001, TRANSFER-001, INTEGRATION-001,
  SECURITY-003, DASHBOARD-CUSTOMIZATION-001 and **GOLDEN-REFERENCE-001**.
- **Platform:** an HTTP API compatibility promise beyond the stable subset declared by API-001;
  botanical matching beyond the read-only foundation; certification of a real `linux/arm64` host. Full offline use was moved from post-1.0 to pre-1.0 by owner decision (2026-12-24
  and 2026-12-25); its first stage is OFFLINE-PACK-001 and OFFLINE-ACTIONS-001.

None of these becomes a release dependency without a scope change. The themes stay described in
the [product roadmap](../product/product-roadmap.md).

### 5. Not release deliverables

| Class | Certification policy |
| --- | --- |
| **Internal foundation** | Delivered code with no user-facing surface. It is exempt from user-facing feature-completion certification. It is not exempt from regression and security verification: its tests run in the canonical gate, and any route or interface later added on top of it falls under the ordinary authentication and gate rules. BOTANICAL-MATCH-1A is the only entry in this class. |
| **Tooling** | Development workflow and test data. Its status does not gate the release. |
| **Historical record** | Audit or design records with no product deliverable. Closed without certification. |
| **Best-effort** | The controller bundle (decision 3). Kept and not certified. *Withdrawn on INSTALL-001 delivery ([ADR 0008](../decisions/0008-self-initializing-single-compose.md)).* |

## Release gates

Each gate is evaluated on one release-candidate commit and recorded under
`docs/release/evidence/` with the commit, host, dataset, command or procedure, result and the
operator's acceptance. A gate without a record is not met. No gate has a record at the baseline.

Every gate below is mandatory. Where a clause concerns an optional task, the clause says so and
says what applies when the task is deferred; a deferred optional task never fails a gate.

| Gate | Acceptance criterion | Verification method |
| --- | --- | --- |
| G-SCOPE | In the feature reconciliation regenerated for the candidate: every entry with target "PRE-1.0 certify" is `verified` or has a recorded exception approved by the operator; every "PRE-1.0 release work" entry is closed or has a recorded disposition; no entry with either target is `in_progress`. Entries classed internal foundation, tooling, historical record, best-effort or POST-1.0 do not count. | The reconciliation; `scripts/check-features.py` passes. |
| G-VERIFY | The candidate commit has a fresh full canonical receipt with no reused stages, and the protected checks are green on that commit. | `env -u REUSE FRESH=1 make verify-full`; `feature-tree-fingerprint.py verify`. |
| G-MIGRATE | An empty database reaches the candidate head (after the migration squash decided 2026-12-25, one initial migration). A database at the schema head of the last published beta, holding data, reaches the candidate head through the documented upgrade/conversion procedure. The application refuses to start on any other revision. | Migration cycle; one recorded upgrade from the upgrade baseline below; `florabase.db.release_schema`. |
| G-INSTALL | On a host that has never held the source, the published assets are downloaded and verified, and the [installation guide](../operate/installation.md) is followed without any step outside it, ending in a healthy stack, a bootstrapped owner, a sign-in, one created record and one uploaded photo. | Recorded run on one clean Linux host and on the operator's Synology host. |
| G-UPGRADE | From the upgrade baseline with data: paired backup, PostgreSQL 18 to 19 conversion (where upgrading from a PostgreSQL 18 beta to PostgreSQL 19.0, decision 9), explicit schema upgrade, healthy stack. Then rollback by restoring the pre-upgrade pair with the previous images into fresh paths. Records and media digests match the source. | Recorded run on a real host. |
| G-RESTORE | A paired backup restored into an isolated project has the same Alembic revision, per-table row counts and attachment digests as the source, and the owner can sign in and open an original. | Recorded drill; `attachment_artifacts.py verify`. |
| G-SEC | (1) A recorded review of the candidate's routes lists every route that does not require authentication, and the list is exactly sign-in, health and readiness. *If optional ENG-03 is delivered, its test replaces the review.* (2) The image scan has no high or critical finding without a written disposition. (3) Only the frontend port is published. (4) The owner can change the password and recover from a lost one (ENG-01). (5) A vulnerability reporting channel is published (DOC-05). (6) *If optional ENG-02 is delivered, its headers are present; if it is deferred, the deferral is recorded and the installation guide's proxy example carries the headers.* | The review or test; the release workflow's scan; a port probe from a second host; `SECURITY.md`. |
| G-DATA | The Golden baseline verifies on the candidate images. For all eight CSV kinds, exporting and re-importing into an empty collection, after replacing UUID references with the exported labels, returns every documented import column unchanged, formula-protected text included. Exceptions: `record_ref`, `import_key`, the two seed-lot producer references and export-only columns. | `golden_dataset.py verify-baseline`; the all-kinds CSV round-trip integration test. |
| G-CORE | The core acceptance script below passes on the candidate images, starting from an empty database. No open critical or high functional defect. | Recorded operator pass. *If optional ENG-06 is delivered, its test covers the steps it automates.* |
| G-UX | For every entry of the frozen [page inventory](page-inventory-v2.md) (version 2, re-compared at rc.1 when the offline pages exist): no horizontal scroll at 390, 1024 and 1440 px; every control is operable by keyboard with visible focus; dialogs trap and return focus; the shipped themes meet 4.5:1 text contrast; the page is usable at 200 % zoom. | Recorded matrix naming the inventory version and the candidate commit. |
| G-DIAG | The installation guide's troubleshooting covers a wrong origin, a schema revision mismatch, an unhealthy container, bind-mount permissions and a lost password, and each case was reproduced once and resolved using only the guide. *If optional ENG-04 is delivered, every server error is logged with an identifier that the interface shows; if it is deferred, this clause does not apply.* | Documentation review and the reproduction record. |
| G-PERF | The measurement protocol in [PERF-001](../performance/PERF-001.md) is re-run on the candidate images with the Golden COMPREHENSIVE dataset. The operator sets thresholds and the supported collection size from those results, and the candidate meets them. | Published measurements and the operator's recorded thresholds. Until then no threshold exists (decision 7). |
| G-DOCS | The README, installation, upgrade, backup and restore, troubleshooting, user guide, changelog, versioning policy and data-source notes exist, match the candidate, and were the only instructions used in G-INSTALL, G-UPGRADE and G-RESTORE. | Those runs; a link check. |
| G-DIST | The tag, images, Compose asset and release manifest identify the same commit; attestations verify; every version surface agrees. | The protected release workflow and its checks, applied to the release-candidate channel. |
| G-SOAK | The operator's real collection runs on a release candidate for 14 days with no data-loss incident and every incident triaged. The period includes one full restart of the Synology host and one crash of the containers, with records and photos intact afterwards. A meaningful incident or unresolved risk extends the period (decision 8). | The operator's log. |

### Upgrade baseline

The upgrade baseline for G-MIGRATE and G-UPGRADE is the last beta that is published when the
release candidate is cut. At the scope baseline that is **`v0.1.0-beta.5`** (commit `4c845b1`),
whose Alembic head is `20261013_0042`; `main` was then at `20261110_0047`. If a later beta is
published before the candidate, it becomes the baseline and the gate record names it.
`v0.1.0-beta.6` (commit `3552b3d`, Alembic head `20261110_0047`) was published on 2026-11-21
([publication record](evidence/beta-6-publication.md)). `v0.1.0-beta.7` (commit `1126c03`, Alembic
head `20261110_0047`) followed the same day ([publication record](evidence/beta-7-publication.md)).
`v0.1.0-beta.8` (commit `c4ffd63`, Alembic head `20261110_0047`) was published on 2026-11-23
([publication record](evidence/beta-8-publication.md)). `v0.1.0-beta.10` (commit `4111ed8`, Alembic
head `20261125_0050`) was published on 2026-11-27
([publication record](evidence/beta-10-publication.md)). `v0.1.0-beta.11` (commit `524da27`,
Alembic head `20261125_0050`) was published on 2026-11-28
([publication record](evidence/beta-11-publication.md)). `v0.1.0-beta.12` (commit `b5a1d7c`,
Alembic head `20261129_0054`) was published on 2026-12-05
([publication record](evidence/beta-12-publication.md)). `v0.1.0-beta.13` (commit `b7f497b`,
Alembic head `20261205_0055`) was published on 2026-12-07
([publication record](evidence/beta-13-publication.md)). `v0.1.0-beta.14` (commit `672be82`,
Alembic head `20261214_0061`) was published on 2026-12-19
([publication record](evidence/beta-14-publication.md)). `v0.1.0-beta.15` (commit `283a0f3`,
Alembic head `20261220_0063`) was published on 2026-12-22
([publication record](evidence/beta-15-publication.md)). `v0.1.0-beta.16` (commit `e3402c6`,
Alembic head `20261220_0063`) was published on 2026-12-24
([publication record](evidence/beta-16-publication.md)). `v0.1.0-beta.17` (commit `bc27692`,
Alembic head `20261224_0066`) was published on 2026-12-25
([publication record](evidence/beta-17-publication.md)). `v0.1.0-beta.18` (commit `667c741`,
Alembic head `20261224_0066`) was published on 2026-12-26
([publication record](evidence/beta-18-publication.md)). `v0.1.0-beta.19` (commit `730c59a`,
Alembic head `20261226_0068`, the first release for `linux/arm64` too) was published on 2026-12-27 and is the
current baseline under this rule ([publication record](evidence/beta-19-publication.md)).

### Core acceptance script (G-CORE)

No step depends on an optional task.

1. Empty database: sign in, see a usable empty Today, follow the path to a first record. The first sign-in guided tour starts, and can be stepped through or skipped without blocking the first record.
2. Botanical identity, profile and a manual native range.
3. Supplier, order and a seed lot with partial and unknown values.
4. Sowing, germination observation, plant and plant group, extraction and a supported reversal.
5. Journal entry: a new entry opens with Today selected; record one with Today, one with
   Another date and one with Date unknown; photo upload; primary photo.
6. Bulk move; label print preview and QR lookup.
7. Schedule an activity, complete it, and see Today reflect it.
8. Harvest, stored material and a new seed lot; the lineage view shows the chain.
9. Search, filters and a Saved View; CSV export and import preview.
10. Session expiry during an edit and a server stop during a save: an error is shown and nothing is lost.
11. Change the password and sign in with the new one.
12. Cuttings: a material lot through rooting to an established plant, including a failed and a still-unknown attempt (decision 6).

13. **Personal access token and stable API:** create a personal access token in Settings → Account, read and write a record through the documented stable `/api/v1` subset using that token, and revoke it (confirming subsequent requests are rejected).
14. **Android app, QR scan and offline field capture:** in the Florabase Android app, sign in to the server, scan a record's QR code, read previously opened pages without a connection, record an entry offline, reconnect, and send what was recorded to the server.
15. **Online enrichment and About tab:** enable online enrichment in Settings → Data sources, run one online enrichment on a botanical identity, review a suggestion, and verify the resulting content and attribution in the identity's About tab.

## Certification of delivered features

Thirty-eight entries are on `main`, in scope and not `verified` ("PRE-1.0 certify" in the
reconciliation). ENG-01 and BRAND-01 were delivered after the reconciliation and are classed
`certify` by scope-change records, so the manifest has forty. None of them is certified by this
scope. The strategy is:

1. **One entry at a time.** Each entry is certified against its own acceptance criteria. There
   is no blanket promotion.
2. **Evidence mapping first.** For each entry, a row per acceptance criterion names the evidence:
   a test in the tree that the canonical gate runs, a step of the G-CORE record, an entry of the
   G-UX record, or a new focused check. A gate record counts for a criterion only when the row
   states which part of the record exercises it.
3. **On the candidate.** The evidence must hold for the release-candidate commit. Evidence
   recorded for an earlier tree counts only if the row states why it still applies.
4. **Recorded gaps.** A criterion with no evidence keeps the entry at its current status, and
   G-SCOPE then requires either the missing evidence or an operator-approved exception.
5. **Owner.** The mapping is delivered as a documentation change under `docs/release/evidence/`
   and reviewed independently before any status changes.

Entries with an active writer, Cuttings in particular, are certified by that writer's own
handoff and are not edited from outside it.

A criterion that later operator-approved work made untrue as written is certified against the
wording in the [acceptance-criterion restatements](restatements-v1.md). Only a confirmed row
applies. A proposed row leaves the original wording in force until a scope-change record
confirms it. The per-entry mappings are under
[`evidence/certify/`](evidence/certify/README.md), and the gate records use the
[G-UX](evidence/g-ux-template.md) and [G-CORE](evidence/g-core-template.md) templates.

## Legacy version references

These entries and documents were written for the beta or for a 0.1.0 release. Their text is
history and is not rewritten to say 1.0. This table is how the scope tracks them.

| Where | Reference | Treatment |
| --- | --- | --- |
| `features.json` RELEASE-001 | "first distributable Florabase 0.1.0 release"; "application version 0.1.0" | Text unchanged. Superseded for 1.0 by the gates above (decision 1). The entry is re-scoped or closed with the release-target schema. |
| `features.json` BETA-IMAGE-001 | "release for v0.1.0-beta.1" | Text unchanged. A genuine beta milestone; images are published through beta.5. Its pipeline feeds G-DIST. |
| `features.json` BETA-ACCEPTANCE-001 | "Accept v0.1.0-beta.1"; "a proposed seven-day … soak" | Text unchanged. It governs admission of the private beta only. Its seven-day proposal does not satisfy and does not shorten G-SOAK, which is 14 days on a release candidate (decision 8). |
| `docs/beta-foundation-001.md` | Beta acceptance contract, including the seven-day soak proposal | Unchanged and retained as the beta contract. Not part of the 1.0 gates. |
| `docs/release/history/product-roadmap-2026-11-11.md` | PRE-0.1 freeze path and v0.1.0 gates | Archived unchanged. |
| `docs/portable-installation.md`, `docs/installation.md` | `v0.1.0-beta.6` | Corrected at publication under DOC-03. |

## UX-DATE-001 decision D1

**Decided: a new Journal entry opens with Today selected.**

The question was whether Today is preselected in the Journal composer or the user must choose.
The alternatives were (a) nothing selected, with saving refused until a choice is made, and
(b) Today preselected. The design handoff recommended (a), and the code delivered in #177
implements (a) as the default of the `newEntryDateChoice` prop in
`frontend/src/events/OccurrenceDateChoice.tsx`. The operator approved (b).

The interface is not changed by this documentation. The change is task FN-05, assigned to the
functional batch, with these requirements:

- A new Journal entry defaults to Today.
- The user can explicitly choose Another date or Date unknown.
- Editing an existing entry keeps its stored date and that date's meaning.
- No date changes silently during editing, navigation or draft restoration.
- Focused regression tests cover the default and both alternatives.

## Changing this scope

1. A change is proposed as a record appended to the table below: the date, the affected
   identifier, whether it is added, removed, re-classed or re-targeted, the reason, and what it
   costs or saves.
2. Only the operator approves a record. An agent may propose one and must not act on it first.
3. An approved record is delivered as a documentation change to this file.
4. Work that is not in this file and not covered by an approved record is post-1.0.
5. Deferring an optional improvement needs a record and nothing else.

### Scope-change record

| Date | Identifier | Change | Reason | Approved by |
| --- | --- | --- | --- | --- |
| 2026-11-13 | — | Scope established with decisions 1–8 | Operator approval of the pre-1.0 audit direction | Operator |
| 2026-11-13 | ENG-02, FN-02, FN-04, DOC-06 | Classed optional; explicit deferral permitted | Should-do, not release blockers | Operator |
| 2026-11-13 | WF-08 | Deferred to POST-1.0 | Exact-main CI evidence and release safeguards do not justify removing duplicate jobs yet | Operator |
| 2026-11-13 | BOTANICAL-MATCH-1A | Classed internal foundation | No user-facing surface; regression and security verification retained | Operator |
| 2026-11-13 | FN-05 / UX-DATE-001 D1 | Decided: Today preselected for new Journal entries; implementation assigned to the functional batch | Operator decision | Operator |
| 2026-11-15 | DOC-02 | Decided: release targets are stored in the versioned manifest `docs/release/scope-v1.json` with the eight reconciliation classes; feature status stays only in `features.json`. No classification changes | Operator decision DOC-02 option B; closes the open point of the schema follow-up | Operator |
| 2026-11-15 | ENG-01, RELEASE-SCOPE-001, DOC-01, DOC-03, DOC-05 | Classes for the manifest: ENG-01 is `certify`; RELEASE-SCOPE-001, DOC-01, DOC-03 and DOC-05 are `release-work`, each from when it is in `features.json`. No status changes | ENG-01 is an implemented, user-facing feature on `main` whose certification must verify its criteria and evidence, including the applicable G-CORE check | Operator |
| 2026-11-15 | DOC-02 | Sequencing: the checker's release-candidate rule (`--release-candidate`) is delivered with the manifest in step 2; wiring it into the release rehearsal stays step 3 with REL-01. No classification changes | Operator approval, on condition that the flag is opt-in, leaves ordinary verification unchanged and is not wired into release tooling | Operator |
| 2026-11-15 | BRAND-01 | Added to the scope with class `certify`. No status change | Delivered in #186 without a scope record; user-facing artwork that ships in 1.0 and is certified against its own criteria | Operator |
| 2026-11-16 | UI-SYSTEM-001 | Restatement R24 of criterion 4 ([restatements](restatements-v1.md#confirmed-supersessions)): Today shows up to four distinct randomly selected Plant records, with truthful image attribution and responsive layout. The eight-photo grid is not restored. No status change; the other criteria are not waived, and selection, Plant links, image fallback and responsive presentation are still to be verified on the candidate | Consistent with the approved Today A — Operational design (2026-11-12), delivered in #177 | Operator |
| 2026-11-16 | CERT-01, CERT-02, CERT-03, CERT-04 | Registered with class `tooling` as the Batch 03 source identifiers: certification documentation (CERT-01), frontend certification regressions (CERT-02), Harvest certification regressions (CERT-03) and the scaffold verification gate (CERT-04). No new mandatory requirement, no reclassification of existing entries, no status change of any certification item | Each WF-04 source needs a feature identifier; these add evidence and checks and do not change the product | Operator |
| 2026-11-17 | WF-07 | Registered as a required workflow enabler: human-readable WF-04 batch PR titles from a reviewed manifest summary. No `features.json` entry, like WF-01 to WF-06; delivered by source WF-07 in Batch 04. No status or class change | Batch PR titles listing commit hashes are unreadable for review; the change affects the workflow only | Operator |
| 2026-11-17 | CERT-05 | Registered with class `tooling` as the Batch 04 source identifier for release-evidence reconciliation of BETA-IMAGE-001 and beta-postgres-repro-001. No status change of any other entry; supersessions and status moves it recommends need separate operator acceptance | Each WF-04 source needs a feature identifier; the record adds evidence and does not change the product | Operator |
| 2026-11-21 | INSTALL-001 | Added with class `release-work` and status `planned`: one self-initializing production `compose.yaml` per [ADR 0008](../decisions/0008-self-initializing-single-compose.md). It amends decision 3, withdraws the controller bundle on delivery and supersedes the PORTABLE-COMPOSE-001 description, criteria 2 and 3 and the upgrade part of criterion 4 (restatement recorded on delivery). It is a new release-candidate blocker until delivered, making nine | Operator decision: the installation must be one Compose deployable in a manager such as Dockhand, without host commands | Operator |
| 2026-11-21 | WF-09 | Registered as a required workflow enabler: exactly two tracked Compose files (`compose.yaml`, `compose.dev.yaml`); workflow stacks are derived from `compose.dev.yaml` at run time. No `features.json` entry, like WF-01 to WF-07. No status or class change | Fifteen tracked Compose files make the authoritative one unclear | Operator |
| 2026-11-21 | CUTTING-001, UI-SYSTEM-001 | RC-SEQ-01 resolved: both move from `in_progress` to `implemented`, not `verified`; `verified` requires formal `G-CORE` and `G-UX` acceptance on RC images and operator acceptance. U02 accepted for the non-Preview clauses of `UI-SYSTEM-001 #9` subject to RC `G-UX`; UI-FLICKER-001 observations become `G-UX` measurement items. No class change ([decision record](evidence/uat-operator-feedback-intake.md#operator-decisions-recorded-2026-11-21)) | The release-candidate check blocked protected RC publication on certification that can only happen on RC images | Operator |
| 2026-12-08 | MOBILE-001, MOBILE-002, MOBILE-003, MOBILE-004, MOBILE-005, BOTANY-003 | MOBILE-001 to MOBILE-005 move from `post-1.0` to `best-effort`, like MOBILE-006, FIELD-CAPTURE-001 and FIELD-OUTBOX-001. BOTANY-003 moves from `post-1.0` to `best-effort` (status `implemented`) after its 2026-12-05 re-scope to local WCVP profile enrichment. QR quick capture (MOBILE-005) and Schedule reminders (MOBILE-004) leave the deferred themes; full offline sync, calendar export and REMINDER-001 stay deferred. No certification requirement is added | All six are delivered on `main` or on the BOTANY-003 branch; the `post-1.0` class contradicted their status (docs audit 2026-12-08) | Operator |
| 2026-12-04 | API-001 | Decision 4 amended: 1.0 declares a stable subset of `/api/v1` (operations marked `x-florabase-stability: stable`, listed in [public-api.md](../reference/public-api.md)) reached with personal access tokens, under the compatibility rule of [ADR 0021](../decisions/0021-public-api-and-personal-access-tokens.md). Registered with class `best-effort`. No other entry changes | SemVer needs a declared public API; scripts and other tools need a supported way in without the UI | Operator |
| 2026-12-12 | ENRICHMENT-005 | Registered with class `best-effort`: saving a botanical identity runs every enabled local source (WFO, WCVP) that fills only empty values; doubtful matches wait in Needs review with a plain reason ([ADR 0022](../decisions/0022-automatic-enrichment-sources.md)). No other entry changes; `ENRICHMENT-004` becomes the first online source of the same registry in batch 17d2 | The owner asked for one form that matches every source by itself (production feedback 2026-12-12, P7, P8, P16) | Operator |
| 2026-12-13 | ENRICHMENT-006 | Class `best-effort`: adds GBIF, Wikidata, Wikipedia, and Wikimedia Commons to the enrichment source registry behind one off-by-default owner switch, a one-time post-sign-in owner prompt, configurable languages, background execution, CC BY-SA 4.0 provenance, and reviewable Commons photo suggestions ([ADR 0024](../decisions/0024-online-enrichment-sources.md)). | Extends ENRICHMENT-005 point 6 for batch 17d2 | Operator (2026-12-26) |
| 2026-12-13 | ENRICHMENT-007 | Class `best-effort`: adds the cross-identity Enrichment page under Explore with server-paginated per-source status overview, chunked owner-only bulk execution with progress and cancel, and a To review tab with Taxonomy links and Commons photo actions. | Closes the quick-add/CSV-import enrichment gap (operator decision 2026-12-12, batch 17d2) | Operator (2026-12-26) |
| 2026-12-13 | RELEASE-SEMVER-001 | Class `best-effort`: generalizes release tooling SemVer validation and ordering to `MAJOR.MINOR.PATCH(-rc.N)?` after 1.0, adds `mobile/package.json` to `inputs()` cross-checks, and adds the idempotent `set-version` subcommand and `make release-set-version` target. | Prevents release-critical tooling edits on the first post-1.0 hotfix and removes hand-editing drift across all 9 version surfaces (org audit 2026-12-08, batch 17e) | Operator (2026-12-26) |
| 2026-12-13 | ENTRY-FLOW-001 | Added with class `best-effort`: unified event-oriented `+ Record` entry flow (`#/record`) with atomic `POST /api/v1/entry/acquire`, removing duplicate creation menus and folding in UX-02, UX-10, UX-12, UX-15, UX-23 and tag-pinned Help/export docs links. | Unified single-entry recording UX alongside `MOBILE-UX-001` slice d (batch 17e) | Operator (2026-12-26) |
| 2026-12-14 | UI-POLISH-009 | Class `best-effort`: production feedback and UI audit quick wins delivered in three UI slices (lists and edit dialog, forms and pickers, layouts); no migration. | Production feedback and UI audit (A1-A10, batch 17f) | Operator (2026-12-26) |
| 2026-12-15 | SHELL-A11Y-001 | Class `best-effort`: shell accessibility and navigation (UX-01, UX-03, UX-30, UX-31, UX-40 to UX-44, F-08, F-29); UI only, no migration. | UI audit, batch 17g branch B | Operator (2026-12-26) |
| 2026-12-15 | SCHEDULE-UX-002 | Class `best-effort`: completing a planned activity on an active plant or group adds a Journal entry by default (Mark done only stays available), every Complete button names its activity, Schedule copy uses Journal entry and ICU plurals; no migration or API change. | UX review 2026-12-13 items UX-11, UX-45, UX-48 and UX-61 (batch 17g) | Operator (2026-12-26) |
| 2026-12-19 | LABEL-002 | Class `best-effort`: seed lots, plants, plant groups and stored material show their label QR code in a dialog; UI only, no migration. | Owner request 2026-12-19 | Operator (2026-12-26) |
| 2026-12-19 | Decision 4 | Amended: from `0.1.0-beta.15`, the Android app and the server are compatible within one release series (betas, 1.x with its release candidates, 2.x) with the basic functions of the older side; across series compatibility is not guaranteed and the app says so ([versioning](../operate/versioning.md#android-app-and-server)). No entry or class changes; no promise to outside clients | The app and the server are updated separately (owner decision 2026-12-19) | Operator |
| 2026-12-20 | UI-FOUNDATIONS-001 | Class `best-effort`: CSS cascade layers, PageFrame, RecordFrame + RecordTabs, explicit button--primary, BotanicalName variants, WorkspaceHome card anatomy, Today type tokens, rewritten UI contract and updated ui-page scaffolder; UI only, no migration or API change. | Beta.15 UI foundations wave 1 (UX-50 to UX-57, F-24, F-41, F-44) | Operator (2026-12-26) |
| 2026-12-21 | FORM-VALIDATION-001 | Class `best-effort`: one FormLayout/Field contract for create and edit, errors at their fields with a summary, one action bar, server errors mapped by code and path, FormSteps, no tabs in forms; UI only, no migration or API change. | Beta.15 forms wave 2 | Operator (2026-12-26) |
| 2026-12-22 | ASYNC-STATE-001 | Class `best-effort`: one async state model with skeletons, last value kept on refresh and failure, previous page kept during a section change, one connection indicator, one announcer; UI only, no migration or API change. | Beta.15 loading states wave 3b | Operator (2026-12-26) |
| 2026-12-22 | TODAY-PANEL-001 | Class `best-effort`: today opens without the side panel of section links; other sections keep the panel as the user left it; UI only, no migration or API change. | Operator request 2026-12-22 | Operator (2026-12-26) |
| 2026-12-22 | SETTINGS-UX-001 | Class `best-effort`: one settings contract: SettingsPage, SettingsGroup and SettingRow, the scope of every setting in words, settings in six groups on the overview and side panel, Appearance and Photo storage names, Print labels moved to Collection with only the QR destination left in Settings; UI only, no migration or API change. | Beta.15 settings wave 3a | Operator (2026-12-26) |
| 2026-12-23 | OFFLINE-READ-001 | Class `best-effort`: read-only copies of Today, lists and opened pages in IndexedDB, with a notice of their age; the offline request gate stays locked; UI only, no migration or API change. | Operator request 2026-12-23 | Operator (2026-12-26) |
| 2026-12-23 | MOBILE-NATIVE-001 | Class `best-effort`: pull to refresh, page transitions and row swipe actions on phones; UI only, no migration or API change. | Operator request 2026-12-23 | Operator (2026-12-26) |
| 2026-12-25 | POSTGRES-19-001 | Proposed class `release-work`: PostgreSQL 19.0 (`19.0-alpine3.25-florabase.1`) with automatic non-destructive 18-to-19 dump-and-restore conversion inside `db`, guarded `make dev-postgres-upgrade`, and `SCAN/SMOKE` conversion gate ([ADR 0028](../decisions/0028-postgresql-19-automatic-conversion.md)). Beta.18, `1.0.0-rc.1`, and `1.0` ship on PostgreSQL 19.0 (19.1+ arrives later); no Alembic migration. | Owner decisions 2026-12-24 and 2026-12-25 | Proposed (awaiting operator confirmation) |
| 2026-12-24 / 2026-12-25 | Decision 10 (Offline use) | Full offline use moves from post-1.0 to pre-1.0 (planned for beta.19 and beta.20; not yet on `main`). | Owner decision (2026-12-24 and 2026-12-25) | Decided by owner (2026-12-24 / 2026-12-25) |
| 2026-12-25 | Decision 9 (PostgreSQL 19.0 & rc.1 date) | `1.0.0-rc.1` is cut before 11 February 2027 on PostgreSQL 19.0; neither `rc.1` nor `1.0` waits for 19.1. G-UPGRADE includes the PostgreSQL 18 to 19 conversion. | Owner decision (2026-12-25) | Decided by owner (2026-12-25) |
| 2026-12-25 | Decision 11 (Migration squash) | All Alembic migrations are squashed into one initial migration after the last beta and before `1.0.0-rc.1`. | Owner decision (2026-12-25) | Decided by owner (2026-12-25) |
| 2026-12-26 | Decision 12 (Kew synonyms & introduced countries) | WCVP synonyms and introduced countries go in before `1.0.0`. | Owner decision (2026-12-26) | Decided by owner (2026-12-26) |
| 2026-12-26 | Decision 13 (Public demo) | The public demo comes out with `1.0.0` and does not hold `1.0.0-rc.1`. | Owner decision (2026-12-26) | Decided by owner (2026-12-26) |
| 2026-12-26 | RELEASE-001 | Re-classed from `release-work` to `record` (keep status `planned`). See [`beta-entries-disposition-v1.md`](evidence/beta-entries-disposition-v1.md#11-release-001-planned-release-work). | Written for 0.1.0; every criterion is superseded by an active v1.0.0 gate (Decision 1) | Operator (2026-12-26) |
| 2026-12-26 | BETA-IMAGE-001 | Status moved from `in_progress` to `implemented` (keep class `release-work`). See [`beta-entries-disposition-v1.md`](evidence/beta-entries-disposition-v1.md#12-beta-image-001-in_progress-release-work) and [`cert-05.md`](evidence/cert-05.md). | Paired GHCR publication pipeline delivered and verified through `v0.1.0-beta.17`; 1.0 covered by `G-DIST` | Operator (2026-12-26) |
| 2026-12-26 | beta-postgres-repro-001 | Status moved from `in_progress` to `implemented` (keep class `release-work`). See [`beta-entries-disposition-v1.md`](evidence/beta-entries-disposition-v1.md#13-beta-postgres-repro-001-in_progress-release-work) and [`cert-05.md`](evidence/cert-05.md). | Hosted rehearsal pipeline delivered and passing through `v0.1.0-beta.17`; 1.0 covered by `G-VERIFY` and `G-DIST` | Operator (2026-12-26) |
| 2026-12-26 | BETA-SECURITY-001 | Status moved from `in_progress` to `implemented` (keep class `release-work`). See [`beta-entries-disposition-v1.md`](evidence/beta-entries-disposition-v1.md#14-beta-security-001-in_progress-release-work). | Beta security remediation and tooling delivered; expired 2026-11-03 VEX drafts superseded by fresh rc.1 scans and written dispositions under `G-SEC` | Operator (2026-12-26) |
| 2026-12-26 | BETA-DATA-001 | Re-classed from `release-work` to `record` (keep status `in_progress`). See [`beta-entries-disposition-v1.md`](evidence/beta-entries-disposition-v1.md#15-beta-data-001-in_progress-release-work). | Private-beta onboarding exercise (criteria #1 and #4 not covered by a 1.0 gate); 1.0 uses `G-DATA`, `G-CORE` and `G-SOAK` | Operator (2026-12-26) |
| 2026-12-26 | BETA-ACCEPTANCE-001 | Re-classed from `release-work` to `record` (keep status `planned`). See [`beta-entries-disposition-v1.md`](evidence/beta-entries-disposition-v1.md#16-beta-acceptance-001-planned-release-work). | Beta.1 admission contract superseded by 1.0 gates (`G-INSTALL`, `G-UPGRADE`, `G-RESTORE`, `G-SEC`, `G-CORE`, 14-day `G-SOAK`); surfaces two open host-operation checks (reboot persistence and private RPO/RTO) | Operator (2026-12-26) |
| 2026-12-26 | G-CORE (steps 13–15, step 1 tour) | Additions to the core acceptance script: personal access token + stable API (step 13), Android app QR + offline read + outbox send (step 14), online enrichment + About tab (step 15), and first sign-in guided tour note in step 1. | Covers major delivered features now in the product | Operator (2026-12-26) |
| 2026-12-26 | Page inventory v2 | [page-inventory-v2.md](page-inventory-v2.md) replaces v1 for G-UX (v1 kept untouched as history; v2 re-compared at rc.1 when offline pages exist). | Reflects current routes, settings groups, Record/Field capture and non-routed surfaces on `main` `d4528a34` | Operator (2026-12-26) |
| 2026-12-26 | OFFLINE-PACK-001, OFFLINE-ACTIONS-001 | Class `best-effort`: first stage of decision 10. The app keeps the whole collection; three actions are queued and sent exactly once through one endpoint; migration 0067. | Decision 10 | Proposed (awaiting operator confirmation) |
| 2026-12-26 | ENG-04, ENG-06, FN-07 | Confirmed optional (`best-effort`). ENG-04 is delivered, so the logging clause of G-DIAG applies. ENG-06 may be deferred past 1.0: G-CORE is then recorded from the operator's pass alone. FN-07 is deferred: installing the web app stays labelled experimental, and PWA-001 stays `implemented` | They awaited an explicit ruling | Operator (2026-12-26) |
| 2026-12-26 | R12, R13, R14, R15, R17, R18, R19, R20, R22, R23 | The replacement wordings in [restatements-v1.md](restatements-v1.md) apply. R20 keeps its condition: 3:1 contrast of the selected row in every theme, measured in G-UX. A ruling on wording is not evidence that a criterion is met | Later delivered features superseded the original wording | Operator (2026-12-26) |
| 2026-12-26 | U04, R21 | The Workbench shell is formally adopted, subject to the G-UX pass on the candidate. Exception granted for UI-REDESIGN-EXPLORATION-001 #6, #7 and #8: no retroactive screenshots, migration plan or approval record. R21 is accepted with it | The shell has shipped in every published beta since beta.5 | Operator (2026-12-26) |
| 2026-12-26 | BRAND-01 | The logo and icons in the repository are the approved artwork (criteria #1 to #3); no archive hash list is required | Only the operator can confirm the artwork | Operator (2026-12-26) |
| 2026-12-26 | QA-PROSE-GAP: WCVP-DEFAULT-001 #4, WGSRPD-CROSSWALK-V2 #5, MEDIA-VISUAL-001 #2 | Exception granted: the reviews recorded in `progress.md` and pull requests are accepted, together with the full verification and visual pass on the candidate | No separate report was committed at the time | Operator (2026-12-26) |
| 2026-12-26 | FABLE-DP: FABLE-FIX-CUTTINGS #1, #4 | Decision DP (direct Details instead of Quick Preview) applies to Cuttings too | The criteria still named Quick Preview | Operator (2026-12-26) |
| 2026-12-26 | CV2-06 | Directory filters beyond the species filter are out of scope for 1.0 | Not needed for 1.0 | Operator (2026-12-26) |
| 2026-12-26 | G-SOAK | Added: one full restart of the Synology host and one crash of the containers during the soak, with records and photos intact afterwards. Private backup retention, off-host encryption and key recovery stay in the operator's own runbook and are not a 1.0 gate | Two checks left from BETA-ACCEPTANCE-001 | Operator (2026-12-26) |
| 2026-12-26 | G-DATA | The CSV clause names its exceptions, as in the [CSV guide](../features/tools/import-export.md) | The former clause said that nothing is lost, which is not true of UUID-only references | Operator (2026-12-26) |
| 2026-12-26 | ENRICHMENT-011 | Decided class `best-effort`: local Kew WCVP synonyms and introduced countries on botanical identities, searchable by Kew synonym, read-only collapsible lists and patterned introduced coverage on the identity map; no migration or WCVP index rebuild. | Owner decision 2026-12-26 | Operator |
| 2026-12-26 | ENRICHMENT-012 | Proposed class `best-effort`: About arranges French, German and Spanish Wikipedia articles by topic, with their own health words; no migration or API change. | Owner request 2026-12-26 | Proposed (awaiting operator confirmation) |
| 2026-12-26 | ENRICHMENT-002 | Proposed class `best-effort` instead of `post-1.0`: About fetches and refreshes articles by itself, at most 50 species a day, with pauses between requests; off with online sources off; no migration. | Owner request 2026-12-26 | Proposed (awaiting operator confirmation) |
| 2026-12-26 | SHELL-NAV-001 | Proposed class `best-effort`: every screen is reached without the More list; Sourcing pages move into Collection, and "You and this app" (`#/you`) opens from the person button; UI only, no migration or API change. | Owner choice 2026-12-26 | Proposed (awaiting operator confirmation) |
| 2026-12-26 | MULTIARCH-002 | Proposed class `best-effort`: releases hold `linux/amd64` and `linux/arm64` images, each built and tested natively and joined under one index. The official installation stays `linux/amd64` (decision 3). A release for `linux/amd64` alone remains possible. | Owner request for beta.19 | Proposed (awaiting operator confirmation) |
| 2026-12-27 | TAXONOMY-007 | Proposed class `best-effort`: reading pages for each order, family and genus of the owner's identities (`#/taxonomy/<wfo-id>`) with full Wikipedia articles (via Wikidata `P7715`, migration `20261227_0069`) and a How the levels work guide (`#/taxonomy/levels`); no new navigation item. | Owner scope decision 2026-12-27 for beta.20 | Proposed (awaiting operator confirmation) |
| 2026-12-27 | OFFLINE-ACTIONS-002 | Proposed class `best-effort`: extends `POST /api/v1/offline-actions` with `move`, `sowing_create` and `germination_add` behind `offline-actions-material`; no migration ([ADR 0031](../decisions/0031-offline-moves-sowings-germination.md)). | Owner decision for beta.20 | Proposed (awaiting operator confirmation) |

## History

The roadmap that preceded this scope, including the PRE-0.1 freeze path, the v0.1.0 release gates
and the beta framing, is kept with its text unchanged at
[history/product-roadmap-2026-11-11.md](history/product-roadmap-2026-11-11.md). The beta
acceptance contract remains at [beta-foundation-001.md](../archive/BETA-FOUNDATION-001/beta-foundation-001.md).
