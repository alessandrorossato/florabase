# Mobile UX Audit (`MOBILE-UX-001` Phase 1)

> Summary: Evidence-based audit of Florabase v0.1.0-beta.12 at 390×844 (phone, light and dark) and 1440×900 (desktop, light) against the comprehensive golden dataset, with grouped findings, native-only checklist, and bugs found.

**Baseline audited:** `main` at `b5a1d7c5` (`v0.1.0-beta.12`), seeded via `make uat-instance-up PROFILE=comprehensive && make uat-instance-seed` (3,181 records).
**Viewports captured:** `390×844` (2× DPR, light on all 15 audited views + dark on the 7 primary redesigned views) and `1440×900` (desktop light on 6 reference views) in [`audit-screenshots/`](audit-screenshots/).
**Note on `FIELD-CAPTURE-001`:** Not yet merged to `main` (scheduled for beta.13); its integration points (`NativeShareLayer.onStartFieldCapture`, offline outbox boot path) were audited from source.

## Executive summary

On desktop (`1440×900`), the Field Ledger workbench feels calm and well proportioned ([`today-desktop-light.png`](audit-screenshots/today-desktop-light.png), [`plants-list-desktop-light.png`](audit-screenshots/plants-list-desktop-light.png)). At phone width (`390×844`), however, desktop chrome and multi-row toolbars stack vertically while touch ergonomics and native Android navigation patterns are missing:

- **181 px of permanent shell chrome** (117 px top header + section strip, 64 px bottom bar) consumes 21% of the screen before page content starts; on directories and Journal, stacked toolbars push the first record past **445–520 px** down the viewport.
- **Zero Android back-button integration**: no `@capacitor/app` `backButton` listener exists in `frontend/src/mobile/` or `mobile/`, so gesture/hardware Back skips open dialogs/sheets or exits the app unexpectedly.
- **No phone-adapted density**: Gallery view remains the default on phone, turning one photo-less plant into a full-screen grey placeholder ([`plants-list-phone-light.png`](audit-screenshots/plants-list-phone-light.png)), and Filters uses a narrow right-side desktop drawer ([`plants-filters-phone-light.png`](audit-screenshots/plants-filters-phone-light.png)).

---

## Grouped findings

### 1. Shell chrome, crowded 6-tab bottom bar & clipped section strip — **High** `[none]` `[ENTRY-FLOW]`
- **Screens:** All routed pages ([`today-phone-light.png`](audit-screenshots/today-phone-light.png), [`plants-list-phone-light.png`](audit-screenshots/plants-list-phone-light.png), [`journal-phone-light.png`](audit-screenshots/journal-phone-light.png), [`import-export-phone-light.png`](audit-screenshots/import-export-phone-light.png)).
- **What feels "web":**
  - The bottom bar squeezes **6 equal buttons** (`Record`, `Today`, `Collection`, `Activity`, `Explore`, `Sourcing`, each 64 px wide), putting the green filled `Record` button on the **far left** where it reads as a permanently selected tab.
  - Settings/Account lives in the **top-right corner** (hardest spot for one-handed thumb reach) instead of the bottom bar.
  - A **61 px horizontal section strip** (`wb-panel` / `wb-sections`) sits below the 56 px brand bar on *every* page — even on Today (showing a redundant `Today` pill + duplicate `Saved views`) and on deep detail pages (`#/plants/<id>`). Worse, when a user opens `#/plants` or `#/import-export`, the active pill sits past `x = 390` (off-screen right, clipped with no fade or auto-scroll into view).
- **Proposed pattern:** Replace the 6-item bar with a **5-slot native bottom bar**: `Today` · `Collection` · **`+ Record`** (elevated centre pill/button) · `Activity` · `More` (hosts Explore, Sourcing, Settings, Appearance, Reminders). Shrink top header to a compact single **52 px bar** (workspace title or `← Back` on detail pages, right-aligned **Search** and **1-tap QR Scan** buttons). Show a compact segmented sub-nav *only* on multi-section index pages (with active tab scrolled into view), never on Today or detail pages.

### 2. Directory lists: giant placeholder cards & 340 px stacked desktop toolbars — **High** `[none]`
- **Screens:** Collection lists (`#/plants`, `#/seeds`, `#/identities`) ([`plants-list-phone-light.png`](audit-screenshots/plants-list-phone-light.png), [`plants-list-phone-dark.png`](audit-screenshots/plants-list-phone-dark.png), [`seeds-list-phone-light.png`](audit-screenshots/seeds-list-phone-light.png)).
- **What feels "web":** The desktop toolbar (`Search`, `List` toggle, `Default order` select, `Filters`, `Saved views`, `+`, active-filter chips) wraps into **4 stacked rows (~230 px)** below the 117 px shell chrome. Below that, the default Gallery view renders a single 358×358 px empty placeholder card, so only **1 record** fits on screen.
- **Proposed pattern:** Default phone width (`<= 48rem`) to **compact horizontal cards/rows** (56×56 px thumbnail left, botanical name + cultivar + lifecycle/location metadata right, 5–6 records visible per screen, zero horizontal scroll). Collapse toolbar into **one single row**: flex Search input + compact **Filter & Sort** button (with active-count badge) opening a bottom sheet; move Saved views and Select mode into the sheet/overflow; remove the redundant inline `+` button (covered by centre `+ Record`). Offer swipe-left quick actions (`Journal`, `Move`) with an explicit `...` button alternative on every card.

### 3. Desktop right-side Filter drawer & inconsistent overlays on phone — **High** `[none]`
- **Screens:** Filter drawer ([`plants-filters-phone-light.png`](audit-screenshots/plants-filters-phone-light.png)), Account sheet ([`account-sheet-phone-light.png`](audit-screenshots/account-sheet-phone-light.png)), Record sheet ([`record-sheet-phone-light.png`](audit-screenshots/record-sheet-phone-light.png)), Popovers (`OverflowMenu`).
- **What feels "web":** Clicking `Filters` opens a desktop right-side drawer (`margin-left: auto`, 844 px tall) leaving a narrow strip of background on the left, a top-right `Close` button out of thumb reach, and `Reset filters` / `Done` stranded mid-screen above 300 px of empty white space. `wb-sheet` dialogs have no grab handle or swipe-down dismissal. Popovers (`... More`) float near the top edge.
- **Proposed pattern:** Establish one clear **phone overlay taxonomy**: (1) **Bottom sheet** (drag handle, max 85 dvh, sticky bottom action bar, backdrop tap + swipe down + Back dismiss) for Filters/Sort, `...` menus, post-scan actions, Saved views, and `WHATS-NEW-001`; (2) **Centred dialog** only for short destructive confirmations (e.g. Delete); (3) **Full-screen page** for multi-step creation (`#/record`), editing, and maps.

### 4. Record detail pages: actions out of thumb reach & sub-44 px touch targets — **High** `[008]`
- **Screens:** Seed lot, Plant, Sowing details ([`plant-detail-phone-light.png`](audit-screenshots/plant-detail-phone-light.png), [`seed-detail-phone-light.png`](audit-screenshots/seed-detail-phone-light.png), [`sowing-detail-phone-light.png`](audit-screenshots/sowing-detail-phone-light.png), [`plant-detail-phone-dark.png`](audit-screenshots/plant-detail-phone-dark.png)).
- **What feels "web":**
  - Three stacked rows of buttons (`Record harvest`, `Move…` + `Edit Plant`, `… More`) occupy the upper fold and scroll away when reading facts or tabs.
  - `Add photo` inside the specimen plate measures **69×24 px** (failing the 44 px touch minimum). Inline links (`Achillea millefolium`, `2 sowings`, `Full lineage`) measure **16–22 px** tall.
  - Section strip stays pinned above the record instead of a `← Plants` back bar.
- **Proposed pattern:** Build a thin phone layer directly atop **`UI-POLISH-008`**: replace top section strip with a `← Plants` detail header bar (with `...` opening an action bottom sheet, Delete last after divider); make tabs a horizontally scrollable segmented pill control (`>= 44 px` tall); pin the **one primary contextual action** (e.g. `+ Journal entry` for Plant, `Start sowing` for Seed lot, `Add germination` for Sowing) into a **sticky thumb-zone bar** that replaces the bottom tab bar on detail pages (and step flows). Ensure `Add photo` / `PhotosDropZone` trigger is `>= 44×44 px`.

### 5. `RecordSheet` & QR Label Scan friction — **High** `[ENTRY-FLOW]` `[none]`
- **Screens:** Record sheet ([`record-sheet-phone-light.png`](audit-screenshots/record-sheet-phone-light.png), [`record-sheet-phone-dark.png`](audit-screenshots/record-sheet-phone-dark.png)), `NativeLabelScan.tsx` (`scanActions.ts`).
- **What feels "web":**
  - Opening `Record` on a plant detail shows read-only `Open recorded lineage` and `Print label` as huge tiles, followed by a text search box and a URL paste input, pushing actual creation workflows (`Quick add plant`, `Record harvest`, `Record sowing`) off the bottom of the screen.
  - **`Scan label` requires 3+ taps and scrolling** inside `RecordSheet` (`RecordSheet.tsx:351-370`) instead of 1 tap from the header.
  - After scanning a label, `scanQuickActions` (`scanActions.ts:77-81`) offers *Add Journal entry*, *Print label* (redundant for a label just scanned), and *Move…* — **Take photo** is missing as a direct 1-tap bench action.
- **Proposed pattern:** Replace `RecordSheet` with the **`ENTRY-FLOW-001`** `#/record` sheet (search + 3 *Recently used* pills + event-oriented 2-column choice grid + top *Scan label* shortcut). Put a dedicated **1-tap Scan icon** in the mobile top bar. In the post-scan bottom sheet, lead with **Journal entry**, **Take photo**, and **Move…** (with **Open full record** and **Scan next label** pinned at the bottom; move *Print label* to secondary overflow).

### 6. Today page: duplicated controls & passive task list — **Medium** `[ENTRY-FLOW]` `[OUTBOX]`
- **Screens:** Today ([`today-phone-light.png`](audit-screenshots/today-phone-light.png), [`today-phone-dark.png`](audit-screenshots/today-phone-dark.png)).
- **What feels "web":** `Saved views` appears twice in 160 px; Search duplicates the global search; `+ Quick add plant` only creates one entity type; overdue task rows use tiny 16–18 px text links with no inline **Complete** action.
- **Proposed pattern:** Remove redundant top strip and duplicate Search/Saved views on Today. Open directly into **Today's work** (compact Overdue / Due today / Next 7 days summary strip + actionable task rows with 44 px **Complete** check button — without Undo, or with a short confirm, since `/schedule` has no reopen endpoint), an **Offline queue status pill** when field captures are pending `[OUTBOX]`, and the `ENTRY-FLOW-001` **Quick record** grid below.

### 7. Long flat forms (`Quick add`, Journal entry, Create) & keyboard ergonomics — **Medium** `[ENTRY-FLOW]`
- **Screens:** Quick add ([`quick-add-phone-light.png`](audit-screenshots/quick-add-phone-light.png)), Journal ([`journal-phone-light.png`](audit-screenshots/journal-phone-light.png)).
- **What feels "web":** Forms stack 6–12 vertical inputs on a single scrolling page with the Save button buried at the bottom, no sticky action bar, and duplicate `+ Record` buttons on Journal (`journal-phone-light.png` shows both bottom bar `Record` and an inline `+ Record v` dropdown).
- **Proposed pattern:** Adopt **`ENTRY-FLOW-001`** 1–3 field steps with bottom sticky Back / Next / Save (anchored via `interactive-widget=resizes-content` / VisualViewport so the soft keyboard never covers the primary CTA) and compact event-type chips for Journal entries.

### 8. Missing native navigation, offline boot & tactile polish — **High (Android app)** `[OUTBOX]` `[none]`
- **Screens / source:** `NativeApp.tsx`, `NativeShareSheet.tsx`, `workbench.css`.
- **What feels "web":**
  - **No Android Back button handler:** `grep` across `frontend/src/` and `mobile/` confirms zero `@capacitor/app` `backButton` listeners. Hardware/gesture Back does not close open `TaskDialog` sheets/popovers before navigating or exiting.
  - **Offline startup blocked:** `NativeApp.tsx:276-291` sends the user back to the Onboarding screen whenever `checkServerCompatibility()` returns `unreachable`, locking out offline field capture (`[OUTBOX]`) when launching the app with no signal!
  - **No pull-to-refresh** on lists/Today, **no status-bar theme colour sync** (`#121915` / dark vs light), **no subtle haptic tap** on scan/complete/save, and **lost scroll position** when navigating from a long list to a detail page and back.
- **Proposed pattern:** Register a unified Capacitor `App.addListener('backButton')` stack (dismiss active popover → dismiss active sheet/dialog → navigate history back → double-back toast on root `Today` before exit). Allow `NativeApp.tsx` to enter an **offline-ready degraded shell** when a cached server URL + token exist (`[OUTBOX]`). Restore list scroll position per route in session memory. Keep optional native polish (haptics, status-bar tint, pull-to-refresh) strictly F-Droid-clean with graceful PWA fallbacks.

### 9. Explore & Import/Export confirmed PC-first — **Low (informational)** `[none]`
- **Screens:** Explore ([`explore-phone-light.png`](audit-screenshots/explore-phone-light.png)), Botanical identities ([`identities-phone-light.png`](audit-screenshots/identities-phone-light.png)), Settings ([`settings-phone-light.png`](audit-screenshots/settings-phone-light.png)), Import/Export ([`import-export-phone-light.png`](audit-screenshots/import-export-phone-light.png), [`import-export-desktop-light.png`](audit-screenshots/import-export-desktop-light.png)).
- **Observation:** Both render without horizontal overflow on phone (`overflowPx: 0`) and remain readable, confirming they do not need bespoke phone redesigns — only clean relocation under the **More** tab (with a calm "easier on desktop" note on Import) so primary phone navigation stays focused on field/greenhouse workflows.

---

## Bugs found during audit (not fixed in Phase 1)

| # | Location | Description |
| --- | --- | --- |
| 1 | `frontend/src/shell/navigation.ts:224-236` | `workspaceOf("quick-add")` falls back to `workspaces[0]` (`today`), so `#/quick-add` highlights **Today** in the bottom bar and shows Today's section strip even though its breadcrumb says `Collection / Quick add plant` ([`quick-add-phone-light.png`](audit-screenshots/quick-add-phone-light.png)). |
| 2 | `frontend/src/shell/WorkbenchShell.tsx:701-720` (`workbench.css:701-709`) | On mobile, `.wb-sections` does not scroll the active `aria-current="page"` link into view; navigating to `#/plants`, `#/harvests`, `#/locations`, or `#/import-export` leaves the active tab completely off-screen to the right ([`plants-list-phone-light.png`](audit-screenshots/plants-list-phone-light.png), [`import-export-phone-light.png`](audit-screenshots/import-export-phone-light.png)). |
| 3 | `frontend/src/styles/` (`.specimen-plate__add`) | The `Add photo` button inside the record specimen plate renders at **69×24 px** on 390 px mobile ([`plant-detail-phone-light.png`](audit-screenshots/plant-detail-phone-light.png), [`seed-detail-phone-light.png`](audit-screenshots/seed-detail-phone-light.png)), violating the 44 px minimum touch target in `ui-contract.md`. |
| 4 | `frontend/src/mobile/NativeShareSheet.tsx:232-255` | Record search inside the Android "Add shared photo" sheet fires `/api/v1/search` immediately on every keystroke (`trimmedQuery.length >= 2`) with **no debounce** (unlike `RecordSheet.tsx:80` which debounces 200 ms). |
| 5 | `frontend/src/mobile/NativeShareSheet.tsx:114-123` | `NativeShareLayerProps` declares `onStartFieldCapture`, but `NativeShareLayer({ onNavigate })` never destructures or wires it (expected placeholder for `FIELD-CAPTURE-001`, worth tracking during re-alignment). |
| 6 | `frontend/src/mobile/NativeApp.tsx` (entire file) | Missing `@capacitor/app` `backButton` listener; Android hardware/gesture back bypasses open `TaskDialog` modals/sheets. |

---

## Native-only checklist for the owner's on-device pass

The audit above ran in headless Chromium (`390×844` and `1440×900`) plus static source inspection of `frontend/src/mobile/`. Although the Android SDK directory exists on the host, no emulator AVD was booted and no debug APK was built or installed during this docs-only phase. Please verify these native-only behaviours on a physical Android phone during review or before Phase 2 Slice (a):

1. **System bars & safe areas (Android 15/16 edge-to-edge):** Confirm `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)` clear the punch-hole/status bar and 3-button / gesture navigation bar in both portrait and landscape.
2. **Soft keyboard (IME) over forms & sheets:** Open Quick add, Journal entry, `RecordSheet`, and `NativeShareSheet` and tap bottom inputs to confirm whether the IME overlaps the focused field or hides the Save/Submit button.
3. **Android Back gesture / button:** Test back gesture while (a) `TaskDialog` / `Filters` / `RecordSheet` is open, (b) `NativeImageViewer` is open, (c) `QrScanActivity` is open, and (d) on the root `Today` screen.
4. **Native-only flows:** First-run `NativeServerOnboarding` (and offline launch behaviour when airplane mode is enabled), `QrScanActivity` camera scan + post-scan `NativeLabelScan` bench loop, Android Gallery → **Share to Florabase** (`NativeShareSheet`), `NativeUpdateBanner`, and tapping a daily Schedule local notification (`@capacitor/local-notifications`) from cold start.
5. **Splash screen & adaptive icon:** Check cold-launch transition from `#153a2c` splash into dark/light theme (note any white flash before CSS mounts).

### Slice (d) APK checks (`ENTRY-FLOW-001` + `MOBILE-UX-001` slice d)

6. **Phone `+ Record` hub and step flows (`360 px` & `390 px`):** Tap the bottom-bar centre `+ Record` button (`aria-current="page"`, no workspace tab highlighted). Confirm zero horizontal overflow on `#/record`, search by synonym (e.g. `"water"`, `"cutting"`), and verify Recently used updates after completing a flow.
7. **Sticky keyboard-safe step footer & Android Back:** Open **I got seeds** on phone, confirm the sticky Back / Next / Save footer replaces the bottom tab bar (no double bottom bar), tap inputs on steps 1–3 to confirm the footer stays clear of the Android soft keyboard (`VisualViewport`), and press the Android Back gesture/button to confirm it returns to `#/record` before leaving the screen.
8. **Save and record another:** Complete **I got seeds** with a new supplier and new order, tap **Save and record another**, and confirm step 1 reopens with the species preselected and focused while supplier, order, location, date and origin are preserved.
9. **Work-first phone Today & 1-tap Complete:** On Today at phone width, confirm overdue and due-today tasks appear first with a 1-tap **Complete** button (`>= 44 px`), tapping it opens the short confirmation dialog (and triggers a light haptic tap when reduced motion is off), and confirming removes the completed item from the pending list.
10. **Phone Plants multi-select → Log event (N):** Enter selection mode on Plants, select 2+ plants/groups, confirm the sticky **Log event (N)** bar replaces the bottom tab bar, tap **Log event (N)** to open the `BottomSheet` care-chip flow, preview → apply → verify **Undo** works via `batch_id`.
11. **Outbox status strip (offline & reconnect):** Queue a Field capture in airplane mode, confirm the 5-state outbox strip (`Waiting`, `Sending…`, `Photo waiting`, `Sent`, `Needs attention`) appears on Field capture, Today and Journal/Activity, and reconnect to confirm **Send now** and `#/field-capture/outbox` stay synchronized with the bottom-bar badge.
