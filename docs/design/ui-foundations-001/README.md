# UI-FOUNDATIONS-001 — CSS cascade layers, `PageFrame`, and `RecordFrame`

> Summary: Phase 1 design for UI-FOUNDATIONS-001 (beta.15 wave 1): authoritative CSS cascade layer order and full 85-file mapping, `styles.css` split, `PageFrame` and `RecordFrame` APIs with complete caller migration tables, small consistency fixes, commit plan, intended visual changes, and items left out.

## Approved rulings (Phase 2 contract)

Phase 2 follows these confirmed rulings:

1. **Layer order & third-party CSS:** `@layer vendor, tokens, base, primitives, components, features, utilities;` declared once in `src/styles/layers.css`, with Leaflet imported via `@import "leaflet/dist/leaflet.css" layer(vendor);` and Fontsource kept as `@font-face`-only imports in entry files.
   - `import "./styles/layers.css";` must be the **very first import line** of `main.tsx`, `ui-lab/mount.tsx`, and `ScheduleUxPrototype/mount.tsx` — before `App` (which statically pulls in 6 CSS files). The guard test asserts first import of all, and `pnpm build` entry CSS is inspected to confirm the order statement precedes every `@layer` block.
   - **Commit 1 makes no file moves:** `styles.css` stays one file in its current order, divided into `@layer` blocks by ownership. Splitting and moving rules out of `styles.css` happens in Commit 2.
   - **Computed-style diffing:** After Commit 1 and again after Commit 2, a local uncommitted headless-Chromium CDP script compares computed styles (`color`, `background`, `border`, `font`, `padding`, `margin`, `size`, `display`, `position`, `z-index`, `outline`) of every visible element at 360 and 1440 px, light and dark, plus keyboard focus on main controls.
   - **Accessibility layer placement:** `prefers-reduced-motion` and `forced-colors` focus/selection rules live in `@layer utilities`. Every `outline: none` in layers above `base` is verified to have a visible focus replacement. No `[hidden]` rule may hide any element intentionally shown today.
2. **UX-55 (`RecordFrame` invariant header & `stats` placement — Option A):** Remove `collapsed` so the header has the same height on every tab. `RecordStats` moves to the top of the Overview tab panel. At 360×800 the tab bar must be visible without scrolling on every record type and every tab with a two-line title (measured heights reported). `KPI-NO-REMOUNT-001` tests stay unmodified. Summary cards that link to a tab preserve focus when the Overview panel unmounts.
3. **UX-56 (Phone header title & lone `+` action — Option A):** Clip only `PageFrame`'s `<h1>` inside `.wb-shell` at `<= 48rem` via `sr-only` (never on `RecordFrame`, never on `headingLevel={2}` inside dialogs). Check long titles at 360 px so critical parts are not lost to ellipsis. Remove **both** `font-size: 0` phone rules in `directory-system.css` (directory block ~line 624 and harvest block ~line 706). Use one row when Search and full label fit.
4. **Shell wrappers:** Retire `Page`, `ActivityPage`, and `DetailPage`; keep a thin `DirectoryPage` composing `PageFrame`. On a record route while loading (`DetailLoading` alone), missing (`RecordNotFound` alone), or failed (error + Retry without directory heading), do **not** render `PageFrame` with the directory title. Keep exactly one `<h1>` where the directory stays mounted behind a record or dialog. Add a test for a record route while loading.
5. **F-24 (`button--primary` & bare `<button>`):** Bare `button` and bare `.button-link` in `@layer primitives` become neutral/secondary. Solid primary fill applies to `.button--primary` and `button:where([type="submit"]):where(:not(.button--secondary, .button--quiet, .button--danger, .secondary))`. Every `<button>` without `type` (~31) gets an explicit `type`. Every classless `type="button"` (~166) and computed-class button (~18) is classified in `docs/design/ui-foundations-001/button-classification.md` and primary ones tagged. `button.secondary` migrates to `button--secondary`. Form submits and dialog confirms do not count against UX-51's one primary page action.
6. **UX-57 (Today type tokens):** Add `--type-data` and `--type-data-small` resolving via `--font-data` across all three palettes; move all raw sizes in `today.css` (lines 20, 28, 51, 58, 237, 264) to tokens.
7. **Form headers on `PageFrame`:** Migrate the 4 create/edit `DetailHeader` form headers to `PageFrame` (headers only; keep heading levels, `aria-labelledby` ids, and initial dialog focus).
8. **Runtime properties & guardrails:** Put `--wb-obscured-top`, `--wb-obscured-bottom`, and `--sidebar-width` defaults on `:root`; put `--record-stat-cols` and `--visual-natural-w` defaults on the element receiving the inline style (never a descendant); keep `--detail-plate`'s three distinct values where used. Keep `workspaceBreadcrumbs` and test eyebrow updates after same-section navigation. Check class prefixes before deleting any CSS rule. Stop and report after Commit 2 for review before starting Commit 3.

---

## 1. Cascade layers and stylesheet ownership

### 1.1 Layer order

Declared **once**, as the very first statement in `frontend/src/styles/layers.css`, imported on the **very first import line** (before `App` and all other imports) of every entry point (`src/main.tsx`, `src/ui-lab/mount.tsx`, `src/ui-pages/ScheduleUxPrototype/mount.tsx`):

```css
/* src/styles/layers.css — imported first in every entry point before App */
@layer vendor, tokens, base, primitives, components, features, utilities;

/* src/styles/vendor.css — imported second in main.tsx (CSS @import cannot follow @layer order) */
@import "leaflet/dist/leaflet.css" layer(vendor);
```

No other stylesheet in `frontend/src/` may declare a layer order statement (`@layer a, b, ...;`). Every project stylesheet wraps its rules in a single `@layer <name> { ... }` block (or two blocks where a file legitimately owns both a component rule and a utility/print helper, though single-layer files are preferred).

| Layer | Priority (low -> high) | Responsibility |
| --- | --- | --- |
| `vendor` | 1 (lowest) | Third-party stylesheets (`leaflet/dist/leaflet.css`). Always loses to our `base`, `primitives`, `components`, and `features` without `!important` or specificity inflation. |
| `tokens` | 2 | Custom property definitions, six palette × appearance sets, print and `forced-colors` token overrides (`src/styles/tokens.css`). |
| `base` | 3 | Box-sizing, document root/body typography, links, headings, `:focus-visible`, navigation-heading focus suppression, `prefers-reduced-motion`, document layout reset. |
| `primitives` | 4 | Stateless design-system building blocks: buttons (`.button--primary`, `.button--secondary`, `.button--quiet`, `.button--danger`, `.button-link`, `.control-action`, `.control-icon-button`, `.control-icon`), inputs/selects/textareas, `.field`, `.field-label`, `.notice`, `.card`, `.eyebrow`, `.botanical-name`, `.ui-badge`, `.ui-status-chip`, `.ui-metric`, `.ui-state`, `.ui-section-header`, `.stat-strip`, `.actions`. |
| `components` | 5 | Reusable multi-part UI components and shell chrome: `WorkbenchShell`, `PageFrame`, `RecordFrame`, `RecordTabs`, `Breadcrumbs`, `DirectoryPage` / `DirectoryTools` / `DirectoryWorkspace`, `TaskDialog`, `BottomSheet`, `EditWorkspace`, `OverflowMenu`, `Tooltip`, `ReferencePicker`, `FormSections`, `PartialDateField`, `Hierarchy`, `Fullscreen`, `SpecimenLabel`/`SpecimenPlate`, `DetailEmptyState`, `MaterialDeleteDialog`, `ServerErrorNotice`, `DemoExperience`, `UpdateNotice`, `LabelQrDialog`. |
| `features` | 6 | Domain-specific screens, workspaces, analytical maps, trees, calendars, print sheets, and prototypes. Can customize component layout slots cleanly without `!important` or deep `.app-content` specificity chains. |
| `utilities` | 7 (highest) | Single-purpose accessibility and visibility helpers: `.sr-only`, `prefers-reduced-motion`, `forced-colors` focus/selection rules, phone-title clip. |

### 1.2 Leaflet, Fontsource, and lazily loaded CSS

- **Leaflet CSS:** Currently `src/main.tsx:9` has an unlayered `import "leaflet/dist/leaflet.css"`. Because unlayered CSS beats every `@layer`, leaving it unlayered would cause Leaflet's `.leaflet-bar a`, `.leaflet-div-icon`, `.leaflet-container`, and `.leaflet-tooltip` rules to override our themed controls, 44 px touch targets, and provenance markers. Moving it into `src/styles/layers.css` via `@import "leaflet/dist/leaflet.css" layer(vendor);` (and removing the direct JS import from `main.tsx`) places every Leaflet rule in `vendor`, the lowest layer. Our Leaflet theme overrides in `components` (`controls.css` / `overlays.css`) and `features` (`provenance-map/origins.css`, `maps/maps.css`) then win cleanly by layer order, eliminating the `.provenance-map-marker { display: grid !important; }` hack (`styles.css:2225`).
- **Fontsource CSS:** The 10 `@fontsource*` imports in `main.tsx` (and 4 in `ui-lab/mount.tsx` and `ScheduleUxPrototype/mount.tsx`) contain only `@font-face` declarations — zero element or class selectors. `@font-face` is a global font registry rule unaffected by cascade layers, and `appearance/styles.test.ts:245-251` explicitly checks that `main.tsx` imports the Field Ledger Fontsource CSS files. Keeping the Fontsource imports in `main.tsx` (right after `layers.css`) preserves both the test and bundle behavior with zero cascade risk.
- **Lazily loaded page CSS:** Route screens (`SeedLotScreen`, `PlantScreen`, `ScheduleScreen`, `TaxonomyScreen`, `NativeApp`, etc.) are dynamically imported via `React.lazy` or `import()`. Vite injects each chunk's `<link rel="stylesheet">` when the chunk loads. Because `layers.css` is part of the entry bundle, the browser establishes `vendor < tokens < base < primitives < components < features < utilities` before any lazy chunk arrives. Every lazy stylesheet wraps its rules in its target layer (`@layer components` or `@layer features`) and never re-declares the layer order. Even if a lazy `components` stylesheet arrives after a `features` stylesheet, `features` still beats `components`.
- **Nested `@import` cleanup:** `harvests/collection-visual.css` currently starts with `@import "../components/collection-directory.css";` and `@import "../components/collection-visual.css";`. Because `@import` cannot appear inside `@layer { ... }`, `HarvestScreen.tsx` will import those two shared stylesheets directly (matching `PlantScreen`, `SowingScreen`, and `SupplierScreen`), and `harvests/collection-visual.css` will be a plain `@layer features` sheet. `styles.css`'s top `@import "./styles/tokens.css";` is likewise replaced by explicit entry imports after `layers.css`.
- **`!important` and cascade inversion:** In CSS Cascade Layers, `!important` reverses layer priority (`vendor` `!important` beats `features` `!important`). Removing all 11 non-print `!important` declarations (`8` in `styles.css`, `3` in `taxonomy/tree-explorer.css`) avoids reversed-layer traps. The only remaining `!important` rules are `@media print` (`tokens.css:442` `color-scheme: light !important;` and `labels/labels.css:192` `display: none !important;`), which the brief explicitly keeps.

### 1.3 Splitting `styles.css` (8,365 lines)

`src/styles.css` is split by ownership into layer-assigned files. Unused selectors are deleted only after grepping every `.ts`, `.tsx`, `.html`, and `.py` file under `frontend/` and `scripts/` to verify zero runtime or test references.

| Target file | Layer | Ownership extracted from `styles.css` (and overlaps consolidated from `foundation.css` / `normalization.css`) |
| --- | --- | --- |
| `styles/layers.css` | *(order + vendor)* | `@layer vendor, tokens, base, primitives, components, features, utilities;` + `@import "leaflet/dist/leaflet.css" layer(vendor);` |
| `styles/tokens.css` | `tokens` | Existing 501-line token source + default runtime custom properties (`--wb-obscured-top: 0px`, `--wb-obscured-bottom: 0px`, `--sidebar-width: 248px`) + `--type-data` / `--type-data-small`. |
| `styles/base.css` | `base` | Document reset, typography defaults, links, headings, `:focus-visible`, navigation-heading focus rule, `prefers-reduced-motion`, base print/forced-colors rules (absorbs base rules from `foundation.css` and `styles.css`). |
| `styles/primitives.css` | `primitives` | Buttons (including F-24 `.button--primary` and neutral bare `button`), `.button-link`, form inputs/selects/textareas, `.field`, `.notice`, `.card`, `.eyebrow`, `.botanical-name` (F-44), `.ui-badge`, `.ui-metric`, `.ui-state`, `.ui-section-header`, `.stat-strip`, `.actions`, `.lifecycle-badge` (absorbs primitive rules from `styles.css`, `foundation.css`, `normalization.css`). |
| `styles/controls.css` | `primitives` | Existing `ActionButton`, `ActionLink`, `IconButton`, `Icon`, `Tooltip`, Leaflet zoom-control sizing, compact appearance control. |
| `styles/shell-layout.css` | `components` | `.application-shell`, `.app-content`, `.workspace`, `.operational-layout`, `.reference-split`, `.quick-preview`, `.record-preview`, `.contextual-workflow`, `.workflow-choice`. |
| `styles/overlays.css` | `components` | `.task-dialog`, `.overflow-popover`, `.overflow-trigger`, `.reference-picker`, Leaflet theme surface overrides (moved from `normalization.css`). |
| `styles/forms.css` | `components` | `.form-section`, `.form-grid`, `.form-actions`, `.form-tabs` (`FormSections`), `.quantity-field`, `.checkbox-group`, `.advanced-fields` (untouched in DOM/behavior — Wave 2 owns form refactoring). |
| `styles/page-frame.css` | `components` | `PageFrame` header, `.page-identity`, `.page-tools`, `.page-actions`, directory density variant, phone title clip & toolbar layout (replaces `.page-header` rules scattered across `styles.css`, `foundation.css`, `normalization.css`). |
| `styles/record-frame.css` | `components` | `RecordFrame` + `RecordTabs` + `RecordActions` + `RecordStats` + `PhoneBackBar` + `PhoneRecordActions` (replaces `components/detail/detail-redesign.css` and `components/detail-page.css` once `DetailHeader` / `DetailTabs` are removed). |
| `styles/normalization.css` | `components` | Retained temporarily during Phase 2 Commit A (wrapped in `@layer components`) so step A stays zero-visual-diff and existing tests (`styles.test.ts`) pass continuously; rules migrated into `primitives.css` / `page-frame.css` / `overlays.css` in subsequent commits, with `styles.test.ts` updated alongside. |
| Feature slices extracted from `styles.css` | `features` | Domain rules moved into existing or dedicated feature stylesheets: `botanical-identities/botanical-identities.css`, `seed-lots/seed-refinement.css`, `sowings/sowings.css`, `plants/plants.css`, `harvests/collection-visual.css`, `locations/locations.css`, `events/activity.css`, `history/history.css`, `collection/dashboard.css`, `import-export/import-export.css`, `media/media.css`, `maps/maps.css`, `provenance-map/origins.css`, `geographic-places/geography-places.css`, `propagation/material-lineage.css`, `suppliers/supplier-refinement.css`, `labels/labels.css`, `bulk/bulk.css`, `saved-views/saved-views.css`. |
| `styles/utilities.css` | `utilities` | `.sr-only` and narrow visibility utilities. |

In Commit 1 (layer introduction), `src/styles.css` stays **one file in its current order**, divided into `@layer` blocks by ownership — no rules are moved between files yet so any computed-style difference has a single cause. Splitting `styles.css` into separate files and removing verified dead rules (after checking both full names and dynamic prefixes) happens in Commit 2.

### 1.4 Complete mapping of all 85 existing CSS files to layers

Every CSS file currently under `frontend/src/` (85 files verified on `f7f722df`):

| Layer | Files (current paths -> post-split fate) |
| --- | --- |
| `tokens` (1) | `styles/tokens.css` |
| `base` (1) | `styles/foundation.css` (split into `styles/base.css` + `styles/primitives.css`) |
| `primitives` (3) | `styles/controls.css`, `components/field-label.css`, `components/status.css` |
| `components` (19) | `shell/workbench.css`, `shell/server-error.css`, `shell/demo/demo.css`, `pwa/update-notice.css`, `styles/normalization.css`, `styles/directory.css`, `styles/directory-workspace.css`, `styles/directory-system.css`, `components/bottom-sheet.css`, `components/breadcrumbs.css`, `components/collection-directory.css`, `components/collection-page.css`, `components/collection-visual.css`, `components/detail-empty-state.css`, `components/detail-page.css`, `components/detail/detail-redesign.css`, `components/edit-workspace.css`, `components/fullscreen.css`, `components/hierarchy.css`, `components/material-delete-dialog.css`, `components/specimen.css`, `seed-lots/partial-date.css`, `photos/compact-gallery.css`, `labels/label-qr-dialog.css`, `timeline/record-timeline.css`, `whats-new/whats-new.css` *(26 files total)* |
| `features` (54) | `acquisitions/acquisitions.css`, `botanical-identities/botanical-identities.css`, `botanical-identities/common-names-field.css`, `botanical-profiles/native-range-enrichment.css`, `botanical-profiles/profile-enrichment.css`, `bulk/bulk-phone.css`, `collection/dashboard.css`, `collection/today.css`, `crosses/crosses.css`, `enrichment-sources/enrichment-sources.css`, `events/activity.css`, `events/event-feed.css`, `field-capture/field-capture.css`, `field-capture/outbox/outbox-status-strip.css`, `geography/geography.css`, `harvests/collection-visual.css`, `harvests/directory.css`, `identifications/identifications.css`, `labels/labels.css`, `lineage/ancestry-explorer.css`, `lineage/identity-lineage.css`, `lineage/lineage-panel.css`, `lineage/lineage-strip.css`, `locations/hierarchy.css` *(1-line comment only — remove if unused)*, `maps/hover-photos.css`, `maps/maps.css`, `media/media.css`, `mobile/native-onboarding.css`, `mobile/native-scan.css`, `mobile/native-share.css`, `move/move.css`, `native-ranges/native-ranges.css`, `orders/orders.css`, `propagation/material-lineage.css`, `provenance-map/origins.css`, `quick-add/quick-add.css`, `record/record.css`, `reference-catalog/reference-catalog.css`, `schedule/calendar.css`, `schedule/schedule.css`, `seed-lots/seed-refinement.css`, `settings/settings.css`, `species-distribution/species-distribution.css`, `suppliers/supplier-refinement.css`, `taxonomy/explorer.css`, `taxonomy/refinement.css`, `taxonomy/taxonomy.css`, `taxonomy/tree-explorer.css`, `ui-lab/lab.css`, `ui-pages/Cuttings/cuttings-directory.css`, `ui-pages/Enrichment/enrichment-page.css`, `ui-pages/ScheduleUxPrototype/prototype.css`, `workspaces/workspace-home.css` *(53 files)* |
| *Split monolith* (1) | `styles.css` (8,365 lines -> split across `base`, `primitives`, `components`, `features`, `utilities` per §1.3) |

*(Count check: 1 + 1 + 3 + 26 + 53 + 1 = **85 CSS files**.)*

### 1.5 Stylelint baseline reduction plan (154 violations -> ~11 print-only)

| Rule | Current (`f7f722df`) | Target | Plan |
| --- | ---: | ---: | --- |
| `florabase/no-literal-var-fallback` | 113 | **0** | Remove all 103 fallbacks on tokens already declared in `tokens.css`. Declare default values for the 10 runtime/local properties (`--wb-obscured-top: 0px`, `--wb-obscured-bottom: 0px`, `--sidebar-width: 248px` in `tokens.css`; `--record-stat-cols: 4` in `record-frame.css`; `--visual-natural-w: 50%` in `specimen.css`; `--detail-plate: 4.5rem` if still used) and remove their literal fallbacks. |
| `declaration-no-important` | 12 | **1** | Remove all 8 in `styles.css` (fixed by layer order and matched selectors) and all 3 in `taxonomy/tree-explorer.css` (lines 266–268; fixed by placing `tree-explorer.css` in `@layer features` above `primitives` and matching `.tree-node-expand` specificity). Keep the 1 `@media print` rule in `labels/labels.css:192`. |
| `color-no-hex` | 15 | **2** | Fix `schedule/schedule.css:108` (1, `var(--border)`), `mobile/native-onboarding.css` (5, map to `--rail-background`, `--rail-text`, `--danger`, `--on-primary`), `ui-lab/lab.css` (7, map to `--rail-*` and `--border-strong`). Keep the 2 print-cut-line hexes in `labels/labels.css:367,371`. |
| `color-named` | 11 | **8** | Fix `styles/directory.css:779-782` (3, map to `--on-overlay` and `--mask-opaque`). Keep the 8 physical paper `white`/`black` rules in `labels/labels.css` (required by `appearance/styles.test.ts:68`). |
| `function-disallowed-list` | 3 | **0** | Fix `mobile/native-scan.css:27` (1, `var(--elevation-overlay)`) and `mobile/native-onboarding.css:126-127` (2, `var(--scrim-strong)` and `color-mix(in srgb, var(--rail-text) 16%, transparent)`). |
| **Total** | **154** | **11** | All 11 remaining violations are physical print-label geometry/paper rules in `labels/labels.css`. |

### 1.6 Layer enforcement test

Extend `frontend/src/appearance/cssTokens.test.ts` (and keep it registered in `scripts/verification-impact.json`) with a static CSS-layer guard that parses every `frontend/src/**/*.css` file:
1. Exactly one file (`src/styles/layers.css`) declares the layer order `@layer vendor, tokens, base, primitives, components, features, utilities;` and `@import "leaflet/dist/leaflet.css" layer(vendor);`.
2. Every other `.css` file under `frontend/src/` contains **zero** unlayered style rules, **zero** layer-order re-declarations, and only uses layer names from the declared allowlist (`tokens`, `base`, `primitives`, `components`, `features`, `utilities`). (`@page` and `@keyframes` inside `@layer` or at top-level as allowed by CSS spec are handled accurately; a unit test case verifies the guard catches an unlayered selector and an unknown layer name.)
3. `src/main.tsx`, `src/ui-lab/mount.tsx`, and `src/ui-pages/ScheduleUxPrototype/mount.tsx` import `layers.css` as their **very first import statement** (before `App` and before any component or stylesheet) and do not directly import `leaflet/dist/leaflet.css`.
4. After `pnpm build`, the built entry stylesheet starts with the layer-order statement before any `@layer` block.

---

## 2. APIs of `PageFrame` and `RecordFrame`

### 2.1 `PageFrame` (`frontend/src/components/PageFrame.tsx`)

Replaces `PageHeader`, `WorkspaceIntro`, `ActivityPageHeader`, `GeographyHeader`, `Page`, `ActivityPage`, and the 4 create/edit form callers of `DetailHeader`.

```ts
export interface PageFrameProps {
  /** Visible heading text or structured node (e.g. <BotanicalName variant="title" />). */
  title: ReactNode;
  /** Stable id for the heading and section aria-labelledby. Auto-generated if omitted. */
  titleId?: string;
  /** 1 for routed pages (default); 2 only inside modal EditWorkspace form headers. */
  headingLevel?: 1 | 2;
  /** Optional ref for programmatic focus in modal/editor flows. */
  headingRef?: RefObject<HTMLHeadingElement | null>;
  /**
   * Explicit breadcrumb trail (e.g. Geography sub-views, create/edit forms, deep lineage).
   * When omitted on a top-level section route, derived from the route's owning workspace
   * via workspaceOfHash(window.location.hash) — never defaults to "Collection reference" (F-41).
   */
  breadcrumbs?: BreadcrumbItem[];
  /**
   * Explicit eyebrow override (e.g. formatted date on Today, or "" on PageNotFound).
   * When omitted and no breadcrumbs apply, falls back to the route's workspace label.
   */
  eyebrow?: string;
  /** Concise subtitle, description, or edit-form DetailContext. */
  description?: ReactNode;
  /** At most one primary page action: solid ActionButton/ActionLink, icon + label, no typed "+" (UX-51). */
  primaryAction?: ReactNode;
  /** Optional secondary/contextual header actions rendered beside primaryAction. */
  actions?: ReactNode;
  /** Shared toolbar slot (DirectoryTools, DashboardSearch, etc.). */
  tools?: ReactNode;
  /** "directory" holds the compact directory heading geometry from first render. */
  density?: "default" | "directory";
  /** "section" (default) for routed pages; "div" when embedded inside a modal dialog. */
  as?: "section" | "div";
  className?: string;
  children?: ReactNode;
}
```

Key behavioral guarantees:
- **Eyebrow / Breadcrumbs (F-41):** Removes the hardcoded `eyebrow = t("referenceUI.collectionReference")` default from `ReferenceUI.tsx:47`. Derives workspace context from `workspaceOfHash(window.location.hash)` (falling back to no eyebrow on unplaced routes like `#/not-found` or standalone lab/prototype mounts).
- **Single primary action (UX-51):** Every primary page CTA uses `<ActionButton variant="primary" icon="add">` (or `icon="print"`, etc.) with plain i18n text and **no typed `+`** prefix. The single `+ Record` entry in `WorkbenchShell` (`ENTRY-FLOW-001`) is unchanged; no extra creation menus are added.
- **Phone presentation (UX-56 & `SHELL-A11Y-001`):** Inside `.wb-shell` at `<= 48rem`, the page's `<h1>` is clipped via `sr-only` (never `display: none`, `hidden`, or `aria-hidden="true"`), so `.wb-mobile-title` shows the title once, screen readers and `usePageTitle` still see the single `<h1>` in `<main>`, and navigation focus moves to `<h1>` identically to `SHELL-A11Y-001`. Standalone pages outside `.wb-shell` (sign-in, native onboarding, UI Lab) keep `<h1>` visible at all widths. Directory toolbars drop the `font-size: 0` icon-only primary button hack so no lone `+` takes its own row.
- **Activity toolbar helper:** `ActivityPageHeader` is deleted. Journal, History, Schedule, and ScheduleUxPrototype compose `PageFrame` with a small `ActivityTools` helper (wrapping `DirectoryTools` + search + active-filter clear button + `.activity-filter-fields`) in `events/ActivityTools.tsx`.
- **Geography breadcrumbs helper:** `GeographyHeader` is deleted. The 5 Geography screens pass `breadcrumbs={geographyBreadcrumbs(view)}` (pure helper in `geography/routes.ts`) directly to `PageFrame`.
- **DirectoryPage composition:** `DirectoryPage` becomes a thin layout composition around `PageFrame` accepting `frameProps` (or `header` replaced by `PageFrame` props) and rendering the `.ui-directory-frame` / `.ui-directory-main` / `inspector` slots. `Page` and `ActivityPage` are deleted.

### 2.2 `RecordFrame` (`frontend/src/components/detail/RecordFrame.tsx`)

Replaces `DetailPage`, `RecordHeader`, `DetailHeader` (record detail callers), and `DetailTabs`. Composes `RecordActions` and `RecordTabs` directly.

```ts
export interface RecordFrameProps<T extends string = string> {
  /** Outer semantic element. Default "article". */
  as?: "article" | "section" | "div";
  ariaLabel?: string;
  className?: string;
  /** Breadcrumb trail (wide: Breadcrumbs + navControls; phone: "← Parent" PhoneBackBar + navControls). */
  breadcrumbs?: BreadcrumbItem[];
  navControls?: ReactNode;
  /** Small-caps kind eyebrow (e.g. "Seed lot", "Supplier", "Media asset"). */
  kindLabel: string;
  /** Single <h1> record title. */
  title: ReactNode;
  titleId?: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  /** Structured botanical name (renders via <BotanicalName variant="title" />). */
  scientificName?: ReactNode;
  status?: ReactNode;
  location?: ReactNode;
  subtitle?: ReactNode;
  /** Photo thumbnail or matching Add photo placeholder. */
  thumbnail?: ReactNode;
  onAddPhoto?: MouseEventHandler<HTMLButtonElement>;
  /** At most one primary action for this record type. */
  primaryAction?: ReactNode;
  onEdit?: (trigger: HTMLButtonElement) => void;
  editLabel?: string;
  /** Secondary actions in Actions ▾ menu; items with quick: true + icon also render beside Actions on wide screens (LABEL-002 QR). */
  actions?: RecordActionItem[];
  /** Always rendered last in Actions ▾ after a separator with button--danger. */
  deleteAction?: RecordActionItem | null;
  /** KPI-NO-REMOUNT-001: closes phone action sheet on record change without remounting. */
  resetKey?: string;
  /** Optional shared tablist (omitted on single-view records like Media, Geographic place, Acquisition). */
  tabs?: readonly RecordTabItem<T>[];
  activeTab?: T;
  onSelectTab?: (id: T) => void;
  defaultTab?: string;
  syncHash?: boolean;
  tabsAriaLabel?: string;
  /** Active tab panel(s) or record body. */
  children: ReactNode;
}
```

Key behavioral guarantees:
- **Invariant header height (UX-55):** There is **no `collapsed` prop**. Breadcrumbs/back-bar, thumbnail (or `Add photo`), kind eyebrow, `<h1>` title, scientific name + status + location/subtitle, and actions stay rendered at the exact same height on every tab. `RecordStats` (`record-stats`) is exported as a companion primitive rendered at the top of the Overview tab panel (Option A, recommended) so switching tabs never jumps the tab bar vertically.
- **No remount (`KPI-NO-REMOUNT-001`):** `RecordFrame` never keys on record ID internally; `resetKey` resets `PhoneRecordActions` state cleanly without remounting; all existing `KPI-NO-REMOUNT-001` tests stay unmodified and green.
- **Tabs & hash routing:** `RecordFrame` renders `RecordTabs` directly when `tabs` is provided, preserving `replaceTabInHash`, legacy tab aliases, roving tabindex, horizontal phone auto-scroll, and `F-29` `aria-controls` presence checks. `RecordTabs` remains exported standalone for the two non-record tablist callers (`Enrichment.tsx` and `record/ParentPickerFlow.tsx`, replacing the hand-written tablist in `ParentPickerFlow.tsx:456-489`).
- **Suppliers migration:** `SupplierScreen` replaces `DetailHeader` + `SpecimenPlate`/`SpecimenLabel` header layout + `DetailTabs` with `RecordFrame` (`thumbnail`, `status`, `onEdit`, `actions`, `deleteAction`, `tabs` with `syncHash={true}`), moving its `SpecimenLabel` / key facts into the Overview tab so Supplier matches every other record type.
- **Media, Geography place, Acquisition migrations:** `MediaScreen` (`DetailHeader`), `GeographyScreen` (`DetailHeader`), and `AcquisitionsScreen` detail (`PageHeader`) migrate to tabless `RecordFrame` so every record type in Florabase shares one frame.

### 2.3 Complete caller mapping tables

#### A. `PageHeader` callers (43 non-test sites on `f7f722df`)

| Current file & line(s) | Current wrapper + header | New form | Notes |
| --- | --- | --- | --- |
| `acquisitions/AcquisitionsScreen.tsx:147` | `Page` + `PageHeader` | `PageFrame` (`primaryAction`) | Directory view; drop `Page`. |
| `acquisitions/AcquisitionsScreen.tsx:385` | `<section>` + `PageHeader` | `RecordFrame` (tabless) | Acquisition detail record; moves Edit + Delete into `RecordActions`. |
| `botanical-identities/BotanicalIdentityScreen.tsx:2590` | `<section>` + `PageHeader` | `PageFrame` (`density="directory"`, `tools`) | Removes typed `+` from `Add to collection` if present. |
| `collection/DashboardScreen.tsx:610` | `Page` + `PageHeader` | `PageFrame` (`eyebrow={dayLabel(localDay())}`, `tools`) | Keeps date eyebrow; `today.css` moves to pure type tokens (UX-57). |
| `components/CollectionUI.tsx:245` | `WorkspaceIntro` delegate | **Deleted** | `WorkspaceIntro` removed. |
| `events/ActivityPageHeader.tsx:44` | `ActivityPageHeader` delegate | **Deleted** | `ActivityPageHeader` removed. |
| `field-capture/FieldCaptureDraftsScreen.tsx:438,462,491` | `Page` + `PageHeader` (3 states) | `PageFrame` (`breadcrumbs` on drafts) | Migrates `button--primary` links to `ActionLink variant="primary"`. |
| `field-capture/FieldCaptureScreen.tsx:1509,1533,1559` | `Page` + `PageHeader` (3 states) | `PageFrame` | Migrates `button--primary` CTAs to `ActionButton` / `ActionLink`. |
| `field-capture/FieldOutboxScreen.tsx:158` | `Page` + `PageHeader` | `PageFrame` | Migrates `button--primary` CTAs to `ActionButton` / `ActionLink`. |
| `geography/GeographyHeader.tsx:34` | `GeographyHeader` delegate | **Deleted** | `GeographyHeader` removed. |
| `harvests/HarvestScreen.tsx:468` | `<section>` + `PageHeader` | `PageFrame` (`breadcrumbs`) | New Harvest full-page form. |
| `import-export/ImportExportScreen.tsx:244` | `Page` + `PageHeader` | `PageFrame` | Settings workspace eyebrow derived from route. |
| `labels/LabelsScreen.tsx:239` | `Page` + `PageHeader` | `PageFrame` (`primaryAction`) | Print button stays primary `ActionButton`. |
| `lineage/AncestryExplorer.tsx:452,500` | `<section>` + `PageHeader` (2 states) | `PageFrame` (`title={<BotanicalName variant="title" ... />}`) | Drops `titleClassName="scientific-name"` prop. |
| `lineage/IdentityLineage.tsx:166,204` | `<section>` + `PageHeader` (2 states) | `PageFrame` (`title={<BotanicalName variant="title" ... />}`) | Drops `titleClassName="scientific-name"` prop. |
| `lineage/LineageHome.tsx:179` | `<section>` + `PageHeader` | `PageFrame` | Explore workspace eyebrow derived from route. |
| `locations/LocationScreen.tsx:837` | `<section>` + `PageHeader` | `PageFrame` (`density="directory"`, `tools`) | Keeps hierarchy tree; primary action via `ActionButton variant="primary"`. |
| `record/RecordScreen.tsx:131` | `Page` + `PageHeader` | `PageFrame` (`eyebrow`, `actions`) | Unplaced route (`#/record`); keeps explicit `eyebrow` & Back link. |
| `reference-catalog/ReferenceCatalogScreen.tsx:498` | `<section>` + `PageHeader` | `PageFrame` (`tools`) | Explore workspace eyebrow derived from route. |
| `settings/AboutScreen.tsx:66` | `Page` + `PageHeader` | `PageFrame` | Settings workspace. |
| `settings/AccountScreen.tsx:408` | `Page` + `PageHeader` | `PageFrame` | Settings workspace. |
| `settings/DataSourcesScreen.tsx:121` | `Page` + `PageHeader` | `PageFrame` | Settings workspace. |
| `settings/HelpScreen.tsx:16` | `Page` + `PageHeader` | `PageFrame` | Settings workspace. |
| `settings/MediaSettingsScreen.tsx:29` | `Page` + `PageHeader` | `PageFrame` | Settings workspace. |
| `settings/SettingsScreen.tsx:17` | `Page` + `PageHeader` | `PageFrame` | Settings workspace (Theme). |
| `shell/PageNotFound.tsx:13` | `Page` + `PageHeader` | `PageFrame` (`eyebrow=""`) | Unplaced route; no workspace eyebrow. |
| `taxonomy/TaxonomyScreen.tsx:1013` | `<section>` + `PageHeader` | `PageFrame` (`breadcrumbs` / `tools`) | Keeps tree/list controls intact. |
| `ui-lab/Lab.tsx:132,368,602,633` | `Page`/`DirectoryPage`/`ActivityPage` + `PageHeader` (4 uses) | `PageFrame` / `DirectoryPage` | Updates lab specimens to `PageFrame` + `RecordFrame`. |
| `ui-pages/Cuttings/CuttingForm.tsx:908` | `Page` + `PageHeader` | `PageFrame` (`breadcrumbs`) | Create cuttings form. |
| `ui-pages/Cuttings/Cuttings.tsx:254` | `DirectoryPage` + `PageHeader` | `DirectoryPage` (composing `PageFrame`) | `density="directory"`. |
| `ui-pages/Enrichment/Enrichment.tsx:1147` | `DirectoryPage` + `PageHeader` | `DirectoryPage` (composing `PageFrame`) | Keeps standalone `RecordTabs` (`syncHash={false}`). |
| `ui-pages/ScaffoldDirectoryExample/ScaffoldDirectoryExample.tsx:23` | `DirectoryPage` + `PageHeader` | `DirectoryPage` (composing `PageFrame`) | Updated to match new `scripts/ui_page.py` output. |
| `workspaces/WorkspaceHome.tsx:323,454` | `Page` + `PageHeader` (2 uses) | `PageFrame` (`eyebrow`) | WorkspaceHome + SettingsOverview; card anatomy unified (UX-52). |

#### B. `WorkspaceIntro` callers (16 non-test sites in 7 files — component deleted)

| Current file & line(s) | Current usage | New form | Notes |
| --- | --- | --- | --- |
| `harvests/HarvestScreen.tsx:543` | Directory header (`WorkspaceIntro`) | `PageFrame` (`density="directory"`, `tools`) | Drops `WorkspaceIntro`; uses `PageFrame` directly. |
| `media/MediaScreen.tsx:575` | Directory header (`WorkspaceIntro`) | `PageFrame` (`density="directory"`, `tools`) | Drops `WorkspaceIntro` and redundant `sr-only` `<h1>` when detail is active. |
| `orders/OrderScreen.tsx:1141,1268` | Loading/error `contextOnly` + `DirectoryPage` header | Record route: `DetailLoading` / `RecordNotFound` / error + Retry (no directory `PageFrame`); directory route: `DirectoryPage` | Eliminates `contextOnly` without emitting a directory `<h1>` on record routes. |
| `plants/PlantScreen.tsx:2198,2220,3653` | Loading, error, directory (`contextOnly` when detail/create) | Record route: `DetailLoading` / `RecordNotFound` / error + Retry (no directory `PageFrame`); directory route: `PageFrame` | Eliminates `contextOnly`; keeps single `<h1>` when directory stays mounted `inert` behind `EditWorkspace` modal. |
| `seed-lots/SeedLotScreen.tsx:1599,1622,1643,2752` | Loading, error, not-found `contextOnly`, directory | Record route: `DetailLoading` / `RecordNotFound` / error + Retry (no directory `PageFrame`); directory route: `PageFrame` | Eliminates `contextOnly`; keeps single `<h1>` when directory stays mounted `inert` behind `EditWorkspace` modal. |
| `sowings/SowingScreen.tsx:1336,1359,1912` | Loading, error, directory (`contextOnly` when detail/create) | Record route: `DetailLoading` / `RecordNotFound` / error + Retry (no directory `PageFrame`); directory route: `PageFrame` | Eliminates `contextOnly` without emitting a directory `<h1>` on record routes. |
| `suppliers/SupplierScreen.tsx:1397,1481` | Loading `contextOnly` + `DirectoryPage` header | Record route: `DetailLoading` / `RecordNotFound` / error + Retry (no directory `PageFrame`); directory route: `DirectoryPage` | Eliminates `contextOnly` without emitting a directory `<h1>` on record routes. |

#### C. `GeographyHeader` callers (5 non-test sites — component deleted)

| Current file & line | Current usage | New form |
| --- | --- | --- |
| `geography/GeographyOverview.tsx:252` | `GeographyHeader view="overview"` | `PageFrame` (`breadcrumbs={geographyBreadcrumbs("overview")}`, `title="Geography"`, `titleId="geography-title"`) |
| `geographic-places/GeographyScreen.tsx:621` | `GeographyHeader view={places\|sites}` | `PageFrame` (`breadcrumbs={geographyBreadcrumbs(...)}`, `density="directory"`, `tools`) |
| `native-ranges/NativeRangesScreen.tsx:1030` | `GeographyHeader view="native-ranges"` | `PageFrame` (`breadcrumbs={geographyBreadcrumbs("native-ranges")}`, `density="directory"`, `tools`) |
| `provenance-map/ProvenanceMapScreen.tsx:94` | `GeographyHeader view="origins"` | `PageFrame` (`breadcrumbs={geographyBreadcrumbs("origins")}`, `density="directory"`, `tools`) |
| `species-distribution/SpeciesDistributionScreen.tsx:448` | `GeographyHeader view="species-distribution"` | `PageFrame` (`breadcrumbs={geographyBreadcrumbs("species-distribution")}`, `density="directory"`, `tools`) |

#### D. `ActivityPageHeader` & `ActivityPage` callers (4 header + 5 shell sites — both deleted)

| Current file & line(s) | Current usage | New form | Notes |
| --- | --- | --- | --- |
| `events/GlobalEventsScreen.tsx:104,108` | `ActivityPage` + `ActivityPageHeader` | `PageFrame` + `ActivityTools` | Drops typed `+` from `+ Record` if used as primary button label (uses `icon="add"`). |
| `history/HistoryScreen.tsx:106,110` | `ActivityPage` + `ActivityPageHeader` | `PageFrame` + `ActivityTools` | Read-only; no primary mutation action. |
| `schedule/ScheduleScreen.tsx:830,834` | `ActivityPage` + `ActivityPageHeader` | `PageFrame` + `ActivityTools` | Drops typed `+` from `+ Schedule activity` (`icon="add"` + `"Schedule activity"`, UX-51). |
| `ui-pages/ScheduleUxPrototype/ScheduleUxPrototype.tsx:491,495` | `ActivityPage` + `ActivityPageHeader` | `PageFrame` + `ActivityTools` | Prototype stays runnable with shared frame. |
| `ui-lab/Lab.tsx:599` | `ActivityPage` + `PageHeader` | `PageFrame` | Lab activity specimen. |

#### E. `RecordHeader` + `DetailPage` + `RecordTabs` callers (9 record types)

| Current file & line(s) | Current usage | New form | Notes |
| --- | --- | --- | --- |
| `botanical-identities/BotanicalIdentityScreen.tsx:808,844,1024` | `DetailPage` + `RecordHeader` + `RecordTabs` | `RecordFrame` (`as="section"`, `tabs`) | Removes `collapsed={tab !== "overview"}`; `RecordStats` in Overview panel; `BotanicalName`. |
| `harvests/HarvestScreen.tsx:720,721,829` | `DetailPage` + `RecordHeader` + `RecordTabs` | `RecordFrame` (`tabs`) | Keeps `quick` QR action (`LABEL-002`); removes `collapsed`. |
| `locations/LocationScreen.tsx:1093,1097,1245` | `DetailPage` + `RecordHeader` + `RecordTabs` | `RecordFrame` (`tabs`) | Removes `collapsed`. |
| `orders/OrderScreen.tsx:394,398,457` | `DetailPage` + `RecordHeader` + `RecordTabs` | `RecordFrame` (`tabs`) | Removes `collapsed`. |
| `plants/PlantScreen.tsx:481,811,812` | `DetailPage` + `RecordHeader` + `RecordTabs` | `RecordFrame` (`resetKey`, `tabs`) | Preserves `KPI-NO-REMOUNT-001` & `LABEL-002` quick QR; removes `collapsed`. |
| `seed-lots/SeedLotScreen.tsx:723,728,880` | `DetailPage` + `RecordHeader` + `RecordTabs` | `RecordFrame` (`as="section"`, `resetKey`, `tabs`) | Preserves `KPI-NO-REMOUNT-001` & `LABEL-002` quick QR; removes `collapsed`. |
| `sowings/SowingScreen.tsx:651,652,780` | `DetailPage` + `RecordHeader` + `RecordTabs` | `RecordFrame` (`resetKey`, `tabs`) | Preserves `KPI-NO-REMOUNT-001`; removes `collapsed`. |
| `ui-pages/Cuttings/CuttingDetails.tsx:566,567,669` | `DetailPage` + `RecordHeader` + `RecordTabs` (lot) | `RecordFrame` (`as="div"`, `tabs`) | Removes `collapsed`; migrates bare `New attempt` `<button>` to `ActionButton variant="primary"`. |
| `ui-pages/Cuttings/CuttingDetails.tsx:1735,1736,1822` | `DetailPage` + `RecordHeader` + `RecordTabs` (attempt) | `RecordFrame` (`as="div"`, `tabs`) | Removes `collapsed`; migrates bare primary buttons to `ActionButton`. |

#### F. `DetailHeader` & `DetailTabs` callers (7 header + 1 tab site — both deleted)

| Current file & line(s) | Current usage | New form | Notes |
| --- | --- | --- | --- |
| `suppliers/SupplierScreen.tsx:407,418,506` | `DetailPage` + `DetailHeader` + `DetailTabs` | `RecordFrame` (`tabs` via `RecordTabs`) | Moves `SpecimenLabel` facts into Overview panel; `DetailTabs` deleted. |
| `geographic-places/GeographyScreen.tsx:869,898` | `DetailPage` + `DetailHeader` | `RecordFrame` (`as="section"`, tabless) | Moves `Create local child` to `primaryAction` (`ActionButton variant="primary"`), `New local place` + Edit + Delete into `RecordActions`. |
| `media/MediaScreen.tsx:789` | `<article>` + `DetailHeader` | `RecordFrame` (tabless) | `Link to another record` as `primaryAction` (`ActionButton`), Edit via `onEdit`, Delete in `deleteAction`. |
| `seed-lots/SeedLotScreen.tsx:2178` | `DetailHeader` (create/edit form) | `PageFrame` (`as="div"`, `headingLevel={selected ? 2 : 1}`, `breadcrumbs`) | Form header inside create page or `EditWorkspace` modal. |
| `sowings/SowingScreen.tsx:1632` | `DetailHeader` (create/edit form) | `PageFrame` (`as="div"`, `headingLevel={selected ? 2 : 1}`, `breadcrumbs`) | Form header inside create page or `EditWorkspace` modal. |
| `plants/PlantScreen.tsx:3049` | `DetailHeader` (create/edit/extract form) | `PageFrame` (`as="div"`, `headingLevel={isEditModal ? 2 : 1}`, `headingRef`, `breadcrumbs`) | Form header inside create/extract page or `EditWorkspace` modal. |
| `suppliers/SupplierScreen.tsx:1280` | `DetailHeader` (create/edit form) | `PageFrame` (`as="div"`, `headingLevel={2}`, `breadcrumbs`) | Form header inside create/edit modal/view. |

#### G. Non-record tablists

| Current file & line | Current usage | New form | Notes |
| --- | --- | --- | --- |
| `record/ParentPickerFlow.tsx:456-489` | Hand-written `role="tablist"` with `button--primary`/`button--secondary` | `RecordTabs` (`syncHash={false}`) | Gains roving arrow-key focus and shared tab styling. |
| `ui-pages/Enrichment/Enrichment.tsx:692` | Standalone `RecordTabs` (`syncHash={false}`) | Unchanged (`RecordTabs`) | Already uses shared `RecordTabs`. |
| `components/FormSections.tsx` | Form section tabs | **Out of scope (Wave 2)** | Explicitly deferred by brief. |

---

## 3. Migration order (commits) and intended visual differences

### 3.1 Commit sequence (Phase 2)

1. **`feat(ui): declare CSS cascade layers and wrap all stylesheets`** *(Scope A, part 1 — no file moves)*
   - Add `src/styles/layers.css` (`@layer vendor, tokens, base, primitives, components, features, utilities;` + `@import "leaflet/dist/leaflet.css" layer(vendor);`).
   - Put `layers.css` as the **very first import line** of `main.tsx`, `ui-lab/mount.tsx`, and `ScheduleUxPrototype/mount.tsx`; remove `harvests/collection-visual.css` `@import`s.
   - Keep `styles.css` as one file in its current order, divided into `@layer` blocks by ownership, and wrap all other CSS files into their assigned `@layer` blocks (`prefers-reduced-motion` and `forced-colors` focus/selection rules in `utilities`).
   - Add the CSS-layer guard test to `appearance/cssTokens.test.ts` and verify `pnpm build` output order.
   - *Checkpoint:* Run computed-style comparison + base vs tip screenshots (360 & 1440 px, light & dark, keyboard focus).
2. **`refactor(ui): split styles.css by ownership and tighten stylelint baseline`** *(Scope A, part 2 — stop and report for review)*
   - Split `src/styles.css` into `styles/base.css`, `styles/primitives.css`, `styles/shell-layout.css`, `styles/overlays.css`, `styles/forms.css`, `styles/utilities.css`, and domain feature files.
   - Remove verified dead rules (prefix-checked), remove the 11 non-print `!important` declarations, remove all 113 literal `var()` fallbacks (with runtime defaults on `:root` or owning elements), and replace non-print hex/named/`rgb()` colour literals.
   - Run `pnpm lint:css --update` (baseline drops 154 -> 11 print-only rules).
   - *Checkpoint:* Re-run computed-style comparison + screenshots, verify `pnpm build`, and **stop and report for Claude's review before Commit 3**.
3. **`feat(ui): introduce button--primary, neutral bare buttons, and unified BotanicalName`** *(Scope D, part 1 — F-24 & F-44)*
   - Make bare `button` neutral/secondary in `primitives.css`; add real `.button--primary` and `button[type="submit"]` primary rules; update `ActionButton`/`ActionLink` to emit `.button--primary`.
   - Unify `BotanicalName` (`inline`, `title`, `label`) and migrate `.scientific-name`, `.identity-scientific-name`, `.record-header__scientific`, and `LabelSheet` `.label-scientific-name`.
4. **`feat(ui): add PageFrame and migrate non-record pages`** *(Scope B)*
   - Add `PageFrame` + `styles/page-frame.css` (route-derived workspace eyebrow fixing F-41, single primary action with icon+label fixing UX-51, phone title clip + toolbar layout fixing UX-56).
   - Add `events/ActivityTools.tsx` and `geographyBreadcrumbs`; migrate all `PageHeader`, `WorkspaceIntro`, `GeographyHeader`, `ActivityPageHeader`, `Page`, `ActivityPage`, and the 4 form `DetailHeader` callers; update `DirectoryPage` to compose `PageFrame`.
   - Delete `PageHeader`, `WorkspaceIntro`, `GeographyHeader`, `ActivityPageHeader`, `Page`, `ActivityPage`.
5. **`feat(ui): add RecordFrame and migrate all record detail pages`** *(Scope C)*
   - Add `RecordFrame` + `styles/record-frame.css` with invariant header height across tabs (UX-55) and companion `RecordStats`.
   - Migrate all 9 `RecordHeader` callers + Suppliers (`DetailHeader` + `DetailTabs`), Geography place (`DetailHeader`), Media (`DetailHeader`), Acquisition (`PageHeader`), and `ParentPickerFlow` hand-written tablist.
   - Delete `DetailHeader`, `DetailTabs`, `DetailPage`, `RecordHeader` (or keep `RecordActions`/`RecordTabs` exported from `components/detail/`).
6. **`feat(ui): align WorkspaceHome card anatomy and Today type tokens`** *(Scope D, part 2 — UX-52 & UX-57)*
   - Unify WorkspaceHome cards (name, count where API provides one including Suppliers/Orders from `useGlanceExtras`, link, action; `--type-metric` for counts).
   - Replace raw font declarations in `collection/today.css` with `--type-*` tokens.
7. **`docs(ui): rewrite ui-contract.md, update ui_page scaffold, and register UI-FOUNDATIONS-001`** *(Scope E + tracking)*
   - Rewrite `docs/develop/ui-contract.md` for what is shipped (real fonts/sizes per palette, cascade layers, `PageFrame`, `RecordFrame`, tabs, "use this, not that" table).
   - Update `scripts/ui_page.py`, `scripts/test_ui_page.py`, and `ScaffoldDirectoryExample`.
   - Register `UI-FOUNDATIONS-001` in `docs/features.json`, `docs/release/scope-v1.json`, `docs/release/scope-v1.md`, `docs/release/feature-reconciliation-v1.md` (immediately after `UI-GUARDRAILS-001`), and register any new test files in `scripts/verification-impact.json`.

### 3.2 Intended visual differences (itemized)

Every intentional visual change between `f7f722df` and tip:

1. **No duplicate page title on phones (`<= 48rem`, UX-56):** Inside `WorkbenchShell`, `PageFrame`'s `<h1>` is visually hidden on phones because `.wb-mobile-title` already shows the page title in the top app bar. The first toolbar/content row moves up ~36–44 px on phones.
2. **No lone `+` square on its own row on phones (`<= 48rem`, UX-56 & UX-51):** Directory primary actions no longer collapse to a `font-size: 0` icon square; they render with icon + readable label (or inline per ruling #3), and no button label carries a typed `+` prefix (`Schedule activity`, `Add to collection`, `Record`, etc. use `<Icon name="add" />`).
3. **No misleading "Collection reference" eyebrow (F-41):** Pages that previously inherited the default `"Collection reference"` eyebrow now show their route's actual workspace (`Explore`, `Collection`, `Activity`, `Sourcing`, `Settings`) or omit the eyebrow on unplaced routes.
4. **Invariant record header across tabs (UX-55):** Switching from Overview to Activity, Photos, Lineage, Sowings, Germination, Contents, or Material on any record page no longer collapses the header or shifts the tab bar upward. Under Option A, `RecordStats` sits inside the Overview tab panel rather than in the header.
5. **Unified record frame for Suppliers, Media, Geographic places, and Acquisitions:** Suppliers moves from the legacy `DetailHeader` (`SpecimenPlate` aside + `DetailTabs`) to `RecordFrame` (`RecordHeader` + `RecordTabs` grammar); Media, Geographic places, and Acquisitions adopt `RecordFrame`'s consistent breadcrumbs, kind eyebrow, title, and `Actions ▾` menu (with `Delete…` last).
6. **Consistent `ParentPickerFlow` Cutting-source tabs:** `Plants` / `Cutting lots` tabs in `#/record` -> `Took cuttings` use the shared underlined `RecordTabs` grammar instead of primary/secondary button toggles.
7. **No accidental primary green bare `<button>` elements (F-24):** Unstyled secondary utility buttons (e.g., `Retry` buttons in custom error blocks, `Previous`/`Next` pagination buttons on Schedule) now render as neutral secondary buttons instead of solid primary green.
8. **Unified `BotanicalName` styling (F-44):** All inline, title, and record-header scientific names share one `BotanicalName` italic serif scale rather than four slightly different sizes/weights.
9. **Uniform WorkspaceHome card anatomy (UX-52):** Every workspace card across Collection, Activity, Explore, and Sourcing has a consistent bottom link/action row; Suppliers and Orders display their already-fetched counts; counts use `--type-metric` (`IBM Plex Mono`) instead of custom serif sizes.
10. **Today pure type tokens (UX-57):** Today's panel `<h2>` headings use `--type-h2` (1.375rem) uniformly (main panel no longer uses an ad-hoc 1.625rem override), `.today-lede` uses `--type-body`, and ledger values/timestamps use `--type-data` / `--type-data-small`.
11. **Native image viewer and UI Lab colour harmonization:** Replacing hardcoded hex/`rgb()` values in `native-onboarding.css` and `ui-lab/lab.css` with `--rail-*` / `--scrim-strong` / `--danger` tokens aligns them slightly with the active palette's dark rail colours.

---

## 4. Recommended exclusions (left out of this wave)

1. **`FormSections` tabs and form field/error layout (`components/FormSections.tsx`, `styles/forms.css`):** Explicitly assigned to **Wave 2** (forms). Moving CSS rules into `@layer components` is included; changing form DOM, validation, or section tabs is left out.
2. **Settings regrouping, `DetailLoading`, skeletons, and loading states:** Explicitly assigned to **Wave 3**. `DetailLoading` keeps its current markup and moves its CSS into `@layer components` so it does not break before Wave 3 replaces it.
3. **Vocabulary changes (e.g., "Botanical identities" -> "Species"):** Explicitly deferred to the RC after user testing.
4. **Maps, taxonomy tree, and schedule calendar internals:** Specialized canvas/SVG/grid internals keep their own controls; only their CSS files wrap into `@layer features` and their page headers adopt `PageFrame`.
5. **Physical print label colours and `@media print` `!important` in `labels/labels.css` (11 stylelint items):** Print paper must remain `white`/`black` with `display: none !important` hiding app chrome during label printing (asserted by `appearance/styles.test.ts:68`).
6. **Migrating every non-touched bare `<button>` in legacy dialogs/panels to `ActionButton`:** There are ~240 bare `<button>` elements across ~90 files. In Wave 1 we fix the CSS rule (F-24), migrate all callers in files we touch to `ActionButton`, tag intentional primary `<button type="button">` CTAs elsewhere with `.button--primary` so nothing regresses visually, and report the remaining non-touched callers for incremental cleanup in Waves 2 and 3.
7. **New backend API endpoints for WorkspaceHome counts (Cuttings, Harvests, Locations, Media, History):** Rule 4 forbids API changes; UX-52 displays real counts only where existing endpoints (`DashboardResponse`, `GlanceExtras`) already provide them, never fabricated counts.
