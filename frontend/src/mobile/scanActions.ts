/**
 * What a scanned label points at, and the quick actions offered right after the scan. The
 * actions reuse `recordContext()` (the Record sheet's own per-record routes); recorded lineage
 * stays on the record page, so the sheet keeps to field actions.
 */
import type { operations } from "../api/schema";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";
import type { PhotoTarget } from "../photos/api";
import type { ContextAction } from "../shell/recordContext";
import { recordContext } from "../shell/recordContext";
const t = getT(mobileCatalog);

export type ScanTargetKind =
  "plant" | "plant-group" | "seed-lot" | "stored-material";

export interface ScanTarget {
  kind: ScanTargetKind;
  noun: string;
  /** Plant, Plant group or Seed lot id; for stored material the inventory id. */
  recordId: string;
  harvestId?: string;
  /** Read endpoint used to name the record and detect a label from another instance. */
  apiPath: string;
}

const id = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const record = new RegExp(`^#/(seeds|plants|plant-groups)/(${id})$`, "i");
const stored = new RegExp(`^#/harvests/(${id})\\?inventory=(${id})$`, "i");

/** `route` is a labelRoute() result; anything else returns null. */
export function scanTarget(route: string): ScanTarget | null {
  const plain = record.exec(route);
  if (plain) {
    const [, kind, recordId] = plain;
    if (kind === "plants")
      return {
        kind: "plant",
        noun: t("scanActions.plant"),
        recordId,
        apiPath: `/api/v1/plants/${recordId}`,
      };
    if (kind === "plant-groups")
      return {
        kind: "plant-group",
        noun: t("scanActions.plantGroup"),
        recordId,
        apiPath: `/api/v1/plant-groups/${recordId}`,
      };
    return {
      kind: "seed-lot",
      noun: t("scanActions.seedLot"),
      recordId,
      apiPath: `/api/v1/seed-lots/${recordId}`,
    };
  }
  const material = stored.exec(route);
  if (material) {
    const [, harvestId, inventoryId] = material;
    return {
      kind: "stored-material",
      noun: t("scanActions.storedMaterial"),
      recordId: inventoryId,
      harvestId,
      apiPath: `/api/v1/harvests/${harvestId}`,
    };
  }
  return null;
}

/** MoveDialog target kind for each scanned record kind (MOVE-001). */
export const SCAN_MOVE_KIND = {
  plant: "plant",
  "plant-group": "plant_group",
  "seed-lot": "seed_lot",
  "stored-material": "harvest_inventory",
} as const satisfies Record<ScanTargetKind, string>;

export function scanQuickActions(route: string): ContextAction[] {
  return (recordContext(route)?.actions ?? []).filter(
    (action) => !action.href.includes("tab=lineage"),
  );
}

/** Pages a bench session stays on: scanned records and the label composer. */
export function isScanSessionRoute(hash: string): boolean {
  return /^#\/(plants|plant-groups|seeds|harvests|labels)(\/|\?|$)/.test(hash);
}

type UploadPhotoTarget =
  operations["uploadCollectionPhoto"]["parameters"]["path"]["target_type"];

const SUPPORTED_SCAN_PHOTO_TARGETS: Readonly<
  Record<
    Extract<
      UploadPhotoTarget,
      "plant" | "plant_group" | "seed_lot" | "harvest"
    >,
    true
  >
> = {
  plant: true,
  plant_group: true,
  seed_lot: true,
  harvest: true,
};

/**
 * Derive the uploadCollectionPhoto target for a scanned record, or null when unsupported.
 * Stored material resolves to its underlying harvest when the upload enum supports harvests.
 */
export function scanTargetToPhotoTarget(
  scanned: ScanTarget,
): { target: PhotoTarget; id: string } | null {
  let candidate: UploadPhotoTarget | null = null;
  let id = scanned.recordId;
  switch (scanned.kind) {
    case "plant":
      candidate = "plant";
      break;
    case "plant-group":
      candidate = "plant_group";
      break;
    case "seed-lot":
      candidate = "seed_lot";
      break;
    case "stored-material":
      if (scanned.harvestId) {
        candidate = "harvest";
        id = scanned.harvestId;
      }
      break;
  }
  if (
    !candidate ||
    !Object.prototype.hasOwnProperty.call(
      SUPPORTED_SCAN_PHOTO_TARGETS,
      candidate,
    )
  ) {
    return null;
  }
  return { target: candidate, id };
}
