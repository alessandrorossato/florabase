# What's New Popup After Update — `WHATS-NEW-001` Proposal

> Summary: Design specification for WHATS-NEW-001, a first-launch post-update highlights popup for both web/PWA and the Android app, targeted for v0.1.0-beta.14.

**Proposed feature ID:** `WHATS-NEW-001` *(verified unused in `docs/features.json` and `docs/release/scope-v1.json` on 2026-12-06; re-check before Phase 2)*.
**Release target:** `v0.1.0-beta.14` as an independent frontend-only slice (so the `beta.14 → rc.1` upgrade is the first user-visible release to display it).
**Dependencies:** `[none]` (reuses `TaskDialog`, bottom-sheet styles from Slice (a) or standalone responsive dialog, `Settings → General/About`, and `semver.ts`).

## 1. Trigger & version authority

| Channel | Driving version | Why |
| --- | --- | --- |
| **Web / PWA** | Running frontend bundle version (`__FLORABASE_VERSION__` / `package.json`, matching the upgraded server after reload) | In web/PWA, the frontend bundle is served directly by the Florabase server; after the user reloads (e.g., via `UpdateNotice`), the new bundle version is running immediately. |
| **Android app (Capacitor)** | **Installed APK version** (`getAppVersion()` from `frontend/src/mobile/systemInfo.ts`), NOT `server_version` | The APK bundles its own React UI. If the server upgrades first while the phone still runs an older APK, the user does *not* yet have the new UI features (`NativeUpdateBanner` already handles telling them to update the APK via Obtainium/GitHub Releases). Showing "What's new" only after the **APK itself** updates guarantees every highlight matches what is actually on screen. *(If a server-only patch adds a notable backend-only capability, the user still sees full server notes via Settings → About → Release notes.)* |

### Fresh install / first login rule

- **Never show "What's new" on a fresh install or first-ever login on a device.**
- When no `lastSeenVersion` is stored on the device yet, silently seed `lastSeenVersion = runningVersion` once the user is authenticated and lands on the shell — show **nothing** (do not interrupt a brand-new user with an upgrade changelog or an extra welcome modal; onboarding and Today already orient them).
- Only when `lastSeenVersion` exists AND `compareSemver(runningVersion, lastSeenVersion) === 1` AND the user has not disabled the popup AND the release notes manifest contains at least one entry in `(lastSeenVersion, runningVersion]` does the popup appear.
- **Public read-only demo mode:** Never show in `demoReadOnly` mode (demo visitors should not see upgrade popups).

## 2. Content format, skipped versions & release-prep ownership

### Data location & schema

Ship a small, static, versioned JSON file bundled into the frontend build:

```text
frontend/src/whats-new/releases.json
```

Schema (i18n-ready via locale-keyed map or message-catalog keys; recommended: structured English source in `releases.json` with optional `i18n` key override or per-locale `releases.<lang>.json` loaded lazily so existing i18n tooling can translate highlights without bloating the main bundle):

```json
{
  "releases": [
    {
      "version": "0.1.0-rc.1",
      "date": "2026-12-20",
      "highlights": [
        {
          "title": "Faster field capture & offline queue",
          "body": "Take photos with GPS even without signal; captures sync automatically when you reconnect."
        },
        {
          "title": "One + Record button for everything",
          "body": "Log sowings, cuttings, harvests, moves, and plant journal notes in short guided steps."
        },
        {
          "title": "Redesigned phone navigation",
          "body": "Bottom bar with Today, Collection, + Record, Activity, and More — plus 1-tap QR scan."
        }
      ]
    }
  ]
}
```

- **Editorial guideline:** 3–6 plain-language, user-facing highlights per release (no internal feature IDs, no migration jargon, no PR numbers).
- **Full changelog link:** Footer links to the existing release notes / `CHANGELOG.md` URL already used by `Settings → About` (`ABOUT-001`), plus an inline **"View all release notes"** link.
- **Skipped versions:** Collect all releases where `lastSeenVersion < entry.version <= runningVersion`, sort **newest first**, group by version heading (e.g. `v0.1.0-rc.1`, `v0.1.0-beta.15`), and **cap at 3 releases** inline; if more than 3 releases were skipped, append a quiet line: *"Plus 2 earlier updates — see full release notes."*
- **Release-prep ownership:** Filling the new release's 3–6 highlights in `frontend/src/whats-new/releases.json` becomes a checklist step in the release-prep process (alongside `CHANGELOG.md` and version bump). If a patch release has no user-facing entry in `releases.json`, the popup simply does not open (and `lastSeenVersion` advances silently).

## 3. Storage for "seen" & opt-out preference

- **Default (recommended, zero migration):** Per-device storage:
  - Web/PWA: `localStorage` keys `florabase.whatsNew.lastSeenVersion.v1` and `florabase.whatsNew.enabled.v1` (default `true`).
  - Android app: `@capacitor/preferences` via the existing preferences abstraction (`frontend/src/mobile/preferences.ts`), falling back cleanly if unavailable.
- **Is per-user server storage worth it?** **No (defer beyond 1.0).** Server storage would require a new Alembic migration (e.g. `owner_preferences` column or table), a new/extended settings API payload, OpenAPI regeneration, and extra write traffic — all to avoid a single dismissible popup showing once on a user's laptop after they already saw it on their phone (where seeing it once per device is actually desirable because the Android APK and web client often update at different times!).

## 4. Non-clash with `UpdateNotice` & `NativeUpdateBanner`

| Component | When it appears | Lifecycle |
| --- | --- | --- |
| `pwa/UpdateNotice.tsx` (web) | *Before* reload: running bundle < server `/release.json` | Non-blocking toast/banner: *"A new version is available — Reload now"*. |
| `mobile/NativeUpdateBanner.tsx` (app) | *Before* APK update: `appVersion < server_version` | Non-blocking banner pointing to Obtainium / GitHub Releases. |
| **`WhatsNewSheet` (`WHATS-NEW-001`)** | *After* reload (web) or *after* APK update (app), on first authenticated open | Modal bottom sheet (`<= 48rem`) or centred dialog (`> 48rem`). Never shown simultaneously with `UpdateNotice` or `NativeUpdateBanner` (if an update banner is currently active, defer `WhatsNewSheet` until the user is on the latest version, and never open over an active `NativeShareLayer` / `NativeScanLayer` / onboarding screen). |

## 5. UX, accessibility & Settings integration

- **Presentation:**
  - **Phone (`<= 48rem`):** Bottom sheet (`TaskDialog` + shared bottom-sheet class from Slice (a)) with drag handle, scrollable highlights list, full-width primary **"Got it"** button in the sticky footer, secondary **"Release notes"** link, and a subtle **"Don't show after updates"** checkbox/toggle inside the footer or Settings link.
  - **Desktop (`> 48rem`):** Centred `TaskDialog` (`max-inline-size: 32rem`), clean header with version pill (`v0.1.0-rc.1 · 20 Dec 2026`), bulleted highlights, **"Release notes"** link, and **"Got it"** primary button.
  - See static mockups: [`mockups/whats-new.html`](mockups/whats-new.html) (`whats-new-phone-light.png`, `whats-new-phone-dark.png`, `whats-new-desktop-light.png`).
- **Dismissal & accessibility:**
  - Dismissable via **"Got it"**, close `×` button (`>= 44×44 px`), backdrop tap, `Escape`, swipe-down on phone, or Android hardware/gesture Back button.
  - Any dismissal immediately persists `lastSeenVersion = runningVersion` so it never reappears on reload.
  - Focus traps inside `TaskDialog`, returns focus cleanly on close, respects `prefers-reduced-motion`, and preserves single `<h1>` per page (dialog title is `<h2>`).
- **Settings control:**
  - Add a **"Show 'What's new' after updates"** toggle in `Settings → General` (or `Settings → About`, beside the version & release notes links) AND a **"View what's new"** button in `Settings → About` so users can reopen the latest highlights anytime.
