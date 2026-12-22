import type { FormErrorSpec } from "../components/form/formErrors";
import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { suppliersCatalog } from "../i18n/catalogs/suppliers";
const t = getT(suppliersCatalog);

export type SupplierCreate = components["schemas"]["SupplierCreate"];
export type SupplierDetailResponse =
  components["schemas"]["SupplierDetailResponse"];
export type SupplierListResponse =
  components["schemas"]["SupplierListResponse"];
export type SupplierUpdate = components["schemas"]["SupplierUpdate"];
export type SupplierResponse = components["schemas"]["SupplierResponse"];
export const supplierErrorSpec: FormErrorSpec = {
  codes: { geographic_place_not_found: "geographic_place_id" },
  forbidden: t("supplierScreen.florabaseCouldNotAuthorizeThis"),
  fallback: t("supplierScreen.florabaseCouldNotSaveOr"),
};

export function listSuppliers(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SupplierListResponse[]> {
  return requestJson("/api/v1/suppliers", { capability, signal });
}

export function getSupplier(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SupplierDetailResponse> {
  return requestJson(`/api/v1/suppliers/${encodeURIComponent(id)}`, {
    capability,
    signal,
  });
}

export function createSupplier(
  payload: SupplierCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SupplierResponse> {
  return requestJson("/api/v1/suppliers", {
    capability,
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function updateSupplier(
  id: string,
  payload: SupplierUpdate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SupplierResponse> {
  return requestJson(`/api/v1/suppliers/${encodeURIComponent(id)}`, {
    capability,
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function setSupplierRetired(
  id: string,
  retired: boolean,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SupplierResponse> {
  const action = retired ? "retire" : "reactivate";
  return requestJson(`/api/v1/suppliers/${encodeURIComponent(id)}/${action}`, {
    capability,
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  });
}
