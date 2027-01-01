# History test year — source verification

Base `f53e573ea5d7df49d68de203f9bc5823d79991ed`. Test-only change. No product code, migration or API change.

## Problem

Two integration tests expected records dated by the server to appear in the history of 2026. They have failed since 1 January 2027, on `main` too. The application is correct: History files such a record under the UTC year of its recorded instant.

- `test_failed_attempt_history_explore_schedule_and_media` in `test_cuttings_api.py`
- `test_primary_record_multiselect_combines_with_fact_search_year_and_paging` in `test_history.py`

## Correction

Each test reads the instant that the server recorded and uses its UTC year: the completion time of the scheduled activity, and the creation time of the plant's operation receipt. The manual observation in the second test uses the same year, so the two records still share one year filter. No year is hardcoded for server-dated records. No assertion was removed or weakened.

## Checks

- Both complete files passed on 1 January 2027 (42 tests). Ruff, formatting and mypy passed.
- With a shifted clock in disposable containers, both tests passed in 12 consecutive runs that crossed midnight UTC into 2028. Both files passed on 31 December 2027 UTC with the local time zone already in 2028.
- With the clock at 15 June 2028, the backend unit tests (2322 passed), the integration suite (1238 passed) and the golden dataset (33 passed) passed.
- The complete frontend suite had one failure at that date, in the week strip test of `ScheduleRoutines.test.tsx`. It fixes the server's day at 27 December 2026 and uses the real date for its activities, so it fails from 3 January 2027. It is outside this change.

Independent review and canonical verification are pending.
