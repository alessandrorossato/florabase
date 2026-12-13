import type { IconName } from "../components/Icon";
import { getT } from "../i18n";
import { recordCatalog } from "../i18n/catalogs/record";

const t = getT(recordCatalog);

export type RecordChoiceId =
  | "got-seeds"
  | "got-plant"
  | "got-cuttings"
  | "wild-capture"
  | "sowed"
  | "took-cuttings"
  | "harvested"
  | "cross"
  | "journal"
  | "moved"
  | "add-species"
  | "supplier-order"
  | "scan-label";

export type AcquireFlowId = "got-seeds" | "got-plant" | "got-cuttings";

export interface RecordChoice {
  id: RecordChoiceId;
  label: string;
  description: string;
  icon: IconName;
  href: string;
  /** English search synonyms (in addition to label and description). */
  keywords: readonly string[];
  requiresFieldCapture?: boolean;
}

/** Single declarative list of all 13 approved choices (shared by #/record, Today and CommandPalette). */
export function getRecordChoices(): RecordChoice[] {
  return [
    {
      id: "got-seeds",
      label: t("choice.gotSeeds.label"),
      description: t("choice.gotSeeds.description"),
      icon: "seed",
      href: "#/record?flow=got-seeds",
      keywords: [
        "seed",
        "seeds",
        "packet",
        "seed lot",
        "buy",
        "purchase",
        "order",
        "gift",
      ],
    },
    {
      id: "got-plant",
      label: t("choice.gotPlant.label"),
      description: t("choice.gotPlant.description"),
      icon: "plant",
      href: "#/record?flow=got-plant",
      keywords: [
        "plant",
        "group",
        "pot",
        "nursery",
        "buy",
        "quick add",
        "tree",
        "shrub",
      ],
    },
    {
      id: "got-cuttings",
      label: t("choice.gotCuttings.label"),
      description: t("choice.gotCuttings.description"),
      icon: "cutting",
      href: "#/record?flow=got-cuttings",
      keywords: [
        "cutting",
        "cuttings",
        "scion",
        "rhizome",
        "bulb",
        "offset",
        "division",
        "vegetative",
        "material",
      ],
    },
    {
      id: "wild-capture",
      label: t("choice.wildCapture.label"),
      description: t("choice.wildCapture.description"),
      icon: "camera",
      href: "#/field-capture",
      keywords: [
        "wild",
        "field",
        "collect",
        "gps",
        "photo",
        "hike",
        "native",
        "provenance",
      ],
      requiresFieldCapture: true,
    },
    {
      id: "sowed",
      label: t("choice.sowed.label"),
      description: t("choice.sowed.description"),
      icon: "sprout",
      href: "#/record?flow=sowed",
      keywords: ["sow", "sowing", "sowed", "germinate", "seedling", "tray"],
    },
    {
      id: "took-cuttings",
      label: t("choice.tookCuttings.label"),
      description: t("choice.tookCuttings.description"),
      icon: "cutting",
      href: "#/record?flow=took-cuttings",
      keywords: [
        "cutting",
        "cuttings",
        "propagate",
        "rooting",
        "clone",
        "layer",
      ],
    },
    {
      id: "harvested",
      label: t("choice.harvested.label"),
      description: t("choice.harvested.description"),
      icon: "harvest",
      href: "#/record?flow=harvested",
      keywords: ["harvest", "fruit", "pod", "seed", "collect"],
    },
    {
      id: "cross",
      label: t("choice.cross.label"),
      description: t("choice.cross.description"),
      icon: "flower",
      href: "#/record?flow=cross",
      keywords: ["cross", "pollinate", "hybrid", "breed", "pollen"],
    },
    {
      id: "journal",
      label: t("choice.journal.label"),
      description: t("choice.journal.description"),
      icon: "journal",
      href: "#/record?flow=journal",
      keywords: [
        "water",
        "watering",
        "feed",
        "fertilize",
        "prune",
        "repot",
        "spray",
        "treat",
        "flower",
        "bloom",
        "fruit",
        "height",
        "measure",
        "note",
        "observe",
        "phenology",
        "care",
        "bulk",
        "dead",
        "lost",
      ],
    },
    {
      id: "moved",
      label: t("choice.moved.label"),
      description: t("choice.moved.description"),
      icon: "pin",
      href: "#/record?flow=moved",
      keywords: [
        "move",
        "relocate",
        "location",
        "bench",
        "greenhouse",
        "shelf",
        "spot",
      ],
    },
    {
      id: "add-species",
      label: t("choice.addSpecies.label"),
      description: t("choice.addSpecies.description"),
      icon: "flower",
      href: "#/record?flow=add-species",
      keywords: [
        "species",
        "taxon",
        "botanical",
        "identity",
        "wfo",
        "catalogue",
        "name",
      ],
    },
    {
      id: "supplier-order",
      label: t("choice.supplierOrder.label"),
      description: t("choice.supplierOrder.description"),
      icon: "store",
      href: "#/record?flow=supplier-order",
      keywords: [
        "supplier",
        "nursery",
        "vendor",
        "shop",
        "order",
        "invoice",
        "receipt",
      ],
    },
    {
      id: "scan-label",
      label: t("choice.scanLabel.label"),
      description: t("choice.scanLabel.description"),
      icon: "tag",
      href: "#/record?flow=scan-label",
      keywords: ["scan", "qr", "label", "barcode", "camera", "paste", "link"],
    },
  ];
}

export function isRecordChoiceId(
  value: string | undefined,
): value is RecordChoiceId {
  if (!value) return false;
  return getRecordChoices().some((choice) => choice.id === value);
}

export function isAcquireFlowId(value: RecordChoiceId): value is AcquireFlowId {
  return (
    value === "got-seeds" || value === "got-plant" || value === "got-cuttings"
  );
}

export function matchesRecordChoice(
  choice: RecordChoice,
  rawQuery: string,
): boolean {
  const query = rawQuery.trim().toLocaleLowerCase();
  if (!query) return true;
  const terms = query.split(/\s+/).filter(Boolean);
  const haystack = [choice.label, choice.description, ...choice.keywords]
    .join(" ")
    .toLocaleLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function isExactChoiceLabel(
  choice: RecordChoice,
  rawQuery: string,
): boolean {
  const query = rawQuery.trim().toLocaleLowerCase();
  return Boolean(query) && choice.label.toLocaleLowerCase() === query;
}
