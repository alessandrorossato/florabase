import { marks } from "../cache/epoch";
import { answer, done } from "../cache/indexedDb";
import { isQuotaError } from "../field-capture/outbox/db";
import { detailName } from "./contents";
import type { PackReader, Row } from "./resolve";

/**
 * Where the phone's copy of the collection lives (OFFLINE-PACK-001): its own database, apart from
 * the read cache, whose size limit it would fill, and from the queue of actions, which it must
 * never put at risk. An update writes a whole new generation and then changes the one record that
 * says which generation is current, so a stopped update leaves the previous copy as it was.
 */
const DB_NAME = "florabase-offline-pack";
const DAY_MS = 86_400_000;
/** Without a word from the server for this long the copy is not shown any more. */
export const LOCK_AFTER_MS = 30 * DAY_MS;

export interface Pack {
  scope: string;
  generation: string;
  /** The copy belongs to a sign-in: see cache/epoch.ts. */
  epoch: string;
  /** Writes counted on this device when the reading started. */
  writes: number;
  /** When the reading started: later changes on the server are not in the copy. */
  readAt: number;
  /** The last time the server answered to this sign-in. */
  contactedAt: number;
}

let opened: Promise<IDBDatabase | null> | null = null;

function database(): Promise<IDBDatabase | null> {
  opened ??= new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("packs", { keyPath: "scope" });
      db.createObjectStore("bodies");
      db.createObjectStore("photos");
      db.createObjectStore("photoSizes");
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
      opened = null;
      resolve(null);
    };
  });
  return opened;
}

/** Every key that starts with `parts`: an array sorts after any string or number. */
function under(...parts: string[]): IDBKeyRange {
  return IDBKeyRange.bound(parts, [...parts, []]);
}

async function storedPack(scope: string): Promise<Pack | null> {
  const db = await database();
  if (!db) return null;
  const pack = await answer(
    db.transaction("packs").objectStore("packs").get(scope) as IDBRequest<
      Pack | undefined
    >,
  );
  return pack && pack.epoch === marks()?.epoch ? pack : null;
}

/** The current copy, also when it is too old to be shown. */
export async function savedPack(scope: string): Promise<Pack | null> {
  try {
    return await storedPack(scope);
  } catch {
    return null;
  }
}

/** The current copy, as long as it may be shown. */
export async function readablePack(scope: string): Promise<Pack | null> {
  const pack = await savedPack(scope);
  if (!pack) return null;
  const age = Date.now() - pack.contactedAt;
  // A clock that was set back must not keep the copy open for longer.
  return age < LOCK_AFTER_MS && age > -DAY_MS ? pack : null;
}

/** The server answered to this sign-in: the copy may be shown for another 30 days. */
export async function noteContact(scope: string): Promise<void> {
  try {
    const db = await database();
    if (!db) return;
    const transaction = db.transaction("packs", "readwrite");
    const finished = done(transaction);
    const packs = transaction.objectStore("packs");
    const pack = await answer(packs.get(scope) as IDBRequest<Pack | undefined>);
    if (pack?.epoch === marks()?.epoch && pack)
      packs.put({ ...pack, contactedAt: Date.now() } satisfies Pack);
    await finished;
  } catch {
    // The next contact is noted again.
  }
}

/** Lists are read again by almost every page, so the last generation stays parsed. */
let parsed: { generation: string; bodies: Map<string, Promise<unknown>> } = {
  generation: "",
  bodies: new Map(),
};

export function packReader(pack: Pack): PackReader {
  if (parsed.generation !== pack.generation)
    parsed = { generation: pack.generation, bodies: new Map() };
  const { bodies } = parsed;
  const read = async (name: string): Promise<unknown> => {
    const db = await database();
    if (!db) return null;
    const text = await answer(
      db
        .transaction("bodies")
        .objectStore("bodies")
        .get([pack.scope, pack.generation, name]) as IDBRequest<
        string | undefined
      >,
    );
    return text === undefined ? null : (JSON.parse(text) as unknown);
  };
  const once = (name: string): Promise<unknown> => {
    let body = bodies.get(name);
    if (!body) {
      body = read(name);
      body.catch(() => bodies.delete(name));
      bodies.set(name, body);
    }
    return body;
  };
  return {
    list: (name) => once(name) as Promise<Row[] | null>,
    value: once,
    detail: (kind, id) => read(detailName(kind, id)) as Promise<Row | null>,
  };
}

export class StorageFullError extends Error {}

/** Every record's details are a write of their own; together they are much quicker. */
const WRITE_TOGETHER = 200;

/** Runs one write; when the storage is full the photos make room for the records. */
async function makingRoom(
  scope: string,
  write: () => Promise<void>,
): Promise<void> {
  try {
    await write();
  } catch (error: unknown) {
    if (!isQuotaError(error)) throw error;
    await removePhotos(scope);
    try {
      await write();
    } catch (again: unknown) {
      throw isQuotaError(again) ? new StorageFullError() : again;
    }
  }
}

export interface NewGeneration {
  keep: (name: string, body: unknown) => Promise<void>;
  /** Makes this the current copy. False when the sign-in ended meanwhile. */
  finish: () => Promise<boolean>;
  abandon: () => Promise<void>;
}

/** Null where the device cannot keep a copy at all. */
export async function newGeneration(
  scope: string,
): Promise<NewGeneration | null> {
  const db = await database();
  const start = marks();
  if (!db || !start) return null;
  const readAt = Date.now();
  const generation = `${String(readAt)}-${Math.random().toString(36).slice(2)}`;
  let waiting: [string, string][] = [];

  const flush = async () => {
    const batch = waiting;
    waiting = [];
    if (batch.length === 0) return;
    await makingRoom(scope, async () => {
      const transaction = db.transaction("bodies", "readwrite");
      const finished = done(transaction);
      const bodies = transaction.objectStore("bodies");
      for (const [name, text] of batch)
        bodies.put(text, [scope, generation, name]);
      await finished;
    });
  };

  /** Removes every generation but `current`: also what a stopped update left behind. */
  const removeOthers = async (current: string | undefined) => {
    const transaction = db.transaction("bodies", "readwrite");
    const finished = done(transaction);
    const bodies = transaction.objectStore("bodies");
    if (current === undefined) bodies.delete(under(scope));
    else {
      bodies.delete(IDBKeyRange.bound([scope], [scope, current], false, true));
      bodies.delete(
        IDBKeyRange.bound([scope, current, []], [scope, []], true, false),
      );
    }
    await finished;
  };

  const abandon = async () => {
    waiting = [];
    const transaction = db.transaction("bodies", "readwrite");
    const finished = done(transaction);
    transaction.objectStore("bodies").delete(under(scope, generation));
    await finished;
  };

  await removeOthers((await storedPack(scope))?.generation);
  return {
    keep: async (name, body) => {
      waiting.push([name, JSON.stringify(body)]);
      if (waiting.length >= WRITE_TOGETHER || !name.startsWith("details/"))
        await flush();
    },
    finish: async () => {
      await flush();
      if (marks()?.epoch !== start.epoch) {
        await abandon();
        return false;
      }
      await makingRoom(scope, async () => {
        const transaction = db.transaction("packs", "readwrite");
        const finished = done(transaction);
        transaction.objectStore("packs").put({
          scope,
          generation,
          ...start,
          readAt,
          contactedAt: Date.now(),
        } satisfies Pack);
        await finished;
      });
      await removeOthers(generation);
      return true;
    },
    abandon,
  };
}

/**
 * Deletes everything, for every server and user. `startNewEpoch` has already made it unreadable
 * at sign-out; the switch in Settings relies on this alone.
 */
export async function removeEveryPack(): Promise<void> {
  parsed = { generation: "", bodies: new Map() };
  const db = await database();
  if (!db) return;
  const names = ["packs", "bodies", "photos", "photoSizes"];
  const transaction = db.transaction(names, "readwrite");
  const finished = done(transaction);
  for (const name of names) transaction.objectStore(name).clear();
  await finished;
}

export interface KeptPhotos {
  /** Size in bytes by photo. */
  sizes: Map<string, number>;
  bytes: number;
}

export async function keptPhotos(scope: string): Promise<KeptPhotos> {
  const db = await database();
  if (!db) return { sizes: new Map(), bytes: 0 };
  const store = db.transaction("photoSizes").objectStore("photoSizes");
  const [keys, values] = await Promise.all([
    answer(store.getAllKeys(under(scope))),
    answer(store.getAll(under(scope)) as IDBRequest<number[]>),
  ]);
  return {
    sizes: new Map(
      (keys as [string, string][]).map(([, photo], index) => [
        photo,
        values[index],
      ]),
    ),
    bytes: values.reduce((sum, size) => sum + size, 0),
  };
}

export async function keepPhoto(
  scope: string,
  photo: string,
  bytes: ArrayBuffer,
  type: string,
): Promise<void> {
  const db = await database();
  if (!db) return;
  const transaction = db.transaction(["photos", "photoSizes"], "readwrite");
  const finished = done(transaction);
  transaction.objectStore("photos").put({ bytes, type }, [scope, photo]);
  transaction.objectStore("photoSizes").put(bytes.byteLength, [scope, photo]);
  try {
    await finished;
  } catch (error: unknown) {
    throw isQuotaError(error) ? new StorageFullError() : error;
  }
}

export async function readPhoto(
  scope: string,
  photo: string,
): Promise<Blob | null> {
  const db = await database();
  if (!db) return null;
  const kept = await answer(
    db
      .transaction("photos")
      .objectStore("photos")
      .get([scope, photo]) as IDBRequest<
      { bytes: ArrayBuffer; type: string } | undefined
    >,
  );
  return kept ? new Blob([kept.bytes], { type: kept.type }) : null;
}

/** Removes the photos of `scope`: all of them, or the ones named. */
export async function removePhotos(
  scope: string,
  photos?: string[],
): Promise<void> {
  const db = await database();
  if (!db) return;
  const transaction = db.transaction(["photos", "photoSizes"], "readwrite");
  const finished = done(transaction);
  for (const name of ["photos", "photoSizes"]) {
    const store = transaction.objectStore(name);
    if (!photos) store.delete(under(scope));
    else for (const photo of photos) store.delete([scope, photo]);
  }
  await finished;
}
