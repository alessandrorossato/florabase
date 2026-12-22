import { createContext, useContext } from "react";

export type Announce = (message: string) => void;

/** Without a provider (isolated component tests) an announcement is a no-op. */
export const AnnouncerContext = createContext<Announce>(() => undefined);

/**
 * Says something politely to screen readers through the app's one persistent live region. Use it
 * for events that change the page without moving the focus; visible text stays the caller's job.
 */
export function useAnnounce(): Announce {
  return useContext(AnnouncerContext);
}
