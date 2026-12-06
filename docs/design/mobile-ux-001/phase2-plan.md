# Phase 2 Implementation Plan (`MOBILE-UX-001` & `WHATS-NEW-001`)

> Summary: Five deliverable Phase 2 slices for MOBILE-UX-001 and WHATS-NEW-001, with sizing, file ownership, dependencies, test requirements, coordination with ENTRY-FLOW-001, and a pre-Phase-2 re-alignment checklist.

**Target release:** `v0.1.0-beta.14` (delivered alongside `ENTRY-FLOW-001`; `WHATS-NEW-001` can ship early/independently inside beta.14 so `beta.14 → rc.1` is the first release to display it).
**Constraint:** Frontend-only (no Alembic migrations, no new backend endpoints; multi-plant atomic Journal batching belongs to `ENTRY-FLOW-001` if approved). Every desktop workflow remains intact and accessible.

## Slice breakdown

| Slice | Scope | Size | Primary files / areas | Dependencies | Can wait for `ENTRY-FLOW-001`? |
| --- | --- | --- | --- | --- | --- |
| **(a) Mobile Navigation Shell, Bottom Sheets & Android Back** | 5-slot bottom bar (`Today`, `Collection`, `+ Record`, `Activity`, `More`), compact 52 px mobile header with 1-tap Search & QR Scan, **More** hub (Explore, Sourcing, Settings, quick Appearance & Reminders), shared `BottomSheet` primitive (drag handle, swipe-down, backdrop, sticky footer) built on `TaskDialog`, unified Android `backButton` dismissal stack (`@capacitor/app`), scroll-position restoration, offline-tolerant native boot hook, fix `workspaceOf("quick-add")` & active-pill auto-scroll. | **L** | `frontend/src/shell/WorkbenchShell.tsx`, `navigation.ts`, `workbench.css`, `frontend/src/components/TaskDialog.tsx`, `BottomSheet.tsx` (new), `frontend/src/mobile/backButton.ts` (new), `NativeApp.tsx`, `frontend/src/i18n/catalogs/shell.ts` | `[none]` (soft hook for `[ENTRY-FLOW]` centre button target & `[OUTBOX]` badge slot) | **No — build first.** Centre button opens current `RecordSheet` until `ENTRY-FLOW-001` swaps the route to `#/record`. |
| **(b) Phone Card Lists & Filter/Sort Bottom Sheet** | Compact horizontal card/row default at `<= 48rem` for Collection directories (Plants, Seeds, Sowings, Cuttings, Harvests, Locations) and Identities; single-row mobile toolbar (flex Search + Filter/Sort badge); convert right-side Filter drawer into a phone `BottomSheet` (with Sort + Saved views + Select mode); optional swipe-left quick actions with explicit `...` button alternative; phone loading/empty/error/offline states; optional pull-to-refresh on directories & Today. | **M** | `frontend/src/components/DirectoryPage.tsx`, `DirectoryTools.tsx`, `FilterDrawer.tsx`, `styles/normalization.css`, `styles/directory.css`, directory list item components | `[none]` | **No** (can run in parallel with or right after Slice (a)). |
| **(c) Record Detail Phone Layer & Post-Scan Sheet Upgrade** | Phone-width layer atop `UI-POLISH-008`: `← Back` detail bar replacing top section strip, scrollable segmented tab bar, sticky thumb-reach primary CTA bar, `...` menu rendered as a `BottomSheet` (Delete last after divider), `>= 44 px` photo trigger (`PhotosDropZone`), plus `NativeLabelScan` post-scan sheet upgrade (**Journal entry**, **Take photo**, **Move…**, **Scan next** pinned; *Print label* moved to secondary) and debounce fix in `NativeShareSheet.tsx`. | **M** | `frontend/src/components/detail/*` (`RecordHeader`, tab bar, action sheet from `008`), `frontend/src/mobile/NativeLabelScan.tsx`, `scanActions.ts`, `NativeShareSheet.tsx`, `shell/recordContext.ts` | **`[008]`** (must land after `UI-POLISH-008`) | **No** (waits for `008`, not `ENTRY-FLOW-001`). |
| **(d) Phone Flows for `ENTRY-FLOW-001`, Today Work-First, Multi-Plant Journal & Outbox Indicators** | Wire centre `+ Record` button to `#/record` phone sheet, Today phone layout (overdue/due-today task cards with 1-tap Complete + undo toast, pending field-capture pill, mirrored Quick Record grid), 1–3 field phone step choreography (with sticky keyboard-safe footer + "Save & record another"), multi-select Plants mode → sticky "Log event (N)" bar, and Outbox status strip/badge (`queued / sending / sent / error`) in Field capture & Activity/Today. | **L** | `frontend/src/record/*` (`ENTRY-FLOW-001` views), `frontend/src/dashboard/*`, `frontend/src/events/*`, `frontend/src/field-capture/*` (`OUTBOX` badge/list), `frontend/src/plants/*` (multi-select bar) | **`[ENTRY-FLOW]`**, **`[OUTBOX]`**, `[NAMES-001]` | **Yes — must wait for `ENTRY-FLOW-001` core flows & `FIELD-OUTBOX-001`.** |
| **(e) `WHATS-NEW-001` Post-Update Popup** | First-launch post-update highlights (`BottomSheet` on phone, `TaskDialog` on desktop), `frontend/src/whats-new/releases.json`, version comparison (`semver.ts`, web bundle version vs Android APK `getAppVersion()`), per-device storage (`localStorage` / `@capacitor/preferences`), non-clash guard with `UpdateNotice` & `NativeUpdateBanner`, Settings toggle + "View what's new" button in About, release-prep checklist docs update. | **S** | `frontend/src/whats-new/*` (new), `frontend/src/App.tsx` (mount hook), `frontend/src/settings/*` (toggle + About trigger), `docs/release/` release-prep checklist | `[none]` (reuses `BottomSheet` if Slice (a) is merged, otherwise uses `TaskDialog` responsive bottom-sheet CSS) | **No — fully independent.** |

### Verification & FULL gate sharing

- **Slice (e) (`WHATS-NEW-001`):** Independent PR; fast targeted frontend verification (`make check` / frontend test + typecheck + build + Playwright/Vitest).
- **Slices (a) + (b):** Can each be reviewed on their own PR, or integrated in one beta.14 batch (`WF-04`) sharing a single canonical **FULL** gate + real-device Android APK smoke pass (safe areas, back button, keyboard, scan).
- **Slice (c):** Verified after `UI-POLISH-008` lands; shares the beta.14 **FULL** gate with Slice (d) if batched, or runs its own UI-review gate.
- **Slice (d):** Delivered together with `ENTRY-FLOW-001` and verified under the joint beta.14 **FULL** + mobile UAT gate.

### Avoiding file conflicts with `ENTRY-FLOW-001`

Both `MOBILE-UX-001` and `ENTRY-FLOW-001` touch the shell `+ Record` entry point and Today. To avoid merge conflicts while working in parallel:

1. **Shell contract boundary:** Slice (a) defines a single `onOpenRecord` / `recordHref` slot in `WorkbenchShell.tsx` and exports `BottomSheet` from `frontend/src/components/BottomSheet.tsx`. Until `ENTRY-FLOW-001` lands, the centre `+ Record` button opens the existing `RecordSheet`; `ENTRY-FLOW-001` only flips that single hook to navigate to `#/record` (or open its sheet).
2. **Route & folder isolation:** `ENTRY-FLOW-001` owns `frontend/src/record/` (new folder) and the step-flow state machines. `MOBILE-UX-001` Slices (a)–(c) do not edit `frontend/src/record/` or `frontend/src/dashboard/` (Today redesign waits for Slice (d)).
3. **Today & Multi-plant Journal sequence:** `ENTRY-FLOW-001` lands its core `#/record` flows and Today's Record grid first; Slice (d) then applies the phone-width polish, sticky keyboard-safe step footer, and Plants multi-select → Journal bar in one clean follow-up commit/PR.

---

## Automated tests required in Phase 2

Every Phase 2 slice must add or extend Vitest + jsdom / browser-level tests covering:

1. **390 px phone viewport contract:** Shell renders 5-slot bottom bar, 52 px top header, no redundant section strip on Today/Detail, and **More** hub exposes Explore, Sourcing, Settings, Appearance, and Reminders.
2. **Zero horizontal overflow at `360 px`:** Automated layout check (`document.documentElement.scrollWidth <= 360`) across Today, Plants list, Seeds list, Seed/Plant detail, Record sheet, Filter bottom sheet, Field capture outbox, and `WHATS-NEW-001` sheet.
3. **Touch-target minimum (`>= 44 px`):** Verify all primary buttons, bottom-bar items, header icons, segmented tabs, `Add photo` / `PhotosDropZone` triggers, sheet close buttons, and card overflow buttons meet `min-block-size >= 44px` and `min-inline-size >= 44px` at `<= 48rem`.
4. **One-`<h1>` contract:** Existing single-`<h1>` assertion holds on every routed page and while any `BottomSheet` / `WhatsNewSheet` / `NativeLabelScan` sheet is open (sheet titles use `<h2>`).
5. **Back-button priority stack (unit + mock `@capacitor/app`):** Verify Back closes (1) open `OverflowMenu` popover → (2) topmost `BottomSheet` / `TaskDialog` (honouring dirty-form guards) → (3) navigates history back → (4) emits double-back exit confirmation only on root `#/dashboard`.
6. **Accessible gesture alternatives:** Every swipe-down sheet has a focusable Close button and `Escape` support; every swipe-left card action has an explicit `...` menu button.
7. **`WHATS-NEW-001` state machine tests:** Fresh install seeds version silently (never pops up); single-version upgrade shows highlights; multi-version skip groups newest-first and caps at 3; `demoReadOnly` suppresses popup; active `UpdateNotice` / `NativeUpdateBanner` defers popup; dismissal persists version; Settings toggle disables future popups; Android uses `getAppVersion()` (not `server_version`).

---

## Native capability & F-Droid policy

- **Prefer standard web/CSS APIs** (`env(safe-area-inset-*)`, `scroll-snap`, `VisualViewport`, `<input capture="environment">`, IndexedDB, `navigator.onLine`) so the PWA at phone width gets the exact same experience as the APK.
- **Capacitor plugins used (all F-Droid clean, zero Google Play Services):**
  - `@capacitor/app` *(already installed)* — `backButton` listener and `appStateChange`. PWA fallback: browser history / `Escape` / backdrop tap.
  - `@capacitor/preferences` *(already installed)* — `WHATS-NEW-001` seen version & opt-out preference. PWA fallback: `localStorage`.
  - `@capacitor/haptics` *(optional, Slice (a)/(c), Apache/MIT, zero GMS — uses Android `Vibrator`/`HapticFeedbackConstants`)* — subtle light impact on QR scan decode, task complete, and save; disabled when `prefers-reduced-motion: reduce`. PWA fallback: no-op.
  - `@capacitor/status-bar` *(optional, Slice (a), MIT, zero GMS)* — syncs Android status bar icon polarity and background colour with active light/dark theme (`#121915` / `#0e1311`). PWA fallback: `<meta name="theme-color">` updated dynamically on theme switch.

---

## Re-alignment check before Phase 2

Because `UI-POLISH-008`, `FIELD-OUTBOX-001`, and `FIELD-CAPTURE-001` will merge into `main` during beta.13 before Phase 2 starts, **run this exact check on updated `main` before opening Slice (a)/(c)/(d)**:

| Area to verify on `main` | What this design assumes | What changes in Phase 2 if `main` differs |
| --- | --- | --- |
| **`UI-POLISH-008` detail components** `[008]` | `RecordHeader` (one primary action + `...` menu with Delete last after separator), `FactsList`, `ActivityTimeline` (50 + Show more), `RecordTable`, `LineageChain` (no header strip), `PhotosDropZone`, single `<h1>` per page. | If any detail page (e.g. `Sowing`, `Harvest`, `Location`) still uses legacy `DetailHeader` or keeps extra header buttons, Slice (c) must scope the sticky CTA + bottom-sheet `...` adapter to both or migrate the straggler first. |
| **`UI-POLISH-008` normalized tab IDs & history replace** `[008]` | Normalized tab IDs (`overview`, `journal`, `photos`, `lineage`, `sowings`, `germination`) with legacy aliases and `history.replaceState` on tab switch. | Update `scanActions.ts`, `recordContext.ts`, and Slice (c)'s back-button tests so Back from a detail tab returns to the parent list (not stepping through 4 tab clicks). |
| **`FIELD-OUTBOX-001` IndexedDB store & states** `[OUTBOX]` | Shared IndexedDB queue exposing reactive count + states `pending`, `sending`, `sent`, `error` with retry and idempotency key. | If `sending` is merged into `pending`, or if the store does not expose a React subscription hook, Slice (d) adds a thin selector hook for the Activity/Today pending badge without duplicating IndexedDB logic. |
| **`FIELD-CAPTURE-001` route & `NativeShareSheet` wiring** `[OUTBOX]` `[ENTRY-FLOW]` | Route for field capture and `onStartFieldCapture(file)` wired in `NativeShareLayer`. | If `FIELD-CAPTURE-001` already wired `NativeShareLayer`, remove that item from Slice (c) and only verify phone bottom-sheet layout. |
| **`ENTRY-FLOW-001` multi-plant Journal API** `[ENTRY-FLOW]` | `ENTRY-FLOW-001` provides either an atomic batch event endpoint or an agreed client coordinator for *"something happened to a plant (several plants)"*. | If no batch endpoint exists, Slice (d)'s multi-select Plants → "Log event (N)" flow uses sequential `POST /api/v1/plants/{id}/events` with explicit per-plant progress and retry UI (clearly documented as non-atomic). |
| **`NativeApp.tsx` offline boot** `[OUTBOX]` | `FIELD-OUTBOX-001` may already relax `NativeApp.tsx:276-291` so launching offline with a saved server URL + token opens the shell in offline mode. | If `FIELD-OUTBOX-001` already handles offline boot, Slice (a) reuses it instead of re-implementing; otherwise Slice (a)/(d) adds the offline-ready boot guard. |
| **`WHATS-NEW-001` ID & release docs** `[none]` | `WHATS-NEW-001` is unused in `docs/features.json` and `docs/release/scope-v1.json`. | Re-run `grep WHATS-NEW-001 docs/features.json docs/release/scope-v1.json` before registering it in Slice (e). |
