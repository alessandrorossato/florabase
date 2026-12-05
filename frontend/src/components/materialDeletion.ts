import {
  extractApiConflictDetail,
  type DeleteRefusal,
  type DeleteRefusalBlocker,
} from "./deleteRefusal";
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
    href: () => "#/seed-lots",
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
