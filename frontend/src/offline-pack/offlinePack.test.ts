import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { nothingBeingSaved, writeEnded, writeStarted } from "../auth/writes";
import { AbsentError, clearReadCache, offlineRead } from "../cache/readCache";
import { resetOfflineCopies } from "../cache/offlineCopies";
import { writeCached } from "../cache/readCache";
import { WHOLE_LISTS } from "./contents";
import { readOfflinePhoto } from "./offlinePhoto";
import {
  keptPhotos,
  LOCK_AFTER_MS,
  noteContact,
  readablePack,
  savedPack,
} from "./store";
import {
  setPackEnabled,
  setPackHost,
  setPhotosOnMobileData,
  updateIfDue,
  updateNow,
  UPDATE_AFTER_CHANGES_MS,
  UPDATE_AFTER_MS,
  type PackHost,
} from "./update";

const ASSET = "0197f4a0-0000-7000-8000-00000000000a";
const PLANT = "0197f4a0-0000-7000-8000-000000000001";
const OTHER = "0197f4a0-0000-7000-8000-000000000002";
const IDENTITY = "0197f4a0-0000-7000-8000-000000000003";
const thumbnail = `/api/v1/media-assets/${ASSET}/thumbnail`;

interface Plant {
  id: string;
  label: string;
  primary_photo?: object;
}

/** A server with a few plants; `fail` answers instead when it returns an error. */
function server(
  scope: string,
  plants: Plant[],
  fail: (path: string, count: number) => Error | null = () => null,
) {
  const asked: string[] = [];
  const pictures: string[] = [];
  const host: PackHost = {
    scope,
    read: (path, signal) => {
      signal.throwIfAborted();
      asked.push(path);
      const error = fail(path, asked.length);
      if (error) return Promise.reject(error);
      const [name] = path.replace("/api/v1/", "").split("?");
      if (name === "plants") return Promise.resolve(plants);
      if (name === "dashboard")
        return Promise.resolve({ overview: { today: "2026-12-26" } });
      if (name === "application-settings") return Promise.resolve({});
      if (name === "botanical-identities")
        return Promise.resolve([{ id: IDENTITY, primary_photo: null }]);
      if (name === "offline/details") {
        const kind = new URLSearchParams(path.split("?")[1]).get("kind");
        const items =
          kind === "plant"
            ? plants.map(({ id }) => ({ id, kind, photos: [], moves: {} }))
            : kind === "botanical_identity"
              ? [{ id: IDENTITY, kind, profile: null, cover_hash: null }]
              : [];
        return Promise.resolve({ items, next_after: null });
      }
      return Promise.resolve(
        (WHOLE_LISTS as readonly string[]).includes(name) ||
          ["saved-views", "vegetative-lots", "propagation-attempts"].includes(
            name,
          )
          ? []
          : { items: [], total: 0 },
      );
    },
    readPhoto: (url) => {
      pictures.push(url);
      return Promise.resolve(new Blob(["picture"], { type: "image/webp" }));
    },
    isEnd: (error) => (error as Error).name === "AbortError",
  };
  return { host, asked, pictures };
}

const fern: Plant = {
  id: PLANT,
  label: "Fern",
  primary_photo: { thumbnail_url: `${thumbnail}?v=1` },
};
const rose: Plant = { id: OTHER, label: "Rose" };

async function keep(scope: string, plants: Plant[]) {
  const source = server(scope, plants);
  setPackHost(source.host);
  await updateNow();
  return source;
}

function plantsOf(scope: string) {
  return offlineRead(scope, "/api/v1/plants");
}

beforeEach(async () => {
  window.localStorage.clear();
  await clearReadCache();
  resetOfflineCopies();
});

afterEach(() => {
  setPackHost(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the phone's copy of the collection", () => {
  it("answers pages that were never opened", async () => {
    await keep("s|ann", [fern, rose]);
    expect(await plantsOf("s|ann")).toEqual([fern, rose]);
    expect(await offlineRead("s|ann", `/api/v1/plants/${OTHER}`)).toEqual(rose);
    await expect(
      offlineRead("s|ann", `/api/v1/botanical-identities/${IDENTITY}/profile`),
    ).rejects.toEqual(new AbsentError("botanical_profile_not_found"));
  });

  it("gives way to a page read later, and wins over one read earlier", async () => {
    await writeCached("s|ann", "/api/v1/plants", [{ id: "earlier" }]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await keep("s|ann", [fern]);
    expect(await plantsOf("s|ann")).toEqual([fern]);
    await writeCached("s|ann", "/api/v1/plants", [{ id: "later" }]);
    expect(await plantsOf("s|ann")).toEqual([{ id: "later" }]);
  });

  it("stays whole when an update stops, wherever it stops", async () => {
    const { asked } = await keep("s|ann", [fern, rose]);
    const first = await savedPack("s|ann");
    for (let step = 1; step <= asked.length; step += 1) {
      const broken = server("s|ann", [rose], (_path, count) =>
        count === step ? new TypeError("network") : null,
      );
      setPackHost(broken.host);
      await updateNow();
      expect(broken.asked).toHaveLength(step);
      expect((await savedPack("s|ann"))?.generation).toBe(first?.generation);
    }
    expect(await plantsOf("s|ann")).toEqual([fern, rose]);
  });

  it("forgets a record deleted on the server at the next update", async () => {
    await keep("s|ann", [fern, rose]);
    await keep("s|ann", [rose]);
    expect(await plantsOf("s|ann")).toEqual([rose]);
    await expect(
      offlineRead("s|ann", `/api/v1/plants/${PLANT}`),
    ).rejects.toThrow("offline");
  });

  it("is never shown to another user, and ends with the sign-in", async () => {
    await keep("s|ann", [fern]);
    await expect(plantsOf("s|bea")).rejects.toThrow("offline");
    const cleared = clearReadCache();
    await expect(plantsOf("s|ann")).rejects.toThrow("offline");
    await cleared;
    expect((await keptPhotos("s|ann")).sizes.size).toBe(0);
  });

  it("keeps nothing when the sign-in ends during an update", async () => {
    const source = server("s|ann", [fern], (path) => {
      if (path.includes("kind=order")) void clearReadCache();
      return null;
    });
    setPackHost(source.host);
    await updateNow();
    expect(await savedPack("s|ann")).toBeNull();
    await expect(plantsOf("s|ann")).rejects.toThrow("offline");
  });

  it("is not shown after 30 days without the server, until it answers again", async () => {
    await keep("s|ann", [fern]);
    vi.useFakeTimers({
      now: Date.now() + LOCK_AFTER_MS + 1,
      toFake: ["Date"],
    });
    expect(await readablePack("s|ann")).toBeNull();
    await expect(plantsOf("s|ann")).rejects.toThrow("offline");
    await noteContact("s|ann");
    expect(await plantsOf("s|ann")).toEqual([fern]);
  });

  it("makes room by dropping photos, then keeps the previous copy", async () => {
    setPhotosOnMobileData(true);
    await keep("s|ann", [fern]);
    expect((await keptPhotos("s|ann")).sizes.size).toBe(1);
    const full = new DOMException("full", "QuotaExceededError");
    const put = vi
      .spyOn(IDBObjectStore.prototype, "put")
      .mockImplementation(() => {
        throw full;
      });
    setPackHost(server("s|ann", [rose]).host);
    await updateNow();
    put.mockRestore();
    expect((await keptPhotos("s|ann")).sizes.size).toBe(0);
    expect(await plantsOf("s|ann")).toEqual([fern]);
  });

  it("is deleted by its switch and not read again while it is off", async () => {
    await keep("s|ann", [fern]);
    await setPackEnabled(false);
    expect(await savedPack("s|ann")).toBeNull();
    const source = server("s|ann", [fern]);
    setPackHost(source.host);
    await updateIfDue();
    expect(source.asked).toEqual([]);
    await setPackEnabled(true);
    expect(await plantsOf("s|ann")).toEqual([fern]);
  });
});

describe("when the copy is updated", () => {
  async function askedAfter(ms: number, change?: () => void) {
    const { host, asked } = await keep("s|ann", [fern]);
    const before = asked.length;
    change?.();
    vi.useFakeTimers({ now: Date.now() + ms, toFake: ["Date"] });
    setPackHost(host);
    await updateIfDue();
    return asked.length > before;
  }

  it("after six hours", async () => {
    expect(await askedAfter(UPDATE_AFTER_MS - 60_000)).toBe(false);
    vi.useRealTimers();
    expect(await askedAfter(UPDATE_AFTER_MS)).toBe(true);
  });

  it("a quarter of an hour after changes made on this phone", async () => {
    const change = () => {
      window.localStorage.setItem("florabase.readCache.writes", "7");
    };
    expect(await askedAfter(UPDATE_AFTER_CHANGES_MS)).toBe(false);
    vi.useRealTimers();
    expect(await askedAfter(UPDATE_AFTER_CHANGES_MS, change)).toBe(true);
  });

  it("at once when what was waiting has been sent", async () => {
    const { asked } = await keep("s|ann", [fern]);
    const before = asked.length;
    await updateIfDue(true);
    expect(asked.length).toBeGreaterThan(before);
  });

  it("not while something is being saved", async () => {
    writeStarted();
    let free = false;
    const waited = nothingBeingSaved().then(() => {
      free = true;
    });
    await Promise.resolve();
    expect(free).toBe(false);
    writeEnded();
    await waited;
    expect(free).toBe(true);
  });
});

describe("the photos of the copy", () => {
  it("wait for Wi-Fi unless mobile data is allowed, and are read once", async () => {
    const { host, pictures } = await keep("s|ann", [fern]);
    expect(pictures).toEqual([]);
    setPhotosOnMobileData(true);
    await vi.waitFor(async () => {
      expect((await keptPhotos("s|ann")).sizes.size).toBe(1);
    });
    setPackHost(host);
    await updateNow();
    expect(pictures).toEqual([`${thumbnail}?v=1`]);
    const picture = await readOfflinePhoto("s|ann", thumbnail);
    expect(picture?.type).toBe("image/webp");
    expect(
      await readOfflinePhoto(
        "s|ann",
        thumbnail.replace("thumbnail", "content"),
      ),
    ).toBeNull();
  });

  it("are removed when no record shows them any more", async () => {
    setPhotosOnMobileData(true);
    await keep("s|ann", [fern]);
    await keep("s|ann", [rose]);
    expect((await keptPhotos("s|ann")).sizes.size).toBe(0);
  });
});
