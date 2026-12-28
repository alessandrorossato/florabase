# ACQUISITION-003 review evidence

The independent review found that a derived record without an inherited acquisition could create an empty acquisition before the link was refused. The record screens now recognize lineage even when the acquisition is absent and show the read-only state.

The regression covers a derived record with no acquisition. TypeScript, changed-file ESLint and formatting were checked locally. The focused frontend suite covers acquisitions, plants, seed lots and cuttings. The host Node 22 is outside the declared Node 24 range.

The existing acquisition UAT was preserved. Browser QA and PostgreSQL integration were not completed for this branch.

A subsequent review found that saving a nested acquisition also submitted the enclosing record form. The dialogs now render through a portal and stop submit propagation. Regressions cover creating and linking from a record with an unsaved draft.

The Settings link now asks before leaving an edited acquisition, then uses the record's existing departure guard. Nested form events do not dirty the outer record. A regression reproduced a duplicate discard prompt for edited cutting lots before the fix. Tests cover clean and edited seed lots and cuttings, keeping the acquisition draft and cancelling departure from the seed lot. An empty directory now offers one New acquisition button.

Focused Vitest passed 228 tests across acquisitions, plants, seed lots and cuttings. The 17 acquisition tests passed again after the empty-state fix. TypeScript, ESLint and Prettier passed on the changes. The disposable PostgreSQL acquisition suite passed 16 tests and reported no residual containers, networks or volumes. Browser acceptance and the combined FULL gate remain pending.
