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
  supplier: t("recordVisual.m310h18m510v11h14v10m310l27h14l2"),
  harvest: t("recordVisual.m410h16l210h6l410zm8"),
  seed: t("recordVisual.m175c54413"),
  cutting: t("recordVisual.m1221v5m1211v3m129c5"),
  sowing: t("recordVisual.m418h16m618v5h12v5m1213v5m12"),
  plant: t("recordVisual.m1221v4m1211c5123"),
  group: t("recordVisual.m821v7m813c3142"),
  identity: t("recordVisual.m621c1216127"),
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
          alt={`${primary ? "Primary photo" : inherited.includes(source) ? "Source primary photo" : "Botanical identity cover"} for ${label}`}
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
              : `${kind === "group" ? "Plant group" : kind[0].toUpperCase() + kind.slice(1)} image placeholder`}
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
