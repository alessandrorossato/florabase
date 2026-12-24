import { useState } from "react";

import { useAsyncResource } from "../components/async/useAsyncResource";
import { getT } from "../i18n";
import { identityAboutCatalog } from "../i18n/catalogs/identityAbout";
import { getMedia } from "../media/api";
import { useProtectedImage } from "../photos/useProtectedImage";
import { getBotanicalIdentityCover } from "./api";

const t = getT(identityAboutCatalog);

/** The identity's own cover with its credit. Without a stored copy there is no figure. */
export function IdentityAboutFigure({
  identityId,
  label,
}: {
  identityId: string;
  label: string;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const { state } = useAsyncResource({
    resourceKey: identityId,
    load: async (capability, signal) => {
      const cover = await getBotanicalIdentityCover(
        identityId,
        capability,
        signal,
      );
      if (!cover?.content_url) return null;
      const asset = cover.media_asset_id
        ? await getMedia(cover.media_asset_id, capability, signal)
        : null;
      return { url: cover.content_url, asset };
    },
  });
  const figure = state.status === "ready" ? state.value : null;
  const [target, image] = useProtectedImage({
    rawUrl: figure?.url,
    onError: setBroken,
  });
  if (!figure || broken === figure.url) return null;
  const { asset } = figure;
  const external = { target: "_blank", rel: "noreferrer" } as const;
  return (
    <figure className="identity-about__figure">
      <span ref={target} className="identity-about__photo">
        {image.src && (
          <img
            src={image.src}
            alt={label}
            decoding="async"
            referrerPolicy={image.referrerPolicy}
          />
        )}
      </span>
      {asset && (asset.attribution ?? asset.licence_label) && (
        <figcaption>
          {asset.attribution &&
            t("figure.credit", { credit: asset.attribution })}
          {asset.licence_label && (
            <>
              {asset.attribution && ", "}
              {asset.licence_url ? (
                <a href={asset.licence_url} {...external}>
                  {asset.licence_label}
                </a>
              ) : (
                asset.licence_label
              )}
            </>
          )}
          {asset.source_url && (
            <>
              {". "}
              <a href={asset.source_url} {...external}>
                {t("figure.source")}
              </a>
            </>
          )}
        </figcaption>
      )}
    </figure>
  );
}
