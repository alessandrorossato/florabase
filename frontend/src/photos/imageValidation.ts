/**
 * Client-side photo format and size validation matching the backend attachment limits
 * (JPEG/PNG/WebP up to 25 MiB, raw bytes preserved so EXIF/GPS policy stays with FIELD-CAPTURE-001).
 */
import { isNativeShell } from "../mobile/runtime";

export const MAX_IMAGE_UPLOAD_BYTES = 25 * 1024 * 1024;
export const SUPPORTED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type SupportedImageMimeType =
  (typeof SUPPORTED_IMAGE_MIME_TYPES)[number];

export type ImageValidationError = "empty" | "unsupported_type" | "too_large";

export type ImageValidationResult =
  { ok: true } | { ok: false; reason: ImageValidationError };

const SUPPORTED_MIME_SET: ReadonlySet<string> = new Set(
  SUPPORTED_IMAGE_MIME_TYPES,
);
const SUPPORTED_EXTENSION_PATTERN = /\.(jpe?g|png|webp)$/i;
const CAPTURE_TEMP_FILENAME_PATTERN = /^JPEG_\d{8}_\d{6}_\d+\.jpg$/;

function normalizeMime(raw: string): string {
  return raw.split(";", 1)[0].trim().toLowerCase();
}

export function validateImageFile(
  file: Pick<File, "type" | "size" | "name">,
): ImageValidationResult {
  if (file.size <= 0) {
    return { ok: false, reason: "empty" };
  }
  if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
    return { ok: false, reason: "too_large" };
  }
  const mime = normalizeMime(file.type);
  if (mime !== "") {
    if (!SUPPORTED_MIME_SET.has(mime)) {
      return { ok: false, reason: "unsupported_type" };
    }
    return { ok: true };
  }
  if (!SUPPORTED_EXTENSION_PATTERN.test(file.name)) {
    return { ok: false, reason: "unsupported_type" };
  }
  return { ok: true };
}

/**
 * Best-effort cleanup of a Capacitor WebView camera capture temp file (JPEG_*.jpg) once
 * upload finishes or is cancelled. No-op on web/PWA; native helper is lazily imported.
 */
export function cleanupCapturedPhotoIfNative(
  file: Pick<File, "name"> | null | undefined,
): void {
  if (!file || !isNativeShell()) return;
  if (!CAPTURE_TEMP_FILENAME_PATTERN.test(file.name)) return;
  void import("../mobile/incomingShare")
    .then((module) => module.deleteCapturedTempFile(file.name))
    .catch(() => undefined);
}
