import type { components } from "../api/schema";
import {
  ApiError,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
import { getT } from "../i18n";
import { seedLotsCatalog } from "../i18n/catalogs/seedLots";
const t = getT(seedLotsCatalog);

export type SeedLotCreate = components["schemas"]["SeedLotCreate"];
export type SeedLotUpdate = components["schemas"]["SeedLotUpdate"];
export type SeedLotResponse = components["schemas"]["SeedLotResponse"];
export type PartialDate = components["schemas"]["PartialDate"];
export type SeedQuantityInput = components["schemas"]["SeedQuantity-Input"];
export type SeedLotLifecycle = components["schemas"]["SeedLotLifecycle"];
export type SeedLotSourceKind = components["schemas"]["SeedLotSourceKind"];
export type SeedLotSowingTransitionCreate =
  components["schemas"]["SeedLotSowingTransitionCreate"];
export type SeedLotSowingTransitionResponse =
  components["schemas"]["SeedLotSowingTransitionResponse"];

export function listSeedLots(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SeedLotResponse[]> {
  return requestJson("/api/v1/seed-lots", { capability, signal });
}

export function createSeedLot(
  payload: SeedLotCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SeedLotResponse> {
  return requestJson("/api/v1/seed-lots", {
    capability,
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function createSowingFromSeedLot(
  id: string,
  payload: SeedLotSowingTransitionCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SeedLotSowingTransitionResponse> {
  return requestJson(
    `/api/v1/seed-lots/${encodeURIComponent(id)}/create-sowing`,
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

export function updateSeedLot(
  id: string,
  payload: SeedLotUpdate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SeedLotResponse> {
  return requestJson(`/api/v1/seed-lots/${encodeURIComponent(id)}`, {
    capability,
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function deleteSeedLot(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/seed-lots/${encodeURIComponent(id)}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const fieldLabels: Record<string, string> = {
  botanical_identity_id: t("api.botanicalIdentity"),
  label: t("api.lotLabel"),
  acquisition_date: t("api.acquisitionDate"),
  harvest_date: t("api.harvestDate"),
  expected_viability_until: t("api.expectedViability"),
  source_detail: t("api.sourceDetail"),
  supplier_id: t("api.supplier"),
  order_id: t("api.purchaseOrder"),
  material_provenance_place_id: t("api.materialProvenance"),
  provenance_site_id: t("api.provenancesite"),
  location_id: t("api.storageLocation"),
  notes: t("api.notes"),
  quantity: t("api.quantity"),
  lifecycle: t("api.lifecycle"),
};

export function seedLotOrderError(error: ApiError): string | undefined {
  if (
    ![404, 409].includes(error.status) ||
    !isRecord(error.body) ||
    !isRecord(error.body.detail)
  )
    return undefined;
  switch (error.body.detail.code) {
    case "stale_purchase_context":
    case "purchase_context_changed":
      return t("api.theOrderOrReviewedAcquisition");
    case "order_not_found":
      return t("api.theSelectedOrderNoLonger");
    case "order_source_conflict":
      return t("api.onlyPurchasedOrPurchasedFruit");
    case "order_supplier_conflict":
      return t("api.theSeedLotSupplierMust");
    default:
      return undefined;
  }
}

export function seedLotValidationMessages(error: ApiError): string[] {
  if (!isRecord(error.body) || !Array.isArray(error.body.detail))
    return [t("api.checkTheSeedLotDetails")];
  const detail: unknown[] = error.body.detail;
  return Array.from(
    new Set(
      detail.map((item: unknown) => {
        if (!isRecord(item)) return t("api.checkTheSeedLotDetails");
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
        if (lower.includes("zero") || lower.includes("greater than zero"))
          return t("api.aKnownZeroQuantityIs");
        if (lower.includes("source detail"))
          return t("api.sourceDetailIsOnlyAvailable");
        if (lower.includes("not found"))
          return t("api.noLongerExistsRefreshThe", {
            value: label ?? t("api.aSelectedReference"),
          });
        if (lower.includes("blank"))
          return t("api.cannotBeBlank", { value: label ?? t("api.thisField") });
        return label
          ? t("api.checkAndTryAgain", {
              localeLowerCase: label.toLocaleLowerCase(),
            })
          : t("api.checkTheSeedLotDetails");
      }),
    ),
  );
}
