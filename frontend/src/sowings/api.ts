import type { FormErrorSpec } from "../components/form/formErrors";
import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { sowingsCatalog } from "../i18n/catalogs/sowings";
const t = getT(sowingsCatalog);

export type SowingCreate = components["schemas"]["SowingCreate"];
export type SowingUpdate = components["schemas"]["SowingUpdate"];
export type SowingResponse = components["schemas"]["SowingResponse"];
export type SowingLifecycle = components["schemas"]["SowingLifecycle"];
export type SowingQuantityInput = components["schemas"]["SowingQuantity-Input"];
export type PartialDate = components["schemas"]["PartialDate"];
export type SowingPropagationSummary =
  components["schemas"]["SowingPropagationSummary"];
export type SowingGerminationDetail =
  components["schemas"]["SowingGerminationDetail"];
export type GerminationObservationWrite =
  components["schemas"]["GerminationObservationWrite"];
export type GerminationObservationResponse =
  components["schemas"]["GerminationObservationResponse"];
export type SowingPlantTransitionCreate =
  components["schemas"]["SowingPlantTransitionCreate"];
export type SowingPlantTransitionResponse =
  components["schemas"]["SowingPlantTransitionResponse"];
export type SowingPlantGroupTransitionCreate =
  components["schemas"]["SowingPlantGroupTransitionCreate"];
export type SowingPlantGroupTransitionResponse =
  components["schemas"]["SowingPlantGroupTransitionResponse"];

export function listSowings(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SowingResponse[]> {
  return requestJson("/api/v1/sowings", { capability, signal });
}

export function listSeedLotSowings(
  seedLotId: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SowingResponse[]> {
  return requestJson(
    `/api/v1/sowings?seed_lot_id=${encodeURIComponent(seedLotId)}`,
    { capability, signal },
  );
}

export function getSowing(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SowingResponse> {
  return requestJson(`/api/v1/sowings/${encodeURIComponent(id)}`, {
    capability,
    signal,
  });
}

export function createSowing(
  payload: SowingCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SowingResponse> {
  return requestJson("/api/v1/sowings", {
    capability,
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function updateSowing(
  id: string,
  payload: SowingUpdate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SowingResponse> {
  return requestJson(`/api/v1/sowings/${encodeURIComponent(id)}`, {
    capability,
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function deleteSowing(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/sowings/${encodeURIComponent(id)}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

export function getSowingPropagationSummary(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SowingPropagationSummary> {
  return requestJson(
    `/api/v1/sowings/${encodeURIComponent(id)}/propagation-summary`,
    { capability, signal },
  );
}

export function getSowingGermination(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SowingGerminationDetail> {
  return requestJson(`/api/v1/sowings/${encodeURIComponent(id)}/germination`, {
    capability,
    signal,
  });
}

export function saveGerminationObservation(
  sowingId: string,
  payload: GerminationObservationWrite,
  csrfToken: string,
  capability: ProtectedRequestCapability,
  observationId?: string,
): Promise<SowingGerminationDetail> {
  const path = `/api/v1/sowings/${encodeURIComponent(sowingId)}/germination-observations`;
  return requestJson(
    observationId ? `${path}/${encodeURIComponent(observationId)}` : path,
    {
      capability,
      method: observationId ? "PUT" : "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
}

export function deleteGerminationObservation(
  sowingId: string,
  observationId: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SowingGerminationDetail> {
  return requestJson(
    `/api/v1/sowings/${encodeURIComponent(sowingId)}/germination-observations/${encodeURIComponent(observationId)}`,
    {
      capability,
      method: "DELETE",
      headers: { "X-CSRF-Token": csrfToken },
    },
  );
}

export function createPlantFromSowing(
  id: string,
  payload: SowingPlantTransitionCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SowingPlantTransitionResponse> {
  return requestJson(`/api/v1/sowings/${encodeURIComponent(id)}/create-plant`, {
    capability,
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function createPlantGroupFromSowing(
  id: string,
  payload: SowingPlantGroupTransitionCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SowingPlantGroupTransitionResponse> {
  return requestJson(
    `/api/v1/sowings/${encodeURIComponent(id)}/create-plant-group`,
    {
      capability,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
}

export const sowingErrorSpec: FormErrorSpec = {
  // The same details inside an action of the queue (OFFLINE-ACTIONS-002).
  aliases: { "action.sowing_create.sowing": "" },
  codes: {
    seed_lot_not_found: "seed_lot_id",
    seed_lot_gone: "seed_lot_id",
    seed_lot_reversed: "seed_lot_id",
    location_not_found: "location_id",
    location_gone: "location_id",
    location_scope_not_supported: "location_id",
    observations_exceed_seeds: "quantity.value",
    sowing_after_observation: "sowing_date",
  },
  codeMessages: {
    observations_exceed_seeds: t("api.theExactSeedCountCannot"),
    sowing_after_observation: t("api.theExactSowingDateCannot"),
  },
  forbidden: t("sowingScreen.florabaseCouldNotAuthorizeThis"),
  fallback: t("sowingScreen.florabaseCouldNotSaveOr"),
};
