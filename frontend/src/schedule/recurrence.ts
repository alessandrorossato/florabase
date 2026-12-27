/**
 * Pure recurrence date calculation for scheduled routines (SCHEDULE-003).
 *
 * Mirrors backend/src/florabase/schedule/recurrence.py and is verified against the
 * shared fixture table backend/tests/fixtures/schedule/recurrence_cases.json.
 */
import type { components } from "../api/schema";
import { calendarDate } from "./calendar";
import { formatDate } from "../i18n/format";

export type RoutineUnit = components["schemas"]["RoutineSummary"]["unit"];
export type RoutineCountsFrom =
  components["schemas"]["RoutineSummary"]["counts_from"];
export type RoutineSummary = components["schemas"]["RoutineSummary"];

export interface RoutineRule {
  every: number;
  unit: RoutineUnit;
  counts_from: RoutineCountsFrom;
  months: readonly number[] | null;
  ends_on: string | null;
  anchor_day: number;
}

export const MAX_EXPECTED_PER_ROUTINE = 64;
export const DEFAULT_GROWING_SEASON_MONTHS = [3, 4, 5, 6, 7, 8, 9, 10] as const;

const MAX_YEAR = 9999;

interface CivilDate {
  year: number;
  month: number;
  day: number;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  if (month === 4 || month === 6 || month === 9 || month === 11) return 30;
  return 31;
}

function parseIso(iso: string): CivilDate {
  return {
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)),
    day: Number(iso.slice(8, 10)),
  };
}

function formatIso(d: CivilDate): string {
  return `${String(d.year).padStart(4, "0")}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
}

/** Howard Hinnant's civil-to-days algorithm (days since 1970-01-01). */
function daysFromCivil(y: number, m: number, d: number): number {
  const yr = m <= 2 ? y - 1 : y;
  const era = Math.floor(yr / 400);
  const yoe = yr - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Howard Hinnant's days-to-civil algorithm. */
function civilFromDays(z: number): CivilDate {
  const shifted = z + 719468;
  const era = Math.floor(shifted / 146097);
  const doe = shifted - era * 146097;
  const yoe = Math.floor(
    (doe -
      Math.floor(doe / 1460) +
      Math.floor(doe / 36524) -
      Math.floor(doe / 146096)) /
      365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return { year: y + (m <= 2 ? 1 : 0), month: m, day: d };
}

const MAX_ORDINAL = daysFromCivil(9999, 12, 31);
const MIN_ORDINAL = daysFromCivil(1, 1, 1);

export function addDaysIso(iso: string, delta: number): string | null {
  const d = parseIso(iso);
  const ord = daysFromCivil(d.year, d.month, d.day) + delta;
  if (ord < MIN_ORDINAL || ord > MAX_ORDINAL) return null;
  return formatIso(civilFromDays(ord));
}

function normalizeMonths(
  months: readonly number[] | null | undefined,
): ReadonlySet<number> | null {
  if (!months) return null;
  const allowed = new Set(months);
  if (allowed.size === 0 || allowed.size === 12) return null;
  return allowed;
}

function effectiveDoneDay(doneOn: CivilDate, anchorDay: number): number {
  const lastDay = daysInMonth(doneOn.year, doneOn.month);
  if (doneOn.day === lastDay && anchorDay > doneOn.day) {
    return anchorDay;
  }
  return doneOn.day;
}

function addInterval(
  base: CivilDate,
  every: number,
  unit: RoutineUnit,
  anchorDay: number,
): CivilDate | null {
  if (unit === "day") {
    const ord = daysFromCivil(base.year, base.month, base.day) + every;
    return ord <= MAX_ORDINAL ? civilFromDays(ord) : null;
  }
  if (unit === "week") {
    const ord = daysFromCivil(base.year, base.month, base.day) + every * 7;
    return ord <= MAX_ORDINAL ? civilFromDays(ord) : null;
  }
  if (unit === "month") {
    const totalMonths = (base.year - 1) * 12 + (base.month - 1) + every;
    const year = Math.floor(totalMonths / 12) + 1;
    const month = (totalMonths % 12) + 1;
    if (year > MAX_YEAR) return null;
    const day = Math.min(anchorDay, daysInMonth(year, month));
    return { year, month, day };
  }
  const year = base.year + every;
  if (year > MAX_YEAR) return null;
  const day = Math.min(anchorDay, daysInMonth(year, base.month));
  return { year, month: base.month, day };
}

function snapToAllowedMonth(
  candidate: CivilDate,
  allowed: ReadonlySet<number> | null,
): CivilDate | null {
  if (!allowed || allowed.has(candidate.month)) return candidate;
  const sorted = [...allowed].sort((a, b) => a - b);
  const later = sorted.find((m) => m > candidate.month);
  if (later !== undefined) {
    return { year: candidate.year, month: later, day: 1 };
  }
  const nextYear = candidate.year + 1;
  if (nextYear > MAX_YEAR) return null;
  return { year: nextYear, month: sorted[0], day: 1 };
}

function compareCivil(a: CivilDate, b: CivilDate): number {
  if (a.year !== b.year) return a.year - b.year;
  if (a.month !== b.month) return a.month - b.month;
  return a.day - b.day;
}

function advancePlannedUnrestricted(
  plannedFor: CivilDate,
  doneOn: CivilDate,
  every: number,
  unit: RoutineUnit,
  anchorDay: number,
): CivilDate | null {
  if (compareCivil(doneOn, plannedFor) < 0) {
    return addInterval(plannedFor, every, unit, anchorDay);
  }
  if (unit === "day" || unit === "week") {
    const step = unit === "day" ? every : every * 7;
    const pOrd = daysFromCivil(
      plannedFor.year,
      plannedFor.month,
      plannedFor.day,
    );
    const dOrd = daysFromCivil(doneOn.year, doneOn.month, doneOn.day);
    const steps = Math.floor((dOrd - pOrd) / step) + 1;
    const ord = pOrd + steps * step;
    return ord <= MAX_ORDINAL ? civilFromDays(ord) : null;
  }
  if (unit === "month") {
    const monthDiff =
      (doneOn.year - plannedFor.year) * 12 + (doneOn.month - plannedFor.month);
    const steps = Math.max(1, Math.floor(monthDiff / every));
    let candidate = addInterval(plannedFor, steps * every, "month", anchorDay);
    while (candidate !== null && compareCivil(candidate, doneOn) <= 0) {
      candidate = addInterval(candidate, every, "month", anchorDay);
    }
    return candidate;
  }
  const yearDiff = doneOn.year - plannedFor.year;
  const steps = Math.max(1, Math.floor(yearDiff / every));
  let candidate = addInterval(plannedFor, steps * every, "year", anchorDay);
  while (candidate !== null && compareCivil(candidate, doneOn) <= 0) {
    candidate = addInterval(candidate, every, "year", anchorDay);
  }
  return candidate;
}

export function nextOccurrence(params: {
  every: number;
  unit: RoutineUnit;
  counts_from: RoutineCountsFrom;
  months: readonly number[] | null;
  ends_on: string | null;
  anchor_day: number;
  planned_for: string;
  done_on: string;
}): string | null {
  const allowed = normalizeMonths(params.months);
  const plannedFor = parseIso(params.planned_for);
  const doneOn = parseIso(params.done_on);
  const endsOn = params.ends_on ? parseIso(params.ends_on) : null;

  if (params.counts_from === "done") {
    const effectiveAnchor =
      params.unit === "month" || params.unit === "year"
        ? effectiveDoneDay(doneOn, params.anchor_day)
        : params.anchor_day;
    let candidate = addInterval(
      doneOn,
      params.every,
      params.unit,
      effectiveAnchor,
    );
    if (!candidate) return null;
    candidate = snapToAllowedMonth(candidate, allowed);
    if (!candidate) return null;
    if (endsOn && compareCivil(candidate, endsOn) > 0) return null;
    return formatIso(candidate);
  }

  if (!allowed) {
    const candidate = advancePlannedUnrestricted(
      plannedFor,
      doneOn,
      params.every,
      params.unit,
      params.anchor_day,
    );
    if (!candidate) return null;
    if (endsOn && compareCivil(candidate, endsOn) > 0) return null;
    return formatIso(candidate);
  }

  let current = plannedFor;
  for (;;) {
    const stepped = addInterval(
      current,
      params.every,
      params.unit,
      params.anchor_day,
    );
    if (!stepped) return null;
    const candidate = snapToAllowedMonth(stepped, allowed);
    if (!candidate) return null;
    if (endsOn && compareCivil(candidate, endsOn) > 0) return null;
    if (compareCivil(candidate, doneOn) > 0) return formatIso(candidate);
    current = candidate;
  }
}

export function expectedOccurrences(params: {
  rule: RoutineRule;
  open_due_on: string;
  open_planned_for: string;
  today: string;
  range_from: string;
  range_to: string;
  limit?: number;
}): { dates: string[]; capped: boolean } {
  const limit = params.limit ?? MAX_EXPECTED_PER_ROUTINE;
  if (params.range_from > params.range_to || limit <= 0) {
    return { dates: [], capped: false };
  }
  const effectiveTo =
    params.rule.ends_on && params.rule.ends_on < params.range_to
      ? params.rule.ends_on
      : params.range_to;
  if (effectiveTo < params.range_from) {
    return { dates: [], capped: false };
  }

  const simulatedDone =
    params.open_due_on >= params.today ? params.open_due_on : params.today;
  let candidate = nextOccurrence({
    every: params.rule.every,
    unit: params.rule.unit,
    counts_from: params.rule.counts_from,
    months: params.rule.months,
    ends_on: params.rule.ends_on,
    anchor_day: params.rule.anchor_day,
    planned_for: params.open_planned_for,
    done_on: simulatedDone,
  });

  if (
    candidate !== null &&
    candidate < params.range_from &&
    normalizeMonths(params.rule.months) === null &&
    params.range_from > "0001-01-01"
  ) {
    const candCivil = parseIso(candidate);
    const jumpAnchor =
      params.rule.counts_from === "done" &&
      (params.rule.unit === "month" || params.rule.unit === "year")
        ? effectiveDoneDay(candCivil, params.rule.anchor_day)
        : params.rule.anchor_day;
    const dayBefore = addDaysIso(params.range_from, -1);
    if (dayBefore) {
      const jumped = advancePlannedUnrestricted(
        candCivil,
        parseIso(dayBefore),
        params.rule.every,
        params.rule.unit,
        jumpAnchor,
      );
      candidate = jumped ? formatIso(jumped) : null;
    }
  }

  const dates: string[] = [];
  let capped = false;
  while (candidate !== null && candidate <= effectiveTo) {
    if (candidate >= params.range_from) {
      if (dates.length >= limit) {
        capped = true;
        break;
      }
      dates.push(candidate);
    }
    candidate = nextOccurrence({
      every: params.rule.every,
      unit: params.rule.unit,
      counts_from: params.rule.counts_from,
      months: params.rule.months,
      ends_on: params.rule.ends_on,
      anchor_day: params.rule.anchor_day,
      planned_for: candidate,
      done_on: candidate,
    });
  }
  return { dates, capped };
}

/** Human-readable short rhythm phrase, e.g. "Every 3 days", "Every week · Mar–Oct". */
export function formatRoutineRhythm(rule: {
  every: number;
  unit: RoutineUnit;
  months?: readonly number[] | null;
}): string {
  const unitNames: Record<RoutineUnit, [string, string]> = {
    day: ["day", "days"],
    week: ["week", "weeks"],
    month: ["month", "months"],
    year: ["year", "years"],
  };
  const [singular, plural] = unitNames[rule.unit];
  const base =
    rule.every === 1
      ? `Every ${singular}`
      : `Every ${String(rule.every)} ${plural}`;
  const months = rule.months;
  if (!months || months.length === 0 || months.length === 12) return base;
  const sorted = [...months].sort((a, b) => a - b);
  const shortMonth = (m: number) =>
    formatDate(new Date(2026, m - 1, 1), { month: "short" });
  // Runs of months, also across the new year: "Mar–Oct, Dec", "Nov–Feb".
  const runs: number[][] = [];
  for (const month of sorted) {
    const run = runs.at(-1);
    if (run?.at(-1) === month - 1) run.push(month);
    else runs.push([month]);
  }
  const first = runs[0];
  const last = runs.at(-1);
  if (last && runs.length > 1 && first[0] === 1 && last.at(-1) === 12) {
    last.push(...first);
    runs.shift();
  }
  const named = runs.map((run) =>
    run.length > 2
      ? `${shortMonth(run[0])}–${shortMonth(run[run.length - 1])}`
      : run.map(shortMonth).join(", "),
  );
  return `${base} · ${named.join(", ")}`;
}

/** Preview up to `count` next occurrence dates assuming the first activity is done on time. */
export function previewNextDates(
  rule: RoutineRule,
  firstDueOn: string,
  count = 4,
): string[] {
  const out: string[] = [];
  let current = firstDueOn;
  for (let i = 0; i < count; i += 1) {
    const next = nextOccurrence({
      every: rule.every,
      unit: rule.unit,
      counts_from: rule.counts_from,
      months: rule.months,
      ends_on: rule.ends_on,
      anchor_day: rule.anchor_day,
      planned_for: current,
      done_on: current,
    });
    if (!next) break;
    out.push(next);
    current = next;
  }
  return out;
}

/** Short date in words, e.g. "29 Dec" or "Tue 29 Dec". */
export function formatShortDay(
  iso: string,
  options?: { weekday?: boolean; yearIfDifferentFrom?: string },
): string {
  const d = calendarDate(iso);
  const includeYear =
    options?.yearIfDifferentFrom !== undefined &&
    iso.slice(0, 4) !== options.yearIfDifferentFrom.slice(0, 4);
  return formatDate(d, {
    ...(options?.weekday ? { weekday: "short" } : {}),
    day: "numeric",
    month: "short",
    ...(includeYear ? { year: "numeric" } : {}),
  });
}
