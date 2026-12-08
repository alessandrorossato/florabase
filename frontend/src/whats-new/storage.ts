/**
 * Per-device storage for WHATS-NEW-001 ("last seen version" and opt-out toggle).
 * Uses Capacitor Preferences on Android native builds and localStorage on web/PWA.
 * Zero backend state, zero database migrations.
 */

import { getCapacitorGlobal, type CapacitorGlobal } from "../mobile/runtime";

export const WHATS_NEW_LAST_SEEN_KEY = "florabase.whatsNew.lastSeenVersion.v1";
export const WHATS_NEW_ENABLED_KEY = "florabase.whatsNew.enabled.v1";

export interface WhatsNewStore {
  getLastSeenVersion(): Promise<string | null>;
  setLastSeenVersion(version: string): Promise<void>;
  getEnabled(): Promise<boolean>;
  setEnabled(enabled: boolean): Promise<void>;
}

interface RawKeyValueAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

const settingsListeners = new Set<() => void>();

export function subscribeWhatsNewSettingsChanged(
  listener: () => void,
): () => void {
  settingsListeners.add(listener);
  return () => {
    settingsListeners.delete(listener);
  };
}

export function notifyWhatsNewSettingsChanged(): void {
  for (const listener of settingsListeners) {
    listener();
  }
}

function createCapacitorAdapter(
  capacitor: CapacitorGlobal,
): RawKeyValueAdapter | null {
  const plugin = capacitor.Plugins?.Preferences;
  if (plugin !== undefined) {
    return {
      async get(key: string) {
        const result = await plugin.get({ key });
        return typeof result.value === "string" && result.value !== ""
          ? result.value
          : null;
      },
      async set(key: string, value: string) {
        await plugin.set({ key, value });
      },
    };
  }

  const nativePromise = capacitor.nativePromise;
  if (typeof nativePromise === "function") {
    return {
      async get(key: string) {
        const result = await nativePromise<{ value?: string | null }>(
          "Preferences",
          "get",
          { key },
        );
        return typeof result.value === "string" && result.value !== ""
          ? result.value
          : null;
      },
      async set(key: string, value: string) {
        await nativePromise("Preferences", "set", { key, value });
      },
    };
  }

  return null;
}

function createLocalStorageAdapter(): RawKeyValueAdapter {
  return {
    get(key: string) {
      try {
        const value = window.localStorage.getItem(key);
        return Promise.resolve(value !== null && value !== "" ? value : null);
      } catch {
        return Promise.resolve(null);
      }
    },
    set(key: string, value: string) {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // Ignore storage quota or private-mode failures.
      }
      return Promise.resolve();
    },
  };
}

function wrapAdapter(adapter: RawKeyValueAdapter): WhatsNewStore {
  return {
    async getLastSeenVersion() {
      return await adapter.get(WHATS_NEW_LAST_SEEN_KEY);
    },
    async setLastSeenVersion(version: string) {
      await adapter.set(WHATS_NEW_LAST_SEEN_KEY, version);
    },
    async getEnabled() {
      const raw = await adapter.get(WHATS_NEW_ENABLED_KEY);
      if (raw === null) return true;
      return raw !== "false";
    },
    async setEnabled(enabled: boolean) {
      await adapter.set(WHATS_NEW_ENABLED_KEY, enabled ? "true" : "false");
      notifyWhatsNewSettingsChanged();
    },
  };
}

export function createWhatsNewStore(
  target: typeof globalThis = globalThis,
): WhatsNewStore {
  const capacitor = getCapacitorGlobal(target);
  if (capacitor !== undefined) {
    const nativeAdapter = createCapacitorAdapter(capacitor);
    if (nativeAdapter !== null) {
      return wrapAdapter(nativeAdapter);
    }
  }
  return wrapAdapter(createLocalStorageAdapter());
}
