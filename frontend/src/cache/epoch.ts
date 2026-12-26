/**
 * Two small marks shared by everything this device keeps for reading (the read cache and the
 * offline copy). They live in localStorage because they must take effect at once, while IndexedDB
 * works in the background: the epoch, replaced when the copies are deleted (a copy of another
 * epoch is never served, even before its deletion ends), and the number of writes so far (a copy
 * read before the last write is outdated).
 */
export const EPOCH_KEY = "florabase.readCache.epoch";
export const WRITES_KEY = "florabase.readCache.writes";

export interface Marks {
  epoch: string;
  writes: number;
}

/** Stands in for the stored epoch when localStorage refused the new one. */
let unsavedEpoch: string | null = null;

function newEpoch(): string {
  return `${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
}

/** Null where nothing is saved: without IndexedDB there are no copies to mark. */
export function marks(): Marks | null {
  if (typeof indexedDB === "undefined") return null;
  try {
    const store = window.localStorage;
    let epoch = unsavedEpoch ?? store.getItem(EPOCH_KEY);
    if (!epoch) {
      epoch = newEpoch();
      store.setItem(EPOCH_KEY, epoch);
    }
    return { epoch, writes: Number(store.getItem(WRITES_KEY) ?? 0) };
  } catch {
    return null;
  }
}

/** From this call on no copy saved so far is served again. */
export function startNewEpoch(): void {
  const epoch = newEpoch();
  try {
    window.localStorage.setItem(EPOCH_KEY, epoch);
    unsavedEpoch = null;
  } catch {
    // Until this app closes the epoch lives here; then the emptied storage has to do.
    unsavedEpoch = epoch;
  }
}

/** False when the mark could not be stored. */
export function countWrite(): boolean {
  try {
    const store = window.localStorage;
    store.setItem(
      WRITES_KEY,
      String(Number(store.getItem(WRITES_KEY) ?? 0) + 1),
    );
    return true;
  } catch {
    return false;
  }
}
