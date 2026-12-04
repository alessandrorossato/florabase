import type { EventResponse } from "../collection/api";
import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";
const t = getT(eventsCatalog);

export const entryLabels = {
  care: "Care",
  observations: "Observations",
  cultivation: "Cultivation",
  status: "Lifecycle",
} as const;
export type EntryCategory = keyof typeof entryLabels;
export type EventFilter =
  "all" | "care" | "observations" | "cultivation" | "status";

export function eventSourceLabel(event: EventResponse): string {
  return event.harvest_id
    ? t("eventData.harvest")
    : event.operation_kind ||
        ["extraction", "reintegration"].includes(event.kind)
      ? t("eventData.collectionOperation")
      : t("eventData.journal");
}

export const eventLabels: Record<EventResponse["kind"], string> = {
  observation: t("eventData.observation"),
  movement: t("eventData.movement"),
  repotting: t("eventData.repotting"),
  flowering: t("eventData.flowering"),
  fruiting: t("eventData.fruiting"),
  pruning: t("eventData.pruning"),
  treatment: t("eventData.treatment"),
  harvest: t("eventData.harvest"),
  extraction: t("eventData.extraction"),
  reintegration: t("eventData.reintegration"),
  transfer: t("eventData.transfer"),
  death: t("eventData.death"),
  loss: t("eventData.loss"),
  discarded: t("eventData.discarded"),
  measurement: t("eventData.measurement"),
  watering: t("eventData.watering"),
  feeding: t("eventData.feeding"),
  other: t("eventData.other"),
};

const groups: Record<Exclude<EventFilter, "all">, EventResponse["kind"][]> = {
  care: ["watering", "feeding"],
  observations: ["observation", "flowering", "fruiting", "measurement"],
  cultivation: [
    "movement",
    "repotting",
    "pruning",
    "treatment",
    "harvest",
    "extraction",
    "reintegration",
  ],
  status: ["transfer", "death", "loss", "discarded"],
};

type Measurement = NonNullable<EventResponse["measurement"]>;
const quantityLabels: Record<Measurement["quantity"], string> = {
  height: t("eventData.height"),
};

export function measurementText(measurement: Measurement): string {
  return `${quantityLabels[measurement.quantity]}: ${measurement.value} ${measurement.unit}${measurement.is_approximate ? " (approximate)" : ""}`;
}

export type Phenophase = NonNullable<EventResponse["phenology"]>["phase"];

/** Controlled stages, grouped by the existing Event kind that owns them (docs/features/activity/phenology.md). */
export const phenophaseKinds: Record<
  "observation" | "flowering" | "fruiting",
  Phenophase[]
> = {
  observation: [
    "bud_break",
    "leaf_color_change",
    "leaf_fall",
    "dormancy_entry",
    "dormancy_exit",
  ],
  flowering: ["flowering_onset", "flowering_ongoing", "flowering_end"],
  fruiting: ["fruit_set", "fruit_ripening", "fruit_ripe"],
};

export const phenophaseLabels: Record<Phenophase, string> = {
  bud_break: t("eventData.budBreakNewGrowth"),
  leaf_color_change: t("eventData.leafColourChange"),
  leaf_fall: t("eventData.leafLoss"),
  dormancy_entry: t("eventData.enteringDormancy"),
  dormancy_exit: t("eventData.dormancyExitRenewedGrowth"),
  flowering_onset: t("eventData.floweringBegan"),
  flowering_ongoing: t("eventData.inFlower"),
  flowering_end: t("eventData.floweringEnded"),
  fruit_set: t("eventData.fruitSet"),
  fruit_ripening: t("eventData.fruitRipening"),
  fruit_ripe: t("eventData.fruitReadyForHarvest"),
};

/** The stage of a phenology entry; stage-less flowering/fruiting is still phenology evidence. */
export function phenologyStage(event: EventResponse): string | null {
  if (event.phenology) return phenophaseLabels[event.phenology.phase];
  if (event.kind === "flowering")
    return t("eventData.floweringStageNotRecorded");
  if (event.kind === "fruiting") return t("eventData.fruitingStageNotRecorded");
  return null;
}

export function formatPartialDate(value: EventResponse["occurred_on"]): string {
  if (!value) return t("eventData.dateNotRecorded");
  if (value.precision === "year") return String(value.year);
  const year = String(value.year);
  const month = String(value.month).padStart(2, "0");
  if (value.precision === "month") return `${year}-${month}`;
  return `${year}-${month}-${String(value.day).padStart(2, "0")}`;
}

export function filteredEvents(
  events: EventResponse[],
  filter: EventFilter | EntryCategory[],
) {
  const selection = Array.isArray(filter)
    ? filter
    : filter === "all"
      ? []
      : [filter];
  return selection.length
    ? events.filter(({ kind }) =>
        selection.some((category) => groups[category].includes(kind)),
      )
    : events;
}

export function notebookEvents(events: EventResponse[]): EventResponse[] {
  const stateActions = new Set<EventResponse["kind"]>([
    "movement",
    "transfer",
    "death",
    "loss",
    "discarded",
    "harvest",
  ]);
  return events.filter(
    (event) =>
      !event.harvest_id &&
      !event.operation_kind &&
      !["extraction", "reintegration"].includes(event.kind) &&
      (!stateActions.has(event.kind) || Boolean(event.notes?.trim())),
  );
}

export function searchJournal(
  events: EventResponse[],
  q: string,
): EventResponse[] {
  const query = q.trim().toLocaleLowerCase();
  if (!query) return events;
  return events.filter((event) =>
    [
      eventLabels[event.kind],
      event.notes,
      event.target.label,
      event.target.botanical_identity.display_label,
      event.destination_location?.display_path,
      event.recipient,
      event.measurement &&
        `height ${event.measurement.value} ${event.measurement.unit}`,
      event.phenology && phenophaseLabels[event.phenology.phase],
    ].some((value) => value?.toLocaleLowerCase().includes(query)),
  );
}

export const rootingStageLabels = {
  callus: t("eventData.callus"),
  root_initials: t("eventData.rootInitials"),
  rooted: t("eventData.rooted"),
  loss: t("eventData.loss"),
  inspection: t("eventData.inspection"),
};
