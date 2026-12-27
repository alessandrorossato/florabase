import type { EntryCategory } from "../events/eventData";
import { localDay, validDay } from "../schedule/calendar";
import {
  historyHash,
  historyParams,
  readHistoryState,
  saveHistoryState,
  type HistoryState,
} from "./state";
import {
  defaults,
  directoryRoutes,
  readDirectoryState,
  saveDirectoryState,
  savedViewHash,
  type SavedState,
} from "../saved-views/state";

export type DatePreset =
  | "all"
  | "this_month"
  | "last_3_months"
  | "this_year"
  | "custom";

export interface JournalDateFilter {
  datePreset: DatePreset;
  from: string;
  to: string;
}

const namedPresets = new Set<DatePreset>([
  "this_month",
  "last_3_months",
  "this_year",
]);

/**
 * One page, two addresses: `#/events` is the diary and `#/history` is everything. Keeping
 * both means every earlier link, bookmark and saved view still opens the list it described.
 */
export type JournalState =
  | ({
      scope: "diary";
      q: string;
      category: EntryCategory[];
      year: string;
    } & JournalDateFilter)
  | ({ scope: "all" } & HistoryState & JournalDateFilter);
export type JournalScope = JournalState["scope"];

const pathOf = (hash: string) => hash.split("?", 1)[0];

export const isJournalHash = (hash: string) =>
  ["#/events", "#/history"].includes(pathOf(hash));

function readDateFilter(hash: string): JournalDateFilter {
  const [, query = ""] = hash.split("?", 2);
  const params = new URLSearchParams(query);
  const rawPreset = params.get("dates") ?? "";
  if (namedPresets.has(rawPreset as DatePreset)) {
    return { datePreset: rawPreset as DatePreset, from: "", to: "" };
  }
  const rawFrom = params.get("from") ?? "";
  const rawTo = params.get("to") ?? "";
  const from = validDay(rawFrom) ? rawFrom : "";
  const to = validDay(rawTo) ? rawTo : "";
  if (from || to) {
    return { datePreset: "custom", from, to };
  }
  return { datePreset: "all", from: "", to: "" };
}

function readYearParam(hash: string): string {
  const [, query = ""] = hash.split("?", 2);
  const raw = new URLSearchParams(query).get("year");
  return raw && /^\d{1,4}$/.test(raw) && Number(raw) >= 1
    ? String(Number(raw))
    : "";
}

export function readJournalState(hash = window.location.hash): JournalState {
  const dates = readDateFilter(hash);
  if (pathOf(hash) === "#/history") {
    const history = readHistoryState(hash);
    return {
      scope: "all",
      ...history,
      // An explicit date range overrides a legacy year only when both are absent/present.
      ...(dates.datePreset !== "all" ? { year: "" } : {}),
      ...dates,
    };
  }
  const diaryYear = dates.datePreset === "all" ? readYearParam(hash) : "";
  return {
    scope: "diary",
    ...readDirectoryState("events", hash),
    year: diaryYear,
    ...dates,
  };
}

/** The other list with the same search and date choice; scope-specific filters do not carry over. */
export function withScope(
  state: JournalState,
  scope: JournalScope,
): JournalState {
  if (state.scope === scope) return state;
  const datePart: JournalDateFilter = {
    datePreset: state.datePreset,
    from: state.from,
    to: state.to,
  };
  return scope === "diary"
    ? ({
        scope,
        ...defaults.events,
        q: state.q,
        year: state.year,
        ...datePart,
      } satisfies JournalState)
    : ({
        scope,
        q: state.q,
        category: [],
        subject_kind: [],
        year: state.year,
        ...datePart,
      } satisfies JournalState);
}

export function clearedFilters(state: JournalState): JournalState {
  const noDates: JournalDateFilter = { datePreset: "all", from: "", to: "" };
  return state.scope === "diary"
    ? { ...state, category: [], year: "", ...noDates }
    : { ...state, category: [], subject_kind: [], year: "", ...noDates };
}

export function savedJournalState(state: JournalState): SavedState | null {
  return state.scope === "diary"
    ? saveDirectoryState("events", { q: state.q, category: state.category })
    : saveHistoryState(state);
}

export function hasActiveDateFilter(state: JournalState): boolean {
  return (
    Boolean(state.year) ||
    (state.datePreset !== "all" &&
      (state.datePreset !== "custom" || Boolean(state.from || state.to)))
  );
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function subtractMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const total = y * 12 + (m - 1) - months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = (total % 12) + 1;
  const clampedDay = Math.min(d, daysInMonth(targetYear, targetMonth));
  return `${String(targetYear).padStart(4, "0")}-${pad2(targetMonth)}-${pad2(clampedDay)}`;
}

export function resolveDateBounds(
  state: Pick<JournalDateFilter, "datePreset" | "from" | "to">,
  today = localDay(),
): { from: string; to: string } {
  const [year, month] = today.split("-").map(Number);
  switch (state.datePreset) {
    case "all":
      return { from: "", to: "" };
    case "this_month": {
      const y = String(year).padStart(4, "0");
      const m = pad2(month);
      return {
        from: `${y}-${m}-01`,
        to: `${y}-${m}-${pad2(daysInMonth(year, month))}`,
      };
    }
    case "last_3_months":
      return { from: subtractMonths(today, 3), to: today };
    case "this_year": {
      const y = String(year).padStart(4, "0");
      return { from: `${y}-01-01`, to: `${y}-12-31` };
    }
    case "custom":
      return { from: state.from, to: state.to };
  }
}

function appendDateHashParams(hash: string, state: JournalState): string {
  if (state.year) {
    if (state.scope === "diary") {
      const [path, query = ""] = hash.split("?", 2);
      const params = new URLSearchParams(query);
      params.set("year", state.year);
      return `${path}?${params}`;
    }
    return hash;
  }
  if (state.datePreset === "all") return hash;
  const [path, query = ""] = hash.split("?", 2);
  const params = new URLSearchParams(query);
  if (namedPresets.has(state.datePreset)) {
    params.set("dates", state.datePreset);
  } else if (state.datePreset === "custom") {
    if (state.from) params.set("from", state.from);
    if (state.to) params.set("to", state.to);
  }
  return params.size ? `${path}?${params}` : path;
}

export function journalHash(state: JournalState): string {
  const base =
    state.scope === "all"
      ? historyHash(state)
      : ((savedJournalState(state) &&
          savedViewHash("events", 1, savedJournalState(state)!)) ??
        `#/${directoryRoutes.events}`);
  return appendDateHashParams(base, state);
}

export function journalParams(
  state: JournalState,
  today = localDay(),
): URLSearchParams {
  let params: URLSearchParams;
  if (state.scope === "all") {
    params = historyParams(state);
  } else {
    params = new URLSearchParams({ scope: "diary" });
    if (state.q.trim()) params.set("q", state.q.trim());
    for (const type of state.category) params.append("entry_type", type);
    if (state.year) params.set("year", state.year);
  }
  if (!state.year && state.datePreset !== "all") {
    const bounds = resolveDateBounds(state, today);
    if (bounds.from) params.set("occurred_from", bounds.from);
    if (bounds.to) params.set("occurred_to", bounds.to);
  }
  return params;
}
