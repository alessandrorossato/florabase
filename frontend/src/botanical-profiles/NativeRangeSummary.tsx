import { getT } from "../i18n";
import { botanicalProfilesCatalog } from "../i18n/catalogs/botanicalProfiles";
import type { BotanicalNativeRangeResponse } from "./api";
import { partAreas } from "./nativeRangeCoverage";
const t = getT(botanicalProfilesCatalog);

const SHOWN = 12;

/** The recorded countries in one line, saying where the source names only a part of one. */
export function NativeRangeSummary({
  ranges,
}: {
  ranges: readonly BotanicalNativeRangeResponse[];
}) {
  const rest = ranges.length - SHOWN;
  return (
    <>
      {ranges.slice(0, SHOWN).map((range, index) => {
        const areas = partAreas(range);
        return (
          <span key={range.geographic_place_id}>
            {index > 0 && ", "}
            {range.geographic_place_name}
            {areas && (
              <span className="facts-list__muted">
                {" ("}
                {areas.length > 0
                  ? t("knownFacts.nativeRangePart", { areas: areas.join(", ") })
                  : t("knownFacts.nativeRangePartUnnamed")}
                {")"}
              </span>
            )}
          </span>
        );
      })}
      {rest > 0 && <> {t("knownFacts.nativeRangeMore", { count: rest })}</>}
    </>
  );
}
