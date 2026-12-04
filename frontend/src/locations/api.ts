import type { components } from "../api/schema";
import {
  ApiError,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
import type { DeleteRefusalBlocker } from "../components/deleteRefusal";
import { getT } from "../i18n";
import { locationsCatalog } from "../i18n/catalogs/locations";
const t = getT(locationsCatalog);

export type LocationCreate = components["schemas"]["LocationCreate"];
export type LocationUpdate = components["schemas"]["LocationUpdate"];
export type LocationResponse = components["schemas"]["LocationResponse"];
export type LocationUsageScope = components["schemas"]["LocationUsageScope"];
type HTTPValidationError = components["schemas"]["HTTPValidationError"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function locationValidationMessages(error: ApiError): string[] {
  if (!isRecord(error.body) || !Array.isArray(error.body.detail))
    return [t("api.checkTheLocationDetailsAnd")];
  const detail = error.body as HTTPValidationError;
  return Array.from(
    new Set(
      (detail.detail ?? []).map((item) => {
        const field = item.loc.at(-1);
        if (field === "name" && item.msg.toLowerCase().includes("blank"))
          return t("api.nameCannotBeBlank");
        if (
          field === "name" &&
          item.msg.toLowerCase().includes("control character")
        )
          return t("api.nameContainsAnUnsupportedCharacter");
        if (field === "name" && item.type === "string_too_long")
          return t("api.nameIsTooLong");
        return t("api.checkTheLocationDetailsAnd");
      }),
    ),
  );
}

export function locationConflictMessage(error: ApiError): string | null {
  if (!isRecord(error.body) || !isRecord(error.body.detail)) return null;
  const code = error.body.detail.code;
  if (code === "location_cycle") return t("api.thatParentWouldCreateA");
  if (code === "location_active_descendants")
    return t("api.retireActiveDescendantsBeforeRetiring");
  if (code === "location_retired_ancestor")
    return t("api.reactivateRetiredAncestorsBeforeMaking");
  if (code === "location_parent_not_found")
    return t("api.theSelectedParentNoLonger");
  if (code === "location_scope_in_use")
    return typeof error.body.detail.message === "string"
      ? error.body.detail.message
      : t("api.thatScopeIsStillUsed");
  if (code === "location_has_children")
    return t("api.moveOrDeleteChildLocations");
  if (code === "location_in_use") return t("api.thisLocationIsRetainedBy");
  return null;
}

const blockerMeta: Partial<
  Record<string, { format: (count: number) => string; href: string }>
> = {
  plants: {
    format: (count) => t("api.blockerPlants", { count }),
    href: "#/plants",
  },
  sowings: {
    format: (count) => t("api.blockerSowings", { count }),
    href: "#/sowings",
  },
  seed_lots: {
    format: (count) => t("api.blockerSeedLots", { count }),
    href: "#/seeds",
  },
  vegetative_lots: {
    format: (count) => t("api.blockerVegetativeLots", { count }),
    href: "#/cuttings",
  },
  propagation_attempts: {
    format: (count) => t("api.blockerPropagationAttempts", { count }),
    href: "#/cuttings",
  },
  harvest_inventory: {
    format: (count) => t("api.blockerHarvestInventory", { count }),
    href: "#/harvests",
  },
  events: {
    format: (count) => t("api.blockerEvents", { count }),
    href: "#/history",
  },
  movements: {
    format: (count) => t("api.blockerMovements", { count }),
    href: "#/history",
  },
  scheduled_activities: {
    format: (count) => t("api.blockerScheduledActivities", { count }),
    href: "#/schedule",
  },
};

export function locationDeleteBlockers(
  error: ApiError,
): DeleteRefusalBlocker[] {
  if (!isRecord(error.body) || !isRecord(error.body.detail)) return [];
  const raw = error.body.detail.blockers;
  if (!Array.isArray(raw)) return [];
  const result: DeleteRefusalBlocker[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const category = item.category;
    const count = item.count;
    if (typeof category !== "string" || typeof count !== "number" || count < 1)
      continue;
    const meta = blockerMeta[category];
    if (!meta) continue;
    result.push({ label: meta.format(count), href: meta.href });
  }
  return result;
}

export function listLocations(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<LocationResponse[]> {
  return requestJson("/api/v1/locations", { capability, signal });
}

export function locationsForScope(
  locations: LocationResponse[],
  scope: LocationUsageScope,
): LocationResponse[] {
  return locations.filter(
    (location) =>
      (
        location as unknown as { usage_scopes?: LocationUsageScope[] }
      ).usage_scopes?.includes(scope) ?? true,
  );
}

export function createLocation(
  payload: LocationCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<LocationResponse> {
  return requestJson("/api/v1/locations", {
    capability,
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function updateLocation(
  id: string,
  payload: LocationUpdate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<LocationResponse> {
  return requestJson(`/api/v1/locations/${encodeURIComponent(id)}`, {
    capability,
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function setLocationRetired(
  id: string,
  retired: boolean,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<LocationResponse> {
  const action = retired ? "retire" : "reactivate";
  return requestJson(`/api/v1/locations/${encodeURIComponent(id)}/${action}`, {
    capability,
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

export function deleteLocation(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/locations/${encodeURIComponent(id)}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": csrfToken },
  });
}
