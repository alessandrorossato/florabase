# DEMO-002 showcase dataset implementation plan

> Summary: How the realistic showcase collection is generated, checked and tried locally.

**Goal:** one command fills an empty, isolated instance with a believable collection (42 real
species, plants, cuttings, acquisitions, crosses, harvests, a live calendar) and credited photos.

**Architecture:** curated content is plain JSON with dates relative to an anchor day. A pure module
resolves and checks it. A runtime sends it through the real `/api/v1` routes in process (ASGI, no
socket) inside one outer PostgreSQL transaction, so a failure leaves nothing behind. Photos are
external media assets (source page, author, licence) with an optional local copy from a photo pack.

**Spec:** the proposal and the gallery approved by the operator on 21 and 22 December 2026.

## Global constraints

- Separate from the golden dataset; no golden file, pin or scenario changes.
- Photo licences: public domain, CC0, CC BY, CC BY-SA only; author, licence and source page visible.
- Botanical names are real; owner, donors, suppliers and cultivation records are invented.
- Only an empty isolated UAT instance or a disposable test database is accepted, never DEV or production.
- No network during generation. No schema change and no change to `backend/src`.
- Photos are never committed; the pack is delivered separately.

## Review focus

1. Generation on 29 February, 1 January or 31 December: no record in the future, order preserved.
2. Non-empty target or existing owner: refused, nothing changed.
3. Failure half-way: database empty and media root clean.
4. Missing, corrupt or incomplete photo pack: refused before any write; no pack: links only.
5. Seasonal items still in the future for this anchor: skipped, not dated ahead.

## Task 1: content and pure checks

Files: `scripts/fixtures/showcase/content.json`, `photos.json`, `CREDITS.md`,
`scripts/showcase_plan.py`, `scripts/test-showcase-plan.py`.

- `load() -> Showcase` (`content`, `photos`); `when(value, anchor, parent=None) -> PartialDate`
  payload; `day(value, anchor, parent=None) -> date`; `problems(content, photos, anchor) -> list[str]`;
  `digest() -> str`; `credits(photos) -> str`.
- Tests: no problems for every day of 2026 to 2028; damaged content (future date, unknown key,
  rooted above count, plant older than its cutting, forbidden licence) is reported; `CREDITS.md`
  equals `credits(photos)`; every identity has exactly one cover.

## Task 2: runtime

Files: `scripts/showcase_dataset.py`, `backend/tests/integration/test_showcase_dataset.py`.

- CLI `generate [--photos DIR] [--anchor YYYY-MM-DD]` and `validate`. Exit 0 or 1.
- `generate(engine, root, anchor, photos) -> dict` with counts per kind; ledger
  `.golden-dataset.json` with `profile: showcase`, so the UAT instance marker keeps working.
- Tests: counts match the content; a non-empty target, an injected failure and a bad pack leave
  zero rows and files; credits are readable through the API; read-only pages answer 200.

## Task 3: UAT instance profile, registration and docs

Files: `scripts/uat_instance.py`, `scripts/workflow_cleanup.py`, `Makefile`,
`scripts/test-uat-instance.py`, `docs/features.json`, `docs/release/scope-v1.json`, workflow docs,
`CHANGELOG.md`, `docs/progress.md`.

- `make uat-instance-up PROFILE=showcase` then `make uat-instance-seed PHOTOS=/abs/pack`.

## Not in this increment

Public hosting and nightly reset (DEMO-003), a downloadable restore bundle, and frozen botanical
descriptions. Descriptions can be filled by turning on the online sources in the running instance.
