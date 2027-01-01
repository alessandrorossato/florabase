# Optional reference data

Florabase is designed to work completely offline and without any external botanical datasets
installed. When you want richer botanical context, your instance operator can optionally provide
local reference snapshots or enable external lookups.

## What works without optional reference data

Every core feature in Florabase works out of the box on a fresh installation without any optional
reference files:

- Creating and editing **Botanical identities**, writing a **Botanical profile**, and recording
  manual **Native ranges** (using the built-in world countries and regions or your own local
  places).
- Managing **Suppliers**, **Orders**, **Seed lots**, **Sowings**, **Cuttings**, **Plants**, **Plant
  groups**, **Harvests**, **Stored material**, and **Locations**.
- Recording **Journal** entries, uploading **Photos**, scheduling work in **Schedule**, tracing
  **Lineage**, printing **Labels**, and using **Import / Export**.
- Viewing **Explore** → **Geography** → **Collection origins** and **Native ranges** on the built-in
  offline world basemap (Natural Earth boundaries).

## What optional reference data adds

When optional reference sources are available, they enrich **Botanical identities** and the pages
under **Explore**:

- **World Flora Online (WFO)** local snapshot: enables local taxonomy matching, accepted names, and
  classification browsing in **Explore** → **Taxonomy** and on the **Reference** tab of a
  **Botanical identity** (including single-identity **Recheck**).
- **Kew WCVP** local index: provides reviewable native-range proposals on a **Botanical
  identity** and in **Explore** → **Geography** → **Native ranges**, reviewable **Origin &
  distribution** proposals (`geographic_area`, CC BY 3.0) on a **Botanical identity**'s
  **Reference** tab, and display-only **Reference traits** (**Life form** and **Climate**) read
  directly from the local index without copying them into your profile text.
- **GBIF** online lookup: lets you explicitly search and confirm a GBIF reference link on a
  **Botanical identity** and save a regional occurrence density grid for one species at a time in
  **Explore** → **Geography** → **Species distribution**. **Load from GBIF** (or **Refresh**) sends
  GBIF a series of small requests, more for a widespread species, and stops after about 25 seconds;
  afterwards the map opens from the saved grid without contacting GBIF. Five colour classes, drawn as
  smooth areas, show how many occurrence records fall in each cell (about 28 km wide at mid latitudes,
  or 55 km in grids saved before `v0.1.0-beta.18`); record density is not plant abundance and blank cells do not prove absence. Grids
  older than 30 days are marked as possibly outdated, but are never refreshed automatically. With
  **Online sources** off the saved grid stays visible and **Refresh** is disabled. **Clear** removes
  the saved grid.
- **OpenStreetMap tiles**: adds an optional street-level basemap when zooming in on provenance sites
  in **Explore** → **Geography** → **Collection origins**, and on the map where you place a provenance
  site (**Detailed online map**).

In every case for existing or manually created identities, external or snapshot data is
**proposal-based**: a reference source proposes a link or range, and you decide whether to confirm
it. Nothing overwrites your own collection records or manual notes automatically.

## Browsing the local botanical catalogue

When the local WFO snapshot is installed, you can open **Browse catalogue** from **Explore** →
**Botanical identities** or **Explore** → **Taxonomy** to search all names in WFO or drill down
through **All families › Family › Genus › Taxa** completely offline.

Selecting one or more taxa and choosing **Add to collection** uses a narrow, documented exception
to the manual proposal rule ([ADR 0016](../decisions/0016-catalog-auto-enrichment.md)):

- Because you explicitly picked the WFO taxon for a brand-new identity, Florabase confirms its WFO
  link automatically (synonyms resolve to their accepted WFO taxon, and cultivars are never created
  from the catalogue).
- If the local Kew WCVP v16 index is installed and the deterministic matcher finds an exact,
  conflict-free accepted match, Florabase links WCVP and — when **Fill from local reference data**
  is kept enabled — applies mappable native places (when empty) and fills **Origin & distribution**
  (when empty and available in WCVP) with full provenance.
- When Kew lists the name more than once, Florabase links it only if exactly one of those entries is
  accepted and its name and author agree with the WFO taxon.
- Other ambiguous, conflicting, unmapped, or higher-rank WCVP cases never guess: the identity is still
  created with its confirmed WFO link and marked with a **Needs review** badge whenever WCVP v16 is
  ready, so you can choose the Kew name yourself: **Choose the Kew name** opens the search
  with the plant's name filled in.
- Existing identities with the same scientific name are never duplicated or overwritten; they appear
  as conflicts with an optional **Link this identity instead** action.
- Every link or applied range can be undone at any time with the standard **Unlink WFO**, **Unlink
  WCVP**, and **Native range** removal controls.

## Automatic sources when you add an identity

When you save a new botanical identity, Florabase looks it up in every active source on its own:
first World Flora Online (accepted name and classification), then Kew WCVP (native range and
origin). It fills only empty fields and links only certain matches. A cultivar is linked to its
species, and when several names match but only one is accepted, that one is used. When World Flora
Online lists every exact match for a name as **unplaced** (it has not decided yet whether the name
is accepted), Florabase does not ask you to review WFO and checks Kew WCVP directly: if Kew has
one exact accepted match without conflicts, Florabase links Kew and fills empty native ranges,
origin, and Kew data. A Kew link confirmed by hand is also used even without a WFO link.

Anything doubtful (two accepted names, a synonym, a spelling that is close but not equal) is not
applied: the identity appears in **Taxonomy → Needs review** with the reason in plain words. Open it
and the name is already searched: pick the right match and confirm, or edit the name and search
again.

A confirmed link asks for a new review only if you change the scientific or cultivar name. Editing
common names, synonyms or photos does not affect it, and after a World Flora Online update the
links that are still valid are refreshed on their own.

On the identity's **Reference** tab, **Sources** shows one line per source: linked, not found, to
review, not available (the dataset is not loaded yet), or excluded. **Refresh all sources** runs
them again. Under **Advanced options** you can exclude a source for that record only; refreshes
and Recheck all then leave it alone. **Settings → Data sources → Automatic sources** switches a
source off for the whole collection.

## About a species

The **About** tab of a botanical identity is there to read. It shows the Wikipedia article of the
species in your first configured language that has one, arranged by topic. **On this page** jumps to
a section, and sections Florabase does not recognise are under **More from the article**. Sections
are arranged by topic in English, Italian, French, German and Spanish; articles in other languages
are complete but mostly under **More from the article**. For a cultivar, the tab shows the article
about its species and says so.

The article needs [online enrichment](#online-sources). Florabase saves it on your server; opening
the tab makes no request, and the app can show it offline.

You do not have to ask for it. While the server runs, Florabase looks up one species at a time: first
those without an article, then those whose article was saved more than 90 days ago. It checks at most 50
species a day, pauses between requests, and waits when Wikipedia asks it to. After a failure it tries that
species again a week later; when Wikipedia has no article, after 90 days. The species must have a link
to World Flora Online or GBIF, because that is how Florabase finds its article. For a species that was
never looked up online, it also adds missing common names. It never changes the profile description,
your notes, or which article you picked.

## Reading about orders, families and genera

From **Explore → Taxonomy**, selecting an order, family or genus offers **Read about \<name\>** in
the details panel (or phone sheet). You can also open the same pages by clicking the order, family
or genus names in **Where it belongs** on a species' **About** tab.

Each page shows where the group sits in the classification, the Wikipedia article arranged by topic,
a short explanation of that level, and the plants or subgroups you hold in it. Reading a page never
contacts Wikipedia; the automatic round fetches articles in the background (sharing the 50-per-day
limit with species), or you can use **Get the article from Wikipedia** when online sources are on.
Pages you have opened stay readable offline.

Open **How the levels work** from the Taxonomy menu (`…`) for a short guide to order, family, genus,
species, cultivar, and secondary levels such as subfamily, tribe, subspecies, variety, form and
hybrid.
Switching off **Wikipedia** in **Settings → Data sources → Automatic sources** stops it for the whole
collection, and excluding Wikipedia on the **Reference** tab stops it for one identity.

**Get the article** and **Check for a newer version** ask at once. If that fails, the saved version stays.

If the article says little or is not the right one, press **Use a different article** and write its
title or paste its address. For example, the English article *Olea europaea* is short, while
*Olive* is complete. Florabase keeps to your choice when it updates; **Use the automatic article**
goes back. When you choose several languages in **Settings → Data sources → Automatic sources →
Languages**, Florabase saves the article in each of them when one exists, and shows an **Article
language** switch at the top of **About** whenever a species has more than one. Saved languages
switch at once, offline too; a language added later is fetched when you press its button or on the
next refresh or automatic check. Nothing is translated by a machine.

**Where it belongs** explains the order, the family and the genus in a sentence or two each. It
needs a confirmed World Flora Online link. For an identity you already had, press **Refresh all
sources** once.

You cannot edit the article. **My notes** is your own text about the species: only you change it, and
a new version of the article never touches it. Notes are included in the data export and in backups.
When you merge two identities, their notes are joined.

Uses in medicine and food are what the article reports. They are not advice, and a missing warning
does not mean that a plant is safe.

## Online sources

Online automatic enrichment is **off by default** so Florabase stays completely offline until the
owner turns it on. After sign-in, the owner is shown a one-time prompt explaining online enrichment
with **Turn on** and **Not now** buttons; non-owner members and read-only visitors never see it.

When online enrichment is enabled, saving or refreshing a botanical identity runs four online
sources in the background after the local WFO and WCVP checks finish:

- **GBIF** — links a single exact, accepted `Plantae` taxon so the species occurrence map works.
- **Wikidata** — matches by confirmed WFO ID (`P7715`) or the key of the GBIF link and adds missing
  common names for your configured languages.
- **Wikipedia** — fills an empty profile **Description** from the plain-text article summary in the
  first configured language that has an article, storing the `CC BY-SA 4.0` licence and article
  attribution. It also saves the whole article in each configured language that has one for the
  identity's [About](#about-a-species) tab.
- **Wikimedia Commons** — fetches file metadata only and stores a **photo suggestion** in the
  identity's **Sources** panel showing the thumbnail, author, and licence. Nothing is downloaded or
  attached automatically; press **Add as photo** to attach it or **Dismiss** to clear it.

**What is sent:** Florabase sends only botanical scientific names and public taxon identifiers
(WFO IDs, GBIF taxon keys, Wikidata QIDs, and public Wikipedia/Commons titles). Collection records,
locations, notes, cookies, and personal data are never sent. Requests are signed with the Florabase
version and `https://florabase.eu`; only if whoever runs the server has set a
[contact for online sources](../operate/deployment.md#contact-for-online-sources) is that contact
sent too. When you view a Wikimedia Commons
photo suggestion in the Sources panel, its preview thumbnail loads directly from Wikimedia in your
browser.

**How to change or turn it off:** Open **Settings → Data sources → Automatic sources** at any time
to switch **Enable online enrichment sources** on or off, choose your preferred **Languages** by
name (up to 10, in preference order), or turn individual sources off. You can also exclude any
source on a single identity under **Reference → Sources → Advanced options**.

## Managing enrichment across your collection

Open **Explore → Enrichment** to inspect enrichment status across every botanical identity at once,
including species added through Quick add or CSV import (which start as **Never checked**).

- **Overview** shows one column per registered source with status chips and last-checked times on
  hover or focus. Filter by source, status (including **Never checked** and **Excluded**), or text
  search; filters stay in the URL.
- **Bulk run (owner only):** select individual species or choose **Run on all N matching** to run
  active local sources and schedule active online sources in batches of 100 with a progress bar,
  **Cancel** between batches, and an outcome summary.
- **To review** lists every waiting review item with its plain reason, links to the identity's
  **Sources** panel and to **Taxonomy → Needs review** for WFO items, and **Add as photo** /
  **Dismiss** buttons for Wikimedia Commons photo suggestions.

**No decisions waiting** means the queue is empty. Check **Overview** for the last result of each
source, including unchecked or excluded identities. If a source is enabled but unavailable, the
queue shows the reason when known. If a filter hides all pending decisions, use **Clear filters**
to see them again.

## Upgrading the local Kew WCVP index (`BOTANY-003`)

To store `geographic_area`, `lifeform_description`, and `climate_description`, Florabase extends
the local WCVP SQLite index layout (both v16 and v15). No data in PostgreSQL changes. When
rebuilding a prior index of the same release, Florabase preserves its original retrieval metadata,
so existing confirmed WCVP links and applied native ranges stay valid without re-confirming.

- **Automatic mode (`FLORABASE_REFERENCES_SETUP=auto`, default):** after upgrading, Florabase
  re-downloads Kew WCVP v16 once (~88 MB) and rebuilds the index in the background (~25 s build /
  ~53 s total measured on desktop hardware; a NAS may be slower and take a few minutes). Native
  ranges and the catalogue's WCVP step show **preparing** until the new sealed index (~933 MiB)
  swaps in atomically.
- **Manual or `FLORABASE_REFERENCES_SETUP=off` setups:** existing v16 or v15 indexes show
  unavailable until rebuilt in place with one command (replacing `<path>` with your index path):
  - WCVP v16: `docker compose exec backend python -m florabase.native_range_enrichment.snapshot <path> --version 16`
  - WCVP v15: `docker compose exec backend python -m florabase.native_range_enrichment.snapshot <path> --version 15`
  (Pass `--archive /path/to/wcvp.zip` to rebuild offline from a local archive — `--retrieved-at` is
  preserved automatically when upgrading a legacy index in place; if seal verification is enabled
  for a custom v16 path, regenerate the `.sha256` sidecar.)

## Checking which sources are used

To see the reference sources Florabase supports, what each one is used for, how it is reached, and
its licence, open **Settings** → **Data sources** in the left rail.

When a botanical identity is linked to Kew WCVP, Florabase also shows Kew's read-only synonyms on
**Overview** under **Synonyms & former names** (collapsed to the first five, with **Show all**) and
the countries where Kew lists the species as introduced in a separate **Introduced in** list and
patterned layer on the identity's native-range map. Searching for any Kew synonym (such as
*Lycopersicon esculentum* for tomato) finds the identity in global search, the Identities directory,
and Enrichment. Everything comes from the local WCVP snapshot; identities linked earlier pick up
the data at the next WCVP refresh (**Refresh all sources**). A link confirmed on an older Kew release
stays as it is and shows none of this until you confirm it again on the installed release.

<!-- TODO(DOC-04 screenshot): Settings Data sources screen showing the Sources in use table -->

## Where the operator sets it up

When the operator's `compose.yaml` sets `FLORABASE_REFERENCES_SETUP=auto` (as the shipped one
does), Florabase downloads and prepares the WFO and WCVP indexes automatically in the background
after start-up; **Settings** → **Data sources** shows their status while they are being prepared.
Otherwise the operator installs these snapshots manually. Enabling optional map tiles is also
configured by the operator who runs the Florabase server. See [Optional botanical reference
datasets](../installation.md#optional-botanical-reference-datasets) in the installation guide for
setup details. Once the local WFO data is installed, the **Scientific name** field in **Create a
botanical identity** also suggests matching names as you type (see [Your first
hour](first-hour.md#create-the-botanical-identity)).

Next, continue to **[Troubleshooting](troubleshooting.md)** for solutions to common everyday
questions.
