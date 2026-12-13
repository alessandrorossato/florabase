import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import type { IdentitySource, SourceSetting } from "./api";
const t = getT(enrichmentSourcesCatalog);

export function sourceName(key: string): string {
  switch (key) {
    case "wfo":
      return t("source.wfo");
    case "wcvp":
      return t("source.wcvp");
    case "gbif":
      return t("source.gbif");
    case "wikidata":
      return t("source.wikidata");
    case "wikipedia":
      return t("source.wikipedia");
    case "commons":
      return t("source.commons");
    default:
      return t("source.other", { key });
  }
}

export function sourceFills(key: string): string {
  switch (key) {
    case "wfo":
      return t("fills.wfo");
    case "wcvp":
      return t("fills.wcvp");
    case "gbif":
      return t("fills.gbif");
    case "wikidata":
      return t("fills.wikidata");
    case "wikipedia":
      return t("fills.wikipedia");
    case "commons":
      return t("fills.commons");
    default:
      return t("fills.other");
  }
}

export function availabilityLabel(
  value: SourceSetting["availability"],
): string | null {
  if (value === "preparing") return t("availability.preparing");
  if (value === "dataset_missing") return t("availability.dataset_missing");
  if (value === "online_disabled") return t("availability.online_disabled");
  return null;
}

export function isOnlineChecking(
  source: IdentitySource,
  onlinePending: boolean,
): boolean {
  if (
    source.kind !== "online" ||
    source.excluded ||
    !source.enabled ||
    source.availability !== "ready"
  ) {
    return false;
  }
  return source.status === null || onlinePending;
}

export function statusLabel(
  source: IdentitySource,
  onlinePending = false,
): string {
  if (source.excluded) return t("status.excluded");
  if (!source.enabled) return t("status.disabled");
  if (source.availability === "online_disabled") {
    return t("availability.online_disabled");
  }
  if (source.reason_code === "photo_dismissed" && source.status === null) {
    return t("status.dismissed");
  }
  if (isOnlineChecking(source, onlinePending)) {
    return t("status.checking");
  }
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

export function statusTone(
  source: IdentitySource,
  onlinePending = false,
): string {
  if (
    source.excluded ||
    !source.enabled ||
    source.availability === "online_disabled" ||
    isOnlineChecking(source, onlinePending) ||
    !source.status
  ) {
    return "neutral";
  }
  if (source.status === "linked") return "ready";
  if (source.status === "needs_review" || source.status === "failed")
    return "warning";
  return "neutral";
}
