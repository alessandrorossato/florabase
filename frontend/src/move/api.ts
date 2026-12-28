import { getT } from "../i18n";
import { moveCatalog } from "../i18n/catalogs/move";
import type { FormErrorSpec } from "../components/form/formErrors";
/** MOVE-001: one dated Move for every material record (single record, bulk, QR scan). */
import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

const t = getT(moveCatalog);

export type MoveKind = components["schemas"]["BulkReference"]["kind"];
export interface MoveTarget {
  kind: MoveKind;
  id: string;
  label?: string;
  /** Explicitly `null` when unplaced; `undefined` when the page does not know the place. */
  locationId?: string | null;
  locationLabel?: string | null;
}
export type MovePreview = components["schemas"]["BulkLocationPreview"];
export type MoveResult = components["schemas"]["MoveResult"];
export type MoveDate = components["schemas"]["PartialDate"];
export type MoveHistory = components["schemas"]["MoveHistoryResponse"];
export type MoveHistoryEntry = components["schemas"]["MoveHistoryEntry"];

/** Location usage scope each kind needs (matches the backend `SCOPES`). */
export type MoveScope =
  components["schemas"]["LocationResponse"]["usage_scopes"][number];
export const MOVE_SCOPES: Record<MoveKind, MoveScope> = {
  seed_lot: "seed_lots",
  sowing: "sowings",
  plant: "plants",
  plant_group: "plants",
  harvest_inventory: "harvest_inventory",
  vegetative_lot: "vegetative_lots",
};

/** Record route prefix of each kind's `GET …/{id}/moves` history. */
const HISTORY_PREFIX: Record<MoveKind, string> = {
  seed_lot: "seed-lots",
  sowing: "sowings",
  plant: "plants",
  plant_group: "plant-groups",
  harvest_inventory: "harvest-inventory",
  vegetative_lot: "vegetative-lots",
};

export function previewMove(
  targets: MoveTarget[],
  toLocationId: string,
  token: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<MovePreview> {
  return requestJson("/api/v1/moves/preview", {
    capability,
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify({
      targets: targets.map(({ kind, id }) => ({ kind, id })),
      to_location_id: toLocationId,
    }),
    signal,
  });
}

/** Applies a previewed move; every record carries the version the preview read. */
export function createMove(
  preview: MovePreview,
  occurredOn: MoveDate,
  reason: string,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<MoveResult> {
  return requestJson("/api/v1/moves", {
    capability,
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify({
      to_location_id: preview.target_location_id,
      expected_target_updated_at: preview.target_updated_at,
      occurred_on: occurredOn,
      reason: reason.trim() || null,
      targets: preview.rows.map((row) => ({
        kind: row.kind,
        id: row.id,
        expected_updated_at: row.updated_at,
      })),
    }),
  });
}

export function listMoves(
  kind: MoveKind,
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<MoveHistory> {
  return requestJson(`/api/v1/${HISTORY_PREFIX[kind]}/${id}/moves`, {
    capability,
    signal,
  });
}

/**
 * Edit-form PUT body for a record whose Location is read-only (MOVE-001). Without a correction
 * the Location is left out, so the server keeps the current one: a record moved elsewhere while
 * the form was open is never moved back.
 */
export function locationEdit<T extends { location_id?: string | null }>(
  payload: T,
  correcting: boolean,
): Omit<T, "location_id"> & {
  location_id?: string | null;
  location_correction: boolean;
} {
  if (correcting) return { ...payload, location_correction: true };
  const rest: Omit<T, "location_id"> & { location_id?: string | null } = {
    ...payload,
  };
  delete rest.location_id;
  return { ...rest, location_correction: false };
}

export const moveErrorSpec: FormErrorSpec = {
  codes: { target_location_not_found: "target_location_id" },
  forbidden: t("moveDialog.sessionProtectionChangedNoRecords"),
  fallback: t("moveDialog.couldNotCompleteTheMove"),
};
