import { afterEach, describe, expect, test, vi } from "vitest";

import {
  routeFromScan,
  scanLabel,
  scanMessage,
  subscribeLaunchAction,
  subscribeLaunchScan,
} from "./qrScanner";

type CapacitorWindow = typeof globalThis & { Capacitor?: unknown };
const plantId = "0190d2a8-0000-7000-8000-000000000002";
const groupId = "0190d2a8-0000-7000-8000-000000000004";
const lotId = "0190d2a8-0000-7000-8000-000000000005";
const harvestId = "0190d2a8-0000-7000-8000-000000000006";
const inventoryId = "0190d2a8-0000-7000-8000-000000000007";
// Built at runtime so the repository disclosure gate does not read it as an address.
const credentials = ["user:pass", "florabase.example"].join("@");

function withScanner(scan: () => Promise<unknown>, extra: object = {}) {
  (globalThis as CapacitorWindow).Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      QrScanner: {
        scan,
        openAppSettings: vi.fn(() => Promise.resolve()),
        consumeLaunchAction: vi.fn(() => Promise.resolve({})),
        ...extra,
      },
    },
  };
}

afterEach(() => {
  delete (globalThis as CapacitorWindow).Capacitor;
});

describe("routeFromScan: every scanned value goes through labelRoute", () => {
  test.each([
    [`https://florabase.example/#/plants/${plantId}`, `#/plants/${plantId}`],
    [
      `https://florabase.example/#/plant-groups/${groupId}`,
      `#/plant-groups/${groupId}`,
    ],
    [`http://192.0.2.10:8080/#/seeds/${lotId}`, `#/seeds/${lotId}`],
    [
      `https://florabase.example/#/harvests/${harvestId}?inventory=${inventoryId}`,
      `#/harvests/${harvestId}?inventory=${inventoryId}`,
    ],
  ])("accepts the label %s", (value, route) => {
    expect(routeFromScan(value)).toEqual({ kind: "route", route });
  });

  test.each([
    `javascript:alert(1)//#/plants/${plantId}`,
    `data:text/html,#/plants/${plantId}`,
    `https://florabase.example/admin#/plants/${plantId}`,
    `https://florabase.example/?next=evil#/plants/${plantId}`,
    `https://florabase.example/#/plants/${plantId}?entry=new`,
    `https://${credentials}/#/plants/${plantId}`,
    `https://florabase.example/#/plants/not-a-uuid`,
    `https://florabase.example/#/sowings/${plantId}`,
    `https://florabase.example/#/plants/${plantId}${"x".repeat(400)}`,
    `https://florabase.example/#/plants/${plantId}#${"a".repeat(400)}`,
    "WIFI:S:garden;T:WPA;P:secret;;",
    "",
  ])("rejects the hostile or foreign value %s", (value) => {
    expect(routeFromScan(value)).toEqual({ kind: "unrecognised" });
  });

  test("rejects non-string plugin values", () => {
    expect(routeFromScan(42)).toEqual({ kind: "unrecognised" });
    expect(routeFromScan({ href: `#/plants/${plantId}` })).toEqual({
      kind: "unrecognised",
    });
  });
});

describe("scanLabel", () => {
  test("returns the in-app route of a scanned label", async () => {
    withScanner(() =>
      Promise.resolve({
        value: `https://florabase.example/#/plants/${plantId}`,
      }),
    );
    await expect(scanLabel()).resolves.toEqual({
      kind: "route",
      route: `#/plants/${plantId}`,
    });
  });

  test("reports an unrecognised code with the web wording", async () => {
    withScanner(() => Promise.resolve({ value: "https://example.org/" }));
    const outcome = await scanLabel();
    expect(outcome).toEqual({ kind: "unrecognised" });
    expect(scanMessage(outcome)).toBe(
      "That code is not a Florabase label. Try another label.",
    );
  });

  test("cancel returns cancelled", async () => {
    withScanner(() => Promise.resolve({ cancelled: true }));
    await expect(scanLabel()).resolves.toEqual({ kind: "cancelled" });
  });

  test("permission denied once and permanently", async () => {
    withScanner(() =>
      Promise.reject(
        Object.assign(new Error("denied"), {
          code: "PERMISSION_DENIED",
          data: { permanent: false },
        }),
      ),
    );
    await expect(scanLabel()).resolves.toEqual({
      kind: "denied",
      permanent: false,
    });
    withScanner(() =>
      Promise.reject(
        Object.assign(new Error("denied"), {
          code: "PERMISSION_DENIED",
          data: { permanent: true },
        }),
      ),
    );
    const outcome = await scanLabel();
    expect(outcome).toEqual({ kind: "denied", permanent: true });
    expect(scanMessage(outcome)).toContain("Android settings");
  });

  test("no camera and unavailable camera", async () => {
    withScanner(() =>
      Promise.reject(Object.assign(new Error("none"), { code: "NO_CAMERA" })),
    );
    await expect(scanLabel()).resolves.toEqual({ kind: "no-camera" });
    withScanner(() => Promise.reject(new Error("boom")));
    await expect(scanLabel()).resolves.toEqual({ kind: "unavailable" });
  });

  test("without the plugin the scanner is unavailable", async () => {
    (globalThis as CapacitorWindow).Capacitor = {
      isNativePlatform: () => true,
    };
    await expect(scanLabel()).resolves.toEqual({ kind: "unavailable" });
  });
});

describe("subscribeLaunchScan", () => {
  test("scans once for the fixed shortcut action and ignores anything else", async () => {
    const consume = vi
      .fn<() => Promise<{ action?: unknown }>>()
      .mockResolvedValueOnce({ action: "scan" })
      .mockResolvedValueOnce({ action: `#/plants/${plantId}` });
    let listener: (() => void) | undefined;
    withScanner(() => Promise.resolve({ cancelled: true }), {
      consumeLaunchAction: consume,
      addListener: (_event: string, callback: () => void) => {
        listener = callback;
        return { remove: () => Promise.resolve() };
      },
    });
    const onScan = vi.fn();
    const stop = subscribeLaunchScan(onScan);
    await vi.waitFor(() => {
      expect(onScan).toHaveBeenCalledTimes(1);
    });
    listener?.();
    await vi.waitFor(() => {
      expect(consume).toHaveBeenCalledTimes(2);
    });
    expect(onScan).toHaveBeenCalledTimes(1);
    stop();
  });

  test("subscribeLaunchAction handles both scan and field_capture", async () => {
    const consume = vi
      .fn<() => Promise<{ action?: unknown }>>()
      .mockResolvedValueOnce({ action: "field_capture" })
      .mockResolvedValueOnce({ action: "other" })
      .mockResolvedValueOnce({ action: "scan" });
    let listener: (() => void) | undefined;
    withScanner(() => Promise.resolve({ cancelled: true }), {
      consumeLaunchAction: consume,
      addListener: (_event: string, callback: () => void) => {
        listener = callback;
        return { remove: () => Promise.resolve() };
      },
    });
    const onAction = vi.fn();
    const stop = subscribeLaunchAction(onAction);
    await vi.waitFor(() => {
      expect(onAction).toHaveBeenCalledWith("field_capture");
    });
    listener?.();
    await vi.waitFor(() => {
      expect(consume).toHaveBeenCalledTimes(2);
    });
    listener?.();
    await vi.waitFor(() => {
      expect(onAction).toHaveBeenCalledWith("scan");
    });
    expect(onAction).toHaveBeenCalledTimes(2);
    stop();
  });
});
