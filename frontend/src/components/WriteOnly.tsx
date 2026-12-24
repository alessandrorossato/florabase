import type { ReactNode } from "react";

import { useCanWrite } from "../auth/useCanWrite";

/** Draws actions that change data only where the session can save them. */
export function WriteOnly({ children }: { children: ReactNode }) {
  return useCanWrite() ? children : null;
}
