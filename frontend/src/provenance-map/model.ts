import type { ProvenanceMapRecord, ProvenanceMapSite } from "./api";
import { getT } from "../i18n";
import { provenanceMapCatalog } from "../i18n/catalogs/provenanceMap";
const t = getT(provenanceMapCatalog);

export function recordKey(record: ProvenanceMapRecord): string {
  return `${record.record_type}:${record.id}`;
}
export function recordTypeLabel(record: ProvenanceMapRecord): string {
  if (record.record_type === "vegetative_lot") return t("model.vegetativeLot");
  return record.record_type === "seed_lot"
    ? t("model.seedlot")
    : record.record_type === "plant_group"
      ? t("model.plantgroup")
      : t("model.plant");
}
export function recordHref(record: ProvenanceMapRecord): string {
  if (record.record_type === "vegetative_lot")
    return `#/cuttings/lots/${record.id}`;
  const route =
    record.record_type === "seed_lot"
      ? "seeds"
      : record.record_type === "plant_group"
        ? "plant-groups"
        : "plants";
  return `#/${route}/${record.id}`;
}
export function uniqueRecords(
  sites: ProvenanceMapSite[],
): ProvenanceMapRecord[] {
  return [
    ...new Map(
      sites
        .flatMap((site) => site.records)
        .map((record) => [recordKey(record), record]),
    ).values(),
  ];
}
export function identityGroups(records: ProvenanceMapRecord[]) {
  const groups = new Map<
    string,
    {
      identity: ProvenanceMapRecord["botanical_identity"];
      records: ProvenanceMapRecord[];
    }
  >();
  for (const record of records) {
    const id = record.botanical_identity.id;
    const group = groups.get(id) ?? {
      identity: record.botanical_identity,
      records: [],
    };
    group.records.push(record);
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) =>
    a.identity.display_label.localeCompare(b.identity.display_label),
  );
}
