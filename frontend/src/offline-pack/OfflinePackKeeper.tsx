import { useEffect, useRef } from "react";

import {
  isExpectedAuthCancellation,
  requestJson,
  requestProtectedBlob,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  OUTBOX_RESUME_EVENT,
  useOutboxWaitingCount,
} from "../field-capture/outbox/context";
import { resolveCurrentServerUrl } from "../field-capture/outbox/types";
import { useServerCapability } from "../mobile/capabilities";
import { setPackHost, showPackOf, updateIfDue } from "./update";

const CHECK_EVERY_MS = 10 * 60_000;
/** The page being opened comes first. */
const AFTER_OPENING_MS = 3_000;

/**
 * Keeps the phone's copy of the collection up to date while someone is signed in
 * (OFFLINE-PACK-001). It draws nothing; Settings shows what it is doing.
 */
export function OfflinePackKeeper() {
  const { state, capability } = useAuth();
  const available = useServerCapability("offline-details");
  const scope =
    (state.status === "authenticated" && !state.session.demo_readonly) ||
    state.status === "offline"
      ? `${resolveCurrentServerUrl()}|${state.session.user_id}`
      : null;
  const owner =
    state.status === "authenticated" &&
    !state.session.demo_readonly &&
    capability.isAuthorized()
      ? state.session.user_id
      : null;

  useEffect(() => {
    void showPackOf(scope);
  }, [scope]);

  useEffect(() => {
    if (!owner || !scope || !available) return;
    setPackHost({
      scope,
      read: (path, signal) =>
        requestJson(path, { capability, signal, fromServerOnly: true }),
      readPhoto: async (url, signal) =>
        (await requestProtectedBlob(url, { capability, signal })).blob,
      isEnd: isExpectedAuthCancellation,
    });
    const check = () => {
      if (document.visibilityState === "visible") void updateIfDue();
    };
    const first = window.setTimeout(check, AFTER_OPENING_MS);
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    window.addEventListener(OUTBOX_RESUME_EVENT, check);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      window.removeEventListener(OUTBOX_RESUME_EVENT, check);
      setPackHost(null);
    };
  }, [available, capability, owner, scope]);

  // What was waiting has reached the server: the copy does not have it yet.
  const waiting = useOutboxWaitingCount();
  const waitedFor = useRef(waiting);
  useEffect(() => {
    if (owner && available && waitedFor.current > 0 && waiting === 0)
      void updateIfDue(true);
    waitedFor.current = waiting;
  }, [available, owner, waiting]);
  return null;
}
