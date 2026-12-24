import { useSyncExternalStore } from "react";

/*
 * What a permanent delete says once the record's own page has closed. The person lands wherever
 * the record was opened from, so the message belongs to the workspace and not to one page; it goes
 * away when they move on from there.
 */
let message: string | null = null;
let deletedPage = "";
let landingPage: string | null = null;
const listeners = new Set<() => void>();

const currentPage = () => window.location.hash.split("?", 1)[0];

function show(next: string | null) {
  message = next;
  for (const listener of listeners) listener();
}

function onNavigation() {
  const page = currentPage();
  if (message === null || page === deletedPage) return;
  landingPage ??= page;
  if (page !== landingPage) show(null);
}

/** Call before the record's page closes. */
export function announceDeleted(next: string) {
  deletedPage = currentPage();
  landingPage = null;
  show(next);
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    window.addEventListener("hashchange", onNavigation);
    window.addEventListener("popstate", onNavigation);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener("hashchange", onNavigation);
    window.removeEventListener("popstate", onNavigation);
    // Signing out takes the workspace away, and the message with it.
    message = null;
  };
}

export function useDeletedNotice() {
  return useSyncExternalStore(subscribe, () => message);
}
