# Florabase documentation

Documentation is organized by audience and topic. Agents should start with [`agent-map.md`](agent-map.md).

## Start here

- **Use Florabase:** [End-user guide](user-guide/README.md) — everyday collection guide for home growers and small-collection keepers.
- **Install & operate:** [Operations guides](operate/README.md) — self-hosting `compose.yaml`, [platform availability and certification](operate/installation.md#platform-availability-and-certification), upgrades, backup/restore, security, versioning, mobile, and PWA.
- **Develop:** [Developer guides](develop/README.md) — local development, split workflow guides, Golden DEV, reference indexes, UI contract, and contributor tooling.

## Active reference & domain guides

- [Architecture & domain](architecture/README.md) — system boundaries, split domain model, lineage integrity, geography data, and botanical matching.
- [Feature guides](features/README.md) — workspace guides for Collection, Activity, Explore, Sourcing, and Tools.
- [Reference](reference/README.md) — the declared stable API for scripts and other tools (`API-001`).
- [Product roadmap](product/README.md) — post-v1.0.0 themes and scope boundaries (after `1.0.0`).

## Project tracking, decisions & release evidence

- [Agent reading map](agent-map.md) — task-oriented map naming the exact file and section to read.
- [Engineering progress](progress.md) — recent milestones; older history lives in [`archive/progress-until-beta-7.md`](archive/progress-until-beta-7.md) and per-beta logs under `docs/archive/progress/` (for example [`archive/progress/v0.1.0-beta.18.md`](archive/progress/v0.1.0-beta.18.md) and [`archive/progress/v0.1.0-beta.19.md`](archive/progress/v0.1.0-beta.19.md)).
- [Feature backlog](features.json) — machine-readable feature graph (`make feature-show ID=<ID>`).
- [Architecture Decision Records](decisions/README.md) — complete index of numbered ADRs (frozen architectural decisions, including recent decisions such as [ADR 0031](decisions/0031-offline-moves-sowings-germination.md)).
- [Release scope & acceptance](release/scope-v1.md) — v1.0.0 scope manifest (`release/scope-v1.json`), reconciliation, acceptance checklist, and per-release evidence under `docs/release/evidence/`.
- [Security workbooks](security/) & [Performance benchmarks](performance/) — dated beta security analysis and `PERF-001` measurements.
- [Contributing](../CONTRIBUTING.md), [Agent guide](../AGENTS.md), and [Third-party notices](../THIRD-PARTY-NOTICES.md).

## Redirects, dated snapshots & archive

- **Compatibility redirects:** legacy root-level paths such as [`docs/installation.md`](installation.md) are preserved intentionally as redirects and stable anchors for external links.
- [`archive/`](archive/) — per-increment handoffs, dated snapshots, design notes, audits, and evidence (`docs/archive/<FEATURE-ID>/`).
- [`archive/review/`](archive/review/) — historical visual-review captures and fixtures (new screenshots are not committed; only curated images under `docs/assets/` are committed).
- [`design/`](design/) — UI design records, including Gate A/B system history and [UI-FOUNDATIONS-001](design/ui-foundations-001/README.md) (CSS layers, `PageFrame`, `RecordFrame`) and
  [FORM-VALIDATION-001](design/form-validation-001/README.md) (one form contract).
