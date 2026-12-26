# Pre-RC alignment: beta-era blockers, certify-map audit, and pending operator decisions

Prepared on 2026-12-26 against `main` `d4528a3457f988a83439e22610b58720d340a156` (branch
`docs/scope-1-0-alignment`). Documentation only: **no feature status is changed, no class in
`docs/release/scope-v1.json` is changed, and nothing is promoted or approved here.** Every
proposed disposition awaits explicit operator confirmation.


**Outcome, 2026-12-26:** the operator approved every disposition proposed below, and the rulings listed
in section 2.2. They are applied in `docs/features.json`, `docs/release/scope-v1.json` and the
[scope-change record](../scope-v1.md#scope-change-record). The text below is kept as it was proposed.

---

## 1. Six beta-era entries currently blocking `--release-candidate`

At `d4528a34`, `python3 scripts/check-features.py --release-candidate` is blocked by seven
`release-work` entries: the six beta-era entries below plus `DOC-04` (which stays open).

Each entry is evaluated criterion by criterion: **Met** (with evidence file or CI run), **Covered
by 1.0 gate** (naming the gate), or **Open** (an actual gap that no 1.0 gate covers).

### 1.1 `RELEASE-001` (`planned`, `release-work`)

Title: *"Harden and validate the first distributable Florabase 0.1.0 release"*. Listed in
[`scope-v1.md` §Legacy version references](../scope-v1.md#legacy-version-references).

| # | Criterion (summary) | Evaluation | Evidence / 1.0 gate |
| --- | --- | --- | --- |
| 1 | Clean install & upgrade through production Compose and full Alembic chain; health/readiness, bootstrap, login/logout/session, browser use | Covered by 1.0 gates | `G-INSTALL`, `G-UPGRADE`, `G-MIGRATE`, `G-CORE` |
| 2 | Paired PostgreSQL + local media backup; isolated restore proving records, relationships, media binaries and app use | Covered by 1.0 gates | `G-RESTORE`, `G-UPGRADE` |
| 3 | Representative E2E collection UAT from BotanicalIdentity through SeedLot, Sowing, Plant/Group, Events, Photos, transfer/extraction, reversal, maps, history | Covered by 1.0 gate | `G-CORE` (steps 1–9) |
| 4 | Security & failure review: session expiry, CSRF, exact Origin, binary auth, prod cookies/origin, insecure-config startup rejection, API/provider/media/validation/empty/stale-source failures | Covered by 1.0 gates | `G-SEC`, `G-CORE` (step 10), `G-DIAG`, `G-VERIFY` |
| 5 | Desktop, intermediate and ~390×844 mobile review (keyboard, focus, dialogs, menus, forms, maps, error/empty/loading states); PERF-001 sanity check | Covered by 1.0 gates | `G-UX`, `G-PERF` |
| 6 | Docs match release tree; version `0.1.0`, pre-1.0 expectations, coherent version surfaces, first changelog entry; canonical verification | Covered by 1.0 gates | `G-DOCS`, `G-DIST`, `G-VERIFY`; version `0.1.0` superseded by `1.0.0` (Decision 1) |

- **Open criteria not covered by a 1.0 gate:** None.
- **Proposed disposition:** Re-class from `release-work` to **`record`** (keep `status: "planned"`). Written for a 0.1.0 release that will never happen (Decision 1); every criterion is superseded by an active v1.0.0 release gate.

### 1.2 `BETA-IMAGE-001` (`in_progress`, `release-work`)

Title: *"Publish a paired immutable GHCR production-image release for v0.1.0-beta.1"*. Listed in
[`scope-v1.md` §Legacy version references](../scope-v1.md#legacy-version-references) and evaluated
in [`cert-05.md`](cert-05.md). Since `cert-05.md`, `v0.1.0-beta.6` through `v0.1.0-beta.17` have
been published through the same protected workflow.

| # | Criterion (summary) | Evaluation | Evidence / 1.0 gate |
| --- | --- | --- | --- |
| 1 | Supported platform recorded in `release/platform.json` without host approval | Met | [`release/platform.json`](../../../release/platform.json) (`linux/amd64`, `host_approval_required: false`) |
| 2 | Protected workflow builds backend/frontend from same source revision, minimal permissions, coherent version, OCI labels, licences; no PR publication | Met | [`.github/workflows/beta-images.yml`](../../../.github/workflows/beta-images.yml); protected runs `42520884360` (`beta.5`) through `51777657830` ([`beta-17-publication.md`](beta-17-publication.md)) |
| 3 | Versioned manifest with immutable digests, architectures, commit, Alembic head; earlier artifacts kept; no secrets/dev deps; immutable PostgreSQL reference | Met | [`release/manifest.schema.json`](../../../release/manifest.schema.json); `release-manifest.json` published on `beta.5`–`beta.17` ([`beta-17-publication.md`](beta-17-publication.md)) |
| 4 | Clean registry-pull smoke on native architecture: non-root, same-origin proxy, Alembic, owner bootstrap, health/readiness, media persistence | Met | [`scripts/smoke-beta-images.py`](../../../scripts/smoke-beta-images.py) run in protected release runs `42520884360`–`51777657830` |
| 5 | Registry access, reproducible inputs, artifact verification and stack use documented; API artifacts clean (`api-check`) | Met | [`installation.md`](../../operate/installation.md), [`release-publication-preflight.md`](../../security/beta-distribution-001/release-publication-preflight.md), `make api-check` |
| 6 | Independent infra QA and exact-tree canonical FULL before delivery; publication separately authorized | Met via #158 / Covered by 1.0 gates | Original #142 lacked committed QA on final SHA; remediated by #158 QA + exact-head FULL + separately approved runs `42520884360`–`51777657830` ([`cert-05.md`](cert-05.md)); 1.0 covered by `G-VERIFY` and `G-DIST` |

- **Note on title:** `v0.1.0-beta.1` was superseded by `v0.1.0-beta.5` (first published paired release) through `v0.1.0-beta.17`.
- **Open criteria not covered by a 1.0 gate:** None.
- **Proposed disposition:** Move status from `in_progress` to **`implemented`** (per [`cert-05.md`](cert-05.md) recommendations 1, 2 and 4, reinforced by `beta.6`–`beta.17` publications).

### 1.3 `beta-postgres-repro-001` (`in_progress`, `release-work`)

Title: *"Rehearse every safe pre-publication beta distribution stage on GitHub-hosted infrastructure"*.
Evaluated in [`cert-05.md`](cert-05.md).

| # | Criterion (summary) | Evaluation | Evidence / 1.0 gate |
| --- | --- | --- | --- |
| 1 | Local command and non-publishing `ubuntu-24.04` workflow share staged publisher and pins | Met | [`.github/workflows/beta-release-rehearsal.yml`](../../../.github/workflows/beta-release-rehearsal.yml), `scripts/rehearse-beta-release.py`, [`beta-release-rehearsal.md`](../../security/beta-distribution-001/beta-release-rehearsal.md) |
| 2 | Two independent clean PostgreSQL builds match pins; descriptors retained | Met | Hosted runs `42482904548` and `42485751305` ([`cert-05.md`](cert-05.md)) |
| 3 | Builds, digest pull, manifest, scans, SBOM, artifact smoke, asset inventory and local promotion all pass | Met | Hosted runs `42494565435`, `42517706427`, `44042306847`, and `beta.17` run `51775441892` ([`beta-17-publication.md`](beta-17-publication.md)) |
| 4 | GHCR checked read-only; remote writes, attestations and Release API labeled untested | Met | [`beta-release-rehearsal.md`](../../security/beta-distribution-001/beta-release-rehearsal.md) |
| 5 | Publication requires exact-main CI with forced migration + hosted rehearsal; asset allowlist; no auto-resume | Met | [`release-publication-preflight.md`](../../security/beta-distribution-001/release-publication-preflight.md), `scripts/beta_release.py` |
| 6 | beta.3 first differing OCI byte established or bounded; no digest changed | Met | Layer 12 (`COPY LICENSE`) checkout mode `0644` vs `0664`, normalized ([`cert-05.md`](cert-05.md)) |
| 7 | Focused regressions and canonical FULL on exact final tree before delivery | Met with mitigation / Covered by 1.0 gate | #155's final 5 commits lacked a fresh FULL on `7e73762`, mitigated by passing hosted rehearsal `42494565435` on `7e73762` and #158's exact-head FULL on `484d2d1` ([`cert-05.md`](cert-05.md)); 1.0 covered by `G-VERIFY` and `G-DIST` |

- **Open criteria not covered by a 1.0 gate:** None.
- **Proposed disposition:** Move status from `in_progress` to **`implemented`** (per [`cert-05.md`](cert-05.md) recommendations 3 and 4).

### 1.4 `BETA-SECURITY-001` (`in_progress`, `release-work`)

Title: *"Remediate beta image vulnerabilities and harden explicitly authorized GHCR release security without weakening gates"*.

| # | Criterion (summary) | Evaluation | Evidence / 1.0 gate |
| --- | --- | --- | --- |
| 1 | Original & rebuilt exact-image HIGH/CRITICAL inventories, fix availability and runtime applicability retained; digest-pinned app base updates pass tests & artifact smoke; PostgreSQL maintenance separate | Met for beta / Covered by 1.0 gate | [`docs/security/beta-security-001/README.md`](../../security/beta-security-001/README.md) (`all-scan-inventories.json`, `summary.json`, `postgresql-applicability.json`, plus refreshes `frontend-nginx-1.30.7/`, `postgres-libxml2-2.13.9-r3/`, `postgres-libxml2-2.13.9-r5/`, `alpine-openssl-busybox-2026-12/`) and [`batch-06-hydrogen-security-remediation.md`](batch-06-hydrogen-security-remediation.md); 1.0 covered by `G-SEC` (clause 2) |
| 2 | Release tooling rejects unsafe caches, scans fail closed, protected CI/release identities & attestations verified, interrupted publication cannot claim complete release | Met | `scripts/beta_release.py`, `scripts/release-tools.py`, `scripts/test-beta-images.py`, [`beta-17-publication.md`](beta-17-publication.md), `G-DIST` |
| 3 | Remaining findings and any advisory-specific expiring VEX proposal require explicit operator acceptance; protected env & publication prerequisites documented | **Open for rc.1 images** / Covered by 1.0 gate | The 2026-11-03 VEX drafts (`docs/security/beta-security-001/vex-drafts.json`) expired `2026-12-03T00:00:00Z` and were never adopted; `1.0.0-rc.1` moves to PostgreSQL 19.0 and Alpine 3.25. Fresh scans and written operator dispositions on the actual rc.1 images are mandatory under `G-SEC` (clause 2). |
| 4 | Independent QA authorizes canonical FULL before delivery; no push/publication in implementation | Met for delivered work / Covered by 1.0 gate | [`wf-04-batch-06.md`](wf-04-batch-06.md), [`wf-04-batch-14b.md`](wf-04-batch-14b.md); 1.0 covered by `G-VERIFY` |

- **Finding:** The historical VEX drafts expired on 2026-12-03 and applied to PostgreSQL 18.6. `G-SEC` (clause 2) covers fresh image scans and written dispositions on the actual `1.0.0-rc.1` images before publication.
- **Proposed disposition:** Move status from `in_progress` to **`implemented`** (remediation tooling, CI SHA-pinning, production docs-route closure and beta base refreshes are delivered; fresh rc.1 image scan dispositions are enforced by `G-SEC`).

### 1.5 `BETA-DATA-001` (`in_progress`, `release-work`)

Title: *"Rehearse actual collection onboarding using existing import and manual workflows"*.

| # | Criterion (summary) | Evaluation | Evidence / 1.0 gate |
| --- | --- | --- | --- |
| 1 | Inventory representative operator data & media without committing sensitive records; map real source columns preserving unknowns/partial precision | **Open — not covered by any 1.0 gate** | Guide and private templates exist ([`beta-data-001.md`](../../archive/BETA-DATA-001/beta-data-001.md), [`beta-data-001-templates.md`](../../archive/BETA-DATA-001/beta-data-001-templates.md)), and the operator already runs real-collection betas through `beta.17`, but no committed sign-off record exists. No 1.0 gate rehearses private collection onboarding (`G-DATA` uses Golden/synthetic data). |
| 2 | Rehearse supported CSV kinds in isolated data (preview, ambiguous choices, atomic failures, reconciliation, repeated import conflicts) | Covered by 1.0 gates (synthetic) | `G-DATA` (CSV round-trip), `G-CORE` (step 9), plus `IMPORT-001`/`IMPORT-002` tests; private-sheet rehearsal has no committed record |
| 3 | Demonstrate manual entry for unsupported import kinds (Sowings, Events, Harvests, media); propose bounded import increment only if beta-blocking | Covered by 1.0 gate | `G-CORE` (steps 4, 5, 8); `IMPORT-002` XLSX wizard was also delivered |
| 4 | Record operator-reviewed onboarding evidence and unresolved data quality decisions; no real source data in Git | **Open — not covered by any 1.0 gate** | No committed onboarding sign-off record exists; `G-SOAK` covers 14-day operation of the live collection, not initial onboarding rehearsal |

- **Finding:** Criteria #1 and #4 are private-beta onboarding steps with no committed evidence and **no 1.0 gate covers them**, because onboarding Alessandro's private collection was a private-beta prerequisite, not a public 1.0 product gate.
- **Proposed disposition:** Re-class from `release-work` to **`record`** (keep `status: "in_progress"` as history), explicitly confirming that private-beta onboarding is no longer a 1.0 release blocker (live collection stability is gated by `G-SOAK`).

### 1.6 `BETA-ACCEPTANCE-001` (`planned`, `release-work`)

Title: *"Accept v0.1.0-beta.1 for continuing private real-collection use"*. Listed in
[`scope-v1.md` §Legacy version references](../scope-v1.md#legacy-version-references); real-host
checks from withdrawn `BETA-RUNTIME-001` were folded in on 2026-11-22.

| # | Criterion (summary) | Evaluation | Evidence / 1.0 gate |
| --- | --- | --- | --- |
| 1 | Durable host with current `compose.yaml`: HTTPS exposure, login/logout/session, secure cookies, exact origin & CSRF, private binary access, health, and **restart, reboot and process/DB failure recovery** | Partially covered by 1.0 gates; **host reboot & crash recovery open** | HTTPS/login/health/origin/CSRF covered by `G-INSTALL`, `G-SEC` (#1, #3), `G-DIAG`. **Finding:** explicit host reboot and process/DB crash recovery on the durable host are not named in `G-INSTALL` or `G-UPGRADE`. |
| 2 | Durable host with current `compose.yaml`: DB, media and backup bind-mount folders persist intact across container restart, **host reboot** and image update | Partially covered by 1.0 gates; **host reboot persistence open** | Persistence across install and image update is covered by `G-INSTALL` and `G-UPGRADE`. **Finding:** explicit host reboot persistence is not named in `G-INSTALL` or `G-UPGRADE`. |
| 3 | Owner accepts representative actual-data collection flows from identity through SeedLot, Sowing, Plant/group, observation/schedule, Harvest, stored material, seed conversion, shared media, History | Covered by 1.0 gates | `G-CORE` (steps 1–9, 12) and `G-SOAK` |
| 4 | Proposed 7-day disk-backed soak with reboot, planned upgrade, resource/data/log growth, errors, backup success, desktop/mobile use | Superseded & strengthened by 1.0 gates | `G-SOAK` (14 days on rc.1, Decision 8), `G-UPGRADE`, `G-PERF` |
| 5 | Paired backup, isolated complete restore + failed-upgrade recovery on durable host **meeting operator RPO/RTO & retention policy, independent encrypted recovery sets, secret/key recovery, post-snapshot data-loss decisions** | Mostly covered by 1.0 gates; **private RPO/RTO & encrypted off-host key recovery open** | Paired backup, isolated restore and failed-upgrade rollback are covered by `G-RESTORE` and `G-UPGRADE`. **Finding:** private RPO/RTO, retention policy, encrypted off-host recovery sets and secret/key recovery are not in `G-RESTORE`. |
| 6 | Independent QA & canonical FULL; operator admits `v0.1.0-beta.1` | Covered by 1.0 gates | `G-VERIFY` and `G-DIST`; `v0.1.0-beta.1` admission superseded by `v1.0.0-rc.1` (Decision 1) |

- **Findings:** Two host-operations items folded in from `BETA-RUNTIME-001` are not explicitly covered by any 1.0 gate: (a) verifying bind-mount persistence and recovery across a **host reboot** and container/DB crash on the durable host, and (b) Alessandro's private **RPO/RTO, retention, and encrypted off-host/key recovery** policy.
- **Proposed disposition:** Re-class from `release-work` to **`record`** (keep `status: "planned"`), and ask Alessandro to confirm whether host-reboot persistence should be added as a check in `G-INSTALL`/`G-SOAK` while keeping private RPO/RTO and off-host encryption in his personal NAS runbook.

---

## 2. Audit of the 40 `certify` evidence maps (`docs/release/evidence/certify/`)

All 40 `certify` entries in `docs/release/scope-v1.json` are `implemented` in `docs/features.json`
and have a map under `docs/release/evidence/certify/`. None is promoted here.

### 2.1 Broken or stale references found in the maps

1. **Stale feature statuses in `certify/README.md`:** `CUTTING-001` and `UI-SYSTEM-001` are still
   listed as `in_progress`, although both moved to `implemented` on 2026-11-21.
2. **Removed or renamed code and test files (7 maps):**
   - `attachment-003.md`: `frontend/src/media/ExternalCopyChoice.tsx` (removed in `#246`).
   - `lineage-003.md`, `ux-003.md`: `frontend/src/lineage/LineageStrip.test.tsx` (replaced by
     `frontend/src/lineage/LineagePanel.test.tsx` and `IdentityLineage.test.tsx`).
   - `ui-system-wave2-001.md`, `ux-003.md`, `ux-006.md`:
     `frontend/src/events/GlobalEventsScreen.test.tsx` and
     `frontend/src/history/HistoryScreen.test.tsx` (History and Journal merged into
     `frontend/src/history/JournalScreen.test.tsx`).
   - `ux-today-001.md`: `frontend/src/collection/DashboardPhotos.tsx` (photo rendering moved into
     `frontend/src/collection/DashboardScreen.tsx`).
   - `wgsrpd-crosswalk-v2.md`: pytest name
     `test_reviewed_crosswalk_contains_exactly_twenty_literal_pairs` (renamed to
     `test_v2_crosswalk_stays_frozen_at_twenty_literal_pairs` in
     `backend/tests/test_native_range_enrichment.py`).
3. **Renamed or merged G-UX page names (3 maps):**
   - `themes-001.md`: `Settings: Theme` (now `Settings → Appearance`) and `Settings: Labels` (now
     `Collection → Print labels`).
   - `ui-system-wave2-001.md`, `ux-006.md`: separate `History` page (`#/history`) is now merged
     into `Journal` (`#/events`, with `#/history` kept as an alias).
4. **Moved or archived documentation and review-script paths (14 maps, after `DOC-06`):**
   - `collection-visual-002.md` (`docs/collection-visual-002-handoff.md`, `docs/review/collection-visual-002/`)
   - `geography-003.md` (`docs/domain-model.md`, `docs/review/geography-visual-001/`)
   - `geography-visual-001.md` (`docs/geography-visual-001-handoff.md`)
   - `harvest-001.md` (`docs/harvest-inventory.md`, `docs/harvest-seed-conversion.md`, `docs/harvests.md`)
   - `import-001.md` (`docs/import-export.md`)
   - `lineage-003.md` (`docs/lineage-explorer.md`, `docs/review/lineage-003/...`)
   - `location-003.md` (`docs/location-descendant-aggregation.md`)
   - `measurement-001.md` (`docs/measurements.md`)
   - `media-visual-001.md` (`docs/media-visual-001-design-review.md`, `docs/review/media-visual-001/...`, `live-runtime.py`, `test-live-review.py`)
   - `phenology-001.md` (`docs/phenology-001-handoff.md`, `docs/phenology.md`, `docs/review/phenology-001/`)
   - `pwa-001.md` (`docs/pwa.md`)
   - `search-001.md` (`docs/search.md`)
   - `ui-polish-001.md` (`docs/ui-polish-001-review.md`)
   - `ui-system-001.md`, `ux-004.md` (`docs/ui-contract.md`)
   - `wcvp-default-001.md`, `wcvp-version-001.md`, `wgsrpd-crosswalk-v2.md` (`docs/native-range-enrichment.md`, `docs/wcvp-version-001.md`)

### 2.2 What the `1.0.0-rc.1` gates will cover vs. what would remain without evidence

- **Covered automatically by `G-VERIFY` (already test-mapped):** 4 entries are already fully
  mapped (`GERMINATION-001`, `IMPORT-001`, `SEARCH-001`, `TAXONOMY-002`, `UX-002` — 5 entries total),
  and the test-mapped criteria of the remaining 35 entries are re-verified on the rc.1 commit.
- **Covered by `1.0.0-rc.1` gates (`G-CORE`, `G-UX`, `G-SEC`, `G-RESTORE`, `G-INSTALL`, `G-UPGRADE`,
  `G-DOCS`, `G-DIST`, `G-VERIFY`):** 71 pending criteria across 27 entries (`ATTACHMENT-003 #1`,
  `ATTACHMENT-005 #4/#6/#7`, `BOTANICAL-IDENTITIES-VISUAL-001 #1/#3/#10`,
  `COLLECTION-VISUAL-002 #1–#5`, `CONTROLS-001 #4`, `CUTTING-001 #2–#7`, `ENG-01 #1–#3`,
  `FABLE-FIX-CUTTINGS #2–#5`, `GEOGRAPHY-VISUAL-001 #1/#2/#4/#7`, `HARVEST-001 #1/#5/#7`,
  `LINEAGE-003 #3`, `LOCATION-002 #3`, `LOCATION-003 #3`, `MAP-001 #6`, `MEASUREMENT-001 #4`,
  `PHENOLOGY-001 #4`, `PORTABLE-COMPOSE-001 #3–#5`, `THEMES-001 #3/#4`, `UI-POLISH-001 #5`,
  `UI-REDESIGN-EXPLORATION-001 #2–#5`, `UI-SYSTEM-001 #3/#4/#6–#10`,
  `UI-SYSTEM-WAVE2-001 #2/#3/#6`, `UX-003 #1/#2`, `UX-004 #1/#2`, `UX-005 #1–#3`,
  `UX-DATE-001 #2/#3`, `UX-TODAY-001 #1/#3/#4/#6`).
- **Would STILL remain without evidence after all rc.1 gates unless Alessandro rules on them (23
  criteria across 17 entries):**
  1. **11 proposed restatements (`R12`–`R15`, `R17`–`R23`):** `ATTACHMENT-003 #4` (`R12`),
     `GEOGRAPHY-003 #3` (`R13`), `UX-006 #3` (`R14`), `ATTACHMENT-005 #2` (`R15`),
     `WCVP-VERSION-001 #1` (`R17`) and `#4` (`R18`), `HARVEST-001 #4` (`R19`),
     `BOTANICAL-IDENTITIES-VISUAL-001 #6` (`R20`, also needs 3:1 contrast in G-UX),
     `CONTROLS-001 #3` (`R21`, tied to `U04`), `PORTABLE-COMPOSE-001 #1` (`R22`),
     `COLLECTION-VISUAL-002 #8` (`R23`) and `#7` (`CV2-06` deferred directory filters).
  2. **1 Quick Preview wording ruling (`FABLE-DP`):** `FABLE-FIX-CUTTINGS #1, #4`.
  3. **3 missing historical records / exceptions:**
     - `UI-REDESIGN-EXPLORATION-001 #6, #7, #8` (`U04`: no tracked screenshots or migration plan
       in `docs/design/florabase-next/`).
     - `BRAND-01 #1, #2, #3` (`BRAND-01-GAP`: no committed artwork hash manifest).
     - `WCVP-DEFAULT-001 #4`, `WGSRPD-CROSSWALK-V2 #5`, `MEDIA-VISUAL-001 #2` (`QA-PROSE-GAP`:
       QA / direction approval recorded only in `docs/progress.md` / PR bodies).
  4. **1 optional physical-device check (`FN-07`):** `PWA-001 #1` (physical Android/iOS browser
     installability; if `FN-07` is deferred, `PWA-001` stays `implemented` with experimental
     wording).
