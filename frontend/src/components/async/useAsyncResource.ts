import { useCallback, useEffect, useEffectEvent, useState } from "react";

import {
  ApiError,
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../../auth/api";
import { useAuth } from "../../auth/context";
import {
  asyncLoading,
  asyncReady,
  readFailed,
  readStarted,
  type AsyncState,
} from "./asyncState";

export interface AsyncResourceOptions<T> {
  /** What the value belongs to: a record id, a local day, a filter. */
  resourceKey: string;
  load: (
    capability: ProtectedRequestCapability,
    signal: AbortSignal,
  ) => Promise<T>;
  /** A value already known for this key (for example from an earlier visit). */
  initial?: (capability: ProtectedRequestCapability) => T | undefined;
  enabled?: boolean;
}

/**
 * Reads one resource and keeps its last value while a newer one loads or fails.
 *
 * The key is part of the state: as soon as it changes, the previous key's value is gone from the
 * very same render, so a record, or a day, never shows another one's data. A 401 goes to the
 * session flow and is never an error of the view.
 */
export function useAsyncResource<T>({
  resourceKey,
  load,
  initial,
  enabled = true,
}: AsyncResourceOptions<T>): {
  state: AsyncState<T>;
  reload: () => void;
  /** Shows a newer value that a save has just returned. */
  replace: (value: T) => void;
} {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const first = (): AsyncState<T> => {
    const known = initial?.(capability);
    return known === undefined ? asyncLoading : asyncReady(known, "pending");
  };
  const [stored, setStored] = useState(() => ({
    key: resourceKey,
    state: first(),
  }));
  let shown = stored;
  if (stored.key !== resourceKey) {
    shown = { key: resourceKey, state: first() };
    setStored(shown);
  }
  const [attempt, setAttempt] = useState(0);
  const read = useEffectEvent((signal: AbortSignal) =>
    load(capability, signal),
  );
  useEffect(() => {
    if (!authorized || !enabled) return;
    const controller = new AbortController();
    const settle = (change: (current: AsyncState<T>) => AsyncState<T>) => {
      if (controller.signal.aborted) return;
      setStored((current) =>
        current.key === resourceKey
          ? { key: current.key, state: change(current.state) }
          : current,
      );
    };
    read(controller.signal).then(
      (next) => {
        settle(() => asyncReady(next));
      },
      (error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        else settle((current) => readFailed(current, error));
      },
    );
    return () => {
      controller.abort();
    };
  }, [attempt, authorized, capability, enabled, resourceKey, sessionExpired]);

  const reload = useCallback(() => {
    setStored((current) => ({
      key: current.key,
      state: readStarted(current.state),
    }));
    setAttempt((value) => value + 1);
  }, []);
  const replace = useCallback((value: T) => {
    setStored((current) => ({ key: current.key, state: asyncReady(value) }));
  }, []);
  return { state: shown.state, reload, replace };
}
