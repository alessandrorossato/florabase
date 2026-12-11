import { useSyncExternalStore } from "react";

/** The phone layout breakpoint shared with the CSS (`max-width: 48rem`). */
export const PHONE_QUERY = "(max-width: 48rem)";

// Some environments (and tests) provide a partial MediaQueryList without listeners.
function phoneQuery(): Partial<MediaQueryList> {
  const query: Partial<MediaQueryList> = window.matchMedia(PHONE_QUERY);
  return query;
}

function subscribe(onChange: () => void) {
  const query = phoneQuery();
  // A resize also re-reads the query, for environments whose MediaQueryList never notifies.
  window.addEventListener("resize", onChange);
  if (typeof query.addEventListener === "function")
    query.addEventListener("change", onChange);
  return () => {
    window.removeEventListener("resize", onChange);
    query.removeEventListener?.("change", onChange);
  };
}

/** True at phone width (MOBILE-UX-001); follows rotation and resizes. */
export function usePhoneWidth(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => phoneQuery().matches === true,
    () => false,
  );
}
