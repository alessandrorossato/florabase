import { adaptToDay, dayOfPath, sameQuestionAnyDay } from "./offlineDay";
import {
  countWrite,
  EPOCH_KEY,
  marks,
  startNewEpoch,
  WRITES_KEY,
  type Marks,
} from "./epoch";
import { answer, done } from "./indexedDb";
import { notesForThisPage, type PageNotes } from "./offlineCopies";
import { isKnownAbsent } from "../offline-pack/absent";
import {
  packReader,
  readablePack,
  removeEveryPack,
} from "../offline-pack/store";

export { EPOCH_KEY, WRITES_KEY };

/**
 * On-device read cache (READ-CACHE-001, OFFLINE-READ-001).
 *
 * Successful GET responses of collection reads are kept in IndexedDB (PWA and the Android WebView
 * alike), keyed by server URL + user id. A read asks the network first; when it has not answered
 * within `GRACE_MS`, or fails to reach the server, the saved copy is served and the network answer
 * still refreshes it in the background, so the next visit shows it (stale-while-revalidate on poor
 * signal; an open view is not re-rendered). Any successful write marks every copy outdated: from
 * then on it is used only when the server cannot be reached at all, and the page says so. Sign-out,
 * session end and a server change delete the copies.
 * HTTP errors (404, 403, …) are never masked by a copy.
 *
 * Two sets of reads are kept. Collection lists and records also answer on slow signal; the reads
 * around them (journal, photos list, reference data the lists need) answer only when the server
 * cannot be reached.
 * The marks that delete or outdate the copies at once are in epoch.ts.
 */

const LEGACY_PREFIX = "florabase.readCache.v1:";
const DB_NAME = "florabase-read-cache";
export const GRACE_MS = 400;
/** A few hundred records list in under 1 M characters; the budget holds a large collection. */
const MAX_TOTAL_CHARS = 40_000_000;
const MAX_ENTRY_CHARS = 8_000_000;

const UUID =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
/** Collection lists and single records by id; anything else always goes to the network. */
const CACHEABLE = new RegExp(
  `^/api/v1/(dashboard|plants|plant-groups|seed-lots|sowings|vegetative-lots|propagation-attempts|locations|botanical-identities|schedule|events|harvests|crosses|acquisitions)(/${UUID})?(\\?|$)`,
);

export function isCacheableRead(path: string, method?: string): boolean {
  return (method ?? "GET").toUpperCase() === "GET" && CACHEABLE.test(path);
}

/** What else a list or a record page reads; kept only for when the server cannot be reached. */
const OFFLINE_ONLY = [
  // One segment below a record: its journal, moves, identifications, names and profile.
  `(plants|plant-groups|seed-lots|sowings|vegetative-lots|propagation-attempts|harvests)/${UUID}/(events|moves|identifications|lineage|germination|propagation-summary)`,
  `botanical-identities/${UUID}/(about|collection|synonyms|usage|profile|profile/native-ranges|profile/enrichment/wcvp|native-range-enrichment/kew-data|enrichment-sources|reconciliation|taxonomy|external-taxon-link)`,
  `collection-records/[a-z_-]+/${UUID}/(photos|primary-photo|media-links)`,
  `lineage/[a-z_-]+/${UUID}(/children)?`,
  "events/rooting-observations",
  `(suppliers|orders|provenance-sites|geographic-places)(/${UUID})?`,
  "taxa/wfo-\\d+",
  "(saved-views|history|harvest-inventory|harvest-seed-conversions|external-parents|application-settings)",
];
const OFFLINE_READABLE = new RegExp(
  `^/api/v1/(${OFFLINE_ONLY.join("|")})(\\?|$)`,
);

/** Reads that a device without a connection can answer from its own copy. */
export function isOfflineReadable(path: string, method?: string): boolean {
  return (
    isCacheableRead(path, method) ||
    ((method ?? "GET").toUpperCase() === "GET" && OFFLINE_READABLE.test(path))
  );
}

/** A read this device has no copy of. A TypeError, like any other unreachable-server failure. */
export class OfflineError extends TypeError {
  constructor(path: string) {
    super(`offline: ${path}`);
    this.name = "OfflineError";
  }
}

interface Copy {
  /** `scope`, a zero character and the path: the range of one scope is contiguous. */
  key: string;
  storedAt: number;
  size: number;
  epoch: string;
  writes: number;
}

function key(scope: string, path: string): string {
  return `${scope}\u0000${path}`;
}

let opened: Promise<IDBDatabase | null> | null = null;

/** The database, or null where the browser has none: reads then simply always need the server. */
function database(): Promise<IDBDatabase | null> {
  opened ??= new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    removeLegacyCopies();
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("copies", { keyPath: "key" });
      request.result.createObjectStore("bodies");
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        opened = null;
      };
      db.onclose = () => {
        opened = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      resolve(null);
    };
  });
  return opened;
}

/** Earlier versions kept the copies in localStorage. */
function removeLegacyCopies(): void {
  try {
    for (const name of Object.keys(window.localStorage))
      if (name.startsWith(LEGACY_PREFIX)) window.localStorage.removeItem(name);
  } catch {
    // No storage, nothing to remove.
  }
}

async function write(name: string, body: unknown, at: Marks): Promise<void> {
  const db = await database();
  if (!db || body === undefined) return;
  const value = JSON.stringify(body);
  const transaction = db.transaction(["copies", "bodies"], "readwrite");
  const finished = done(transaction);
  const copies = transaction.objectStore("copies");
  const bodies = transaction.objectStore("bodies");
  const remove = (old: string) => {
    copies.delete(old);
    bodies.delete(old);
  };
  const kept = (await answer(copies.getAll() as IDBRequest<Copy[]>)).filter(
    (copy) => {
      const keep = copy.epoch === marks()?.epoch && copy.key !== name;
      if (!keep) remove(copy.key);
      return keep;
    },
  );
  if (value.length <= MAX_ENTRY_CHARS && at.epoch === marks()?.epoch) {
    let total = kept.reduce((sum, { size }) => sum + size, value.length);
    kept.sort((a, b) => a.storedAt - b.storedAt);
    for (const old of kept) {
      if (total <= MAX_TOTAL_CHARS) break;
      remove(old.key);
      total -= old.size;
    }
    const copy: Copy = {
      key: name,
      storedAt: Date.now(),
      size: value.length,
      ...at,
    };
    copies.put(copy);
    bodies.put(value, name);
  }
  await finished;
}

/** Saves one read. `at` is when it was asked: a write since then leaves the copy outdated. */
export async function writeCached(
  scope: string,
  path: string,
  body: unknown,
  at: Marks | null = marks(),
): Promise<void> {
  if (!at) return;
  try {
    await write(key(scope, path), body, at);
  } catch {
    // Storage full or refused: the read itself succeeded, only its copy is not kept.
  }
}

/** Saving a large list takes a moment, so it waits until the page has been drawn. */
function whenIdle(task: () => void): void {
  if (typeof window.requestIdleCallback === "function")
    window.requestIdleCallback(task, { timeout: 2_000 });
  else window.setTimeout(task, 0);
}

interface SavedCopy {
  body: unknown;
  storedAt: number;
  outdated: boolean;
}

async function open(db: IDBDatabase, copy: Copy): Promise<SavedCopy | null> {
  const value = await answer(
    db.transaction("bodies").objectStore("bodies").get(copy.key) as IDBRequest<
      string | undefined
    >,
  );
  // The copies may have been deleted while this one was being read.
  const now = marks();
  return value === undefined || copy.epoch !== now?.epoch
    ? null
    : {
        body: JSON.parse(value) as unknown,
        storedAt: copy.storedAt,
        outdated: copy.writes !== now.writes,
      };
}

async function savedCopy(
  scope: string,
  path: string,
): Promise<SavedCopy | null> {
  try {
    const db = await database();
    if (!db) return null;
    const copy = await answer(
      db
        .transaction("copies")
        .objectStore("copies")
        .get(key(scope, path)) as IDBRequest<Copy | undefined>,
    );
    return copy ? await open(db, copy) : null;
  } catch {
    return null;
  }
}

/** The newest copy of the same dated question from an earlier day, sorted again for its day. */
async function earlierDayCopy(
  scope: string,
  path: string,
): Promise<SavedCopy | null> {
  const day = dayOfPath(path);
  if (!day) return null;
  try {
    const db = await database();
    if (!db) return null;
    const prefix = key(scope, "");
    const copies = (
      await answer(
        db
          .transaction("copies")
          .objectStore("copies")
          .getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`)) as IDBRequest<
          Copy[]
        >,
      )
    ).filter((copy) => {
      const candidate = copy.key.slice(prefix.length);
      return (
        sameQuestionAnyDay(candidate, path) &&
        (dayOfPath(candidate) ?? day) < day
      );
    });
    copies.sort((a, b) => b.storedAt - a.storedAt);
    const copy = copies.length ? await open(db, copies[0]) : null;
    return copy && { ...copy, body: adaptToDay(copy.body, day) };
  } catch {
    return null;
  }
}

const SOWINGS_OF_LOT = new RegExp(
  `^(/api/v1/sowings)\\?seed_lot_id=(${UUID})$`,
);

/** The sowings of a seed lot never opened here, picked from the saved list of all sowings. */
async function sowingsOfLot(
  scope: string,
  path: string,
): Promise<SavedCopy | null> {
  const asked = SOWINGS_OF_LOT.exec(path);
  if (!asked) return null;
  const all = await savedCopy(scope, asked[1]);
  if (!all || !Array.isArray(all.body)) return null;
  const lot = asked[2].toLowerCase();
  return {
    ...all,
    body: (all.body as { seed_lot_id?: string | null }[]).filter(
      (sowing) => sowing.seed_lot_id === lot,
    ),
  };
}

export async function readCached(
  scope: string,
  path: string,
): Promise<unknown> {
  return (await savedCopy(scope, path))?.body;
}

/** After a write: the copies may miss that change, so only an unreachable server still uses them. */
export function markReadCacheOutdated(): void {
  if (typeof indexedDB === "undefined") return;
  // Without the mark a slow read could hide the change: no copy is better than that.
  if (!countWrite()) void clearReadCache();
}

/** The server would say that there is nothing: known from the phone's copy of the collection. */
export class AbsentError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Checks against sources and family trees are worked out by the server, never kept. */
const NEEDS_SERVER =
  /\/(lineage|pedigree|usage|enrichment-sources|reconciliation|taxonomy|media-links|kew-data|wcvp)(\/|\?|$)|^\/api\/v1\/(explore|lineage)\//;

/** The answer from the phone's copy of the whole collection (OFFLINE-PACK-001). */
async function packedCopy(
  scope: string,
  path: string,
): Promise<SavedCopy | null> {
  const pack = await readablePack(scope);
  if (!pack) return null;
  const { resolveFromPack } = await import("../offline-pack/resolve");
  const body = await resolveFromPack(packReader(pack), path).catch(
    () => undefined,
  );
  // It may have been deleted while it was being read.
  return body === undefined || pack.epoch !== marks()?.epoch
    ? null
    : { body, storedAt: pack.readAt, outdated: true };
}

/**
 * The copy for a server that cannot be reached: of the answer saved when the page was last open
 * and the copy of the whole collection, the newer one. The page is told how old it is.
 */
async function offlineCopy(
  scope: string,
  path: string,
  stillAllowed: () => void,
  notes: PageNotes,
): Promise<SavedCopy | null> {
  const saved =
    (await savedCopy(scope, path)) ??
    (await sowingsOfLot(scope, path)) ??
    (await earlierDayCopy(scope, path));
  const packed = await packedCopy(scope, path);
  stillAllowed();
  const copy =
    saved && packed
      ? saved.storedAt >= packed.storedAt
        ? saved
        : packed
      : (saved ?? packed);
  if (copy) notes.served(copy.storedAt);
  if (isKnownAbsent(copy?.body)) throw new AbsentError(copy.body.absent);
  return copy;
}

/** Answers from this device only; the page is told how old the copy is, or that there is none. */
export async function offlineRead(
  scope: string,
  path: string,
  stillAllowed: () => void = () => undefined,
): Promise<unknown> {
  const notes = notesForThisPage();
  const copy = await offlineCopy(scope, path, stillAllowed, notes);
  if (!copy) {
    // With the whole collection here, only what the server works out is missing: its own part of
    // the page says so, and the rest of the page is complete.
    if (!NEEDS_SERVER.test(path) || !(await readablePack(scope)))
      notes.missing();
    throw new OfflineError(path);
  }
  return copy.body;
}

/**
 * Removes every saved read (all servers and users on this device). From this call on none of them
 * is served; the promise ends when their storage has been emptied too.
 */
export async function clearReadCache(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  startNewEpoch();
  const packRemoved = removeEveryPack().catch(() => undefined);
  try {
    const db = await database();
    if (!db) return;
    const transaction = db.transaction(["copies", "bodies"], "readwrite");
    const finished = done(transaction);
    transaction.objectStore("copies").clear();
    transaction.objectStore("bodies").clear();
    await finished;
  } catch {
    // The next copy that is saved removes what is left of an earlier epoch.
  } finally {
    await packRemoved;
  }
}

function isNetworkFailure(error: unknown): boolean {
  return error instanceof TypeError;
}

const SLOW = Symbol("slow");

/**
 * Network first; the saved copy answers when the network is slow or unreachable.
 * `stillAllowed` runs before a copy is returned and throws when the caller's authorization ended
 * meanwhile.
 */
export async function cachedRead<T>(
  scope: string,
  path: string,
  load: () => Promise<T>,
  stillAllowed: () => void = () => undefined,
): Promise<T> {
  const asked = marks();
  const notes = notesForThisPage();
  const network = load().then((body) => {
    whenIdle(() => {
      void writeCached(scope, path, body, asked);
    });
    return body;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (!isCacheableRead(path)) return await network;
    const slow = new Promise<typeof SLOW>((resolve) => {
      timer = setTimeout(() => {
        resolve(SLOW);
      }, GRACE_MS);
    });
    const winner = await Promise.race([network, slow]);
    if (winner !== SLOW) return winner;
    // Whichever is first: an answer that arrives while the copy is being read is the better one.
    const copy = await Promise.race([
      network.then(() => null),
      savedCopy(scope, path),
    ]);
    if (!copy || copy.outdated) return await network;
    network.catch(() => undefined); // keep refreshing in the background
    stillAllowed();
    return copy.body as T;
  } catch (error: unknown) {
    if (!isNetworkFailure(error)) throw error;
    const copy = await offlineCopy(scope, path, stillAllowed, notes);
    if (!copy) throw error;
    return copy.body as T;
  } finally {
    clearTimeout(timer);
  }
}
