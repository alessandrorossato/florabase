import type { IconName } from "../components/Icon";
import {
  eventLabels,
  formatPartialDate,
  rootingStageLabels,
} from "../events/eventData";
import { eventIcons } from "../events/eventIcons";
import type { HistoryEntry } from "./api";
import { historyOrigin } from "./presentation";
import { localDay } from "../schedule/calendar";
import { targetLabels, type TargetKind } from "../schedule/state";
import { precisionGroups } from "../timeline/almanac";
import { getT } from "../i18n";
import { historyCatalog } from "../i18n/catalogs/history";
import { dateTimeFormat } from "../i18n/format";
const t = getT(historyCatalog);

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
  (entry.source_kind === "event"
    ? (eventIcons as Partial<Record<string, IconName>>)[entry.subtype]
    : undefined) ?? sourceIcons[entry.source_kind];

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

export type CareGroupKind =
  "watering" | "feeding" | "pruning" | "treatment" | "repotting";

const CARE_GROUP_KINDS = new Set<string>([
  "watering",
  "feeding",
  "pruning",
  "treatment",
  "repotting",
]);

export interface CareGroupRow {
  type: "care_group";
  key: string;
  kind: CareGroupKind;
  notes: string | null;
  dateBasis: HistoryEntry["date_basis"];
  entries: HistoryEntry[];
  /** Each record once, also when it has two entries that day. */
  records: HistoryEntry[];
  /** Present only when every entry in the group came from the same bulk care batch. */
  batchId: string | null;
}

export type DayRow = { type: "entry"; entry: HistoryEntry } | CareGroupRow;

function isGroupableCareEntry(entry: HistoryEntry): boolean {
  return (
    entry.source_kind === "event" &&
    CARE_GROUP_KINDS.has(entry.subtype) &&
    entry.photo_of !== "entry" &&
    !entry.context &&
    entry.status === null
  );
}

/**
 * Group same-day care entries of the same kind, note and date basis (with no own photo,
 * measurement, stage or status) into one row on the loaded page.
 */
export function groupDayEntries(entries: HistoryEntry[]): DayRow[] {
  const buckets = new Map<string, HistoryEntry[]>();
  const order: (
    | { type: "single"; entry: HistoryEntry }
    | { type: "bucket"; bucketKey: string }
  )[] = [];

  for (const entry of entries) {
    if (!isGroupableCareEntry(entry)) {
      order.push({ type: "single", entry });
      continue;
    }
    const bucketKey = `${entry.subtype}\0${entry.date_basis}\0${entry.notes ?? ""}`;
    const existing = buckets.get(bucketKey);
    if (existing) {
      existing.push(entry);
    } else {
      buckets.set(bucketKey, [entry]);
      order.push({ type: "bucket", bucketKey });
    }
  }

  const rows: DayRow[] = [];
  for (const slot of order) {
    if (slot.type === "single") {
      rows.push({ type: "entry", entry: slot.entry });
      continue;
    }
    const grouped = buckets.get(slot.bucketKey) ?? [];
    const records = grouped.filter(
      (item, index) =>
        grouped.findIndex(({ primary }) => primary.id === item.primary.id) ===
        index,
    );
    // The same care twice on one plant is two facts, not two plants.
    if (records.length < 2) {
      for (const entry of grouped) rows.push({ type: "entry", entry });
      continue;
    }
    const first = grouped[0];
    const sharedBatch =
      first.batch_id &&
      grouped.every((item) => item.batch_id === first.batch_id)
        ? first.batch_id
        : null;
    rows.push({
      type: "care_group",
      key: `group:${first.key}`,
      kind: first.subtype as CareGroupKind,
      notes: first.notes ?? null,
      dateBasis: first.date_basis,
      entries: grouped,
      records,
      batchId: sharedBatch,
    });
  }
  return rows;
}

export function careGroupHeading(
  kind: CareGroupKind,
  records: HistoryEntry[],
): string {
  const count = records.length;
  const allPlants = records.every((entry) => entry.primary.kind === "plant");
  const allGroups = records.every(
    (entry) => entry.primary.kind === "plant_group",
  );
  const target = allPlants
    ? t("group.plants", { count })
    : allGroups
      ? t("group.plantGroups", { count })
      : t("group.items", { count });
  switch (kind) {
    case "watering":
      return t("group.watering", { target });
    case "feeding":
      return t("group.feeding", { target });
    case "pruning":
      return t("group.pruning", { target });
    case "treatment":
      return t("group.treatment", { target });
    case "repotting":
      return t("group.repotting", { target });
  }
}

/** Matches EventJournal's own editability rule (Harvest-owned Events are already suppressed in History). */
export function canEditHistoryEntry(entry: HistoryEntry): boolean {
  return (
    entry.source_kind === "event" &&
    entry.subtype !== "extraction" &&
    entry.subtype !== "reintegration"
  );
}

/** Matches EventJournal's own deletability rule (operation-owned Events have non-null status). */
export function canDeleteHistoryEntry(entry: HistoryEntry): boolean {
  return (
    entry.source_kind === "event" &&
    entry.status === null &&
    entry.subtype !== "extraction" &&
    entry.subtype !== "reintegration"
  );
}

export function isScheduleTargetKind(kind: string): kind is TargetKind {
  return Object.hasOwn(targetLabels, kind);
}

export function scheduleFollowUpHref(entry: HistoryEntry): string | null {
  if (!isScheduleTargetKind(entry.primary.kind)) return null;
  const params = new URLSearchParams({
    target_kind: entry.primary.kind,
    target_id: entry.primary.id,
    action: "create",
  });
  return `#/schedule?${params}`;
}
