import type { FormErrorSpec } from "../components/form/formErrors";
/** ACQUISITION-001: acquisitions with ITF2 provenance, accession numbers and material links. */
import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { acquisitionsCatalog } from "../i18n/catalogs/acquisitions";
const t = getT(acquisitionsCatalog);

type Schema = components["schemas"];
export type Acquisition = Schema["AcquisitionResponse"];
export type AcquisitionDetail = Schema["AcquisitionDetail"];
export type AcquisitionList = Schema["AcquisitionList"];
export type AcquisitionCreate = Schema["AcquisitionCreate"];
export type AcquisitionMaterial = Schema["AcquisitionMaterial"];
export type MaterialAcquisition = Schema["MaterialAcquisition"];
export type AccessionPreview = Schema["AccessionPreview"];
export type ProvenanceType = Acquisition["provenance_type"];
export type MaterialKind = AcquisitionMaterial["kind"];

export const provenanceTypeLabels: Record<ProvenanceType, string> = {
  W: t("api.wildCollected"),
  Z: t("api.wildPropagated"),
  G: t("api.gardenOrigin"),
  U: t("api.unknown"),
};
export const provenanceTypes: ProvenanceType[] = ["W", "Z", "G", "U"];

export const materialKindLabels: Record<MaterialKind, string> = {
  plant: t("api.plants"),
  plant_group: t("api.plantGroups"),
  seed_lot: t("api.seedLots"),
  vegetative_lot: t("api.cuttingsLots"),
};

export const materialKindOrder: MaterialKind[] = [
  "plant",
  "plant_group",
  "seed_lot",
  "vegetative_lot",
];

const materialCountLabels: Record<MaterialKind, (count: number) => string> = {
  plant: (count) => t("api.countPlants", { count }),
  plant_group: (count) => t("api.countPlantGroups", { count }),
  seed_lot: (count) => t("api.countSeedLots", { count }),
  vegetative_lot: (count) => t("api.countCuttingsLots", { count }),
};

const segments: Record<MaterialKind, string> = {
  plant: "plants",
  plant_group: "plant-groups",
  seed_lot: "seed-lots",
  vegetative_lot: "vegetative-lots",
};

/** The app route of a material record. */
export function materialHref(kind: string, id: string): string {
  switch (kind) {
    case "plant":
      return `#/plants/${id}`;
    case "plant_group":
      return `#/plant-groups/${id}`;
    case "seed_lot":
      return `#/seeds/${id}`;
    case "vegetative_lot":
      return `#/cuttings/lots/${id}`;
    default:
      return "#/acquisitions";
  }
}

export function acquisitionHref(id: string): string {
  return `#/acquisitions/${id}`;
}

/** "2026-0001 · Collected in the wild", or the plain-language origin when there is no number. */
export function accessionLabel(
  value: Pick<Acquisition, "accession_number" | "provenance_type">,
): string {
  const origin = provenanceTypeLabels[value.provenance_type];
  return value.accession_number
    ? `${value.accession_number} · ${origin}`
    : origin;
}

/** Counts of each material kind in plain words, e.g. "2 seed lots" or "1 plant, 2 seed lots". */
export function materialCountsLabel(
  item: Pick<Acquisition, "material_count" | "material_counts">,
): string {
  const counts = item.material_counts;
  if (counts) {
    const parts = materialKindOrder
      .map((kind) => {
        const count = counts[kind] ?? 0;
        return count > 0 ? materialCountLabels[kind](count) : null;
      })
      .filter((part): part is string => Boolean(part));
    if (parts.length > 0) return parts.join(", ");
  }
  return item.material_count > 0
    ? t("api.countItems", { count: item.material_count })
    : "";
}

/** Recognisable row title: accession number if set, otherwise what arrived, or "Nothing linked yet". */
export function acquisitionTitle(
  item: Pick<
    Acquisition,
    "accession_number" | "material_count" | "material_counts" | "material_names"
  >,
): string {
  if (item.accession_number) return item.accession_number;
  if (item.material_count === 0) return t("api.nothingLinkedYet");
  const names = (item.material_names ?? []).filter(
    (name) => name.trim().length > 0,
  );
  if (names.length === 0)
    return (
      materialCountsLabel(item) ||
      t("api.countItems", { count: item.material_count })
    );
  if (item.material_count === 1) return names[0];
  const twoDistinct = names.length >= 2 && names[0] !== names[1];
  if (item.material_count === 2) {
    return twoDistinct
      ? `${names[0]}, ${names[1]}`
      : t("api.andMore", { names: names[0], count: 1 });
  }
  return twoDistinct
    ? t("api.andMore", {
        names: `${names[0]}, ${names[1]}`,
        count: item.material_count - 2,
      })
    : t("api.andMore", { names: names[0], count: item.material_count - 1 });
}

/** Second line for an acquisition row: origin in words, year received, counts by kind, collector. */
export function acquisitionSubtitle(
  item: Pick<
    Acquisition,
    | "provenance_type"
    | "received_on"
    | "material_count"
    | "material_counts"
    | "collector"
    | "collector_number"
  >,
): string {
  const collector = [item.collector, item.collector_number]
    .filter(Boolean)
    .join(" ");
  return [
    provenanceTypeLabels[item.provenance_type],
    item.received_on ? String(item.received_on.year) : null,
    materialCountsLabel(item) || null,
    collector || null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function json(method: string, token: string, body?: unknown) {
  return {
    method,
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": token,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  };
}

export function listAcquisitions(
  filter: { q?: string; provenanceType?: ProvenanceType | ""; limit?: number },
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<AcquisitionList> {
  const params = new URLSearchParams({ limit: String(filter.limit ?? 100) });
  if (filter.q?.trim()) params.set("q", filter.q.trim());
  if (filter.provenanceType)
    params.set("provenance_type", filter.provenanceType);
  return requestJson(`/api/v1/acquisitions?${params.toString()}`, {
    capability,
    signal,
  });
}

export function getAcquisition(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<AcquisitionDetail> {
  return requestJson(`/api/v1/acquisitions/${id}`, { capability, signal });
}

export function previewAccession(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<AccessionPreview> {
  return requestJson("/api/v1/acquisitions/accession-preview", {
    capability,
    signal,
  });
}

export function createAcquisition(
  body: AcquisitionCreate,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<AcquisitionDetail> {
  return requestJson("/api/v1/acquisitions", {
    capability,
    ...json("POST", token, body),
  });
}

export function updateAcquisition(
  id: string,
  body: AcquisitionCreate,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<AcquisitionDetail> {
  return requestJson(`/api/v1/acquisitions/${id}`, {
    capability,
    ...json("PUT", token, body),
  });
}

export function deleteAcquisition(
  id: string,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/acquisitions/${id}`, {
    capability,
    ...json("DELETE", token),
  });
}

export function linkMaterial(
  acquisitionId: string,
  kind: MaterialKind,
  recordId: string,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<AcquisitionDetail> {
  return requestJson(
    `/api/v1/acquisitions/${acquisitionId}/${segments[kind]}/${recordId}`,
    { capability, ...json("PUT", token) },
  );
}

export function unlinkMaterial(
  acquisitionId: string,
  kind: MaterialKind,
  recordId: string,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<AcquisitionDetail> {
  return requestJson(
    `/api/v1/acquisitions/${acquisitionId}/${segments[kind]}/${recordId}`,
    { capability, ...json("DELETE", token) },
  );
}

/** Codes of an acquisition and of linking a material to it. */
export const acquisitionErrorSpec: FormErrorSpec = {
  codes: {
    accession_number_taken: "accession_number",
    acquisition_on_derived_record: "record_id",
    acquisition_not_found: "acquisition_id",
  },
  fallback: t("acquisitionsScreen.couldNotSaveRetry"),
};
