# ENRICHMENT-013 review evidence

The independent review found that a changed botanical name could leave a stale manual Kew link reported as linked, and that the WFO explanation ignored the global Kew switch. The existing-link path now checks the name snapshot before touching the range. All three explanation readers account for the global switch.

The focused enrichment source tests passed (16 tests), including stale-name and disable/re-enable regressions. Ruff formatting and lint and mypy on the four changed modules passed. PostgreSQL integration and live fallback interaction remain unverified.

A subsequent review found mixed unplaced homonyms, disabled WFO rechecks, and the identity panel's disabled-Kew explanation. Rechecks now exclude disabled WFO and leave mixed unplaced names for review. The panel respects the Kew switch. Focused recheck and panel regressions cover these cases.

The next review found that disabled WFO also blocked Kew for an existing WFO link, and inactive Kew evidence could block WFO. Rechecks now preserve the existing-link path and classify identities without inactive Kew evidence. Synthetic reference indexes and focused regression tests cover both cases.
