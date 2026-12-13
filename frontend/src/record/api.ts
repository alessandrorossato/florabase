import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type EntryAcquireRequest = components["schemas"]["EntryAcquireRequest"];
export type EntryAcquireResponse =
  components["schemas"]["EntryAcquireResponse"];

export function entryAcquire(
  payload: EntryAcquireRequest,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<EntryAcquireResponse> {
  return requestJson<EntryAcquireResponse>("/api/v1/entry/acquire", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    capability,
    body: JSON.stringify(payload),
  });
}

export function entryRecordHref(result: {
  record_kind: EntryAcquireResponse["record_kind"];
  record_id: string;
}): string {
  switch (result.record_kind) {
    case "seed_lot":
      return `#/seeds/${result.record_id}`;
    case "plant":
      return `#/plants/${result.record_id}`;
    case "plant_group":
      return `#/plant-groups/${result.record_id}`;
    case "vegetative_lot":
      return `#/cuttings/lots/${result.record_id}`;
  }
}
