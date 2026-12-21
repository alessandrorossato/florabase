import type { FormErrorSpec } from "../components/form/formErrors";
import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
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

/** Which field a refusal belongs to. Codes without a field are shown above the form. */
export const seedLotErrorSpec: FormErrorSpec = {
  codes: {
    botanical_identity_not_found: "botanical_identity_id",
    supplier_not_found: "supplier_id",
    location_not_found: "location_id",
    location_scope_not_supported: "location_id",
    geographic_place_not_found: "material_provenance_place_id",
    provenance_site_not_found: "provenance_site_id",
    order_not_found: "order_id",
    order_source_conflict: "order_id",
    order_supplier_conflict: "order_id",
    accession_number_taken: "acquisition.accession_number",
    accession_allocation_failed: "acquisition.accession_number",
  },
  codeMessages: {
    stale_purchase_context: t("api.theOrderOrReviewedAcquisition"),
    purchase_context_changed: t("api.theOrderOrReviewedAcquisition"),
    order_not_found: t("api.theSelectedOrderNoLonger"),
    order_source_conflict: t("api.onlyPurchasedOrPurchasedFruit"),
    order_supplier_conflict: t("api.theSeedLotSupplierMust"),
  },
  forbidden: t("seedLotScreen.florabaseCouldNotAuthorizeThis"),
  fallback: t("seedLotScreen.florabaseCouldNotSaveOr"),
};
