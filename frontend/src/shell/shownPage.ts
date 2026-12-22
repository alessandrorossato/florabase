import {
  createContext,
  useCallback,
  useContext,
  useSyncExternalStore,
} from "react";

/**
 * While the next section's code is still downloading, the address already names that section but
 * the previous page stays on screen (ASYNC-STATE-001). Code that reads the address for the page on
 * screen asks here, so the page being left does not take the next page's address as its own.
 *
 * App registers itself; without App (isolated tests) the address is always the page's own.
 */
let shown: { key: string; addressKey: () => string; hash: string } | null =
  null;

/** Called when a page has been committed to the screen; returns the way to forget it. */
export function registerShownPage(
  key: string,
  addressKey: () => string,
): () => void {
  shown = { key, addressKey, hash: window.location.hash };
  return () => {
    shown = null;
  };
}

/** True from a navigation to another page until that page is on screen. */
export function isLeavingPage(): boolean {
  return shown !== null && shown.addressKey() !== shown.key;
}

/** The address of the page on screen, which is the last one it had while another one loads. */
export function shownHash(): string {
  if (!shown || isLeavingPage()) return shown?.hash ?? window.location.hash;
  shown.hash = window.location.hash;
  return shown.hash;
}

/** The key of the page a component belongs to; the next page is already rendered with its own. */
export const PageKeyContext = createContext<string | null>(null);

/** The address of the page this component belongs to. */
export function useShownHash(
  subscribe: (changed: () => void) => () => void,
): string {
  const key = useContext(PageKeyContext);
  const read = useCallback(
    () =>
      key === null || shown === null || shown.addressKey() === key
        ? window.location.hash
        : shown.hash,
    [key],
  );
  return useSyncExternalStore(subscribe, read);
}
