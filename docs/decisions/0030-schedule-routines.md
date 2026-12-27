# ADR 0030: Recurring scheduled activities as separate routines

Status: accepted (`SCHEDULE-003`). Extends [SCHEDULE-001](../features/activity/schedule.md) and [ADR 0029](0029-offline-copy-and-actions.md).

## Context

`ScheduledActivity` stores concrete date-only future intentions (`planned`, `completed`, `cancelled`).
Routine care (watering, fertilizing, seasonal feeding, periodic inspections, pruning, treatments)
repeats on a rhythm, but turning `ScheduledActivity` into a recurrence engine or generating unbounded
future rows in advance would blur real planning evidence with projected dates, complicate offline
actions, and require background jobs.

On 27 December 2026 the owner moved recurring care from post-1.0 into pre-1.0 (`SCHEDULE-003`,
`best-effort` for v1.0.0).

## Decision

1. **Separate rule table, concrete activities.** `schedule_routines` stores only the rhythm rule:
   `every` (1..999), `unit` (`day`, `week`, `month`, `year`), `counts_from` (`done` or `planned`),
   `months` (`NULL` for all year, or a subset of 1..12), `ends_on`, `anchor_day` (1..31), `state`
   (`active`, `paused`, `ended`), `version`, and timestamps. Title, kind, notes, and collection
   target live exclusively on `scheduled_activities`, so `schedule_routines` holds no foreign keys
   to collection records.
2. **At most one open planned activity per routine.** A partial unique index
   (`uq_scheduled_activities_routine_planned` on `routine_id WHERE routine_id IS NOT NULL AND status = 'planned'`)
   enforces that an active routine has exactly one planned activity and paused/ended routines have
   none. Nothing is pre-generated and no background scheduler exists.
3. **Pure next-date calculation.** Completing or skipping an open activity copies title, kind, notes,
   and target to the next activity in the same transaction. `done` counts from the day done;
   `planned` advances `planned_for` (kept unchanged by postpone) past the day done without making
   up missed dates. Month/year intervals preserve `anchor_day` clamped to shorter months; disallowed
   months advance to the first day of the next allowed month. Reaching `ends_on`, `9999-12-31`, or
   a retired target ends the routine instead of creating a next activity.
4. **Expected dates are projected, never stored or counted.** Month and week views request expected
   future occurrences for a bounded date range (`GET /api/v1/schedule/expected`), capped and kept
   separate from `GET /api/v1/schedule` so counts, reminders, and beta.19 clients see only real
   activities.
5. **Safe transitions and undo.** Plain `cancel` is refused for routine activities with a clear
   error code (`schedule_routine_cancel_requires_choice`) so older clients cannot leave an active
   routine without an open activity. Completing water/fertilize/prune/treat on a Location records
   care on all active plants and groups in that location subtree via `bulk/care_service.py` (capped
   at 500, storing `linked_batch_id`). Undo of a completion atomically reopens the activity,
   deletes its untouched next activity, and removes untouched linked Journal entries using the same
   safety checks as `undo_bulk_care`; edited entries, entries with photos, used entries, changed
   next activities, and movements refuse undo.
6. **Offline and compatibility.** `ScheduleCompleteAction` accepts an optional `completed_on`; when
   omitted (beta.19 clients), the server uses the event's date or the calendar day of `recorded_at`
   in the device's sent offset, never the synchronisation day. Updating an activity without routine
   fields preserves its routine. Cascade deletion of a target record cleans up or ends affected
   routines so no active routine is left without an activity.

## Consequences

- `scheduled_activities` remains the single source of concrete planning evidence and History
  completion projections.
- Migration `20261227_0070` adds `schedule_routines`, routine/batch/date columns on
  `scheduled_activities`, `prune`/`treat` kinds, and `schedule_done_records_journal` /
  `growing_season_months` on `application_settings`. Downgrade is refused under an exclusive lock
  if any routines or SCHEDULE-003 rows exist.
- Beta.19 Android apps continue to read schedules, count reminders, and submit queued offline
  completions without crashing; new kinds render cleanly once the app updates.
