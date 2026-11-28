/**
 * In-memory state of a bench scanning session (native app only): the last scanned route and
 * whether its quick-action sheet is open. Nothing is persisted.
 */
export interface ScanSessionState {
  route: string | null;
  sheetOpen: boolean;
}

let state: ScanSessionState = { route: null, sheetOpen: false };
const listeners = new Set<() => void>();

function set(next: ScanSessionState) {
  state = next;
  listeners.forEach((listener) => {
    listener();
  });
}

export const scanSession = {
  get: () => state,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** A label was scanned: open its quick actions. */
  start: (route: string) => {
    set({ route, sheetOpen: true });
  },
  closeSheet: () => {
    if (state.sheetOpen) set({ ...state, sheetOpen: false });
  },
  end: () => {
    if (state.route !== null || state.sheetOpen)
      set({ route: null, sheetOpen: false });
  },
};
