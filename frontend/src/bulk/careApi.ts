import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { bulkCatalog } from "../i18n/catalogs/bulk";
const t = getT(bulkCatalog);

export type BulkCareRecordReference =
  components["schemas"]["BulkCareRecordReference"];
export type BulkCarePreviewRequest =
  components["schemas"]["BulkCarePreviewRequest"];
export type BulkCarePreviewResponse =
  components["schemas"]["BulkCarePreviewResponse"];
export type BulkCareApplyRequest =
  components["schemas"]["BulkCareApplyRequest"];
export type BulkCareApplyResponse =
  components["schemas"]["BulkCareApplyResponse"];
/** What the server logged, or "waiting" when it is on this device until it can be sent. */
export type CareResult = BulkCareApplyResponse | "waiting";
export type BulkCareUndoResponse =
  components["schemas"]["BulkCareUndoResponse"];
export type BulkCareRow = components["schemas"]["BulkCareRow"];
export type BulkCareKeptEvent = components["schemas"]["BulkCareKeptEvent"];
export type BulkCareKeptReason = BulkCareKeptEvent["reason"];
export type BulkCareEventKind = BulkCarePreviewRequest["kind"];

export const bulkCareKeptReasonLabels: Record<BulkCareKeptReason, string> = {
  edited: t("careApi.editedAfterBatchCreation"),
  has_photos: t("careApi.hasAttachedPhotos"),
  linked_to_schedule: t("careApi.linkedToACompletedScheduled"),
  operation_owned: t("careApi.ownedByAnAuthoritativeOperation"),
  harvest_owned: t("careApi.ownedByAHarvestRecord"),
};

export const bulkCareKinds: readonly {
  id: BulkCareEventKind;
  label: string;
}[] = [
  { id: "watering", label: t("careApi.watering") },
  { id: "feeding", label: t("careApi.feeding") },
  { id: "treatment", label: t("careApi.treatment") },
  { id: "repotting", label: t("careApi.repotting") },
  { id: "pruning", label: t("careApi.pruning") },
  { id: "observation", label: t("careApi.observation") },
  { id: "other", label: t("careApi.other") },
] as const;

export const bulkCareKindLabels: Record<BulkCareEventKind, string> = {
  watering: t("careApi.watering"),
  feeding: t("careApi.feeding"),
  treatment: t("careApi.treatment"),
  repotting: t("careApi.repotting"),
  pruning: t("careApi.pruning"),
  observation: t("careApi.observation"),
  other: t("careApi.other"),
};

export function formatBulkCareSummary(
  preview: BulkCarePreviewResponse,
): string {
  const kindLabel = bulkCareKindLabels[preview.kind];
  const breakdown: string[] = [];
  if (preview.plant_count > 0) {
    breakdown.push(t("careApi.plants", { count: preview.plant_count }));
  }
  if (preview.plant_group_count > 0) {
    breakdown.push(t("careApi.groups", { count: preview.plant_group_count }));
  }
  const detail = breakdown.length ? ` (${breakdown.join(", ")})` : "";
  const locationPart = preview.location_label
    ? ` in ${preview.location_label}${
        preview.sublocation_count > 0
          ? ` and ${t("careApi.subLocations", { count: preview.sublocation_count })}`
          : ""
      }`
    : "";
  return `${kindLabel} on ${t("careApi.records", { count: preview.log_count })}${detail}${locationPart}`;
}

export function previewBulkCare(
  payload: BulkCarePreviewRequest,
  csrfToken: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<BulkCarePreviewResponse> {
  return requestJson<BulkCarePreviewResponse>("/api/v1/bulk/care/preview", {
    capability,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(payload),
    signal,
  });
}

export function applyBulkCare(
  payload: BulkCareApplyRequest,
  csrfToken: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<BulkCareApplyResponse> {
  return requestJson<BulkCareApplyResponse>("/api/v1/bulk/care/apply", {
    capability,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(payload),
    signal,
  });
}

export function undoBulkCare(
  batchId: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<BulkCareUndoResponse> {
  return requestJson<BulkCareUndoResponse>(
    `/api/v1/bulk/care/batches/${batchId}`,
    {
      capability,
      method: "DELETE",
      headers: {
        "X-CSRF-Token": csrfToken,
      },
      signal,
    },
  );
}
