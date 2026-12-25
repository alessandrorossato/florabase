# ADR 0024: Online enrichment sources behind one owner switch

Status: accepted (`ENRICHMENT-006`, batch 17d2). Extends [ADR 0022](0022-automatic-enrichment-sources.md).

## Context

[ADR 0022](0022-automatic-enrichment-sources.md) established a pluggable automatic enrichment
registry for local datasets (`wfo`, `wcvp`) and deferred online sources (GBIF, Wikidata, Wikipedia,
and Wikimedia Commons) to a dedicated increment behind a single owner switch that is off by default.
Self-hosted installations must remain completely offline unless the owner explicitly opts in, and
saving a botanical identity must never block on external network latency or lose user-entered data.

## Decision

1. **Registry order and deterministic rules.** Four online sources (`kind="online"`) join
   `enrichment_sources.registry.SOURCES` after `wfo` and `wcvp`:
   - `gbif`: when the identity has no `external_taxon_links` row, queries GBIF by scientific name
     (plus authorship when present) and links only a single exact, `ACCEPTED`, kingdom-`Plantae`
     match via the existing `external_botany` link service so occurrence maps work. Synonyms,
     fuzzy matches, non-Plantae matches, and multiple candidates become `needs_review`; no match
     becomes `not_found`. A link of the present name is never replaced. Since `20261224_0066` a link stores the
     identity name it was confirmed for: after a rename it needs review, no map is read through it, and
     the same strict match for the new name replaces it. An accepted-name correction carries it along.
   - `wikidata`: queries Wikidata `haswbstatement` by confirmed WFO ID (`P7715`), falling back to
     GBIF taxon key (`P846`) when WFO is unlinked. Zero items become `not_found`; more than one
     becomes `needs_review`. On a single item, fills common names (`source='wikidata'`) only for
     configured languages (`online_enrichment_languages`, default `["en"]`) where the identity
     currently has no common name, using `P1843` taxon common names first and falling back to the
     item label (skipping labels identical to the scientific name). Stores the matched QID (plus
     sitelinks and `P18` filename) in `enrichment_source_states.details` for reuse.
   - `wikipedia`: picks the first configured language with a sitelink on the linked Wikidata item
     and fills an empty profile `description` from the Wikipedia REST `page/summary` plain-text
     extract, trimmed to the field limit at a sentence boundary. Stores immutable field-level
     provenance (`provider='wikipedia'`, `CC BY-SA 4.0` + URL, `"From the Wikipedia article
     '<title>'"`, article URL, language, and revision ID as version). Disambiguation pages or
     missing sitelinks become `not_found`; non-empty descriptions are never overwritten.
   - `commons`: never downloads or attaches files automatically because Wikimedia Commons licences
     vary per file. When the identity has no cover image and the Wikidata item has `P18`, fetches
     only Commons `imageinfo` metadata (author, licence, file page URL, thumbnail URL) and stores a
     `needs_review` suggestion (`reason_code='photo_suggestion'`). Pressing **Add as photo** in the
     Sources panel attaches an external cover reference through the existing ATTACHMENT-005 /
     MEDIA-FETCH-001 flow with attribution and licence; **Dismiss** marks the suggestion handled.

2. **One owner switch (off by default) and one-time prompt.**
   Migration `20261213_0060` adds `application_settings.online_enrichment_enabled` (`boolean NOT NULL
   DEFAULT false`), `online_enrichment_prompted_at` (`timestamptz NULL`),
   `online_enrichment_languages` (`varchar(3)[] NOT NULL DEFAULT '{en}'` with a per-code regex check
   matching `^[a-z]{2,3}$`), and `enrichment_source_states.details` (`jsonb NULL`). Online sources
   run only when both the owner switch and their per-source switch are enabled; with the owner
   switch off, `availability()` returns `online_disabled` and zero outbound requests are made.
   Because Florabase has no web first-setup wizard, the owner sees a one-time post-sign-in dialog
   explaining what online enrichment does, which services are contacted, and that only scientific
   names and public taxon IDs are sent. Both **Turn on** and **Not now** record
   `online_enrichment_prompted_at` through an owner-only endpoint. Non-owner members and read-only
   visitors never see the prompt and receive `403` on writes. Settings → Data sources exposes the
   switch and languages at any time.

3. **Background execution and Wikimedia etiquette.**
   Identity creation and **Refresh all sources** run local sources synchronously in the request and
   then schedule online sources via FastAPI `BackgroundTasks` using an independent database session
   (`Session(get_engine())`), never reusing the request session. The Sources panel displays
   "Checking…" and polls boundedly until state rows arrive. Requests use the existing
   `botanical_provider_*` timeouts, send no cookies, credentials, or user data, use the
   User-Agent `Florabase/<version> enrichment (+https://florabase.eu)`, which names the shared
   software and not the installation unless its operator adds a contact (amended 2026-12-22 below),
   serialise requests within a run with a small
   delay, and treat timeouts, connection errors, HTTP 5xx, and HTTP 429 (`Retry-After`) as
   `unavailable` with no tight retry loop. Unexpected exceptions become `failed`; the next source
   always runs.

4. **Extended checks and guarded downgrade policy.**
   Migration `20261213_0060` extends `ck_botanical_identity_common_names_source` to allow
   `'wikidata'` and `ck_bpfa_provider` to allow `'wikipedia'`. Downgrading to `20261212_0059`
   restores the previous check constraints only when no `botanical_identity_common_names` row uses
   `source='wikidata'` and no `botanical_profile_field_applications` row uses `provider='wikipedia'`;
   otherwise the downgrade refuses with a clear error so user-visible provenance and common-name
   records are never silently deleted or left violating constraints.

## Consequences

- Fresh and upgraded installations stay offline until the owner explicitly opts in.
- Saving an identity remains as fast as local WFO/WCVP lookups; online enrichment completes
  asynchronously in the background.
- All new endpoints remain internal (outside the API-001 stable subset).
- Reverting `20261213_0060` after online data has been stored requires removing or reassigning
  `wikidata` common names and `wikipedia` profile provenance records first.

## Amendments

- **2026-12-20 (`ENRICHMENT-008`):** Cultivar identities with an exact accepted species match in
  WCVP now auto-link to that species (`_relaxed_wcvp_candidate`) under the same guards as WFO
  (no cross-source disagreements, no authorship mismatch, non-synthetic, `exact_literal`).
  When a local dataset transitions from `preparing` or `dataset_missing` to `ready` under
  `references_setup=AUTO`, `ReferenceSetupCoordinator` triggers a batched background re-run on the
  shared serial worker (`actor=None`, `user_id=None`), cascading WCVP and online sources when WFO
  links and the online switch is on.
- **2026-12-24 (`ENRICHMENT-009`):** GBIF now answers with Catalogue of Life keys (such as `G6RG`),
  which Wikidata holds under `P10585`; only the older numeric keys are `P846`. The `wikidata` source
  picks the property from the shape of the key. A MediaWiki answer with status 200 and an `error`
  (for example a busy search) is `unavailable`, no longer `not_found`. Whole articles are described in
  [ADR 0027](0027-species-articles.md).
- **2026-12-22 (`ONLINE-CONTACT-001`):** the User-Agent names the project site,
  `https://florabase.eu`, instead of the maintainer's GitHub repository, so no personal account name
  is sent. An operator may set `FLORABASE_ONLINE_CONTACT` (an email address or an `https://` URL,
  empty by default) to be reachable directly; Wikimedia's policy asks clients for a way to contact
  them. It is then sent as `Florabase/<version> <purpose> (+https://florabase.eu; <contact>)` with
  every request to GBIF, Wikidata, Wikipedia and Wikimedia Commons, which **does** identify the
  installation to those services. The same rule covers GBIF lookups and distribution grids
  (`botanical-reference`, `occurrence-grid`) and local image copies (`media-copy`). Image copies can
  target any host, so they add the contact only for HTTPS requests to `wikipedia.org` and
  `wikimedia.org` hosts, checked again after each redirect. The value is an environment setting, not
  a database field: it belongs to whoever runs the server, and needs no migration. A value that could
  end the header or its comment, or is longer than 200 characters, stops the backend at startup.
