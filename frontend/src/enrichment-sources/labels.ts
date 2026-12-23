import type { IconName } from "../components/Icon";
import { getT } from "../i18n";
import { enrichmentSourcesCatalog } from "../i18n/catalogs/enrichmentSources";
import type {
  EnrichmentSourceCell,
  IdentitySource,
  SourceSetting,
} from "./api";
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

export function isOnlineChecking(source: IdentitySource): boolean {
  return (
    source.kind === "online" &&
    !source.excluded &&
    source.enabled &&
    source.availability === "ready" &&
    source.pending
  );
}

/** A linked source whose native range is missing or incomplete still has something to say. */
export function linkedRangeLabel(
  reasonCode: string | null | undefined,
): string | null {
  if (reasonCode === "native_range_unplaced")
    return t("status.linkedIncomplete");
  if (reasonCode === "native_range_not_listed")
    return t("status.linkedNoRange");
  return null;
}

export function statusLabel(source: IdentitySource): string {
  if (source.excluded) return t("status.excluded");
  if (!source.enabled) return t("status.disabled");
  if (source.availability === "online_disabled") {
    return t("availability.online_disabled");
  }
  if (isOnlineChecking(source)) {
    return t("status.checking");
  }
  if (source.reason_code === "photo_dismissed" && source.status === null) {
    return t("status.dismissed");
  }
  switch (source.status) {
    case "linked":
      return linkedRangeLabel(source.reason_code) ?? t("status.linked");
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
  if (
    source.excluded ||
    !source.enabled ||
    source.availability === "online_disabled" ||
    isOnlineChecking(source) ||
    !source.status
  ) {
    return "neutral";
  }
  if (source.status === "linked") {
    if (source.reason_code === "native_range_unplaced") return "warning";
    if (source.reason_code === "native_range_not_listed") return "neutral";
    return "ready";
  }
  if (source.status === "needs_review" || source.status === "failed")
    return "warning";
  return "neutral";
}

export interface EnrichmentChipMeta {
  label: string;
  icon: IconName;
  tone: "ready" | "warning" | "danger" | "neutral";
}

export function cellChipMeta(cell: EnrichmentSourceCell): EnrichmentChipMeta {
  if (cell.excluded) {
    return {
      label: t("page.chipExcluded"),
      icon: "ban",
      tone: "neutral",
    };
  }
  if (cell.pending) {
    return {
      label: t("status.checking"),
      icon: "refresh",
      tone: "neutral",
    };
  }
  switch (cell.status) {
    case "linked": {
      const label = linkedRangeLabel(cell.reason_code);
      if (!label)
        return { label: t("status.linked"), icon: "check", tone: "ready" };
      return cell.reason_code === "native_range_unplaced"
        ? { label, icon: "eye", tone: "warning" }
        : { label, icon: "check", tone: "neutral" };
    }
    case "needs_review":
      return {
        label: t("status.needs_review"),
        icon: "eye",
        tone: "warning",
      };
    case "not_found":
      return {
        label: t("status.not_found"),
        icon: "search",
        tone: "neutral",
      };
    case "unavailable":
      return {
        label: t("status.unavailable"),
        icon: "clock",
        tone: "neutral",
      };
    case "failed":
      return {
        label: t("status.failed"),
        icon: "warning",
        tone: "danger",
      };
    case "dismissed":
      return {
        label: t("status.dismissed"),
        icon: "close",
        tone: "neutral",
      };
    default:
      return {
        label: t("page.chipNeverChecked"),
        icon: "minus",
        tone: "neutral",
      };
  }
}
