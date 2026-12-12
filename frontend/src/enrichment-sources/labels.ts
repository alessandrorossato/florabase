import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import type { IdentitySource, SourceSetting } from "./api";
const t = getT(enrichmentSourcesCatalog);

export function sourceName(key: string): string {
  if (key === "wfo") return t("source.wfo");
  if (key === "wcvp") return t("source.wcvp");
  return t("source.other", { key });
}

export function sourceFills(key: string): string {
  if (key === "wfo") return t("fills.wfo");
  if (key === "wcvp") return t("fills.wcvp");
  return t("fills.other");
}

export function availabilityLabel(
  value: SourceSetting["availability"],
): string | null {
  if (value === "preparing") return t("availability.preparing");
  if (value === "dataset_missing") return t("availability.dataset_missing");
  return null;
}

export function statusLabel(source: IdentitySource): string {
  if (source.excluded) return t("status.excluded");
  if (!source.enabled) return t("status.disabled");
  switch (source.status) {
    case "linked":
      return t("status.linked");
    case "not_found":
      return t("status.not_found");
    case "needs_review":
      return t("status.needs_review");
    case "unavailable":
      return availabilityLabel(source.availability) ?? t("status.unavailable");
    case "failed":
      return t("status.failed");
    default:
      return t("status.notRun");
  }
}

export function statusTone(source: IdentitySource): string {
  if (source.excluded || !source.enabled || !source.status) return "neutral";
  if (source.status === "linked") return "ready";
  if (source.status === "needs_review" || source.status === "failed")
    return "warning";
  return "neutral";
}
