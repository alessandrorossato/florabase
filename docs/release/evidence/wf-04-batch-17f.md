# WF-04 batch 17f integration evidence (`ci/batch-17f`)

Integration branch `ci/batch-17f`, base `origin/main` `b4d0591a156318c8c91f77b9f783c4f5d7224764`,
writer `claude-batch-17f`. Manifest: [batch-17f.json](batches/batch-17f.json).

## Sources (merge order)

| # | Feature | Branch | Tip | Writer | Reviewer | Source evidence | Release class |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | UI-POLISH-009 (link rows without edit/details icons, Edit dialog over the detail page, house confirm dialogs, empty-state actions, list defaults; reference picker and common-name search; dismissable popovers and seed lot, media, cover and purchase-context layouts) | `feat/ui-polish-009-lists` | `16b42019` | `neon-ui-polish-009-lists`, then `claude-ui-polish-009-lists` | `claude-ui-polish-009-review` | `docs/progress.md` | best-effort |
| 2 | MAPS-DISTRIBUTION-002 (stored regional GBIF density grid per taxon replacing saved raster tiles) | `feat/maps-distribution-002` | `604e026e` | `neon-maps-distribution-002`, then `claude-maps-distribution-002` | `claude-maps-distribution-002-review` | `docs/design/maps-distribution-002/README.md` | best-effort |

UI-POLISH-009 was built as three slices. `feat/ui-polish-009-forms` (`1908a108`, writer
`neon-ui-polish-009-forms`, A3–A5) and `feat/ui-polish-009-layouts` (`ae468e12`, writer
`neon-ui-polish-009-layouts`, A7 and A10) are merged into `feat/ui-polish-009-lists` at source
(`4d283387`, `afcd451e`), so the batch has one UI-POLISH-009 source. The Neon writers ran out of
credits mid-way; the lists and maps branches were completed by Claude writers after a writer
takeover. MAPS-DISTRIBUTION-002 merges the lists tip at source (`418a3db1`, ruling R11), so the
batch merges UI-POLISH-009 first and MAPS-DISTRIBUTION-002 adds only its own changes on top.

The first assembly of this batch (`ce1f2bfa` as the UI-POLISH-009 tip) passed every check, but its
UAT visual pass found a phone regression: the panel's `.wb-links > li { min-inline-size: 0 }` let
the flex items of the phone section strip shrink, so at 360 px the link labels drew over the next
icons. Fixed at source in `16b42019` (strip items `flex: none`, plus a CSS test in
`WorkbenchShell.test.tsx`), and the batch was rebuilt from `b4d0591a` with the new tip.

The first FULL on that rebuild (`6019242e`) failed once in `quality` on a frontend timing flake
(`App.test.tsx` geography record alert; 10/10 isolated and 3/3 loaded reruns passed). The second
FULL passed `quality` and failed in `integration`: the exact public-table inventory in
`test_botanical_identities.py` did not list the new `occurrence_density_grids` table. Fixed at
source in `604e026e` (one line), and the batch was rebuilt again from `b4d0591a`; the whole
integration suite now runs before the FULL.

Each source has an independent read-only review by a reviewer other than its writer. No source ran
its own FULL; the batch FULL covers both.

- Forms slice: review of `cdb5e41d` PASS with three fixes (menu placement in the visual viewport,
  no popover toggle while the result count changes, shared `ReferenceChoice` type out of
  `seed-lots`). Fixed at `1908a108`; delta review PASS.
- Layouts slice: review of `76d4114c` PASS WITH FIXES, eight items (duplicate `Popover` replaced by
  the existing `OverflowMenu`, shared cover actions, duplicate checkbox rules, first-line checkbox
  offset, 2.75rem phone checkbox rows, type token for the phone media heading, Branches actions
  close consistently, media screenshots). Code fixes at `ae468e12`; delta review PASS. The media
  screenshots were taken in the batch visual pass instead.
- Lists slice: review of `c102cb96` PASS WITH FIXES (a kept dirty draft after a typed or linked URL
  left navigation swallowed, closing a direct edit URL left Back reopening the editor,
  verification-impact placement, two guard nits) plus the conflict risk with the other slices.
  Fixed at `7d48e6ea`, then the source merges; delta review of `ce1f2bfa` PASS, including the five
  conflict resolutions. The phone-strip fix `16b42019` (4 CSS lines and one test) was reviewed as a
  delta during batch assembly.
- MAPS-DISTRIBUTION-002: Phase 1 design note `5a8452f7` approved with rulings R1–R11. Review of
  `418a3db1` PASS WITH FIXES (grid redraw on a system colour-scheme change, a living guide still
  citing the retired `EvidenceTiles.test.ts`). Fixed at `d5e39b6e`; delta checked. The table-inventory fix `604e026e` was reviewed as a delta
  during batch assembly.

## Conflict handling

- `feat/ui-polish-009-lists` resolved five hunks at source against the forms and layouts slices
  (`ConversionDialog.tsx`, `PlantScreen.tsx`, `SeedLotScreen.tsx`, `BotanicalIdentityCover.tsx`,
  `seed-refinement.css`); every line either side added is present in the result.
- `feat/maps-distribution-002` merged the lists tip at source; only `docs/progress.md` conflicted
  (both milestones kept).
- Batch preparation merged both sources without conflicts. Reconciliation edits
  `docs/progress.md` (batch milestone; the UI-POLISH-009 A2 line now states the final Back
  behaviour) and adds this file.

## Shared files and migrations

- One Alembic migration, `20261214_0061` (head `20261213_0060` → `20261214_0061`): new
  `occurrence_density_grids` table and deletion of legacy `occurrence-v1:` provider cache rows.
  [ADR 0025](../../decisions/0025-species-distribution-density-grid.md) records the decision.
  Golden pins moved to the new head (empty `occurrence_density_grids`, new canonical digests).
- Retired internal API operations (all `internal` under API-001, now `404`):
  `GET .../occurrence-map/tiles/{z}/{x}/{y}.png`, `GET .../occurrence-map/summary` and
  `GET|POST|DELETE .../occurrence-map/cache`, replaced by `GET|POST|DELETE
  .../occurrence-map/grid`. The API-001 stable set is unchanged.
- Deploy and startup remove known legacy `occurrence-cache-v1` tile files (non-recursive,
  pattern-only, no symlinks followed).
- No new dependency: the MVT decoder is pure Python.

## Open items

- Plants directory density: at 1280×800 five rows are above the fold (toolbar wraps to two lines,
  73 px rows). Accepted as a follow-up for the foundations PageFrame wave; no acceptance criterion
  sets a row count.
- Taxonomy tree **Branches** trigger (OverflowMenu) was not visually checked: the golden UAT data
  has no WFO source, so the tree diagram does not render. Covered by unit tests only.
- Intermittent frontend tests under load: `App.test.tsx` geography record alert,
  `SeedLotScreen.test.tsx` "Acquisition adapts Supplier for known Order…" and
  `SupplierScreen.test.tsx` "Direct edit URL opens the editor…" each failed in a loaded run and
  passed on rerun. Follow-up: harden their waits.
- The species distribution no-link copy reads "this BotanicalIdentity" (pre-existing on `main`).
