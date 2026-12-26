# Engineering progress

> Earlier milestones through `v0.1.0-beta.6` are archived in [archive/progress-until-beta-7.md](archive/progress-until-beta-7.md). Milestones before the `v0.1.0-beta.10` release preparation are in [archive/progress/v0.1.0-beta.10.md](archive/progress/v0.1.0-beta.10.md), milestones before the `v0.1.0-beta.11` release preparation are in [archive/progress/v0.1.0-beta.11.md](archive/progress/v0.1.0-beta.11.md), milestones before the `v0.1.0-beta.12` release preparation are in [archive/progress/v0.1.0-beta.12.md](archive/progress/v0.1.0-beta.12.md), milestones before the `v0.1.0-beta.13` release preparation are in [archive/progress/v0.1.0-beta.13.md](archive/progress/v0.1.0-beta.13.md), milestones before the `v0.1.0-beta.14` release preparation are in [archive/progress/v0.1.0-beta.14.md](archive/progress/v0.1.0-beta.14.md), milestones before the `v0.1.0-beta.15` release preparation are in [archive/progress/v0.1.0-beta.15.md](archive/progress/v0.1.0-beta.15.md), milestones before the `v0.1.0-beta.16` release preparation are in [archive/progress/v0.1.0-beta.16.md](archive/progress/v0.1.0-beta.16.md), and milestones before the `v0.1.0-beta.17` release preparation are in [archive/progress/v0.1.0-beta.17.md](archive/progress/v0.1.0-beta.17.md). Per-beta rotation started at `v0.1.0-beta.11` release prep (see [workflow/verification-and-gates.md](develop/workflow/verification-and-gates.md#documentation-and-review-artifact-placement)).

## 2026-12-26 — `MULTIARCH-002`: images for amd64 and arm64

- The release is built once per platform on native runners and joined in the protected job
  ([procedure](security/beta-distribution-001/release-publication-preflight.md#two-platforms-one-release)). Release
  manifest version 4 and `release/platform.json` version 2; one PostgreSQL SBOM per platform.
- PostgreSQL `19.0-alpine3.25-florabase.2` pinned for both platforms from two equal captures; it also converts
  databases at `20261226_0067`. This closes the open point of batch `beta19-c`.
- The local release rehearsal for amd64 passed from the build to the joined assets. The hosted rehearsal on this
  change's pull request is the first one for both platforms.
- Not proven: a real ARM installation, 2 GB of memory, and conversion from a published arm64 beta (none exists).

## 2026-12-26 — `MEDIA-HIDE-001`: photos left out of the Media gallery

- New `media_assets.hidden_from_gallery` (migration `20261226_0068`), changed through the existing
  `PATCH /media-assets/{id}`. Only the gallery reads it: records, covers, search and the picker do not.
- Images added on a supplier start hidden, and the migration applies that once to images linked to
  suppliers only. This default is a recommendation awaiting the owner's confirmation.
- `GET /media-assets` gains `visibility` (default `all`) and `hidden_total`; Media saved views gain
  `visibility` (default `shown`).
- An identity cover from an address is saved together with its image or not at all (`save_local_copy`):
  a dead link used to leave a cover and an asset without a picture.
- New identifier, proposed release class `best-effort`; for operator review.

## 2026-12-26 — `MEDIA-HIDE-001`: photos left out of the Media gallery

- New `media_assets.hidden_from_gallery` (migration `20261226_0068`), changed through the existing
  `PATCH /media-assets/{id}`. Only the gallery reads it: records, covers, search and the picker do not.
- Images added on a supplier start hidden, and the migration applies that once to images linked to
  suppliers only. This default is a recommendation awaiting the owner's confirmation.
- `GET /media-assets` gains `visibility` (default `all`) and `hidden_total`; Media saved views gain
  `visibility` (default `shown`).
- An identity cover from an address is saved together with its image or not at all (`save_local_copy`):
  a dead link used to leave a cover and an asset without a picture.
- New identifier, proposed release class `best-effort`; for operator review.
- PostgreSQL packaging revision `florabase.3` replaces the unpublished `.2`, because the conversion must accept
  `20261226_0068`: two equal captures on native amd64 and arm64 runners.

## 2026-12-26 — Native ranges: names that WCVP lists more than once

- Cause: WCVP gave up on any name with more than one record (`wcvp_homonym_ambiguity`), even with one accepted
  record, while WFO already chose it. `accepted_wcvp_homonym` applies the same rule when name and author agree
  with the linked WFO taxon. In WCVP v16, 11,547 repeated names have one accepted record and 33,014 have none.
- The review button opened the WFO recheck, which had nothing to offer. It now opens the native range editor with
  the name filled in and searched (`open_wcvp_review`, `?tab=edit&part=native-range&review=wcvp`).
- `GET .../native-range-enrichment/taxa` returns `link_target`, the accepted taxon to confirm, so results that are
  not accepted can be chosen. Only names without an accepted target stay disabled, with the reason.
- A link confirmed by hand now closes the stored review; while its places are not applied and the range is empty,
  the plant stays listed as `native_range_review`. Catalogue add stores the same WCVP reasons as Recheck
  (`wcvp_review_code`), and the UI also reads the older ones. No migration.
- **Areas to place** has **Add all** for each area with several countries, and one button for the countries of every
  area; in the browser, the 7 areas of *Althaea officinalis* closed with 19 countries added.
- Kew spellings are searched too (hybrid sign, rank marks); names that merely start the same way are folded.
- Browser check with the real WFO and WCVP v16 indexes: *Capsicum baccatum* and *Crassula ovata* linked and filled
  when added; *Raphanus sativus*, *Stevia rebaudiana*, *Citrus limon* and *Hibiscus rosa-sinensis* confirmed by hand.

## 2026-12-26 — Batch `beta19-c`: the collection and the journal without a connection

- Third beta.19 batch, two sources: `feat/offline-stage-1` (`OFFLINE-PACK-001`, `OFFLINE-ACTIONS-001`) and
  `feat/reviewed-release-notes`, which contains `ci/arm64-capture`. One Alembic migration: `0067`.
- The release page starts from a reviewed `release/notes/<version>.md`; publication refuses a missing one.
- The PostgreSQL capture for `linux/amd64` and `linux/arm64` ran twice on GitHub's native runners with equal
  digests, on commit `e78932d5`. It was a trial: nothing was pinned or published, releases stay
  `linux/amd64` for now, and a new pin needs a new capture.
- The conversion check from PostgreSQL 18 compared the two databases after the backend had applied its
  migrations, so the first new migration made it fail. It now compares them before the backend starts.
- Open for the release preparation: revision `0067` is accepted by the PostgreSQL 18 to 19 conversion in
  the image source, but the published `19.0-alpine3.25-florabase.1` accepts `0066` only. Pin a new
  packaging revision before beta.19, or record why `.1` stays.
- After the offline review: space between a notice and the entries in Waiting to send, the usual buttons in
  its edit dialog, and no second announcement of the offline notice when the connection comes back.
- `OFFLINE-PACK-001` and `OFFLINE-ACTIONS-001` are `best-effort`; for operator review.

## 2026-12-26 — `OFFLINE-PACK-001`, `OFFLINE-ACTIONS-001`: offline use, first stage

- Server: `offline_details` (one compact answer for all record pages) and `offline_actions` (ledger,
  migration `0067`), behind the `offline-details` and `offline-actions` capabilities.
- App: `offline-pack/` (whole copy, photos, settings), `offline-actions/` and version 2 of the outbox;
  Journal, Log care and Complete use it connected or not ([ADR 0029](decisions/0029-offline-copy-and-actions.md)).
- Checked on an Android emulator in airplane mode against a UAT instance: cold start, a journal entry, a
  completed activity and care for a place; each arrived once after reconnecting. The first two had also
  survived closing the app.
- Independent review: an entry edited or discarded while the queue was sending another one was still sent
  as it was, and an edit left open could add it twice. Rows are now claimed and withdrawn in one step that
  looks at what is stored. Also corrected: a sign-in that ends during a save, saving again after a lost
  answer, a tab with the earlier app, a clock set back, and a refusal that may pass.
- Open: photos on offline journal entries; a real phone with the owner's collection.

## 2026-12-26 — Batch `beta19-b`: new navigation, and plant articles that fill themselves

- Second beta.19 batch, two sources: `feat/beta19-navigation` (`SHELL-NAV-001`, buttons on phones, the database
  connection wait and the small 1.0 fixes) and, on top of it, `feat/enrichment-002` (`ENRICHMENT-002`).
  No Alembic migration.
- Added while joining: What's New, the tour and the question about online sources no longer replace each other
  without end on Today; the restore smoke runs on pull requests that touch restore, backup, Compose or images.
- `ENRICHMENT-002` changes release class from `post-1.0` to `best-effort`; for operator review.

## 2026-12-26 — `ENRICHMENT-002`: About fills itself

- `enrichment_sources/article_round.py`: one background thread feeds the serial online worker one
  species at a time (60 s between species, 2 s between Wikipedia requests in any language, Retry-After
  honoured), at most 50 checks in 24 hours counted from `enrichment_source_states.checked_at`. No migration.
- Missing articles first (Wikidata too when the item is unknown), then articles older than 90 days.
  It runs with `articles_only`, so a cleared profile description does not come back.
- A failure pauses the round for an hour and that species for 7 days; no article: 90 days; a service
  that kept refusing: one day for the whole round.
- Independent review found a wrong 90-day wait after a Wikidata outage, picked pages that redirect, and
  a pause that was per language; all corrected with tests.
- Release class changed from `post-1.0` to `best-effort` by owner decision; for operator review.

## 2026-12-26 — Batch `beta19-a`: CSV contract, Kew synonyms and plant articles in five languages

- First beta.19 batch, one source: `feat/beta19-data`, which joins the reviewed `fix/csv-contract-1-0`,
  `docs/scope-1-0-alignment`, `ENRICHMENT-011` and `ENRICHMENT-012` with the corrections of their reviews.
  No Alembic migration. The GBIF guide names the 28 km cells now in use.
- Added while joining: unit tests for the Kew data sync and read (unit coverage 89.61% to 90.20%), and the
  new Kew test files in `scripts/verification-impact.json`.
- Checks before the FULL: 2,159 backend unit tests, 1,122 integration tests, 2,469 frontend tests, lint,
  types, API drift, workflow and document checks.

## 2026-12-26 — Invertible CSV formula protection and 1.0 CSV contract alignment (`fix/csv-contract-1-0`)

- Made CSV formula-injection protection strictly invertible for text columns before the 1.0 freeze
  (ADR 0020): `safe_cell` and `unprotect_cell` now sit side by side in
  `backend/src/florabase/import_export/service.py`. Export prefixes one `'` when text begins with
  zero or more apostrophes, optional spaces, and `=`, `+`, `-`, or `@` (so real `'=x` exports as
  `''=x`, while `'Borlotto'` is untouched); import removes exactly one `'` under the same pattern
  for text and label-reference columns only (never numbers, dates, UUIDs, or controlled values).
- Applied `unprotect_cell` once at the raw-input boundary in `parse_csv` (per-type CSV) and in
  `import_wizard/service.py` (spreadsheet wizard, including unmapped columns appended to notes),
  leaving `build_rows` untouched so cells are never unprotected twice. `data_export/service.py`
  inherits the updated `safe_cell` rule for free text and label columns. Fixed Location preview
  scope diffs to compare all `LocationUsageScope` values instead of only the original three.
- Updated `docs/features/tools/import-export.md` to cover all eight CSV kinds (adding tables for
  `provenance-sites` and `orders`, splitting `plants` and `plant-groups`, adding `IMPORT-003`
  columns, adding `shipping_cost` under Compatibility from 1.0, removing the stale
  `harvest_inventory` omission note, and stating explicitly what round-trips and what does not).
- Added `check_csv_contract` to `scripts/check-doc-links.py` (with regression tests in
  `scripts/test-doc-links.py`) to fail whenever any column in `COLUMNS`/`REQUIRED_FIELDS` drifts
  from the guide's per-type tables or Compatibility from 1.0 list.
- Checks: `make doc-links`, `python3 ./scripts/test-doc-links.py`, focused backend unit tests
  (`test_import_export.py`, `test_import_export_compat.py`, `test_import_export_api.py`,
  `test_import_wizard.py`, `test_data_export.py`, `test_data_export_stream.py`), PostgreSQL
  integration tests (`test_import_export_v2.py` including full 8-kind formula-protected round-trip,
  `test_import_export_api.py`, `test_import_wizard_api.py`, `test_data_export.py`), `ruff format`,
  `ruff check`, and `mypy`. Canonical FULL left to independent review and batch integration.

## 2026-12-26 — Align v1.0.0 release documents and proposals (`docs/scope-1-0-alignment`)

- Documentation only (no product code, no Alembic migration, no feature status or scope-manifest
  promotion).
- Evaluated all six beta-era `release-work` blockers (`RELEASE-001`, `BETA-IMAGE-001`,
  `beta-postgres-repro-001`, `BETA-SECURITY-001`, `BETA-DATA-001`, `BETA-ACCEPTANCE-001`) criterion
  by criterion in [`docs/release/evidence/beta-entries-disposition-v1.md`](release/evidence/beta-entries-disposition-v1.md),
  recording proposed dispositions (`Proposed (awaiting operator confirmation)`) and open findings
  (expired 2026-11-03 VEX drafts superseded by rc.1 `G-SEC` scans, private onboarding in
  `BETA-DATA-001` #1/#4, and durable-host reboot persistence & private RPO/RTO in
  `BETA-ACCEPTANCE-001` #1/#2/#5).
- Updated [`docs/release/scope-v1.md`](release/scope-v1.md) and
  [`docs/operate/versioning.md`](operate/versioning.md): recorded the five owner decisions of
  24–26 December 2026 (PostgreSQL 19.0 / rc.1 before 11 Feb 2027, full offline use before 1.0,
  migration squash before rc.1, Kew synonyms & introduced countries before 1.0, public demo with
  1.0), aligned offline/architecture statements with what is on `main`, kept the 1.x forward
  upgrade promise, added PostgreSQL 18→19 conversion to `G-UPGRADE`, and proposed G-CORE steps
  13–15 (PAT/stable API, Android app QR + offline read + outbox send, online enrichment + About
  tab) plus Step 1 guided tour verification.
- Created [`docs/release/page-inventory-v2.md`](release/page-inventory-v2.md) from
  `frontend/src/shell/navigation.ts`, `frontend/src/geography/routes.ts` and `frontend/src/App.tsx`
  (keeping `page-inventory-v1.md` untouched as history), and pointed `scope-v1.md`,
  `acceptance-v1.md`, `g-ux-template.md` and `g-core-template.md` to v2 and the proposed steps.
- Audited all 40 `docs/release/evidence/certify/` maps (broken file/test/page/doc refs and rc.1
  gate coverage vs remaining gaps) and catalogued all 37 `TODO(DOC-04 ...)` markers in
  `docs/user-guide/` (9 `verify`, 28 `screenshot`) without editing `docs/user-guide/`.
- The operator then approved all proposals (2026-12-26): three beta entries are `implemented`, three
  are class `record`, and the rulings are in the scope-change record. Only `DOC-04` now blocks
  `--release-candidate`. No `certify` entry was promoted.
- Checks before that approval: `make doc-links`, `python3 scripts/check-features.py`,
  `python3 scripts/check-features.py --release-candidate` (still reports the 7 blockers until
  operator confirms the 6 beta dispositions; after confirmation only `DOC-04` blocks).

## 2026-12-26 — Kew WCVP synonyms and introduced countries (`ENRICHMENT-011`, `feat/enrichment-011`)

- Implemented local Kew WCVP synonyms (`status = 'Synonym'` only) and introduced countries on
  botanical identities without an Alembic migration or WCVP index rebuild.
- Backend: added `WcvpSource.synonyms_by_accepted_ids` (single scan per batch), shared Python and
  SQL active-link read guard (`native_range_enrichment/kew_data.py`), atomic replacement of
  `source_synonym` rows and `enrichment_source_states.details["introduced_ranges"]` across
  `WcvpLocalSource.run`, `PUT /link`, taxonomy recheck (single and bulk), and catalog bulk add
  (with one-scan preload, release-match guard, and preservation across `record_state`,
  `set_accepted_areas`, and scheduled markers). Added read-only
  `GET /api/v1/botanical-identities/{id}/native-range-enrichment/kew-data` (species names before
  infraspecific ranks, identity's own name and owner names excluded) and
  `GET /api/v1/botanical-identities/kew-synonym-matches?q=` (`%`/`_` escaped). Kept unfiltered
  `GET /botanical-identities`, `GET /synonyms`, `inspect_reconciliation`, CSV export, full data
  export, and `merge_duplicate_identity` free of `source_synonym` rows; owner's synonyms win in
  both orders; global search and Enrichment search gate Kew synonyms by the active-link SQL guard.
- Frontend: added collapsible read-only "From Kew (WCVP)" list on Overview, debounced directory
  search unioning client filter with `kew-synonym-matches` ("Kew synonym: ..."), separate
  "Introduced in" list in native-range views, and diagonal-stripe patterned introduced and
  native+introduced fills + legend on the identity map (Explore > Geography remains native-only).
  Removed the unused `source_synonym` block, its test, and its unused i18n key from
  `IdentityReconciliationPanel`. Added `kew-data` to offline read cache (`OFFLINE_ONLY`).
- Docs & backlog: registered `ENRICHMENT-011` (`best-effort`, `implemented`) in `docs/features.json`
  next to `ENRICHMENT-010`, `docs/release/scope-v1.json`, and `docs/release/scope-v1.md`; updated
  `docs/features/explore/native-range-enrichment.md`, `docs/user-guide/reference-data.md`, and
  `CHANGELOG.md`.
- Checks: `ruff check src tests` pass; `ruff format --check src tests` pass; `mypy src` pass (311
  files); focused backend unit tests pass (38 passed); PostgreSQL integration tests pass
  (`test_kew_synonyms_and_introduced.py` 2 passed; `test_data_export.py`, `test_search.py`,
  `test_golden_dataset.py` 54 passed); `make api-check` and `make doc-links` pass; frontend
  `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, and 7 focused Vitest suites (65 tests) pass.
  Browser QA on a per-worktree UAT instance with real WCVP v16 data verified *Solanum lycopersicum*
  (62 synonyms, 78 introduced countries, 12 unplaced; directory search for `Lycopersicon esculentum`)
  and *Rosa canina* (1,050 synonyms, 9 introduced countries including Russia native+introduced overlap)
  at 390, 1024, and 1440 px in light and dark themes; UAT instance retired cleanly.
- Independent review (`fix/enrichment-011-review`): the source switch is now read inside the SQL guard, so
  global search runs no extra query (two query-count tests had failed); both new GET routes are classified for
  the public demo; a WCVP file installed again from the same release still counts as the same release; a new
  link scans the WCVP file once, not twice; an identity refresh locks its row; the map tooltip and territory
  list name introduced coverage instead of "0 identities"; a species with only unplaced introduced areas shows
  them. Unit tests with mocked links were adapted.
- Not run here: full canonical `make feature-verify` / FULL gate (reserved for Claude's independent
  review and batch run); cold-page-cache save measurement (dropping host page cache would affect
  other running instances; warm UAT saves measured 404.7 ms for tomato and 569.9 ms for *Rosa canina*).

## 2026-12-26 — About tab groups French, German and Spanish articles (`ENRICHMENT-012`, `feat/enrichment-012`)

- Added per-language heading rules in `backend/src/florabase/species_articles/rules.py` and wired
  `article.language` through `parser.py` and `service.py` on read. French (`fr`), German (`de`) and
  Spanish (`es`) each have their own group patterns, dropped headings, health-caution words and
  plain headings, matched ignoring case, accents and typographic apostrophes while keeping original
  heading spelling. English and Italian keep identical behaviour from the shared rules; languages
  outside the five keep the shared fallback grouping and dropped headings and check all five
  languages' health-caution words.
- Extended `_REFERENCE_MARK_RE` for French and Spanish Wikipedia editorial marks (normal or
  non-breaking spaces) without touching other brackets such as `[…]` or phonetic transcriptions, and
  cleaned introduction and section text on read for already-saved articles.
- Added `headings-fr-de-es.json` (508 real headings) and three shortened CC BY-SA 4.0 article
  fixtures (*Trachycarpus fortunei* `fr`, *Weißbeerige Mistel* `de`, *Agave americana* `es`).
  Updated ADR 0027, `docs/features/explore/species-about.md`, `docs/user-guide/reference-data.md`,
  `docs/features.json` (`ENRICHMENT-012`, `implemented`), and `docs/release/scope-v1.json`
  (`best-effort`). Left `CHANGELOG.md` untouched for beta.19.
- Checks: `pytest --no-cov tests/enrichment/test_species_articles.py` (136 passed),
  `./scripts/test-integration.sh backend/tests/integration/enrichment/test_species_articles_api.py`
  (29 passed), `make test-backend` (2114 passed, 5 skipped, 90.23% coverage), `ruff check .` (0
  issues), `ruff format --check .` (654 files formatted), `mypy` (0 issues in 577 files),
  `make api-check` (no drift), `make doc-links` (515 documents passed). Canonical FULL gate not run
  per task instructions.
- Independent review on `feat/enrichment-012-2`: all rules were run on the headings of about 118 plant
  articles per language, most of them not in the fixture. English and Italian give the same result as
  before. Sections under "More from the article" go from 67% to 9% in French, 94% to 10% in German and
  68% to 6% in Spanish. The review added health words that were missing ("Doses toxiques",
  "Wirkungen", "Efectos en animales") and corrected a few groups ("Zitronen in Kunst und Kultur",
  "Forstwirtschaftliche Schädlinge").

## 2026-12-26 — Every screen without the More list (`SHELL-NAV-001`, `feat/shell-nav-001`)

- The phone bar is Today, Collection, Record, Activity, Explore. Sourcing is no longer a workspace: Suppliers,
  Orders, Acquisitions and Spending (`#/sourcing`, renamed) are Collection pages, and Collection has three groups.
- New page `#/you` (You and this app), opened by the person button in the phone header; its badge replaces the
  connection pill there. It reads nothing from the server and opens on an offline cold start, as does `#/explore`.
- Up to 75rem the Collection, Activity and Explore pages show links before totals. From 48.01 to 75rem the side
  panel starts closed, with its own stored choice and a Show panel button in the rail.
- Built on `fix/phone-buttons`. No migration, API or dependency change, and no address changed.
- The app asks the server again when a page falls back to saved copies and when `#/you` opens: before, a server
  that stopped without a network event was still shown as connected.
- Checks: whole frontend suite, lint, types, formatting, build and documentation links. In Chromium with showcase
  data at 320, 360, 390, 820 and 1440 px, light and dark: no sideways overflow, Collection's links end above the
  bar at 390 by 844, offline states, and both tours to the end at 360, 390, 820 and 1440 px. Not checked on a
  phone.
- Independent review: `#/you` came in a separate download, so a browser that had lost its server showed an empty
  page; it is now part of the shell, and a style sheet that cannot be loaded shows the usual notice. On a phone
  held sideways Show panel covered Explore; below 36rem of height (40rem with the connection indicator) the rail
  scrolls instead.

## 2026-12-26 — Buttons on phones (`fix/phone-buttons`)

- The System / Light / Dark control wrapped its words in the app's More sheet, where it shares a 360 px row
  with Reminders (38 px per button). The rail and More sheet now show icons with accessible names and tooltips;
  Settings → Appearance shows icon and word on one line down to 320 px.
- Measured over 100 distinct pages, tabs and forms and their dialogs with showcase data at 360 px, and the pages
  at 320 px. Nothing extends beyond the screen. Fixed: Field capture (and the update notice and an offline
  notice in `App.tsx`) drew links and photo labels as plain text because they used a class that does not exist;
  disclosure titles, Today links, map full screen, Locations expand, inline "Add", Enrichment row
  selection and text actions were under 44 px.
- The tour's step bars have a larger touch area (about 27 by 30 px; Next and Back are the main controls).
- Left as they are: seven-day strip (43 px, 38 px at 320 px) and month calendar (40 px at 320 px), which are
  seven columns wide; the 32 px logo link in the header, until the navigation work; links inside text and lists.
- No migration, API or dependency change. Repeat the measurement of the More sheet and header after the
  navigation work.

## 2026-12-26 — A burst of requests no longer locks the backend up (`fix/database-connection-wait`)

- Cause, reproduced on a throwaway instance: authentication and the endpoint run as two worker-thread steps, and
  the connection taken by the first is kept until the second ends. With about 50 or more simultaneous requests the
  15 pooled connections were held by requests waiting for a thread, and the 40 threads by requests waiting for a
  connection. Nothing moved until the 30-second pool timeout, then requests failed with 500 and the next ones
  repeated it. Production runs the same code and could do the same; it recovered alone only once requests stopped.
- Not the cause: requests abandoned by the client, checked with 150 of them, leave no connection behind.
- Fix: at most 10 requests own a database session at once; the others wait without a thread or a connection. Five
  connections stay free for exports, online enrichment, reference jobs and the use date of API tokens (the
  independent review found three were not enough when all of them run together).
- Evidence, one CPU, eight simulated pages of 15 requests: before, 68 of 120 failed after 60 s; after, none of 240
  failed and all ended in 4.6 s; twenty pages (600 requests) in 14.4 s. The new test fails without the limit.
- FastAPI now refuses a request-scoped Session when the route is created, so that guard test asserts the refusal.

## 2026-12-26 — Pre-1.0 small fixes (`fix/pre-1-0-small`)

- **Stable OpenAPI slice:** `public_slice()` in `backend/src/florabase/api/stability.py` strips the
  browser-only `X-CSRF-Token` header parameter from the 7 CSRF-protected stable write operations
  (full OpenAPI and runtime API unchanged). `applyCsvImport` in
  `backend/src/florabase/import_export/api.py` now references named schema `ImportApplyEnvelope`
  (registered via `install_stability_openapi`) and declares `text/csv`. Regenerated
  `backend/openapi.json`, `frontend/src/api/schema.d.ts`, and
  `backend/tests/fixtures/openapi-public-v1.json`; added contract tests in
  `backend/tests/test_public_api_contract.py`.
- **Manual paired backup verification:** updated the copy-paste block in
  `docs/operate/installation.md` to check non-empty output, `pg_restore --list`, and
  `attachment_artifacts.py validate-archive` before writing `SHA256SUMS`, stopping on failure with a
  warning. Verified both happy and corrupted-dump failure
  paths on a disposable stack.
- **Documentation corrections:** added `FLORABASE_REFERENCES_SETUP` to the settings table and
  corrected the PWA offline-read wording in `docs/operate/installation.md`, replaced retired
  `FLORABASE_BACKUP_DIR` in `docs/operate/security.md`, and split the PWA/deployment links in
  `docs/operate/mobile.md`.
- **Restore smoke in CI and release gate:** added `restore-smoke` job to `.github/workflows/ci.yml`
  with path-scoped `restore-smoke-scope` in `scripts/ci-verify.py` (runs on PRs touching restore,
  backup, Compose, or images, and on every `push` to `main`) and added `restore-smoke` to the
  required `ci.yml` jobs in `scripts/beta-release-checks.py` and `docs/release/rel-01-tooling.md`.
  Timed `make smoke-restore` locally at 78.90 s (`RESTORE_SMOKE_PASSED`).
- **Release withdrawal & bug report templates:** added *Withdrawing a bad release* to
  `docs/release/rel-01-tooling.md` (manual steps vs current tooling; never deleting images) and
  added `.github/ISSUE_TEMPLATE/bug_report.yml` and `.github/ISSUE_TEMPLATE/config.yml`.
- **Checks:** focused pytest (`test_public_api_contract.py`, `test_import_export_api.py`, 17
  passed), backend `ruff` + `mypy`, `make api-check`, frontend `pnpm typecheck`, disposable-stack
  manual backup test (happy + failure + restart), `make smoke-restore` (78.90 s),
  `make test-verification-impact` (48 passed), `make test-beta-images` (107+4 passed),
  `make workflow-check` (re-verified `ruff-format-workflow` after fixing 1 test file),
  `make doc-links` (516 documents), PyYAML parse check on `.github/ISSUE_TEMPLATE/*.yml`.
- **Independent review (`fix/pre-1-0-small-2`):** main merged, with the changelog entries moved out of
  the published beta.18 section; the manual backup block starts the stack again after a failure too,
  like `scripts/backup.sh`; plain issues stay allowed, because `CONTRIBUTING.md` and `SECURITY.md`
  ask for them; `restore-smoke` is described with the other CI jobs. Full
  canonical verification deferred to independent review/batch per prompt rules.

## 2026-12-26 — v0.1.0-beta.18 publication record

- On `docs/beta-18-publication` from `origin/main` `667c7410` (writer `claude-pub18`; docs only).
  [evidence/beta-18-publication.md](release/evidence/beta-18-publication.md) records the tag, run
  `51938059513`, the Release assets, GHCR digests, attestations, APK run `51941257542` and the conversion of a
  disposable beta.17 installation with the published images.
  `release/scope-v1.md` names `v0.1.0-beta.18` as the current baseline.

## 2026-12-26 — v0.1.0-beta.18 release preparation

- On `docs/beta-18-prep` from `origin/main` `4dfb2541` (writer `claude-beta18-prep`; no migration).
  `make release-set-version VERSION=0.1.0-beta.18 WRITE_UPGRADE_FROM=1` moves every version surface and the
  public API snapshot to `0.1.0-beta.18`, and the upgrade source to `0.1.0-beta.17` at Alembic
  `20261224_0066`; `make api-generate` refreshed `openapi.json`.
- `CHANGELOG.md`: the Unreleased entries become `v0.1.0-beta.18 — 2026-12-26`, with the PostgreSQL 19 upgrade
  steps first. What's new has six highlights, and the README names the article languages and map backgrounds.
- Release drills with production images of this preparation and the published older ones: `v0.1.0-beta.17` with a
  copy of the DEV data converted to PostgreSQL 19 in 17 seconds with identical table contents and photos, then
  went back to beta.17 with the saved marker, again identical; `v0.1.0-beta.16` was refused with the message to
  install beta.17, still started on beta.16, and reached beta.18 through beta.17; the beta.17 paired backup
  restored into an empty beta.18 installation with identical contents. DEV itself was converted after a trial
  on a copy. Not covered: a real NAS and a real phone.
- Progress rotation: milestones before the `v0.1.0-beta.17` release preparation moved verbatim to
  [archive/progress/v0.1.0-beta.17.md](archive/progress/v0.1.0-beta.17.md).
- ARM images are planned for beta.19 (operator decision, 2026-12-26).
- Not published: the tag, the image workflow and the publication record follow the merge.

## 2026-12-26 — Batch `beta18-e`: PostgreSQL 19 with automatic conversion from 18

- Source, on main after PR #333: `feat/postgres-19-final` (`feat/postgres-19` and the corrections from its review).
  No Alembic migration. DEV keeps its PostgreSQL 18 volume until the operator runs `make dev-postgres-upgrade`.
- Review: the source was read again and its main proofs repeated by someone other than its author; see the
  milestone below.

## 2026-12-26 — Independent review of PostgreSQL 19 (`POSTGRES-19-001`, `feat/postgres-19-final`)

- Reviewed `feat/postgres-19` at `38f0f6ad` on images built from it, with disposable data only. Repeated and
  passed: a row written on 18 after a conversion and then killed is converted again; a failing dump or restore
  stops 18 cleanly and leaves one work dump after three attempts; `docker stop` during a slow restore and at
  four moments of 18's crash recovery ends in under a second with 18 "shut down"; the password never appears in
  a process argument. The image identity was reproduced.
- The release gate, called through the function that publication uses, passes on the candidate (171 s) and fails
  when one value of one row is changed after the restore ("table public.plants content MD5 changed").
- Corrected here: `make dev-postgres-upgrade` wrote its backups readable by other local users, now `0600` and
  asserted by `make smoke-dev-upgrade`; documentation that still named PostgreSQL 18 as the current version.
- Also corrected: the feature entry depended on an identifier that does not exist, and the environment workflow
  tests asked Docker about the real DEV volume. They no longer do, and the new DEV volume guard has its own test.

## 2026-12-26 — PostgreSQL 19.0 with automatic 18-to-19 conversion (`POSTGRES-19-001`)

- Moved Florabase to PostgreSQL 19.0 (`19.0-alpine3.25-florabase.1`, reproducible index digest
  `sha256:eb10d824ea196683c17b6c6771d1a270ca57183d2ec8d905c41f01515a8a1b1f`, platform digest
  `sha256:173e8e2398c4c2416902f6ca498766f14245d79063787d61312f7d0c30aebda6`) with embedded
  PostgreSQL 18.7 converter binaries (`postgres:18.7-alpine3.25` under `/opt/postgresql-18/`) and
  automatic, non-destructive 18-to-19 dump-and-restore conversion inside `db`
  (`postgres/florabase-postgres-upgrade-18-to-19.sh`, `HEALTHCHECK --start-period=15m`), leaving
  `compose.yaml` unchanged and `postgres/18/docker` untouched; backend moved to
  `postgresql19-client` and atomically transitions `state/installation.env` (saving
  `installation.env.pg18`) only when `florabase.converted_from` matches `18:<old_system_id>`.
- Moved `compose.dev.yaml` to `postgres:19.0-alpine3.25`, added `make dev-postgres-upgrade`
  (`scripts/dev-postgres-upgrade.py`, reusing the conversion script with explicit system ID after a
  verified backup) and `dev-up` PG 18 volume refusal, updated Dependabot to allow 19.x and defer
  `>=20, <21`, and wired `scripts/smoke-postgres-18-to-19.py --mode smoke` (from published
  `v0.1.0-beta.17` images by digest) into `SCAN/SMOKE` plus `scripts/test-postgres-upgrade-revisions.py`
  into `make workflow-check`. Added [ADR 0028](decisions/0028-postgresql-19-automatic-conversion.md),
  updated installation, backup/restore, demo, and dependency baseline docs, `docs/features.json`,
  `docs/release/scope-v1.json`, `docs/release/scope-v1.md`, and `CHANGELOG.md`. No Alembic migration.
- Checks: `make check` pass; `make workflow-check` pass (107+4 beta image tests, 23 beta runtime
  tests, 14 arm64 tests, 3 PG version tests, 2 upgrade-revision tests, Dependabot policy, ruff/mypy);
  `make test-integration` on PG 19.0 pass (`1118 passed, 0 failed, 72 skipped`);
  `make smoke-beta-images` pass; `make smoke-restore` pass (`RESTORE_SMOKE_PASSED`, 2026-12-25);
  `make smoke-dev-upgrade` pass (including disposable PG 18→19 DEV volume upgrade);
  `make release-preflight-local` pass (`BETA_RELEASE_REHEARSAL_PASSED`, Trivy 0 CRITICAL/HIGH/MEDIUM/LOW/SECRETS
  across all 3 images, `SCAN/SMOKE` conversion smoke passed in 166.3s, plus red proof on skipped
  table data); beta.17 isolated restore on PG 19 and all three rollback paths verified; PG 18.7 vs
  19.0 API performance comparison across 48 endpoints showed 45 faster and 0 regressions.

## 2026-12-25 — Batch `beta18-d2`: guided tour, clearer Schedule and Journal, no bands in GBIF areas

- Sources, on main after PR #331: `fix/gbif-area-bands`, `feat/tour-001-final` (`feat/tour-001-review` and its
  fixes) and `feat/schedule-sections-001`, which holds `feat/journal-icons-001`. Frontend only, no migration.
- Review: each source was read again by someone other than its author. The one finding, in the tour, is fixed and
  tested.
- Replaces batch `beta18-d` (PR #332): its FULL passed here, but two tests that depended on timing failed on
  GitHub. They were fixed in the source.

## 2026-12-25 — Dark bands in the GBIF areas when zooming in

- Reported on the demo: grey horizontal bands across dense areas of Species distribution. Grids saved before
  the finer GBIF data fill every second column on about every third row, so the blurred masks hold wide flat
  stretches at the value 2, and the edge of the drawing sat at 1.92: those stretches were painted half
  transparent. The threshold is now 1.5 with a soft edge of at most half a step, so a whole-number stretch is
  either filled or empty. Areas grow slightly; freshly fetched grids had no such stretches.
- Checks: a regression test that failed before the change; the same drawing code on the demo's own
  *Eschscholzia californica* grid at zoom 2 to 6 (flat half-transparent pixels at zoom 6: 59,905 before, 1 after)
  and on fresh *Eschscholzia californica* and *Digitalis purpurea* data (0 before and after); Chromium at
  1440 px with old and fresh data in Plain, Relief and Satellite, dark, and Relief, light.
- The showcase GBIF pack still holds the old coarse data: no bands, but blockier areas until it is fetched again.

## 2026-12-25 — Independent review of the guided tour (`TOUR-001`, `feat/tour-001-review`)

- `feat/tour-001` at `f9aee009` joined with main `ccf6fd28` and tried in Chromium at 1440 px and 360 px on two
  disposable instances: a real read-only demo with the showcase data, photos and GBIF pack, and an empty server.
- Fixed: the card sat inside the page, which is inert while the next page loads, so focus left the tour at every
  step (it is now drawn outside, and pages opened by the tour do not take focus from it); Escape in a dialog also
  closed the tour; the species distribution step opened an empty map (it now opens on the fig); the last step
  offered both **Skip tour** and a closing button. Four step texts reworded.
- After the operator's first try-out: the online enrichment question waits until the tour is closed (or is known
  not to start), and three steps were added to each journey: a finished sowing, **Media** and **Orders** in the
  demo (10 steps), **Schedule**, **Print labels** and **Import / Export** at first sign-in (8 steps).
- After the second try-out the journeys also cover workflows, enrichment, acquisitions and an example Collection
  section: 14 steps in the demo, 11 at first sign-in. The demo shows enrichment through the fig's saved article
  and workflows through the Journal, because **Record** is closed to visitors and its enrichment table is empty.
- Checks: types, lint, format and the whole frontend suite. Canonical FULL left to the batch. Not tried on an
  Android device.
- Second independent read (`feat/tour-001-final`): the tour and the online enrichment question could switch each
  other on and off without end, and crash the page, when a session came back on **Today** before either was
  answered (an offline start or a new sign-in). The question now steps back for the tour. A test that failed
  before the change covers it. The demo tour opened in 36 of 36 fresh Chromium loads.
- The first GitHub run of the batch failed in two tests that depended on timing: the expired session on Plants
  (the page now opens a little differently, so its dialog came before the test's click; 6 of 18 runs failed) and
  the deletion dialog. Both now wait for what they check: 0 of 18 runs failed. Product code unchanged.

## 2026-12-25 — Shared guided tour with public demo and first sign-in journeys (`TOUR-001`, `feat/tour-001`)

- Frontend-only increment: extracted the shared `GuidedTour` component (`frontend/src/shell/tour/`)
  with progress bar, Back / Next / Skip, Escape event claiming, title focus, guarded navigation that
  keeps the current step if an unsaved form blocks leaving, and a non-blocking `data-tour-target`
  highlight ring that chooses the visible target, follows resize/scroll/late loading, avoids
  overlapping the card at 1440 px and 360 px (staying above the phone bottom bar), and respects
  `prefers-reduced-motion` and `forced-colors`.
- Public demo journey (`DEMO-001` / `TOUR-001`): updated `DemoExperience` to use `GuidedTour` with
  7 steps following the showcase fig (*Ficus carica* 'Dottato' and "Fig, mother tree") via runtime
  read-only lookups (`listBotanicalIdentities`, `listPlants`) and list fallbacks (`#/identities`,
  `#/plants`, `#/lineage`), preserving `?tour=1`, banner restart, `sessionStorage` dismissal, lazy
  loading, and zero writes.
- First sign-in journey (`TOUR-001`): added lightweight `FirstSignInTourTrigger` + lazy-loaded
  5-step `FirstSignInTour` (Today, **Record** highlight, Collection with workspace navigation
  highlight, **Settings → Data sources**, Today with **Add your first species**, **Import a
  spreadsheet**, and **Close**). Auto-starts only for an authenticated non-demo owner on Today with
  `counts.botanical_identities === 0` (reusing Today's cached/in-flight dashboard read), no prior
  stored answer in What's New's shared Capacitor Preferences / `localStorage` adapter, and after
  `OnlineEnrichmentPromptLayer` is answered without a reload. Added `florabase.tour.firstSignIn.v1`
  to `EXCLUDED_PRIOR_USE_KEYS` and shared `whats-new/deferral.ts` so the tour and What's New never
  overlap or false-trigger on fresh installs.
- Added a **Guided tour** group with **Start guided tour** to **Settings → Help** for both demo and
  owner modes (even when the collection is non-empty). Updated `docs/features.json` (`TOUR-001`,
  `implemented`), `docs/release/scope-v1.json` (`best-effort`), `docs/operate/demo-mode.md`,
  `docs/user-guide/first-hour.md`, `docs/agent-map.md`, and `CHANGELOG.md`.
- Checks: unit tests (`GuidedTour.test.tsx`, `FirstSignInTour.test.tsx`, `DemoExperience.test.tsx`,
  `styles.test.ts`, `catalogs.test.ts`, `whatsNew.test.tsx`, `HelpAndSources.test.tsx`), real-browser
  Chromium QA on disposable `florabase-uat-branch-feat-tour-001` (retired afterwards) across 1440 px
  and 360 px, light and dark, keyboard Escape, and zero-overlap ring assertions; `make check` and
  `git diff --check origin/main HEAD`. Canonical FULL left to the batch.

## 2026-12-25 — Schedule sections as quiet cards

- Overdue, Today and the other Schedule sections are one card each. Overdue has an amber heading with a
  clock, Today one in the palette's main colour (green by default) with a sun. The heavy coloured rules, the side bars and the lines between
  activities are gone, in the calendar's day panel too: space separates the activities (operator's choice).
- A row says how late or how soon the work is once, in a badge beside its date. Before, it repeated
  the state ("Due today" twice).
- Frontend only: no API, schema or migration change. Builds on the action icons below.
- Checks: whole frontend suite in three shards (266 files, 2,443 tests), then after the review's small
  corrections the Schedule, events and appearance tests (144), `tsc -b`, ESLint, stylelint ratchet,
  Prettier and `make doc-links`; Chromium at 1180, 820, 390 and 360 px with the owner's buttons shown.
  Independent review passed. Canonical `make feature-verify` not run yet: it belongs to the batch.

## 2026-12-25 — One icon for each Journal and Schedule action

- `frontend/src/events/eventIcons.ts` is the only map from an action to its icon (all 18 Journal kinds are
  distinct); `ActionIcon` draws it in the identity, Plant and Plant group Journals, the Almanac and
  Schedule rows. The Journal page reads the same map. Five icons were added to `Icon.tsx`.
- Icons are hidden from assistive technology (`aria-hidden`); the action's name always stays. Planned
  and cancelled work is outlined and dashed.
- Not changed: the entry type list in **Add entry** (a native select cannot show icons), the month grid
  and the short activity lists of Sowings, Seed lots and Cuttings.
- Frontend only: no API change, no migration. Alessandro chose this variant from two on real screens.
- Checks: whole frontend suite (266 files, 2,443 tests), `tsc -b`, ESLint, stylelint ratchet, Prettier,
  `make doc-links`, and Chromium at 1180, 390 and 360 px. Independent review passed after corrections.
  Canonical `make feature-verify` not run yet: it belongs to the batch.

## 2026-12-25 — Batch `beta18-c`: smooth GBIF areas, plain, relief or satellite maps

- Source: `feat/map-styles-3`, which holds `feat/gbif-areas-2`, `feat/map-styles-2` and one test follow-up, on
  main after PR #330. No migration.
- Review: the corrections made after the first review were read again, with no findings.
- The first whole integration run had 1,189 passed and one failure, the showcase GBIF pack test described
  below; after its fix that file passes (8 tests).

## 2026-12-25 — Map background styles: Plain, Relief and optional Satellite (`MAPS-STYLES-001`)

- Every Leaflet map now supports three background styles via `addBasemap` in `frontend/src/maps/basemap.ts`
  without rebuilding the map (preserving place, zoom, markers, popups, territories and focus): **Plain**
  (flat land and sea, offline), **Relief** (bundled Natural Earth relief fading out from zoom 4 to 7,
  still the default, offline), and **Satellite** (NASA GIBS Blue Marble shaded relief & bathymetry,
  online only, off until chosen, `maxNativeZoom: 8`, hidden at zoom 11+ in favour of the plain map).
- Added shared on-device preference `frontend/src/maps/mapStyle.ts` (`localStorage` key
  `florabase.map-style.v1`, in-memory fallback when storage is unavailable, unknown values fall back
  to Relief) and `MapStyleControl` (reusing `.segmented-control`, `role="radiogroup"`, arrow/Home/End
  keyboard support, 44 px touch targets) in `MapWorkspace` for Collection origins, Species distribution,
  Native ranges and Provenance sites. Identity page maps and `PointPicker` follow the same preference
  without their own control.
- Added `mapSatelliteEnabled` (default `true`) to `frontend/public/runtime-config.js`,
  `FLORABASE_MAP_SATELLITE_ENABLED` / `runtime_config.map_satellite_enabled` in `GET /api/v1/system/info`
  (additive API change; OpenAPI, frontend schema and public snapshot updated), and mobile `systemInfo` /
  offline snapshot handling (older servers and snapshots omitting the field count as `true`).
- Added gentle offline/tile-error fallback (`SatelliteNotice` with retry; single tile error ignored;
  automatic recovery on `online`), high-contrast satellite tokens (`--map-satellite-label`,
  `--map-satellite-halo`, `--map-satellite-border`) with dark-mode imagery dimming, print/`forced-colors`
  plain fallback, and NASA GIBS ESDIS acknowledgment in Settings → Data sources and
  `docs/architecture/geography-data.md`. No database migration and no new dependencies.
- Checks: ESLint, stylelint ratchet, Prettier, `tsc -b`, Ruff check/format, `mypy src`, `make api-check`,
  `make doc-links`, full frontend suite (264 files, 2,420 tests), full backend unit suite (2,065 passed,
  5 skipped, 90.19% coverage), and Chromium QA at 1440 px and 390 px in light and dark appearance
  (confirming 0 external requests on Relief/Plain and only `gibs.earthdata.nasa.gov` on Satellite).
  Canonical `make feature-verify` intentionally left for post-review.
- Independent review (`feat/map-styles-2`: main after PR #330, `feat/gbif-areas-2` and `feat/map-styles`
  joined). Corrections: the style choice no longer adds two rows to the bar; Plain and Relief stay available
  when the operator removes Satellite; a map closer than the imagery goes says so instead of silently showing
  the plain map; a failed tile is tried once more before it counts, because a short network change removed the
  imagery in the browser check; a new choice clears an old "not available" message; tile requests carry no
  referrer; the lowest GBIF classes keep a light edge on satellite in the dark appearance too. All four pages
  were then seen on Satellite at 1440 px in light and dark, and, except for Provenance sites, on a 390 px
  screen.
- Follow-up in `feat/map-styles-3`: the whole integration suite showed that the showcase GBIF pack test still
  imitated the old zoom 1 tiles. It now imitates the descent from zoom 2 to zoom 4 and checks that the refused
  tile, not another error, stops the pack. Product code unchanged.

## 2026-12-25 — Batch `beta18-b`: backend on Alpine 3.25, one source for the PostgreSQL version

- Sources: `fix/alpine-3-25-backend` and `ci/postgres-version-source`, on main after PR #329. They prepare
  PostgreSQL 19 but stay on 18.7. No migration.
- Review: the package pins match Alpine 3.25 for x86_64 and aarch64, and every rendered Compose stack is
  unchanged. With another major set on purpose, both the version check and the integration test fail.
- The two sources joined on batch `beta18-a` passed 1,118 integration tests, the workflow and environment
  checks, and a backend image build with `pg_dump` 18.7 on Alpine 3.25.1.

## 2026-12-25 — Batch `beta18-a`: Wikipedia articles in all your languages, steadier tests

- Sources: `feat/enrichment-010-main` (`feat/enrichment-010-2` joined with main after the beta.17 record) and
  `fix/test-reliability`. First batch of beta.18. No migration.
- The `ENRICHMENT-010` changelog entry moved to a new Unreleased section, so the published beta.17 text is
  unchanged.
- Review of `fix/test-reliability`: the new field capture test fails on the old provider and passes on the new
  one. Each joined source passed types, lint, format and the whole frontend suite.

## 2026-12-25 — Backend production image moved to Alpine 3.25 (`fix/alpine-3-25-backend`)

- Moved `backend/Dockerfile` (`builder` and `runtime` stages) and `release/inputs.json` (`base_images.python`) from
  `python:3.14-alpine@sha256:eb2c62658b8d51bff0acc408504b76521d02030de56a8a3c1e830083e89b89d2` to
  `python:3.14-alpine3.25@sha256:9d944bbbe74e157fd2489f44c5217fdf29c5edde90a11f1a99626570ae0ce193`
  (Python 3.14.11 on Alpine 3.25.1; multi-arch index covering `linux/amd64` and `linux/arm64/v8`). Left the
  Debian development stage, `postgres/Dockerfile` and `frontend/Dockerfile` unchanged.
- Rebuilt the `apk add` pin list for Alpine 3.25 (`x86_64` and `aarch64` verified identical in `v3.25/main`):
  dropped `zlib=1.4-r0`, `libssl3=3.5.10-r0` and `libcrypto3=3.5.10-r0` (already in the Alpine 3.25.1 base);
  pinned `busybox=1.38.0-r13`, `busybox-binsh=1.38.0-r13`, `ssl_client=1.38.0-r13` (base has `1.38.0-r9`; `r13`
  fixes `CVE-2026-124747`, `CVE-2026-38753`, `CVE-2025-60876`, `CVE-2026-38755`), `sqlite-libs=3.54.1-r1` (base
  has `3.54.1-r0`; `r1` fixes `CVE-2026-119586`), and `postgresql18-client=18.7-r1` (staying on PostgreSQL 18
  client until Lot 3). Updated `scripts/test-dependabot-policy.mjs` for the explicit `alpine3.25` tag. No
  Alembic migration and no API change.
- Checks: all locked Python packages resolve from wheels (`--only-binary=:all: --require-hashes`) on `amd64`
  and via `pip --dry-run` for `musllinux_1_1_aarch64`/`musllinux_1_2_aarch64` (native `scripts/arm64-images.py`
  not run on this `linux/amd64` host); before/after `compose.yaml` comparison shows image size 251.8 MiB →
  245.5 MiB (−6.3 MiB), idle backend memory 140.1 MiB → 140.1 MiB, start wait 13.10 s → 13.06 s, ready 13.28 s →
  13.21 s; runtime smoke verified first install, sign-in, photo upload + thumbnail, WFO SQLite 3.54.1 builder +
  hardened reader, and `pg_dump` + `pg_restore --list` (666 entries, PostgreSQL 18.7); `make check`,
  `make workflow-check`, `make test-integration` (1,113 passed, 72 skipped), and `make release-preflight-local`
  (Trivy: 0 CRITICAL, 0 HIGH across `backend` [alpine 3.25.1 + python-pkg], `frontend` [alpine 3.24.4], and
  `postgresql` [alpine 3.24.4]). Canonical FULL left to the batch.

## 2026-12-25 — One tracked source for the DEV and disposable PostgreSQL version (`ci/postgres-version-source`)

- `compose.dev.yaml` (`services.db.image`, currently `postgres:18.7-alpine3.24`) is now the single
  tracked source for the PostgreSQL server image used by DEV and disposable workflow stacks;
  `docker compose -f compose.dev.yaml` remains valid standalone with no new dependency or Compose
  file. No user-facing behaviour change and no Alembic migration.
- `scripts/compose_stacks.py` exposes `dev_postgres_image`, `dev_postgres_major`,
  `dev_postgres_pgdata`, and `render_integration`, and derives the standalone `integration` stack
  from `compose.dev.yaml`. `scripts/dev_golden.py`, `scripts/perf/measure.py`,
  `scripts/perf/test_measure.py`, `scripts/smoke-workflow-cleanup.py`, and
  `scripts/test-stage-evidence.py` now derive from it instead of hardcoding `18.7-alpine3.24` or
  `/18/docker`.
- `scripts/disposable_workflow.py` passes `FLORABASE_EXPECTED_PG_MAJOR` from `compose.dev.yaml` to
  the integration `tests` container, and `backend/tests/integration/test_database.py` renames
  `test_postgresql_18_has_current_migrations` to
  `test_postgresql_server_matches_expected_major_and_migrations`, failing whenever the running
  server major differs from `compose.dev.yaml`.
- Added `scripts/test-postgres-version.py` (`make test-postgres-version`, wired into
  `make test-environment-workflow` and `make workflow-check`) to fail on stray PostgreSQL server
  versions in live files, hardcoded versions in derived consumers, or DEV vs `postgres/Dockerfile`
  major mismatches, with an explicit exclusion list for archives, evidence, history and synthetic
  test fixtures. Documented how to change the version in
  `docs/develop/dependency-maintenance-baseline.md`.
- Checks: rendered Compose configs for all 11 stacks in `compose_stacks.py` identical before and
  after; negative proofs passed (integration failed with `PostgreSQL 18 != expected PostgreSQL 19`
  and `make test-postgres-version` failed on a stray `postgres:18.6-alpine` in
  `docs/operate/backup-restore.md`, both restored); `verification_impact.plan_paths(["compose.dev.yaml"])`
  selects `full` and `test-stage-evidence.py` (22/22) confirms DB image/model invalidation;
  `make workflow-check`, `make check` (513 docs, backend unit/lint/mypy, 261 frontend files / 2,405
  tests), `make test-integration` (1,113 passed, 72 skipped, zero residual resources), and
  `git diff --check origin/main HEAD`. Canonical FULL is left to the batch.

## 2026-12-25 — GBIF distribution as smooth areas from zoom-4 data (`MAPS-DISTRIBUTION-003`, `feat/gbif-areas`)

- Backend (`provider.py`, `occurrence_grid.py`, `schemas.py`, `scripts/showcase_gbif_pack.py`):
  refreshes now descend from the 16 `z=2` tiles to `z=4` (pruning empty subtrees), run at most 4
  concurrent tile requests over one reused HTTP client per refresh, retry transport/5xx errors once
  after a short pause without retrying `429`, enforce a 25 s overall timeout, build an `R=1024`
  grid (~28 km at 45° latitude) with high-latitude row fill (`±0.17578125/2°`), and coarsen 2×2 to
  `512` and `256` from single-counted square counts if 30,000 cells or 256 KiB JSON is exceeded.
  Added additive `finer_data_available: bool` (non-empty 512/256 grids under 7,500 cells) and
  resolution-truthful `binning` labels; regenerated OpenAPI and TypeScript API types. No migration
  and no new dependency.
- Frontend (`DensityGridLayer.ts`, `OccurrenceDensityMap.tsx`, `OccurrenceMapPanel.tsx`, i18n):
  precomputes cumulative blurred masks (`0.25/0.5/0.25` separable kernel with max-pooled mip levels
  down to 256 so isolated cells stay >= 4 CSS px wide at zooms 1–6), renders smooth ~85%-opaque
  filled areas onto an oversized canvas that pans without redrawing during normal drags, raises
  `basemap-names` above `occurrence-grid`, shows the owner-only quiet refresh hint when
  `finer_data_available` is true and Online sources are on, and updates all map/legend/details copy.
- Measurements: live GBIF refreshes — *Welwitschia mirabilis* 5.69–7.42 s (56 tile reqs, 93 cells,
  0.7 KiB), *Aeonium arboreum* 9.21–12.34 s (96 tile reqs, 842 cells, 5.8 KiB), *Achillea
  millefolium* 24.52 s (212 tile reqs, 24,100 cells, 164.8 KiB; first cold run hit the 25 s timeout
  cleanly). Browser perf at 4× CPU slowdown, 390×844 @ dpr=2, 24,100 cells: 0 redraws during drag,
  median frame 16.7 ms (p95 16.7 ms), redraws 15.9–23.5 ms (median 17.8 ms, max 23.5 ms). Visual
  review in Chromium at 1440 px and 390 px in light/dark across all three species.
- Checks: Ruff, mypy, ESLint, Prettier, stylelint ratchet, typecheck, `make api-check`,
  `make doc-links`, `scripts/test-showcase.py`, PostgreSQL integration tests (occurrence grid API,
  migration 0061, demo read-only), full frontend test suite, and full backend unit test suite.
  Canonical FULL gate (`make feature-verify`) deferred to review.
- Independent review (`feat/gbif-areas-2`, writer `claude-geography-maps`): the northern row fill now
  also covers GBIF's snapping of its lattice to squares (some rows between 60° and 70° were still
  sparse on live *Achillea* data: 24,100 cells become 24,949, 170 KiB); the legend, note and details
  name the cell size of the saved grid (28, 55 or 110 km); the canvas now really sits in the
  `occurrence-grid` pane (it was in Leaflet's overlay pane, above the country names) and the names
  have a nearly solid halo over the areas. Live refreshes in the review: 5.5 to 17.2 s for five species, all under 25 s.

## 2026-12-25 — v0.1.0-beta.17 publication record

- On `docs/beta-17-publication` from `origin/main` `bc276928` (writer `claude-pub17`; docs only).
  [evidence/beta-17-publication.md](release/evidence/beta-17-publication.md) records the tag, run
  `51777657830`, the Release assets, GHCR digests, attestations and APK run `51780469526`.
  `release/scope-v1.md` names `v0.1.0-beta.17` as the current baseline.

## 2026-12-25 — v0.1.0-beta.17 release preparation

- On `docs/beta-17-prep` from `origin/main` `9d70d400` (writer `claude-beta17-prep`; no new migration).
  `make release-set-version VERSION=0.1.0-beta.17 WRITE_UPGRADE_FROM=1` moves every version surface
  and the public API snapshot to `0.1.0-beta.17`, and the upgrade source to `0.1.0-beta.16` at Alembic
  `20261220_0063`; `make api-generate` refreshed `openapi.json`.
- `CHANGELOG.md`: the Unreleased entries become `v0.1.0-beta.17 — 2026-12-25`, with the three migrations
  and the upgrade steps. What's new has six highlights, and the README names the **About** tab.
- Release drills with production images of this preparation: `v0.1.0-beta.16` with a copy of the DEV data
  from before beta.17, and `v0.1.0-beta.15` with seeded data. Each was updated through the three
  migrations with no row count changed, rolled back from the automatic pre-upgrade dump and restored
  into an empty installation with identical table contents and photos. Not covered: a real NAS and a
  real phone.
- Progress rotation: milestones before the `v0.1.0-beta.16` release preparation moved verbatim to
  [archive/progress/v0.1.0-beta.16.md](archive/progress/v0.1.0-beta.16.md).
- Checks: static checks, 2,405 frontend tests, 2,065 backend unit tests, 1,113 integration tests and the
  workflow tests passed. One workflow test about interrupting the gate failed once, when the tests ran
  in a background job, and passed when repeated in the foreground.
- Not published: the tag, the image workflow and the publication record follow the merge.
