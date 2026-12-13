/**
 * MOBILE-005 web isolation: the web/PWA LabelScanFlow never loads the native scanner.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { LabelScanFlow } from "./LabelScanFlow";

const nativeModuleLoaded = vi.hoisted(() => vi.fn());
vi.mock("../mobile/NativeLabelScan", () => {
  nativeModuleLoaded();
  return {
    NativeScanButton: () => <button type="button">Scan label</button>,
    NativeScanLayer: () => null,
  };
});

afterEach(() => {
  cleanup();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
});

test("in a browser LabelScanFlow never imports the native scanner", async () => {
  render(<LabelScanFlow onOpenRoute={vi.fn()} />);
  expect(screen.getByRole("heading", { name: "Open a label" })).toBeVisible();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByRole("button", { name: "Scan label" })).toBeNull();
  expect(nativeModuleLoaded).not.toHaveBeenCalled();
});

test("in the Android app LabelScanFlow offers the native Scan label button", async () => {
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
  };
  render(<LabelScanFlow onOpenRoute={vi.fn()} />);
  expect(
    await screen.findByRole("button", { name: "Scan label" }),
  ).toBeVisible();
  expect(nativeModuleLoaded).toHaveBeenCalled();
});
