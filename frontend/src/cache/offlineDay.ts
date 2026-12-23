import type { components } from "../api/schema";

/**
 * Today and the Schedule ask the server about one calendar day. Without a connection the copy may
 * be from an earlier day (OFFLINE-READ-001): its planned work is sorted again for the day it is
 * read on, so yesterday's "due today" shows as overdue.
 */
type Activity = components["schemas"]["ScheduleResponse"];
type Overview = components["schemas"]["DashboardOverview"];
type SchedulePage = components["schemas"]["SchedulePage"];

const DATED = /^\/api\/v1\/(dashboard|schedule)(\/|\?|$)/;

function split(path: string): [string, URLSearchParams] {
  const [base, query = ""] = path.split("?", 2);
  return [base, new URLSearchParams(query)];
}

/** The day a dated question asks about, or null for any other path. */
export function dayOfPath(path: string): string | null {
  return DATED.test(path) ? split(path)[1].get("today") : null;
}

/**
 * The same question, whichever day it was asked on. A window (overdue, today, next 7 days) was
 * filtered by the server for its own day, so it is never the same question on another one.
 */
export function sameQuestionAnyDay(a: string, b: string): boolean {
  const [baseA, paramsA] = split(a);
  const [baseB, paramsB] = split(b);
  if (baseA !== baseB || paramsA.has("window")) return false;
  paramsA.delete("today");
  paramsB.delete("today");
  return paramsA.toString() === paramsB.toString();
}

function onDay(item: Activity, day: string): Activity {
  return {
    ...item,
    overdue: item.status === "planned" && item.due_on < day,
  };
}

function overviewOnDay(overview: Overview, day: string): Overview {
  const seen = new Set<string>();
  const items = [
    ...overview.overdue_items,
    ...overview.due_today_items,
    ...overview.next_seven_days_items,
  ]
    .filter(({ id }) => !seen.has(id) && seen.add(id))
    .map((item) => onDay(item, day));
  const later = overview.next_seven_days_items;
  const nowOverdue = later.filter(({ due_on }) => due_on < day).length;
  const nowToday = later.filter(({ due_on }) => due_on === day).length;
  return {
    ...overview,
    today: day,
    overdue: overview.overdue + overview.due_today + nowOverdue,
    due_today: nowToday,
    next_seven_days: Math.max(
      0,
      overview.next_seven_days - nowOverdue - nowToday,
    ),
    overdue_items: items.filter(({ due_on }) => due_on < day),
    due_today_items: items.filter(({ due_on }) => due_on === day),
    next_seven_days_items: items.filter(({ due_on }) => due_on > day),
    upcoming: overview.upcoming.map((item) => onDay(item, day)),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** A dashboard, a schedule page or one activity from an earlier day, as it reads on `day`. */
export function adaptToDay(body: unknown, day: string): unknown {
  if (!isRecord(body)) return body;
  if (isRecord(body.overview))
    return {
      ...body,
      overview: overviewOnDay(body.overview as unknown as Overview, day),
    };
  if (Array.isArray(body.items)) {
    const page = body as unknown as SchedulePage;
    const items = page.items.map((item) => onDay(item, day));
    const planned = items.filter(({ status }) => status === "planned");
    return {
      ...page,
      today: day,
      items,
      overdue_count: planned.filter(({ due_on }) => due_on < day).length,
      today_count: planned.filter(({ due_on }) => due_on === day).length,
    };
  }
  return typeof body.due_on === "string"
    ? onDay(body as unknown as Activity, day)
    : body;
}
