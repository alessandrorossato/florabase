# ENRICHMENT-013 review evidence

The independent review found that a changed botanical name could leave a stale manual Kew link reported as linked, and that the WFO explanation ignored the global Kew switch. The existing-link path now checks the name snapshot before touching the range. All three explanation readers account for the global switch.

The focused enrichment source tests passed (16 tests), including stale-name and disable/re-enable regressions. Ruff formatting and lint and mypy on the four changed modules passed. PostgreSQL integration and live fallback interaction remain unverified.

A subsequent review found mixed unplaced homonyms, disabled WFO rechecks, and the identity panel's disabled-Kew explanation. Rechecks now exclude disabled WFO and leave mixed unplaced names for review. The panel respects the Kew switch. Focused recheck and panel regressions cover these cases.

The next review found that disabled WFO also blocked Kew for an existing WFO link, and inactive Kew evidence could block WFO. Rechecks now preserve the existing-link path and classify identities without inactive Kew evidence. Synthetic reference indexes and focused regression tests cover both cases.

Review of the previous revision found five gaps. Matching now checks the separate authorship field and the optional historical WCVP index. Apply checks source switches and exclusions again and omits inactive follow-ups. A direct Kew link replaces the old WFO review task and the missing-link outcome, retaining range details. Recheck reports a stale Kew name once. A later WFO placement needs Refresh or Recheck.

The three focused backend suites passed 42 tests. Targeted reruns passed for new authorship, version, stale-name, follow-up and switch regressions. Six disposable PostgreSQL tests passed across the fallback and taxonomy recheck suites, including switching Kew off after preview and replacing the previous release's stored outcomes. Ruff and mypy passed on the changed Python files. Tests used synthetic reference indexes. Live collection data and real-device interaction were not exercised.

Further review found that GBIF or historical Kew evidence could change after preview. Direct links now require the same decision under the identity lock. A Kew-only retry clears a legacy WFO review task even for a synonym, and the panel reports the current link without attributing a manual choice to automation. Disabled or excluded WFO no longer triggers the note.

Focused checks passed on the correction. The recheck and source suites passed 35 tests, the panel passed 25, and all three PostgreSQL fallback tests passed, including a new GBIF conflict between preview and Apply. Ruff, mypy, TypeScript, ESLint and Prettier passed on the touched files.
