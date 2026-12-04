import { useCallback, useContext, useState } from "react";
import type { CSSProperties } from "react";
import type { BotanicalIdentityResponse } from "../botanical-identities/api";
import { RecordIdentities } from "../components/recordPresentation";
import type { PrimaryPhoto } from "./api";
import { useProtectedImage } from "./useProtectedImage";
import { getT } from "../i18n";
import { photosCatalog } from "../i18n/catalogs/photos";
const t = getT(photosCatalog);

type Identity = Pick<BotanicalIdentityResponse, "id" | "display_label"> &
  Partial<BotanicalIdentityResponse>;
export type RecordVisualKind =
  | "seed"
  | "cutting"
  | "sowing"
  | "plant"
  | "group"
  | "identity"
  | "harvest"
  | "supplier"
  | "order";
const placeholderPaths: Record<RecordVisualKind, string> = {
  order: "M6 3h12v18l-3-2-3 2-3-2-3 2V3Zm3 5h6M9 12h6M9 16h4",
  supplier: "M3 10h18M5 10v11h14V10M3 10l2-7h14l2 7M9 21v-7h6v7",
  harvest: "M4 10h16l-2 10H6L4 10ZM8 10l4-7 4 7M9 14v3M15 14v3",
  seed: "M17 5C5 4 4 13 8 17s13 3 9-12ZM9 15l7-8",
  cutting:
    "M12 21v-5M12 11V3M12 9c5 0 7-2 7-6-5 0-7 3-7 6ZM5 15l3-2 2 2 3-2 2 2 4-2",
  sowing:
    "M4 18h16M6 18v-5h12v5M12 13V5M12 9C6 10 5 6 6 4c4 0 6 2 6 5ZM12 11c5 0 7-3 6-6-4 0-6 3-6 6Z",
  plant:
    "M12 21V4M12 11C5 12 3 8 4 4c5 0 8 3 8 7ZM12 16c6 1 9-3 8-7-5-1-8 2-8 7Z",
  group:
    "M8 21V7M8 13C3 14 2 10 3 7c4 0 5 2 5 6ZM8 17c4 0 6-3 5-6-3 0-5 3-5 6ZM17 21V3M17 9c-4 0-5-3-4-6 3 0 4 3 4 6ZM17 14c4 0 6-3 5-6-3 0-5 3-5 6Z",
  identity:
    "M6 21C12 16 12 7 17 3M11 14C5 15 3 10 4 7c5 0 8 3 7 7ZM14 9c5 1 8-3 8-6-4-1-7 2-8 6Z",
};
export function RecordVisual({
  photo,
  fallbackPhoto,
  fallbackPhotos = [],
  identity: summary,
  kind,
  label,
  compact = false,
  allowExternalCover = false,
  className = "",
  showSource = false,
}: {
  photo?: PrimaryPhoto | null;
  // Activity-owned target/source evidence remains supported. Collection callers omit this.
  fallbackPhoto?: PrimaryPhoto | null;
  fallbackPhotos?: readonly (PrimaryPhoto | null)[];
  identity?: Identity;
  kind: RecordVisualKind;
  label: string;
  compact?: boolean;
  // Botanical directory's persisted compact-cover policy permits external covers.
  // Collection/activity never opt in merely because an identity has an external cover.
  allowExternalCover?: boolean;
  className?: string;
  showSource?: boolean;
}) {
  const identities = useContext(RecordIdentities);
  const identity = summary
    ? "compact_cover_kind" in summary || "compact_external_cover_url" in summary
      ? summary
      : (identities.get(summary.id) ?? summary)
    : undefined;
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  // The loaded image's natural size, so large frames never enlarge it more than twice
  // (M8: plates showed 96-320px thumbnails stretched three to four times).
  const [natural, setNatural] = useState<{
    src: string;
    width: number;
    height: number;
  } | null>(null);
  const direct = photo?.thumbnail_url ?? null;
  const cover = identity?.compact_external_cover_url?.startsWith(
    "/api/v1/media-assets/",
  )
    ? identity.compact_external_cover_url
    : identity?.compact_cover_kind === "local"
      ? `/api/v1/botanical-identities/${identity.id}/cover-image/thumbnail`
      : allowExternalCover && identity?.compact_cover_kind === "external"
        ? identity.compact_external_cover_url
        : null;
  const inherited = [fallbackPhoto, ...fallbackPhotos].map(
    (item) => item?.thumbnail_url,
  );
  const source = [direct, ...inherited, cover].find(
    (src) => src && !broken.has(src),
  );
  const markBroken = useCallback((failedUrl: string) => {
    setBroken((current) => new Set([...current, failedUrl]));
  }, []);
  const [mediaTarget, media] = useProtectedImage({
    rawUrl: source,
    onError: markBroken,
  });
  const primary = source === direct;
  const sourceLabel = source
    ? primary
      ? t("recordVisual.recordPrimaryPhoto")
      : inherited.includes(source)
        ? t("recordVisual.sourcePrimaryPhoto")
        : t("recordVisual.botanicalIdentityCoverReference")
    : broken.size
      ? t("recordVisual.imageUnavailable")
      : t("recordVisual.noImage");
  return (
    <span
      ref={mediaTarget}
      title={showSource ? sourceLabel : undefined}
      data-empty={source ? undefined : ""}
      className={`record-visual record-visual--${kind}${compact ? " record-visual--compact" : ""} ${className}`}
    >
      {source && media.src ? (
        <img
          src={media.src}
          alt={
            primary
              ? t("recordVisual.primaryPhotoFor", { label })
              : inherited.includes(source)
                ? t("recordVisual.sourcePrimaryPhotoFor", { label })
                : t("recordVisual.botanicalIdentityCoverFor", { label })
          }
          loading="lazy"
          decoding="async"
          referrerPolicy={media.referrerPolicy}
          onError={() => {
            markBroken(source);
          }}
          onLoad={(event) => {
            const { naturalWidth: width, naturalHeight: height } =
              event.currentTarget;
            if (width && height) setNatural({ src: source, width, height });
          }}
          style={
            natural?.src === source
              ? ({
                  "--visual-natural-w": `${String(natural.width)}px`,
                  "--visual-natural-h": `${String(natural.height)}px`,
                } as CSSProperties)
              : undefined
          }
        />
      ) : (
        <>
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d={placeholderPaths[kind]}
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span className="sr-only">
            {kind === "identity"
              ? source === undefined && (direct || cover)
                ? t("recordVisual.coverUnavailable")
                : identity?.compact_cover_kind === "external"
                  ? t("recordVisual.externalImage")
                  : t("recordVisual.noCoverImage")
              : t("recordVisual.imagePlaceholder", { kind })}
          </span>
        </>
      )}
      {showSource && (
        <span className={compact ? "record-visual__source" : "sr-only"}>
          {sourceLabel}
        </span>
      )}
    </span>
  );
}
