import { afterEach, expect, test, vi } from "vitest";

import {
  cleanupCapturedPhotoIfNative,
  MAX_IMAGE_UPLOAD_BYTES,
  validateImageFile,
} from "./imageValidation";

afterEach(() => {
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  vi.restoreAllMocks();
});

test("accepts JPEG, PNG, and WebP images up to 25 MiB", () => {
  expect(
    validateImageFile({ name: "leaf.jpg", type: "image/jpeg", size: 1024 }),
  ).toEqual({ ok: true });
  expect(
    validateImageFile({ name: "leaf.png", type: "image/png", size: 2048 }),
  ).toEqual({ ok: true });
  expect(
    validateImageFile({
      name: "leaf.webp",
      type: "image/webp",
      size: MAX_IMAGE_UPLOAD_BYTES,
    }),
  ).toEqual({ ok: true });
  expect(
    validateImageFile({
      name: "JPEG_20261204_120000_123.jpg",
      type: "",
      size: 500,
    }),
  ).toEqual({ ok: true });
});

test("refuses empty, unsupported, and oversized files", () => {
  expect(
    validateImageFile({ name: "empty.jpg", type: "image/jpeg", size: 0 }),
  ).toEqual({ ok: false, reason: "empty" });
  expect(
    validateImageFile({
      name: "photo.heic",
      type: "image/heic",
      size: 1024,
    }),
  ).toEqual({ ok: false, reason: "unsupported_type" });
  expect(
    validateImageFile({ name: "anim.gif", type: "image/gif", size: 1024 }),
  ).toEqual({ ok: false, reason: "unsupported_type" });
  expect(
    validateImageFile({ name: "doc.pdf", type: "application/pdf", size: 1024 }),
  ).toEqual({ ok: false, reason: "unsupported_type" });
  expect(
    validateImageFile({ name: "mystery.heic", type: "", size: 1024 }),
  ).toEqual({ ok: false, reason: "unsupported_type" });
  expect(
    validateImageFile({
      name: "huge.jpg",
      type: "image/jpeg",
      size: MAX_IMAGE_UPLOAD_BYTES + 1,
    }),
  ).toEqual({ ok: false, reason: "too_large" });
});

test("cleanupCapturedPhotoIfNative deletes only Capacitor JPEG_* captures on native", async () => {
  const deleteCapturedTempFile = vi.fn(() => Promise.resolve());
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    Plugins: { IncomingShare: { deleteCapturedTempFile } },
  };

  cleanupCapturedPhotoIfNative({ name: "ordinary-photo.jpg" });
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(deleteCapturedTempFile).not.toHaveBeenCalled();

  cleanupCapturedPhotoIfNative({ name: "JPEG_20261204_180000_42.jpg" });
  await vi.waitFor(() => {
    expect(deleteCapturedTempFile).toHaveBeenCalledWith({
      filename: "JPEG_20261204_180000_42.jpg",
    });
  });
});
