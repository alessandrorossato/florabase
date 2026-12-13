import { useContext, useEffect, useState } from "react";

import {
  isExpectedAuthCancellation,
  type ProtectedRequestCapability,
} from "../auth/api";
import { useAuth } from "../auth/context";
import {
  clearJournalEntryCountCache,
  journalEntryCountCache,
} from "../cache/detailCountCaches";
import type { EventTargetKind } from "./api";
import { JournalScopeContext, useJournalReader } from "./journalReader";

export { clearJournalEntryCountCache };

/**
 * A record's Journal entry count, read through the surrounding JournalScope so it shares the
 * one Journal request with the Almanac and the Journal tab. Returns the cached count for this
 * key synchronously when already known, `null` for an unknown key or failed refresh, and
 * refreshes in the background.
 */
export function useJournalEntryCount(
  target: EventTargetKind,
  id: string,
): number | null {
  const { capability } = useAuth();
  const reader = useJournalReader();
  const scope = useContext(JournalScopeContext);
  // A new or edited Journal entry invalidates the scope; read the count again then.
  const [revision, setRevision] = useState(0);
  useEffect(
    () =>
      scope?.subscribe?.((kind, changedId) => {
        if (kind === target && changedId === id)
          setRevision((value) => value + 1);
      }),
    [id, scope, target],
  );
  const key = `${target}:${id}`;
  const [result, setResult] = useState<{
    capability: ProtectedRequestCapability;
    key: string;
    count: number | null;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void reader
      .read(target, id)
      .then((events) => {
        if (!controller.signal.aborted && Array.isArray(events)) {
          journalEntryCountCache.set(capability, key, events.length);
          setResult({ capability, key, count: events.length });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        // Drop any cached count on failure so a stale number never masquerades as current.
        journalEntryCountCache.delete(capability, key);
        setResult({ capability, key, count: null });
      });
    return () => {
      controller.abort();
    };
  }, [capability, id, key, reader, revision, target]);
  if (result?.capability === capability && result.key === key)
    return result.count;
  return journalEntryCountCache.get(capability, key) ?? null;
}
