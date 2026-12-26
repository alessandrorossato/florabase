import { useState, type CSSProperties } from "react";
import { Icon } from "../components/Icon";
import { isPlainLinkClick } from "../components/recordNavigation";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
import { useProtectedImage } from "../photos/useProtectedImage";
import type { MediaAsset } from "./api";
import { monthsAdded, tileRatio } from "./gallery";
import { mediaTitle } from "./helpers";
import { mediaDetailHash } from "./navigation";
const t = getT(mediaCatalog);

function Tile({
  asset,
  onOpen,
}: {
  asset: MediaAsset;
  onOpen: (asset: MediaAsset) => void;
}) {
  const [broken, setBroken] = useState(false);
  const thumbnail =
    asset.deletion_pending || asset.content_url === null
      ? null
      : asset.thumbnail_url;
  const [target, image] = useProtectedImage({
    rawUrl: thumbnail,
    onError: () => {
      setBroken(true);
    },
  });
  const missing = !thumbnail || broken || image.failed;
  const notStored = asset.kind === "external" && asset.content_url === null;
  return (
    <a
      className={`media-tile${missing ? " media-tile--missing" : ""}`}
      href={mediaDetailHash(asset.id)}
      id={`media-asset-${asset.id}`}
      onClick={(event) => {
        if (!isPlainLinkClick(event)) return;
        event.preventDefault();
        onOpen(asset);
      }}
    >
      {missing ? (
        <Icon name="image" />
      ) : image.src ? (
        <img
          ref={target}
          src={image.src}
          alt=""
          decoding="async"
          referrerPolicy={image.referrerPolicy ?? "no-referrer"}
          onError={() => {
            setBroken(true);
          }}
        />
      ) : (
        <span ref={target} className="media-tile__waiting" aria-hidden="true" />
      )}
      <span className="media-tile__name">{mediaTitle(asset)}</span>{" "}
      {asset.hidden_from_gallery && (
        <span
          className="media-tile__mark media-tile__mark--hidden"
          title={t("mediaGallery.hidden")}
        >
          <Icon name="eye-off" />
          <span className="sr-only">{t("mediaGallery.hidden")}</span>
        </span>
      )}
      {notStored && (
        <span
          className="media-tile__mark"
          title={t("mediaPreview.notStoredLocally")}
        >
          <Icon name="globe" />
          <span className="sr-only">{t("mediaPreview.notStoredLocally")}</span>
        </span>
      )}
      {asset.deletion_pending && (
        <span className="sr-only">{t("mediaPreview.deletionPending")}</span>
      )}
    </a>
  );
}

function Rows({
  items,
  label,
  labelledBy,
  onOpen,
}: {
  items: MediaAsset[];
  label?: string;
  labelledBy?: string;
  onOpen: (asset: MediaAsset) => void;
}) {
  return (
    <ul className="media-rows" aria-label={label} aria-labelledby={labelledBy}>
      {items.map((asset) => (
        <li
          key={asset.id}
          style={{ "--media-ratio": tileRatio(asset) } as CSSProperties}
        >
          <Tile asset={asset} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}

/** Whole photos in rows; under the month they were added when the order is by date. */
export function MediaGallery({
  items,
  byMonth,
  onOpen,
}: {
  items: MediaAsset[];
  byMonth: boolean;
  onOpen: (asset: MediaAsset) => void;
}) {
  if (!byMonth)
    return (
      <Rows
        items={items}
        label={t("mediaScreen.mediaAssets")}
        onOpen={onOpen}
      />
    );
  return monthsAdded(items).map((month) => (
    <section key={month.key} className="media-month">
      <h2 id={`media-month-${month.key}`}>{month.label}</h2>
      <Rows
        items={month.items}
        labelledBy={`media-month-${month.key}`}
        onOpen={onOpen}
      />
    </section>
  ));
}
