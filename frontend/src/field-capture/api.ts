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
export type FieldCaptureDraftCreate =
  components["schemas"]["FieldCaptureDraftCreate"];
export type FieldCaptureDraftResponse =
  components["schemas"]["FieldCaptureDraftResponse"];
export type FieldCaptureDraftListResponse =
  components["schemas"]["FieldCaptureDraftListResponse"];
export type FieldCaptureDraftPhotoResponse =
  components["schemas"]["FieldCaptureDraftPhotoResponse"];
export type FieldCaptureDraftCompleteNewRequest =
  components["schemas"]["FieldCaptureDraftCompleteNewRequest"];
export type FieldCaptureDraftAttachRequest =
  components["schemas"]["FieldCaptureDraftAttachRequest"];
export type FieldCaptureDraftAttachResponse =
  components["schemas"]["FieldCaptureDraftAttachResponse"];
export type FieldCaptureDraftAttachTarget =
  FieldCaptureDraftAttachRequest["target_type"];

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
  signal?: AbortSignal,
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
    signal,
  });
}

/** Step 2: Attach the photo idempotently to the created capture (lossless GPS strip). */
export function attachFieldCapturePhoto(
  captureId: string,
  file: File,
  csrfToken: string,
  capability: ProtectedRequestCapability,
  caption?: string,
  signal?: AbortSignal,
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
      signal,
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

/** Save a capture draft (date, optional position, notes) for later completion or attachment. */
export function createFieldCaptureDraft(
  payload: FieldCaptureDraftCreate,
  idempotencyKey: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<FieldCaptureDraftResponse> {
  return requestJson<FieldCaptureDraftResponse>(
    "/api/v1/field-captures/drafts",
    {
      capability,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
      signal,
    },
  );
}

/** Attach a photo to an open draft idempotently (lossless location strip). */
export function uploadFieldCaptureDraftPhoto(
  draftId: string,
  file: File,
  csrfToken: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<FieldCaptureDraftPhotoResponse> {
  const body = new FormData();
  body.set("file", file);
  return requestJson<FieldCaptureDraftPhotoResponse>(
    `/api/v1/field-captures/drafts/${encodeURIComponent(draftId)}/photo`,
    {
      capability,
      method: "POST",
      headers: {
        "X-CSRF-Token": csrfToken,
      },
      body,
      signal,
    },
  );
}

/** List open drafts for the current user (includes thumbnail URLs). */
export function listFieldCaptureDrafts(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<FieldCaptureDraftListResponse> {
  return requestJson<FieldCaptureDraftListResponse>(
    "/api/v1/field-captures/drafts",
    { capability, signal },
  );
}

/** Read a single field capture draft owned by the current user. */
export function getFieldCaptureDraft(
  draftId: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<FieldCaptureDraftResponse> {
  return requestJson<FieldCaptureDraftResponse>(
    `/api/v1/field-captures/drafts/${encodeURIComponent(draftId)}`,
    { capability, signal },
  );
}

/** Complete an open draft as a new material/identity/site/acquisition, moving its photo as primary. */
export function completeFieldCaptureDraftAsNew(
  draftId: string,
  payload: FieldCaptureDraftCompleteNewRequest,
  idempotencyKey: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<FieldCaptureResponse> {
  return requestJson<FieldCaptureResponse>(
    `/api/v1/field-captures/drafts/${encodeURIComponent(draftId)}/complete-new`,
    {
      capability,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
}

/** Attach an open draft's photo to an existing collection record. */
export function attachFieldCaptureDraft(
  draftId: string,
  payload: FieldCaptureDraftAttachRequest,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<FieldCaptureDraftAttachResponse> {
  return requestJson<FieldCaptureDraftAttachResponse>(
    `/api/v1/field-captures/drafts/${encodeURIComponent(draftId)}/attach`,
    {
      capability,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
}

/** Discard an open draft and delete its unreferenced photo. */
export function discardFieldCaptureDraft(
  draftId: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<FieldCaptureDraftResponse> {
  return requestJson<FieldCaptureDraftResponse>(
    `/api/v1/field-captures/drafts/${encodeURIComponent(draftId)}/discard`,
    {
      capability,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
    },
  );
}

export function attachedRecordHref(
  targetType: FieldCaptureDraftAttachTarget,
  targetId: string,
): string {
  switch (targetType) {
    case "seed_lot":
      return `#/seeds/${targetId}`;
    case "sowing":
      return `#/sowings/${targetId}`;
    case "plant":
      return `#/plants/${targetId}`;
    case "plant_group":
      return `#/plant-groups/${targetId}`;
    case "event":
      return `#/events`;
    case "harvest":
      return `#/harvests/${targetId}`;
    case "supplier":
      return `#/suppliers/${targetId}`;
    case "vegetative_lot":
      return `#/cuttings/lots/${targetId}`;
    case "propagation_attempt":
      return `#/cuttings`;
  }
}

const SCAN_UUID_RE =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const RECORD_ROUTE_RE = new RegExp(
  `^#/(seeds|plants|plant-groups)/(${SCAN_UUID_RE})$`,
  "i",
);
const HARVEST_ROUTE_RE = new RegExp(
  `^#/harvests/(${SCAN_UUID_RE})(?:\\?|$)`,
  "i",
);

/** Map a scanned MOBILE-005 label hash route to an allowed attach target, or null. */
export function scannedRouteToDraftAttachTarget(route: string): {
  targetType: FieldCaptureDraftAttachTarget;
  targetId: string;
  label: string;
} | null {
  const plain = RECORD_ROUTE_RE.exec(route);
  if (plain) {
    const [, section, id] = plain;
    if (section === "plants") {
      return { targetType: "plant", targetId: id, label: route };
    }
    if (section === "plant-groups") {
      return { targetType: "plant_group", targetId: id, label: route };
    }
    return { targetType: "seed_lot", targetId: id, label: route };
  }
  const harvest = HARVEST_ROUTE_RE.exec(route);
  if (harvest) {
    return { targetType: "harvest", targetId: harvest[1], label: route };
  }
  return null;
}
