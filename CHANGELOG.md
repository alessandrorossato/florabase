# Changelog

Notable changes to Florabase, newest first. Versions follow the
[versioning policy](docs/operate/versioning.md). The engineering record of every increment is
[docs/progress.md](docs/progress.md); this file lists what an operator of an installation needs
to know.

## Unreleased

## v0.1.0-beta.20 — 2026-12-29

Prerelease of the private beta series: changes since `v0.1.0-beta.19`. This is the last beta before the migration
squash; later releases will require `v0.1.0-beta.20` first. The database is upgraded by itself on the first start
(Alembic `20261226_0068` → `20261227_0070`: `20261227_0069_taxon_articles` and `20261227_0070_schedule_routines`).
PostgreSQL stays at 19.0, with packaging revision `19.0-alpine3.25-florabase.4`. `compose.yaml` works unchanged
(still `:latest` tags); take it from the `v0.1.0-beta.20` tag, not from `main`.

**Upgrading from `v0.1.0-beta.19`:** take a [paired backup](docs/operate/installation.md#paired-backup) and copy
it off the host. Then run an update (pull and redeploy) in your Compose manager, for all three images together.
No new settings are required. To go back to beta.19, restore that backup: beta.19 does not open the upgraded
database. Android: update the app from the GitHub Release (Obtainium with prereleases included), and **update
the server first**: with an older server the new app hides what that server cannot do.

**Upgrading from `v0.1.0-beta.18` or `v0.1.0-beta.17`:** you can go straight to this version. From `v0.1.0-beta.17`,
the first start also [converts the database to PostgreSQL 19](docs/operate/installation.md#postgresql-18-to-19-automatic-conversion):
check the free space described there and do not interrupt it. **From `v0.1.0-beta.15` or `v0.1.0-beta.16`**, install
`v0.1.0-beta.17` first. **From an older version**, install each release in turn up to `v0.1.0-beta.17`: a release
refuses a database it does not know and leaves it unchanged.

### Added

- **Pages to read about orders, families and genera.** Every order, family and genus of your species with a confirmed
  WFO link has a page with its place in the classification, a Wikipedia article by topic and what you grow from it.
  Articles arrive on their own after those of the species, or with **Get the article from Wikipedia**, and pages you
  opened can be read offline. In the Android app these pages need a server with this release.
- **How the levels work.** A page in the Taxonomy menu explains order, family, genus, species and cultivar with a plant
  of yours.
- **Activities that repeat.** Plan water, food, pruning or a check every few days, weeks, months or years, counted from
  the day you did it or from the plan, all year or only in some months. Marking one done plans the next.
- **Routines page.** Everything that repeats, by activity or by place, with its rhythm, the last time and the next date.
  Pause, resume, change or stop it there. In the Android app routines need a server with this release.
- **Prune and Treat** are new kinds of activity. Water, Fertilize, Prune and Treat can write to the Journal when you
  mark them done, also for every current plant and group of a location. Settings → Recording defaults turns this off.
- **Move, sow and count without a connection.** In the Android app, moves, new sowings and germination counts now wait
  on the phone and are sent once when Florabase reconnects. A waiting move shows the new place, and a waiting sowing or
  count can be corrected. If something changed meanwhile, for example a plant was moved elsewhere or that day already
  has a count, you decide under **Waiting to send**. The quantity left in a seed lot is not changed by a sowing
  recorded this way. This needs a server with this release.

### Changed

- **Acquisitions show what arrived together.** See the plants, seed lots and cuttings in each delivery and
  where they came from. You can create an acquisition while editing a record and keep your draft.
- **Gallery photos fill the frame.** Cuttings can show the species photo, and orders have smaller cards.
  On phones the Florabase mark appears beside the page title.
- **Kew can supply a native range while World Flora Online is undecided.** When all exact matches at World
  Flora Online are unplaced, Florabase can use a single matching name accepted by Kew. It keeps ranges
  you entered yourself. Use Refresh or Recheck to pick up a later decision by World Flora Online.
- **Today fits one screen (`TODAY-FIT-001`):** on desktop viewports (`>= 75rem` wide and `>= 40rem` high), **Today** now fills one screen without page or panel scrolling, with a full-width five-count strip (**Plants**, **Plant groups**, **Seed lots**, **Sowings**, **Species**) above three columns (**Next work**, **Recent activity**, and **Record** above **To review**). Rows that do not fit whole are omitted, **Record** shows 6 choices (4 or 2 when vertical space is tight) ordered by recent usage, **To review** shows only non-zero links, and empty or brand-new collections show guided next steps. Narrow or short viewports, phones, and active search results continue to scroll normally.
- **You can skip releases when you update.** An installation from `v0.1.0-beta.17` or later goes straight to this
  release. Florabase still writes and checks a backup of the database before changing it, and undoes everything
  if a step fails. If the database is too old, the log names the release to go through first.
- **Shorter side panel and Account in the rail (`SHELL-NAV-002`):** on computers and tablets, workspace **Overview** pages (Collection, Activity, Explore, Settings) and **Account** (`#/you`) no longer repeat links in a side panel; inner pages keep a narrower, shorter side panel with Search, the workspace name and a **Hide panel** icon button, and section links, with **Show panel** in the rail whenever hidden. **Account** sits in the rail just above **Settings** and opens **You and this app** for the signed-in name, light/dark **Appearance**, and **Sign out**.
- **The Journal is easier to use.** The same care given to several plants on one day is one row, such as "Watered 4
  plants", that opens into its entries. A menu on every entry edits it, plans a follow-up, opens its record or
  deletes it, and one action undoes a whole bulk care. Diary and Everything can be limited to dates, and a line at
  the top records a note, care or a photo at once. In the Android app the dates need a server with this release.
- **The Schedule is quicker.** Mark an activity done with one tap, then undo it or change its details. Postpone one to
  tomorrow, in three days or next week, postpone all the late ones together, or skip one time of a routine. The week
  and the month also show the dates to expect.
- **Easier maps on a species page.** On the **Maps** tab the mouse wheel and a trackpad pinch zoom all three maps, and on a
  computer the tab fits the window. Native and introduced countries are in one list beside the map, which stays
  available when the map boundaries cannot load.

### Fixed

- Activities marked done without a connection keep the day you did them, not the day the phone synchronised.

## v0.1.0-beta.19 — 2026-12-27

Prerelease of the private beta series: changes since `v0.1.0-beta.18`. The database is upgraded by itself on the
first start (Alembic `20261224_0066` → `20261226_0068`: `20261226_0067_offline_actions` and
`20261226_0068_media_hidden_from_gallery`). PostgreSQL stays at 19.0, with the new packaging revision
`19.0-alpine3.25-florabase.3`. `compose.yaml` works unchanged (still `:latest` tags); only its opening comment
names ARM. Take it from the `v0.1.0-beta.19` tag, not from `main`.

**Upgrading from `v0.1.0-beta.18`:** take a [paired backup](docs/operate/installation.md#paired-backup) and copy
it off the host. Then run an update (pull and redeploy) in your Compose manager, for all three images together.
No new settings are required. To go back to beta.18, restore that backup: beta.18 does not open the upgraded
database. Android: update the app from the GitHub Release (Obtainium with prereleases included), and **update
the server first**: with an older server the new app hides what that server cannot do.

**Upgrading from `v0.1.0-beta.17`:** you can go straight to this version. The first start also
[converts the database to PostgreSQL 19](docs/operate/installation.md#postgresql-18-to-19-automatic-conversion):
check the free space described there and do not interrupt it. **From `v0.1.0-beta.15`
or `v0.1.0-beta.16`**, install `v0.1.0-beta.17` first. **From an older version**, install each release in turn up
to `v0.1.0-beta.17`: a release refuses a database it does not know and leaves it unchanged.

### Added

- **ARM computers (`MULTIARCH-002`):** the images now also run on 64-bit ARM, such as a Raspberry Pi 4 or 5 with
  a 64-bit system and at least 4 GB of memory. The `compose.yaml` and the steps are the same. ARM is new:
  tested with every release, not yet proven on a real installation. Existing installations change nothing.
- **Your collection without a connection (`OFFLINE-PACK-001`, `OFFLINE-ACTIONS-001`):** the Android app now
  keeps your whole collection on the phone, with small photos, and updates it by itself. Without a
  connection you can open any plant, write journal entries, log care for plants or a whole place, and
  complete activities; everything is sent once when Florabase reconnects. An open browser tab also keeps
  these entries until the connection returns. **You and this app → Offline
  copy** shows its age and switches it off. The copy is not encrypted: keep a screen lock on the phone. The
  database is upgraded (migration `0067`).
- **Kew WCVP synonyms and introduced countries (`ENRICHMENT-011`):** identities linked to Kew WCVP
  now show Kew's read-only synonyms under **Synonyms & former names** (species names first,
  collapsed with **Show all**) and can be found by searching for any Kew synonym in global search,
  the Identities directory, or Enrichment. The identity's native-range section and map also show a
  separate **Introduced in** list and a patterned second colour on the map (with **Explore →
  Geography** kept native-only). Everything runs locally from the installed WCVP index; identities
  already linked to the installed Kew release pick up the new data at the next WCVP refresh
  (**Refresh all sources**); links confirmed on an older Kew release need to be confirmed again.

- **About fills itself (`ENRICHMENT-002`):** with online enrichment on, Florabase now gets the Wikipedia
  articles of the species you already have, without you opening each one, and looks for a newer version
  every 90 days. It asks for one species at a time and at most 50 a day, and waits when Wikipedia asks it
  to. A species needs a World Flora Online or GBIF link; one never looked up online also gets missing
  common names. Your notes and descriptions stay as they are, and a picked article stays your
  choice: only its newer versions arrive. If you do not want it,
  switch off **Wikipedia** in **Settings → Data sources → Automatic sources**.

- **Photos you do not want in the gallery (`MEDIA-HIDE-001`):** open a photo in **Explore → Media** and
  choose **Hide from gallery**. Nothing is deleted: the photo stays on its items and covers. The
  **Gallery** filter lists the hidden photos, where **Show in gallery** brings one back. Images added on
  a supplier's page, mostly logos, now start hidden. The upgrade (`20261226_0068`) also hides the ones you
  already have, unless they are on another item or are a cover.

### Changed

- **Every screen without the More list (`SHELL-NAV-001`):** the phone bar is now **Today**, **Collection**,
  **Record**, **Activity** and **Explore**. **Suppliers**, **Orders**, **Acquisitions** and **Spending** are
  in **Collection**, and the **Sourcing** area is gone on every screen. The person button at the top right opens connection, light or dark, settings, help and
  sign out. On tablets the side panel starts closed.
- **About arranges French, German and Spanish articles too (`ENRICHMENT-012`):** sections of Wikipedia
  articles in these languages are now sorted by topic, as in English and Italian, and lists of links are
  left out. The line "Not medical or food advice" now also appears on their medicinal, food and poison
  sections. Saved articles improve without a new download.

### Fixed

- **CSV export and import round-trip:** text starting with `=`, `+`, `-`, or `@` (such as phone
  numbers like `+39 ...`) is still protected with a leading apostrophe for spreadsheet safety on
  export, and importing through either per-type CSV or the spreadsheet wizard now reverses that
  protection once on text and label-reference columns so exported text comes back unchanged
  (including values that already begin with an apostrophe before one of those signs, while ordinary
  leading apostrophes like `'Borlotto'` stay untouched). The CSV format guide now documents all
  eight kinds, `shipping_cost`, `IMPORT-003` columns, and all six Location usage scopes.
- **A cover link that does not work no longer leaves a dead photo:** when the image at the address cannot be
  downloaded, the form says why, stays open to correct it, and saves nothing in Media. The previous cover
  stays in place.
- **Native ranges when Kew lists a name more than once:** Florabase now links the one accepted name by itself
  when it is the plant already linked in World Flora Online, and fills the native range. For plants already
  waiting under **Needs attention**, use **Refresh all sources**. When you still have to choose, **Choose the
  Kew name** opens the search with the plant's name filled in and the results ready. A result that is not an
  accepted name can now be chosen: it links the accepted name Kew gives. Hybrids are found without typing the
  × sign, and confirming a name shows its places at once.
- **Add all in Areas to place:** each area with several countries has an **Add all** button, and one more button
  adds the countries of every area at once.
- **Buttons on phones:** the light or dark choice uses icons and no longer wraps, **Field capture** links
  look like buttons again, and small touch targets are larger.
- **Today no longer goes blank after an update:** on a device where What's New, the guided tour and the
  question about online sources were all still due, the three kept replacing each other and the app stopped.
  They now follow one another.
- **Many requests at once no longer block the server:** when about 50 or more requests arrived together, such
  as from several open pages, the server could stop answering for 30 seconds and show errors. They now wait
  their turn.
- **Stable API description (`/api/v1/openapi-public.json`):** removed the browser-only
  `X-CSRF-Token` header parameter from the 7 stable write operations in the public slice (tokens do
  not need CSRF headers; the running API is unchanged), gave `ImportApplyEnvelope` a named schema,
  and declared `text/csv` as an accepted request body for `applyCsvImport`.
- **Manual paired backup check in the installation guide:** the copy-paste paired backup block in
  [docs/operate/installation.md](docs/operate/installation.md#paired-backup) now verifies the dump
  (`pg_restore --list`) and media archive (`attachment_artifacts.py validate-archive`) before
  writing `SHA256SUMS`, stopping with a clear message if a check fails. The stack is started
  again in both cases.

## v0.1.0-beta.18 — 2026-12-26

Prerelease of the private beta series: changes since `v0.1.0-beta.17`. **The database server moves from
PostgreSQL 18.7 to 19.0** (`19.0-alpine3.25-florabase.1`) and converts your data by itself on the first
start. There is no Alembic migration (the schema stays at `20261224_0066`), and `compose.yaml` is unchanged
(still `:latest` tags). Take `compose.yaml` from the `v0.1.0-beta.18` tag, not from `main`.

**Upgrading from `v0.1.0-beta.17`:** take a [paired backup](docs/operate/installation.md#paired-backup) and
copy it off the host, and check that the disk has free space for about twice the size of
`data/postgres/18/docker` (the conversion refuses to start below 1.5 times). Then run an update (pull and
redeploy) in your Compose manager, for all three images together. The first start takes longer than usual: do
not interrupt it, and follow the `db` log, which shows steps 1 to 9. The old database folder stays untouched
in `data/postgres/18`, and a verified dump is kept in `data/postgres/upgrade-18-to-19`. Settings you changed
by hand in PostgreSQL (`postgresql.conf`, `pg_hba.conf`, extra databases or roles) are named in the log and
not copied. No new Florabase settings are required. See
[the conversion, and how to go back](docs/operate/installation.md#postgresql-18-to-19-automatic-conversion).
Android: update the app from the GitHub Release (Obtainium with prereleases included), and **update the
server first**.

**Upgrading from an older version:** install `v0.1.0-beta.17` first, then this version. The conversion
refuses older databases and leaves them as they are.

### Added

- **Guided tour for first sign-in and the public demo (`TOUR-001`):** new self-hosted installations
  show a short 11-step guided tour on first sign-in that highlights **Record** and the workspace
  navigation, introduces an example section, enrichment, sourcing, the schedule, printed labels and
  import / export, and finishes with links to add your first species or import a spreadsheet. The online
  enrichment question now comes after the tour. The public demo now follows a real fig across its species
  page, plant journal, lineage and species distribution map, with the plants gallery, an enriched
  article, a sowing, all photos, the Journal, the schedule, orders and acquisitions along the way. Both
  journeys can be started again anytime from **Settings → Help**.
- **The article in all your languages (`ENRICHMENT-010`):** choose up to 10 **Languages** by name in
  **Settings → Data sources**. Online enrichment then saves the Wikipedia article in each of them,
  when there is one, and **About** shows a button for each language, which also works offline. For
  identities you already have, use **Refresh all sources**, or open **About** and choose the
  language. Removing a language hides its articles without deleting them; an article you picked
  yourself stays.
- **Map background styles (`MAPS-STYLES-001`):** choose between **Plain** (offline), **Relief**
  (default, offline), and optional regional **Satellite** imagery from NASA GIBS on Collection
  origins, Species distribution, Native ranges, and Provenance sites. Every other map follows the
  same on-device choice without rebuilding the map. Set `mapSatelliteEnabled: false` in
  `runtime-config.js` (or `FLORABASE_MAP_SATELLITE_ENABLED=false` for the Android app) to remove
  the Satellite option.

### Changed

- **Clearer Overdue and Today in Schedule:** each section is now a card with its own heading, amber for
  Overdue and the palette's main colour (green by default) for Today, without the heavy coloured lines.
  Each activity says once how late or how soon it is, beside its date.
- **Each action has its own icon:** the Journal of identities, plants and plant groups, the Almanac and
  Schedule now show an icon for the kind of action beside its name, the same one everywhere. Planned
  and cancelled work has a dashed outline. On the Journal page, fruiting, death, loss, discarded,
  extraction and reintegration no longer share an icon with another action.
- **Species distribution draws smooth areas from finer GBIF data (`MAPS-DISTRIBUTION-003`):**
  refreshing a species from GBIF now fetches zoom-4 tiles into a ~28 km regional grid (filling the
  regular gaps that appeared across Europe and northern latitudes) and draws the five density
  classes as smooth semi-transparent areas with country names above them. Previously saved grids
  still open as smooth areas and show the owner a quiet hint when finer data can be fetched.
- **PostgreSQL 19.0 with automatic conversion (`POSTGRES-19-001`):** see the upgrade steps above.

## v0.1.0-beta.17 — 2026-12-25

Prerelease of the private beta series: changes since `v0.1.0-beta.16`. Three database migrations
(Alembic `20261220_0063` → `20261224_0066`: `20261224_0064_species_articles`,
`20261224_0065_species_article_choice` and `20261224_0066_gbif_link_name`), applied automatically on
start. They do not change what you wrote. PostgreSQL stays at `18.7-alpine3.24-florabase.10`, and
`compose.yaml` is unchanged (still `:latest` tags). Take `compose.yaml` from the `v0.1.0-beta.17` tag,
not from `main`.

**Upgrading from `v0.1.0-beta.16`:** take a [paired backup](docs/operate/installation.md#paired-backup)
first, then run an update (pull and redeploy) in your Compose manager; it pulls the new `:latest`
images. Because the Alembic revision changes, the first start writes and verifies an automatic
pre-upgrade dump of the database, then applies the three migrations. Returning to beta.16 means
restoring the backup taken before the update. Your existing `compose.yaml` and data folders keep
working unchanged, and no new settings are required. Android: update the app from the GitHub Release
(Obtainium with prereleases included), and **update the server first**.

### Added

- **Read about a species (`ENRICHMENT-009`):** a botanical identity has a new **About** tab with the
  Wikipedia article of the species, arranged by topic: history and name, uses, particular features,
  description, cultivation, distribution and classification. The article is saved on your server, so
  the app can show it offline. The tab always names the article, its authors, the licence and the
  version, and looks for a newer one only when you ask. **My notes** holds your own text, which no
  update touches. It works when online enrichment is on; for identities you already have, open
  **About** and press **Get the article**, or use **Refresh all sources**.
- **Your choice of article and language:** when the article is poor or wrong, **Use a different
  article** takes a title or a Wikipedia address, and updates keep to it. **Read in …** opens the
  article in another of your languages.
- **Where a species belongs:** the same tab explains its order, family and genus in a sentence or two
  each, from Wikipedia. It needs a World Flora Online link; for identities you already have, use
  **Refresh all sources** once.

### Changed

- **Provenance sites looks and works like the maps:** key numbers, a larger map and the list beside it.
  A number narrows the list and the map, for example to the sites **Without coordinates**. A chosen
  site opens beside the map instead of under it. On a phone, tapping a point opens its site.
- **Clicking outside a form window:** every form window now closes on a click outside it. If you
  changed something it asks first, and it never closes while saving. Pot on, new identity,
  germination, plant transfer, re-identify, photo and media details, provenance site and saved views
  did not close before; crosses, Move, acquisitions, bulk care, linking media and the phone's shared
  and scanned photos closed without asking. Selecting text and releasing outside no longer closes one.
- **Spreadsheet import reads semicolon CSV files**, as Excel writes them in Italy and other
  countries. In such a file `2,5` is read as 2.5, and a quantity such as `1.000` is reported as
  unclear, with the ways to write it, instead of being guessed. Save the file as CSV UTF-8. The
  advanced per-type CSV import still uses commas.
- **Recheck all** in Taxonomy counts records you excluded from WFO on their own, no longer as
  “Already resolved”.
- **The three Geography maps share one background and one choice of species:** Native ranges now has the
  relief, coasts, borders and country names of Collection origins and Species distribution, and can be
  moved and zoomed. The species you choose, the place and the zoom stay when you switch map. The species
  is shown under the switch; press it to clear it (this replaces **Clear selection** above the Native
  ranges map). The mouse wheel zooms all three; on an identity's own page it still scrolls. Collection
  origins can now show only the chosen species, and a saved view keeps it.
- **Native ranges draws 244 of the 250 territories** (176 before), with boundaries that follow the map
  background. Six very small territories are still listed without a shape.

### Fixed

- **Enrichment shows the state of every source again** when the list has a very long name without spaces:
  the name now goes onto more lines instead of pushing the sources off the screen.
- **Native ranges on a phone or a narrow window:** the controls above the map wrap onto more lines
  when there is no room for them.
- **Maps no longer turn almost black when you zoom in** with the dark theme: the land keeps the color it
  has from further away. Country names are easier to read on every map, and the colors of Species
  distribution stand out more from the land.
- After deleting a plant, group, sowing, seed lot or cuttings lot, the page you return to now says
  what was deleted.
- A record whose label has no letters or digits, such as `***`, can be deleted together with its
  dependent records: type the label exactly as it is.
- **Wikidata finds species again without a World Flora Online link:** GBIF changed the form of its
  keys, so Wikidata, Wikipedia and photo suggestions reported "not found" for new GBIF links. A busy
  Wikidata search is no longer reported as "not found" either. Use **Refresh all sources** on the
  affected identities.
- **A renamed identity no longer keeps the old species' data sources:** Wikidata, Wikipedia and photo
  suggestions used the World Flora Online or GBIF link of the old name. They now say that the link
  is for another name, and work again once World Flora Online or GBIF is linked to the present one.
- **A renamed identity no longer shows the old species' GBIF map:** the link to GBIF now remembers the
  name it was confirmed for. After a rename the page says so, hides the old map, and lets you replace
  the link or keep it. With online enrichment on, a certain match for the new name replaces it by
  itself. Correcting a name to its accepted form keeps the link. Links you already have get the name
  the identity had when you confirmed them, so some may ask for a review after the
  update. A very old rename, from before Florabase kept the history of names, cannot be recognised,
  and neither can a link that came from a merged duplicate.
- **Record, Add species links the World Flora Online name you pick:** before, it always warned that the
  link could not be confirmed. Species with one certain match were linked all the same, and others
  stayed without a link. For those, press **Recheck all** in **Settings → Data sources**: it proposes
  the certain matches and lists the rest for you to choose. If you picked one of several names spelled
  alike, also check the link on the species page: Florabase may have linked the accepted name instead
  of the one you picked, and Recheck does not list that.
- On a slow connection, keyboard focus no longer jumps to the page title when you have already moved
  on to another control.

## v0.1.0-beta.16 — 2026-12-24

Prerelease of the private beta series: changes since `v0.1.0-beta.15`. No database migration
(Alembic stays at `20261220_0063`). PostgreSQL moves from 18.6 to 18.7
(`18.7-alpine3.24-florabase.10`), and `compose.yaml` is unchanged (still `:latest` tags). Take
`compose.yaml` from the `v0.1.0-beta.16` tag, not from `main`.

**Upgrading from `v0.1.0-beta.15`:** take a [paired backup](docs/operate/installation.md#paired-backup)
first. Without a migration Florabase does **not** write its automatic pre-upgrade dump, so that
backup is your only way back. Then run an update (pull and redeploy) in your Compose manager; it
pulls the new `:latest` `backend`, `frontend` and `postgres` images. Your existing `compose.yaml` and
data folders keep working unchanged, and no new settings are required. Android: update the app from
the GitHub Release (Obtainium with prereleases included), and **update the server first**.

### Added

- **Find material by common name:** the pickers in **+ Record**, crosses, harvests, cuttings,
  sowings, new plants, acquisitions and Schedule also search every common name of the botanical
  identity, in any language. The **+ Record** search ignores accents and shows the common name in
  each row.
- **Provenance site on a map (`PROVENANCE-MAP-001`):** tap the map to place the point, or use the
  device position. **Go to a town** finds more than 160,000 towns offline (GeoNames, CC BY 4.0); it
  adds about 4.4 MB to the backend image. Typed coordinates are under **Enter coordinates**. The
  detailed online map is offered only where online tiles are enabled.
- **Read your collection offline (`OFFLINE-READ-001`):** without a connection, Today, the lists and
  the pages already opened on the device stay readable, with a notice that says how old they are.
  Nothing can be changed until the server is back. The copies are now kept in IndexedDB, so the
  lists of a large collection fit; they are deleted at sign-out.
- **A more native phone app (`MOBILE-NATIVE-001`):** pull a page down to refresh it (Android app),
  pages slide in the direction you move, and swiping a row shows Log care, Move or Complete.

### Changed

- **Clearer spreadsheet import and Account page:** the first step of **Import a spreadsheet** shows
  which columns to prepare, with an Excel example to download; the CSV files by item type are under
  **Advanced**. On a computer, Account shows password, tokens and devices side by side.
- **One layout for the three maps:** Collection origins, Species distribution and
  Native ranges share the same page: key numbers, map, side panel, legend and full screen are in the
  same place. A three-part switch beside the title moves between them. The side panel now has only
  **Geography**; the maps open from its page and from search. Addresses and saved views do not change.
- **Small fixes to lists and record pages:** the List/Gallery switch and the search fields have the
  height of the buttons beside them, also in Acquisitions. **Something happened to my plants** shows
  the names again beside the checkboxes. The Lineage tab no longer draws labels over names after a
  visit to Explore. The cutting, stored material, new location and cover windows close with a click
  outside, and still ask first when something changed. In Taxonomy, genera such as *Lactuca* are
  back under their family instead of outside the tree.
- **One layout for the record Overview:** harvests, sowings, plants, seed lots, cuttings, locations and
  botanical identities show key numbers, facts and the right-hand column at the same place and in
  the same style, also on the phone. The Activity list follows the dates it shows, and a cutting lot
  with a label names its species in Details.
- **No stray photo label:** a plant or cutting with a picture in its header no longer shows the source of
  that picture as a strip at the bottom of the window.
- **Public demo shows only what works:** pages, record menus and the command palette of a read-only
  demo no longer offer actions that cannot be saved, such as New, Edit or Add photo. Addresses of
  forms open the page they belong to. Nothing changes in a normal installation.
- **Record uses the full width:** on a computer the side panel is hidden while you choose what to
  record, as on Today. Your choice to show or hide it on the other pages does not change.
- **Places (`GEOGRAPHY-004`):** a place shows the total of everything beneath it, each item counted
  once, next to its own count. Rows are more compact; codes moved to the place's details.
- **New acquisition (`ACQUISITION-002`):** the form starts from **Where did it come from?**, shows
  the collector fields only for wild material, and can link plants, seeds and cuttings at once.
- **Native ranges by country:** the areas of Kew WCVP are now placed on their country, and marked as
  a part when they cover only a piece of it, such as Brazil South. Areas that span several countries
  are listed for you to choose by hand. **Refresh all sources** completes the plants already linked,
  except where the range was edited by hand. A range you emptied is filled again unless you exclude
  WCVP for that identity.
- **Native areas across several countries:** **Review native range** opens the editor with the list of
  open areas. Add the right country with one press, or choose **Leave as it is** and undo it later.
  The Enrichment page follows at once.
- **Clearer Reference tab of a botanical identity:** first what needs attention and why, then what
  Florabase knows with the source of each fact, then what each source added. Links, manual search
  and exclusions are under **Advanced**.
- **Botanical identity Overview:** one way to add a synonym instead of two. Where the identity is
  used is shown when you delete it.
- **Photos and covers are always shown from Florabase:** Media, Photos and identity covers no longer
  load a picture from its original website. "Preview once" and the privacy tick for external covers
  are gone; the link stays as the source. A photo or cover that is still only a link shows a
  placeholder with **Save local copy**. Only the preview of a Wikimedia Commons suggestion, with
  online sources turned on, still comes from Wikimedia until you save it.
- **Public read-only demo hardening (`DEMO-003`):** in `FLORABASE_DEMO_READONLY=true` mode,
  full-archive and CSV exports, enrichment diagnostics, field-capture drafts, and raw attachment
  metadata return `403` (`demo_read_only`) while public photos and thumbnails remain readable;
  thumbnail reads avoid database row locks in demo mode; and the on-device read cache is disabled in
  demo mode so nightly demo resets never serve stale record IDs.
- **Journal and History are one page (`JOURNAL-TIMELINE-001`):** the Journal is now a timeline by day.
  **Diary** shows what you wrote down and **Everything** also shows what used to be in History:
  sowings, germination, harvests, moves and completed work. Your note is the main text of an entry,
  each type has its own icon, photos taken for an entry are larger, and the search also finds words
  in your notes and botanical names. Old History links and saved views still work. No migration.
- **Faster lists on large collections:** lists travel compressed (about 7 to 11 times smaller), which
  matters most away from home and in the Android app, and the seed list no longer waits for
  PostgreSQL to compile its query on every visit.
- **Taxonomy page:** the list and the tree now show the same groups, with full names and photos only
  on species. The details panel lists the identities you have in a group, and on a phone it opens as
  a sheet from the bottom. Recheck all, Browse catalogue and the source information are in the
  **More** menu.
- **Lighter seed, Sowings and Plants pages:** a seed lot reads only its own sowings, and Sowings and
  Plants read the full lists of seed lots and sowings only when you open a form that needs them.
- **API:** `GET /api/v1/sowings` accepts an optional `seed_lot_id`, a plant's `originating_sowing` also
  names its seed lot (`seed_lot_label`), and `limit` on the list endpoints answers faster.

### Fixed

- **Safer `make restore` (source installs only):** a backup that does not load no longer costs you the
  current data. Restore loads the backup beside the current database, copies the current data to
  `backups/before-restore-<timestamp>/` and puts everything back if a later step fails. It needs free
  space for that second copy
  ([guide](docs/operate/backup-restore.md#destructive-restore)). NAS installs are not affected. No
  migration.
- A saved photo no longer says "Not stored locally" while it is still loading: its thumbnail is shown
  until the full image arrives.
- **Android app:** it reconnects by itself when the network or the server comes back, and waiting
  field captures are sent at once; this needs the new install-time permission to see the network
  state. The status bar is readable in the light theme on Android 15 and later, and the bottom bar
  no longer takes room while the keyboard is open.
- **What's New** uses the full width of a phone.

### Security

- Dependencies: FastAPI 0.168.4, Starlette 1.11.2, Pydantic 2.14.4 with upstream security fixes, and
  python-multipart 0.0.37, which reads uploads more strictly.
- **PostgreSQL 18.7 (image `18.7-alpine3.24-florabase.10`):** the database server moves from 18.6 to
  18.7, which fixes 52 CVEs.

### Upgrade notes

- **PostgreSQL 18.7:** the update pulls the new image and uses the existing data folder as is, with
  no dump and restore. Florabase's indexes need no `REINDEX`. Only if you ever ran
  `REINDEX CONCURRENTLY` on the database yourself, or take incremental backups with `pg_basebackup`,
  follow the short steps in the [installation guide](docs/operate/installation.md#upgrade).

## v0.1.0-beta.15 — 2026-12-22

Prerelease of the private beta series: changes since `v0.1.0-beta.14`. Two database migrations
(Alembic `20261214_0061` → `20261220_0063`: `20261220_0062_allow_identity_delete_evidence_purge`
and `20261220_0063_order_shipping_cost`), applied automatically on start. PostgreSQL moves to
`18.6-alpine-florabase.9` (same PostgreSQL 18.6), and `compose.yaml` is unchanged (still `:latest`
tags). Take `compose.yaml` from the `v0.1.0-beta.15` tag, not from `main`.

**Upgrading from `v0.1.0-beta.14`:** take a paired backup first (this release applies 2 database
migrations), then run an update (pull and redeploy) in your Compose manager; it pulls the new
`:latest` `backend`, `frontend` and `postgres` images. Because the Alembic revision changes, the
first start writes and verifies an automatic pre-upgrade dump and applies the 2 migrations, both
quick. Your existing `compose.yaml` keeps working unchanged, and no new host folders, volume mounts
or settings are required; `FLORABASE_ONLINE_CONTACT` is optional. Android: the app now needs
Android 8.0 or later; update it from the GitHub Release (Obtainium with prereleases included), and
**update the server first**.

### Added

- **QR code on screen:** seed lots, plants, plant groups and stored material can show their label QR
  code in a dialog, to scan it with a phone without printing.
- **App and server compatibility:** from this version, the Android app and the server work together
  within one release series (betas, 1.x, 2.x) with the basic functions of the older one. The app now
  also says when the server is the older side, or when the two belong to different series
  ([policy](docs/operate/versioning.md#android-app-and-server)).
- **Where a botanical identity is used (`IDENTITY-USAGE-001`):** the identity Overview lists every
  record, photo and history entry that uses it. Delete now says exactly what blocks it, can remove the
  cover in the same step and offers to merge a duplicate instead. Data imported from enrichment
  sources no longer blocks deleting an unused identity and is removed with it. Migration
  `20261220_0062`.
- **Why a source is not linked (`ENRICHMENT-008`):** the Enrichment page and the identity Sources
  panel explain why each source has no link and offer the next step in place, such as retrying one
  source, opening Data sources or editing a name that cannot match. Sources run again on their own
  when a reference dataset becomes ready or the name changes. No migration.
- **Order shipping and spending (`ORDER-002`):** an order records its goods total and its shipping
  apart, and shows both with their sum; the amount recorded until now is the goods total. An order
  also lists its cuttings lots. Sourcing shows what you spent per currency, by supplier and by kind of
  supplier, with free and wild-collected material, for all time or one year. The new page
  **Settings → Recording defaults** holds the default currency of new orders and the accession number
  template, which moved there from Acquisitions. Only the owner can save the settings that apply to
  the whole server: `PUT /api/v1/application-settings` now refuses everyone else, for every field.
  Migration `20261220_0063`.
- **Your own contact for online sources (`ONLINE-CONTACT-001`):** Florabase now introduces itself to
  GBIF, Wikidata, Wikipedia and Wikimedia Commons with `https://florabase.eu`. You can add your own
  email or web address with the optional `FLORABASE_ONLINE_CONTACT`; it is then sent to those services
  ([guide](docs/operate/deployment.md#contact-for-online-sources)). No migration.

### Changed

- **A cleaner Today (`TODAY-PANEL-001`):** on a computer, Today opens without the side panel of
  sections. The panel comes back when you open another section from the menu. Sign out and the quick
  theme switch are in that panel, for example under Settings.
- **Steady pages while loading (`ASYNC-STATE-001`):** pages keep their shape while loading, keep
  the last data when a refresh fails, and stay visible until the next section is ready. One indicator
  shows whether you are offline or captures are waiting or sending.
- **Settings in groups (`SETTINGS-UX-001`):** Settings pages are grouped and each setting says
  where it applies. Theme is now Appearance, Media is Photo storage, and Print labels moved to
  Collection and + Record; Settings keeps only the QR destination.
- **One way to fill in forms (`FORM-VALIDATION-001`):** create and edit forms work the same
  everywhere: all sections on one page, each error next to its field with a summary, and one action
  bar that stays in reach on phones.
- **Natural relief on the maps (`MAPS-BASEMAP-001`):** Collection origins, provenance sites and
  Species distribution show mountains, seas, rivers, borders and country names, in light and dark.
  The background is part of Florabase (about 0.7 MB, loaded only when a map opens) and makes no
  request to other servers.
- **Consistent pages and record headers (`UI-FOUNDATIONS-001`):** every directory and every record
  page now uses one shared page header and one record frame, so titles, breadcrumbs, tabs and the
  Actions menu sit in the same place everywhere and the record header keeps its height when you
  switch tabs. Main actions are explicitly highlighted, other buttons are neutral, botanical names
  look the same on every page, and the styles follow a fixed cascade order. No migration.
- **Dependency refresh (Dependabot #293-#296 and #298):** the frontend build image moves to Node
  24.24.0 (a Node security release), mypy to 2.5.0, `actions/attest-build-provenance` to v4.2.2,
  the Android Gradle wrapper to 9.9.4 and the mobile TypeScript to 6.0.3. The frontend runtime
  stays on stable nginx 1.30.9; the mainline 1.31 line is ignored until nginx 1.32 stable. No
  migration and no operator-visible behaviour change is expected.
- **Taxonomy links stay valid (`TAXONOMY-005`):** a confirmed World Flora Online link asks for a new
  review only when the scientific or cultivar name changes, no longer after editing common names or
  other details. Links that were outdated for a harmless reason are repaired automatically, and
  **Needs review** opens with the name already searched. No migration.
- **Android app on Capacitor 9:** the app now needs Android 8.0 or later; phones with Android 7 keep the
  last version that installs. The connection to a server on the home network is unchanged.
- **Dependency refresh:** updated frontend, backend, mobile, release-tooling and CI dependencies
  (Dependabot #287, #281, #264, #276, #273, #272, #268, #269, #267 and #265) and regenerated the
  lockfiles. The frontend runtime stays on the stable nginx line at
  `nginx-unprivileged:1.30.9-alpine3.24-slim` (not Dependabot #260's mainline 1.31.11): nginx
  1.30.8 and 1.30.9 fix excessive CPU usage with `ssl_early_data` (CVE-2026-132779), a use-after-free
  when a subrequest is created while discarding a request body (CVE-2026-137663), a TLSv1.3
  keepalive segmentation fault (CVE-2026-141128), an `underscores_in_headers` proxy buffer overflow
  (CVE-2026-141132), `$document_root` variable uninitialized-memory disclosure (CVE-2026-141133),
  an HTTP/3 OCSP stapling use-after-free (CVE-2026-141135), and a crafted-MP4 buffer overflow
  (CVE-2026-141138). Before the move to Capacitor 9 described above, mobile updated
  `@capacitor/android` and `@capacitor/cli` to 8.7.1, exceeding
  #276's 8.6.3 and outside GHSA-7h4g-wwcm-g79w's vulnerable `@capacitor/android` range
  `8.4.0–<8.7.0`; this advisory covers cross-origin frame bridge/cookie/media access on iOS and
  cookie writes/media capture on Android, and is not a claim that Florabase was exploitable. Node
  stays 24.19.0; no migration is required and no operator-visible behavior change is expected.
  Evaluated Node 26 and mobile TypeScript 7 proposals were not applied.
- **PostgreSQL image `18.6-alpine-florabase.9`:** Alpine withdrew the `krb5-libs` package version
  pinned in `.8`, so the image is rebuilt with `krb5-libs` `1.22.5-r0`. Same PostgreSQL 18.6 and
  data layout; it is pulled with the release, without dump or restore.
- **Lineage as a photo tree (`LINEAGE-005`):** the lineage of a botanical identity shows one recorded
  line at a time as a tree of round photos, with the details of the selected item below it. Items
  without their own photo show the species photo, marked as such. No migration.
- **Media as a photo gallery (`MEDIA-GALLERY-001`):** Media shows whole photos in rows, grouped by
  the month they were added, without text below them. The name appears when you point at a photo,
  and the other information is in the preview and details. **Show more** replaces the pages. No
  migration.
- **Saved views above each list (`SAVED-VIEWS-001`):** your views are now a row above the list they
  belong to, starting with the list without filters. **Save as view** appears when you filter, and
  the view in use can be renamed, updated or deleted from the same row. Views are no longer in the
  side menu; Search and commands still finds them. No migration.

### Fixed

- **Choosing a taxon in Taxonomy (`TAXONOMY-006`):** the review panel scrolls again, so every
  candidate can be reached.

### Upgrade notes

- **PostgreSQL image `18.6-alpine-florabase.9`:** the bundled database image moves from `.8` to
  `.9`. It is the same PostgreSQL 18.6, so the existing data volume is used as is: the update pulls
  the new image, with no dump and restore.
- **Identity deletion and enrichment evidence (`IDENTITY-USAGE-001`):** migration `20261220_0062`
  lets deleting a botanical identity remove the native range and profile field evidence that
  enrichment sources recorded for it, in the same step. Evidence stays immutable otherwise. No
  existing data changes.
- **Order shipping and default currency (`ORDER-002`):** migration `20261220_0063` adds an optional
  shipping cost to orders and an empty default currency to the server settings. Existing order
  amounts become the goods total, unchanged; set a default currency in **Settings → Recording
  defaults** if you want new orders to start with one.
- **Server settings are owner-only (`ORDER-002`):** `PUT /api/v1/application-settings` now refuses
  every account except the owner. A script that changed server settings with another account's API
  token must use an owner token.

## v0.1.0-beta.14 — 2026-12-19

Prerelease of the private beta series: changes since `v0.1.0-beta.13`. Six database migrations
(Alembic `20261205_0055` → `20261214_0061`: `20261208_0056_botanical_names_and_supplier_place`,
`20261208_0057_profile_field_provenance`, `20261212_0058_personal_access_tokens`,
`20261212_0059_enrichment_source_states`, `20261213_0060_online_enrichment_sources` and
`20261214_0061_occurrence_density_grids`), applied automatically on start. PostgreSQL moves to
`18.6-alpine-florabase.8` (same PostgreSQL 18.6), and `compose.yaml` is unchanged (still `:latest`
tags). Take `compose.yaml` from the `v0.1.0-beta.14` tag, not from `main`.

**Upgrading from `v0.1.0-beta.13`:** take a paired backup first (this release applies 6 database
migrations), then run an update (pull and redeploy) in your Compose manager; it pulls the new
`:latest` `backend`, `frontend` and `postgres` images. Because the Alembic revision changes, the
first start writes and verifies an automatic pre-upgrade dump and applies the 6 migrations; with
automatic reference setup the local Kew WCVP index is then rebuilt in the background (see the
upgrade notes below). Your existing `compose.yaml` keeps working unchanged, and no new host folders,
volume mounts or settings are required. Android: update the app from the GitHub Release (Obtainium
with prereleases included), and **update the server first**.

### Added

- **Saved species distribution grid (`MAPS-DISTRIBUTION-002`):** **Species distribution** now
  draws a regional density grid saved in PostgreSQL per GBIF taxon (migration `20261214_0061`,
  [ADR 0025](docs/decisions/0025-species-distribution-density-grid.md)). The owner loads or
  refreshes it explicitly (at most six GBIF requests, only while **Online sources** is on); opening
  the map never contacts GBIF. Five colour classes follow the light, dark and print themes; zoom
  stops at level 6. The GBIF raster tile proxy, its summary endpoint and the on-disk tile cache are
  removed: upgrading deletes the old cache rows and files, and existing maps need one **Load from
  GBIF** to appear again.
- **Post-1.0 SemVer & automated version bump (`RELEASE-SEMVER-001`):** release tooling now accepts
  and orders `MAJOR.MINOR.PATCH(-rc.N)?` versions after `1.0.0` (while keeping `0.1.0-beta.N`
  valid), cross-checks `mobile/package.json` alongside the other synchronized version files, and
  provides `make release-set-version VERSION=<version>` (`scripts/beta_release.py set-version`) to
  update the 7 version-bearing files idempotently and derive `release-upgrade-from.json` from tags.
- **Local WCVP profile enrichment & field provenance (`BOTANY-003`):** reviewable **Origin &
  distribution** proposals from local Kew WCVP (`geographic_area`), empty-only catalogue auto-fill
  under **Fill from local reference data** ([ADR 0016](docs/decisions/0016-catalog-auto-enrichment.md)),
  display-only **Reference traits** (**Life form** and **Climate**) on the Reference tab, and
  generic relational text-field provenance (`botanical_profile_field_applications` and
  `botanical_profile_field_attributions`, exported in full data export).
- **Botanical names model and supplier place (`NAMES-001`):** multilingual common names per
  botanical identity (`botanical_identity_common_names`) with locale-aware display and
  deterministic `common_name` cache, editable taxon `authorship` (auto-filled from WFO on link
  confirm when empty), ICNCP `cultivar_group` and secondary `trade_name` display, inline operator
  synonym add/remove on botanical identity pages, optional `geographic_place_id` on Suppliers, and
  expanded Search/Explore matching. See [ADR 0020](docs/decisions/0020-botanical-names-and-csv-compatibility.md).
- **Additive CSV contract and new import/export kinds (`IMPORT-003`):** per-type CSV imports now
  distinguish required and optional headers so older templates keep importing unchanged; adds
  `provenance-sites` and `orders` CSV kinds, `order_ref` and `ACQUISITION-001` columns on
  collection records, `geographic_place_ref` on suppliers, botanical identity name/synonym/WFO
  columns, EN/IT wizard header synonyms, and the 1.0 compatibility contract in
  [docs/features/tools/import-export.md](docs/features/tools/import-export.md).
- **Post-update "What's new" highlights (`WHATS-NEW-001`):** shows a concise, dismissible
  highlights popup on the first launch after an upgrade (bottom sheet on phones, centred dialog on
  desktop), using the installed APK version on Android and the running bundle version on web/PWA.
  Silent on fresh installs and in read-only demo mode, deferred behind update banners and active
  share/scan layers, with per-device seen/opt-out storage and a **"Show 'What's new' after
  updates"** toggle plus **"View what's new"** button in **Settings → About**.
- **Unified `+ Record` entry flow (`ENTRY-FLOW-001`):** replaces duplicate creation menus (panel
  `+ New`, Today `Quick add plant`, `RecordSheet`, and Journal's `RecordLauncher`) with a single
  event-oriented **`+ Record`** page (`#/record`, keyboard shortcut `N`) covering 13 choices,
  per-device **Recently used** (top 3), synonym search, guided short steps with an atomic
  `POST /api/v1/entry/acquire` endpoint (no migration), inline species/supplier/order creation,
  smart defaults, and **Save and record another**. `#/quick-add` stays as an alias to the plant
  flow. Also puts **Add journal entry** as the primary action on Plant and Plant group pages,
  scopes Journal creation to care/observation/status-change kinds (routing moves, harvests, and
  transfers to their dedicated workflows while keeping existing entries editable), refreshes the
  species Common names editor, removes noun uses of "record" on in-scope casual surfaces, and adds
  tag-pinned **User guide** (Settings → Help) and paired-backup (Import / Export) links.
- **Automatic enrichment from local references (`ENRICHMENT-005`):** saving a botanical identity
  now runs every active enrichment source in order (local WFO, then WCVP native range and origin).
  Sources fill only empty fields and link only deterministic matches; anything uncertain is kept
  as **Needs review** with a plain reason. The identity's Reference tab shows one line per source
  with **Refresh all sources** and a per-record exclusion, and **Settings → Data sources** has a
  switch per source ([ADR 0022](docs/decisions/0022-automatic-enrichment-sources.md)).
- **Online enrichment sources (`ENRICHMENT-006`):** optional GBIF, Wikidata, Wikipedia and
  Wikimedia Commons sources behind one owner switch, **Enable online enrichment sources**
  (Settings → Data sources), off by default; while it is off Florabase makes no outbound
  enrichment requests. When on, they run in the background after a save or refresh, send only
  scientific names and public taxon IDs, add common names for the configured languages, fill an
  empty description from Wikipedia with its licence, and never overwrite your data. Commons photos
  are suggestions you add or dismiss. The owner is asked once after sign-in
  ([ADR 0024](docs/decisions/0024-online-enrichment-sources.md)).
- **Enrichment page (`ENRICHMENT-007`):** **Explore → Enrichment** shows every botanical identity
  with its status per source, URL-backed filters and search, an owner-only bulk run (100 identities
  per batch, with progress and Cancel) and a **To review** tab linking to Taxonomy review and the
  Commons photo actions.
- **Previewed cascade delete (`RECORD-DELETE-002`):** **Delete permanently** on a plant, plant
  group, seed lot, sowing or vegetative lot that other items depend on now previews everything that
  would be removed (descendants, activity, harvest stock, unshared photos) and what is updated
  instead, and asks you to type the item's label. A preview that is no longer current is refused
  and can be refreshed; deleting an item with nothing depending on it keeps the one-step
  confirmation ([ADR 0023](docs/decisions/0023-previewed-cascade-deletion.md)).
- **On-device read cache (`READ-CACHE-001`):** directories, Today and recently viewed items open at
  once from a per-server, per-user copy when the signal is slow or missing, and refresh from the
  server in the background. Writes are never cached, any save and sign-out clear the copy, and
  server errors are never hidden by it.
- **Public API with personal access tokens (`API-001`):** a declared stable subset of `/api/v1`
  for scripts and other tools, described at `/api/v1/openapi-public.json`. Owners create and revoke
  read or read/write tokens (shown once, 90-day expiry by default) in **Settings → Account → API
  tokens**. The stable lists keep their JSON array body; `limit` and `cursor` page them, with the
  next page in the `X-Next-Cursor` and `Link: rel="next"` headers
  ([public API reference](docs/reference/public-api.md),
  [ADR 0021](docs/decisions/0021-public-api-and-personal-access-tokens.md)).
- **Photo size on the device (`PHOTO-RESIZE-001`):** **Settings → Media → This device** sets the
  photo size used when taking or adding photos (Original, Large 4096 px, Standard 2560 px by
  default, Small 1600 px). Photos are shrunk on the device before upload or offline queueing,
  which also drops EXIF metadata including GPS; a photo that already fits is kept as is. Photo,
  media and import uploads no longer block other requests while they are processed.
- **Phone navigation, directories and record details (`MOBILE-UX-001` slices a–c):** at phone
  width (`<= 48rem`, desktop unchanged) a bottom bar with Today, Collection, **+ Record**, Activity
  and More; a compact header with Search and Scan; Android Back closes menus, sheets and dialogs
  before going back; shared bottom sheets; one-row directory toolbars with a **Filter & sort**
  sheet and compact card lists; record detail pages with a single parent link, scrolling tabs and a
  sticky action bar; and a clearer post-scan sheet. The Android app follows the theme in its
  status bar and shows **Can't reach your server** with Retry on a first start without signal.
- **Phone entry flows, work-first Today, multi-plant logging, and outbox indicators
  (`MOBILE-UX-001` slice d):** phone-width (`<= 48rem`, desktop unchanged) sticky keyboard-safe
  step-flow footer replacing the bottom tab bar (`VisualViewport`), Android Back closing an open
  flow before navigating, work-first Today with one-tap **Complete** confirmation, Plants
  multi-select sticky **Log event (N)** bar opening a `BottomSheet` layout of `BulkCare`, and a
  shared 5-state Field capture outbox strip across Field capture, Today, and Journal.

### Changed

- **Steady counts and overview cards (`KPI-NO-REMOUNT-001`):** Today, workspace homes and record
  detail counts no longer flash or jump while you navigate: the last overview stays on screen while
  it refreshes, counts keep a fixed width while loading, a record never shows another record's
  number, and moving within a section no longer rebuilds the page. Caches are cleared on any
  save and on sign-out, and Today shows an error rather than yesterday's lists after midnight.
- Development: pull requests that touch the Android app now build a debug APK in CI (a signal
  only, never a required check); release signing and the published APK are unchanged.
- Development: `make release-preflight-local` uses the workflow-pinned Buildx v0.38.1, downloaded
  once and verified by SHA-256 into a private cache, so the local release check runs on hosts with
  a newer Buildx.
- **UI quick wins from production feedback (`UI-POLISH-009`):** list rows now open the record
  directly (no row edit or details icons); **Edit** always opens a dialog over the detail page,
  also from a bookmarked or reloaded `…/edit` link, and Back, Escape or Close return to the detail
  page. Unsaved-change prompts use the app's own dialog instead of the browser's. Empty lists offer
  their create action, and empty search results offer **Clear search and filters**. Plants and
  Botanical identities open as a list, with a List/Gallery toggle. Reference pickers, dialog
  headings, date fields, popovers and the seed lot, media and cover layouts are tidied. No
  database migration.
- **Shell accessibility and navigation (`SHELL-A11Y-001`):** every page sets the browser title to
  "Page · Workspace · Florabase" and moves focus to its heading after a navigation; a **Skip to
  content** link and a single main landmark; the address of a deleted record (for example from a
  QR label) shows a not-found page naming the missing type, and an unknown address shows **Page
  not found**; the rail is a navigation of links and **Settings** opens a Settings overview; the
  phone header shows the page or record title; the command palette lists exactly matching
  sections first. No database migration.
- **English copy sweep (`UX-COPY-001`):** "record" is used only as a verb (a per-key guard test
  enforces it, Schedule included); Journal entries are named consistently, with matching Journal
  tabs and headings; counts use proper plurals, including Sheet and CSV import results ("1 plant",
  "1 item"); stray separators are removed and the Account "Also revoke all API tokens" checkbox is
  a standard checkbox row. No database migration.
- **Schedule completion adds to Journal (`SCHEDULE-UX-002`):** completing an activity on an
  active plant or plant group adds a Journal entry by default (**Mark done only** stays
  available); whole-collection and inactive targets explain that they complete without a Journal
  entry. Every **Complete** button names its activity, and counts use proper plurals.
- **UI guardrails (`UI-GUARDRAILS-001`):** a stylelint ratchet in `pnpm lint` rejects new colour
  literals, literal `var()` fallbacks, `!important` and raw `z-index` values; compact controls keep
  44 px touch targets at phone widths; Settings, the rail and the More sheet share one
  System/Light/Dark radio group (arrow keys move the choice); the Theme page has clear Colour
  palette and Light or dark legends; the native-range map has an accessible name, Lineage titles
  are italic, Abandoned shows a neutral tone and Import/Export cards no longer load dimmed.

### Fixed

- **Production feedback fixes (`PROD-FIX-001`):** provenance sites entered in
  degrees/minutes/seconds save (coordinates are rounded to 6 decimals instead of refused); the
  taxonomy review and **Confirm taxonomy link** stay in view; the Species distribution map
  survives closed GBIF connections and stays inside one world; **New supplier** shows only its
  form; an unknown seed lot date takes the Order date by default; and the identity cover dialog is
  clearer.
- **Theme tokens and dark contrast (`UI-TOKENS-001`):** every CSS colour variable now resolves to a
  theme token, and Field capture secondary text meets 4.5:1 contrast in all dark palettes.
- The backend image pins Alpine SQLite `3.54.1-r0`, fixing three HIGH findings in `sqlite-libs`
  `3.53.4-r0` (CVE-2026-119373, CVE-2026-119374, CVE-2026-119379).
- Focus now stays on the **Edit** button after closing a Supplier or Order edit dialog opened from
  the detail page, instead of jumping to the page title.
- The backend and frontend images build again: Alpine replaced BusyBox `1.37.0-r32` with `-r35`
  and SQLite `3.54.1-r0` with `-r1`, so the exact package pins now name the current releases.
- The PostgreSQL image is `18.6-alpine-florabase.8`: BusyBox `1.37.0-r35` (CVE-2026-38754) and
  Kerberos `krb5-libs` `1.22.4-r0` (CVE-2026-137717), with a reproduced pinned identity.
- The PostgreSQL image now rebuilds reproducibly on any day: users added by package scripts get the
  `SOURCE_DATE_EPOCH` date in `/etc/shadow` instead of the build day.
- The Theme page's **Light or dark** choice is announced with its name by screen readers.

### Upgrade notes

- **PostgreSQL image `18.6-alpine-florabase.8`:** the bundled database image moves from
  `18.6-alpine-florabase.7` to `.8` (Alpine BusyBox and Kerberos security fixes). It is the same
  PostgreSQL 18.6, so the existing data volume is used as is: the update pulls the new image, with
  no dump and restore.
- Migration `20261208_0056_botanical_names_and_supplier_place` migrates existing botanical
  identity common names as "language unknown" (`language = NULL`). Use **Settings → Data sources →
  Set language of unlabelled common names** to preview the count and assign a language in one click.
- **Profile field provenance (`BOTANY-003`):** migration `20261208_0057` adds the tables that
  record which source filled a profile text field. Existing profiles are not rewritten and nothing
  needs to be done.
- **API tokens (`API-001`):** migration `20261212_0058` adds the `personal_access_tokens` table.
  No token exists after the upgrade; scripts need a token created in **Settings → Account → API
  tokens**. The full `/openapi.json` and `/docs` stay hidden in production.
- **Automatic local enrichment (`ENRICHMENT-005`):** migration `20261212_0059` adds per-identity
  source states and the per-source switches, all on by default. From now on, saving a botanical
  identity fills only empty fields from the local WFO and WCVP references. Existing identities are
  not enriched during the upgrade and show **Never checked** until you refresh them or run them
  from **Explore → Enrichment**; switch individual sources off in **Settings → Data sources**.
- **Online enrichment settings (`ENRICHMENT-006`):** migration `20261213_0060` adds the online
  enrichment settings with the switch **off** and English as the only enrichment language. The
  owner sees a one-time prompt after signing in; choosing **Not now** keeps it off, and nothing is
  sent to online services until it is turned on.
- **Species distribution grids (`MAPS-DISTRIBUTION-002`):** migration `20261214_0061` adds
  `occurrence_density_grids` and deletes the retired GBIF occurrence summary cache rows; the deploy
  step and backend startup remove the old `occurrence-cache-v1` tile files from the media volume.
  Previously viewed species maps show no grid until the owner presses **Load from GBIF** again.
- **Local Kew WCVP index rebuild (`BOTANY-003`):** to store `geographic_area`,
  `lifeform_description`, and `climate_description`, the local WCVP SQLite index layout is bumped
  (no PostgreSQL records change). Rebuilding a prior index of the same release preserves its
  retrieval metadata, so existing confirmed WCVP links and applied native ranges stay valid without
  re-confirming.
  - With `FLORABASE_REFERENCES_SETUP=auto` (default): after upgrading, Florabase re-downloads Kew
    WCVP once (~88 MB) and rebuilds the index (~25 s build / ~53 s total on desktop; a NAS may be
    slower and take a few minutes); native ranges and the catalogue's WCVP step show **preparing**
    meanwhile.
  - With `FLORABASE_REFERENCES_SETUP=off` or a custom snapshot path (v16 or v15): rebuild in place
    with `docker compose exec backend python -m florabase.native_range_enrichment.snapshot <path> --version 16`
    (or `--version 15`, adding `--archive <wcvp.zip>` for offline rebuilds).

## v0.1.0-beta.13 — 2026-12-07

Prerelease of the private beta series: changes since `v0.1.0-beta.12`. One database migration
(Alembic `20261129_0054` → `20261205_0055`: `20261205_0055_field_captures`), applied automatically
on start. PostgreSQL stays `18.6-alpine-florabase.7` (unchanged), and `compose.yaml` is unchanged
(still `:latest` tags). Take `compose.yaml` from the `v0.1.0-beta.13` tag, not from `main`.

**Upgrading from `v0.1.0-beta.12`:** take a paired backup first (this release applies 1 database
migration), then run an update (pull and redeploy) in your Compose manager; it pulls the new
`:latest` `backend` and `frontend` images. Because the Alembic revision changes, the first start
writes and verifies an automatic pre-upgrade dump and applies 1 migration. This release fixes the
`v0.1.0-beta.12` upgrade-guard issue (`release-upgrade-from.json` now matches `v0.1.0-beta.12` /
`20261129_0054`); **anyone who used the temporary bind-mount of `release-upgrade-from.json` must
remove it before upgrading**. Your existing `compose.yaml` keeps working unchanged, and no new host
folders, volume mounts or settings are required. Android: update the app from the GitHub Release
(Obtainium with prereleases included), and **update the server first** — older servers hide the
field features in the app.

### Added

- **Field capture and drafts (`FIELD-CAPTURE-001`):** record new material in the field with a
  photo, GPS coordinates and date, save unfinished entries with **Save for later** to finish in
  **To complete**, launch directly from the Android **Field capture** shortcut, or use **Take
  photo** after a QR label scan. `/api/v1/system/info` now advertises server capabilities so the
  Android app hides field features on older servers. Location metadata is removed from photos when
  the server receives them. See [docs/features/collection/field-capture.md](docs/features/collection/field-capture.md).
- **Offline capture queue (`FIELD-OUTBOX-001`):** **Waiting to send** queues field captures and
  drafts locally when offline and sends them automatically once connectivity returns. The offline
  queue works in the Android app and in an already-open browser tab only.
- **Bulk taxonomy recheck (`TAXONOMY-004`):** **Recheck all** rechecks botanical identities in bulk
  against your local reference index, alongside single-species **Recheck** on botanical identity
  detail pages.

### Changed

- **Redesigned record detail pages (`UI-POLISH-008`):** Collection, Sourcing and Botanical identity
  detail pages are redesigned with a compact header, a single **Actions** menu (with the delete
  buttons moved inside **Actions**), structured **Overview / Activity / Photos / …** tabs, a photos
  drop zone, single-species **Recheck**, and a **Maps** tab that loads local data without remote
  calls on open. The **Journal** tab is renamed **Activity**; old `?tab=` links still work.
- **Dependency updates (`DEPS-2026-12`):** updated backend dependencies (FastAPI, uvicorn, httpx,
  ruff, setuptools) and frontend development dependencies (Dependabot #249, #235, #219).
- **Release rehearsal (`REHEARSAL-PG-001`):** the release rehearsal now reuses the already-published
  PostgreSQL image (`18.6-alpine-florabase.7`) instead of rebuilding it on every PR, paired with a
  weekly informational reproducibility workflow.

### Fixed

- **Upgrade guard declaration:** updated `backend/alembic/release-upgrade-from.json` to
  `0.1.0-beta.12` (`20261129_0054`) so upgrades from `v0.1.0-beta.12` are accepted automatically,
  and added a fail-closed release guard (`beta_release.py upgrade-from`) in preflight, rehearsal
  and publication so it cannot go stale again.

### Security

- **Photo location metadata stripped (`FIELD-CAPTURE-001`):** location metadata (GPS EXIF) is
  removed from photos when the server receives them.

## v0.1.0-beta.12 — 2026-12-05

Prerelease of the private beta series: changes since `v0.1.0-beta.11`. Four database migrations
(Alembic `20261125_0050` → `20261129_0054`: `20261128_0051_identification_history`,
`20261129_0052_material_movements`, `20261129_0053_crosses`, and `20261129_0054_acquisitions`),
applied automatically on start. PostgreSQL moves from `18.6-alpine-florabase.6` to
`18.6-alpine-florabase.7` (same PostgreSQL 18.6 cluster layout with Alpine security fixes; data
directory compatible, no dump/restore required), and `compose.yaml` is unchanged (still `:latest`
tags). Take `compose.yaml` from the `v0.1.0-beta.12` tag, not from `main`.

**Upgrading from `v0.1.0-beta.11`:** take a paired backup first (this release applies four
database migrations), then run an update (pull and redeploy) in your Compose manager; it pulls the
new `:latest` `backend`, `frontend` and `florabase-postgres` images. Because the Alembic revision
changes, the deploy step writes and verifies an automatic pre-upgrade dump before applying the
four migrations; first start may take longer on large collections. Your existing `compose.yaml`
keeps working unchanged, and no new host folders, volume mounts or settings are required. Android:
update the app from the GitHub Release (Obtainium with prereleases included); local debug builds
install as a separate app (`io.github.alessandrorossato.florabase.debug`) and are not updated by
Obtainium.

### Added

- **Full data export (`DATA-EXPORT-001`):** **Tools → Import / Export** adds a full ZIP archive
  export of your collection tables (UTF-8 CSV) with an optional copy of your photos and a
  pre-download summary. Exports are for portable data access and analysis, not a replacement for
  paired database backups. See [docs/features/tools/import-export.md](docs/features/tools/import-export.md).
- **Identification history and provisional names (`IDENTIFICATION-001`):** Plant, Plant group,
  Seed lot and Cuttings records keep an append-only history of botanical identifications with
  optional provisional qualifiers (`cf.`, `aff.`, `sp.` and `provisional`) and a **Re-identify…**
  flow, preserving the original received name alongside later determinations.
- **Unified dated Move and movement history (`MOVE-001`):** Plant, Plant group, Seed lot, Sowing,
  Stored material and Cuttings share a dated Move dialog, a Moves history card, bulk move support
  (including Cuttings), and a warned location-correction option when fixing a typo rather than
  recording a move.
- **Crosses and two-parent pedigree (`CROSS-001`):** record pollinations between plants (or
  external pollen parents), link harvested seed lots to their cross, and inspect a multi-generation
  two-parent pedigree on Plants, Plant groups and Seed lots.
- **Acquisitions, provenance and accession numbers (`ACQUISITION-001`):** **Sourcing →
  Acquisitions** tracks how material entered the collection (wild, garden, cultivated, unknown),
  collector and permit details, and configurable gap-free accession numbers (`{year}-{seq}`),
  inherited down primary lineage and shown on printed labels.
- **Browsable local WFO botanical catalogue (`CATALOG-001`):** browse your local World Flora Online
  index by family, genus and taxon or prefix search, and add up to 200 botanical identities in one
  step with automatic WCVP v16 linking and native-range enrichment when an exact unambiguous match
  exists (flagging entries that need review). See [docs/user-guide/reference-data.md](docs/user-guide/reference-data.md).
- **Native QR label scanner (`MOBILE-005`):** the Android app adds an offline on-device QR scanner
  (**Scan label** in **Record** and launcher shortcut) with a quick-action bench sheet to open,
  log care, or move scanned records without leaving the bench. See [docs/operate/mobile.md](docs/operate/mobile.md).
- **Camera capture and Android "Share to Florabase" (`MOBILE-006`):** photo uploads and Media add a
  direct **Take photo** camera option alongside the file picker, and sharing an image from another
  Android app opens a Florabase sheet to attach it to a matching record (including via QR scan).
  See [docs/operate/mobile.md](docs/operate/mobile.md).
- **Guarded deletion of mistaken material records (`RECORD-DELETE-001`):** Plant, Plant group, Seed
  lot, Sowing and Cuttings detail pages add **Delete permanently** (in the **Actions** menu) to
  remove mistaken records when nothing depends on them; records with descendants, harvests,
  movements or other dependents are refused with a list of blockers (and a prompt to reverse
  propagation when applicable).
- **Request identifier correlation (`ENG-04`):** every HTTP response carries an `X-Request-ID`
  header logged by nginx and the backend, and unexpected server errors show a copyable error
  reference in the interface so operators can match browser errors to container logs. See
  [docs/operate/installation.md](docs/operate/installation.md).

### Changed

- **Media and photo forms (`UI-POLISH-007`):** images added from external links are now always
  stored as a protected local copy (the link-only option is removed), and licence and attribution
  inputs are no longer asked on media, photo, cover or **Settings → Media** forms; previously
  stored licence and attribution metadata is kept in the database, exports and read-only media
  details.
- **Buttons, menus, overlays and dark-mode shadows (`UI-POLISH-007`):** delete buttons across
  collection and reference pages move into the **Actions** menus behind a unified confirmation
  dialog with blocker feedback, detail action bars are trimmed to frequent inline actions with the
  rest in **Actions**, menus and pickers dismiss on outside tap or Escape, and dark-theme overlay
  shadows are softened.
- **Android bottom bar (`MOBILE-006`):** bottom-bar workspace buttons navigate directly to each
  workspace (with a phone-only **Saved views** pill in the section strip) instead of opening an
  extra modal sheet, and Android tap-highlight flashes are removed.
- **Frontend internationalisation foundation (`I18N-001`):** user-facing strings are moved into
  precompiled English message catalogs with locale-aware date, number and plural formatting,
  preparing the interface for future translations without changing visible behaviour.
- **API note (`RECORD-DELETE-001`):** `DELETE /api/v1/vegetative-lots/{id}` now returns error code
  `record_has_dependents` (with structured `{kind, count}` blockers) instead of
  `cutting_reference_conflict`, matching all other material record delete routes.

### Fixed

- **Read-only demo notices (`I18N-001`):** fixed a subscription timing issue where read-only demo
  mode notices could be missed on initial render.

### Security

- **Alpine OpenSSL and BusyBox updates (`BETA-SECURITY-001`):** pinned `libssl3`/`libcrypto3`
  `3.5.10-r0` and `busybox`/`busybox-binsh`/`ssl_client` `1.37.0-r32` across the `backend`,
  `frontend` and `florabase-postgres` (`18.6-alpine-florabase.7`) images to resolve
  `CVE-2026-107494`, `CVE-2026-124709` and `CVE-2026-140044`, and re-pinned the reproduced
  PostgreSQL `.7` image digest after an upstream Alpine package republish.

## v0.1.0-beta.11 — 2026-11-28

Prerelease of the private beta series: changes since `v0.1.0-beta.10`. No database migrations
(Alembic head unchanged, `20261125_0050`); PostgreSQL stays `18.6-alpine-florabase.6`, and
`compose.yaml` is unchanged. Take `compose.yaml` from the `v0.1.0-beta.11` tag, not from `main`.

**Upgrading from `v0.1.0-beta.10`:** take a paired backup, then run an update (pull and redeploy)
in your Compose manager; it pulls the new `:latest` `backend` and `frontend` images. Your existing
`compose.yaml` keeps working unchanged, and no new host folders, volume mounts or settings are
required. Android: update the app from the GitHub Release (Obtainium with prereleases included);
the new Reminders setting asks for the notification permission only when you turn it on.

### Added

- **Quick add plant (`QUICK-ADD-001`):** a Quick add plant page (on Today, in **+ New** and in
  **Record**) adds one plant or a plant group in one step: it suggests your botanical identities and
  local WFO names, creates or reuses the identity and links a picked WFO name (only to an identity
  that has no WFO link yet) in the same save, and works without the WFO index (free text). "Add and
  add another" keeps place, supplier, origin and date.
- **Create identity from the form (`UX-ENTRY-002`):** the identity pickers of the Plant and Plant
  group form, the Sowing-to-Plant wizard and Pot on / Split offer "Create identity" for the typed
  text without leaving the form; an exact duplicate selects the existing identity.
- **Android reminders (`MOBILE-004`):** **Settings → Account → Reminders** (Android app only, off by
  default) schedules one local daily digest of planned Schedule activities, 08:00 by default,
  overdue activities included unless you turn that off. Notifications are local only (no push
  service, no Google Play Services) and refresh when you open the app. The collapsed notification
  shows only the count; up to five activity titles appear only when expanded. Reminders survive
  reboots and app updates. The web app and PWA are unchanged. See [docs/operate/mobile.md](docs/operate/mobile.md#reminders-local-schedule-notifications).
- **Read-only demo mode (`DEMO-001`):** an opt-in `FLORABASE_DEMO_READONLY=true` mode for a public
  showcase instance with a guided tour. It refuses to start without an explicit marker file in
  attachment storage, rejects every write, keeps external provider lookups cache-only and shows a
  neutral "Demo visitor". Off by default; normal installations are unaffected. See
  [docs/operate/demo-mode.md](docs/operate/demo-mode.md).
- Optional `FLORABASE_WORKERS` (`1`–`8`, default `1`) sets the number of backend worker processes;
  add it to the `backend` environment to change it. Keep `1` on single-owner NAS hosts; each extra
  worker adds about 150–200 MiB of RAM. See [docs/operate/installation.md](docs/operate/installation.md).

### Changed

- **Collection record pages (`UI-POLISH-006`):** Seed lot, Sowing, Plant, Plant group, Harvest,
  Cuttings and Location details share one layout: a key facts strip under the action bar, tab
  counts and a "Next up" line that opens the Almanac. Every record except Location also gets the
  same lineage strip and Lineage tab, and a short "Add photo" placeholder when it has no image. The
  Back / New bar that was hidden on Plant and Sowing details is gone; the breadcrumb returns to the
  list.
- **Documentation layout (`DOCS-005`):** `docs/` is organised into `operate/` (installation,
  backup and restore, security, mobile, demo mode), `develop/`, `architecture/`, `features/`, `product/` and
  `archive/`. The installation guide is now [docs/operate/installation.md](docs/operate/installation.md);
  the old top-level paths that earlier releases link to (`installation.md`, `mobile.md`,
  `security.md`, `backup-restore.md`, `deployment.md`, `versioning.md`) remain as pointers.
- **Dated bulk moves (`BULK-002`):** "Move to location…" asks "When did it happen?" when the
  selection includes plants or plant groups (Today preselected, Another date or Date unknown), so
  their Movement events carry the chosen date (Date unknown keeps them undated).

## v0.1.0-beta.10 — 2026-11-27

Prerelease of the private beta series: changes since `v0.1.0-beta.9`. Three database migrations
(Alembic head `20261125_0050`: device sessions, Watering/Feeding Journal kinds with care batches,
and media defaults); PostgreSQL moves to `18.6-alpine-florabase.6` (`libxml2` `2.13.9-r5`, same
PostgreSQL 18.6 cluster layout), and `compose.yaml` enables `FLORABASE_REFERENCES_SETUP=auto`.
Take `compose.yaml` from the `v0.1.0-beta.10` tag, not from `main`.

**Upgrading from `v0.1.0-beta.9`:** take a paired backup, then run an update (pull and redeploy)
in your Compose manager; it pulls the new `:latest` `backend`, `frontend` and `florabase-postgres`
images. Because the Alembic revision changes, the deploy step writes and verifies an automatic
pre-upgrade dump before migrating. Going back to beta.9 means restoring that backup with the
beta.9 images; the Journal-kinds migration refuses to downgrade once Watering or Feeding events
exist. Your existing `compose.yaml` keeps working unchanged, but files without
`FLORABASE_REFERENCES_SETUP=auto` keep automatic reference provisioning **off** (zero outbound
reference requests) until you add `- FLORABASE_REFERENCES_SETUP=auto` to `backend.environment` and
redeploy. No new host folders or volume mounts are required.

### Added

- **Spreadsheet import wizard (`IMPORT-002`):** Import / Export gains a six-step wizard for one
  CSV or XLSX sheet (choose sheet and header row, row type, column mapping remembered in the
  browser, grouped review of species, locations and suppliers, rows with an "Only problems"
  filter, then one atomic import with links to the created records). Uploads are limited to
  2 MiB, 2,000 rows and 60 columns; formulas are read only from cached values. The per-type CSV
  import stays available as Advanced.
- **Pot on and split (`PROPAGATION-BATCH-001`):** "Pot on seedlings…" on a sowing creates up to 200
  plants (or one plant group) with a numbered label pattern in one step; "Split into plants…" on a
  plant group extracts several plants at once. Both stay reversible newest-first.
- **Bulk care logging (`CARE-BULK-001`, `FN-03`):** the Journal gains Watering and Feeding kinds and
  a Care filter; "Log care…" on a plant selection and "Log care for everything here…" on a location
  record one care event per plant with a preview and an **Undo** for the whole batch (edited events
  are kept).
- **Automatic botanical reference provisioning (`REF-SETUP-001`):** fresh installs using the
  shipped `compose.yaml` (`FLORABASE_REFERENCES_SETUP=auto`) download the pinned official WFO
  2026-06 and Kew WCVP v16 archives in a low-priority background worker after start-up, verify
  exact SHA-256 checksums before parsing, build and seal SQLite indexes atomically under
  `/var/lib/florabase/data/state/reference/` (`0700`, excluded from pre-upgrade dumps and paired
  backups), and enable taxonomy and native-range lookups without manual copying. Start-up and
  health checks never wait for provisioning.
- **Read-only reference status diagnostics:** authenticated `GET /api/v1/system/references` and a
  read-only **Reference index status** section in **Settings → Data sources** report each index as
  `off`, `preparing`, `ready`, `ready (setup off)`, `failed: <reason>`, or `manual`. Taxonomy and
  native-range screens indicate when reference data is being prepared in the background.
- **Settings → About (`ABOUT-001`):** shows the running version and image revision, with links to
  the project, this tag's changelog and release notes, the licence and third-party notices.
  Settings → Data sources links each source's official site and data page.
- **Settings → Media (`MEDIA-SETTINGS-001`):** installation-wide defaults that pre-select "Save a
  local copy" (nothing is fetched until you save) and prefill attribution and licence for your own
  uploads; local uploads now accept a licence label and URL.
- **Workspace overview pages (`UI-POLISH-003`, `UI-POLISH-004`):** Collection, Activity, Explore and
  Sourcing open on an overview of their sections with counts and first actions; Native ranges opens
  By place / By species with photo result cards, and maps can show photos on hover (off by default).
- **Android app preview (`MOBILE-002`, `MOBILE-003`):** an Android app signs in with per-device
  sessions, listed and revocable under **Settings → Account → Connected devices**; changing the
  password revokes them. The backend answers the app's fixed origins (`https://localhost`,
  `capacitor://localhost`) without changing `FLORABASE_CORS_ORIGINS`. Unauthenticated
  `GET /api/v1/system/info` reports version and compatibility. Optional `FLORABASE_MAP_*` settings
  enable an online basemap for the app (off by default). See [docs/mobile.md](docs/mobile.md); the
  web app and PWA are unchanged.
- End-user guide (`docs/user-guide/`, `DOC-04`).

### Changed

- **Sort by everywhere it fits (`UX-SORT-001`, `UX-SORT-002`):** Harvests, Botanical identities,
  Stored material and Suppliers gain `Sort by`; Orders, Media and Cuttings sort on the server before
  pagination. The choice is kept in the URL and saved views; the toolbar control is aligned.
- **One record layout (`UI-POLISH-002`, `UI-POLISH-005`):** Sowing, Plant, Plant group, Harvest and
  Cuttings details share the Seed lot header, lineage strip and tabs; Media, Geography, Taxonomy and
  Lineage lists share the directory header; the Cuttings directory opens records on click. The
  Lineage tab adds "Recorded from this record", Today drops the photo strip, and maps gain an
  in-page full-screen view.
- Installation guide: the optional reference-index snippet adds list items to the existing
  `backend` service instead of repeating `environment:` or `volumes:` (`DOCS-004`).

### Fixed

- **Wikipedia and Wikimedia images (`MEDIA-FETCH-001`):** saving a local copy from a `/wiki/File:`
  page now fetches the image itself (with a Florabase User-Agent), and a web-page address explains
  that a direct image address is needed.

### Security

- PostgreSQL image `18.6-alpine-florabase.6` rebuilds with `libxml2` `2.13.9-r5` after Alpine
  withdrew `2.13.9-r3` (`BETA-SECURITY-001`).

## v0.1.0-beta.9 — 2026-11-24

Prerelease of the private beta series: changes since `v0.1.0-beta.8`. No database migrations
(Alembic head unchanged); PostgreSQL moves to `18.6-alpine-florabase.5` (same PostgreSQL 18.6
cluster layout), and `compose.yaml` changes are comments only. Take `compose.yaml` from the
`v0.1.0-beta.9` tag, not from `main`.

**Upgrading from `v0.1.0-beta.8`:** take a paired backup, then run an update (pull and redeploy)
in your Compose manager; it pulls the new `:latest` `backend`, `frontend` and `florabase-postgres`
images. Your existing `compose.yaml` keeps working unchanged.

### Added

- **Directories:** Seeds, Sowings and Plants gain a `Sort by` select (name, newest/oldest date;
  undated last), applied before pagination and kept in the URL and saved views (`FN-02`).
- **Reference pickers:** selects over your own records (plant, sowing, identity, site, location,
  geography and similar) are now searchable, keyboard-operable pickers (`FN-04`).
- **Save and add another** in the Seeds, Sowings and Plants create forms keeps the form open with a
  fresh draft that retains the identity or seed lot (`UX-ENTRY-001`).
- **Scientific name suggestions:** creating an identity suggests names from the local WFO index
  when it is mounted. The optional read-only WFO/WCVP v16 reference index mount is documented in
  [docs/installation.md](docs/installation.md#optional-botanical-reference-datasets); `compose.yaml`
  only carries a comment pointing to it (`UI-REVIEW-002`).
- Plain-ASCII startup banner printed once per container start as the first output of
  `release_schema wait-db`, showing Florabase version, image revision (`FLORABASE_REVISION`),
  sanitized origin, environment, log format, and project URL without printing secrets
  (`RUNTIME-IDLE-001`).
- `release_schema` configuration validation errors now name each failing `FLORABASE_*` environment
  variable (and model-level message) without printing input values, context or URLs
  (`RUNTIME-IDLE-001`).

### Changed

- Lowered idle container CPU on low-power hosts (`RUNTIME-IDLE-001`):
  - Backend image `HEALTHCHECK` now uses busybox `wget` against `/api/v1/health` (liveness) on a
    30 s interval (`--start-period=60s --start-interval=2s --retries=3`) instead of spawning Python
    against `/api/v1/ready` every 10 s; `/api/v1/ready` remains unchanged for operators and
    `make health`.
  - PostgreSQL (`18.6-alpine-florabase.5`) and frontend image health checks move to a 30 s interval
    with short `--start-interval` (`1s` / `2s`), which Docker Engine 25+ honours and Engine 24
    safely ignores (cold start on Engine 24 may take up to one 30 s interval per service in the
    startup chain).
  - Successful (2xx) loopback `GET` probes to `/api/v1/health` and `/api/v1/ready` are filtered out
    of `uvicorn.access`; non-loopback probes and non-2xx responses stay logged.
- Installation and backup/restore documentation (`DOCS-003`):
  - Added a "Before you start" callout at the top of [docs/installation.md](docs/installation.md)
    and a prominent reminder in [README.md](README.md) that the one-time folder setup block in § 1
    must be run on the host before the first deploy.
  - Updated [docs/installation.md](docs/installation.md) and
    [docs/backup-restore.md](docs/backup-restore.md) for the minimal `:latest` `compose.yaml`
    rehearsal findings: paired backup runs over SSH in the stack folder (`docker compose ls`),
    archives `release-manifest.json` only when present, removes stale `.env`,
    `FLORABASE_HTTP_PORT`, `FLORABASE_DATA_DIR` and `FLORABASE_BACKUP_DIR` instruction placeholders,
    aligns Synology NAS paths with `compose.yaml` (`/volume1/docker/florabase/backup`), documents
    same-host port selection (editing the restore copy of `compose.yaml` or `ports: !override` on
    Compose 2.24.4+) and HTTPS/`sudo` notes for isolated restore drills, and clarifies that
    automatic pre-upgrade dumps run only when the database Alembic revision changes.
- Root community documentation (`DOCS-002`): README "What works today", contributor guide with
  DCO sign-off, updated supported versions in `SECURITY.md`, and a root
  [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md); finished increment records moved to
  `docs/archive/`, with [docs/README.md](docs/README.md) as the documentation index.

### Fixed

- Operator review after beta.8 (`UI-REVIEW-002`): gallery directories such as Plants keep
  card-sized tiles, so a single record no longer spans the whole page; the identity Media tab and
  media asset page are redesigned to fit one desktop screen, and external covers save a local copy
  by default.

## v0.1.0-beta.8 — 2026-11-22

Prerelease of the private beta series: changes since `v0.1.0-beta.7`. The installation is now a
minimal three-service `compose.yaml` on `:latest` images (#214, #216), with PostgreSQL
`18.6-alpine-florabase.4`. Take `compose.yaml` from the `v0.1.0-beta.8` tag, not from `main`.

### Added

- **Explore > Lineage:** find an identity or a lineage record and view every record of one
  botanical identity connected by explicitly recorded relationships, reachable from the identity
  overview (`LINEAGE-004`).

### Changed

- **Updates through a Compose manager:** an "update" (pull and redeploy) in Dockhand or
  Container Manager pulls whatever `:latest` currently points to for all three images. For
  `backend` and `frontend` that is the newest published release; for `florabase-postgres` it can
  be a rebuilt image within PostgreSQL 18 (Alpine security or guard updates). Take a paired backup
  before every update, as for any release upgrade; pin `@sha256:` digests instead of `:latest` if
  you want updates to happen only when you edit the file.
- Production `compose.yaml` on `main` is now a directly usable 40-line, three-service file (`db`,
  `backend`, `frontend`) referencing `:latest` images (`ghcr.io/alessandrorossato/florabase-*`),
  plain short bind mounts with Synology-style absolute host path examples, plain environment
  literals (no `.env` or Compose interpolation required), fixed `container_name` values, no YAML
  anchors, no inline shell scripts and no root containers
  ([ADR 0009](docs/decisions/0009-minimal-production-compose.md),
  [ADR 0010](docs/decisions/0010-deployable-latest-compose.md), `INSTALL-002`, `INSTALL-003`).
- Every published release (including betas) promotes both its immutable versioned tag and `:latest`
  for `backend` and `frontend`. **`florabase-postgres:latest` can move to a rebuilt image within
  PostgreSQL 18 on manager updates** (e.g. Alpine security or guard updates), and never crosses a
  PostgreSQL major version automatically (enforced by both the release publisher and the PostgreSQL
  entrypoint marker guard).
- Removed the root `prepare` and separate `migrate` services, template slots (`@VERSION@`,
  `@POSTGRESQL@`, `@BACKEND@`, `@FRONTEND@`), and rendered `compose.yaml` release asset (releases
  continue to attest all three OCI image indexes and `release-manifest.json` with immutable
  `@sha256:...` digests):
  - Folder creation and ownership (`postgres` `70:70` `0700`, `media` `10001:10001` `0700`, `state`
    `10001:10001` `0755`, `backup/pre-upgrade` `10001:10001` `0700`) are a one-time host step in
    [docs/installation.md](docs/installation.md#1-create-the-folders-and-set-owners-once). Missing
    host folders auto-created by Docker are refused fail-closed by the in-image guards.
  - Both `florabase-postgres-entrypoint` (`18.6-alpine-florabase.4`) and `backend`'s
    `release_schema` refuse to start if `FLORABASE_DB_PASSWORD` is still the placeholder
    `change-me`.
  - Data-directory, ownership/mode, marker and cluster-identity guards, image `HEALTHCHECK`,
    `PGDATA`/`POSTGRES_DB`/`POSTGRES_USER` defaults and UTC `timezone` live in
    `florabase-postgres:18.6-alpine-florabase.4` (same PostgreSQL 18.6 base and cluster layout).
  - Constant backend production settings live in the backend `runtime` image; `florabase-start`
    waits for PostgreSQL, checks data/backup mount separation via `stat` and `/proc/self/mountinfo`
    (no `FLORABASE_DATA_DIR`/`FLORABASE_BACKUP_DIR` env vars required), runs the guarded deploy
    step (latching `state/upgrade-failed.env` if an upgrade fails so restarts never write duplicate
    dumps), scrubs one-time owner variables and `exec`s the exact-head `release_schema serve` guard.
- All services share a single `FLORABASE_DB_PASSWORD` value and `TZ=Europe/Rome` (for container
  logs; database storage and backend sessions remain pinned to UTC).
- Custom networks (`internal: true`, `app`) and container-level hardening (`read_only`, `cap_drop`,
  `no-new-privileges`) live in the optional override snippet in
  [docs/security.md](docs/security.md#optional-container-hardening); `compose.yaml` uses Docker's
  default bridge network and publishes only `frontend` on `127.0.0.1:8080`.
- **Upgrading from `v0.1.0-beta.7`:** Take a paired backup (required because this release updates
  the PostgreSQL image identity from `18.6-alpine-florabase.3` to `18.6-alpine-florabase.4` on
  the same PostgreSQL 18.6 cluster layout), then replace `compose.yaml` with the new file edited
  with your existing data/backup folders, `FLORABASE_DB_PASSWORD`, and
  `FLORABASE_CANONICAL_ORIGIN`, and redeploy. Existing beta.7 folder owners and modes already
  match. Paired-backup `docker compose exec` snippets now read `$FLORABASE_DB_PASSWORD` instead of
  `$POSTGRES_PASSWORD`.

### Fixed

- Operator UI/UX review (`UI-REVIEW-001`): aligned harvest surfaces, one shared
  palette system for the Botanical, Herbarium and Mineral themes, saved views in the directory
  menu, a compact one-screen Schedule month with a single Agenda/Calendar toggle, map overviews as
  metric cards, Settings and lineage breadcrumbs, and copy fixes. The Online basemap is offered
  only when the operator enabled a tile provider.

## v1.0.0 — planned

Not yet released or published. The final release entry and upgrade notes will be confirmed
against the accepted release candidate when v1.0.0 is cut.

- The planned distribution is the single self-initializing `compose.yaml` for linux/amd64; see
  the [release scope](docs/release/scope-v1.md) and [installation guide](docs/installation.md).
- Upgrade from beta requires a paired backup and the documented upgrade or isolated restore.
  The supported origins remain subject to the G-MIGRATE and G-UPGRADE acceptance gates.

## v0.1.0-beta.7 — 2026-11-21

Prerelease of the private beta series: changes since `v0.1.0-beta.6`. The installation is now a
single self-initializing `compose.yaml` release asset (#205, #207), with digest-pinned linux/amd64
images and PostgreSQL `18.6-alpine-florabase.3`.

### Changed

- One self-initializing `compose.yaml` is the only installation file
  ([ADR 0008](docs/decisions/0008-self-initializing-single-compose.md)). Create an empty data
  folder and a separate backup folder, then deploy the file as-is with Dockhand or
  `docker compose up -d`. The one-shot `prepare` service refuses any folder that is neither empty
  nor this installation, and `migrate` initializes the schema, leaves a current one unchanged, or
  upgrades from the previous release after writing and verifying a dump in the backup folder.
- The first owner can be created once from `FLORABASE_OWNER_LOGIN` and `FLORABASE_OWNER_PASSWORD`;
  remove them after the first sign-in. The offline bootstrap and reset commands remain.
- The backend image includes the PostgreSQL 18 client tools used for the pre-upgrade dump.
- The release carries `compose.yaml`, `RELEASE.md`, `release-manifest.json` (schema version 3),
  the PostgreSQL SBOM and the source archive.
- Backend dependency updates: FastAPI 0.163.2, psycopg 3.3.9, pwdlib 0.4.2, pydantic-settings
  2.16.3, python-multipart 0.0.34 and SQLAlchemy 2.0.58 (#207).

### Removed

- The controller bundle (`florabasectl.py`, its `compose.yaml` and `florabase.env.example`) and
  `portable-compose.yaml`. A `v0.1.0-beta.6` installation moves to the new layout through its
  paired backup and the [isolated restore](docs/installation.md#isolated-restore).

## v0.1.0-beta.6 — 2026-11-21

Prerelease of the private beta series: changes since `v0.1.0-beta.5`. The GitHub Release carries
the same asset set as beta.5 plus the portable Compose asset, with digest-pinned linux/amd64
images including PostgreSQL `18.6-alpine-florabase.3`.

### Added

- Portable Docker Compose distribution: a three-service `portable-compose.yaml` release asset with
  explicit schema initialization, upgrade, paired backup and isolated restore (#161). See the
  [installation guide](docs/portable-installation.md), completed in #184.
- Owner password change in Settings → Account, and an offline password reset command for the
  portable installation (#179).
- Cuttings: vegetative material lots and rooting attempts. Delivered and still being finished
  for v1.0.0 (#167).
- Material ancestry explorer, phenology observations in the Journal, operator-managed botanical
  synonyms and installation as a web app (#167).
- Accepted-name correction with retained name history (#165).
- Plant height measurements with correction history (#163).
- Explicit date choice for Journal entries: Today, Another date or Date unknown; and a work-first
  Today page (#177).
- A collection onboarding guide and CSV templates for a first import (#159).
- After a session expires, a sign-in dialog keeps unsaved edits in place; a failed save is never
  repeated automatically and is retried with Save once signed in again as the same owner (#199).
- The bundled web server sends security headers, including a Content-Security-Policy (#200).
  Operators who put their own reverse proxy in front should check that it does not add a
  conflicting policy.

### Changed

- Date fields never fill in a missing year, month or day; an incomplete date must be completed
  or cleared before saving (#177).
- WCVP v16 is the default source for native-range enrichment; v15 stays available (#174).
- The reviewed WGSRPD crosswalk covers more regions (#175).
- Backend and frontend dependency updates (#169, #171).
- New Florabase logo, favicon and web-app icons (#186).
- A new Journal entry opens with Today selected; Another date and Date unknown stay available (#192).
- Cuttings: the Journal shows rooting observations and links back to the rooting attempt (#195).
- The frontend image is based on nginx 1.30.7 (#198), and the PostgreSQL image is
  `18.6-alpine-florabase.3` with updated Alpine packages (#196, #202).

### Fixed

- Merging duplicate botanical identities while another change is being saved can no longer
  leave a record pointing at the merged identity (#185).
- On an empty database, creating a Plant or Plant group links to Botanical identities when a
  first identity is needed (#192).
- Directories stay scrollable on short and mobile screens, and Escape closes a reference picker
  before its parent dialog (#195, #199).

### Security

- The production backend no longer serves the generated API documentation and schema routes;
  only the sign-in, health and readiness API routes are reachable without signing in (#196, #200).
- The frontend base image moves to nginx 1.30.7 for nginx security advisories fixed in that
  release (#198). The PostgreSQL image adds Alpine fixes for Kerberos, libxslt and libxml2
  (#196, #202).

### Upgrade notes

- The database schema head moves from `20261013_0042` to `20261110_0047`. Apply it with the
  explicit upgrade command of your installation path after a paired backup; the application
  never migrates at startup.
- Installations from the `v0.1.0-beta.5` controller bundle upgrade with the controller's
  documented upgrade, or move to the portable stack through a paired backup and the
  [isolated restore](docs/portable-installation.md#isolated-restore) procedure.
- The PostgreSQL image changes from `18.6-alpine-florabase.1` (beta.5) to
  `18.6-alpine-florabase.3`. Switching the database image digest is separate database
  maintenance, and the controller refuses it during an application upgrade: take a paired backup
  first, as described in
  [the PostgreSQL image notes](docs/security/beta-distribution-001/postgresql-image.md).

## v0.1.0-beta.5 — 2026-11-08

Prerelease of the private beta series. The only prerelease with a published GitHub Release:
controller bundle (`compose.yaml`, `florabasectl.py`, `florabase.env.example`), release
manifest, release notes, source archive, PostgreSQL SBOM and digest-pinned linux/amd64 images.

- Recovered the release pipeline after the beta.4 publication attempt (#158).

## v0.1.0-beta.4 — 2026-11-08

Tagged; no GitHub Release is published for it.

- The distribution is rehearsed before publication (#155).
- Consolidated beta installation guidance (#156).

## v0.1.0-beta.3 — 2026-11-07

Tagged; no GitHub Release is published for it.

- Registry preflight reads GHCR manifests directly (#154).

## v0.1.0-beta.2 — 2026-11-07

Tagged; no GitHub Release is published for it.

- Completed the hashed lock of the release tools (#152).

## v0.1.0-beta.1 — 2026-11-07

Tagged; no GitHub Release is published for it. First beta tag of the single-owner application:
botanical identities and profiles, suppliers, orders, locations, seed lots, sowings, plants and
plant groups, Journal and History, Schedule, harvests and stored material, media, maps, taxonomy,
search, saved views, bulk moves, labels and CSV import/export, with the controller-based
image distribution.
