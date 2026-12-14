import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type OccurrenceDensityGrid =
  components["schemas"]["OccurrenceDensityGridResponse"];
export type OccurrenceDensityGridPayload =
  components["schemas"]["OccurrenceDensityGridPayload"];

const gridUrl = (identityId: string) =>
  `/api/v1/botanical-identities/${encodeURIComponent(identityId)}/occurrence-map/grid`;

/** Local database read only: never contacts GBIF. */
export function getOccurrenceDensityGrid(
  identityId: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
  { includeCells = true }: { includeCells?: boolean } = {},
): Promise<OccurrenceDensityGrid> {
  return requestJson(
    includeCells
      ? gridUrl(identityId)
      : `${gridUrl(identityId)}?include_cells=false`,
    { capability, signal },
  );
}
export function refreshOccurrenceDensityGrid(
  identityId: string,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<OccurrenceDensityGrid> {
  return requestJson(gridUrl(identityId), {
    capability,
    method: "POST",
    headers: { "X-CSRF-Token": csrf },
  });
}
export function clearOccurrenceDensityGrid(
  identityId: string,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(gridUrl(identityId), {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": csrf },
  });
}
