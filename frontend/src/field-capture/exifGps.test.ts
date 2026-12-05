import { describe, expect, it } from "vitest";
import { readPhotoExifGps } from "./exifGps";

function buildJpegWithExifGps(
  latDeg: number,
  latMin: number,
  latSec: number,
  latRef: "N" | "S",
  lonDeg: number,
  lonMin: number,
  lonSec: number,
  lonRef: "E" | "W",
): File {
  // Minimal big-endian TIFF with IFD0 (1 entry: GPSInfo=0x8825 -> offset 26)
  // GPS IFD at offset 26: 4 entries (4*12 + 2 + 4 = 54 bytes -> values start at offset 80).
  const tiff = new Uint8Array(128);
  const view = new DataView(tiff.buffer);
  // Header: MM, 42, IFD0 at 8
  tiff[0] = 0x4d;
  tiff[1] = 0x4d;
  view.setUint16(2, 42, false);
  view.setUint32(4, 8, false);
  // IFD0 at 8: 1 entry -> GPS IFD at 26
  view.setUint16(8, 1, false);
  view.setUint16(10, 0x8825, false);
  view.setUint16(12, 4, false);
  view.setUint32(14, 1, false);
  view.setUint32(18, 26, false);
  view.setUint32(22, 0, false);

  // GPS IFD at 26: 4 entries
  view.setUint16(26, 4, false);
  // 1: GPSLatitudeRef
  view.setUint16(28, 1, false);
  view.setUint16(30, 2, false);
  view.setUint32(32, 2, false);
  tiff[36] = latRef.charCodeAt(0);
  // 2: GPSLatitude -> offset 80
  view.setUint16(40, 2, false);
  view.setUint16(42, 5, false);
  view.setUint32(44, 3, false);
  view.setUint32(48, 80, false);
  // 3: GPSLongitudeRef
  view.setUint16(52, 3, false);
  view.setUint16(54, 2, false);
  view.setUint32(56, 2, false);
  tiff[60] = lonRef.charCodeAt(0);
  // 4: GPSLongitude -> offset 104
  view.setUint16(64, 4, false);
  view.setUint16(66, 5, false);
  view.setUint32(68, 3, false);
  view.setUint32(72, 104, false);
  view.setUint32(76, 0, false);

  // Lat rationals at 80
  view.setUint32(80, latDeg, false);
  view.setUint32(84, 1, false);
  view.setUint32(88, latMin, false);
  view.setUint32(92, 1, false);
  view.setUint32(96, latSec, false);
  view.setUint32(100, 1, false);

  // Lon rationals at 104
  view.setUint32(104, lonDeg, false);
  view.setUint32(108, 1, false);
  view.setUint32(112, lonMin, false);
  view.setUint32(116, 1, false);
  view.setUint32(120, lonSec, false);
  view.setUint32(124, 1, false);

  const exifPrefix = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
  const segLen = 2 + exifPrefix.length + tiff.length;
  const jpeg = new Uint8Array(2 + 2 + segLen + 2);
  jpeg[0] = 0xff;
  jpeg[1] = 0xd8;
  jpeg[2] = 0xff;
  jpeg[3] = 0xe1;
  jpeg[4] = (segLen >> 8) & 0xff;
  jpeg[5] = segLen & 0xff;
  jpeg.set(exifPrefix, 6);
  jpeg.set(tiff, 6 + exifPrefix.length);
  jpeg[jpeg.length - 2] = 0xff;
  jpeg[jpeg.length - 1] = 0xd9;

  return new File([jpeg], "wild.jpg", { type: "image/jpeg" });
}

describe("readPhotoExifGps", () => {
  it("extracts signed WGS-84 coordinates from JPEG EXIF GPS IFD", async () => {
    const file = buildJpegWithExifGps(45, 30, 0, "N", 7, 15, 0, "E");
    await expect(readPhotoExifGps(file)).resolves.toEqual({
      latitude: "45.500000",
      longitude: "7.250000",
    });

    const southWest = buildJpegWithExifGps(33, 30, 0, "S", 70, 30, 0, "W");
    await expect(readPhotoExifGps(southWest)).resolves.toEqual({
      latitude: "-33.500000",
      longitude: "-70.500000",
    });
  });

  it("returns null for non-JPEG or stripped files", async () => {
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "a.png", {
      type: "image/png",
    });
    await expect(readPhotoExifGps(png)).resolves.toBeNull();

    const plainJpeg = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
      "b.jpg",
      {
        type: "image/jpeg",
      },
    );
    await expect(readPhotoExifGps(plainJpeg)).resolves.toBeNull();
  });
});
