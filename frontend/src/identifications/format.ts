import type { IdentificationBasis, IdentificationQualifier } from "./api";
import { getT } from "../i18n";
import { identificationsCatalog } from "../i18n/catalogs/identifications";
const t = getT(identificationsCatalog);

export const BACKFILLED_DATE_NOTICE = t("format.recordedWhenTheRecordWas");

export const BASIS_OPTIONS: readonly {
  value: IdentificationBasis;
  label: string;
}[] = [
  { value: "unknown", label: t("format.unknown") },
  { value: "received_label", label: t("format.receivedLabel") },
  { value: "lineage_default", label: t("format.inheritedFromParent") },
  { value: "morphology", label: t("format.morphologyLeavesHabit") },
  { value: "flowers", label: t("format.flowers") },
  { value: "fruit", label: t("format.fruitSeed") },
  { value: "dna", label: t("format.dnaMolecular") },
  { value: "expert", label: t("format.expertReview") },
  { value: "reference_key", label: t("format.referenceBotanicalKey") },
  { value: "other", label: t("format.other") },
];

export const QUALIFIER_OPTIONS: readonly {
  value: IdentificationQualifier;
  label: string;
  shortLabel: string;
}[] = [
  { value: "none", label: t("format.noQualifier"), shortLabel: "" },
  { value: "cf", label: t("format.cfCompareWith"), shortLabel: "cf." },
  { value: "aff", label: t("format.affAffinityTo"), shortLabel: "aff." },
  { value: "sp", label: t("format.spSpeciesUndetermined"), shortLabel: "sp." },
  {
    value: "provisional",
    label: t("format.provisionalTentative"),
    shortLabel: t("format.provisional"),
  },
];

export const VERIFICATION_LEVEL_OPTIONS: readonly {
  value: number;
  label: string;
}[] = [
  { value: 0, label: t("format.n0Unverified") },
  { value: 1, label: t("format.n1CheckedAgainstReferenceNursery") },
  { value: 2, label: t("format.n2VerifiedByComparisonWith") },
  { value: 3, label: t("format.n3VerifiedByTaxonomistOr") },
  { value: 4, label: t("format.n4TypeOrHerbariumVouchered") },
];

export function isProvisionalQualifier(
  qualifier: IdentificationQualifier | null | undefined,
): boolean {
  return Boolean(qualifier && qualifier !== "none");
}

export function formatBasis(basis: IdentificationBasis): string {
  return (
    BASIS_OPTIONS.find((item) => item.value === basis)?.label ??
    basis.replace(/_/g, " ")
  );
}

export function formatQualifier(
  qualifier: IdentificationQualifier | null | undefined,
): string {
  if (!qualifier || qualifier === "none") return t("format.noQualifier");
  return (
    QUALIFIER_OPTIONS.find((item) => item.value === qualifier)?.label ??
    qualifier
  );
}

export function formatQualifierShort(
  qualifier: IdentificationQualifier | null | undefined,
): string {
  if (!qualifier || qualifier === "none") return "";
  return (
    QUALIFIER_OPTIONS.find((item) => item.value === qualifier)?.shortLabel ??
    qualifier
  );
}

export function formatVerificationLevel(
  level: number | null | undefined,
): string {
  if (level === null || level === undefined) return "";
  return (
    VERIFICATION_LEVEL_OPTIONS.find((item) => item.value === level)?.label ??
    t("format.level", { level: String(level) })
  );
}

/**
 * Render a scientific name (with optional cultivar suffix like ` ‘Lisa’`) with
 * a record-level provisional qualifier (`Hoya cf. australis`, `Hoya sp.`, etc.)
 * without mutating BotanicalIdentity itself.
 */
export function formatQualifiedName(
  displayLabel: string | null | undefined,
  qualifier: IdentificationQualifier | null | undefined,
): string {
  const trimmed = (displayLabel ?? "").trim();
  if (!trimmed || !qualifier || qualifier === "none") return trimmed;

  // Separate optional cultivar suffix ` ‘...’` so `cf.` / `aff.` / `sp.` sit on the Latin name.
  const cultivarMatch = /^(.*?)(\s+\u2018.+\u2019)$/.exec(trimmed);
  const scientific = cultivarMatch ? cultivarMatch[1].trim() : trimmed;
  const cultivarSuffix = cultivarMatch ? cultivarMatch[2] : "";

  if (qualifier === "cf" || qualifier === "aff") {
    const marker = `${qualifier}.`;
    const spaceIndex = scientific.indexOf(" ");
    const qualifiedSci =
      spaceIndex > 0
        ? `${scientific.slice(0, spaceIndex)} ${marker} ${scientific.slice(spaceIndex + 1).trim()}`
        : `${marker} ${scientific}`;
    return `${qualifiedSci}${cultivarSuffix}`;
  }
  if (qualifier === "sp") {
    const lower = scientific.toLowerCase();
    const qualifiedSci =
      lower.endsWith(" sp.") || lower.endsWith(" spp.") || lower.endsWith(" sp")
        ? scientific
        : `${scientific} sp.`;
    return `${qualifiedSci}${cultivarSuffix}`;
  }
  return `${trimmed} (provisional)`;
}

const UNDETERMINED_SPECIES_MARKERS = new Set(["sp", "sp.", "spp", "spp."]);

/** One word (`Hoya`), optionally already followed by `sp.` / `spp.`. */
export function isGenusLevelName(scientificName: string): boolean {
  const words = scientificName.trim().split(/\s+/).filter(Boolean);
  const last = words.at(-1)?.toLowerCase();
  if (last !== undefined && UNDETERMINED_SPECIES_MARKERS.has(last)) words.pop();
  return words.length === 1;
}
