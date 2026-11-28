/**
 * MOBILE-005 web isolation: the web/PWA Record sheet and shell never load the native scanner.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { RecordSheet } from "./RecordSheet";

const nativeModuleLoaded = vi.hoisted(() => vi.fn());
vi.mock("../mobile/NativeLabelScan", () => {
  nativeModuleLoaded();
  return {
    NativeScanButton: () => <button type="button">Scan label</button>,
    NativeScanLayer: () => null,
  };
});

let auth: AuthContextValue;
beforeEach(async () => {
  auth = (
    await acquireTestAuth({
      session: { user_id: "u", display_name: null },
      csrfToken: "csrf",
    })
  ).auth;
});
afterEach(() => {
  cleanup();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
});

function mount() {
  render(
    <AuthContext.Provider value={auth}>
      <RecordSheet
        hash="#/dashboard"
        follow={vi.fn()}
        onNavigate={vi.fn()}
        onClose={vi.fn()}
      />
    </AuthContext.Provider>,
  );
}

test("in a browser the Record sheet never imports the native scanner", async () => {
  mount();
  expect(screen.getByRole("heading", { name: "Open a label" })).toBeVisible();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByRole("button", { name: "Scan label" })).toBeNull();
  expect(nativeModuleLoaded).not.toHaveBeenCalled();
});

test("in the Android app the Record sheet offers the native Scan label button", async () => {
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
  };
  mount();
  expect(
    await screen.findByRole("button", { name: "Scan label" }),
  ).toBeVisible();
  expect(nativeModuleLoaded).toHaveBeenCalled();
});
