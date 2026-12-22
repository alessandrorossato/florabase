import type { FormErrorSpec } from "../components/form/formErrors";
import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { geographicPlacesCatalog } from "../i18n/catalogs/geographicPlaces";
const t = getT(geographicPlacesCatalog);

export type GeographicPlaceCreate =
  components["schemas"]["GeographicPlaceCreate"];
export type GeographicPlaceUpdate =
  components["schemas"]["GeographicPlaceUpdate"];
export type GeographicPlaceResponse =
  components["schemas"]["GeographicPlaceResponse"];
export const geographyErrorSpec: FormErrorSpec = {
  codes: {
    geographic_place_parent_not_found: "parent_id",
    geographic_place_cycle: "parent_id",
    geographic_place_retired_ancestor: "parent_id",
  },
  codeMessages: {
    geographic_place_cycle: t("api.thatParentWouldCreateA"),
    geographic_place_active_descendants: t(
      "api.retireActiveDescendantsBeforeRetiring",
    ),
    geographic_place_retired_ancestor: t(
      "api.reactivateRetiredAncestorsBeforeMaking",
    ),
    geographic_place_parent_not_found: t("api.theSelectedParentNoLonger"),
    canonical_geographic_place_immutable: t(
      "api.canonicalGeographicPlacesAreMaintained",
    ),
    geographic_place_has_native_ranges: t(
      "api.removeBotanicalNativeRangeReferences",
    ),
  },
  forbidden: t("geographyScreen.florabaseCouldNotAuthorizeThis"),
  fallback: t("geographyScreen.florabaseCouldNotSaveOr"),
};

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
