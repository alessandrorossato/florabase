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
  W: t("api.wWildCollected"),
  Z: t("api.zPropagatedFromWildMaterial"),
  G: t("api.gGardenOrigin"),
  U: t("api.uUnknown"),
};
export const provenanceTypes: ProvenanceType[] = ["W", "Z", "G", "U"];

export const materialKindLabels: Record<MaterialKind, string> = {
  plant: t("api.plants"),
  plant_group: t("api.plantGroups"),
  seed_lot: t("api.seedLots"),
  vegetative_lot: t("api.cuttingsLots"),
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

/** "2026-0001 · W", or the type alone when the acquisition has no number. */
export function accessionLabel(
  value: Pick<Acquisition, "accession_number" | "provenance_type">,
): string {
  return value.accession_number
    ? `${value.accession_number} · ${value.provenance_type}`
    : t("api.noAccessionNumber", { provenance_type: value.provenance_type });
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
