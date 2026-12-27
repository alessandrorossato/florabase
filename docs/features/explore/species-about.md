# Species article and notes (ENRICHMENT-009, ENRICHMENT-010, ENRICHMENT-012)

> Summary: The About tab of a botanical identity: saved Wikipedia articles in configured languages by topic, their source, and the owner's notes (ENRICHMENT-009, ENRICHMENT-010, ENRICHMENT-012).

The decisions are in [ADR 0027](../../decisions/0027-species-articles.md); the owner's guide is
[About a species](../../user-guide/reference-data.md#about-a-species).

## Data

| Table | Content |
| --- | --- |
| `species_articles` | One Wikipedia article: language, title, URL, revision, plain text, licence, retrieval time |
| `identity_articles` | Which article an identity reads, one per language, and the name and Wikidata item it was linked for; no item means the owner picked it |
| `taxon_summaries` | The first one or two sentences about an order, family or genus, one per WFO id and language; empty when Wikipedia has no article |
| `taxon_articles` | Links an order, family or genus (by WFO id and language) to a shared `species_articles` row for `#/taxonomy/<wfo-id>`, with `checked_at`, `last_error` and `orphaned_since` retry/cleanup tracking (`TAXONOMY-007`) |
| `identity_notes` | The owner's plain text, up to 20,000 characters, one per identity |

`backend/src/florabase/species_articles/` owns them: `fetch.py` reads an article through the shared
online client, `parser.py` and `rules.py` split it into sections, clean editorial marks and group
sections by heading and article language, `service.py` saves, links, merges and deletes (preserving
articles referenced by either `identity_articles` or `taxon_articles`),
`choice.py` handles the owner's own choice, `lineage.py` order, family and genus summaries, and
`taxa.py` order/family/genus reading pages (`GET /api/v1/taxa/{wfo_id}` and
`PUT /api/v1/taxa/{wfo_id}/article`).

## Grouping rules

`group_sections()` chooses rules from the saved article's own `language` (`rules.py`) at read time:

- `fr`, `de` and `es` each have their own group patterns, dropped headings, health-caution words and
  plain headings, matched ignoring case, accents and typographic apostrophes while keeping the
  original heading text.
- `en` and `it` keep the shared English/Italian rules unchanged.
- Any other language keeps the shared English/Italian grouping, dropped headings and plain headings,
  and enables the health-caution line whenever any of the five languages' caution words match.
- Editorial citation marks (`[citation needed]`, `[senza fonte]`, `[réf. nécessaire]`,
  `[cita requerida]`, `[Selon qui ?]`, `[¿quién?]`, etc.) are cleaned on fetch and also on read for
  already-saved articles, without touching other brackets such as `[…]` or phonetic transcriptions.

## API

- `GET /api/v1/botanical-identities/{id}/about` returns the article by topic, the articles saved in
  other languages, the configured languages and those with an article not fetched yet, order, family
  and genus with their summaries, whether the article is about the species rather than the cultivar,
  and the notes.
- `PUT /api/v1/botanical-identities/{id}/about/article` (owner, CSRF) takes `language` and `article`.
  A title or a Wikipedia address makes the identity read that article. `null` goes back to the one
  Wikidata names in that language, which is also how another language is added. The article is
  fetched in the request, not in the queue: `409` with a code when it cannot be used, `503` when
  Wikipedia does not answer. Nothing changes in either case.
- `PUT /api/v1/botanical-identities/{id}/about/notes` (owner, CSRF) replaces the notes; empty text
  removes them. `expected_updated_at` is the version the owner started from (null for none); if it
  changed since, the answer is `409 identity_notes_changed`.
- A newer version is requested with the existing single-source retry
  (`POST …/enrichment-sources/wikipedia/retry`).

These paths are internal, outside the stable public API.

## When the article is fetched

The Wikipedia source runs after Wikidata in the background worker. It fills an empty profile
description from the first configured language that has an article, and saves the full article for
every configured language with a sitelink on the Wikidata item. Disambiguation pages, missing
articles and oversize answers are not saved; failures of the first language, of a picked article or
of an already-saved language appear in the tab and in **Reference → Sources**, while a first-time
failure of an extra language leaves the source `linked` and keeps the language in
`available_languages`. A `429` or `503` pauses every request to that service for the time it asks (all languages of
Wikipedia are one service, asked at most once every 2 seconds), and
`rate_limited` in any language is always reported so the job retries.

Changing the configured languages in **Settings → Data sources** does not start a bulk download.
New languages reach existing identities on **Refresh all sources**, **Recheck all**, with the next
automatic check of their article, or immediately through the language switch on **About**. Removing a language hides its automatic articles while
another article remains to show without deleting them, so adding the language back restores them
without a request; picked articles are always shown.

A refresh renews every article the identity reads. One the owner picked is asked for by its own title,
so Wikidata never replaces it, and a choice made while a refresh runs is kept. One article that fails
does not stop the others. A rename hides a picked article like the others; in a merge it wins over an
automatic one. When the page the owner picked now leads to a different page, the saved text stays and
the source says that the article was not found.

## The automatic round (`ENRICHMENT-002`)

`enrichment_sources/article_round.py` is one background thread. It gives the serial online worker one
species at a time, a minute apart, and takes no part in what the owner asks for: a species already in
the queue is left alone.

| Species | Looked up |
| --- | --- |
| No article in a configured language | First, Wikidata included when its item is unknown |
| Oldest article saved more than 90 days ago | After those without one |
| Last lookup failed, or Wikidata gave no answer | 7 days later |
| Wikipedia has no article | 90 days later |

At most 50 species are checked in 24 hours, counted from `enrichment_source_states.checked_at`, so a
restart does not start again and the owner's own lookups count. After a failure the round rests for an
hour; after a service kept refusing (`rate_limited`), for a day, also across a restart. It only saves
articles and, through Wikidata, missing common names: profile descriptions, photo suggestions and map
links stay with the owner's own refresh. It does not run in the public demo.

## Order, family and genus

They come from the confirmed WFO link, unless it is for an earlier name. The Wikipedia source asks
for all missing ones together: two requests to Wikidata (by WFO id, `P7715`), then one per language.
Two items for one WFO id mean no summary. "No article" is saved too, so nobody asks again until the
owner refreshes or, after 90 days, the automatic round does. A failure here never stops the species' own article
and is not reported as one; only when a service asks to wait does
the source stay "asked to wait", so that it is tried again. `asked` tells "no article" from "not looked up yet".

## Showcase and public demo

`scripts/showcase_articles.py` keeps frozen, shortened articles in
`scripts/fixtures/showcase/articles.json`; their credits are in `CREDITS.md` beside it. Filling a
showcase makes no request, and in the public demo both `PUT` paths are refused.

## Interface

Shared reading components live in `frontend/src/articles/` (`ArticleReader.tsx`,
`ArticleContents.tsx`, `ArticleLanguageSwitch.tsx`, `ArticleSourceBox.tsx`) and are used by both
`frontend/src/botanical-identities/IdentityAbout.tsx` and
`frontend/src/taxonomy/TaxonScreen.tsx`. In **Where it belongs** (`IdentityLineage.tsx`), each
order, family and genus links to `#/taxonomy/<wfo-id>` when `wfo_id` is present and the server
advertises `taxon-pages` (native apps against older servers or beta.19 cached copies render plain
text). Source text is rendered as text
nodes with the article's `lang` and `dir="auto"`. When at least two languages are available to the
viewer (saved languages only for read-only sessions), `IdentityArticleLanguages.tsx` shows an
**Article language** switch in setting order with `aria-pressed`; saved languages open immediately
without a request, while unsaved ones fetch once on click. Long sections open on request. On narrow
screens a menu with a **Go** button replaces the list of sections. The tab is readable offline through
the read cache; notes and checks need a connection.
