import type { HistoryEntry } from "./api";
import { formatPartialDate } from "../events/eventData";
import { getT } from "../i18n";
import { historyCatalog } from "../i18n/catalogs/history";
import { dateTimeFormat } from "../i18n/format";
const t = getT(historyCatalog);

export function historyOrigin(entry: HistoryEntry) {
  if (entry.source_kind === "event") {
    const operation =
      entry.status !== null ||
      ["extraction", "reintegration"].includes(entry.subtype);
    return {
      surface: operation
        ? t("presentation.history")
        : t("presentation.journal"),
      label: operation
        ? t("presentation.collectionOperation")
        : t("presentation.journal"),
    };
  }
  const labels = {
    operation_receipt: "Propagation",
    germination: "Germination",
    rooting_observation: "Rooting observation",
    harvest: "Harvest",
    disposition: "Stored material",
    conversion: "Stored material",
    scheduled_activity: "Scheduled activity",
  } as const;
  return {
    surface: t("presentation.history"),
    label: labels[entry.source_kind],
  };
}

export function historyDateLabel(entry: HistoryEntry): string {
  const utcDay = (value: string) =>
    dateTimeFormat({
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(new Date(value));
  if (entry.source_kind === "scheduled_activity" && entry.occurred_at)
    return t("presentation.completionRecordedUtc", {
      utcDay: utcDay(entry.occurred_at),
    });
  return entry.date_basis === "recorded"
    ? t("presentation.recordedUtc", { utcDay: utcDay(entry.recorded_at) })
    : formatPartialDate(entry.occurred_on);
}
