# Schedule week strip test date — source verification

Base `f53e573ea5d7df49d68de203f9bc5823d79991ed`. Test-only change. No product code, migration or API change.

## Problem

The test "the week strip and Postpone all count what other pages of the list hold" in `ScheduleRoutines.test.tsx` fixes the server's day at 27 December 2026, while the browser used the real date. The strip starts from the server's day and takes its month from the browser. The test fails from 3 January 2027, on `main` too. Server and browser agree on the date in normal use, so this is a fault of the test.

## Correction

The test sets the browser's date to the server's day. The clock is restored after each test in the file. No assertion, mocked response or activity changed.

Only changing the activities to the server's day was not enough: the test then failed from February, because the strip moved to the browser's month.

## Checks

- ESLint, Stylelint, Prettier and TypeScript passed.
- The 113 schedule tests passed on the current date and with the clock moved to ten dates from 1 January 2027 to 15 June 2028, including month ends, year end and 29 February. The corrected file passed in time zones UTC+14 and UTC-11.
- With this correction and the history test year correction, the complete frontend suite (2832 passed, 12 skipped) and backend unit suite (2322 passed, 5 skipped) passed at 20 and 31 January 2027, 31 December 2027 and 29 February 2028. The integration suite passed at 31 January 2027 (1238 passed).
- At 29 February 2028 the integration suite had one failure in `test_field_captures.py`. The test adds one year to the current date, which is invalid on a leap day. It is outside this change.

Independent review and canonical verification are pending.
