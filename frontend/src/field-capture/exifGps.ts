/**
 * Minimal zero-dependency JPEG APP1 EXIF GPS parser for best-effort PWA fallback.
 *
 * Reads only GPSLatitudeRef (1), GPSLatitude (2), GPSLongitudeRef (3) and GPSLongitude (4)
 * from the GPS IFD (0x8825) inside the first APP1 Exif segment. Returns null when the file
 * is not a JPEG, has no GPS tags, or the browser stripped EXIF before exposing the File.
 */

export interface ExifCoordinates {
  latitude: string;
  longitude: string;
}

const GPS_IFD_POINTER_TAG = 0x8825;

function readUint16(
  view: DataView,
  offset: number,
  littleEndian: boolean,
): number {
  return view.getUint16(offset, littleEndian);
}

function readUint32(
  view: DataView,
  offset: number,
  littleEndian: boolean,
): number {
  return view.getUint32(offset, littleEndian);
}

function readRational(
  view: DataView,
  offset: number,
  littleEndian: boolean,
): number | null {
  if (offset + 8 > view.byteLength) return null;
  const num = readUint32(view, offset, littleEndian);
  const den = readUint32(view, offset + 4, littleEndian);
  if (den === 0) return null;
  return num / den;
}

function readDms(
  view: DataView,
  tiffStart: number,
  valueOffset: number,
  littleEndian: boolean,
): number | null {
  const base = tiffStart + valueOffset;
  const deg = readRational(view, base, littleEndian);
  const min = readRational(view, base + 8, littleEndian);
  const sec = readRational(view, base + 16, littleEndian);
  if (deg === null || min === null || sec === null) return null;
  return deg + min / 60 + sec / 3600;
}

function parseExifGpsFromBuffer(buffer: ArrayBuffer): ExifCoordinates | null {
  const view = new DataView(buffer);
  if (view.byteLength < 12 || view.getUint16(0, false) !== 0xffd8) {
    return null;
  }

  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) return null;
    while (offset < view.byteLength && view.getUint8(offset) === 0xff) {
      offset += 1;
    }
    if (offset >= view.byteLength) return null;
    const marker = view.getUint8(offset);
    offset += 1;
    if (marker === 0xda || marker === 0xd9) return null;
    if (offset + 2 > view.byteLength) return null;
    const segLen = view.getUint16(offset, false);
    if (segLen < 2 || offset + segLen > view.byteLength) return null;

    if (marker === 0xe1 && segLen >= 16) {
      const isExif =
        view.getUint8(offset + 2) === 0x45 && // E
        view.getUint8(offset + 3) === 0x78 && // x
        view.getUint8(offset + 4) === 0x69 && // i
        view.getUint8(offset + 5) === 0x66 && // f
        view.getUint8(offset + 6) === 0x00 &&
        view.getUint8(offset + 7) === 0x00;

      if (isExif) {
        const tiffStart = offset + 8;
        const endianMark = view.getUint16(tiffStart, false);
        const littleEndian = endianMark === 0x4949;
        if (!littleEndian && endianMark !== 0x4d4d) return null;
        if (readUint16(view, tiffStart + 2, littleEndian) !== 42) return null;
        const ifd0Offset = readUint32(view, tiffStart + 4, littleEndian);
        const ifd0Start = tiffStart + ifd0Offset;
        if (ifd0Start + 2 > view.byteLength) return null;

        const ifd0Count = readUint16(view, ifd0Start, littleEndian);
        let gpsIfdRel: number | null = null;
        for (let i = 0; i < ifd0Count; i += 1) {
          const entry = ifd0Start + 2 + i * 12;
          if (entry + 12 > view.byteLength) break;
          const tag = readUint16(view, entry, littleEndian);
          if (tag === GPS_IFD_POINTER_TAG) {
            gpsIfdRel = readUint32(view, entry + 8, littleEndian);
            break;
          }
        }
        if (gpsIfdRel === null) return null;

        const gpsStart = tiffStart + gpsIfdRel;
        if (gpsStart + 2 > view.byteLength) return null;
        const gpsCount = readUint16(view, gpsStart, littleEndian);

        let latRef: string | null = null;
        let lonRef: string | null = null;
        let latVal: number | null = null;
        let lonVal: number | null = null;

        for (let i = 0; i < gpsCount; i += 1) {
          const entry = gpsStart + 2 + i * 12;
          if (entry + 12 > view.byteLength) break;
          const tag = readUint16(view, entry, littleEndian);
          const type = readUint16(view, entry + 2, littleEndian);
          const count = readUint32(view, entry + 4, littleEndian);

          if (tag === 1 && type === 2 && count >= 1) {
            latRef = String.fromCharCode(
              view.getUint8(entry + 8),
            ).toUpperCase();
          } else if (tag === 3 && type === 2 && count >= 1) {
            lonRef = String.fromCharCode(
              view.getUint8(entry + 8),
            ).toUpperCase();
          } else if (tag === 2 && type === 5 && count === 3) {
            latVal = readDms(
              view,
              tiffStart,
              readUint32(view, entry + 8, littleEndian),
              littleEndian,
            );
          } else if (tag === 4 && type === 5 && count === 3) {
            lonVal = readDms(
              view,
              tiffStart,
              readUint32(view, entry + 8, littleEndian),
              littleEndian,
            );
          }
        }

        if (latVal === null || lonVal === null) return null;
        const signedLat = latRef === "S" ? -latVal : latVal;
        const signedLon = lonRef === "W" ? -lonVal : lonVal;
        if (
          !Number.isFinite(signedLat) ||
          !Number.isFinite(signedLon) ||
          signedLat < -90 ||
          signedLat > 90 ||
          signedLon < -180 ||
          signedLon > 180
        ) {
          return null;
        }
        return {
          latitude: signedLat.toFixed(6),
          longitude: signedLon.toFixed(6),
        };
      }
    }

    offset += segLen;
  }

  return null;
}

/** Read at most the first 256 KiB of a JPEG File to extract EXIF GPS coordinates if present. */
export async function readPhotoExifGps(
  file: File,
): Promise<ExifCoordinates | null> {
  if (file.type && file.type !== "image/jpeg") return null;
  try {
    const slice = file.slice(0, 262_144);
    const buffer =
      typeof slice.arrayBuffer === "function"
        ? await slice.arrayBuffer()
        : await new Response(slice).arrayBuffer();
    return parseExifGpsFromBuffer(buffer);
  } catch {
    return null;
  }
}
