import { useState } from "react";

import type { AsyncState } from "./asyncState";

/** True from a failed refresh until one succeeds, so Retry does not make its own notice jump. */
export function useFailingRefresh<T>(state: AsyncState<T>): boolean {
  const refresh = state.status === "ready" ? state.refresh : "idle";
  const [failing, setFailing] = useState(refresh === "failed");
  const next = refresh === "pending" ? failing : refresh === "failed";
  if (next !== failing) setFailing(next);
  return next;
}
