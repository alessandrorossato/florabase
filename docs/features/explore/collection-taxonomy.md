# Collection taxonomy — TAXONOMY-003

> Summary: Collection taxonomy tree backed by operator-installed local WFO snapshots (TAXONOMY-003).

`#/taxonomy` explores classification of represented BotanicalIdentities. **Taxonomy is classification**;
collection **Lineage** remains explicit recorded material ancestry. Classification does not establish
phylogeny, genetic distance, evolutionary branch lengths or divergence ages.

## Source and explicit association

[Source GO and schema](../../archive/TAXONOMY-003/taxonomy-003-source.md) pin official World Flora Online Plant List **2026-06**,
CC0, its archive SHA-256 and an independently reviewed biological-root boundary. Provision explicitly:

```bash
# Obtain the exact official archive using normal verified HTTPS; retain its actual retrieval time.
python -m florabase.taxonomy.snapshot /path/to/wfo_plantlist_2026-06.zip \
  /path/to/wfo-2026-06.sqlite --retrieved-at <actual-UTC-timestamp>
```

Set `FLORABASE_WFO_SNAPSHOT_PATH` to that SQLite file and mount its sibling `.sha256` validation seal
read-only. In UAT the optional files live in ignored `backend/src/.source-cache/` and are excluded from
Git and images. Normal startup, navigation and API reads make no WFO request and send no collection
data externally. Provisioning validates archive checksum/size/members/metadata, strict UTF-8/tabular
schema, identifiers/duplicates, reviewed ranks, exact parent and synonym references, root reachability,
cycles, controls and bounds. Validation failures leave the previous SQLite artifact untouched.
The index seal detects later byte corruption and is verified once per artifact identity per process;
requests use indexed reads, never reparse the archive. A source replacement can briefly be unavailable
until its matching seal exists; it cannot silently acquire different meaning.
The seal shows integrity, not provenance: use only an index this builder produced from the pinned
archive. Every connection also requires the exact schema the builder writes (tables `metadata` and
`taxa`, the `taxa` primary-key index and `search_taxa`; metadata `format_version` 1) and refuses
views, triggers, virtual tables or any other object before a query runs. It is read-only, with
SQLite defensive mode on and views, triggers, extension loading and untrusted schema functions
off ([SQLite reference-index hardening](../../security/beta-distribution-001/sqlite-reference-indexes.md)).

BotanicalIdentity Reference → Taxonomy searches at most 25 literal source-name prefix candidates.
Inspect scientific name, authorship, rank, accepted/synonym/unplaced status and complete classification;
**Confirm taxonomy link** is a separate operator action. Existing links are visibly replaced only by
explicit confirmation. No GBIF/WCVP ID conversion, crosswalk, fuzzy matching or local name correction.
Unplaced bare names have no classification and cannot be confirmed. A source synonym remains the exact
linked name; WFO's accepted concept provides its advisory classification. Assisted accepted-name
reconciliation, historical-name retention (`botanical_identity_names`), and explicit survivor
duplicate-identity merge are governed by [ADR 0007](../../decisions/0007-accepted-name-reconciliation.md)
(`TAXONOMY-001`) and never trigger automatically during WFO link confirmation.

The canonical `wfo_links` table stores one current relationship per identity, opaque WFO ID, UUIDv7
link version, confirmation timestamp, reviewed source/taxon/path evidence and identity update timestamp.
A writer locks the identity and compares both its update timestamp and the expected current link
version, including expected absence. Concurrent confirmation/unlink cannot silently overwrite a
changed relationship. Identity edits make placement unresolved until explicit review. Same-release
reprovision preserves meaning; a different release/checksum or changed path is unresolved, requiring
review. Source version mismatch never silently upgrades a relationship. Links are optional references
and follow deletion of an otherwise unused BotanicalIdentity; they never cascade collection records.

## Collection filters, counts and unresolved knowledge

Reuse `explore.service.filtered_projection` exactly, including EXPLORE-002's category qualification.
All represented / Living / Current / Historical and OR across Seeds / Sowings / Plants / Plant groups /
Stored material drive the same identity set for tree, search, totals, node detail and related peers.
No category selected means unrestricted. Living + Seeds is empty. Historical means no Current evidence
anywhere, with retained evidence in the chosen categories. Reference-only identities are excluded.

Every node counts **distinct represented BotanicalIdentities** below it. Several collection records
or a source-synonym association still contribute one identity per ancestor. Living is a subset of
Current; Historical is disjoint from Current. These are identities, not plants, quantities, source taxa
or occurrences. Only linked eligible taxa and connecting ancestors reach the browser. Parent edges
come from the reviewed source, never from scientific-name tokens or flat GBIF classification.

Search is literal case-insensitive substring over local scientific/common/cultivar display names and
source classification names, including genus/family and retained intermediate nodes. `%` and `_` are
literal characters. No provider search or source confirmation occurs per keystroke. Missing links,
stale identity evidence, missing placement and mismatched versions stay in **Unresolved taxonomy**
with a contextual source-link action. Optional source absence/corruption leaves the whole collection
and identity/profile workflows usable and explains source unavailability without guessed placement.

The catalogue, taxon pages and WFO name searches explain missing or preparing indexes where the
request was made. Open **Data sources** to inspect setup and use **Retry** or repeat the search.
Copy the error reference when one is available. If loading another catalogue page fails, retry
that page to keep the entries already loaded. A missing index still allows free-text names.

## Hierarchy, details and navigation

The page has two views of the same classification, **List** and **Tree** (`TAXONOMY-UX-001`), with the
same tabs (**Classified**, **Needs review**), the same levels, **Expand all** and **Collapse all**.
Both show the main ranks, any rank where the collection branches, and the selected taxon. Other
intermediate ranks are left out, never removed from source evidence or counts; the filter **Show
every source rank** restores them. When a level is left out, its children hang from the nearest level
shown. Photos appear from species down only, and the filter **Show species photos** hides them.

The list uses nested lists with native buttons, `aria-expanded`, `aria-pressed` and visible focus.
Families start open, orders and genera start closed. The tree draws at most 240 taxa; **Expand all**
opens a larger one level by level. It starts at a readable size, from the left edge when it does not
fit; zoom, fit and fullscreen are in the corner of the canvas. Expansion is transient.

The details panel shows the rank, the name, the path, and **In your collection**: the identities of
that taxon with All, Living, Current and Historical, under the filters in use. With no taxon selected
it lists the whole collection. **Show only this branch** limits both views (`branch`). Author, WFO
identifier, release and every source rank are under **Source details**. Closing the panel clears the
selection. Back restores both. On a phone the details open in a bottom sheet, from a tap
or from a link that names a taxon; a new search does not reopen a closed sheet.

The **More** menu holds Recheck all, Browse catalogue, **How the levels work** (`#/taxonomy/levels`)
and the source release, licence and checksum. A source that is missing, preparing or broken is still
reported on the page.

### Taxon reading pages and levels guide (`TAXONOMY-007`)

Every accepted **order**, **family** and **genus** on the valid confirmed WFO classification path of
the owner's active (non-merged) botanical identities has a reading page at `#/taxonomy/<wfo-id>`,
backed by `GET /api/v1/taxa/{wfo_id}` and `PUT /api/v1/taxa/{wfo_id}/article` (internal API,
advertised to native Android clients via the `taxon-pages` capability in `/api/v1/system/info`).
The page shows the classification path, the saved Wikipedia article by topic (fetched via Wikidata
P7715 by the automatic round or on demand by the owner, never on read), a short "What is a …?"
explanation, the owner's groups below and beside it, and WFO/Wikipedia attribution. Opened pages are
cached for offline reading.

Entry points are **Read about \<name\>** in the Taxonomy details panel and phone sheet, the taxon
names in **Where it belongs** on a species' **About** tab, and **How the levels work** in the
Taxonomy **More** menu. No new top-level navigation item is added; **Taxonomy** stays active in the
side panel. `#/taxonomy/levels` explains order, family, genus, species and cultivar with an example
from the collection (or a fixed example when empty or offline) plus shorter notes on subfamily,
tribe, subspecies, variety, form and hybrid.

BotanicalIdentity
shows a read-only full source breadcrumb and View in Taxonomy navigation. Related in my collection
orders Same source taxon, Same genus, Same family, Same order, then deterministic display label/UUID.
Those are classification labels, with no genetic-distance claim. The identity panel explicitly uses
All represented and unrestricted categories; identity API callers can request the same scope/categories/
search as the tree. Missing/stale links preserve local identity usability.

URL keys: `scope`, repeated canonical-order `record`, literal `q`, selected `taxon`. Back/Forward and
refresh restore them. An ineligible selected node remains visibly missing; filters are never broadened.
Selection and expand/collapse do not trigger provider calls. Search changes replace URL history;
filter/selection changes create navigable history entries. Expansion, scroll and hover are not saved.

**Saved Views deliberately deferred.** The narrow educational workspace's filter/selected-node URL is
shareable locally and persistent across refresh. VIEW-001 was audited; a new private surface would
require another durable contract/migration for convenience rather than an essential current workflow.
This increment adds only the durable source relationship migration, not a Saved View surface.

## API and bounds

Authenticated local reads:

- `GET /api/v1/explore/taxonomy/tree`: `scope`, repeated `record` (max 5), `q` (max 200).
- `GET /api/v1/explore/taxonomy/nodes/{source_taxon_id}`: identical filters, filtered 404 when absent.
- `GET /api/v1/botanical-identities/{uuid}/taxonomy`: source/link/breadcrumb and represented related peers;
  same filters accepted, default All represented/unrestricted categories.
- `GET /api/v1/botanical-identities/{uuid}/taxonomy/candidates?q=...`: explicit local prefix search,
  2–200 characters, at most 25 results and source paths.
- `PUT .../taxonomy/link`: owner/Origin/CSRF, exact source ID/checksum, identity update timestamp and
  expected link version. `DELETE .../taxonomy/link?version=...`: same write guards and version check.

Tree/node detail use at most two PostgreSQL SELECTs (shared filtered collection projection + link batch),
independent of identity or ancestor count. One recursive SQLite CTE reads the union of required source
paths; local metadata reads are constant. No source query per ancestor. Eligible sets over **5,000**
identities fail explicitly with a narrow-filter instruction; no silent truncation. Hierarchy depth is
bounded to 64, fetched union to 100,000 nodes, installed index to 1 GB. The whole source is never shipped.

## Bulk taxonomy recheck (`TAXONOMY-004`)

**Recheck all** is available in the **More** menu of **Explore → Taxonomy** (defaulting to represented identities) and in
**Settings → Data sources** under World Flora Online (defaulting to all active identities, including
reference-only catalogue entries). It is hidden in read-only demo mode.

Recheck runs in two steps: a read-only **Preview** (`POST /api/v1/taxonomy/recheck/preview`) followed
by an operator-confirmed **Apply** (`POST /api/v1/taxonomy/recheck/apply`, bound to the preview by a
stateless session HMAC token). Every checked identity receives one outcome:

- **`ok` (Already resolved):** The identity already has a valid, up-to-date WFO link and nothing
  can be done automatically for WCVP. Nothing to change.
- **`refresh` (Refresh outdated WFO links):** The identity is already linked to a WFO taxon that
  still exists in the current snapshot with the same accepted/synonym status and classification, and
  only the stored evidence is outdated (for example after updating the WFO snapshot). Apply re-confirms the same taxon with fresh evidence, preserves the original confirmation
  `method`, and records `last_recheck`.
- **`link` (Link unlinked exact matches):** The identity has no WFO link and the local matcher finds
  exactly one unambiguous accepted WFO match (never fuzzy matches, homonyms, synonyms, cultivars, or
  synthetic Golden fixtures). Apply confirms the new WFO link with `method = "bulk_recheck"`. If
  newly linked identities are also eligible for WCVP, the summary shows how many can now be linked to
  WCVP and offers **Recheck again**.
- **`wcvp` (Link missing WCVP records):** The identity's WFO link is already resolved, WCVP v16 is
  available, and a unique exact WCVP match exists without a confirmed WCVP link (for example clearing
  a catalogue "Needs review" badge). When WCVP lists the exact name more than once, its single accepted
  record is linked if name and author agree with the linked WFO taxon. Apply confirms the WCVP link and applies mapped native ranges
  only when the identity's native range is currently empty ([ADR 0016](../../decisions/0016-catalog-auto-enrichment.md)).
- **`review` (Needs manual review):** Anything ambiguous or changed—such as a WFO synonym, homonyms,
  a name edited since confirmation, a cultivar, a cross-source disagreement, or no match in the
  installed snapshot. Preview explains why in plain language, lists up to three candidate taxa, and
  links directly to the identity's Taxonomy panel (`?tab=taxonomy`) so the operator can inspect and
  confirm or reconcile the name manually ([ADR 0007](../../decisions/0007-accepted-name-reconciliation.md)).
- **`excluded` (Excluded from WFO):** The owner excluded WFO on this identity. Recheck leaves it alone;
  the row appears only when there are such identities.
- **`unavailable`:** The local WFO reference index is missing or still being prepared; Preview
  reports this once with no rows and no changes can be applied.

Bulk recheck commits **per identity** (so a concurrent edit on one identity marks only that row
`skipped_changed` without rolling back others) and **never** changes scientific, cultivar, or common
names, merges identities, deletes links, or overwrites non-empty native ranges.

## When a link goes out of date (`TAXONOMY-005`)

A confirmed link is **stale** only when the identity's scientific or cultivar name differs from the
name that was confirmed (case and spacing are ignored). The confirmation stores both names in the
evidence (`identity_scientific_name`, `identity_cultivar_name`). Editing common names, synonyms,
photos or any other field never outdates the link. Evidence saved before this change has no stored
names: it is stale only when the identity was edited later and its name differs from the linked
taxon, so an earlier change of the cultivar name alone is accepted as it is. No migration is
involved, and the refresh below adds the missing names without changing anything else in the link.

Links outdated for a harmless reason are refreshed without the owner, only where **Recheck all**
would say `refresh`: after the WFO source becomes ready, after **Refresh all sources**, and in the
background after the taxonomy tree is read. Each link is its own commit under the same version
checks as a manual confirmation, so a concurrent edit always wins. `method` is preserved and
`last_recheck` records the run. This refresh never edits the
identity; the WFO step of **Refresh all sources** may still fill an empty authorship, as before. A
refresh never creates or moves a link and never touches a review
case, an excluded or switched-off source, a synthetic Golden link, or a read-only demo.

A formatting-only difference between WFO and WCVP does not block a refresh; a real disagreement does,
also when only the WFO release changed.

The panel of an identity that needs review opens with its scientific name already searched. For an
outdated link the current taxon is listed first (after a rename only while its WFO release is still
the installed one); when it still has the same name it is also preselected, with **Confirm** available. After a rename, or without a link, nothing is preselected.

Migration `20261009_0040` follows `0039`, adds only `wfo_links`. Empty downgrade/reupgrade preserves
other domain state. Downgrade takes an exclusive writer lock and refuses if confirmed links exist,
preventing loss of operator review evidence. No migration occurs at app startup.

[Implementation and UAT evidence](../../archive/TAXONOMY-003/taxonomy-003-handoff.md). Broad cross-application product/visual
review remains a future operator checkpoint. TAXONOMY-001/002, PHYLOGENY-001 and BOTANY-003/004
keep their separate planned ownership.
