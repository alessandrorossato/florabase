# Enrichment — directory composition (`ENRICHMENT-007`)

Cross-identity enrichment overview and review workspace under Explore (`#/enrichment`).

- **Overview tab**: server-paginated table (cards on phone widths) with one column per registered
  enrichment source from `GET /api/v1/enrichment-sources`, URL-backed source/status/search/sort
  filters, accessible status chips (icon + text + hover/focus last-checked tooltip), and owner-only
  chunked bulk execution (100 ids per request, live progress bar, cancel between chunks, and
  outcome summary).
- **To review tab**: paginated `needs_review` items from `GET /api/v1/enrichment/review` with
  plain reasons, links to each identity's Sources panel and to Taxonomy → Needs review for WFO
  items, and Wikimedia Commons photo suggestion approval/dismissal reusing `ENRICHMENT-006`
  actions.
