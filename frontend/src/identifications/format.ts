import type { IdentificationBasis, IdentificationQualifier } from "./api";

export const BACKFILLED_DATE_NOTICE =
  "Recorded when the record was created (date of determination unknown)";

export const BASIS_OPTIONS: readonly {
  value: IdentificationBasis;
  label: string;
}[] = [
  { value: "unknown", label: "Unknown" },
  { value: "received_label", label: "Received label" },
  { value: "lineage_default", label: "Inherited from parent" },
  { value: "morphology", label: "Morphology (leaves / habit)" },
  { value: "flowers", label: "Flowers" },
  { value: "fruit", label: "Fruit / seed" },
  { value: "dna", label: "DNA / molecular" },
  { value: "expert", label: "Expert review" },
  { value: "reference_key", label: "Reference / botanical key" },
  { value: "other", label: "Other" },
];

export const QUALIFIER_OPTIONS: readonly {
  value: IdentificationQualifier;
  label: string;
  shortLabel: string;
}[] = [
  { value: "none", label: "No qualifier", shortLabel: "" },
  { value: "cf", label: "cf. — compare with", shortLabel: "cf." },
  { value: "aff", label: "aff. — affinity to", shortLabel: "aff." },
  { value: "sp", label: "sp. — species undetermined", shortLabel: "sp." },
  {
    value: "provisional",
    label: "Provisional / tentative",
    shortLabel: "Provisional",
  },
];

export const VERIFICATION_LEVEL_OPTIONS: readonly {
  value: number;
  label: string;
}[] = [
  { value: 0, label: "0 — Unverified" },
  { value: 1, label: "1 — Checked against reference / nursery list" },
  { value: 2, label: "2 — Verified by comparison with named material" },
  { value: 3, label: "3 — Verified by taxonomist or specialist" },
  { value: 4, label: "4 — Type or herbarium-vouchered material" },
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
  if (!qualifier || qualifier === "none") return "No qualifier";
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
    `Level ${String(level)}`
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
