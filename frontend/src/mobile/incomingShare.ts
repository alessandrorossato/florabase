/**
 * MOBILE-006 incoming Android share bridge (Android app only). Loaded lazily from native-only
 * branches so the web/PWA bundle never evaluates it. Uses window.Capacitor.Plugins.IncomingShare
 * directly (zero @capacitor/* packages in frontend/package.json).
 */
import type { components, operations } from "../api/schema";
import { MAX_IMAGE_UPLOAD_BYTES } from "../photos/imageValidation";
import { getCapacitorGlobal } from "./runtime";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";

const t = getT(mobileCatalog);

/**
 * Valid targets for POST /api/v1/collection-records/{target_type}/{target_id}/photos/local
 * derived directly from the generated OpenAPI schema.
 */
export type UploadPhotoTarget =
  operations["uploadCollectionPhoto"]["parameters"]["path"]["target_type"];

/** Photo targets that are also searchable via GET /api/v1/search. */
export type ShareSearchTarget = Extract<
  UploadPhotoTarget,
  components["schemas"]["SearchKind"]
>;

const SHARE_SEARCH_TARGET_MAP: Record<ShareSearchTarget, true> = {
  plant: true,
  plant_group: true,
  seed_lot: true,
  sowing: true,
  harvest: true,
  event: true,
  supplier: true,
};

export const SHARE_SEARCH_TARGETS = Object.keys(
  SHARE_SEARCH_TARGET_MAP,
) as ShareSearchTarget[];

export function isShareSearchTarget(value: string): value is ShareSearchTarget {
  return Object.prototype.hasOwnProperty.call(SHARE_SEARCH_TARGET_MAP, value);
}

export type IncomingShareRejectionCode =
  | "unsupported_uri"
  | "non_image"
  | "unsupported_format"
  | "too_large"
  | "unreadable";

export interface IncomingSharePayload {
  id: string;
  filePath: string;
  previewUrl: string;
  filename: string;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  sizeBytes: number;
}

export type IncomingShareOutcome =
  | { kind: "image"; share: IncomingSharePayload }
  | { kind: "rejected"; code: IncomingShareRejectionCode };

const STAGED_CACHE_PATH_PATTERN =
  /^\/.+\/shared-in\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i;
const ALLOWED_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const REJECTION_CODES = new Set<IncomingShareRejectionCode>([
  "unsupported_uri",
  "non_image",
  "unsupported_format",
  "too_large",
  "unreadable",
]);

function isSafeStagedPath(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.includes("..") || value.includes("://")) return false;
  return STAGED_CACHE_PATH_PATTERN.test(value);
}

function toWebSrc(filePath: string): string {
  const capacitor = getCapacitorGlobal();
  if (typeof capacitor?.convertFileSrc === "function") {
    return capacitor.convertFileSrc(filePath);
  }
  return filePath;
}

export function parsePendingShareResult(
  raw: Record<string, unknown> | null | undefined,
): IncomingShareOutcome | null {
  if (!raw || typeof raw !== "object") return null;

  if (typeof raw.rejected === "string") {
    const code = REJECTION_CODES.has(raw.rejected as IncomingShareRejectionCode)
      ? (raw.rejected as IncomingShareRejectionCode)
      : "unreadable";
    return { kind: "rejected", code };
  }

  if (raw.id === undefined && raw.filePath === undefined) {
    return null;
  }

  const { id, filePath, filename, mimeType, sizeBytes } = raw;
  if (
    typeof id !== "string" ||
    !isSafeStagedPath(filePath) ||
    typeof filename !== "string" ||
    filename.trim() === "" ||
    typeof mimeType !== "string" ||
    !ALLOWED_MIMES.has(mimeType) ||
    typeof sizeBytes !== "number" ||
    !Number.isFinite(sizeBytes) ||
    sizeBytes <= 0 ||
    sizeBytes > MAX_IMAGE_UPLOAD_BYTES
  ) {
    return { kind: "rejected", code: "unreadable" };
  }

  return {
    kind: "image",
    share: {
      id,
      filePath,
      previewUrl: toWebSrc(filePath),
      filename,
      mimeType: mimeType as IncomingSharePayload["mimeType"],
      sizeBytes,
    },
  };
}

export async function consumePendingShare(): Promise<IncomingShareOutcome | null> {
  const capacitor = getCapacitorGlobal();
  const plugin = capacitor?.Plugins?.IncomingShare;
  let raw: Record<string, unknown> | undefined;
  if (plugin) {
    raw = await plugin.consumePendingShare();
  } else if (typeof capacitor?.nativePromise === "function") {
    raw = await capacitor.nativePromise<Record<string, unknown>>(
      "IncomingShare",
      "consumePendingShare",
    );
  } else {
    return null;
  }
  return parsePendingShareResult(raw);
}

export async function clearPendingShare(id?: string): Promise<void> {
  const capacitor = getCapacitorGlobal();
  const plugin = capacitor?.Plugins?.IncomingShare;
  const options = id ? { id } : {};
  if (plugin) {
    await plugin.clearPendingShare(options);
    return;
  }
  if (typeof capacitor?.nativePromise === "function") {
    await capacitor.nativePromise(
      "IncomingShare",
      "clearPendingShare",
      options,
    );
  }
}

export async function deleteCapturedTempFile(filename: string): Promise<void> {
  const capacitor = getCapacitorGlobal();
  const plugin = capacitor?.Plugins?.IncomingShare;
  if (plugin) {
    await plugin.deleteCapturedTempFile({ filename });
    return;
  }
  if (typeof capacitor?.nativePromise === "function") {
    await capacitor.nativePromise("IncomingShare", "deleteCapturedTempFile", {
      filename,
    });
  }
}

export function subscribeIncomingShare(
  onShare: (outcome: IncomingShareOutcome) => void,
): () => void {
  let active = true;
  const pull = () => {
    void consumePendingShare()
      .then((outcome) => {
        if (active && outcome !== null) onShare(outcome);
      })
      .catch(() => undefined);
  };
  pull();
  const capacitor = getCapacitorGlobal();
  const plugin = capacitor?.Plugins?.IncomingShare;
  let handle:
    | { remove: () => Promise<void> }
    | Promise<{ remove: () => Promise<void> }>
    | undefined;
  try {
    handle =
      typeof plugin?.addListener === "function"
        ? plugin.addListener("incomingShare", pull)
        : capacitor?.addListener?.("IncomingShare", "incomingShare", pull);
  } catch {
    handle = undefined;
  }
  return () => {
    active = false;
    void Promise.resolve(handle)
      .then((resolved) => resolved?.remove())
      .catch(() => undefined);
  };
}

export async function loadSharedFile(
  share: IncomingSharePayload,
): Promise<File> {
  const response = await fetch(share.previewUrl);
  if (!response.ok) {
    throw new Error("Could not read staged shared image");
  }
  const blob = await response.blob();
  return new File([blob], share.filename, { type: share.mimeType });
}

export function rejectionMessage(code: IncomingShareRejectionCode): string {
  switch (code) {
    case "unsupported_uri":
      return t("incomingShare.unsupportedUri");
    case "non_image":
      return t("incomingShare.nonImage");
    case "unsupported_format":
      return t("incomingShare.unsupportedFormat");
    case "too_large":
      return t("incomingShare.tooLarge");
    default:
      return t("incomingShare.unreadable");
  }
}
