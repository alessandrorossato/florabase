import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
import type {
  IdentityUsageCategory,
  IdentityUsageDisposition,
  IdentityUsageKind,
} from "./api";

const t = getT(botanicalIdentitiesCatalog);

export function usageKindLabel(kind: IdentityUsageKind): string {
  switch (kind) {
    case "seed_lots":
      return t("identityUsage.kindSeedLots");
    case "plants":
      return t("identityUsage.kindPlants");
    case "plant_groups":
      return t("identityUsage.kindPlantGroups");
    case "vegetative_lots":
      return t("identityUsage.kindVegetativeLots");
    case "identifications":
      return t("identityUsage.kindIdentifications");
    case "scheduled_activities":
      return t("identityUsage.kindScheduledActivities");
    case "external_parents":
      return t("identityUsage.kindExternalParents");
    case "cover_image":
      return t("identityUsage.kindCoverImage");
    case "merged_into":
      return t("identityUsage.kindMergedInto");
    case "merged_identities":
      return t("identityUsage.kindMergedIdentities");
    case "reconciliation_history":
      return t("identityUsage.kindReconciliationHistory");
    case "historical_names_origin":
      return t("identityUsage.kindHistoricalNamesOrigin");
    case "enrichment_evidence":
      return t("identityUsage.kindEnrichmentEvidence");
    case "identity_notes":
      return t("identityUsage.kindIdentityNotes");
  }
}

export function usageCategoryLabel(category: IdentityUsageCategory): string {
  switch (category) {
    case "collection":
      return t("identityUsage.categoryCollection");
    case "media":
      return t("identityUsage.categoryMedia");
    case "history":
      return t("identityUsage.categoryHistory");
    case "enrichment":
      return t("identityUsage.categoryEnrichment");
  }
}

export function usageDispositionBadge(
  disposition: IdentityUsageDisposition,
): string {
  switch (disposition) {
    case "blocks":
      return t("identityUsage.blocksBadge");
    case "remove_on_confirm":
      return t("identityUsage.removeCoverBadge");
    case "auto_purge":
      return t("identityUsage.autoPurgeBadge");
  }
}
