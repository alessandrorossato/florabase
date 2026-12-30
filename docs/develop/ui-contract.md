# Florabase UI Contract

> Summary: Authoritative shipped UI contract: CSS cascade layers, semantic tokens and typography across all three palettes, PageFrame, RecordFrame, RecordTabs, shared controls, and a "use this, not that" guide.

Authoritative contract for Florabase UI (`UI-FOUNDATIONS-001`, superseding the v0.1 draft).
Implementation lives in `frontend/src/styles/` (`layers.css`, `vendor.css`, `tokens.css`, `base.css`,
`primitives.css`, `shell-layout.css`, `reference-layout.css`, `collection-layout.css`, `utilities.css`,
`foundation.css`, `normalization.css`), `frontend/src/components/PageFrame.tsx`,
`frontend/src/components/detail/RecordFrame.tsx`, `frontend/src/components/ReferenceUI.tsx`, and
`frontend/src/components/WorkspaceUI.tsx`.

> User-visible text comes from the message catalogs: see [Frontend strings and i18n](i18n.md).
>
> New Florabase UI must consume semantic design tokens, cascade layers, and shared primitives.
> Feature implementations must not invent local colors, typography scales, spacing systems,
> interaction surfaces, or page-header patterns without an explicit extension of this contract.

## Direction

A botanical scientific workspace: calm, precise, medium-compact, collection-oriented, and suitable
for everyday work. Prefer meaningful records, dates, and unknown states over promotional metrics.
Use typography, spacing, and dividers before adding surfaces. No gradients, glass, decorative icons,
fake trend arrows, garden-center greens, colored-card grids, or nested card soup.

The icon of a Journal or Schedule action is not decoration: it says which action it was. Draw it with
`ActionIcon` and take it from `frontend/src/events/eventIcons.ts`, always beside the action's name.

## CSS cascade layers and guardrails

Every project stylesheet lives inside an explicit `@layer`. The layer order is declared once in
`frontend/src/styles/layers.css`, which **must be the very first import** of every entry file
(`main.tsx`, `ui-lab/mount.tsx`, `ui-pages/ScheduleUxPrototype/mount.tsx`):

```css
@layer vendor, tokens, base, primitives, components, features, utilities;
```

| Layer | Purpose | Allowed files |
| --- | --- | --- |
| `vendor` | Third-party CSS (Leaflet, Fontsource) so project styles always win over vendor defaults | `styles/vendor.css` |
| `tokens` | Semantic color, typography, spacing, radius, and z-index custom properties | `styles/tokens.css` |
| `base` | Document reset, typography defaults, global `:focus-visible` ring, native link/form baselines | `styles/base.css`, `styles/foundation.css` |
| `primitives` | Reusable low-level UI primitives (`BotanicalName`, buttons, `ActionButton`, `StatusBadge`, `Metric`) | `styles/primitives.css`, `styles/foundation.css` |
| `components` | Shared frames and cross-workspace chrome (`PageFrame`, `RecordFrame`, `RecordTabs`, `DirectoryPage`, `TaskDialog`, shell) | `styles/*-layout.css`, `styles/normalization.css`, `components/**/*.css`, `shell/**/*.css` |
| `features` | Domain-owned screen styles (Dashboard/Today, Seeds, Plants, Taxonomy, Maps, Settings, etc.) | Feature folders (`collection/`, `taxonomy/`, `geography/`, `workspaces/`, etc.) |
| `utilities` | High-priority accessibility overrides (`prefers-reduced-motion`, `forced-colors`, disabled state guards) | `styles/utilities.css` |

> **Wave 1 split status and follow-up:** In `UI-FOUNDATIONS-001`, `styles.css` was split into `base.css`,
> `primitives.css`, `utilities.css`, `shell-layout.css`, `reference-layout.css`, and `collection-layout.css`
> (the two `legacy-*` files were renamed in place). Cross-domain rules still live in `@layer components` inside
> those three `*-layout.css` files so their cascade order against `normalization.css` stays stable; moving each
> block into its owning feature folder is tracked by wave:
> - **Wave 2 (forms, `FORM-VALIDATION-001`):** the form layout, fields, errors and action bar live in `components/form/form.css`; the old section, tab and footer rules of the moved forms are deleted.
> - **Wave 3 (settings, loading, and remaining domain blocks):** Settings/Account/Import-Export layout rules in `shell-layout.css`; botanical-identity/reference workspace blocks in `reference-layout.css`; remaining SeedLot/Sowing/Plant/Harvest/Location/Supplier/Order/Dashboard/History/Map blocks in `shell-layout.css` and `collection-layout.css`.

Lazily loaded feature stylesheets never declare a `@layer` order statement; they only open
`@layer features { ... }` (or `@layer utilities { ... }`). `frontend/src/appearance/cssTokens.test.ts`
enforces that:
- `layers.css` is the first import of every entry point,
- no project CSS rule sits outside a `@layer`, and
- feature folders only use `features` or `utilities`, while shared files never use `features`.

`pnpm lint:css` (also part of `pnpm lint`) runs
[`frontend/scripts/stylelint-ratchet.mjs`](../../frontend/scripts/stylelint-ratchet.mjs) with
[`frontend/stylelint.config.mjs`](../../frontend/stylelint.config.mjs). It rejects raw hex, named,
`rgb()`, and `hsl()` colour literals, literal `var(--token, <literal>)` fallbacks, `!important`,
and raw `z-index` values outside `styles/tokens.css`. The ratchet fails on any increase and also
fails when a count drops without updating [`frontend/stylelint-baseline.json`](../../frontend/stylelint-baseline.json)
via `pnpm lint:css --update`.

## Palettes, semantic colors, and typography

Florabase ships three palettes (**Botanical** / `field-ledger`, **Herbarium** / `herbarium`, and
**Mineral** / `mineral`), each in **Light** and **Dark** appearance (six themes total, controlled
by `data-palette` and `data-appearance` on `:root`). All three palettes share the same typography,
spacing, radii, and control geometry defined on `:root[data-palette]` in `styles/tokens.css`;
palettes change color only.

### Semantic colors (Botanical light defaults)

| Token | Light value | Dark value | Use |
| --- | --- | --- | --- |
| `--background` | `#f3f4f0` | `#0e1311` | Page canvas |
| `--surface` | `#ffffff` | `#151b18` | Primary surface |
| `--surface-subtle` | `#eceee9` | `#1a211d` | Subtle grouping, quiet surfaces |
| `--surface-hover` | `#e4e8e2` | `#222a26` | Interactive hover |
| `--text` | `#18211c` | `#e5ebe6` | Primary text |
| `--text-muted` | `#545f58` | `#9ca79f` | Secondary text |
| `--border` | `#dce0d9` | `#2a332e` | Structural dividers |
| `--border-strong` | `#77807a` | `#77827a` | Control boundaries (inputs, selects, secondary buttons) |
| `--primary` | `#1c6644` | `#6fcf97` | Primary actions, active navigation, links |
| `--primary-hover` | `#134a31` | `#8fddb0` | Hovered primary actions |
| `--primary-subtle` | `#e1ede5` | `#183326` | Selected background |
| `--on-primary` | `#ffffff` | `#0e1311` | Text on solid primary |
| `--success` | `#1c6644` | `#6fcf97` | Explicit success |
| `--warning` / `--warning-text` | `#a85d14` / `#874708` | `#e9a35b` / `#e9a35b` | Attention borders / AA-contrast text |
| `--danger` / `--danger-subtle` | `#a1241b` / `#f9e5e2` | `#f08a80` / `#3d1c19` | Destructive intent and error surfaces |
| `--info` / `--focus-ring` | `#285889` | `#8db6e2` | Informational context and keyboard focus ring |

See [THEMES-001 token matrix](themes-001-token-matrix.md) for Herbarium, Mineral, print, and
`forced-colors` values. Status always has text, never color alone. Print always forces white paper
and black ink; `forced-colors` maps tokens to system colors.

### Fonts and type scale

All three active palettes (`field-ledger`, `herbarium`, `mineral`) bundle three exact-pinned
OFL-1.1 Fontsource WOFF2 packages (served same-origin, no runtime CDN, licenses under `/licenses/`):
- `--font-ui`: `"Instrument Sans Variable", system-ui, sans-serif` (unthemed `:root` fallback: `"Source Sans 3 Variable"`)
- `--font-botanical`: `"Newsreader Variable", Georgia, serif` (unthemed `:root` fallback: `"Source Serif 4 Variable"`)
- `--font-data`: `"IBM Plex Mono", ui-monospace, monospace` (unthemed `:root` fallback: `var(--font-ui)`)

| Semantic token | Active palettes (`[data-palette]`) | Unthemed `:root` fallback | Use |
| --- | --- | --- | --- |
| `--type-display` | `600 2.5rem/1.1` (40/44 px) UI sans | `650 2.5rem/1.1` UI sans | Rare display |
| `--type-record-title` | `500 2.375rem/1.1` (38/42 px) botanical serif | — | Record `<h1>` |
| `--type-h1` | `500 2rem/1.125` (32/36 px) botanical serif | `650 2rem/1.1875` UI sans | Page `<h1>` |
| `--type-h2` | `500 1.375rem/1.25` (22/27.5 px) botanical serif | `650 1.375rem/1.2727` UI sans | Section heading |
| `--type-h3` | `600 1.0625rem/1.4118` (17/24 px) UI sans | `650 1.0625rem/1.4118` UI sans | Subsection / tile heading |
| `--type-body` | `400 0.875rem/1.4286` (14/20 px) UI sans | `400 0.9375rem/1.4667` UI sans | Body prose |
| `--type-strong` | `600 0.875rem/1.4286` (14/20 px) UI sans | `600 0.9375rem/1.4667` UI sans | Emphasized body / labels |
| `--type-small` | `400 0.8125rem/1.3846` (13/18 px) UI sans | `400 0.8125rem/1.3846` UI sans | Secondary metadata |
| `--type-label` | `600 0.75rem/1.3333` (12/16 px) UI sans | `600 0.75rem/1.3333` UI sans | Field captions, compact badges |
| `--type-eyebrow` | `600 0.6875rem/1.4545` (11/16 px) UI sans | `650 0.6875rem/1.4545` UI sans | Workspace eyebrow |
| `--type-metric` | `500 1.75rem/1.1429` (28/32 px) data mono | `650 2rem/1.125` UI sans | KPI / summary counters |
| `--type-data` | `500 0.9375rem/1.3` (15/19.5 px) data mono | `500 0.9375rem/1.3` data | Ledger values, counts, quantities |
| `--type-data-small` | `400 0.8125rem/1.35` (13/17.5 px) data mono | `400 0.8125rem/1.35` data | Dates, timestamps, tabular codes |

Always consume `--type-*` shorthand tokens; do not invent raw font sizes in feature CSS.

### Scientific names (`BotanicalName`)

Render structured botanical names through `<BotanicalName>` (`frontend/src/components/ReferenceUI.tsx`),
which italicizes only the scientific-name portion (`<i className="scientific-name">`) and keeps
cultivar epithets, common names, and authorities upright. Three variants cover all contexts:
- `variant="inline"` (default): inline body/row usage.
- `variant="title"`: page or record titles.
- `variant="label"`: compact labels and pickers.

## Spacing, geometry, and elevation

- Spacing: 4 / 8 / 12 / 16 / 20 / 24 / 32 / 48 / 64 px via `--space-1` through `--space-16`.
- Radii: `--radius-small` (8 px), `--radius-normal` (12 px), `--radius-large` (14 px).
- Control height: `--control-height` is `2.5rem` (40 px) on desktop fine pointers and
  `--control-height-touch` (`2.75rem`, 44 px) at `<= 48rem` or `(any-pointer: coarse)`.
- Elevation: default surfaces use `1px solid var(--border)` with no shadow. Shadows are reserved for
  overlays (`--elevation-overlay` + `--overlay-backdrop`).
- Layering: use `--z-*` tokens (`--z-base` through `--z-image-viewer`); never write a raw `z-index`.

## The two page frames and shared tabs

Every routed page renders **exactly one `<h1>`**, with top-level sections starting at `<h2>` and
subsections at `<h3>`. The shell brand (`wb-brand`) is non-heading text.

### 1. `PageFrame` (all non-record pages)

`frontend/src/components/PageFrame.tsx` is the sole header for every directory, workspace home,
activity page, map, tree, utility page, and create/edit form header.

- **Anatomy**: optional breadcrumbs or workspace eyebrow (derived from the route's workspace via
  `workspaceBreadcrumbs`, never a hardcoded `"Collection reference"` default), `<h1>` (or `<h2>`
  inside dialogs via `headingLevel={2}`), optional concise description, optional `tools` slot
  (`DirectoryTools` or `ActivityTools`), and optional `actions` slot.
- **One primary action (UX-51)**: at most one solid primary page action (icon + label, no typed
  `"+"` prefix). Global creation stays in the single `+ Record` entry (`#/record`, `ENTRY-FLOW-001`).
- **Phone header (UX-56)**: on `<= 48rem`, the mobile app bar already shows the page title, so
  `PageFrame` visually clips its `<h1>` (`page-frame__header--clip-mobile-title`) while keeping it
  accessible to screen readers and focus management (`SHELL-A11Y-001`). This clip never applies to
  `headingLevel={2}` inside dialogs or when `keepMobileTitle` is set (for long titles whose
  meaning would be truncated in the app bar). Primary actions keep their visible label rather than
  collapsing to a lone `"+"` row.
- **Directory composition**: `DirectoryPage` (`frontend/src/components/DirectoryPage.tsx`) is a thin
  wrapper composing `PageFrame`, `DirectoryTools`, feedback (`DirectorySkeleton` / `ErrorState`), and
  `DirectoryRecords`. While a record route is loading, missing, or errored, render `DetailLoading`,
  `RecordNotFound`, or the retry error **alone** — never mount a directory `PageFrame` `<h1>` behind
  or ahead of the record.

### 2. `RecordFrame` and `RecordTabs` (all record detail pages)

`frontend/src/components/detail/RecordFrame.tsx` is the sole frame for every record detail page
(Seed lots, Sowings, Plants / Plant groups, Harvests, Locations, Botanical identities, Orders,
Suppliers, Geography places, Media assets).

- **Anatomy**: `<article className="collection-detail ui-detail-page">`, breadcrumb trail, inline
  square photo thumbnail (or `Add photo` placeholder), kind label, `<h1>` record title (always
  visible on mobile — never clipped), botanical name + `LifecycleStatus` chip, optional location
  line, one primary action, optional quick QR button (`RecordActionItem.quick`, `LABEL-002`), and
  one **`Actions ▾`** overflow menu with **`Delete…`** last after a separator.
- **Invariant header height (UX-55)**: the header keeps the exact same height on every tab; it does
  not collapse on non-Overview tabs. `RecordStats` renders immediately below `RecordTabs` inside the
  Overview panel only, keeping the tab bar above the fold at `360×800` on every tab. When a stat
  card activates another tab, focus moves to the newly selected tab so focus is never lost.
- **No remount on record change (`KPI-NO-REMOUNT-001`)**: `RecordFrame` updates in place when
  navigating between records of the same type so counts and structure do not flash.
- **`RecordTabs`**: roving-focus tab bar that updates the hash via `window.history.replaceState`
  and preserves legacy tab IDs as aliases. Also used by `ParentPickerFlow` and `SupplierScreen`.

### 3. Workspace home cards (`WorkspaceHome`, UX-52)

Every workspace home card shares one anatomy: section name + icon link (`<h2>`), grounded count
when already fetched (from Today summary or workspace extras — never invented), concise description,
optional secondary detail, and direct view links / first action.

## Buttons and shared controls (F-24)

- Bare `<button>` and `.button-link` are **neutral** (bordered secondary surface), never solid
  primary by accident.
- Primary solid fill applies only to explicit `.button--primary` (emitted by `<ActionButton variant="primary">`
  and `<ActionLink variant="primary">`) and to `button:where([type="submit"]):where(:not(.button--secondary, .button--quiet, .button--danger))`.
- Every `<button>` carries an explicit `type` (`"button"` or `"submit"`).
- Variants: `.button--primary`, `.button--secondary`, `.button--quiet`, `.button--danger`. The old
  `.secondary` class is retired.
- Disabled state: disabled boxed buttons show muted surface/text and `cursor: not-allowed`; unboxed
  controls (tabs, text links, dark navigation rail) keep a transparent background with muted text
  and `not-allowed`.

## Forms (`FORM-VALIDATION-001`)

Create and edit use the same form: one page, every section visible, no tabs. The parts live in
`frontend/src/components/form/`.

- **`FormLayout`** owns the `<form noValidate>`, the errors, focus and the action bar. Pass `errors` (`FormError[]`),
  `pending`, `cancel` and `submit`. The bar is sticky on phones, stays above the on-screen keyboard, and shows Cancel
  first and the primary submit last. With two submits, put the primary first in the source: Enter uses the first one.
  The bar has the page colour; a container with another background sets `--form-surface` to it.
- **`Field`** renders the label, required mark, help and error of one control, and gives it `id`, `name`,
  `aria-invalid` and `aria-describedby`. `FieldGroup` does the same for a set of controls. Pickers and date fields take
  `fieldName`.
- **Names are request paths**, such as `quantity.value` or `materials.0.unit`. A server error on a path without its own
  control goes to the nearest parent; one without any field is shown at the top.
- **`FormSection`** groups fields. `<details>` is only for "More details" and opens by itself on an error.
- **`FormSteps`** is for flows that are really sequential. Each step checks its own fields.
- **Client checks** run on submit: `collectErrors(form)` reads the native constraints and unfinished dates; add rules
  across fields next to it. A field's error clears when its value changes.
- **Server errors** go through `formErrorsFrom(error, spec)`. The spec maps error **codes** to fields and messages.
  Never match the words of a message (ESLint refuses `match: /.../`).
- **Focus** goes to the first invalid field in page order. From two errors up a summary lists the fields as links; each
  message is written once, at its field.
- **Tests** use `expectInvalidField(control, message)` from `formTestHelpers.ts`.

## Loading, refreshing and failing (`ASYNC-STATE-001`)

Every server read is in one of four states (`components/async/asyncState.ts`):

| State | What the page shows |
| --- | --- |
| First load | The final frame with a skeleton in place of the data. Never a zero or another made-up value. |
| Ready | The value. |
| Refreshing | The last value, unchanged. |
| Error | With a last value: the value plus `StaleNotice` ("This may be out of date", Retry). Without one: `ErrorState` with Retry. |

- **Read** with `useAsyncResource({ resourceKey, load, initial })` and draw with `AsyncBoundary`. The
  key says what the value belongs to (a record id, the local day, a filter). When it changes, the old
  value is gone in the same render, so record B never shows record A's data and yesterday's lists are
  never shown as today's. A 401 goes to the session flow. Older screens with their own state keep the
  same rules with `keepAfterFailedRead`.
- **Load section by section** on Today and the workspace homes: one slow or failed part does not hide
  the others.
- **Skeletons** (`components/async/Skeleton.tsx`: `DirectorySkeleton`, `RecordBodySkeleton`,
  `TimelineSkeleton`, `SkeletonText`, `SkeletonValue`) are as large as the content they stand for.
  They appear after 150 ms, do not move, and are hidden from screen readers; `LoadingRegion` adds the
  one polite status of the region. A small inline load may keep a line of text.
- **Changing section** keeps the previous page on screen, inert, until the next one can be drawn. The
  navigation marks the new section at once and a thin bar appears after 300 ms. The address already
  names the next page during that time: code that reads the address for the page on screen uses
  `useShownHash` or checks `isLeavingPage()` (`shell/shownPage.ts`).
- **Connection**: `shell/ConnectionStatus.tsx` is the only place that says the app is offline, has
  captures waiting, or is sending them. It draws nothing while all is well.
- Layout shift on Today and the workspace homes stays under 0.05 on a slow connection.

### Announcements and focus

`useAnnounce()` (`components/announcer/`) speaks through one live region that is always in the page.
Visible text stays the caller's job. An `alert` is for something that needs the user now.

| Event | Announced | Focus |
| --- | --- | --- |
| Region starts loading | Polite, one status per region | Stays |
| Refresh starts or succeeds | Not announced | Stays; if the Retry button goes away with the focus, the page or dialog heading |
| Refresh fails, value kept | Polite (`useAnnounce`) | Stays |
| First load fails | Assertive (`ErrorState`, `role="alert"`) | Stays |
| Another page opens | Its heading, by focus; polite "Loading workspace…" if it takes over 500 ms | The new page's `h1` |
| Form is sent with errors | By focus | The error summary or first field (see Forms) |
| Connection lost or back | Polite (`useAnnounce`) | Stays |
| New app or server version | Polite (`useAnnounce`) | Stays |
| Dialog or sheet opens | Its title, and for a sheet how to close it | Its first control; on close, the control that opened it |

The phone keyboard still covers the bottom of the page as each browser decides.
`viewport-fit=cover, interactive-widget=resizes-content` is not set: with it, the fixed bottom bar
would sit above the keyboard and take space from the form, and the header would need its own top
inset. It needs a check on a real phone first.

## Settings pages (`SETTINGS-UX-001`)

Every page of the Settings workspace is built from the parts in `frontend/src/settings/SettingsPage.tsx`.

- **`SettingsPage`** is the page frame: one `<h1>`, a short description, then the groups.
- **`SettingsGroup`** is a titled block (`<h2>`). `hideTitle` is for a page with one group whose name repeats the page
  title. Tables, lists and forms stay as they are inside a group; the group then takes the `scope`.
- **`SettingRow`** is one setting: label, optional description, where it applies, its control, optional status or error.
  Use `layout="toggle"` with `SettingToggle` for on/off, `layout="stacked"` for a wide control, and `group` when the
  control is a set of radios or a button.
- **`scope` says who a change affects and follows the storage, never the wording:** `localScope()` for values in local
  storage or Capacitor Preferences (**This browser**, or **This device** in the Android app), `device` for app-only
  settings, `server` for values in the database shared by everyone, `account` for the password, API tokens and signed-in
  devices. It is visible text and part of the control's description.
- **Loading** uses `SettingRowsSkeleton` or `SettingsListSkeleton` in an `AsyncBoundary` or `LoadingRegion`.
- **Recording defaults** holds what the server fills in on new records. A default for new records goes there, not in the
  screen that uses it; that screen shows the value and links to it.
- **Groups of pages** live once in `settingsGroups` (`shell/navigation.ts`): Account, Appearance, Data and media, Printing
  and labels, Import and export, Sources and help. The overview and the side panel both read it. Add a new page there,
  never as a loose link.
- **Hidden in the demo:** list the section in `demoHiddenSettingsSections`. `visibleWorkspace` removes the entry and any
  group it leaves empty.
- **Actions are not settings.** Print labels belongs to Collection; Settings keeps only the QR destination.

## Use this, not that

| Need | Use this | Not that |
| --- | --- | --- |
| Non-record page header | `PageFrame` (`components/PageFrame.tsx`) | `PageHeader`, `WorkspaceIntro`, `ActivityPageHeader`, `GeographyHeader` (retired) |
| Non-record page shell | `<section className="workspace ui-page">` + `PageFrame` (or `DirectoryPage`) | `Page`, `ActivityPage` (retired) |
| Record detail page | `RecordFrame` (`components/detail/RecordFrame.tsx`) | `RecordHeader`, `DetailHeader`, `DetailPage` (retired) |
| Record or flow tabs | `RecordTabs` (`components/detail/RecordTabs.tsx`) | `DetailTabs` (retired) or hand-written `role="tablist"` |
| Create or edit form | `FormLayout`, `FormSection`, `Field` (`components/form/`) | `role="tablist"` in a form, an error list above the form |
| Settings page | `SettingsPage`, `SettingsGroup`, `SettingRow` (`settings/SettingsPage.tsx`) with a `scope` | `settings-panel` markup by hand, a preference that does not say where it applies |
| Error from the server | `formErrorsFrom(error, spec)` with codes | Matching the words of a message |
| Steps of a flow | `FormSteps` (`components/form/FormSteps.tsx`) | A custom step list or progress text |
| Server read | `useAsyncResource` + `AsyncBoundary` (`components/async/`) | A new `loading / ready / error` union that drops the value on refresh |
| First load of a page or list | A skeleton in a `LoadingRegion` | `LoadingState` text or a spinner in place of the content |
| Message for screen readers | `useAnnounce()` | A new hidden `role="status"` element |
| Offline, waiting or sending state | `ConnectionStatus` in the shell | A notice inside a page |
| Primary action button / link | `ActionButton` / `ActionLink` (`variant="primary"`) or `.button--primary` | Unstyled `<button>` or `.button-link` relying on default green |
| Secondary button | `ActionButton` (`variant="secondary"`) or `.button--secondary` | `.secondary` (retired) |
| Scientific name | `BotanicalName` (`inline`, `title`, or `label`) | Ad-hoc `<i>` or custom botanical class families |
| Destructive confirmation | `ConfirmDialog` (`components/ConfirmDialog.tsx`) | `window.confirm()` or custom modal confirm |
| Popover / dropdown dismissal | `useDismissable` / `OverflowMenu` | Custom document click listeners |
| Type sizing | `--type-*` tokens (`--type-h1`..`--type-data-small`) | Raw `font-size` in `rem` or `px` |
| Colors and z-index | Semantic `--*` and `--z-*` tokens | Hex/named/rgb literals, literal `var()` fallbacks, raw `z-index` |
| Stylesheet cascade | `@layer features { ... }` (or owned layer) | Unlayered CSS or `!important` |

## Interaction surfaces, accessibility, and operational rules

- **Interaction surfaces**: `OverflowMenu` for compact popovers; `TaskDialog` for blocking
  decisions, atomic tasks, and native right-side filter drawers; `ConfirmDialog` for destructive
  confirmations (`dismissOnBackdrop={false}`, Cancel left, `button--danger` right); `EditWorkspace`
  for contextual modal editing above a directory or detail page. A form in a `TaskDialog` takes its
  `onClose` from `useFormDismissal`: a click outside or Escape closes a clean form, asks when it
  changed, and does nothing while it saves; native `<details>`/`<summary>` for
  inline disclosure; `useDismissable` for non-blocking overlays (Escape dismisses Tooltip → menu →
  dialog).
- **Accessibility**: AA contrast, semantic heading order, visible focus (`--focus-ring-width` /
  `--focus-ring-offset`), `>= 44px` touch targets at `<= 48rem` or coarse pointers, no horizontal
  overflow at `360px`, and `prefers-reduced-motion` / `forced-colors` in `@layer utilities`.
- **Scrolling and viewport rules (`UI-SCROLL-001`)**:
  - **Desktop (`> 48rem`, height `>= 720px`)**: avoid unnecessary document scrolling; keep headers,
    tabs, filters and primary buttons visible; when content is longer, scroll one clear area (the
    list, panel or reading/form body) with no nested scrollports, no sideways document scroll, and
    no few-pixel spillover. Long reading views (About articles, taxon pages, What's new, licences)
    and long forms may scroll in one area while keeping Save and Cancel reachable in dialogs.
  - **Phone (`390×844` and `320×640`)**: vertical document scrolling is normal; avoid sideways
    document overflow except in dedicated horizontal strips (section tabs, metric strips), remove
    inner list height caps that trap scrolling inside the page (e.g. `.taxonomy-review-list`),
    stack narrow command-palette option details below labels (`<= 36rem`), and keep content clear
    of the fixed header and bottom bar.
  - **Short windows (`<= 30rem` height) and 200% browser zoom**: allow natural document scrolling
    and release desktop height caps so nothing is cut off or unreachable; this rule takes
    precedence over the desktop frame rules above. In fullscreen, keep the Taxonomy review list
    scrollable inside the viewport, including when the browser denies native fullscreen.
- **Directories (`final-interaction-correction`, `UI-POLISH-010`)**: normal row activation opens
  dedicated Details (bulk selection selects instead); contextual `Create or record` overflow;
  `LifecycleStatus` owns compact textual chips; no idle Quick Preview column. In gallery view,
  every photo-capable directory (Seeds, Sowings, Cuttings, Plants, Suppliers) shares one card rule:
  a full-bleed `4:3` top plate (`object-fit: cover`, centred, no inner frame or padding) or the
  same `4:3` calm-icon plate when a card has no photo, titles clamped to at most two lines, bottom-aligned
  action menus, and bordered bulk checkboxes (`--surface` + `--border-strong`) that stay readable
  over light and dark photos. Photo-free directories (Orders) pass `noPhotos` to `DirectoryRecords`
  for a lower (`4.5rem`) icon plate. Record detail pages and the photo viewer still show uncropped
  photos.
- **Navigation and appearance**: primary workspaces are Today (Overview), Collection, Activity,
  Explore, and Settings; Collection's pages come in three groups (What you have, Where it is, Where it
  came from). The phone bar holds the first four with Record in the centre, and the phone header
  shows the decorative Florabase mark
  (`/icons/florabase-192.png`, `28px`, `alt=""`, not a link or button) at the left before the page title,
  followed by Search, Scan and the person button (`#/you`). The mark is vertically centred `8px` from
  the edge while preserving the `52px` header height and `44px` touch targets (desktop keeps the mark
  in the sidebar only). Collection puts its summary before the navigation groups at every width.
  At up to 75rem, Activity and Explore put links before totals. Above 75rem, totals come first.
  These orders apply to the DOM and the visual layout. The side panel starts closed from 48.01 to
  75rem. The side panel, `#/you` and Settings → Appearance share one System / Light / Dark segmented control; Settings
  adds the independent Botanical / Herbarium / Mineral palette radios. The side panel shows only the
  control's icons, each with an accessible name and tooltip; the two pages add the words.
- **Links and labels drawn as buttons** use `button-link button--primary|secondary|quiet`; `button` is
  not a class and leaves plain underlined text.
- **Scaffolding**: `make ui-page NAME=<PascalCase> ARCHETYPE=directory|activity|record` runs
  `scripts/ui_page.py` to generate a bounded `PageFrame` or `RecordFrame` composition without
  registering routes or inventing APIs.
