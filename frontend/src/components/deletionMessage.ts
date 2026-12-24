import { useSyncExternalStore } from "react";

/*
 * What a permanent delete says once the record's own page has closed. The page it closes to is a
 * different component, so the message lives beside the
 * pages and goes away when the person moves on from the one it was first shown on.
 */
interface Deletion {
  message: string;
  from: string;
  landing: string | null;
}

let deletion: Deletion | null = null;
const listeners = new Set<() => void>();

/** The page of an address, without its filters and tabs. */
export function pageOfAddress(address: string) {
  return address.split("?", 1)[0];
}

function set(next: Deletion | null) {
  deletion = next;
  for (const listener of listeners) listener();
}

/** `from` is the page the delete was asked on; the person may have left it in the meantime. */
export function announceDeleted(message: string, from: string) {
  const page = pageOfAddress(window.location.hash);
  set({ message, from, landing: page === from ? null : page });
}

/** Tells the message which page is on screen. */
export function showedPage(page: string) {
  if (!deletion || page === deletion.from) return;
  if (deletion.landing === null) deletion.landing = page;
  else if (page !== deletion.landing) set(null);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    // Signing out takes the workspace away, and the message with it.
    if (listeners.size === 0) deletion = null;
  };
}

export function useDeletionMessage() {
  return useSyncExternalStore(subscribe, () => deletion?.message ?? null);
}
