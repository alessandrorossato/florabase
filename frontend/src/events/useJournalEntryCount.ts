import { useContext, useEffect, useState } from "react";

import type { ProtectedRequestCapability } from "../auth/api";
import { useAuth } from "../auth/context";
import type { EventTargetKind } from "./api";
import { JournalScopeContext, useJournalReader } from "./journalReader";

// Last known Journal count per session capability and record key (`${target}:${id}`),
// so revisiting a record renders its count immediately while refreshing in the background.
let cachedCounts = new WeakMap<
  ProtectedRequestCapability,
  Map<string, number>
>();

export function clearJournalEntryCountCache(): void {
  cachedCounts = new WeakMap();
}

function readCachedCount(
  capability: ProtectedRequestCapability,
  key: string,
): number | null {
  return cachedCounts.get(capability)?.get(key) ?? null;
}

function writeCachedCount(
  capability: ProtectedRequestCapability,
  key: string,
  count: number,
): void {
  let entries = cachedCounts.get(capability);
  if (!entries) {
    entries = new Map();
    cachedCounts.set(capability, entries);
  }
  entries.set(key, count);
}

/**
 * A record's Journal entry count, read through the surrounding JournalScope so it shares the
 * one Journal request with the Almanac and the Journal tab. Returns the cached count for this
 * key synchronously when already known, `null` for an unknown key, and refreshes in the background.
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
    count: number;
  } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void reader
      .read(target, id)
      .then((events) => {
        if (!controller.signal.aborted && Array.isArray(events)) {
          writeCachedCount(capability, key, events.length);
          setResult({ capability, key, count: events.length });
        }
      })
      .catch(() => {
        // The Almanac and Journal tab report Journal failures; the count stays hidden.
      });
    return () => {
      controller.abort();
    };
  }, [capability, id, key, reader, revision, target]);
  if (result?.capability === capability && result.key === key)
    return result.count;
  return readCachedCount(capability, key);
}
