import { createContext, useContext } from "react";

/**
 * True while the page shows copies kept on this device without a connection (OFFLINE-READ-001).
 * Shared headers and toolbars then leave out what would only fail.
 */
export const LookOnlyContext = createContext(false);

export function useLookOnly(): boolean {
  return useContext(LookOnlyContext);
}
