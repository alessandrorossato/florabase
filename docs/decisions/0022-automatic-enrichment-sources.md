# ADR 0022: Automatic enrichment from a source registry

Status: accepted (`ENRICHMENT-005`, beta.14 / batch 17d). Product decisions by the operator on
2026-12-12 (production feedback P7, P8, P16). Extends [ADR 0016](0016-catalog-auto-enrichment.md).

## Context

Catalogue add (CATALOG-001) already linked WFO and WCVP and filled empty native ranges, but only
from that screen. An identity created from its form ran nothing; taxonomy, ranges, profile and
GBIF were separate manual steps. The owner asked for one form: pick the name, save, and let every
available source run, with doubtful cases collected in one place and per-record overrides.

## Decision

1. **Registry.** Each source is one class in `enrichment_sources/registry.py` with a key, kind
   (`local` or `online`), what it fills, `availability()` and `run()`. The orchestrator, API and
   UI only use that interface; a new source is a class appended to `SOURCES`. Order matters: WFO
   first, because later sources join on the accepted WFO name.
2. **When sources run.** After an identity is created (committed first, so enrichment can never
   undo it), from the identity's *Refresh all sources*, and through catalogue add. Local sources run
   in the request. A failing source is stored as `failed` and the next one still runs.
3. **What is applied.** Only deterministic matches, only into empty values: exact accepted WFO
   names; a cultivar's exact accepted species (its values are species-level); the single accepted
   name among exact homonyms (in WCVP only when its author agrees with the linked WFO taxon); WCVP
   links the classifier marks auto-eligible; empty native ranges and profile origin. Recheck all uses the same rules. Everything else is stored as `needs_review` or
   `not_found` with the classifier's plain reason, shown in Taxonomy → Needs review.

   *Amendment (2026-12-28, `ENRICHMENT-013`):* When an identity has no WFO link and every exact WFO
   match is `unplaced`, WFO is stored as `not_found` (`wfo_status_unplaced`, not `needs_review`)
   and local Kew WCVP is consulted directly. An exact, accepted, conflict-free Kew match (including
   a cultivar's species) is linked automatically and fills empty native ranges, profile origin, and
   Kew data; WFO unplaced against Kew accepted is not a conflict. Any existing or manual `WcvpLink`
   is also used directly without requiring a `WfoLink`. Existing WFO links that become unplaced and
   WFO homonyms with at least one non-unplaced candidate remain in review.
4. **Owner control.** Settings → Data sources has one switch per source (default on; a source
   without its dataset shows why). Each identity can exclude a source; refresh, catalogue add and
   Recheck all skip it.
5. **Storage.** `enrichment_source_states` (identity, source key, status, reason, excluded,
   checked at) with a regex check on keys instead of an enum, so sources need no migration;
   `application_settings.disabled_enrichment_sources` holds the switches.
6. **Online sources** (Wikipedia/Wikidata/Commons, GBIF) join the same registry in batch 17d2
   behind one owner switch that is off by default.

## Consequences

- Creating an identity takes as long as the local WFO and WCVP lookups (local SQLite indexes).
- Endpoints are internal to the API-001 stable subset.
- Bulk refresh of every identity stays with Recheck all; scheduled refresh stays `ENRICHMENT-002`
  (delivered later for Wikipedia articles only: see the Reference data guide).
