/**
 * Per-device storage for WHATS-NEW-001 ("last seen version" and opt-out toggle).
 * Uses Capacitor Preferences on Android native builds and localStorage on web/PWA.
 * Zero backend state, zero database migrations.
 */

import { EPOCH_KEY, WRITES_KEY } from "../cache/readCache";
import { SERVER_URL_PREFERENCE_KEY } from "../mobile/preferences";
import { getCapacitorGlobal, type CapacitorGlobal } from "../mobile/runtime";
import { FIRST_SIGN_IN_TOUR_STATE_KEY } from "../shell/tour/keys";

export const WHATS_NEW_LAST_SEEN_KEY = "florabase.whatsNew.lastSeenVersion.v1";
export const WHATS_NEW_ENABLED_KEY = "florabase.whatsNew.enabled.v1";

/**
 * Keys excluded from web prior-use detection:
 * - `florabase.whatsNew.*`: written by WHATS-NEW-001 itself.
 * - `florabase.workbench.panel-collapsed.v1`: written automatically on first
 *   WorkbenchShell mount, so it cannot distinguish an existing device from a
 *   fresh install.
 *
 * Pre-existing `florabase.*` keys from earlier releases that DO indicate prior
 * web/PWA use include `florabase.appearance.v1`, `florabase.directory.*`,
 * `florabase.map.*`, and `florabase.import.*`.
 */
const EXCLUDED_PRIOR_USE_KEYS = new Set<string>([
  WHATS_NEW_LAST_SEEN_KEY,
  WHATS_NEW_ENABLED_KEY,
  FIRST_SIGN_IN_TOUR_STATE_KEY,
  "florabase.workbench.panel-collapsed.v1",
  EPOCH_KEY,
  WRITES_KEY,
]);

export interface DevicePreferenceAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export interface WhatsNewStore {
  getLastSeenVersion(): Promise<string | null>;
  setLastSeenVersion(version: string): Promise<void>;
  getEnabled(): Promise<boolean>;
  setEnabled(enabled: boolean): Promise<void>;
  hasPriorDeviceUse(): Promise<boolean>;
}

interface RawKeyValueAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  hasPriorDeviceUse(): Promise<boolean>;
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
      async hasPriorDeviceUse() {
        const result = await plugin.get({ key: SERVER_URL_PREFERENCE_KEY });
        return typeof result.value === "string" && result.value !== "";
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
      async hasPriorDeviceUse() {
        const result = await nativePromise<{ value?: string | null }>(
          "Preferences",
          "get",
          { key: SERVER_URL_PREFERENCE_KEY },
        );
        return typeof result.value === "string" && result.value !== "";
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
    hasPriorDeviceUse() {
      try {
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i);
          if (
            key !== null &&
            key.startsWith("florabase.") &&
            !EXCLUDED_PRIOR_USE_KEYS.has(key)
          ) {
            return Promise.resolve(true);
          }
        }
      } catch {
        // Ignore storage access failures.
      }
      return Promise.resolve(false);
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
    async hasPriorDeviceUse() {
      return await adapter.hasPriorDeviceUse();
    },
  };
}

export function createDevicePreferenceAdapter(
  target: typeof globalThis = globalThis,
): DevicePreferenceAdapter {
  const capacitor = getCapacitorGlobal(target);
  if (capacitor !== undefined) {
    const nativeAdapter = createCapacitorAdapter(capacitor);
    if (nativeAdapter !== null) {
      return nativeAdapter;
    }
  }
  return createLocalStorageAdapter();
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
