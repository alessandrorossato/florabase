# Unified operational history — HISTORY-001

> Summary: The Journal page and the operational history behind it: sources, deduplication matrix, scopes, date ranges, care grouping, and entry actions (HISTORY-001, JOURNAL-TIMELINE-001, JOURNAL-TIMELINE-002).

History is a read-only projection of authoritative past facts from collection records.
It is shown on the Journal page (JOURNAL-TIMELINE-001), which has two scopes over this one projection:
**Diary** at `#/events`, the operator's own entries, and **Everything** at `#/history`. Schedule is
future intended work.
Corrections change the current projection, and deleting an ordinary Event removes its row. History
is neither an immutable audit log nor a schedule, and contains no synthetic persisted entries.

## Audited source matrix

| Source                                                       | Persisted fact                                               | Authoritative date                                                | Primary subject              | Direct related records                | Duplication risk                            | Deep link                                                        | Include / reason                                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------------- | ---------------------------- | ------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Event (all current kinds)                                    | Journal occurrence                                           | occurred_on PartialDate; otherwise created_at as Recorded         | Plant / PlantGroup           | Destination Location; resulting Plant | Structured Harvest; receipt-owned Event     | Target Events tab                                                | Yes, except Harvest-owned Events                                        |
| OperationReceipt: SeedLot → Sowing                           | Applied propagation, retained status                         | created_at as Recorded                                            | Resulting Sowing             | Source SeedLot                        | Event link if present                       | Sowing detail                                                    | Yes, only without Event                                                 |
| OperationReceipt: Sowing → Plant / PlantGroup                | Applied propagation, retained status                         | created_at as Recorded                                            | Resulting Plant / PlantGroup | Source Sowing                         | Event link if present                       | Result detail                                                    | Yes, only without Event                                                 |
| OperationReceipt: extraction / transfer                      | Operation backing an Event                                   | Event date                                                        | Event target                 | As Event                              | Always owns Event                           | Target Events tab                                                | No independent row; Event represents operation, receipt supplies status |
| GerminationObservation                                       | Dated incremental observation                                | observed_on exact day                                             | Sowing                       | None                                  | None                                        | Sowing Germination tab                                           | Yes                                                                     |
| Harvest + HarvestItems                                       | Structured collection occurrence with ordered material lines | Harvest occurred_on PartialDate; otherwise created_at as Recorded | Harvest                      | Source Plant / PlantGroup             | Owned Event; multiple material lines        | Harvest detail                                                   | Yes, one row per Harvest                                                |
| HarvestMaterialDisposition                                   | Immutable disposition, partial / use-all and amount          | occurred_on PartialDate; otherwise created_at as Recorded         | Inventory                    | Owning Harvest                        | Conversion-owned disposition                | Owning Harvest's Stored material section, exact inventory anchor | Yes, except conversion-owned disposition                                |
| HarvestSeedLotConversion application                         | Applied seed conversion and status                           | created_at as Recorded                                            | Resulting SeedLot            | Source inventory                      | Owned used_for_propagation disposition      | SeedLot detail; exact inventory link                             | Yes                                                                     |
| HarvestSeedLotConversion reversal                            | Persisted reversal instant                                   | reversed_at (UTC)                                                 | Resulting SeedLot            | Source inventory                      | None                                        | Same authoritative contexts                                      | Yes, only with reversed_at                                              |
| Completed ScheduledActivity                                  | Terminal planning completion                                 | completed_at UTC; labelled Completion recorded                    | Scheduled activity           | Optional existing target              | Linked Event represents separate occurrence | Schedule detail                                                  | Yes, one per completed activity; never due_on                           |
| Current SeedLot / Sowing lifecycle                           | Current state only                                           | No transition date                                                | —                            | —                                     | False history                               | —                                                                | No                                                                      |
| Current Location, quantity, Supplier, provenance, updated_at | Current state / correction only                              | No occurrence evidence                                            | —                            | —                                     | False history                               | —                                                                | No                                                                      |
| Creation of ordinary records / inventory tracking            | Current records, no reviewed operational receipt             | created_at alone does not establish an operational fact           | —                            | —                                     | False history                               | —                                                                | No                                                                      |

Receipt result_date snapshots describe Sowing date or collection-entry date for safe reversal;
they are not a separately contracted propagation occurrence date. Receipt entries therefore use
Recorded consistently, including legacy receipts without snapshots. No current descendant field
is used as an operation date. Propagation reversals retain the original row with Reversed status;
there is no separate reversal row because these receipts have no reversal timestamp. Extraction's
separately stored reintegration Event is visible independently.

## Projection, dates and bounded queries

The normalized typed identity is `event:<id>`, `harvest:<id>`, `germination:<id>`,
`operation_receipt:<id>`, `disposition:<id>`, `conversion:<id>:applied` or
`conversion:<id>:reversed`, plus `scheduled_activity:<id>` for terminal completion. UUIDs identify existing facts; no History table is added.

An occurrence PartialDate keeps its year/month/day precision. Reversal instants use their UTC day
and retain the precise occurred_at value. Missing occurrence dates use created_at with an explicit
Recorded label. No updated_at participates. Timeline ordering uses displayed year descending,
known month descending (missing last), known day descending (missing last), precise reversal instant
or recording timestamp descending, then typed key ascending. Unknown dates sort last. Sorting never
fills missing rendered month/day. Timeline year means the displayed occurrence year, or UTC recorded
year for a Recorded row.

`GET /api/v1/history` requires authentication. Filters: repeated `category` (event, propagation,
germination, harvest, material, schedule), repeated `subject_kind` (plant, plant_group, sowing, harvest,
harvest_inventory, seed_lot, scheduled_activity), `year` (1–9999), and inclusive ISO dates
`occurred_from` and `occurred_to` (`YYYY-MM-DD`). An entry dated only by month or year matches when its
inclusive period overlaps `[occurred_from, occurred_to]`; an entry without a date uses its UTC recorded
day. The server announces the two dates as the `history-dates` capability; on a server without it, the Android app
shows no **Dates** control. Default limit 50, maximum 100; offset 0–100000.
The response contains items, total, offset and limit. Each Event item also exposes `batch_id` when it
was logged by bulk care. A normalized SQL UNION ALL suppresses owned
backing rows before filtering. SQL applies the global order and page. One SQL statement joins the
filtered count to the bounded page, including empty/out-of-range pages. Labels and at most two
related references are joined in SQL, with no per-row queries, external calls or full-history
Python download. The API layer then attaches at most one photo per entry for the page as a whole. Existing indexes are used; no speculative indexes or generic cache are added.

Record labels are current display labels, not historical name snapshots. Context is bounded and
uses directly stored facts (Event recipient, germination count, disposition mode/amount, Harvest
material-line count). Event entries also carry their full note (see the Journal page below). References are typed; the frontend derives
routes. Inventory references carry their owning Harvest ID and resolve to its existing Stored
material section with an exact inventory anchor. Event links use target Events tabs; germination
links use the Sowing Germination tab. No generic history-detail page exists.

## Saved Views and boundaries

History v1 saves only category, subject_kind and timeline year, omitting defaults. Category order is
canonical and duplicates collapse. URLs repeat category and subject_kind in stable vocabulary order; v1 scalar subject states remain readable. Invalid URL
values are ignored; Saved View writes reject unsupported values and transient keys. Opening a view
starts at page one, including reopening the identical view. There is no local persistence or
result snapshot. Migration 20261007_0035 extends only the SavedView surface constraint. Downgrade
refuses while History SavedViews exist; explicit deletion permits downgrade without changing other
views.

Known gaps: legacy propagation without receipts; SeedLot/Sowing lifecycle corrections; direct
record creation; SeedLot/Sowing/inventory Location changes (including BULK-001); stock corrections
and tracking; Supplier/provenance corrections. Plant/PlantGroup bulk moves do have Movement Events.
Current fields and updated_at never fill these gaps. Ordinary corrections are not audit copies.
The timeline has no mutation, bulk, undo, scheduling, calendar or future-task controls.

## The Journal page

JOURNAL-TIMELINE-001 replaced the separate Journal and History pages with one timeline grouped by
day. Navigation has one entry, **Journal**.

| Scope      | Address     | Shows                                                                                                                                          | Filters                       | Saved View surface |
| ---------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ------------------ |
| Diary      | `#/events`  | The operator's own entries. Harvest-owned and operation-owned Events, and movement, transfer and lifecycle Events without a note, are left out | Entry type                    | `events`           |
| Everything | `#/history` | Every row of the projection above                                                                                                              | Fact type, item type and year | `history`          |

Both addresses, their query parameters and both Saved View surfaces are unchanged, so old links,
bookmarks and Saved Views open the scope they were made for. No Saved View is migrated; each scope
lists its own. Changing scope keeps the search text.

`GET /api/v1/history` serves both. `scope=diary` applies the exclusions in SQL before the count and
page; `entry_type` (care, observations, cultivation, status) narrows Events. The search `q` is an
authenticated literal substring of at most 200 characters over titles, context, notes, record labels,
botanical names, rooting stage names and the full path of a move's destination, parent Locations
included. Each item adds `notes`, `identity` (the botanical identity of the primary
record) and `photo`, with `photo_of` saying whether the photo belongs to the entry itself or is the
record's primary photo.

An entry shows one icon for its type and the note as its main text; the type, the record and the
botanical name go on a quieter second line. Without a note the fact itself is the main text. Days
are headings: Today, Yesterday, then the date. A partial date is a heading of its own precision, and
an entry without a date stands on the day it was recorded and says so.

`JOURNAL-TIMELINE-002` makes the Journal actionable without adding a second persistence path:

- **Same-day care grouping:** within one day on the loaded page, Event entries of the same care kind
  (`watering`, `feeding`, `pruning`, `treatment`, `repotting`) with the same note, same date basis,
  no photo of their own, no measurement/stage/recipient context, and no operation status collapse into
  one row (`Watered 4 plants`, etc.) with links to the records (first six plus **Show all**). Opening
  the group reveals the individual entries with their own actions. The total still counts entries.
- **Entry actions (More menu):** **Edit entry** (reusing the shared `EventEntryDialog` extracted from
  `EventJournal`), **Plan a follow-up** (`#/schedule?target_kind=...&target_id=...&action=create` for
  every Schedule-supported target kind), **Open the record**, and **Delete entry** (with the same
  confirmation and 409 refusal rules as `EventJournal`). Edit and Delete appear only for entries the
  record's own Journal lets the operator edit or delete, and only when online with write access.
  A care group whose entries all share one `batch_id` can be undone as a whole via `DELETE /api/v1/bulk/care/batches/{batch_id}`.
- **Dates:** both **Diary** and **Everything** offer **All dates**, **This month**, **Last 3 months**,
  **This year**, and **Choose dates** (`from`, `to`) in the address bar, backed by `occurred_from`
  and `occurred_to`. Legacy `year` links and Saved Views keep working and display as a date choice;
  date ranges are not stored in Saved Views.
- **Quick line:** at the top of the page, *"What happened today?"* offers **Note**, **Watered**,
  **Fertilized**, **Repotted**, and **Photo**, opening `#/record?flow=journal&kind=...` (which
  preselects the kind in single-record `EventJournal` or `BulkCareDialog`) and `#/field-capture`. It
  respects offline mode, `field-capture` capability, and the read-only demo. **Add entry** continues to
  open `#/record?flow=journal`.

All six desktop sidebar groups have keyboard-operable disclosure buttons, visible focus, chevrons,
`aria-expanded` and controlled child navigation. First use expands every group. Collapsed group names
are stored only under `florabase.sidebar.collapsed-groups.v1` in localStorage as a browser presentation
preference. Invalid/unavailable storage falls back safely; only known groups are accepted. Activating
any route, including refresh/deep links and browser navigation, expands its group so the active
entry remains discoverable. An operator may collapse it again until the next activation. This
preference is neither domain data nor Saved View state. Phones reach the same
pages from Collection, Activity and Explore.

Schedule is the third Activity destination (`#/schedule`). It stores future intentions separately.
Completed activities project one **Scheduled work marked completed** fact, keyed by activity ID,
using the persisted `completed_at` UTC instant. The UI says **Completion recorded**, not occurrence;
this terminal planning fact does not establish the actual work date. Its source link opens Schedule
and a bounded related link recovers the target when present. Planned/overdue/cancelled work is excluded.
An explicitly created compatible Event remains a separate Journal occurrence at its chosen actual date.
Schedule shows whether that occurrence is linked and recovers its Journal context.
See [Schedule](schedule.md) and the [product-pass handoff](../../archive/ACTIVITY-001/journal-history-product-pass-handoff.md).

An Event visible in both scopes is one owning record, not two facts. Structured Harvest backing
Events and operation-owned Events stay visible in the record's own Journal tab with ownership labels
and correction links; Diary excludes them, and the projection suppresses backing duplicates.
A separate Observation/Other entry should add operator meaning (for example the reason for a move),
not repeat the same move. No author identity, immutable audit provenance or inferred occurrence is
claimed when the current domain does not store it.
