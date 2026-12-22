/**
 * The one model for data that a view reads (ASYNC-STATE-001).
 *
 * - `loading`: first read, nothing to show yet.
 * - `ready`: a value is on screen. `refresh` says whether a newer read is running or has failed;
 *   in both cases the value stays.
 * - `error`: the first read failed, so there is nothing to keep.
 */
export type AsyncState<T> =
  | { status: "loading" }
  | { status: "ready"; value: T; refresh: "idle" | "pending" | "failed" }
  | { status: "error"; error: unknown };

export const asyncLoading = { status: "loading" } as const;

export function asyncReady<T>(
  value: T,
  refresh: "idle" | "pending" | "failed" = "idle",
): AsyncState<T> {
  return { status: "ready", value, refresh };
}

/** A read starts: a value on screen stays there, anything else goes back to first load. */
export function readStarted<T>(current: AsyncState<T>): AsyncState<T> {
  return current.status === "ready"
    ? { ...current, refresh: "pending" }
    : asyncLoading;
}

/** A read failed: a value on screen stays there and is marked as possibly out of date. */
export function readFailed<T>(
  current: AsyncState<T>,
  error: unknown,
): AsyncState<T> {
  return current.status === "ready"
    ? { ...current, refresh: "failed" }
    : { status: "error", error };
}

/**
 * The same rule for screens that own a `{ status: "ready", <records> }` state: after a failed
 * re-read the records stay and `failures` (above zero) asks the screen to show `StaleNotice`.
 * A new answer replaces the whole state, so the count goes away with it.
 */
export function keepAfterFailedRead<S extends { status: string }>(
  current: S,
):
  | (Extract<S, { status: "ready" }> & { failures: number })
  | { status: "error" } {
  if (current.status !== "ready") return { status: "error" };
  const shown = current as Extract<S, { status: "ready" }> & {
    failures?: number;
  };
  return { ...shown, failures: (shown.failures ?? 0) + 1 };
}
