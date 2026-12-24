# Species article and notes (ENRICHMENT-009)

> Summary: The About tab of a botanical identity: saved Wikipedia article by topic, its source, and the owner's notes (ENRICHMENT-009).

The decisions are in [ADR 0027](../../decisions/0027-species-articles.md); the owner's guide is
[About a species](../../user-guide/reference-data.md#about-a-species).

## Data

| Table | Content |
| --- | --- |
| `species_articles` | One Wikipedia article: language, title, URL, revision, plain text, licence, retrieval time |
| `identity_articles` | Which article an identity reads, one per language, and the name and Wikidata item it was linked for |
| `identity_notes` | The owner's plain text, up to 20,000 characters, one per identity |

`backend/src/florabase/species_articles/` owns them: `fetch.py` reads an article through the shared
online client, `parser.py` splits it into sections and groups them by heading, `service.py` saves,
links, merges and deletes.

## API

- `GET /api/v1/botanical-identities/{id}/about` returns the article by topic, whether it is about the
  species rather than the cultivar, and the notes.
- `PUT /api/v1/botanical-identities/{id}/about/notes` (owner, CSRF) replaces the notes; empty text
  removes them. `expected_updated_at` is the version the owner started from (null for none); if it
  changed since, the answer is `409 identity_notes_changed`.
- A newer version is requested with the existing single-source retry
  (`POST …/enrichment-sources/wikipedia/retry`).

Both paths are internal, outside the stable public API.

## When the article is fetched

The Wikipedia source runs after Wikidata in the background worker. It uses the first configured
language that has an article. Disambiguation pages, missing articles and oversize answers are not
saved, and their reason appears in the tab and in **Reference → Sources**. A `429` or `503` pauses
every request to that host for the time it asks.

## Interface

`frontend/src/botanical-identities/IdentityAbout.tsx` builds the tab. Source text is rendered as text
nodes with the article's `lang`. Long sections open on request. On narrow screens a menu with
a **Go** button replaces the list of sections. The tab is readable offline through the read cache;
notes and checks need a connection.
