/**
 * On-device read cache (READ-CACHE-001).
 *
 * Successful GET responses of collection reads are kept in localStorage (PWA and the Android
 * WebView alike), keyed by server URL + user id. A read asks the network first; when it has not
 * answered within `GRACE_MS`, or fails to reach the server, the cached copy is served at once and
 * the network answer still refreshes the cache in the background, so the next visit shows it
 * (stale-while-revalidate on poor signal; an open view is not re-rendered). Any successful write
 * clears the cache so a read never hides your own change; sign-out and session end clear it too.
 * HTTP errors (404, 403, …) are never masked by a cached copy.
 */

const PREFIX = "florabase.readCache.v1:";
const INDEX = `${PREFIX}index`;
export const GRACE_MS = 400;
/** Total budget well under the ~5 M-char localStorage quota shared with settings. */
const MAX_TOTAL_CHARS = 1_500_000;
const MAX_ENTRY_CHARS = 400_000;

const UUID =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
/** Collection lists and single records by id; anything else always goes to the network. */
const CACHEABLE = new RegExp(
  `^/api/v1/(dashboard|plants|plant-groups|seed-lots|sowings|vegetative-lots|propagation-attempts|locations|botanical-identities|schedule|events|harvests|crosses|acquisitions)(/${UUID})?(\\?|$)`,
);

export function isCacheableRead(path: string, method?: string): boolean {
  return (method ?? "GET").toUpperCase() === "GET" && CACHEABLE.test(path);
}

/** key -> [stored at, size in chars]; avoids parsing every body to evict. */
type Index = Map<string, [number, number]>;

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

function readIndex(store: Storage): Index {
  try {
    return new Map(
      Object.entries(
        (JSON.parse(store.getItem(INDEX) ?? "{}") as Record<
          string,
          [number, number]
        > | null) ?? {},
      ),
    );
  } catch {
    return new Map();
  }
}

function saveIndex(store: Storage, index: Index): void {
  store.setItem(INDEX, JSON.stringify(Object.fromEntries(index)));
}

export function readCached(scope: string, path: string): unknown {
  const raw = storage()?.getItem(key(scope, path));
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

export function writeCached(scope: string, path: string, body: unknown): void {
  const store = storage();
  if (!store || body === undefined) return;
  const name = key(scope, path);
  const value = JSON.stringify(body);
  const index = readIndex(store);
  index.delete(name);
  store.removeItem(name);
  if (value.length > MAX_ENTRY_CHARS) {
    saveIndex(store, index);
    return;
  }
  const oldestFirst = [...index.entries()].sort((a, b) => a[1][0] - b[1][0]);
  let total = oldestFirst.reduce((sum, [, [, size]]) => sum + size, 0);
  for (const [old, [, size]] of oldestFirst) {
    if (total + value.length <= MAX_TOTAL_CHARS) break;
    store.removeItem(old);
    index.delete(old);
    total -= size;
  }
  try {
    store.setItem(name, value);
    index.set(name, [Date.now(), value.length]);
  } catch {
    // Quota: skip this entry; the read itself succeeded and settings keep their room.
  }
  saveIndex(store, index);
}

/** Remove every cached read (all servers and users on this device). */
export function clearReadCache(): void {
  const store = storage();
  if (!store) return;
  const names: string[] = [];
  for (let position = 0; position < store.length; position += 1) {
    const name = store.key(position);
    if (name?.startsWith(PREFIX)) names.push(name);
  }
  for (const name of names) store.removeItem(name);
}

function isNetworkFailure(error: unknown): boolean {
  return error instanceof TypeError;
}

const SLOW = Symbol("slow");

/**
 * Network first; the cached copy answers when the network is slow or unreachable.
 * `stillAllowed` runs before a cached copy is returned and throws when the caller's
 * authorization ended meanwhile.
 */
export async function cachedRead<T>(
  scope: string,
  path: string,
  load: () => Promise<T>,
  stillAllowed: () => void = () => undefined,
): Promise<T> {
  const network = load().then((body) => {
    try {
      writeCached(scope, path, body);
    } catch {
      // A full storage never turns a successful read into a failure.
    }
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
  } catch (error: unknown) {
    if (!isNetworkFailure(error)) throw error;
  } finally {
    clearTimeout(timer);
  }
  stillAllowed();
  return cached as T;
}
