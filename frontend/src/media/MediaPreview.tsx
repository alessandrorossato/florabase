import { useState } from "react";
import { useProtectedImage } from "../photos/useProtectedImage";
import type { MediaAsset } from "./api";
import { getT } from "../i18n";
import { mediaCatalog } from "../i18n/catalogs/media";
const t = getT(mediaCatalog);

export function MediaPreview({
  asset,
  full = false,
  allowExternal = false,
}: {
  asset: MediaAsset;
  full?: boolean;
  allowExternal?: boolean;
}) {
  const [loadExternal, setLoadExternal] = useState(false);
  const [broken, setBroken] = useState(false);
  const alt =
    asset.title ?? asset.original_filename ?? t("mediaPreview.mediaImage");
  const rawSrc = asset.deletion_pending
    ? null
    : asset.content_url != null
      ? full
        ? asset.content_url
        : asset.thumbnail_url
      : loadExternal
        ? asset.image_url
        : null;
  const [mediaTarget, media] = useProtectedImage({
    rawUrl: rawSrc,
    onError: () => {
      setBroken(true);
    },
  });
  if (broken || media.failed)
    return (
      <div className="media-image media-placeholder" role="status">
        {t("mediaPreview.imageUnavailable")}
      </div>
    );
  if (rawSrc && media.src && !asset.deletion_pending)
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
  return (
    <div ref={mediaTarget} className="media-image media-placeholder">
      <span aria-hidden="true">▧</span>
      <span>
        {asset.deletion_pending
          ? t("mediaPreview.deletionPending")
          : asset.kind === "external"
            ? t("mediaPreview.notStoredLocally")
            : t("mediaPreview.imageUnavailable")}
      </span>
      {allowExternal &&
        asset.kind === "external" &&
        asset.image_url &&
        !asset.deletion_pending && (
          <>
            <p>
              {t("mediaPreview.loadingContactsAndSharesNormal", {
                hostname: new URL(asset.image_url).hostname,
              })}
            </p>
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setLoadExternal(true);
              }}
            >
              {t("mediaPreview.previewOnce")}
            </button>
          </>
        )}
    </div>
  );
}
