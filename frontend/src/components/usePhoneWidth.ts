import { useMediaQuery } from "./useMediaQuery";

/** The phone layout breakpoint shared with the CSS (`max-width: 48rem`). */
export const PHONE_QUERY = "(max-width: 48rem)";

/** True at phone width (MOBILE-UX-001); follows rotation and resizes. */
export function usePhoneWidth(): boolean {
  return useMediaQuery(PHONE_QUERY);
}

/** Between the phone and the computer layout: the rail, with the side panel closed at first. */
export const TABLET_QUERY = "(min-width: 48.01rem) and (max-width: 75rem)";

/** Phone and tablet: a workspace's page shows its links first (SHELL-NAV-001). */
export const COMPACT_QUERY = "(max-width: 75rem)";
