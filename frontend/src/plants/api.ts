import type { components } from "../api/schema";
import {
  ApiError,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
import { getT } from "../i18n";
import { plantsCatalog } from "../i18n/catalogs/plants";
const t = getT(plantsCatalog);

export type DirectOriginKind = components["schemas"]["DirectOriginKind"];
export type PartialDate = components["schemas"]["PartialDate"];
export type PlantCreate = components["schemas"]["PlantCreate"];
export type PlantUpdate = components["schemas"]["PlantUpdate"];
export type PlantResponse = components["schemas"]["PlantResponse"];
export type PlantExtractionCreate =
  components["schemas"]["PlantExtractionCreate"];
export type PlantExtractionResponse =
  components["schemas"]["PlantExtractionResponse"];
export type PlantReintegrationEligibility =
  components["schemas"]["PlantReintegrationEligibility"];
export type PlantReintegrationResponse =
  components["schemas"]["PlantReintegrationResponse"];
export type PlantLifecycle = components["schemas"]["PlantLifecycle"];
export type PlantGroupCreate = components["schemas"]["PlantGroupCreate"];
export type PlantGroupUpdate = components["schemas"]["PlantGroupUpdate"];
export type PlantGroupResponse = components["schemas"]["PlantGroupResponse"];
export type PlantGroupLifecycle = components["schemas"]["PlantGroupLifecycle"];
export type TransferCreate = components["schemas"]["TransferCreate"];
export type PlantTransferResponse =
  components["schemas"]["PlantTransferResponse"];
export type PlantGroupTransferResponse =
  components["schemas"]["PlantGroupTransferResponse"];

export function listPlants(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<PlantResponse[]> {
  return requestJson("/api/v1/plants", { capability, signal });
}

export function listPlantGroups(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<PlantGroupResponse[]> {
  return requestJson("/api/v1/plant-groups", { capability, signal });
}

export function getPlant(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<PlantResponse> {
  return requestJson(`/api/v1/plants/${encodeURIComponent(id)}`, {
    capability,
    signal,
  });
}

export function getPlantGroup(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<PlantGroupResponse> {
  return requestJson(`/api/v1/plant-groups/${encodeURIComponent(id)}`, {
    capability,
    signal,
  });
}

export function createPlant(
  payload: PlantCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<PlantResponse> {
  return requestJson(
    "/api/v1/plants",
    mutation("POST", payload, csrfToken, capability),
  );
}

export function createPlantGroup(
  payload: PlantGroupCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<PlantGroupResponse> {
  return requestJson(
    "/api/v1/plant-groups",
    mutation("POST", payload, csrfToken, capability),
  );
}

export function updatePlant(
  id: string,
  payload: PlantUpdate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<PlantResponse> {
  return requestJson(
    `/api/v1/plants/${encodeURIComponent(id)}`,
    mutation("PUT", payload, csrfToken, capability),
  );
}

export function updatePlantGroup(
  id: string,
  payload: PlantGroupUpdate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<PlantGroupResponse> {
  return requestJson(
    `/api/v1/plant-groups/${encodeURIComponent(id)}`,
    mutation("PUT", payload, csrfToken, capability),
  );
}

export function deletePlant(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/plants/${encodeURIComponent(id)}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

export function deletePlantGroup(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/plant-groups/${encodeURIComponent(id)}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

export function extractPlantFromGroup(
  id: string,
  payload: PlantExtractionCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<PlantExtractionResponse> {
  return requestJson(
    `/api/v1/plant-groups/${encodeURIComponent(id)}/extract-plant`,
    mutation("POST", payload, csrfToken, capability),
  );
}

export function getPlantReintegrationEligibility(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<PlantReintegrationEligibility> {
  return requestJson(`/api/v1/plants/${encodeURIComponent(id)}/reintegration`, {
    capability,
    signal,
  });
}

export function reintegratePlant(
  id: string,
  confirmRetainedObservations: boolean,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<PlantReintegrationResponse> {
  return requestJson(
    `/api/v1/plants/${encodeURIComponent(id)}/reintegrate`,
    mutation(
      "POST",
      { confirm_retained_observations: confirmRetainedObservations },
      csrfToken,
      capability,
    ),
  );
}

export function transferPlant(
  id: string,
  payload: TransferCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<PlantTransferResponse> {
  return requestJson(
    `/api/v1/plants/${encodeURIComponent(id)}/transfer`,
    mutation("POST", payload, csrfToken, capability),
  );
}

export function transferPlantGroup(
  id: string,
  payload: TransferCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<PlantGroupTransferResponse> {
  return requestJson(
    `/api/v1/plant-groups/${encodeURIComponent(id)}/transfer`,
    mutation("POST", payload, csrfToken, capability),
  );
}

function mutation(
  method: "POST" | "PUT",
  payload: unknown,
  csrfToken: string,
  capability: ProtectedRequestCapability,
) {
  return {
    capability,
    method,
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const fieldLabels: Record<string, string> = {
  botanical_identity_id: t("api.botanicalIdentity"),
  originating_sowing_id: t("api.originatingSowing"),
  direct_origin_kind: t("api.directOrigin"),
  direct_origin_detail: t("api.otherOriginDetail"),
  supplier_id: t("api.supplier"),
  material_provenance_place_id: t("api.materialProvenance"),
  provenance_site_id: t("api.provenancesite"),
  location_id: t("api.currentLocation"),
  collection_entry_date: t("api.collectionEntryDate"),
  lifecycle: t("api.lifecycle"),
  quantity: t("api.quantity"),
  label: t("api.label"),
  notes: t("api.notes"),
};

export function plantValidationMessages(error: ApiError): string[] {
  if (!isRecord(error.body) || !Array.isArray(error.body.detail))
    return [t("api.checkThePlantDetailsAnd")];
  return Array.from(
    new Set(
      error.body.detail.map((item: unknown) => {
        if (!isRecord(item)) return t("api.checkThePlantDetailsAnd");
        const location: unknown[] = Array.isArray(item.loc) ? item.loc : [];
        const field = [...location]
          .reverse()
          .find(
            (part): part is string =>
              typeof part === "string" && part in fieldLabels,
          );
        const label = field ? fieldLabels[field] : undefined;
        const message = typeof item.msg === "string" ? item.msg : "";
        const lower = message.toLocaleLowerCase();
        if (lower.includes("zero") || lower.includes("greater than"))
          return t("api.checkQuantityAndLifecycleExact");
        if (lower.includes("origin")) return t("api.chooseEitherAKnownSowing");
        if (lower.includes("not found"))
          return t("api.noLongerExistsRefreshThe", {
            value: label ?? t("api.aSelectedReference"),
          });
        return label
          ? t("api.checkAndTryAgain", {
              localeLowerCase: label.toLocaleLowerCase(),
            })
          : t("api.checkThePlantDetailsAnd");
      }),
    ),
  );
}
