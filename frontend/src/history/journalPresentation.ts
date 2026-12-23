import type { IconName } from "../components/Icon";
import {
  eventLabels,
  formatPartialDate,
  rootingStageLabels,
} from "../events/eventData";
import type { HistoryEntry } from "./api";
import { historyOrigin } from "./presentation";
import { localDay } from "../schedule/calendar";
import { precisionGroups } from "../timeline/almanac";
import { getT } from "../i18n";
import { historyCatalog } from "../i18n/catalogs/history";
import { dateTimeFormat } from "../i18n/format";
const t = getT(historyCatalog);

const eventIcons: Record<string, IconName> = {
  observation: "eye",
  watering: "drop",
  feeding: "flask",
  movement: "pin",
  repotting: "pot",
  flowering: "flower",
  fruiting: "harvest",
  pruning: "scissors",
  treatment: "shield",
  harvest: "harvest",
  extraction: "lineage",
  reintegration: "lineage",
  transfer: "exchange",
  death: "ban",
  loss: "ban",
  discarded: "ban",
  measurement: "ruler",
};
const sourceIcons: Record<HistoryEntry["source_kind"], IconName> = {
  event: "journal",
  operation_receipt: "sprout",
  germination: "sprout",
  rooting_observation: "cutting",
  harvest: "harvest",
  disposition: "seed",
  conversion: "seed",
  scheduled_activity: "check",
};

export const entryIcon = (entry: HistoryEntry): IconName =>
  (entry.source_kind === "event" ? eventIcons[entry.subtype] : undefined) ??
  sourceIcons[entry.source_kind];

export interface EntryText {
  /** The note when there is one, otherwise the recorded fact. */
  main: string;
  isNote: boolean;
  /** What kind of entry it is, unless `main` already says so. */
  kind: string | null;
  /** The remaining recorded fact, when it is not the main text. */
  detail: string | null;
}

export function entryText(entry: HistoryEntry): EntryText {
  const isEvent = entry.source_kind === "event";
  const place = entry.related.find((ref) => ref.kind === "location")?.label;
  const moved =
    isEvent && entry.subtype === "movement" && place
      ? t("entry.movedTo", { place })
      : null;
  const title = isEvent
    ? ((eventLabels as Partial<Record<string, string>>)[entry.subtype] ??
      entry.title)
    : entry.source_kind === "rooting_observation"
      ? ((rootingStageLabels as Partial<Record<string, string>>)[
          entry.subtype
        ] ?? entry.title)
      : entry.title;
  // Measurements, stages and counts say more than the name of the entry type.
  const fact = moved ?? (entry.context || null);
  const kind = isEvent ? title : historyOrigin(entry).label;
  if (entry.source_kind === "scheduled_activity")
    return {
      main: t("entry.taskDone", { task: entry.primary.label }),
      isNote: false,
      kind: t("entry.schedule"),
      detail: null,
    };
  if (entry.notes)
    return {
      main: entry.notes,
      isNote: true,
      kind,
      detail: fact ?? (isEvent ? null : title),
    };
  if (isEvent || entry.source_kind === "germination")
    return {
      main: fact ?? title,
      isNote: false,
      kind: fact ? kind : null,
      detail: null,
    };
  return { main: title, isNote: false, kind, detail: fact };
}

type PartialDate = NonNullable<HistoryEntry["occurred_on"]>;

const utcDate = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year);
  return date;
};

/** The day a list entry sits under: when it happened or, without a date, when it was recorded. */
function shownDate(entry: HistoryEntry): PartialDate {
  if (entry.occurred_on) return entry.occurred_on;
  const recorded = new Date(entry.recorded_at);
  return {
    precision: "day",
    year: recorded.getUTCFullYear(),
    month: recorded.getUTCMonth() + 1,
    day: recorded.getUTCDate(),
  };
}

export function dayHeading(date: PartialDate, today = localDay()): string {
  if (date.precision !== "day" || !date.month || !date.day)
    return precisionGroups([{ occurred_on: date }])[0].heading;
  const [year, month, day] = today.split("-").map(Number);
  const value = utcDate(date.year, date.month, date.day);
  const daysAgo =
    (utcDate(year, month, day).getTime() - value.getTime()) / 86_400_000;
  if (daysAgo === 0) return t("day.today");
  if (daysAgo === 1) return t("day.yesterday");
  return dateTimeFormat({
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(date.year === year ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(value);
}

/** Consecutive entries under one day, month or year, in the server's order. */
export function dayGroups(entries: HistoryEntry[], today = localDay()) {
  const groups: { key: string; heading: string; entries: HistoryEntry[] }[] =
    [];
  for (const entry of entries) {
    const date = shownDate(entry);
    const key = formatPartialDate(date);
    const last = groups.at(-1);
    if (last?.key === key) last.entries.push(entry);
    else
      groups.push({ key, heading: dayHeading(date, today), entries: [entry] });
  }
  return groups;
}
