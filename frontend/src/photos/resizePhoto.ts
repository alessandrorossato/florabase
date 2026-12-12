/**
 * PHOTO-RESIZE-001: shrink a chosen photo on the device before it is validated, uploaded or
 * queued offline. The size is a per-device setting (Settings → Media → This device).
 * Re-encoding drops EXIF (and so GPS); with "original" the server-side stripping applies as before.
 */

export const PHOTO_SIZES = ["original", "large", "standard", "small"] as const;
export type PhotoSize = (typeof PHOTO_SIZES)[number];

/** Longest side in pixels for each size. */
export const PHOTO_SIZE_LIMITS: Record<
  Exclude<PhotoSize, "original">,
  number
> = { large: 4096, standard: 2560, small: 1600 };

export const DEFAULT_PHOTO_SIZE: PhotoSize = "standard";
const STORAGE_KEY = "florabase.photoSize";
const JPEG_QUALITY = 0.85;

export function readPhotoSize(): PhotoSize {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return (PHOTO_SIZES as readonly string[]).includes(value ?? "")
      ? (value as PhotoSize)
      : DEFAULT_PHOTO_SIZE;
  } catch {
    return DEFAULT_PHOTO_SIZE;
  }
}

export function writePhotoSize(size: PhotoSize): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, size);
  } catch {
    // Storage unavailable (private mode, quota): the default keeps applying.
  }
}

interface Decoded {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => {
          bitmap.close();
        },
      };
    } catch {
      // Fall through to <img>, which also applies EXIF orientation in current browsers.
    }
  }
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  return {
    source: image,
    width: image.naturalWidth,
    height: image.naturalHeight,
    release: () => {
      URL.revokeObjectURL(url);
    },
  };
}

interface Surface {
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  encode: (type: string, quality?: number) => Promise<Blob | null>;
}

function surface(width: number, height: number): Surface | null {
  if (typeof OffscreenCanvas === "function") {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) return null;
    return {
      context,
      encode: (type, quality) =>
        canvas.convertToBlob({ type, quality }).catch(() => null),
    };
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  return {
    context,
    encode: (type, quality) =>
      new Promise((resolve) => {
        canvas.toBlob(resolve, type, quality);
      }),
  };
}

function hasTransparency(surface: Surface, width: number, height: number) {
  const { data } = surface.context.getImageData(0, 0, width, height);
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] < 255) return true;
  }
  return false;
}

function renamed(name: string, type: string): string {
  // Keep camera temp names (JPEG_*.jpg) so the native temp-file cleanup still matches them.
  if (type === "image/jpeg" && /\.jpe?g$/i.test(name)) return name;
  const base = name.replace(/\.(jpe?g|png|webp)$/i, "");
  return `${base}${type === "image/png" ? ".png" : ".jpg"}`;
}

/**
 * Return the photo scaled so its longest side fits the chosen size, or the original file when it
 * already fits, when the size is "original", or when the browser cannot decode or encode it.
 */
export async function resizePhoto(
  file: File,
  size: PhotoSize = readPhotoSize(),
): Promise<File> {
  if (size === "original") return file;
  const limit = PHOTO_SIZE_LIMITS[size];
  let decoded: Decoded;
  try {
    decoded = await decode(file);
  } catch {
    return file;
  }
  try {
    const longest = Math.max(decoded.width, decoded.height);
    if (longest <= limit) return file;
    const scale = limit / longest;
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const target = surface(width, height);
    if (!target) return file;
    target.context.drawImage(decoded.source, 0, 0, width, height);
    const type =
      file.type === "image/png" && hasTransparency(target, width, height)
        ? "image/png"
        : "image/jpeg";
    const blob = await target.encode(
      type,
      type === "image/jpeg" ? JPEG_QUALITY : undefined,
    );
    if (!blob || blob.size === 0) return file;
    return new File([blob], renamed(file.name, type), {
      type,
      lastModified: file.lastModified,
    });
  } catch {
    // Out of memory or a canvas failure: keep the original silently.
    return file;
  } finally {
    decoded.release();
  }
}
