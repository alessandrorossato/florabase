# v1.0.0 page inventory (version 2)

This is version 2 of the page inventory that gate G-UX of the [v1.0.0 release scope](scope-v1.md)
evaluates. It is derived from `main` at `d4528a3457f988a83439e22610b58720d340a156` (26 December
2026), adopted by the operator on 26 December 2026, and frozen when `1.0.0-rc.1` is cut.
Updated the same day for `SHELL-NAV-001` (beta.19): Sourcing pages under Collection, and
"You and this app".
[Version 1](page-inventory-v1.md) is kept untouched as history.

This inventory will be compared again at `1.0.0-rc.1`, when the offline pages (beta.19 and
beta.20) exist.

## Sources

The inventory is derived from the frontend router and navigation definitions:

- `workspaces` and `settingsGroups` in `frontend/src/shell/navigation.ts`: every navigation
  destination, workspace overview, settings group and subdestination.
- `geographyViews` and `geographyRoute()` in `frontend/src/geography/routes.ts`: the Geography
  sub-views and legacy map aliases.
- `currentRoute()` in `frontend/src/App.tsx`: every record, detail, creation, task and system
  route, plus non-routed shell surfaces rendered by `App.tsx` and `WorkbenchShell.tsx`.

## Freezing for a release candidate

1. At the candidate commit, compare the sources above with this page.
2. Any destination, subdestination, record route, task route or non-routed surface added, removed
   or renamed is recorded as a new version of this page in the same change that records the gate.
   Nothing is dropped silently.
3. The G-UX record names the inventory version and the candidate commit. That pair is the frozen
   inventory for the candidate.

## Navigation destinations

| Workspace | Destination | Route | Subdestinations / in-page views |
| --- | --- | --- | --- |
| Today | Today | `#/dashboard` | — |
| Collection | Overview | `#/collection` | — |
| Collection | Seeds | `#/seeds` | — |
| Collection | Sowings | `#/sowings` | — |
| Collection | Cuttings | `#/cuttings` | In-page filter: Rooting attempts `#/cuttings?record_type=attempts` (default: Material lots) |
| Collection | Plants | `#/plants` | In-page type filter: Plant groups `#/plants?type=group` |
| Collection | Harvests | `#/harvests` | Peer tab: Stored material `#/harvests?tab=stored-material` |
| Collection | Locations | `#/locations` | — |
| Collection | Print labels | `#/labels` | QR destination dialog trigger `#/labels?qr=edit` (compatible redirect from `#/settings?tab=general`) |
| Collection | Suppliers | `#/suppliers` | — |
| Collection | Orders | `#/orders` | — |
| Collection | Acquisitions | `#/acquisitions` | — |
| Collection | Spending | `#/sourcing` | Sourcing overview until 26 December 2026; same address |
| Activity | Overview | `#/activity` | — |
| Activity | Journal | `#/events` | Legacy alias `#/history` renders Journal |
| Activity | Schedule | `#/schedule` | Menu subdestination: Calendar `#/schedule?view=calendar` |
| Explore | Overview | `#/explore` | — |
| Explore | Botanical identities | `#/identities` | — |
| Explore | Taxonomy | `#/taxonomy` | — |
| Explore | Enrichment | `#/enrichment` | — |
| Explore | Lineage | `#/lineage` | — |
| Explore | Media | `#/media` | — |
| Explore | Geography | `#/geography` | Overview `#/geography/overview`; in-page views: Collection origins `#/map` (`#/geography/origins`), Species distribution `#/species-distribution` (`#/geography/species-distribution`), Native ranges `#/native-ranges` (`#/geography/native-ranges`), Places `#/geography/places`, Provenance sites `#/geography/sites` |
| Settings | You and this app | `#/you` | Opened by the person button of the phone header, not listed in a menu |
| Settings | Overview | `#/settings-overview` | Six grouped sections below |
| Settings (Account) | Account | `#/account` | Hidden in public read-only demo |
| Settings (Appearance) | Appearance | `#/settings` | — |
| Settings (Data and media) | Photo storage | `#/media-settings` | Hidden in public read-only demo |
| Settings (Data and media) | Recording defaults | `#/recording-defaults` | Hidden in public read-only demo |
| Settings (Printing and labels) | QR destination | `#/label-settings` | Hidden in public read-only demo |
| Settings (Import and export) | Import / Export | `#/import-export` | Hidden in public read-only demo |
| Settings (Sources and help) | Data sources | `#/data-sources` | — |
| Settings (Sources and help) | Help | `#/help` | Includes **Start guided tour** |
| Settings (Sources and help) | About | `#/about` | — |

That is 34 navigation destinations (including 4 workspace overviews) across 5 workspaces, 1 menu
subdestination (`Calendar`), and 5 Geography in-page views (3 listed in `navigation.ts` `pages`
plus `Places` and `Provenance sites`).

## Record and detail routes

| Record | Route | Notes |
| --- | --- | --- |
| Seed lot | `#/seeds/<id>` | Also `/edit` or `?action=edit` |
| Sowing | `#/sowings/<id>` | Germination and lineage tabs; `/edit` |
| Plant | `#/plants/<id>` | Overview, Journal, Measurements, Phenology, Photos, Lineage; `/edit` |
| Plant group | `#/plant-groups/<id>` | `/edit` |
| Cutting material lot | `#/cuttings/lots/<id>` | `/edit` |
| Rooting attempt | `#/cuttings/attempts/<id>` | `/edit` |
| Harvest | `#/harvests/<id>` | Stored material and seed conversion; `/edit` |
| Location | `#/locations/<id>` | `/edit` |
| Botanical identity | `#/identities/<id>` | Overview, About, Reference, Media, Maps, Lineage/History/Edit tabs |
| Media asset | `#/media/<id>` | `/edit` |
| Provenance site | `#/geography/<id>` | Opens Geography `sites` view for `<id>` |
| Supplier | `#/suppliers/<id>` | `/edit` |
| Order | `#/orders/<id>` | `/edit` |
| Material ancestry | `#/lineage/<kind>/<id>` | `seed_lot`, `sowing`, `plant`, `plant_group`, `vegetative_lot`, `propagation_attempt` |
| Identity lineage | `#/lineage/identity/<id>` | Recorded lineage across one botanical identity |
| Label composer for one record | `#/labels?kind=<kind>&record=<id>` | — |

## Creation, task and system routes

- **Unified Record hub:** `#/record` (and `#/record?flow=<flow>`), `#/quick-add`
- **Field capture (mobile and desktop):** `#/field-capture` (with `?camera=1`, `?draft=<id>`,
  `?outbox=<id>`), `#/field-capture/drafts`, `#/field-capture/outbox`
- **Explore task route:** `#/reference-catalog`
- **Propagation wizards:** `#/sowings?action=start`, `#/plants?action=from-sowing`,
  `#/plants?action=extract`
- **Entity creation routes:** `#/seeds?action=create`, `#/sowings?action=create`,
  `#/plants?action=create&kind=plant`, `#/plants?action=create&kind=group`, `#/cuttings/new`,
  `#/harvests?action=create`, `#/identities?action=create`, `#/suppliers?action=create`,
  `#/orders?action=create`, `#/locations?action=create`, `#/geography?action=create`
- **System and fallback pages:** Not-found page (any unrecognized hash, `PageNotFound`), Demo
  read-only page (`DemoReadOnlyPage`, when opening write routes in read-only demo mode)

## Shell and non-routed surfaces

G-UX must evaluate these surfaces even though they do not own a standalone route:

- **Sign-in and re-authentication:** `LoginForm` and the session-expired sign-in dialog over an
  open form.
- **Navigation chrome:** Command palette (`Ctrl+K` / `⌘K`), `+ Record` button and mobile record
  sheet, phone bottom bar (`Today`, `Collection`, `Record`, `Activity`, `Explore`) and the person button
  of the phone header, collapsible side panel (closed by default on Today and on tablets, persisted
  elsewhere).
- **Guided tour:** `GuidedTour` (first sign-in journey and public demo journey), spotlight ring,
  progress indicator, Back / Next / Skip controls, Escape dismissal and focus return.
- **Map style control:** Plain / Relief / Satellite basemap selector on Geography maps.
- **Label QR dialog:** On-screen QR code dialog reachable from Seed lot, Plant, Plant group and
  Stored material detail pages (`LABEL-002`).
- **What's new:** `WhatsNewLayer` release-notes dialog and deferral against the guided tour.
- **Online enrichment prompt:** `OnlineEnrichmentPromptLayer` one-time owner prompt.
- **Offline reading and mobile gestures:** `OfflineNotice` / `OfflineReading` age notice when
  showing cached copies, pull-to-refresh and row swipe actions on phones.
- **Dialogs:** `TaskDialog`, `ConfirmDialog`, cascade deletion preview dialog, and their focus
  trapping and return.

## Changes from version 1

| Change | Item | Details |
| --- | --- | --- |
| Added | Workspace overviews (`#/collection`, `#/activity`, `#/explore`, `#/sourcing`, `#/settings-overview`) | Five workspace home pages added to the rail and side panel |
| Added | Explore → Enrichment (`#/enrichment`) | Cross-identity enrichment status, bulk run and To review tab (`ENRICHMENT-007`) |
| Added | Sourcing → Acquisitions (`#/acquisitions`) | Acquisitions directory under Sourcing |
| Added | Settings → Account (`#/account`) | Password change, personal access tokens and device sessions (`ENG-01`, `API-001`, `MOBILE-001`) |
| Added | Settings → Photo storage (`#/media-settings`) | Photo storage and derivative settings (`MEDIA-SETTINGS-001`) |
| Added | Settings → Recording defaults (`#/recording-defaults`) | Recording defaults page |
| Added | Settings → QR destination (`#/label-settings`) | Dedicated QR destination setting (`SETTINGS-UX-001`) |
| Added | Settings → About (`#/about`) | Version and build information page (`ABOUT-001`) |
| Added | Geography views `#/geography/overview`, `#/geography/places`, `#/geography/sites`, `#/geography/origins`, `#/geography/species-distribution`, `#/geography/native-ranges` | Canonical Geography subroutes alongside `#/map`, `#/species-distribution`, `#/native-ranges` |
| Added | Task and creation routes `#/record`, `#/quick-add`, `#/field-capture`, `#/field-capture/drafts`, `#/field-capture/outbox`, `#/reference-catalog`, `#/orders?action=create` | Unified `+ Record` flow (`ENTRY-FLOW-001`), field capture & outbox (`FIELD-CAPTURE-001`, `FIELD-OUTBOX-001`), reference catalog, order creation |
| Added | System fallback pages `PageNotFound` and `DemoReadOnlyPage` | Unrecognized hashes (`SHELL-A11Y-001`) and read-only demo write guards (`DEMO-001`) |
| Added | Non-routed surfaces: Guided tour, Map style control, Label QR dialog, What's new, Online enrichment prompt, Offline reading notice, mobile pull-to-refresh & swipe actions | Delivered between beta.7 and beta.18; evaluated by G-UX |
| Added | Botanical identity About tab | Online enrichment content and attribution tab on `#/identities/<id>` |
| Added | Cuttings filter `#/cuttings?record_type=attempts` | Explicit Rooting attempts surface filter on `#/cuttings` |
| Moved & renamed | Settings → Labels (`#/labels`) → Collection → Print labels (`#/labels`) | Moved out of Settings into Collection (`SETTINGS-UX-001`); `#/settings?tab=general` redirects to `#/labels?qr=edit` |
| Renamed | Settings → Theme (`#/settings`) → Settings → Appearance (`#/settings`) | Renamed in `SETTINGS-UX-001`; route `#/settings` unchanged |
| Removed / merged | Activity → History (`#/history`) | Merged into Activity → Journal (`#/events`); `#/history` remains as a compatible alias rendering Journal |
| Removed / replaced | Create menu (`createActions`) | Replaced by the unified `+ Record` flow (`#/record`) (`ENTRY-FLOW-001`) |
| Demoted from menu | Plant groups (`#/plants?type=group`), Stored material (`#/harvests?tab=stored-material`) | Still evaluated as in-page filter / peer tab on `#/plants` and `#/harvests`, no longer separate side-panel subdestinations |

## What is evaluated for each entry

- Viewports 390×844, 1024×844 and 1440×844, as in the [UI contract](../develop/ui-contract.md).
- One light and one dark appearance of each shipped theme for contrast; one light and one dark
  appearance for the other checks.
- States: populated, and empty where the page has a list.
- The five G-UX criteria: no horizontal page scroll; keyboard operation with visible focus;
  dialog focus trapping and return; 4.5:1 text contrast; use at 200 % zoom.

A page that cannot show a state, such as an empty state for a detail route, is recorded as not
applicable with the reason.
