# Mobile UX Redesign (`MOBILE-UX-001`) — Phase 1 Design Pack

> Summary: Index of MOBILE-UX-001 Phase 1 audit, workflow map, Phase 2 implementation plan, WHATS-NEW-001 specification, static mockups, and dependency-tag legend.

## Documents

| Document | Contents |
| --- | --- |
| [`audit.md`](audit.md) | Evidence-based phone (`390×844` light/dark) and desktop (`1440×900`) UX audit of `v0.1.0-beta.12` against the golden dataset, grouped findings, bugs found, and native-only on-device checklist. |
| [`workflows.md`](workflows.md) | Classification of Florabase's 14 core jobs by device context (phone-first, PC-first, both), tap counts, PC-first reachability rules, and API boundary check (confirming zero new endpoints). |
| [`phase2-plan.md`](phase2-plan.md) | Six deliverable Phase 2 slices (`(a)`–`(f)`), recorded owner decisions, automated test contract, F-Droid native capability policy, and the Phase 2 re-alignment check verified against `main` (`b7f497b5`, `v0.1.0-beta.13`). |
| [`whats-new.md`](whats-new.md) | Specification for `WHATS-NEW-001` (first-launch post-update highlights popup for web/PWA and Android APK). |
| [`mockups/README.md`](mockups/README.md) | Index of all 12 static HTML/CSS mockups ([`mockups/index.html`](mockups/index.html)) and rendered light/dark PNGs. |

## Dependency-tag legend

Tags appear in tables, findings, and mockups to show which sibling features a pattern depends on:

| Tag | Feature | Status on `main` (`b7f497b5`, `v0.1.0-beta.13`) |
| --- | --- | --- |
| `[none]` | No feature dependency (uses existing `main` APIs and components, including `CARE-BULK-001`). | Ready |
| `[008]` | `UI-POLISH-008` — redesigned record detail pages (`RecordHeader`, `RecordTabs`, normalized `activity` tab ID, `replaceState` tab routing, `PhotosDropZone`). | **Landed on `main`** |
| `[OUTBOX]` | `FIELD-CAPTURE-001` & `FIELD-OUTBOX-001` — field capture screens, IndexedDB offline outbox (`OutboxProvider`), and cached-metadata offline boot. | **Landed on `main`** |
| `[ENTRY-FLOW]` | `ENTRY-FLOW-001` — unified `#/record` entry sheet and guided step flows. | Planned (beta.14) |
| `[NAMES-001]` | `NAMES-001` — common names display on botanical identities and record headers. | Planned (beta.14) |
