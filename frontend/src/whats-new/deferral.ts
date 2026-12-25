/**
 * Lightweight coordination registry so the What's New popup never opens on top
 * of UpdateNotice, NativeUpdateBanner, NativeShareLayer, or NativeScanLayer.
 */

import { useLayoutEffect, useSyncExternalStore } from "react";

const activeBlockers = new Set<string>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function setWhatsNewBlocker(id: string, active: boolean): void {
  const had = activeBlockers.has(id);
  if (active && !had) {
    activeBlockers.add(id);
    emit();
  } else if (!active && had) {
    activeBlockers.delete(id);
    emit();
  }
}

export function clearWhatsNewBlockers(): void {
  if (activeBlockers.size === 0) return;
  activeBlockers.clear();
  emit();
}

export function isWhatsNewDeferred(): boolean {
  return activeBlockers.size > 0;
}

export function isWhatsNewDeferredExcept(excludeId: string): boolean {
  for (const id of activeBlockers) {
    if (id !== excludeId) return true;
  }
  return false;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useWhatsNewDeferred(): boolean {
  return useSyncExternalStore(
    subscribe,
    isWhatsNewDeferred,
    isWhatsNewDeferred,
  );
}

export function useWhatsNewDeferredExcept(excludeId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isWhatsNewDeferredExcept(excludeId),
    () => isWhatsNewDeferredExcept(excludeId),
  );
}

export function useWhatsNewBlocker(id: string, active: boolean): void {
  useLayoutEffect(() => {
    setWhatsNewBlocker(id, active);
    return () => {
      setWhatsNewBlocker(id, false);
    };
  }, [id, active]);
}
