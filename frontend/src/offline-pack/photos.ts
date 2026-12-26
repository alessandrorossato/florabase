import {
  DETAIL_KINDS,
  WHOLE_LISTS,
  type DetailKind,
  type ListName,
} from "./contents";
import type { PackReader, Row } from "./resolve";
import {
  keepPhoto,
  keptPhotos,
  readPhoto,
  removePhotos,
  StorageFullError,
} from "./store";

/** Small pictures only, up to this much; a record's main photo comes before its others. */
export const PHOTO_BUDGET = 300 * 1024 * 1024;
const AT_ONCE = 2;

const ASSET = /^\/api\/v1\/media-assets\/([0-9a-f-]{36})\/thumbnail(\?|$)/i;
const UPLOADED =
  /^\/api\/v1\/collection-photos\/local\/([0-9a-f-]{36})\/thumbnail(\?|$)/i;
const COVER =
  /^\/api\/v1\/botanical-identities\/([0-9a-f-]{36})\/cover-image\/thumbnail(\?|$)/i;

/** The name a thumbnail is kept under, or null for a picture that is never kept. */
async function photoName(
  url: string,
  pack: PackReader,
): Promise<string | null> {
  const asset = ASSET.exec(url);
  if (asset) return `asset/${asset[1].toLowerCase()}`;
  const uploaded = UPLOADED.exec(url);
  if (uploaded) return `uploaded/${uploaded[1].toLowerCase()}`;
  const cover = COVER.exec(url);
  if (!cover) return null;
  // The address of a species' cover stays the same when the picture changes: its content tells.
  const id = cover[1].toLowerCase();
  const hash = (await pack.detail("botanical_identity", id))?.cover_hash;
  return typeof hash === "string" ? `cover/${id}/${hash}` : null;
}

export async function offlinePhoto(
  scope: string,
  pack: PackReader,
  url: string,
): Promise<Blob | null> {
  const name = await photoName(url, pack);
  return name ? readPhoto(scope, name) : null;
}

function mainPhoto(row: Row): string[] {
  const found: string[] = [];
  const photo = row.primary_photo as { thumbnail_url?: string } | null;
  if (photo?.thumbnail_url) found.push(photo.thumbnail_url);
  if (typeof row.compact_external_cover_url === "string")
    found.push(row.compact_external_cover_url);
  if (row.compact_cover_kind === "local")
    found.push(`/api/v1/botanical-identities/${row.id}/cover-image/thumbnail`);
  return found;
}

interface RecordPhoto {
  id: string;
  kind: string;
  media_asset_id?: string | null;
  deletion_pending?: boolean;
}

/** Every small picture the pages show, the main ones first: name to address. */
export async function wantedPhotos(
  pack: PackReader,
): Promise<Map<string, string>> {
  const wanted = new Map<string, string>();
  const want = async (url: string) => {
    const name = await photoName(url, pack);
    if (name && !wanted.has(name)) wanted.set(name, url);
  };
  const lists: readonly ListName[] = [...WHOLE_LISTS, "vegetative-lots"];
  for (const list of lists)
    for (const row of (await pack.list(list)) ?? [])
      for (const url of mainPhoto(row)) await want(url);
  for (const kind of DETAIL_KINDS)
    for (const row of await recordsOf(pack, kind)) {
      const details = await pack.detail(kind, row.id);
      if (details) for (const url of mainPhoto(details)) await want(url);
      for (const photo of (details?.photos ?? []) as RecordPhoto[])
        if (photo.kind === "local" && !photo.deletion_pending)
          await want(
            photo.media_asset_id
              ? `/api/v1/media-assets/${photo.media_asset_id}/thumbnail`
              : `/api/v1/collection-photos/local/${photo.id}/thumbnail`,
          );
    }
  return wanted;
}

const LIST_OF: Record<DetailKind, ListName> = {
  plant: "plants",
  plant_group: "plant-groups",
  seed_lot: "seed-lots",
  sowing: "sowings",
  vegetative_lot: "vegetative-lots",
  propagation_attempt: "propagation-attempts",
  harvest: "harvests",
  supplier: "suppliers",
  order: "orders",
  acquisition: "acquisitions",
  event: "events",
  botanical_identity: "botanical-identities",
};

async function recordsOf(pack: PackReader, kind: DetailKind): Promise<Row[]> {
  return (await pack.list(LIST_OF[kind])) ?? [];
}

export interface PhotoUpdate {
  scope: string;
  pack: PackReader;
  load: (url: string) => Promise<Blob>;
  /** Asked before every picture: false stops here, and the next update goes on. */
  mayContinue: () => boolean;
  progress: (kept: number, wanted: number) => void;
}

/** Removes the pictures no page shows any more and fetches the missing ones. */
export async function updatePhotos({
  scope,
  pack,
  load,
  mayContinue,
  progress,
}: PhotoUpdate): Promise<void> {
  const wanted = await wantedPhotos(pack);
  const { sizes } = await keptPhotos(scope);
  const old = [...sizes.keys()].filter((name) => !wanted.has(name));
  if (old.length > 0) await removePhotos(scope, old);
  for (const name of old) sizes.delete(name);
  let bytes = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  let kept = sizes.size;
  const missing = [...wanted].filter(([name]) => !sizes.has(name));
  progress(kept, wanted.size);
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      while (bytes < PHOTO_BUDGET && mayContinue()) {
        const next = missing.shift();
        if (!next) return;
        const [name, url] = next;
        let picture: Blob;
        try {
          picture = await load(url);
        } catch (error: unknown) {
          // Without a connection the rest would fail too; one bad picture stops nothing.
          if (error instanceof TypeError) throw error;
          continue;
        }
        const content = await picture.arrayBuffer();
        // Nothing is written once the sign-in has ended.
        if (!mayContinue()) return;
        bytes += content.byteLength;
        await keepPhoto(scope, name, content, picture.type);
        kept += 1;
        progress(kept, wanted.size);
      }
    }),
  ).catch((error: unknown) => {
    // A full phone keeps the pictures it has.
    if (!(error instanceof StorageFullError)) throw error;
  });
}
