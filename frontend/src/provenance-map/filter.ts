import type { ProvenanceMapRecord, ProvenanceMapSite } from "./api";

export interface MapFilters {
  seedLots: boolean;
  plants: boolean;
  cuttings?: boolean;
  identityQuery: string;
  /** Exact botanical identities; none means all of them. */
  identities?: readonly string[];
}

function recordMatches(
  record: ProvenanceMapRecord,
  filters: MapFilters,
): boolean {
  const typeMatches =
    (record.record_type === "seed_lot" && filters.seedLots) ||
    ((record.record_type === "plant" || record.record_type === "plant_group") &&
      filters.plants) ||
    (record.record_type === "vegetative_lot" && (filters.cuttings ?? true));
  const query = filters.identityQuery.trim().toLocaleLowerCase();
  return (
    typeMatches &&
    (!filters.identities?.length ||
      filters.identities.includes(record.botanical_identity.id)) &&
    (!query ||
      record.botanical_identity.display_label
        .toLocaleLowerCase()
        .includes(query))
  );
}

export function filterMapSites(
  sites: ProvenanceMapSite[],
  filters: MapFilters,
): ProvenanceMapSite[] {
  return sites.flatMap((site) => {
    const records = site.records.filter((record) =>
      recordMatches(record, filters),
    );
    // A stored coordinate-bearing site is still evidence when no material is linked.
    // Category/query restrictions require a matching direct record.
    if (
      records.length === 0 &&
      !(
        site.records.length === 0 &&
        filters.seedLots &&
        filters.plants &&
        (filters.cuttings ?? true) &&
        !filters.identityQuery.trim() &&
        !filters.identities?.length
      )
    )
      return [];
    const seedLots = records.filter(
      ({ record_type }) => record_type === "seed_lot",
    ).length;
    const plants = records.filter(
      ({ record_type }) => record_type === "plant",
    ).length;
    const plantGroups = records.filter(
      ({ record_type }) => record_type === "plant_group",
    ).length;
    const cuttings = records.filter(
      ({ record_type }) => record_type === "vegetative_lot",
    ).length;
    return [
      {
        ...site,
        records,
        usage: {
          seed_lots: seedLots,
          plants,
          plant_groups: plantGroups,
          vegetative_lots: cuttings,
          total: records.length,
        },
      },
    ];
  });
}
