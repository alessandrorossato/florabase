/**
 * MOBILE-006 web isolation: the web/PWA WorkbenchShell never imports the native share sheet.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { WorkbenchShell } from "./WorkbenchShell";

const shareModuleLoaded = vi.hoisted(() => vi.fn());
vi.mock("../mobile/NativeShareSheet", () => {
  shareModuleLoaded();
  return {
    NativeShareLayer: () => <div data-testid="native-share-layer" />,
  };
});

vi.mock("../mobile/NativeLabelScan", () => ({
  NativeScanButton: () => null,
  NativeScanLayer: () => null,
}));

let auth: AuthContextValue;
beforeEach(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response("[]", { headers: { "Content-Type": "application/json" } }),
      ),
    ),
  );
  auth = (
    await acquireTestAuth({
      session: { user_id: "u", display_name: "Ada" },
      csrfToken: "csrf",
    })
  ).auth;
});

afterEach(() => {
  cleanup();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  vi.unstubAllGlobals();
});

function mount() {
  render(
    <AuthContext.Provider value={auth}>
      <WorkbenchShell
        section="dashboard"
        hash="#/dashboard"
        signedInAs="Ada"
        signingOut={false}
        onSignOut={vi.fn()}
        onNavigate={vi.fn()}
      >
        <section aria-label="Workspace content" />
      </WorkbenchShell>
    </AuthContext.Provider>,
  );
}

test("in a browser WorkbenchShell never imports the native share sheet", async () => {
  mount();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByTestId("native-share-layer")).toBeNull();
  expect(shareModuleLoaded).not.toHaveBeenCalled();
});

test("in the Android app WorkbenchShell lazily mounts the native share layer", async () => {
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
  };
  mount();
  expect(await screen.findByTestId("native-share-layer")).toBeInTheDocument();
  expect(shareModuleLoaded).toHaveBeenCalled();
});
