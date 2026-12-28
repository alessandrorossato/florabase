# Florabase Android Mobile Shell (`mobile/`)

> Summary: Capacitor Android shell setup, emulator/device testing, release signing, Obtainium distribution, and troubleshooting.

Florabase's Progressive Web App (PWA) remains a first-class channel. The Android app under `mobile/` wraps the **same** React/TypeScript production bundle from `frontend/` using Capacitor — there is no forked UI codebase.

> **Status (`MOBILE-004`):** The Android app ships with Florabase branding (launcher, adaptive icon, splash, monochrome notification small icon), native file export/sharing via `@capacitor/filesystem` + `@capacitor/share` (scoped `FileProvider` cache), a full-screen original-photo viewer with share/save, Android `PrintManager` label printing, server-driven map runtime configuration (`GET /api/v1/system/info`), opt-in daily Schedule reminders via `@capacitor/local-notifications` (F-Droid-clean, zero push/Google Play Services), a native update banner pointing to Obtainium / GitHub Releases, deterministic SemVer-derived `versionCode`, and signed release APK builds (`make mobile-android-release` + opt-in GitHub Release workflow). See [ADR 0011](../decisions/0011-mobile-device-sessions.md) for the device-session transport and security design.

## Prerequisites

Install the following host tools before building the APK:

| Tool | Required version | Notes |
| --- | --- | --- |
| **Docker** | Current Docker Engine + Compose | Used by `make mobile-sync` to build `frontend/dist` with the repo's pinned Node 24 / pnpm 11 toolchain. |
| **Node.js** | `24.x` (`>=24 <25`, repo pins `24.24.0`) | Matches `frontend/package.json` and `frontend/Dockerfile`. |
| **pnpm** | `11.19.0` | Matches `packageManager` in `frontend/package.json` and `mobile/package.json`. |
| **JDK** | **JDK 21 LTS** (e.g. Eclipse Temurin 21) | Required by Android Gradle Plugin `9.4.1` and Gradle `9.9.4`. Set `JAVA_HOME`. |
| **Android SDK** | Platform API **37** (`platforms;android-37.0`), Build-Tools **36.0.0**, `platform-tools` | Set `ANDROID_HOME` (default `$HOME/Android/Sdk`). `minSdkVersion` is 26 (Android 8.0) since Capacitor 9; `targetSdkVersion` stays 36 (see [Android 17 and a server on the home network](#android-17-and-a-server-on-the-home-network)). |
| **Android Emulator** *(optional, for local testing)* | `emulator` + `system-images;android-36;default;x86_64` | Pure AOSP image (no Google Play Services required). Hardware acceleration (`/dev/kvm` on Linux) strongly recommended. |

### Installing Android SDK packages from the command line

With Android SDK Command-Line Tools extracted to `$HOME/Android/Sdk/cmdline-tools/latest`:

```bash
export JAVA_HOME=/path/to/jdk-21
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

# Install required build and emulator packages (AOSP image, no Google Play Services)
android sdk install \
  "platform-tools" \
  "platforms;android-37.0" \
  "build-tools;36.0.0" \
  "emulator" \
  "system-images;android-36;default;x86_64"
```

(If your installation provides `sdkmanager` without the `android` wrapper, pass the same package IDs to `sdkmanager` after `sdkmanager --licenses`.)

## Building the debug APK from a clean checkout

From the repository root:

```bash
make mobile-android-debug
```

What this target runs:

1. `make mobile-sync MOBILE_DEBUG_HTTP=true`:
   - Builds `frontend/dist` inside the repository's quality frontend container with `VITE_MOBILE_ALLOW_DEBUG_HTTP=true` (enabling local debug HTTP URLs such as `http://10.0.2.2:5173`).
   - Runs `cd mobile && pnpm install --frozen-lockfile` (so Corepack resolves the pinned `pnpm@11.19.0` from `mobile/package.json`), then `cap sync android` in the same container, because the Capacitor 9 CLI refuses Node versions before 24, to copy `frontend/dist` and register Capacitor plugins (`@capacitor/app`, `@capacitor/filesystem`, `@capacitor/haptics`, `@capacitor/local-notifications`, `@capacitor/preferences`, `@capacitor/share`, `@capacitor/status-bar`).
2. Runs `./gradlew assembleDebug` inside `mobile/android/`.

Output APK path (gitignored):

```text
mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

Debug builds install as **Florabase Debug** (`io.github.alessandrorossato.florabase.debug`) next to the official app. They have their own login and data, and Obtainium ignores them.

To sync without enabling debug local-HTTP mode (matching release JS validation):

```bash
make mobile-sync
```

## Android 17 and a server on the home network

The app compiles against API 37 but keeps `targetSdkVersion = 36`. For apps that target 37, Android 17
blocks connections to local network addresses until the user grants the `ACCESS_LOCAL_NETWORK` runtime
permission ([Android documentation](https://developer.android.com/privacy-and-security/local-network-permission)).
A self-hosted server is often exactly there, and Florabase does not request that permission yet. Raise the
target only together with a permission request in onboarding and a test on Android 17.

## Branding assets (`make mobile-assets`)

Android launcher icons, adaptive icons (`#f8f5e7` background matching the PWA maskable icon), monochrome status-bar notification small icons (`drawable-*/ic_stat_florabase.png`), splash screens (`#153a2c` background matching `manifest.webmanifest`), and theme colors are derived deterministically from `frontend/public/icons/florabase-maskable-512.png` and `frontend/public/icons/florabase-512.png` by `scripts/generate-mobile-assets.py`.

To regenerate them reproducibly using the pinned Pillow toolchain:

```bash
make mobile-assets
```

Do not hand-edit generated Android PNGs directly; update the canonical icons under `frontend/public/icons/` and rerun `make mobile-assets`.

## Version naming and `versionCode` formula

`mobile/android/app/build.gradle` reads both `versionName` and `versionCode` from a single source of truth (`scripts/mobile_version.py`), which derives them from `frontend/package.json`:

```text
versionCode = major * 10_000_000 + minor * 100_000 + patch * 1_000 + stageOffset
```

- Bounds: `major` 0–209, `minor` 0–99, `patch` 0–99.
- `stageOffset`: `-alpha.N` → `N` (`1..299`), `-beta.N` → `300 + N` (`301..599`), `-rc.N` → `600 + N` (`601..899`), stable → `900`.
- Examples: `0.1.0-beta.9` → `100309`, `0.1.0-beta.10` → `100310`, `0.1.0-rc.1` → `100601`, `0.1.0` → `100900`, `0.1.1` → `101900`, `1.0.0-rc.1` → `10000601`, `1.0.0` → `10000900`.

Invalid SemVer strings or out-of-range components fail the build immediately rather than producing a colliding `versionCode`.

## Release signing, keystore setup, and GitHub Releases

> **CRITICAL BACKUP WARNING:** Your Android signing keystore is the permanent cryptographic identity of `io.github.alessandrorossato.florabase`. **If you lose the keystore or its passwords, Android will reject all future APK updates and every Obtainium / sideload user will have to uninstall and reinstall the app (losing their local server link and device session).** Never commit the keystore to Git. Keep an encrypted offline backup in at least two independent locations (for example, your password manager and an encrypted offline drive).

### 1. Create the release keystore once

Run this once on a trusted machine outside the repository (for example in `~/.config/florabase-signing/`):

```bash
mkdir -p ~/.config/florabase-signing && chmod 700 ~/.config/florabase-signing
keytool -genkeypair -v \
  -keystore ~/.config/florabase-signing/florabase-release.p12 \
  -storetype PKCS12 \
  -keyalg RSA \
  -keysize 4096 \
  -validity 10000 \
  -alias florabase-release \
  -dname "CN=Florabase, OU=Mobile, O=Florabase"
chmod 600 ~/.config/florabase-signing/florabase-release.p12
```

### 2. Record the signing certificate SHA-256 fingerprint

Read the certificate SHA-256 fingerprint once:

```bash
keytool -list -v \
  -keystore ~/.config/florabase-signing/florabase-release.p12 \
  -alias florabase-release | grep -i "SHA256:"
```

Save the 64-character hex digest (colons optional) as the optional GitHub Actions **repository variable** `FLORABASE_ANDROID_CERT_SHA256` (Settings → Secrets and variables → Actions → Variables). When set, both `make mobile-android-release` and CI compare `apksigner verify --print-certs` against this fingerprint and fail if a wrong or rotated key is used.

### 3. Build and verify a signed release APK locally

```bash
export FLORABASE_ANDROID_KEYSTORE="$HOME/.config/florabase-signing/florabase-release.p12"
export FLORABASE_ANDROID_STORE_PASSWORD="<store-password>"
export FLORABASE_ANDROID_KEY_ALIAS="florabase-release"
export FLORABASE_ANDROID_KEY_PASSWORD="<key-password>"
# Optional certificate pin check:
# export FLORABASE_ANDROID_CERT_SHA256="<sha256-hex>"

make mobile-android-release
```

`make mobile-android-release` always rebuilds `frontend/dist` with `VITE_MOBILE_ALLOW_DEBUG_HTTP=false` (so a previous debug build can never leak into a release APK), builds `./gradlew assembleRelease`, verifies the APK with `apksigner verify --print-certs`, checks `FLORABASE_ANDROID_CERT_SHA256` if set, and writes:

```text
mobile/android/app/build/outputs/apk/release/florabase-<version>.apk
mobile/android/app/build/outputs/apk/release/florabase-<version>.apk.sha256
```

If any of the four signing variables are missing, `make mobile-android-release` refuses to emit a release APK and prints which variables are missing. Unsigned local `./gradlew assembleRelease` and debug `make mobile-android-debug` builds continue to work without signing variables.

### 4. Configure GitHub Actions secrets for automatic release APK attachment

Encode the keystore to single-line base64 without echoing it to shell history or logs:

```bash
base64 -w 0 ~/.config/florabase-signing/florabase-release.p12 | pbcopy   # or xclip / wl-copy
```

In GitHub (**Settings → Secrets and variables → Actions → Secrets**), add:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64-encoded `.p12` / `.jks` keystore file |
| `ANDROID_STORE_PASSWORD` | Keystore store password |
| `ANDROID_KEY_ALIAS` | Key alias (e.g. `florabase-release`) |
| `ANDROID_KEY_PASSWORD` | Key password |

And optionally under **Variables**:

| Variable | Value |
| --- | --- |
| `FLORABASE_ANDROID_CERT_SHA256` | Expected Signer #1 certificate SHA-256 fingerprint |

The opt-in workflow [`.github/workflows/mobile-android-release.yml`](../../.github/workflows/mobile-android-release.yml) runs automatically after **Protected Florabase release** (`beta-images.yml`) succeeds (checking out `workflow_run.head_sha`, asserting that tag `v<version>` points at that exact commit and has a published GitHub Release), or manually via `workflow_dispatch` with an existing `tag` input. It never runs on pull requests and never modifies the container image release pipeline.

## Installing and updating with Obtainium

[Obtainium](https://obtainium.imranr.dev/) tracks Florabase's signed GitHub Release APKs directly without Google Play Services:

1. Tap **Add App** in Obtainium.
2. **App Source URL:** `https://github.com/alessandrorossato/florabase`
3. **Filter APKs by Regular Expression:** `^florabase-.*\.apk$`
4. For beta releases (`v0.1.0-beta.*`), enable **Include prereleases**.
5. Tap **Add** and install the verified APK.

When your Florabase server is upgraded to a version newer than the installed APK, the app displays a non-blocking banner prompting you to update from Obtainium or GitHub Releases. When the app is the newer one, the banner asks you to update the server. The [compatibility rules](versioning.md#android-app-and-server) say which versions work together. If the server's `min_client_version` exceeds the app version, sign-in is blocked until you update.

## Runtime map configuration and file actions in the app

- **Map basemap opt-in:** The Android app reads `runtime_config` (`map_online_enabled`, `map_satellite_enabled`, `map_tile_url`, `map_attribution`) directly from `GET /api/v1/system/info` without executing remote scripts. Street-level online tiles stay strictly offline unless the server operator sets `FLORABASE_MAP_ONLINE_ENABLED=true` (and optionally `FLORABASE_MAP_TILE_URL` / `FLORABASE_MAP_ATTRIBUTION` — see [deployment guide](deployment.md#provenance-map-basemap)). Optional regional NASA GIBS satellite imagery defaults to enabled (`map_satellite_enabled: true`, and older servers or saved offline snapshots without the field count as `true`) and makes no request until the visitor chooses Satellite; set `FLORABASE_MAP_SATELLITE_ENABLED=false` on the server to remove the choice. Network-supplied attribution HTML is sanitized to plain text and `https://` links before Leaflet renders it.
- **CSV exports & attachments:** Downloads are fetched with Bearer auth, written exclusively inside the app's private cache subfolder (`cache/shared/`, one of the two paths exposed by `file_paths.xml` alongside `external-files-path Pictures/` for WebView camera capture), and handed to the Android share sheet so you can save or send them. Ephemeral shared files are wiped automatically on the next app start.
- **Original photos:** Tapping **Open original image** in Media opens a full-screen in-app viewer (revoking the blob URL on close, auth invalidation, and unmount) with a **Share / Save** button that reuses the already-fetched bytes without re-downloading.
- **Label printing:** Tapping **Print** on the Labels screen invokes Android's built-in `PrintManager` (`WebPrintPlugin.java`) to open Android's Print / Save-as-PDF preview using Florabase's print stylesheet.

## Label scanner (QR codes)

The Android app reads Florabase QR labels with its own camera scanner (`MOBILE-005`). The web/PWA
keeps its existing Record sheet behaviour (browser `BarcodeDetector` where available, typed or
pasted label links, USB scanners).

- **Library:** an in-repo Capacitor plugin (`QrScannerPlugin.java` + `QrScanActivity.java`) built on
  AndroidX **CameraX** and **ZXing core** (`com.google.zxing:core`), both Apache-2.0 with no Google
  Play Services, ML Kit or Firebase, so the APK stays F-Droid compatible. Chromium's
  `BarcodeDetector` on Android depends on Play Services and is not used by the app.
- **What it returns:** the raw QR text only. The web layer passes every value through the same
  `labelRoute()` allowlist as the PWA, so a code can only open a Plant, Plant group, Seed lot or
  stored material route on the connected server; it cannot open another site or start an action.
  Values over 400 characters are rejected.
- **What never leaves the device:** camera frames are decoded in memory (luminance plane only) and
  dropped. No image is written to storage, shared or uploaded; only the record route is used.
- **Permission:** `android.permission.CAMERA`, requested only when the user taps **Scan label**
  (never at startup). The camera is optional (`uses-feature android.hardware.camera
  required="false"`). Denied once: a message asks to tap Scan again. Permanently denied: the app
  shows **Open Android settings** (app details page) and does not re-prompt in a loop. No camera:
  the user is pointed to typing or pasting the label link.
- **Entry points:** **Record → Open a label → Scan label**, and the static launcher shortcuts
  (long press on the icon, `res/xml/shortcuts.xml`):
  - **Scan label** (`io.github.alessandrorossato.florabase.SCAN_LABEL`, data-free): opens the
    scanner (`QrScanActivity` is `exported="false"`).
  - **Field capture** (`io.github.alessandrorossato.florabase.FIELD_CAPTURE`, data-free,
    `FIELD-CAPTURE-001`): opens `#/field-capture?camera=1`, strips `camera=1` with
    `history.replaceState` after consuming it (so reload/Back do not retry), and shows a
    full-width, auto-focused **Take photo** button first so one tap opens the camera input.
  If the app is signed out, either shortcut action is held in `QrScannerPlugin` until sign-in
  completes. Because `MainActivity` is the exported launcher activity, another app could send the
  same action; **Scan label** only opens the scanner and navigates in-app through `labelRoute()`,
  and **Field capture** only opens `#/field-capture`.
- **Known limit:** for a stored-material label the sheet checks that the Harvest exists, not the
  inventory row; a deleted inventory row under an existing Harvest is reported by the record page.
- **After a scan:** the record opens with a **Label scanned** sheet (quick actions from the Record
  sheet's per-record list, without lineage, **Move…** for Plants, Plant groups, Seed lots and
  Stored material, and **Take photo** for Plants, Plant groups, Seed lots and Harvest-backed Stored
  material derived from `uploadCollectionPhoto` — opening the camera input with optional caption,
  Retry on failure, and **Scan next label** on success) and a **Scan next label** bar
  for bench work. The sheet
  reads the record once with the same API as the record page to show its name, and reports a label
  from another instance or a deleted record as *"This label does not match a record on <host>"*.
- **Not included:** deep links that open the app from the phone's camera app or browser. Labels
  encode `https` URLs on self-hosted hosts that cannot be verified with `assetlinks.json`, so the app
  registers no intent filters for arbitrary hosts and no custom URL scheme.

## Camera capture and "Share to Florabase" (`MOBILE-006`)

- **Direct camera capture ("Take photo"):** Record photo dialogs (`PhotosSection`) and the Media
  upload dialog (`MediaEditor`) offer a **Take photo** button backed by `<input type="file"
  accept="image/*" capture="environment">`, so the same code works in the mobile PWA and in the
  Android app with zero native camera plugins. In the Android app, Capacitor's
  `BridgeWebChromeClient` opens the device camera directly via `MediaStore.ACTION_IMAGE_CAPTURE`
  (using `<queries>` for `android.media.action.IMAGE_CAPTURE` on Android 11+ and the scoped
  `file_paths.xml` `<external-files-path name="capture_pictures" path="Pictures/" />` entry).
  `CAMERA` is already declared by `MOBILE-005` and requested on demand; if denied, the adjacent
  file picker continues to work. Client-side validation enforces the server's JPEG/PNG/WebP and
  25 MiB limits without canvas re-encoding or downscaling (preserving raw bytes for
  `FIELD-CAPTURE-001`'s EXIF/GPS policy).
- **"Share to Florabase" (Android app only):** `MainActivity` registers an `ACTION_SEND` intent
  filter for `image/*` (single image; `ACTION_SEND_MULTIPLE` is not registered). The in-repo
  `IncomingSharePlugin.java` reads only `content://` URIs via `ContentResolver` (explicitly
  refusing `file://` URIs and non-images), verifies JPEG/PNG/WebP magic bytes and the 25 MiB cap
  while streaming, and copies the image into private `cache/shared-in/` (never exposed via
  `file_paths.xml`). Only the staged `cache/shared-in/` path is handed to JS (never the source URI),
  and the app never auto-uploads: the **Add shared photo** sheet lets you search for a
  photo-supporting record or scan a Florabase QR label, add a caption, and explicitly save.
- **Signed-out behaviour and trust loss:** If you share an image while signed out, Florabase keeps
  the staged photo privately in `cache/shared-in/` until you finish signing in, then opens the
  **Add shared photo** sheet. If Android closes the app process before you sign in, the in-memory
  pending share is dropped — share the photo again (any leftover file in `cache/shared-in/` is
  swept after 24 hours). Signing out, session revocation (`401` / trust loss), or changing or
  forgetting the server URL clears any staged share immediately.
- **Age-based temp-file cleanup:** Captured `JPEG_*.jpg` temp files under app-private
  `files/Pictures/` are deleted after upload or cancel when JS can observe completion, and an
  age-based sweep on `MainActivity` start and resume deletes `JPEG_*.jpg` captures older than
  **1 hour** and `cache/shared-in/` files older than **24 hours** (always preserving an active
  pending share). Staged shares are also deleted immediately after upload or cancel.
- **PWA Web Share Target (follow-up):** Receiving shares in the installed browser PWA requires a
  service-worker `POST` handler, which conflicts with the current SW invariants; it is deferred as
  a follow-up.

## Offline field capture outbox (`FIELD-OUTBOX-001`)

- **Shared IndexedDB queue:** Field captures and **Save for later** drafts queue in WebView
  IndexedDB (`florabase-field-outbox`) with zero native plugins, using the exact same shared code
  as the PWA. Photo bytes are validated (`<= 25 MiB`, JPEG/PNG/WebP), materialized into standalone
  `Blob`s in a separate `photos` store inside one atomic transaction, and temporary camera files
  under `files/Pictures/JPEG_*.jpg` are cleaned up right after commit.
- **Cold-starting with no signal:** Because Capacitor bundles `frontend/dist` locally, the Android
  app can be launched (including via the **Field capture** launcher shortcut) or reopened after
  process death while completely offline. When a saved server URL, a stored bearer token in
  `SecureTokenStore`, and cached non-secret session/capability metadata exist and
  `/api/v1/system/info` or `/api/v1/auth/session` fails strictly with a network error (never on
  `401`, other HTTP errors, or incompatibility), the app enters an `offline` state with the auth
  request gate locked (`capability.isAuthorized() === false`), allowing only **Field capture**,
  **Waiting to send** and reading saved copies (below) until a live `getSession()` succeeds. Cached metadata is cleared immediately
  on `401`, sign-out, or server change, while unsent outbox entries are preserved under their
  original `(serverUrl, userId)` scope and guarded by a confirmation dialog before sign-out or
  server change.
- **Local GPS metadata until upload:** Queued photos keep their original EXIF/GPS metadata inside
  IndexedDB until upload completes and the server strips location metadata losslessly; the local
  photo `Blob` is deleted immediately once uploaded. With the default photo size (below) a queued
  photo is a reduced copy without EXIF, so it carries no GPS.
- **Photo size (`PHOTO-RESIZE-001`):** **Settings → Photo storage** sets the longest side
  photos are reduced to on the device before upload or queueing: Original, Large (4096 px),
  Standard (2560 px, default) or Small (1600 px). It is stored per device and browser in
  `localStorage`, applies to Field capture, Save for later, outbox edits, post-scan **Take photo**,
  record photo uploads and **Share to Florabase**, and falls back to the original file if the
  WebView cannot decode or encode the photo. A photo that already fits is uploaded unchanged.

## Reading and recording offline (`OFFLINE-READ-001`, `OFFLINE-PACK-001`, `OFFLINE-ACTIONS-001`, `OFFLINE-ACTIONS-002`)

Without its server the app still opens Today, the workspace homes, the lists and every item of your
collection, from the copies it keeps in IndexedDB (`florabase-read-cache` and
`florabase-offline-pack`; what is kept
and when it is removed is in [pwa.md](pwa.md#collection-data-kept-on-the-device)). A notice above
the page gives the time of the oldest copy and offers **Try again**. You can add journal
entries, log care, complete activities and use **Field capture**; they wait under **Waiting to send**
([ADR 0029](../decisions/0029-offline-copy-and-actions.md)). With a server that announces
`offline-actions-material` you can also move items, record new sowings and count germinated seeds
([ADR 0031](../decisions/0031-offline-moves-sowings-germination.md)). Nothing else can be changed in
this state.

The app updates its copy by itself: when you open it and the copy is more than 6 hours old, and 15 minutes
after a change. **You and this app → Offline copy** shows when it was last updated, updates it at once and
switches it off. Small photos are included, up to 300 MB, and download only on Wi-Fi unless you allow
mobile data. The copy needs a server of `v0.1.0-beta.19` or later; with an older one only the pages you
opened stay readable.

**If you lose the phone,** revoke it in **Settings → Account → Connected devices**. The copy is deleted
when the app next reaches the server. If it never does, the app stops showing the copy 30 days after its
last contact, but the data is still on the phone, protected only by its screen lock. Entries not yet sent
are lost with it.

With a very weak signal the app
waits at most 10 seconds for the server when it starts, then opens the copies.

The app reconnects by itself: at once when the phone's connection comes back (this needs the
`ACCESS_NETWORK_STATE` permission, without which the WebView never notices), when you return to the
app, and otherwise every 30 seconds while it is on screen, for example after a server restart. An
open form keeps its text. Captures waiting to be sent leave at the same moment.

## Phone navigation, Back and system bars (`MOBILE-UX-001`, `SHELL-NAV-001`)

At phone width (the Android app and the PWA alike) the bottom bar has five slots: **Today**,
**Collection**, a centre **Record** button (it opens the Record page), **Activity** and **Explore**.
The compact header shows where you are plus **Search**, **Scan** (the native scanner in the app, the
Record page scanner on the web) and the person button. That button opens **You and this app**
(`#/you`): connection, entries waiting to be sent, Appearance, Reminders (Android app), All settings,
Help and Sign out. It carries the number of waiting entries, or an offline sign, and the page
opens without the server too: at any time in the Android app, and in a browser while Florabase is open. The Collection, Activity and Explore pages list their links first and
their totals below; without a connection, links to pages this device does not keep say **Needs
connection** (`shell/offlinePages.ts` is the list). Directory
toolbars are one row: search and **Filter & sort**, which opens a bottom sheet with view, sort
and filters. Saved views are a row above the list that scrolls sideways. Desktop layouts are unchanged.
Between 48.01 and 75rem the side panel starts closed, with its own stored choice.

- **Android Back** closes an open menu first, then the topmost sheet or dialog (unsaved-change
  guards still ask), then goes back; after a deep link it goes to Today, and on Today a second
  Back within two seconds leaves the app.
- **Pull to refresh** (`MOBILE-NATIVE-001`, Android app only): pull a page down from its top to read
  it again. It does not start inside a form, on a map or while selecting.
- **Swipe a row** to the left on a phone for its quick actions: **Log care** and **Move** for plants
  and groups, **Move** for seed lots, sowings and cuttings lots, **Complete** for planned activities.
- **Page transitions** follow the direction you move in and are off with *Reduce motion*.
- **Status bar:** `@capacitor/status-bar` 8.0.4 follows the header colour of the active palette
  and light/dark appearance; the PWA updates `<meta name="theme-color">` the same way. Android 15
  and later ignore a status bar colour, so the in-repo `BarColourPlugin.java` colours the window
  behind the transparent bars and picks light or dark icons.
- **Keyboard:** while it is open the bottom bar is hidden, so the form has the room.
- **Haptics:** `@capacitor/haptics` 8.0.2 gives one light tap on Record, on a decoded scan,
  when a pull is long enough to refresh and when a swiped row opens. It
  never vibrates with *Reduce motion* turned on. It adds the normal install-time
  `android.permission.VIBRATE` to the merged manifest (allowlisted in `make test-beta-runtime`).
- Both plugins are MIT-licensed, use only Android framework APIs and pull in no Google Play
  Services; `frontend/package.json` still has no `@capacitor/*` package (they are reached
  through `window.Capacitor.Plugins` in `frontend/src/mobile/runtime.ts`).
- **First boot without signal:** when the app has never cached the server's metadata and cannot
  reach it, it shows **Can’t reach your server** with **Retry** and **Change server** instead of
  the setup screen. With a stored sign-in and cached metadata it still starts offline
  (`FIELD-OUTBOX-001`).

## Reminders (local Schedule notifications)

The Android app can schedule **local** daily digest reminders for planned Schedule activities using `@capacitor/local-notifications` with zero server push, zero Firebase/FCM, and zero Google Play Services (fully F-Droid-compatible). The web/PWA experience is completely unchanged (no permission prompts and no Reminders panel).

### Behaviour and controls

- **Opt-in per device:** Located in **Settings → Account → Reminders** (directly below **Connected devices**, shown only in the Android app). Defaults: **off**, daily time **08:00** (device local wall-clock time), **Include overdue activities** **on**.
- **One daily digest (next 14 days):** Rather than firing one alarm per activity, Florabase schedules at most one digest per day over the next 14 local calendar days (`[today, today+13]`) that has planned work due:
  - Multiple items due: `"3 activities due today · 1 overdue"` → tapping opens `#/schedule?window=today`.
  - Single item due (with no overdue shown): `"1 activity due today"` → tapping opens `#/schedule/<id>` directly.
  - Overdue-only today (when *Include overdue* is on and `today_count === 0`): `"2 overdue activities"` → tapping opens `#/schedule?window=overdue`.
  - Days with nothing due receive no notification; if today's chosen time has already passed, today is skipped so opening the app never triggers an immediate catch-up alarm.
- **When reminders update (and staleness):** There is no background network service. The pending set (IDs `41000..41099`, never touching other notification IDs) is recomputed serially whenever you open the app while signed in, resume it to the foreground, create/edit/complete/cancel a Schedule activity in the app, or change Reminders settings. The settings panel explicitly states *"Reminders update when you open the app · Last updated <time>"*.
- **Inexact alarms & Doze:** All reminders are scheduled with `isExactNotification: false` and `allowWhileIdle: true` (`AlarmManager.setAndAllowWhileIdle`). `SCHEDULE_EXACT_ALARM` is explicitly stripped from the merged manifest (`tools:node="remove"`), so Android never prompts for "Alarms & reminders" exact-alarm access. Under Android 14–16 Doze, delivery may be batched by a few minutes (typically 0–15 min in deep Doze).
- **DST and time zones:** Each day's trigger is computed from that calendar day's local wall-clock time (never `today + n × 24h`). On a DST spring-forward day when the chosen time does not exist (e.g. `02:30` on the last Sunday of March in `Europe/Rome`), Florabase schedules the next valid instant immediately after the gap (`03:00`). On a fall-back day when the chosen time occurs twice (e.g. `02:30` on the last Sunday of October), Florabase picks the first valid occurrence. Changing the device time zone triggers a recompute on next resume.
- **Reboot and app updates:** Pending reminders survive both device reboots (`BOOT_COMPLETED` / `QUICKBOOT_POWERON`) and APK updates from Obtainium or sideloading (`MY_PACKAGE_REPLACED` on `LocalNotificationRestoreReceiver`, `android:exported="false"`).

### Permissions and revocation

- **Merged permissions:** `INTERNET`, `ACCESS_NETWORK_STATE` (install-time: tells the app when a connection is lost or comes back), `CAMERA` (label scanner, see above), `POST_NOTIFICATIONS` (Android 13+ runtime permission), `RECEIVE_BOOT_COMPLETED`, and `WAKE_LOCK` (no `SCHEDULE_EXACT_ALARM` or `USE_EXACT_ALARM`).
- **When asked:** `POST_NOTIFICATIONS` is requested **only** when you toggle Reminders on — never at startup or during background recomputes.
- **If denied or revoked later:** If you deny the prompt or later disable notifications in Android Settings, the Reminders panel displays the disabled state with step-by-step instructions (**Android Settings → Apps → Florabase → Notifications**), clears pending reminders, and stops attempting to schedule until you re-enable notifications.

### Privacy and loss of trust

- **Lock screen:** Channel `schedule-reminders` (`IMPORTANCE_DEFAULT`) is created with `VISIBILITY_PRIVATE`. The collapsed notification contains **only the count** (title `"3 activities due today · 1 overdue"`, body `"Open Schedule to review today's work"`), while up to 5 plain-text activity titles (control characters stripped, ≤60 characters each) appear only in the expanded `InboxStyle` view:
  - **With Android's *"Hide sensitive content"* enabled on the lock screen:** Android redacts the notification to its system placeholder (*"Sensitive notification content hidden"*) until unlocked.
  - **With Android's *"Show all notification content"* enabled on the lock screen:** the collapsed lock-screen card shows counts only; titles appear only when expanded.
- **No sensitive fields:** Notification titles, bodies, and `extra` payloads (`{ route, v: 1 }`) never contain target names, locations, activity notes, server URLs, or authentication tokens. The cached plan summary in Capacitor Preferences (`florabase.reminders.plan`) stores only `updatedAt`, `timeZone`, and per-day counts — never activity titles.
- **Cleared on loss of trust or switch-off:** Signing out, session revocation (`401`), changing or forgetting the server URL, failing the server's `min_client_version` check, or switching Reminders off immediately cancels all pending **and** removes all delivered Florabase reminders in ID range `41000..41099` and wipes `florabase.reminders.plan`. Pending reminders are preserved across transient offline (`unreachable`) launches.
- **Deep links across expired sessions:** Tapping a reminder opens `#/schedule?window=today` (or `#/schedule/<id>` / `#/schedule?window=overdue`) on both cold and warm start. If your device session expired in the meantime, Florabase lands on the sign-in screen and continues straight to the target Schedule view as soon as you sign back in.

> **Generated files:** Never commit `mobile/android/local.properties`, `*.apk`, `*.aab`, `*.keystore`, `*.jks`, or Gradle `build/` outputs. Gradle resolves the SDK via `ANDROID_HOME` without needing a checked-in `local.properties`.

## Running on the Android emulator

### 1. Create and boot an AVD

```bash
avdmanager create avd \
  --name florabase_api36 \
  --package "system-images;android-36;default;x86_64" \
  --device pixel_6

emulator -avd florabase_api36 -no-snapshot-save
```

Wait until the device finishes booting (`adb wait-for-device` and `adb shell getprop sys.boot_completed` returns `1`).

### 2. Start the local Florabase dev server

From the primary checkout:

```bash
make dev-up
```

Verify the dev server responds on the host:

```bash
curl -s http://127.0.0.1:5173/api/v1/health
# {"status":"ok"}
```

### 3. Install and launch the debug APK

```bash
adb install -r mobile/android/app/build/outputs/apk/debug/app-debug.apk
adb shell am start -n io.github.alessandrorossato.florabase.debug/io.github.alessandrorossato.florabase.MainActivity
```

### Reaching the host dev server: the `10.0.2.2` note

Inside the Android emulator, `localhost` and `127.0.0.1` refer to the **emulator itself**, not your workstation. The Android emulator provides a special router alias:

- **`http://10.0.2.2:5173`** reaches `127.0.0.1:5173` on the host (Vite dev server proxying `/api` to FastAPI).
- **`http://10.0.2.2:8000`** reaches `127.0.0.1:8000` on the host (FastAPI directly).

Enter `http://10.0.2.2:5173` in the onboarding **Server URL** field and tap **Connect**. Once `/api/v1/health` and `/api/v1/system/info` pass compatibility checks, sign in with your owner credentials and an editable device name (prefilled from `Build.MODEL`).

**Token storage and revocation:**

- The Bearer device token is encrypted with a non-exportable AES-256-GCM key in `AndroidKeyStore` (`SecureTokenPlugin.java`) and stored in app-private `SharedPreferences` (`android:allowBackup="false"`). It is never written to `localStorage`, `sessionStorage`, IndexedDB, or Capacitor `Preferences`.
- Signed-in devices can be viewed and revoked individually or all at once from **Settings → Account → Connected devices** in either the web/PWA or Android app. Changing your password in the web app revokes all browser and mobile device sessions immediately.

**Cleartext HTTP policy (debug vs release):**

- **Debug APKs** (`make mobile-android-debug`) include `mobile/android/app/src/debug/res/xml/network_security_config.xml`, set `VITE_MOBILE_ALLOW_DEBUG_HTTP=true`, and enable WebView mixed content strictly inside `if (BuildConfig.DEBUG)` in `MainActivity.java`, allowing plain `http://` **only** for `10.0.2.2`, loopback, and private RFC1918 / `.local` LAN hosts. Public `http://` hosts are still rejected.
- **Release APKs** use `mobile/android/app/src/main/res/xml/network_security_config.xml` (`cleartextTrafficPermitted="false"`), set `allowMixedContent: false` in `mobile/capacitor.config.ts`, omit the debug mixed-content branch (`BuildConfig.DEBUG == false`), and build with `VITE_MOBILE_ALLOW_DEBUG_HTTP=false`. This release invariant is checked automatically by `make test-beta-runtime`.

## Trusting a self-signed or private NAS CA on Android

Self-hosted Florabase installations on a home NAS or LAN often terminate HTTPS with a private Certificate Authority (for example, a Synology/TrueNAS internal CA, `mkcert`, or Step CA).

Florabase's Android network security config (`mobile/android/app/src/main/res/xml/network_security_config.xml`) trusts:

- `<certificates src="system" />` — standard Android system CAs (Let's Encrypt, etc.), and
- `<certificates src="user" />` — CA certificates explicitly installed by the device owner in Android Settings.

It **never** disables TLS verification, never accepts arbitrary self-signed certificates, and never permits cleartext traffic in release builds.

### Steps to trust your NAS CA on Android

1. **Export the CA root certificate** (not the private key!) from your NAS or CA tool in PEM (`.crt` / `.pem`) or DER (`.cer`) format.
   - Ensure the server's leaf certificate includes a valid **Subject Alternative Name (SAN)** matching the hostname or IP you will enter in Florabase, and is signed by that root CA (not a bare non-CA leaf cert).
2. **Copy the CA certificate** to the Android device (USB transfer, local file share, or `adb push my-nas-ca.crt /sdcard/Download/`).
3. **Install it as a user CA certificate in Android Settings:**
   - Open **Settings -> Security & privacy -> More security & privacy -> Encryption & credentials -> Install a certificate -> CA certificate**.
   - *(On some OEM skins such as Samsung One UI: **Settings -> Security and privacy -> Other security settings -> Install from device storage -> CA certificate**.)*
   - Confirm the Android warning ("Install anyway"), select your `.crt` / `.pem` file, and give it a recognizable name (e.g. `Home NAS CA`).
4. **Verify in Florabase:** Open the Florabase Android app and enter `https://<your-nas-hostname>`. The health check will succeed using your user-installed CA.

If the CA is missing or the leaf cert does not match the hostname, onboarding surfaces a distinct **Certificate not trusted** error pointing back to this guide.

## Field capture location permissions & privacy (`FIELD-CAPTURE-001`)

- **F-Droid clean:** Field capture uses standard `navigator.geolocation` inside the Capacitor WebView (`https://localhost`) with zero Google Play Services and zero `@capacitor/geolocation`.
- **Manifest permissions:** `AndroidManifest.xml` declares `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` alongside optional hardware features (`android.hardware.location`, `android.hardware.location.gps`, `required="false"`). `ACCESS_BACKGROUND_LOCATION` is forbidden and enforced by `MobileReleaseContract`.
- **When requested:** Location is requested only when the user opens **Field capture** (`#/field-capture`) or taps **Use my position** — never at app startup or in the background.
- **Storage & EXIF:** Coordinates are stored solely on `provenance_sites` in the self-hosted PostgreSQL database. Field-capture photos have EXIF GPS, XMP, and IPTC location metadata stripped losslessly before storage, and derivatives never carry GPS.
- **Older server compatibility:** The Android app checks `capabilities` from `GET /api/v1/system/info` on startup and refreshes them when returning to the foreground or reconnecting. Against an older server that does not advertise `field-capture`, the app hides Field capture links from **+ New**, **Record**, and the command palette, and opening the **Field capture** launcher shortcut or `#/field-capture` shows a short *"Your Florabase server (<version>) does not support Field capture yet. Update the server to use it."* notice with a **Back to home** button while the rest of the app continues working normally. If a server advertises `field-capture` without `field-capture-drafts`, Field capture works while **Save for later** and **To complete** are hidden (and `#/field-capture/drafts` shows the update-server notice). Post-scan **Take photo** uses the standard photo upload endpoint and remains available. Once the server is upgraded, returning to the app picks up the new capabilities automatically without reinstalling.

## Debugging tips

- **Inspect WebView logs:** `adb logcat | grep -E "Capacitor|chromium|florabase"`
- **Chrome DevTools remote debugging:** Open `chrome://inspect/#devices` in Chromium/Chrome on the host while the debug APK is running on an emulator or USB-connected device.
- **Verify native runtime isolation:** In the Capacitor WebView, `window.Capacitor.isNativePlatform()` is `true`; `/sw.js` service worker registration and `/release.json` update polling are skipped automatically.

## Related documents

- [ADR 0011: Mobile device sessions](../decisions/0011-mobile-device-sessions.md)
- [MOBILE-001 Architecture Decision Record](../archive/MOBILE-001/mobile-001-adr.md)
- [ADR 0005: Authentication and sessions](../decisions/0005-authentication-and-sessions.md)
- [Install Florabase as an app (PWA)](pwa.md)
- [Source-build deployment guide](deployment.md)
