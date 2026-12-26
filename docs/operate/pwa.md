# Install Florabase as an app (PWA-001)

> Summary: Installable Progressive Web App (PWA) manifest, service worker scope, and offline/update behavior.

Florabase can be installed on phones, tablets and desktops as a standalone app that opens in its
own window with its icon. It stays a **client for your own server**, which holds the collection. The
device keeps only a [limited local copy](#collection-data-kept-on-the-device) of recent reads and
any field captures waiting to be sent. It works without push notifications or background sync, and
existing records cannot be edited offline.

## Requirements

- Florabase must be served over **HTTPS** on its canonical origin, for example through the
  reverse proxy or Tailscale Serve described in [installation](installation.md). Browsers only
  allow installation and service workers on secure origins; `http://127.0.0.1` and `localhost`
  work for local testing.
- Install from the same origin you sign in on. An installed app belongs to the exact origin
  (scheme, host and port) it was installed from.

## Install

| Platform                           | Browser                                                   | How to install                                                                                 | Notes                                                                                                                                                                             |
| ---------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android                            | Chrome, Edge, Samsung Internet                            | Open Florabase, then use **Install app** (or menu ⋮ → **Add to Home screen** → **Install**).   | Installs a full app with the adaptive (maskable) icon and standalone window.                                                                                                      |
| Android                            | Firefox                                                   | Menu → **Install** / **Add to Home screen**.                                                   | Adds a home-screen shortcut; window behavior depends on the Firefox version.                                                                                                      |
| iPhone / iPad                      | Safari (iOS/iPadOS 16.4+ also other browsers' Share menu) | Share → **Add to Home Screen** → **Add**.                                                      | Uses the 180×180 Apple touch icon and opens standalone. The Home Screen app keeps **its own cookies**: sign in once inside the installed app even if Safari is already signed in. |
| Windows / macOS / Linux / ChromeOS | Chrome, Edge                                              | Install icon in the address bar, or menu → **Cast, save and share** → **Install page as app**. | Opens in an app window; uninstall from the app window menu.                                                                                                                       |
| macOS 14+                          | Safari                                                    | File → **Add to Dock**.                                                                        | Standalone window with the Florabase icon.                                                                                                                                        |
| Desktop                            | Firefox                                                   | Not installable.                                                                               | Use Florabase as a normal tab.                                                                                                                                                    |

The app opens at `/`, the same entry point as the browser. Existing record links and hash routes
(for example `/#/plants/...`) keep working, and a sign-in is requested whenever the server session
is missing or expired. Signing out ends the server session exactly as in the browser.

The manifest serves the approved Florabase artwork as 192px and 512px PNGs. The maskable
variants center the same artwork on an opaque background with padding inside the central safe
circle. iOS uses the 180px Apple touch icon, and browser tabs use 16px and 32px PNGs or the ICO.

## What runs on the device

Florabase registers one service worker, `/sw.js`, with scope `/`. Chromium-based browsers require a
service worker with a fetch handler before they offer installation; the worker is kept minimal:

| Request                                                                                  | Handling                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/*` (records, search, auth/session, CSRF, photos, attachments, exports)             | **Never intercepted, never cached.**                                                                                                                                                                                                                                                                        |
| `POST`, `PUT`, `PATCH`, `DELETE` and any non-`GET` request                               | Never intercepted.                                                                                                                                                                                                                                                                                          |
| Cross-origin requests (map tiles, external botanical sources)                            | Never intercepted.                                                                                                                                                                                                                                                                                          |
| `/runtime-config.js`, `/release.json`, `/appearance.js`, `/healthz`                      | Never intercepted.                                                                                                                                                                                                                                                                                          |
| Application bundles (`/assets/*`)                                                        | Never intercepted; ordinary HTTP caching applies.                                                                                                                                                                                                                                                           |
| Page navigations                                                                         | **Network first, never stored.** If the network fails, or the reverse proxy answers 502/503/504 (for example during an upgrade), a static **"Florabase cannot be reached"** page with a **Retry** button is shown instead. Every other response, including sign-in and errors, is passed through unchanged. |
| `/offline.html`, `/offline.css`, `/offline.js`, `/manifest.webmanifest`, icons, favicons | Precached at install; refreshed from the network first, cache used only when offline.                                                                                                                                                                                                                       |

The service worker cache (`florabase-shell-v<N>`) therefore only ever contains those public,
identical-for-everyone files. Browser sessions remain server-side in the `HttpOnly` cookie described
in [security](security.md): session and CSRF tokens are never written to `localStorage`, IndexedDB or
Cache Storage, and cookie, `SameSite`, Origin and CSRF protections are unchanged.

Nginx serves `/sw.js` with `Cache-Control: no-cache, no-store, must-revalidate`, the manifest,
`/offline.{html,css,js}` and `/index.html` with `no-cache`, and icons and favicons with a one-day
cache.

## Collection data kept on the device

The app itself, not the service worker, keeps some collection data in the browser's storage for this
site. It is separated by server address and user, and Florabase does not encrypt it, so protect the
device with a screen lock and sign out on a shared one.

| What | Where | Contents | Removed |
| --- | --- | --- | --- |
| **Read copy** (`READ-CACHE-001`, `OFFLINE-READ-001`) | IndexedDB | Responses of recent Today, directory and record reads with their journal and reference lists, up to about 40 million characters in total, oldest removed first. Image files are not included. | At sign-out, when the app changes server and whenever the app finds that the session has ended. A successful save marks them outdated. |
| **Offline copy** (`OFFLINE-PACK-001`), Android app only | IndexedDB | The whole collection as text, and up to 300 MB of small photos. | At sign-out, when the app changes server, whenever the app finds that the session has ended, and when you switch it off. Not used after 30 days without the server. |
| **Waiting to send** (`FIELD-OUTBOX-001`, `OFFLINE-ACTIONS-001`) | IndexedDB | Field captures and **Save for later** drafts with their photo, position and date; journal entries, care and completed activities. | Unsent entries stay until they are sent or you discard them, **also after sign-out**, which warns you first. Sent entries are pruned within about a day of use, or at sign-out. |
| **Field capture lists** (`FIELD-OUTBOX-001`) | IndexedDB | Botanical identities and locations to choose from without a connection. | At sign-out. |
| **Unfinished Field capture form** | `sessionStorage` | The text and position entered so far, not the photo. | When the capture is saved, or when the tab closes. |

The read copy is used only when the server does not answer within 0.4 seconds or cannot be reached,
so a page can briefly show older data; the server's answer then updates the copy for the next visit.
After a save, a slow server is always waited for. When the server cannot be reached, a notice above
the page says how old the copy is.
Server errors such as 403 or 404 are never hidden by it. A photo waiting to be sent can still contain
its GPS metadata if it was not resized on the device; the server removes location data when it
receives the photo.

## Updates

**Frontend releases.** The server is authoritative. `index.html` is revalidated on every launch and
navigation, and hashed bundles are never served by the service worker, so closing and reopening the
installed app (or reloading a tab) always loads the release the server is running. A window that
stays open across an upgrade keeps running the release it loaded; Florabase checks `/release.json`
when the window becomes visible, when connectivity returns and every 15 minutes, and then shows a
small notice: _"A new version of Florabase is available. Save any open changes, then reload to use
it."_ Florabase never reloads by itself, so unsaved form changes are not lost; **Later** hides the
notice. Development servers without `/release.json` show no notice.

**Service worker updates.** Browsers re-check `/sw.js` on navigation (and the registration uses
`updateViaCache: "none"`). A changed worker installs, activates immediately and removes caches from
older shell versions. Because it does not serve application code or data, activating it changes
nothing in open windows and never reloads them.

**Server unavailable or upgrading.** Requests already made by an open window fail like any other
network error and show the app's normal error states; **Field capture** and **Save for later**
(`FIELD-OUTBOX-001`) are the one exception: once signed in, the app prefetches the Field capture,
To complete, and Waiting to send chunks so an **already-open tab** can capture and queue entries
in IndexedDB while offline and flush them automatically when connectivity returns (entries are
scoped to origin + user). New launches or reloads while offline still show `/offline.html`
("cannot be reached") — `/sw.js` and its online-first invariants are unchanged — while queued
entries remain safe in IndexedDB and send automatically on the next online open. Cold-starting
with no signal requires the Android app. If an old window navigates to a section whose bundle no
longer exists after an upgrade, reload the app.

## Uninstall and remove

- Uninstall like any other app (long-press the icon on Android/iOS; app window menu on desktop).
  On iOS this also deletes the Home Screen app's separate cookies.
- To clear the service worker and the data above from a browser (this also deletes captures that are
  still waiting to be sent, so send them first): site settings → **Clear data** (Chrome/Edge/Android),
  or Settings → Safari → Advanced → Website Data (iOS).
- To withdraw the service worker from every client in a future release, ship a `/sw.js` whose
  `install` handler calls `self.skipWaiting()` and whose `activate` handler deletes all
  `florabase-shell-*` caches and calls `self.registration.unregister()`, and stop calling
  `registerServiceWorker()`. Browsers pick it up on the next navigation because `/sw.js` is never
  HTTP-cached. Florabase keeps working without a service worker; only installability is lost.

## Verification and limits

Automated checks (`frontend/src/pwa/`) validate the manifest and icon files, HTML metadata, Nginx
headers, release-update notice, registration, and run the shipped `sw.js` against synthetic
install, activate and fetch events. Real-browser checks of the production image are recorded in
[progress](../progress.md). Real Android and iOS device installation has **not** been verified yet;
iOS behavior above follows Apple's documented Home Screen web app model.
