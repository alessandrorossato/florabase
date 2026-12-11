import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  DEFAULT_PHOTO_SIZE,
  readPhotoSize,
  resizePhoto,
  writePhotoSize,
} from "./resizePhoto";

interface Drawn {
  width: number;
  height: number;
}

let bitmap: { width: number; height: number; close: () => void };
let createImageBitmapMock: ReturnType<typeof vi.fn>;
let canvases: Drawn[];
let alpha: number;

class FakeOffscreenCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {
    canvases.push({ width, height });
  }
  getContext() {
    return {
      drawImage: vi.fn(),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4).fill(alpha),
      }),
    };
  }
  convertToBlob({ type }: { type: string; quality?: number }) {
    return Promise.resolve(new Blob(["encoded"], { type }));
  }
}

function photo(name: string, type: string, bytes = "original-bytes") {
  return new File([bytes], name, { type, lastModified: 42 });
}

beforeEach(() => {
  canvases = [];
  alpha = 255;
  bitmap = { width: 4000, height: 3000, close: vi.fn() };
  createImageBitmapMock = vi.fn(() => Promise.resolve(bitmap));
  vi.stubGlobal("createImageBitmap", createImageBitmapMock);
  vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a large JPEG becomes 2560 px on its longest side by default", async () => {
  const result = await resizePhoto(
    photo("JPEG_20261209_101010_1.jpg", "image/jpeg"),
  );
  expect(canvases).toEqual([{ width: 2560, height: 1920 }]);
  expect(result.type).toBe("image/jpeg");
  expect(result.name).toBe("JPEG_20261209_101010_1.jpg");
  expect(result.lastModified).toBe(42);
  expect(bitmap.close).toHaveBeenCalled();
});

test("EXIF orientation is applied by decoding with imageOrientation from-image", async () => {
  // A portrait photo stored landscape with EXIF orientation 6 decodes as 3000x4000.
  bitmap = { width: 3000, height: 4000, close: vi.fn() };
  await resizePhoto(photo("leaf.jpg", "image/jpeg"), "small");
  expect(createImageBitmapMock).toHaveBeenCalledWith(expect.any(File), {
    imageOrientation: "from-image",
  });
  expect(canvases).toEqual([{ width: 1200, height: 1600 }]);
});

test("a JPEG already within the limit is returned unchanged", async () => {
  bitmap = { width: 1200, height: 900, close: vi.fn() };
  const original = photo("small.jpg", "image/jpeg");
  expect(await resizePhoto(original)).toBe(original);
  expect(canvases).toEqual([]);
});

test("a PNG with transparency stays PNG; an opaque PNG becomes JPEG", async () => {
  alpha = 0;
  const transparent = await resizePhoto(photo("logo.png", "image/png"));
  expect(transparent.type).toBe("image/png");
  expect(transparent.name).toBe("logo.png");

  alpha = 255;
  const opaque = await resizePhoto(photo("scan.png", "image/png"));
  expect(opaque.type).toBe("image/jpeg");
  expect(opaque.name).toBe("scan.jpg");
});

test("a decode failure falls back to the original file", async () => {
  createImageBitmapMock.mockRejectedValue(new Error("unsupported"));
  // jsdom has no HTMLImageElement.decode, so the <img> fallback fails too.
  const original = photo("photo.heic", "image/heic");
  expect(await resizePhoto(original)).toBe(original);
});

test("an encode failure falls back to the original file", async () => {
  vi.spyOn(FakeOffscreenCanvas.prototype, "convertToBlob").mockRejectedValue(
    new Error("out of memory"),
  );
  const original = photo("big.jpg", "image/jpeg");
  expect(await resizePhoto(original)).toBe(original);
});

test("Original returns the input without decoding", async () => {
  const original = photo("big.jpg", "image/jpeg");
  expect(await resizePhoto(original, "original")).toBe(original);
  expect(createImageBitmapMock).not.toHaveBeenCalled();
});

test("the setting defaults to Standard, persists, and survives storage failures", () => {
  expect(readPhotoSize()).toBe(DEFAULT_PHOTO_SIZE);
  expect(DEFAULT_PHOTO_SIZE).toBe("standard");
  writePhotoSize("small");
  expect(readPhotoSize()).toBe("small");
  window.localStorage.setItem("florabase.photoSize", "huge");
  expect(readPhotoSize()).toBe("standard");

  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("denied");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  expect(readPhotoSize()).toBe("standard");
  expect(() => {
    writePhotoSize("large");
  }).not.toThrow();
});
