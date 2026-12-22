import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
import { formatDate } from "../i18n/format";
import type { MediaAsset } from "./api";
const t = getT(mediaCatalog);

/**
 * A tile's width divided by its height. A panorama or a very tall photo keeps its whole frame
 * inside a tile of the nearest allowed shape, so it stays large enough to see and to tap.
 */
export function tileRatio(asset: MediaAsset): number {
  if (!asset.width || !asset.height || !asset.thumbnail_url) return 1;
  return Math.min(3, Math.max(0.5, asset.width / asset.height));
}

/** Consecutive photos added in the same month, in the reader's time zone. */
export function monthsAdded(
  items: MediaAsset[],
): { key: string; label: string; items: MediaAsset[] }[] {
  const months: { key: string; label: string; items: MediaAsset[] }[] = [];
  for (const asset of items) {
    const added = new Date(asset.created_at);
    const key = `${String(added.getFullYear())}-${String(added.getMonth() + 1)}`;
    const open = months.at(-1);
    if (open?.key === key) open.items.push(asset);
    else
      months.push({
        key,
        label: t("mediaGallery.addedIn", {
          month: formatDate(added, { month: "long", year: "numeric" }),
        }),
        items: [asset],
      });
  }
  return months;
}
