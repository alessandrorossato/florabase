import { useState } from "react";
import { useProtectedImage } from "../photos/useProtectedImage";
import type { MediaAsset } from "./api";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
const t = getT(mediaCatalog);

/** Shows only the copy stored in Florabase; the source host is never contacted. */
export function MediaPreview({
  asset,
  full = false,
}: {
  asset: MediaAsset;
  full?: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const alt =
    asset.title ?? asset.original_filename ?? t("mediaPreview.mediaImage");
  const stored = !asset.deletion_pending && asset.content_url != null;
  const rawSrc = stored
    ? full
      ? asset.content_url
      : asset.thumbnail_url
    : null;
  const [mediaTarget, media] = useProtectedImage({
    rawUrl: rawSrc,
    onError: () => {
      setBroken(true);
    },
  });
  // An original can take a while; its thumbnail stands in until it arrives.
  const [standInTarget, standIn] = useProtectedImage({
    rawUrl: stored && full ? asset.thumbnail_url : null,
    lazy: false,
  });
  if (broken || media.failed)
    return (
      <div className="media-image media-placeholder" role="status">
        {t("mediaPreview.imageUnavailable")}
      </div>
    );
  if (rawSrc && media.src)
    return (
      <img
        ref={mediaTarget}
        className="media-image"
        src={media.src}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy={media.referrerPolicy ?? "no-referrer"}
        onError={() => {
          setBroken(true);
        }}
      />
    );
  if (rawSrc)
    return (
      <div ref={mediaTarget} className="media-loading">
        {standIn.src ? (
          <img
            ref={standInTarget}
            className="media-image"
            src={standIn.src}
            alt=""
          />
        ) : (
          <div className="media-image media-placeholder" />
        )}
        {full && (
          <p className="media-loading__status" role="status">
            {t("mediaPreview.loadingImage")}
          </p>
        )}
      </div>
    );
  return (
    <div className="media-image media-placeholder">
      <span aria-hidden="true">▧</span>
      <span>
        {asset.deletion_pending
          ? t("mediaPreview.deletionPending")
          : asset.kind === "external"
            ? t("mediaPreview.notStoredLocally")
            : t("mediaPreview.imageUnavailable")}
      </span>
    </div>
  );
}
