import { getT } from "../i18n";
import { eventsCatalog } from "../i18n/catalogs/events";
import type { EventKind } from "./api";

const t = getT(eventsCatalog);

export const eventKindLabels: Record<EventKind, string> = {
  observation: t("eventJournal.observation"),
  watering: t("eventJournal.watering"),
  feeding: t("eventJournal.feeding"),
  movement: t("eventJournal.movement"),
  repotting: t("eventJournal.repotting"),
  flowering: t("eventJournal.flowering"),
  fruiting: t("eventJournal.fruiting"),
  pruning: t("eventJournal.pruning"),
  treatment: t("eventJournal.treatment"),
  harvest: t("eventJournal.harvest"),
  extraction: t("eventJournal.extraction"),
  reintegration: t("eventJournal.reintegration"),
  transfer: t("eventJournal.transfer"),
  death: t("eventJournal.death"),
  loss: t("eventJournal.loss"),
  discarded: t("eventJournal.discarded"),
  measurement: t("eventJournal.measurement"),
  other: t("eventJournal.other"),
};
