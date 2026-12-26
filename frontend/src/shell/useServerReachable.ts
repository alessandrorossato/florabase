import { useCallback, useEffect, useState } from "react";

import { buildTransportFetchInit, resolveApiUrl } from "../auth/transport";

/** While the server does not answer, it is asked again this often. */
const RECHECK_MS = 30_000;

/**
 * Whether the Florabase server answers. Asked when the app opens, when the device reports that its
 * network came or went, when `occasion` changes, and every 30 s while there is no answer. The browser's own "offline" state
 * is only a reason to ask: a server on the same machine or home network may still be reachable.
 */
export function useServerReachable(
  enabled: boolean,
  occasion = "",
): {
  reachable: boolean;
  checking: boolean;
  check: () => void;
} {
  const [reachable, setReachable] = useState(true);
  const [checking, setChecking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const check = useCallback(() => {
    setChecking(true);
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void fetch(
      resolveApiUrl("/api/v1/health"),
      buildTransportFetchInit(
        { signal: controller.signal },
        { includeBearer: false },
      ),
    )
      .then(
        (response) => response.ok,
        () => false,
      )
      .then((answered) => {
        if (controller.signal.aborted) return;
        setReachable(answered);
        setChecking(false);
      });
    return () => {
      controller.abort();
    };
  }, [enabled, attempt, occasion]);

  useEffect(() => {
    if (!enabled) return;
    window.addEventListener("online", check);
    window.addEventListener("offline", check);
    return () => {
      window.removeEventListener("online", check);
      window.removeEventListener("offline", check);
    };
  }, [enabled, check]);

  useEffect(() => {
    if (!enabled || reachable) return;
    const timer = window.setInterval(() => {
      setAttempt((value) => value + 1);
    }, RECHECK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [enabled, reachable]);

  return { reachable, checking, check };
}
