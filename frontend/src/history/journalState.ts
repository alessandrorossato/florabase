import type { EntryCategory } from "../events/eventData";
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

/**
 * One page, two addresses: `#/events` is the diary and `#/history` is everything. Keeping
 * both means every earlier link, bookmark and saved view still opens the list it described.
 */
export type JournalState =
  | { scope: "diary"; q: string; category: EntryCategory[] }
  | ({ scope: "all" } & HistoryState);
export type JournalScope = JournalState["scope"];

const pathOf = (hash: string) => hash.split("?", 1)[0];

export const isJournalHash = (hash: string) =>
  ["#/events", "#/history"].includes(pathOf(hash));

export function readJournalState(hash = window.location.hash): JournalState {
  return pathOf(hash) === "#/history"
    ? { scope: "all", ...readHistoryState(hash) }
    : { scope: "diary", ...readDirectoryState("events", hash) };
}

/** The other list with the same search; its own filters do not carry over. */
export function withScope(state: JournalState, scope: JournalScope) {
  if (state.scope === scope) return state;
  return scope === "diary"
    ? ({ scope, ...defaults.events, q: state.q } satisfies JournalState)
    : ({
        scope,
        q: state.q,
        category: [],
        subject_kind: [],
        year: "",
      } satisfies JournalState);
}

export function clearedFilters(state: JournalState): JournalState {
  return state.scope === "diary"
    ? { ...state, category: [] }
    : { ...state, category: [], subject_kind: [], year: "" };
}

export function savedJournalState(state: JournalState): SavedState | null {
  return state.scope === "diary"
    ? saveDirectoryState("events", { q: state.q, category: state.category })
    : saveHistoryState(state);
}

export function journalHash(state: JournalState): string {
  if (state.scope === "all") return historyHash(state);
  const saved = savedJournalState(state);
  return (
    (saved && savedViewHash("events", 1, saved)) ??
    `#/${directoryRoutes.events}`
  );
}

export function journalParams(state: JournalState): URLSearchParams {
  if (state.scope === "all") return historyParams(state);
  const params = new URLSearchParams({ scope: "diary" });
  if (state.q.trim()) params.set("q", state.q.trim());
  for (const type of state.category) params.append("entry_type", type);
  return params;
}
