import type { components } from "../api/schema";
import {
  ApiError,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
import { getT } from "../i18n";
import { identificationsCatalog } from "../i18n/catalogs/identifications";
const t = getT(identificationsCatalog);

export type IdentificationBasis = components["schemas"]["IdentificationBasis"];
export type IdentificationQualifier =
  components["schemas"]["IdentificationQualifier"];
export type IdentificationTargetKind =
  components["schemas"]["IdentificationResponse"]["target_kind"];
export type IdentificationCreate =
  components["schemas"]["IdentificationCreate"];
export type IdentificationUpdate =
  components["schemas"]["IdentificationUpdate"];
export type IdentificationResponse =
  components["schemas"]["IdentificationResponse"];
export type IdentificationHistoryResponse =
  components["schemas"]["IdentificationHistoryResponse"];

const KIND_SEGMENTS: Record<IdentificationTargetKind, string> = {
  plant: "plants",
  plant_group: "plant-groups",
  seed_lot: "seed-lots",
  vegetative_lot: "vegetative-lots",
};

function basePath(kind: IdentificationTargetKind, recordId: string): string {
  return `/api/v1/${KIND_SEGMENTS[kind]}/${encodeURIComponent(recordId)}/identifications`;
}

export function listIdentifications(
  kind: IdentificationTargetKind,
  recordId: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<IdentificationHistoryResponse> {
  return requestJson(basePath(kind, recordId), { capability, signal });
}

export function createIdentification(
  kind: IdentificationTargetKind,
  recordId: string,
  payload: IdentificationCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentificationResponse> {
  return requestJson(basePath(kind, recordId), {
    capability,
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function updateIdentification(
  kind: IdentificationTargetKind,
  recordId: string,
  identificationId: string,
  payload: IdentificationUpdate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentificationResponse> {
  return requestJson(
    `${basePath(kind, recordId)}/${encodeURIComponent(identificationId)}`,
    {
      capability,
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
}

export function deleteIdentification(
  kind: IdentificationTargetKind,
  recordId: string,
  identificationId: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(
    `${basePath(kind, recordId)}/${encodeURIComponent(identificationId)}`,
    {
      capability,
      method: "DELETE",
      headers: { "X-CSRF-Token": csrfToken },
    },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function identificationErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (isRecord(error.body)) {
      const detail = error.body.detail;
      if (isRecord(detail) && typeof detail.message === "string") {
        return detail.message;
      }
      if (Array.isArray(detail)) {
        const messages = detail
          .map((item) =>
            isRecord(item) && typeof item.msg === "string" ? item.msg : "",
          )
          .filter(Boolean);
        if (messages.length > 0) return messages.join(" ");
      }
    }
    if (error.status === 404) {
      return t("api.thisRecordOrIdentificationCould");
    }
    if (error.status === 409) {
      return t("api.thisIdentificationChangedOrCannot");
    }
  }
  return t("api.florabaseCouldNotSaveThis");
}
