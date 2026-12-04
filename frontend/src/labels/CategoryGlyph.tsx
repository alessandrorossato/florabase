import type { LabelKind } from "./labelData";
import { getT } from "../i18n";
import { labelsCatalog } from "../i18n/catalogs/labels";
const t = getT(labelsCatalog);

const paths: Record<LabelKind, string> = {
  "seed-lot": t("categoryGlyph.m174c73310"),
  plant: t("categoryGlyph.m1221v10m1214c4153"),
  "plant-group": t("categoryGlyph.m521v12m79v8m713v12m512c0"),
  "stored-material": t("categoryGlyph.m128c8513"),
};
export function CategoryGlyph({
  kind,
  className = "",
}: {
  kind: LabelKind;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`category-glyph ${className}`}
      aria-hidden="true"
      focusable="false"
    >
      <path
        d={paths[kind]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
