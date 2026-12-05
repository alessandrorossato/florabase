import type { components } from "../api/schema";
import {
  ApiError,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const fieldLabels: Record<string, string> = {
  seed_lot_id: t("api.seedLot"),
  label: t("api.sowingLabel"),
  sowing_date: t("api.sowingDate"),
  quantity: t("api.quantitySown"),
  germinated_count: t("api.germinatedCount"),
  location_id: t("api.currentLocation"),
  substrate: t("api.substrate"),
  method_container: t("api.methodOrContainer"),
  pretreatment: t("api.pretreatment"),
  temperature_min_c: t("api.minimumTemperature"),
  temperature_max_c: t("api.maximumTemperature"),
  environment: t("api.environment"),
  lifecycle: t("api.lifecycle"),
  notes: t("api.notes"),
};

export function sowingValidationMessages(error: ApiError): string[] {
  if (!isRecord(error.body) || !Array.isArray(error.body.detail))
    return [t("api.checkTheSowingDetailsAnd")];
  return Array.from(
    new Set(
      error.body.detail.map((item: unknown) => {
        if (!isRecord(item)) return t("api.checkTheSowingDetailsAnd");
        const location: unknown[] = Array.isArray(item.loc)
          ? (item.loc as unknown[])
          : [];
        const field = [...location]
          .reverse()
          .find(
            (part): part is string =>
              typeof part === "string" && part in fieldLabels,
          );
        const label = field ? fieldLabels[field] : undefined;
        const message = typeof item.msg === "string" ? item.msg : "";
        const lower = message.toLocaleLowerCase();
        if (lower.includes("germinated") && lower.includes("quantity"))
          return t("api.germinatedCountCannotExceedAn");
        if (lower.includes("temperature"))
          return t("api.minimumTemperatureCannotBeGreater");
        if (lower.includes("not found"))
          return t("api.noLongerExistsRefreshThe", {
            value: label ?? t("api.aSelectedReference"),
          });
        if (
          lower.includes("greater than 0") ||
          lower.includes("greater than zero")
        )
          return t("api.mustBeGreaterThanZero", {
            value: label ?? t("api.quantity"),
          });
        return label
          ? t("api.checkAndTryAgain", {
              localeLowerCase: label.toLocaleLowerCase(),
            })
          : t("api.checkTheSowingDetailsAnd");
      }),
    ),
  );
}

export function sowingConflictMessage(error: ApiError): string | null {
  if (!isRecord(error.body) || !isRecord(error.body.detail)) return null;
  const code = error.body.detail.code;
  if (code === "observations_exceed_seeds")
    return t("api.theExactSeedCountCannot");
  if (code === "sowing_after_observation")
    return t("api.theExactSowingDateCannot");
  return null;
}
