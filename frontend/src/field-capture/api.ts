import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type FieldCaptureRequest = components["schemas"]["FieldCaptureRequest"];
export type FieldCaptureResponse =
  components["schemas"]["FieldCaptureResponse"];
export type FieldCaptureMaterial = FieldCaptureRequest["material"];
export type CuttingMaterialType = NonNullable<
  FieldCaptureRequest["material_type"]
>;
export type LocalPhotoResponse = components["schemas"]["LocalPhotoResponse"];

/**
 * Persisted shape for FIELD-OUTBOX-001 (IndexedDB / Filesystem).
 * Nothing in the capture flow requires a pre-submit round trip.
 */
export interface FieldCaptureOutboxItem {
  idempotencyKey: string;
  createdAt: string;
  payload: FieldCaptureRequest;
  photo?: {
    blob: Blob;
    filename: string;
    mediaType: "image/jpeg" | "image/png" | "image/webp";
  };
  stage: "pending_create" | "pending_photo";
  captureId?: string;
  recordKind?: FieldCaptureMaterial;
  recordId?: string;
}

export function newIdempotencyKey(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.getRandomValues === "function"
  ) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Step 1: Create the field capture atomically.
 * Clients read only the JSON body (including capture_id, record_kind, record_id, replayed)
 * and never rely on Location or Idempotency-Replayed response headers.
 */
export function createFieldCapture(
  payload: FieldCaptureRequest,
  idempotencyKey: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<FieldCaptureResponse> {
  return requestJson<FieldCaptureResponse>("/api/v1/field-captures", {
    capability,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(payload),
  });
}

/** Step 2: Attach the photo idempotently to the created capture (lossless GPS strip). */
export function attachFieldCapturePhoto(
  captureId: string,
  file: File,
  csrfToken: string,
  capability: ProtectedRequestCapability,
  caption?: string,
): Promise<LocalPhotoResponse> {
  const body = new FormData();
  body.set("file", file);
  if (caption?.trim()) body.set("caption", caption.trim());
  return requestJson<LocalPhotoResponse>(
    `/api/v1/field-captures/${encodeURIComponent(captureId)}/photo`,
    {
      capability,
      method: "POST",
      headers: {
        "X-CSRF-Token": csrfToken,
      },
      body,
    },
  );
}

export function fieldCaptureRecordHref(
  result: Pick<FieldCaptureResponse, "record_kind" | "record_id">,
): string {
  switch (result.record_kind) {
    case "seed_lot":
      return `#/seed-lots/${result.record_id}`;
    case "vegetative_lot":
      return `#/cuttings/lots/${result.record_id}`;
    case "plant":
      return `#/plants/${result.record_id}`;
    case "plant_group":
      return `#/plant-groups/${result.record_id}`;
  }
}
