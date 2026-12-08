import type { components } from "../api/schema";
import {
  ApiError,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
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
type HTTPValidationError = components["schemas"]["HTTPValidationError"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const labels: Record<string, string> = {
  name: t("api.name"),
  kind: t("api.kind"),
  website: t("api.website"),
  email: t("api.email"),
  phone: t("api.phone"),
  geographic_place_id: t("supplierScreen.geographicPlace"),
  notes: t("api.notes"),
};

export function supplierValidationMessages(error: ApiError): string[] {
  if (!isRecord(error.body) || !Array.isArray(error.body.detail))
    return [t("api.checkTheSupplierDetailsAnd")];
  const detail = error.body as HTTPValidationError;
  return Array.from(
    new Set(
      (detail.detail ?? []).map((item) => {
        const field = item.loc.at(-1);
        const label = typeof field === "string" ? labels[field] : undefined;
        if (item.msg.toLowerCase().includes("not be blank"))
          return t("api.cannotBeBlank", { value: label ?? t("api.thisField") });
        if (item.msg.toLowerCase().includes("control character"))
          return t("api.containsAnUnsupportedCharacter", {
            value: label ?? t("api.thisField"),
          });
        if (item.type === "string_too_long")
          return t("api.isTooLong", { value: label ?? t("api.thisField") });
        return label
          ? t("api.checkAndTryAgain", { lowerCase: label.toLowerCase() })
          : t("api.checkTheSupplierDetailsAnd");
      }),
    ),
  );
}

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
