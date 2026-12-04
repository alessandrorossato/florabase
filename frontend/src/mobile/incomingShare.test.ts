import { afterEach, expect, test, vi } from "vitest";

import {
  consumePendingShare,
  parsePendingShareResult,
  rejectionMessage,
  SHARE_SEARCH_TARGETS,
} from "./incomingShare";

afterEach(() => {
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  vi.restoreAllMocks();
});

const stagedUuid = "0190d2a8-0000-7000-8000-000000000042";
const stagedPath = `/data/user/0/io.github.alessandrorossato.florabase/cache/shared-in/${stagedUuid}.jpg`;

test("parsePendingShareResult accepts only staged cache/shared-in paths and converts via convertFileSrc", () => {
  const convertFileSrc = vi.fn(
    (path: string) => `https://localhost/_capacitor_file_${path}`,
  );
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    convertFileSrc,
  };

  const outcome = parsePendingShareResult({
    id: stagedUuid,
    filePath: stagedPath,
    filename: "garden.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 4096,
  });

  expect(outcome).toEqual({
    kind: "image",
    share: {
      id: stagedUuid,
      filePath: stagedPath,
      previewUrl: `https://localhost/_capacitor_file_${stagedPath}`,
      filename: "garden.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 4096,
    },
  });
  expect(convertFileSrc).toHaveBeenCalledWith(stagedPath);
  expect(JSON.stringify(outcome)).not.toContain("content://");
  expect(JSON.stringify(outcome)).not.toContain("file://");
});

test("parsePendingShareResult refuses arbitrary paths and source URIs", () => {
  for (const badPath of [
    "content://media/external/images/media/42",
    "file:///sdcard/DCIM/Camera/IMG_1.jpg",
    `/data/user/0/pkg/cache/shared-in/../secrets/${stagedUuid}.jpg`,
    "/etc/passwd",
    `/data/user/0/pkg/cache/other/${stagedUuid}.jpg`,
  ]) {
    const outcome = parsePendingShareResult({
      id: stagedUuid,
      filePath: badPath,
      filename: "bad.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 1024,
    });
    expect(outcome).toEqual({ kind: "rejected", code: "unreadable" });
  }
});

test("consumePendingShare returns rejection codes without echoing source URIs", async () => {
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      IncomingShare: {
        consumePendingShare: vi.fn(() =>
          Promise.resolve({ rejected: "unsupported_uri" }),
        ),
        clearPendingShare: vi.fn(() => Promise.resolve()),
        deleteCapturedTempFile: vi.fn(() => Promise.resolve()),
      },
    },
  };

  const outcome = await consumePendingShare();
  expect(outcome).toEqual({ kind: "rejected", code: "unsupported_uri" });
  expect(rejectionMessage("unsupported_uri")).toMatch(/content providers/i);
  expect(rejectionMessage("non_image")).toMatch(/not an image/i);
  expect(rejectionMessage("unsupported_format")).toMatch(
    /JPEG, PNG, and WebP/i,
  );
  expect(rejectionMessage("too_large")).toMatch(/25 MiB/i);
});

test("SHARE_SEARCH_TARGETS lists only photo-uploadable searchable targets", () => {
  expect([...SHARE_SEARCH_TARGETS].sort()).toEqual([
    "event",
    "harvest",
    "plant",
    "plant_group",
    "seed_lot",
    "sowing",
    "supplier",
  ]);
});
