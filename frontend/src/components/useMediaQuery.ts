import { useCallback, useSyncExternalStore } from "react";

// Some environments (and tests) provide no matchMedia, or a partial list without listeners.
function read(query: string): Partial<MediaQueryList> {
  return typeof window.matchMedia === "function"
    ? window.matchMedia(query)
    : {};
}

/** Whether a media query matches now; follows rotation and resizes. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = read(query);
      // A resize also re-reads the query, for environments whose list never notifies.
      window.addEventListener("resize", onChange);
      if (typeof list.addEventListener === "function")
        list.addEventListener("change", onChange);
      return () => {
        window.removeEventListener("resize", onChange);
        list.removeEventListener?.("change", onChange);
      };
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => read(query).matches === true,
    () => false,
  );
}
