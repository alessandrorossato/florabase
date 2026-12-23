import { useSyncExternalStore } from "react";

/**
 * What the page on screen got from this device instead of the server (OFFLINE-READ-001). App
 * starts it again for every page; the notice above the page reads it.
 */
export interface OfflineCopies {
  /** When the oldest copy on the page was stored; null while everything came from the server. */
  oldest: number | null;
  /** Something the page asked for was never stored here. */
  missing: boolean;
}

const none: OfflineCopies = { oldest: null, missing: false };
let current = none;
const listeners = new Set<() => void>();

function set(next: OfflineCopies): void {
  if (next.oldest === current.oldest && next.missing === current.missing)
    return;
  current = next;
  for (const listener of [...listeners]) listener();
}

export function noteServedCopy(storedAt: number): void {
  set({ ...current, oldest: Math.min(current.oldest ?? storedAt, storedAt) });
}

export function noteMissingCopy(): void {
  set({ ...current, missing: true });
}

export function resetOfflineCopies(): void {
  set(none);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useOfflineCopies(): OfflineCopies {
  return useSyncExternalStore(subscribe, () => current);
}
