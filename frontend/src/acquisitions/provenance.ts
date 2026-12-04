/**
 * ACQUISITION-001 (O-12): the answer to "Where did it come from?" maps only to the origin
 * columns each record already has. These pure functions are the single mapping; the
 * create forms apply them and their payloads stay the ones they sent before.
 */
import type { AcquisitionCreate, ProvenanceType } from "./api";
import { getT } from "../i18n";
import { acquisitionsCatalog } from "../i18n/catalogs/acquisitions";
const t = getT(acquisitionsCatalog);

export type ProvenanceAnswer =
  "bought" | "gift" | "own" | "wild" | "unknown" | "other";

export const provenanceAnswers: { value: ProvenanceAnswer; label: string }[] = [
  { value: "bought", label: t("provenance.bought") },
  { value: "gift", label: t("provenance.giftOrSwap") },
  { value: "own", label: t("provenance.myOwnSeedOrCutting") },
  { value: "wild", label: t("provenance.collectedInTheWild") },
  { value: "unknown", label: t("provenance.unknown") },
];

export type PlantDirectOrigin =
  "purchased" | "gift_exchange" | "collection_produced" | "other" | "unknown";
export type SeedLotSource =
  | "purchased"
  | "purchased_fruit"
  | "self_collected"
  | "collection_produced"
  | "gift_exchange"
  | "other"
  | "unknown";
export type CuttingSource =
  | "collection_produced"
  | "purchased"
  | "gift_exchange"
  | "self_collected"
  | "other"
  | "unknown";

/** Plants and plant groups. "My own" may also mean a recorded Sowing (lineage). */
export function plantDirectOrigin(answer: ProvenanceAnswer): PlantDirectOrigin {
  switch (answer) {
    case "bought":
      return "purchased";
    case "gift":
      return "gift_exchange";
    case "own":
      return "collection_produced";
    // No wild origin kind exists: "other" with no detail, the W acquisition holds the meaning.
    case "wild":
    case "other":
      return "other";
    case "unknown":
      return "unknown";
  }
}

export function seedLotSource(
  answer: ProvenanceAnswer,
  options: { fruit?: boolean; collectedElsewhere?: boolean } = {},
): SeedLotSource {
  switch (answer) {
    case "bought":
      return options.fruit ? "purchased_fruit" : "purchased";
    case "gift":
      return "gift_exchange";
    case "own":
      return options.collectedElsewhere
        ? "self_collected"
        : "collection_produced";
    case "wild":
      return "self_collected";
    case "other":
      return "other";
    case "unknown":
      return "unknown";
  }
}

/** The answer that matches a source already set (for example from an Order context). */
export function answerForSource(
  source: SeedLotSource | CuttingSource,
  acquisition?: { provenance_type: string; inherited: boolean } | null,
): ProvenanceAnswer {
  if (
    source === "self_collected" &&
    acquisition?.provenance_type === "W" &&
    !acquisition.inherited
  ) {
    return "wild";
  }
  switch (source) {
    case "purchased":
    case "purchased_fruit":
      return "bought";
    case "gift_exchange":
      return "gift";
    case "collection_produced":
    case "self_collected":
      return "own";
    case "other":
      return "other";
    case "unknown":
      return "unknown";
  }
}

export function cuttingSource(answer: ProvenanceAnswer): CuttingSource {
  switch (answer) {
    case "bought":
      return "purchased";
    case "gift":
      return "gift_exchange";
    case "own":
      return "collection_produced";
    case "wild":
      return "self_collected";
    case "other":
      return "other";
    case "unknown":
      return "unknown";
  }
}

/** Which of the record's existing origin fields an answer reveals. */
export function revealedFields(answer: ProvenanceAnswer) {
  return {
    supplier: answer === "bought" || answer === "gift" || answer === "other",
    order: answer === "bought",
    place: answer !== "unknown" && answer !== "own",
    own: answer === "own",
    detail: answer === "other",
    wild: answer === "wild",
  };
}

export interface AccessionDraft {
  accessionNumber: string;
  /** "" = not set: no acquisition unless the answer is wild or a number is typed. */
  provenanceType: ProvenanceType | "";
  collector: string;
  collectorNumber: string;
  permitReference: string;
}

export function blankAccession(): AccessionDraft {
  return {
    accessionNumber: "",
    provenanceType: "",
    collector: "",
    collectorNumber: "",
    permitReference: "",
  };
}

export function suggestedProvenanceType(
  answer: ProvenanceAnswer,
): ProvenanceType {
  if (answer === "wild") return "W";
  if (answer === "own") return "G";
  return "U";
}

const text = (value: string) => value.trim() || null;

/**
 * The inline acquisition for a create payload, or null. "Collected in the wild" always
 * creates one (type W); other answers only when a number or an ITF2 type was given.
 */
export function acquisitionPayload(
  answer: ProvenanceAnswer,
  draft: AccessionDraft,
): AcquisitionCreate | null {
  const number = text(draft.accessionNumber);
  if (answer === "wild")
    return {
      accession_number: number,
      provenance_type: "W",
      collector: text(draft.collector),
      collector_number: text(draft.collectorNumber),
      permit_reference: text(draft.permitReference),
    };
  if (!number && !draft.provenanceType) return null;
  return {
    accession_number: number,
    provenance_type: draft.provenanceType || suggestedProvenanceType(answer),
  };
}

/** Shows "Collected in the wild" instead of "Other" for the plant wild mapping. */
export function isWildOther(
  directOriginKind: string | null | undefined,
  detail: string | null | undefined,
  acquisition:
    { provenance_type: string; inherited: boolean } | null | undefined,
): boolean {
  return (
    directOriginKind === "other" &&
    !detail &&
    acquisition?.provenance_type === "W" &&
    !acquisition.inherited
  );
}
