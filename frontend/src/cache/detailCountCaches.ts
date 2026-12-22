import type { ProtectedRequestCapability } from "../auth/api";
import type { SavedView } from "../saved-views/api";

/**
 * Session-scoped per-key caches for detail-page counts and summaries.
 * Keeping them in a pure module lets AuthProvider clear every cache on writes,
 * sign-out, and session expiry without statically importing lazy screen chunks.
 */
function createScopedKeyCache<V>() {
  let store = new WeakMap<ProtectedRequestCapability, Map<string, V>>();
  return {
    get(capability: ProtectedRequestCapability, key: string): V | undefined {
      return store.get(capability)?.get(key);
    },
    set(capability: ProtectedRequestCapability, key: string, value: V): void {
      let entries = store.get(capability);
      if (!entries) {
        entries = new Map();
        store.set(capability, entries);
      }
      entries.set(key, value);
    },
    delete(capability: ProtectedRequestCapability, key: string): void {
      store.get(capability)?.delete(key);
    },
    clear(): void {
      store = new WeakMap();
    },
  };
}

export const journalEntryCountCache = createScopedKeyCache<number>();
export const photoCountCache = createScopedKeyCache<number>();
export const plantHarvestsCache = createScopedKeyCache<unknown[]>();
export const seedLotSowingsCache = createScopedKeyCache<unknown[]>();
export const sowingSummaryCache = createScopedKeyCache<unknown>();
export const sowingGerminationCache = createScopedKeyCache<unknown>();
/** A directory's Saved Views by surface, so its tabs are there as soon as the page is. */
export const savedViewsCache = createScopedKeyCache<SavedView[]>();

export function clearJournalEntryCountCache(): void {
  journalEntryCountCache.clear();
}

export function clearPhotoCountCache(): void {
  photoCountCache.clear();
}

export function clearPlantHarvestsCache(): void {
  plantHarvestsCache.clear();
}

export function clearSeedLotSowingsCache(): void {
  seedLotSowingsCache.clear();
}

export function clearSowingDetailCaches(): void {
  sowingSummaryCache.clear();
  sowingGerminationCache.clear();
}

export function clearDetailCountCaches(): void {
  clearJournalEntryCountCache();
  clearPhotoCountCache();
  clearPlantHarvestsCache();
  clearSeedLotSowingsCache();
  clearSowingDetailCaches();
  savedViewsCache.clear();
}
