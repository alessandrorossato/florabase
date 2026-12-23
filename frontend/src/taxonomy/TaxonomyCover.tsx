import { useState } from "react";
import { Icon } from "../components/Icon";
import { useProtectedImage } from "../photos/useProtectedImage";
import type { Identity } from "./api";
import { getT } from "../i18n";
import { taxonomyCatalog } from "../i18n/catalogs/taxonomy";
const t = getT(taxonomyCatalog);

export function TaxonomyCover({
  identity,
  representative = false,
  decorative = false,
  load = true,
}: {
  identity?: Identity;
  representative?: boolean;
  /** The name is already beside the photo. */
  decorative?: boolean;
  load?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const cover = identity?.cover;
  const [mediaTarget, media] = useProtectedImage({
    rawUrl: load && cover ? cover.thumbnail_url : null,
    onError: (url) => {
      setFailed(url);
    },
  });
  return (
    <span
      ref={mediaTarget}
      className="taxon-cover"
      title={
        identity
          ? `${representative ? t("taxonomyCover.representativeDescendantCover") : t("taxonomyCover.identityCover")}${identity.display_label}${cover?.attribution ? ` · ${cover.attribution}` : ""}`
          : t("taxonomyCover.noEligibleIdentityCover")
      }
    >
      {load &&
      cover &&
      failed !== cover.thumbnail_url &&
      !media.failed &&
      media.src ? (
        <img
          src={media.src}
          alt={
            decorative
              ? ""
              : representative
                ? t("taxonomyCover.coverOfRepresentative", {
                    label: identity.display_label,
                  })
                : t("taxonomyCover.coverOf", { label: identity.display_label })
          }
          loading="lazy"
          decoding="async"
          referrerPolicy={media.referrerPolicy}
          width="48"
          height="48"
          onError={() => {
            setFailed(cover.thumbnail_url);
          }}
        />
      ) : (
        <Icon name="layers" />
      )}
    </span>
  );
}
