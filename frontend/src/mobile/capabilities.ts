/**
 * Shared list of server capabilities checked by the native Android shell, plus a
 * lightweight reactive store populated from `GET /api/v1/system/info`.
 *
 * Web / PWA builds never call `/api/v1/system/info` and never gate UI behind
 * server capabilities (they are served same-origin by the backend): when
 * `isNativeShell()` is false, `hasServerCapability` and `useServerCapability`
 * always return `true` without importing `systemInfo.ts` or Capacitor plugins.
 */
import { useSyncExternalStore } from "react";

import type { components } from "../api/schema";
import { isNativeShell } from "./runtime";

type OpenApiServerCapability =
  components["schemas"]["SystemInfoResponse"]["capabilities"][number];

export const REQUIRED_CAPABILITY = "device-auth" as const;

export const SERVER_CAPABILITIES = [
  "device-auth",
  "field-capture",
  "field-capture-drafts",
  "history-dates",
  "identity-cover-copy",
  "media-hide",
  "offline-actions",
  "offline-actions-material",
  "offline-details",
  "taxon-pages",
  "schedule-routines",
] as const satisfies readonly OpenApiServerCapability[];

export type ServerCapabilityName = (typeof SERVER_CAPABILITIES)[number];

export interface ServerCapabilitiesSnapshot {
  readonly initialized: boolean;
  readonly serverVersion: string | null;
  readonly capabilities: readonly string[];
}

const UNINITIALIZED_SNAPSHOT: ServerCapabilitiesSnapshot = {
  initialized: false,
  serverVersion: null,
  capabilities: [],
};

let currentSnapshot: ServerCapabilitiesSnapshot = UNINITIALIZED_SNAPSHOT;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ServerCapabilitiesSnapshot {
  return currentSnapshot;
}

export function applyServerCapabilities(info: {
  capabilities: readonly string[];
  serverVersion: string;
}): void {
  const nextCapabilities = [...info.capabilities];
  if (
    currentSnapshot.initialized &&
    currentSnapshot.serverVersion === info.serverVersion &&
    currentSnapshot.capabilities.length === nextCapabilities.length &&
    currentSnapshot.capabilities.every(
      (value, index) => value === nextCapabilities[index],
    )
  ) {
    return;
  }
  currentSnapshot = {
    initialized: true,
    serverVersion: info.serverVersion,
    capabilities: nextCapabilities,
  };
  emit();
}

export function resetServerCapabilities(): void {
  if (!currentSnapshot.initialized) {
    return;
  }
  currentSnapshot = UNINITIALIZED_SNAPSHOT;
  emit();
}

/**
 * Returns whether the connected server advertises `name`.
 *
 * Always returns `true` on web/PWA (same-origin server, no gating) and in
 * isolated native component tests before `NativeApp` has published server info.
 */
export function hasServerCapability(name: ServerCapabilityName): boolean {
  if (!isNativeShell()) {
    return true;
  }
  if (!currentSnapshot.initialized) {
    return true;
  }
  return currentSnapshot.capabilities.includes(name);
}

/** Reactive hook for components that gate native-only UI on server capabilities. */
export function useServerCapability(name: ServerCapabilityName): boolean {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!isNativeShell()) {
    return true;
  }
  if (!snapshot.initialized) {
    return true;
  }
  return snapshot.capabilities.includes(name);
}

/** Reactive hook returning the connected server's reported version on native, or null on web. */
export function useServerVersion(): string | null {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!isNativeShell() || !snapshot.initialized) {
    return null;
  }
  return snapshot.serverVersion;
}
