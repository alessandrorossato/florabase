import type { ProvenanceSiteResponse } from "./api";

export type MappedSite = ProvenanceSiteResponse & {
  latitude: string;
  longitude: string;
};

export function hasCoordinates(
  site: ProvenanceSiteResponse,
): site is MappedSite {
  return site.latitude != null && site.longitude != null;
}

/** Collection items that name this site as their origin. */
export function linkedItems({ usage }: ProvenanceSiteResponse): number {
  return (
    usage.seed_lots + usage.plants + usage.plant_groups + usage.vegetative_lots
  );
}

/** What the number cards above the map narrow the list and the map to. */
export type SiteFilter = "all" | "mapped" | "unmapped" | "unlinked";

export function matchesFilter(
  site: ProvenanceSiteResponse,
  filter: SiteFilter,
): boolean {
  switch (filter) {
    case "mapped":
      return hasCoordinates(site);
    case "unmapped":
      return !hasCoordinates(site);
    case "unlinked":
      return linkedItems(site) === 0;
    default:
      return true;
  }
}
