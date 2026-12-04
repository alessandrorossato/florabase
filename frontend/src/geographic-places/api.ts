import type { components } from "../api/schema";
import {
  ApiError,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
import { getT } from "../i18n";
import { geographicPlacesCatalog } from "../i18n/catalogs/geographicPlaces";
const t = getT(geographicPlacesCatalog);

export type GeographicPlaceCreate =
  components["schemas"]["GeographicPlaceCreate"];
export type GeographicPlaceUpdate =
  components["schemas"]["GeographicPlaceUpdate"];
export type GeographicPlaceResponse =
  components["schemas"]["GeographicPlaceResponse"];
type HTTPValidationError = components["schemas"]["HTTPValidationError"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function geographyValidationMessages(error: ApiError): string[] {
  if (!isRecord(error.body) || !Array.isArray(error.body.detail))
    return [t("api.checkTheLocalPlaceDetails")];
  const detail = error.body as HTTPValidationError;
  return Array.from(
    new Set(
      (detail.detail ?? []).map((item) => {
        const field = item.loc.at(-1);
        if (field === "name" && item.msg.toLowerCase().includes("blank"))
          return t("api.nameCannotBeBlank");
        if (field === "name" && item.type === "string_too_long")
          return t("api.nameIsTooLong");
        if (field === "parent_id") return t("api.chooseAParentGeographicPlace");
        return t("api.checkTheLocalPlaceDetails");
      }),
    ),
  );
}

export function geographyConflictMessage(error: ApiError): string | null {
  if (!isRecord(error.body) || !isRecord(error.body.detail)) return null;
  const code = error.body.detail.code;
  if (code === "geographic_place_cycle") return t("api.thatParentWouldCreateA");
  if (code === "geographic_place_active_descendants")
    return t("api.retireActiveDescendantsBeforeRetiring");
  if (code === "geographic_place_retired_ancestor")
    return t("api.reactivateRetiredAncestorsBeforeMaking");
  if (code === "geographic_place_parent_not_found")
    return t("api.theSelectedParentNoLonger");
  if (code === "canonical_geographic_place_immutable")
    return t("api.canonicalGeographicPlacesAreMaintained");
  if (code === "geographic_place_has_native_ranges")
    return t("api.removeBotanicalNativeRangeReferences");
  return null;
}

export function listGeographicPlaces(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<GeographicPlaceResponse[]> {
  return requestJson("/api/v1/geographic-places", { capability, signal });
}

export function createGeographicPlace(
  payload: GeographicPlaceCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<GeographicPlaceResponse> {
  return requestJson("/api/v1/geographic-places", {
    capability,
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function updateGeographicPlace(
  id: string,
  payload: GeographicPlaceUpdate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<GeographicPlaceResponse> {
  return requestJson(`/api/v1/geographic-places/${encodeURIComponent(id)}`, {
    capability,
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function setGeographicPlaceRetired(
  id: string,
  retired: boolean,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<GeographicPlaceResponse> {
  const action = retired ? "retire" : "reactivate";
  return requestJson(
    `/api/v1/geographic-places/${encodeURIComponent(id)}/${action}`,
    { capability, method: "POST", headers: { "X-CSRF-Token": csrfToken } },
  );
}

export function deleteGeographicPlace(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/geographic-places/${encodeURIComponent(id)}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": csrfToken },
  });
}
