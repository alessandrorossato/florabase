import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { importExportCatalog } from "../i18n/catalogs/importExport";
const t = getT(importExportCatalog);

export const recordTypes = [
  { id: "botanical-identities", label: t("api.botanicalIdentities") },
  { id: "suppliers", label: t("api.suppliers") },
  { id: "locations", label: t("api.locations") },
  { id: "provenance-sites", label: t("api.provenanceSites") },
  { id: "orders", label: t("api.orders") },
  { id: "seed-lots", label: t("api.seedLots") },
  { id: "plants", label: t("api.plants") },
  { id: "plant-groups", label: t("api.plantGroups") },
] as const;

export type RecordType = (typeof recordTypes)[number]["id"];
export type PreviewOutcome =
  | "ready"
  | "already_exists"
  | "needs_choice"
  | "invalid"
  | "unresolved_reference"
  | "ambiguous_reference"
  | "conflict";

export interface PreviewRow {
  row_number: number;
  record: string;
  outcome: PreviewOutcome;
  messages: string[];
  warnings?: string[];
  references: string[];
  normalized: string[];
  hard_blocker: boolean;
  options: DecisionOption[];
}

export interface DecisionOption {
  key: string;
  action:
    "use_existing" | "update_existing" | "create_separate" | "choose_reference";
  candidate_id: string;
  label: string;
  details: string;
  changes: { field: string; before: string; after: string }[];
  token: string;
}

export interface FieldGuideItem {
  field: string;
  meaning: string;
  required: boolean;
  accepted: string;
  example: string;
  notes: string;
}

export interface ImportPreview {
  rows: PreviewRow[];
  ready: number;
  already_exists: number;
  needs_attention: number;
  confirmation_token: string;
}

export interface ImportResult {
  created: number;
  already_exists: number;
  updated: number;
}

export function getFieldGuide(
  kind: RecordType,
  capability: ProtectedRequestCapability,
): Promise<{ fields: FieldGuideItem[] }> {
  return requestJson(`/api/v1/imports/formats/${kind}`, { capability });
}

export function previewImport(
  kind: RecordType,
  file: File,
  capability: ProtectedRequestCapability,
): Promise<ImportPreview> {
  return requestJson(`/api/v1/imports/${kind}/preview`, {
    capability,
    method: "POST",
    headers: { "Content-Type": "text/csv" },
    body: file,
  });
}

function encodeFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error(t("api.couldNotReadCsv")));
        return;
      }
      resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    };
    reader.onerror = () => {
      reject(new Error(t("api.couldNotReadCsv")));
    };
    reader.readAsDataURL(file);
  });
}

export async function applyImport(
  kind: RecordType,
  file: File,
  confirmationToken: string,
  csrfToken: string,
  decisions: Record<string, Record<string, string> | undefined>,
  capability: ProtectedRequestCapability,
): Promise<ImportResult> {
  const csv_base64 = await encodeFile(file);
  return requestJson(`/api/v1/imports/${kind}/apply`, {
    capability,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      "X-Import-Confirmation": confirmationToken,
    },
    body: JSON.stringify({ csv_base64, decisions }),
  });
}
