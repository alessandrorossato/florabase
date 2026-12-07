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
- **Kew WCVP** local native-range index: provides reviewable native-range proposals on a
  **Botanical identity** and in **Explore** → **Geography** → **Native ranges**.
- **GBIF** online lookup: lets you explicitly search and confirm a GBIF reference link on a
  **Botanical identity** and load occurrence density evidence for one species at a time in
  **Explore** → **Geography** → **Species distribution**.
- **OpenStreetMap tiles**: adds an optional street-level basemap when zooming in on provenance sites
  in **Explore** → **Geography** → **Collection origins**.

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
- If the local Kew WCVP v16 index is installed and the deterministic matcher finds a unique, exact,
  conflict-free accepted match, Florabase links WCVP and — when **Apply WCVP native range (when
  empty)** is kept enabled and mappable native places exist — applies the native range with full
  frozen proposal provenance.
- Ambiguous, conflicting, unmapped, or higher-rank WCVP cases never guess: the identity is still
  created with its confirmed WFO link and marked with a **Needs review** badge whenever WCVP v16 is
  ready, so you can review and confirm WCVP manually.
- Existing identities with the same scientific name are never duplicated or overwritten; they appear
  as conflicts with an optional **Link this identity instead** action.
- Every link or applied range can be undone at any time with the standard **Unlink WFO**, **Unlink
  WCVP**, and **Native range** removal controls.

## Checking which sources are used

To see the reference sources Florabase supports, what each one is used for, how it is reached, and
its licence, open **Settings** → **Data sources** in the left rail.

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
