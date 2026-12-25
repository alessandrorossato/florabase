import { useSyncExternalStore } from "react";
import {
  mapRuntimeConfig,
  subscribeMapRuntimeConfig,
} from "../provenance-map/config";

export type MapStyle = "plain" | "relief" | "satellite";

export const DEFAULT_MAP_STYLE: MapStyle = "relief";
export const MAP_STYLES: readonly MapStyle[] = ["plain", "relief", "satellite"];
export const MAP_STYLE_STORAGE_KEY = "florabase.map-style.v1";

const listeners = new Set<() => void>();
let memoryStyle: MapStyle | null = null;
let storageUnavailable = false;
let storageListenerAttached = false;

export function isMapStyle(value: unknown): value is MapStyle {
  return value === "plain" || value === "relief" || value === "satellite";
}

function effectiveStyle(style: MapStyle): MapStyle {
  if (style === "satellite" && !mapRuntimeConfig.satelliteEnabled) {
    return DEFAULT_MAP_STYLE;
  }
  return style;
}

function readStoredMapStyle(): MapStyle {
  if (storageUnavailable) {
    return memoryStyle ?? DEFAULT_MAP_STYLE;
  }
  try {
    const raw = window.localStorage.getItem(MAP_STYLE_STORAGE_KEY);
    return isMapStyle(raw) ? raw : DEFAULT_MAP_STYLE;
  } catch {
    storageUnavailable = true;
    return memoryStyle ?? DEFAULT_MAP_STYLE;
  }
}

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key === null || event.key === MAP_STYLE_STORAGE_KEY) {
    storageUnavailable = false;
    notify();
  }
}

/** Current map background style, clamped to Relief when Satellite is disabled by the operator. */
export function getMapStyle(): MapStyle {
  return effectiveStyle(readStoredMapStyle());
}

/** Saves the chosen map background style on this device only and notifies every open map. */
export function setMapStyle(next: MapStyle): void {
  const value = effectiveStyle(next);
  memoryStyle = value;
  try {
    window.localStorage.setItem(MAP_STYLE_STORAGE_KEY, value);
    storageUnavailable = false;
  } catch {
    /* The choice still lasts for this visit when storage is unavailable. */
    storageUnavailable = true;
  }
  notify();
}

export function subscribeMapStyle(listener: () => void): () => void {
  listeners.add(listener);
  if (!storageListenerAttached && typeof window !== "undefined") {
    window.addEventListener("storage", handleStorageEvent);
    storageListenerAttached = true;
  }
  const unsubscribeConfig = subscribeMapRuntimeConfig(listener);
  return () => {
    listeners.delete(listener);
    unsubscribeConfig();
    if (
      listeners.size === 0 &&
      storageListenerAttached &&
      typeof window !== "undefined"
    ) {
      window.removeEventListener("storage", handleStorageEvent);
      storageListenerAttached = false;
    }
  };
}

/** Shared map background style preference across every map on this device. */
export function useMapStyle(): [MapStyle, (style: MapStyle) => void] {
  const style = useSyncExternalStore(
    subscribeMapStyle,
    getMapStyle,
    () => DEFAULT_MAP_STYLE,
  );
  return [style, setMapStyle];
}

/** Whether the operator permits the optional NASA GIBS satellite map style. */
export function useSatelliteEnabled(): boolean {
  return useSyncExternalStore(
    subscribeMapRuntimeConfig,
    () => mapRuntimeConfig.satelliteEnabled,
    () => true,
  );
}

/** Resets in-memory fallback state between unit tests. */
export function resetMapStyleForTests(): void {
  memoryStyle = null;
  storageUnavailable = false;
  notify();
}
