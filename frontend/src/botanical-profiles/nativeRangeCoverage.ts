import type { BotanicalNativeRangeResponse } from "./api";

/** The source areas of a range that covers only part of its country, or null for a whole one. */
export function partAreas(
  range: Pick<
    BotanicalNativeRangeResponse,
    "coverage" | "geographic_place_name" | "source_areas"
  >,
): string[] | null {
  if (range.coverage !== "part") return null;
  // An area named like its country says nothing more than the country itself.
  const country = range.geographic_place_name.trim().toLowerCase();
  return (range.source_areas ?? []).filter(
    (area) => area.trim().toLowerCase() !== country,
  );
}
