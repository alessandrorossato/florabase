"""Pure recurrence date calculation for scheduled routines (SCHEDULE-003)."""

from __future__ import annotations

import calendar
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from typing import Literal

RoutineUnit = Literal["day", "week", "month", "year"]
RoutineCountsFrom = Literal["done", "planned"]

MAX_EXPECTED_PER_ROUTINE = 64
MAX_EXPECTED_TOTAL = 500
MAX_EXPECTED_RANGE_DAYS = 400
MAX_EXPECTED_HORIZON_DAYS = 730


@dataclass(frozen=True)
class RoutineRule:
    every: int
    unit: RoutineUnit
    counts_from: RoutineCountsFrom
    months: tuple[int, ...] | None
    ends_on: date | None
    anchor_day: int


def _normalize_months(months: Iterable[int] | None) -> frozenset[int] | None:
    if months is None:
        return None
    allowed = frozenset(months)
    if not allowed or len(allowed) == 12:
        return None
    return allowed


def _add_interval(base: date, every: int, unit: RoutineUnit, anchor_day: int) -> date | None:
    if unit == "day":
        ordinal = base.toordinal() + every
        return date.fromordinal(ordinal) if ordinal <= date.max.toordinal() else None
    if unit == "week":
        ordinal = base.toordinal() + every * 7
        return date.fromordinal(ordinal) if ordinal <= date.max.toordinal() else None
    if unit == "month":
        total_months = (base.year - 1) * 12 + (base.month - 1) + every
        year = total_months // 12 + 1
        month = total_months % 12 + 1
        if year > date.max.year:
            return None
        day = min(anchor_day, calendar.monthrange(year, month)[1])
        return date(year, month, day)
    year = base.year + every
    if year > date.max.year:
        return None
    day = min(anchor_day, calendar.monthrange(year, base.month)[1])
    return date(year, base.month, day)


def _snap_to_allowed_month(candidate: date, allowed: frozenset[int] | None) -> date | None:
    if allowed is None or candidate.month in allowed:
        return candidate
    later_in_year = [m for m in allowed if m > candidate.month]
    if later_in_year:
        return date(candidate.year, min(later_in_year), 1)
    next_year = candidate.year + 1
    if next_year > date.max.year:
        return None
    return date(next_year, min(allowed), 1)


def _advance_planned_unrestricted(
    planned_for: date, done_on: date, every: int, unit: RoutineUnit, anchor_day: int
) -> date | None:
    if done_on < planned_for:
        return _add_interval(planned_for, every, unit, anchor_day)
    if unit in ("day", "week"):
        step = every if unit == "day" else every * 7
        steps = (done_on.toordinal() - planned_for.toordinal()) // step + 1
        ordinal = planned_for.toordinal() + steps * step
        return date.fromordinal(ordinal) if ordinal <= date.max.toordinal() else None
    if unit == "month":
        month_diff = (done_on.year - planned_for.year) * 12 + (done_on.month - planned_for.month)
        steps = max(1, month_diff // every)
        candidate = _add_interval(planned_for, steps * every, "month", anchor_day)
        while candidate is not None and candidate <= done_on:
            candidate = _add_interval(candidate, every, "month", anchor_day)
        return candidate
    year_diff = done_on.year - planned_for.year
    steps = max(1, year_diff // every)
    candidate = _add_interval(planned_for, steps * every, "year", anchor_day)
    while candidate is not None and candidate <= done_on:
        candidate = _add_interval(candidate, every, "year", anchor_day)
    return candidate


def _effective_done_day(done_on: date, anchor_day: int) -> int:
    last_day = calendar.monthrange(done_on.year, done_on.month)[1]
    if done_on.day == last_day and anchor_day > done_on.day:
        return anchor_day
    return done_on.day


def next_occurrence(
    *,
    every: int,
    unit: RoutineUnit,
    counts_from: RoutineCountsFrom,
    months: Iterable[int] | None,
    ends_on: date | None,
    anchor_day: int,
    planned_for: date,
    done_on: date,
) -> date | None:
    """Compute the next occurrence date after closing an activity, or None if the routine ends."""
    allowed = _normalize_months(months)

    if counts_from == "done":
        effective_anchor = (
            _effective_done_day(done_on, anchor_day) if unit in ("month", "year") else anchor_day
        )
        candidate = _add_interval(done_on, every, unit, effective_anchor)
        if candidate is None:
            return None
        candidate = _snap_to_allowed_month(candidate, allowed)
        if candidate is None:
            return None
        if ends_on is not None and candidate > ends_on:
            return None
        return candidate

    if allowed is None:
        candidate = _advance_planned_unrestricted(planned_for, done_on, every, unit, anchor_day)
        if candidate is None:
            return None
        if ends_on is not None and candidate > ends_on:
            return None
        return candidate

    current = planned_for
    while True:
        stepped = _add_interval(current, every, unit, anchor_day)
        if stepped is None:
            return None
        candidate = _snap_to_allowed_month(stepped, allowed)
        if candidate is None:
            return None
        if ends_on is not None and candidate > ends_on:
            return None
        if candidate > done_on:
            return candidate
        current = candidate


def expected_occurrences(
    *,
    rule: RoutineRule,
    open_due_on: date,
    open_planned_for: date,
    today: date,
    range_from: date,
    range_to: date,
    limit: int = MAX_EXPECTED_PER_ROUTINE,
) -> tuple[list[date], bool]:
    """Compute expected future dates for an active routine in [range_from, range_to].

    The open planned activity itself is real and not returned here.
    Returns (dates, capped).
    """
    if range_from > range_to or limit <= 0:
        return [], False

    effective_to = min(range_to, rule.ends_on) if rule.ends_on is not None else range_to
    if effective_to < range_from:
        return [], False

    simulated_done = max(open_due_on, today)
    candidate = next_occurrence(
        every=rule.every,
        unit=rule.unit,
        counts_from=rule.counts_from,
        months=rule.months,
        ends_on=rule.ends_on,
        anchor_day=rule.anchor_day,
        planned_for=open_planned_for,
        done_on=simulated_done,
    )

    if (
        candidate is not None
        and candidate < range_from
        and _normalize_months(rule.months) is None
        and range_from > date.min
    ):
        jump_anchor = (
            _effective_done_day(candidate, rule.anchor_day)
            if rule.counts_from == "done" and rule.unit in ("month", "year")
            else rule.anchor_day
        )
        candidate = _advance_planned_unrestricted(
            candidate,
            date.fromordinal(range_from.toordinal() - 1),
            rule.every,
            rule.unit,
            jump_anchor,
        )

    results: list[date] = []
    capped = False
    while candidate is not None and candidate <= effective_to:
        if candidate >= range_from:
            if len(results) >= limit:
                capped = True
                break
            results.append(candidate)
        candidate = next_occurrence(
            every=rule.every,
            unit=rule.unit,
            counts_from=rule.counts_from,
            months=rule.months,
            ends_on=rule.ends_on,
            anchor_day=rule.anchor_day,
            planned_for=candidate,
            done_on=candidate,
        )
    return results, capped
