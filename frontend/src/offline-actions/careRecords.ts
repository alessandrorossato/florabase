import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import type { components } from "../api/schema";
import type { BulkCareRow } from "../bulk/careApi";
import type { LocationResponse } from "../locations/api";

type PlantResponse = components["schemas"]["PlantResponse"];
type PlantGroupResponse = components["schemas"]["PlantGroupResponse"];

/**
 * The active plants of a place by what this device knows, for care logged without the server's
 * preview. The person sees the list and sends exactly what is ticked in it.
 */
export async function careRecordsOf(
  locationId: string,
  includeSublocations: boolean,
  capability: ProtectedRequestCapability,
  signal: AbortSignal,
): Promise<BulkCareRow[]> {
  const read = <T>(path: string) =>
    requestJson<T[]>(path, { capability, signal });
  const [locations, plants, groups] = await Promise.all([
    read<LocationResponse>("/api/v1/locations"),
    read<PlantResponse>("/api/v1/plants"),
    read<PlantGroupResponse>("/api/v1/plant-groups"),
  ]);
  const places = new Set([locationId]);
  if (includeSublocations)
    for (let size = 0; size !== places.size;) {
      size = places.size;
      for (const place of locations)
        if (place.parent_id && places.has(place.parent_id))
          places.add(place.id);
    }
  const rows = (
    kind: BulkCareRow["kind"],
    records: readonly (PlantResponse | PlantGroupResponse)[],
  ) =>
    records
      .filter(
        (record) =>
          record.lifecycle === "active" &&
          record.location_id &&
          places.has(record.location_id),
      )
      .map((record): BulkCareRow => ({
        id: record.id,
        kind,
        label: record.label ?? record.botanical_identity.display_label,
        status: "log",
      }));
  return [...rows("plant", plants), ...rows("plant_group", groups)];
}
