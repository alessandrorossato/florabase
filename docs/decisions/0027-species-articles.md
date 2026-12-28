# ADR 0027: Species articles kept apart from the profile

Status: accepted (`ENRICHMENT-009`, extended by `ENRICHMENT-010`, `ENRICHMENT-012`, `TAXONOMY-007`). Extends [ADR 0024](0024-online-enrichment-sources.md).

## Context

ADR 0024 lets the Wikipedia source fill an empty profile description with a short extract. The owner
also wants something to read about a species: history, uses, particular features. That is a whole
article under CC BY-SA 4.0, written by others and changing over time. The profile holds short fields
that the owner edits, with field-level provenance, so it is the wrong place for it.

## Decision

1. **Separate tables.** `species_articles` holds one row per Wikipedia article (language and page),
   `identity_articles` links an identity to its article per language, and `identity_notes` holds the
   owner's text. Identities of the same species share one article. An article that no identity reads
   any more is deleted. The profile description keeps its ADR 0024 behaviour. A link records the
   scientific name and the Wikidata item it was made for: after a rename the tab does not show the
   old species' article, even with online enrichment off. An accepted-name correction and a merge are
   the owner saying "same species", so they keep the links that were valid for the name before; a link
   hidden by an earlier rename stays hidden. The Wikidata item is kept with the name it was found for,
   and is looked for only through a WFO or GBIF link that still belongs to the present name. When a
   species gets another item, the articles of the first one go.
2. **Plain text only.** The article comes from the MediaWiki `extracts` API as plain text with
   section headings. Florabase stores and shows text, never HTML, and drops references, galleries and
   link lists. The parser, not the browser, decides the structure.
3. **Grouped when read.** The article is stored in its own order. The topic of each section comes from
   its heading at read time using the article's own language, so better rules need no new download:
   French, German and Spanish each have their own accent- and case-insensitive rules (groups, dropped
   headings, plain headings and health-caution words), while English and Italian keep the shared
   English/Italian rules. Articles in any other language keep that shared grouping and dropped-heading
   set and show the health-caution line whenever any of the five languages' caution words match. A
   heading that is not recognised goes to "More from the article" and is never dropped silently.
4. **Same switch, same background worker.** The article is fetched by the Wikipedia source after
   Wikidata, never while an identity is being saved, and never with online enrichment off. An article
   that is already saved is reused at any age: a new identity of the same species never replaces it.
   A refresh of all sources asks again when the article is more than 24 hours old, and the button in
   the tab always asks. A failed request keeps the saved article. No lock is held during the download;
   the identity is checked again before the article is saved. One job per identity: what is asked
   while it is queued or running joins it, so a request is neither lost nor run twice at once.
5. **Per-host spacing.** Whole articles make a bulk run heavier, so spacing and the `Retry-After`
   cooldown after 429 and 503 are kept per host for the whole process, not per run.
6. **Notes belong to the owner.** No source writes `identity_notes`. Saving names the version it
   started from, and a version changed on another device is refused, not overwritten. A merge joins
   the notes of both identities, or stops if the result would be too long. The delete preview counts
   them. Migration
   `20261224_0064` refuses to downgrade while any exist; saved articles can be fetched again, so they
   do not block it.
7. **No inferred advice.** Medicinal and food sections carry one fixed line saying that the source
   reports them. Florabase draws no safety statement from an article, nor from a missing warning.
   Structured, reviewed cultivation or use data stays with `BOTANY-004`.
8. **The owner's choice wins.** The article Wikidata names can be a poor one: `Olea europaea` is
   nearly empty in English, while "Olive" is complete. The owner can name another article by title or
   address. Its link has no Wikidata item, which is what marks it as picked: a refresh renews it but
   never replaces it. There is no machine translation: another language is another article.
9. **Higher taxa: summaries on About, full reading pages in Taxonomy (`TAXONOMY-007`).**
   `taxon_summaries` continues to hold one or two sentences per WFO id and language for About's
   "Where it belongs" section. For dedicated reading pages (`#/taxonomy/<wfo-id>`), `taxon_articles`
   links an order, family or genus (by WFO id and language) to a shared `species_articles` row —
   looked up strictly via Wikidata P7715 (never by name search; ambiguous or missing items mean no
   article). `_delete_unread` keeps any `species_articles` row still referenced by either
   `identity_articles` or `taxon_articles`. Unused taxon rows wait 7 days (`orphaned_since`) before
   removal so correcting a WFO link does not force a re-download. Every finished non-rate-limit
   attempt records `checked_at` and optional `last_error` without advancing `retrieved_at`, so a
   failing taxon waits 7 days (`RETRY_AFTER`) and counts towards the shared 50-per-24h automatic
   round limit without blocking other taxa.
10. **Every configured language (`ENRICHMENT-010`).** The background Wikipedia run saves the article
    for every configured language that has a sitelink on the Wikidata item, not only the first. The
    first configured language still fills the empty profile description and defines the primary
    source status: a first-time failure of an extra language leaves the source `linked` and keeps
    the language offered in `available_languages`, while `rate_limited` in any language is always
    reported so the job waits and retries. Saving the language list never triggers a bulk download.
    Removing a language hides its automatic articles while another article remains to show without
    deleting rows, so putting the language back restores them without a request; picked articles are
    always returned.

## Consequences

- CC BY-SA 4.0 asks for credit, a licence link and a notice of changes: the Source box is always shown
  with the article, and the data export carries the article's provenance.
- The database grows by the size of the articles, usually some tens of kilobytes each.
- Topics are recognised for English, Italian, French, German and Spanish headings. Articles in other
  languages are shown complete, mostly under "More from the article", using the shared fallback
  grouping and all five languages' caution words for the health-caution line.
