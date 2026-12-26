import { packReader, readablePack } from "./store";

const THUMBNAIL = /\/(thumbnail)(\?|$)/;

/** A small picture from the phone's copy, or null; the full-size ones always need the server. */
export async function readOfflinePhoto(
  scope: string,
  url: string,
): Promise<Blob | null> {
  if (!THUMBNAIL.test(url)) return null;
  const pack = await readablePack(scope);
  if (!pack) return null;
  const { offlinePhoto } = await import("./photos");
  return offlinePhoto(scope, packReader(pack), url).catch(() => null);
}
