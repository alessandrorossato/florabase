/**
 * On-device read cache (READ-CACHE-001).
 *
 * Successful GET responses of collection reads are kept in localStorage (PWA and the Android
 * WebView alike), keyed by server URL + user id. A read asks the network first; when it has not
 * answered within `GRACE_MS`, or fails to reach the server, the cached copy is served at once and
 * the network answer still refreshes the cache in the background (stale-while-revalidate on poor
 * signal). Any successful write clears the cache so a read never hides your own change; sign-out
 * clears it too. HTTP errors (404, 403, …) are never masked by a cached copy.
 */

const PREFIX = "florabase.readCache.v1:";
export const GRACE_MS = 400;
const MAX_ENTRY_CHARS = 512_000;
const MAX_ENTRIES = 80;

/** Collection reads worth keeping; anything else always goes to the network. */
const CACHEABLE =
  /^\/api\/v1\/(dashboard|plants|plant-groups|seed-lots|sowings|vegetative-lots|propagation-attempts|locations|botanical-identities|schedule|events|harvests|crosses|acquisitions)(\/[^/?]+)?(\?|$)/;

export function isCacheableRead(path: string, method?: string): boolean {
  return (method ?? "GET").toUpperCase() === "GET" && CACHEABLE.test(path);
}

interface Entry {
  at: number;
  body: unknown;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function key(scope: string, path: string): string {
  return `${PREFIX}${scope}\u0000${path}`;
}

export function readCached(scope: string, path: string): unknown {
  const raw = storage()?.getItem(key(scope, path));
  if (!raw) return undefined;
  try {
    return (JSON.parse(raw) as Entry).body;
  } catch {
    return undefined;
  }
}

function ownKeys(store: Storage): string[] {
  const keys: string[] = [];
  for (let index = 0; index < store.length; index += 1) {
    const name = store.key(index);
    if (name?.startsWith(PREFIX)) keys.push(name);
  }
  return keys;
}

function evictOldest(store: Storage, keep: number): void {
  const entries = ownKeys(store).map((name) => {
    try {
      return { name, at: (JSON.parse(store.getItem(name) ?? "") as Entry).at };
    } catch {
      return { name, at: 0 };
    }
  });
  entries.sort((left, right) => left.at - right.at);
  for (const { name } of entries.slice(0, Math.max(entries.length - keep, 0)))
    store.removeItem(name);
}

export function writeCached(scope: string, path: string, body: unknown): void {
  const store = storage();
  if (!store || body === undefined) return;
  const value = JSON.stringify({ at: Date.now(), body } satisfies Entry);
  if (value.length > MAX_ENTRY_CHARS) return;
  evictOldest(store, MAX_ENTRIES - 1);
  try {
    store.setItem(key(scope, path), value);
  } catch {
    // Quota: drop half the cache and give up on this entry; the read itself succeeded.
    evictOldest(store, MAX_ENTRIES / 2);
  }
}

/** Remove every cached read (all servers and users on this device). */
export function clearReadCache(): void {
  const store = storage();
  if (!store) return;
  for (const name of ownKeys(store)) store.removeItem(name);
}

function isNetworkFailure(error: unknown): boolean {
  return error instanceof TypeError;
}

const SLOW = Symbol("slow");

/** Network first; the cached copy answers when the network is slow or unreachable. */
export async function cachedRead<T>(
  scope: string,
  path: string,
  load: () => Promise<T>,
): Promise<T> {
  const network = load().then((body) => {
    writeCached(scope, path, body);
    return body;
  });
  const cached = readCached(scope, path);
  if (cached === undefined) return network;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<typeof SLOW>((resolve) => {
    timer = setTimeout(() => {
      resolve(SLOW);
    }, GRACE_MS);
  });
  try {
    const winner = await Promise.race([network, slow]);
    if (winner !== SLOW) return winner;
    network.catch(() => undefined); // keep refreshing in the background
    return cached as T;
  } catch (error: unknown) {
    if (isNetworkFailure(error)) return cached as T;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
