import {
  extractApiConflictDetail,
  type DeleteRefusal,
  type DeleteRefusalBlocker,
} from "./deleteRefusal";
import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";

const t = getT(componentsCatalog);

interface BlockerDescriptor {
  label: (count: number) => string;
  href?: (recordHref?: string) => string | undefined;
}

const BLOCKER_DESCRIPTORS: Partial<Record<string, BlockerDescriptor>> = {
  sowings: {
    label: (count) => t("materialDelete.blockerSowings", { count }),
    href: () => "#/sowings",
  },
  plants: {
    label: (count) => t("materialDelete.blockerPlants", { count }),
    href: () => "#/plants",
  },
  plant_groups: {
    label: (count) => t("materialDelete.blockerPlantGroups", { count }),
    href: () => "#/plant-groups",
  },
  seed_lots: {
    label: (count) => t("materialDelete.blockerSeedLots", { count }),
    href: () => "#/seeds",
  },
  vegetative_lots: {
    label: (count) => t("materialDelete.blockerVegetativeLots", { count }),
    href: () => "#/cuttings",
  },
  propagation_attempts: {
    label: (count) => t("materialDelete.blockerPropagationAttempts", { count }),
    href: () => "#/cuttings",
  },
  events: {
    label: (count) => t("materialDelete.blockerEvents", { count }),
    href: (recordHref) => recordHref,
  },
  harvests: {
    label: (count) => t("materialDelete.blockerHarvests", { count }),
    href: () => "#/harvests",
  },
  crosses: {
    label: (count) => t("materialDelete.blockerCrosses", { count }),
    href: (recordHref) => recordHref,
  },
  movements: {
    label: (count) => t("materialDelete.blockerMovements", { count }),
    href: (recordHref) => recordHref,
  },
  germination_observations: {
    label: (count) =>
      t("materialDelete.blockerGerminationObservations", { count }),
    href: (recordHref) => recordHref,
  },
  photos: {
    label: (count) => t("materialDelete.blockerPhotos", { count }),
    href: (recordHref) => recordHref,
  },
  scheduled_activities: {
    label: (count) => t("materialDelete.blockerScheduledActivities", { count }),
    href: () => "#/schedule",
  },
  // Text-only blockers (no dedicated tab/page per R8).
  identifications: {
    label: (count) => t("materialDelete.blockerIdentifications", { count }),
  },
  operation_receipts: {
    label: (count) => t("materialDelete.blockerOperationReceipts", { count }),
  },
  harvest_conversions: {
    label: (count) => t("materialDelete.blockerHarvestConversions", { count }),
  },
};

/** Parse a 409 `record_has_dependents` response into a structured DeleteRefusal. */
export function extractMaterialDeleteRefusal(
  error: unknown,
  recordHref?: string,
): DeleteRefusal | null {
  const conflict = extractApiConflictDetail(error);
  if (conflict?.code !== "record_has_dependents") return null;
  const raw = conflict.raw;
  const reverseInstead = raw?.reverse_instead === true;
  const blockers: DeleteRefusalBlocker[] = [];
  if (Array.isArray(raw?.blockers)) {
    for (const item of raw.blockers) {
      if (typeof item !== "object" || item === null) continue;
      const entry = item as Record<string, unknown>;
      const kind = entry.kind;
      const count = entry.count;
      if (typeof kind !== "string" || typeof count !== "number" || count < 1) {
        continue;
      }
      const descriptor = BLOCKER_DESCRIPTORS[kind];
      if (!descriptor) continue;
      const href = descriptor.href?.(recordHref);
      blockers.push({ label: descriptor.label(count), href });
    }
  }
  return {
    message: reverseInstead
      ? t("materialDelete.cannotDeleteReverseInstead")
      : t("materialDelete.cannotDeleteHasDependents"),
    blockers: blockers.length > 0 ? blockers : undefined,
  };
}

export function materialDeleteCopy(recordLabel: string) {
  return {
    title: t("materialDelete.deleteTitle", { recordLabel }),
    body: t("materialDelete.confirmBody"),
    confirmLabel: t("materialDelete.deleteAction"),
    pendingLabel: t("materialDelete.deleting"),
    fallbackError: t("materialDelete.failed"),
  };
}

export type DeletePreview = components["schemas"]["DeletePreviewResponse"];
export type CascadeNode = components["schemas"]["CascadeNode"];
type CascadeResult = components["schemas"]["CascadeDeleteResult"];

/** GET `{apiPath}/delete-preview` (RECORD-DELETE-002). */
export function getDeletePreview(
  apiPath: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<DeletePreview> {
  return requestJson(`${apiPath}/delete-preview`, { capability, signal });
}

/** DELETE `{apiPath}?cascade=true` with the previewed impact token. */
export function cascadeDelete(
  apiPath: string,
  previewToken: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<CascadeResult> {
  return requestJson(`${apiPath}?cascade=true`, {
    capability,
    method: "DELETE",
    headers: {
      "X-CSRF-Token": csrfToken,
      "X-Delete-Preview-Token": previewToken,
    },
  });
}

const ROOT_TABLES: Record<string, string> = {
  plant: "plants",
  plant_group: "plant_groups",
  seed_lot: "seed_lots",
  sowing: "sowings",
  vegetative_lot: "vegetative_lots",
};
const PRIMARY_TABLES = new Set([
  ...Object.values(ROOT_TABLES),
  "propagation_attempts",
]);

/** True when deleting the root would remove or change anything besides itself. */
export function previewHasDependents(preview: DeletePreview): boolean {
  const root = ROOT_TABLES[preview.root.kind];
  return (
    preview.totals.detached > 0 ||
    Object.entries(preview.totals.by_kind).some(
      ([table, count]) =>
        table !== root && !(table === "identifications" && count <= 1),
    )
  );
}

const ACTIVITY_BLOCKERS: Record<string, string> = {
  events: "events",
  harvests: "harvests",
  crosses: "crosses",
  material_movements: "movements",
  germination_observations: "germination_observations",
  scheduled_activities: "scheduled_activities",
  identifications: "identifications",
  operation_receipts: "operation_receipts",
  harvest_seed_lot_conversions: "harvest_conversions",
};

/** Activity rows the cascade deletes, as readable lines; unlisted tables are summed. */
export function previewActivityLines(preview: DeletePreview): string[] {
  const lines: string[] = [];
  let other = 0;
  for (const [table, count] of Object.entries(preview.totals.by_kind)) {
    if (PRIMARY_TABLES.has(table) || table === "record_media_links") continue;
    const descriptor = BLOCKER_DESCRIPTORS[ACTIVITY_BLOCKERS[table] ?? ""];
    if (descriptor) lines.push(descriptor.label(count));
    else other += count;
  }
  if (other > 0) lines.push(t("materialDelete.otherRows", { count: other }));
  return lines;
}

export function detachedLabel(reason: string): string {
  switch (reason) {
    case "pollen_parent_cleared":
      return t("materialDelete.detachedPollen");
    case "harvest_stock_restored":
      return t("materialDelete.detachedStockRestored");
    case "harvest_conversion_removed":
      return t("materialDelete.detachedConversionRemoved");
    default:
      return t("materialDelete.detachedDraft");
  }
}
