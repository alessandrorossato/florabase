import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { FieldCaptureDraftsScreen } from "../field-capture/FieldCaptureDraftsScreen";
import { FieldCaptureScreen } from "../field-capture/FieldCaptureScreen";
import { CommandPalette } from "../shell/CommandPalette";
import { RecordSheet } from "../shell/RecordSheet";
import { WorkbenchShell } from "../shell/WorkbenchShell";
import { acquireTestAuth } from "../test/auth";
import {
  applyServerCapabilities,
  hasServerCapability,
  resetServerCapabilities,
  SERVER_CAPABILITIES,
} from "./capabilities";

vi.mock("../mobile/NativeLabelScan", () => ({
  NativeScanButton: () => <button type="button">Scan label</button>,
  NativeScanLayer: () => null,
}));

function setNativePlatform(enabled: boolean): void {
  if (enabled) {
    (globalThis as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
    };
  } else {
    delete (globalThis as { Capacitor?: unknown }).Capacitor;
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

let auth: AuthContextValue;

beforeEach(async () => {
  auth = (
    await acquireTestAuth({
      session: {
        user_id: "01900000-0000-7000-8000-000000000001",
        login_name: "owner",
        display_name: "Owner",
        owner: true,
      },
      csrfToken: "csrf-token",
    })
  ).auth;
  window.history.replaceState(null, "", "/");
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  resetServerCapabilities();
  setNativePlatform(false);
  vi.restoreAllMocks();
});

describe("FIELD-CAPTURE-001 native server-capability gating", () => {
  it('native with only ["device-auth"] hides Field capture entry points and shows update-server screen for #/field-capture and launcher shortcut', async () => {
    const user = userEvent.setup();
    setNativePlatform(true);
    applyServerCapabilities({
      capabilities: ["device-auth"],
      serverVersion: "0.1.0-beta.12",
    });

    expect(hasServerCapability("device-auth")).toBe(true);
    expect(hasServerCapability("field-capture")).toBe(false);
    expect(hasServerCapability("field-capture-drafts")).toBe(false);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => Promise.resolve(jsonResponse({ items: [] })));

    // 1. WorkbenchShell + New menu hides Field capture while keeping other links
    const { unmount: unmountShell } = render(
      <AuthContext.Provider value={auth}>
        <WorkbenchShell
          section="dashboard"
          hash="#/dashboard"
          signedInAs="Owner"
          signingOut={false}
          onSignOut={vi.fn()}
          onNavigate={vi.fn()}
        >
          <p>Dashboard works</p>
        </WorkbenchShell>
      </AuthContext.Provider>,
    );
    expect(screen.getByText("Dashboard works")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "New record" }));
    expect(screen.getByRole("link", { name: "Quick add plant" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Field capture" })).toBeNull();
    unmountShell();

    // 2. RecordSheet hides Field capture while keeping Quick add plant
    const { unmount: unmountRecord } = render(
      <AuthContext.Provider value={auth}>
        <RecordSheet
          hash="#/dashboard"
          follow={vi.fn()}
          onNavigate={vi.fn()}
          onClose={vi.fn()}
        />
      </AuthContext.Provider>,
    );
    expect(screen.getByRole("link", { name: "Quick add plant" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Field capture" })).toBeNull();
    unmountRecord();

    // 3. CommandPalette hides Field capture
    const { unmount: unmountPalette } = render(
      <AuthContext.Provider value={auth}>
        <CommandPalette
          hash="#/dashboard"
          savedViews={[]}
          onNavigate={vi.fn()}
          onClose={vi.fn()}
        />
      </AuthContext.Provider>,
    );
    expect(screen.getByText("Quick add plant")).toBeVisible();
    expect(screen.queryByText("Field capture")).toBeNull();
    unmountPalette();

    // 4. Launcher shortcut (#/field-capture?camera=1) strips camera=1, shows update-server message with Back to home, and makes no API calls
    fetchSpy.mockClear();
    window.history.replaceState(null, "", "#/field-capture?camera=1");
    render(
      <AuthContext.Provider value={auth}>
        <FieldCaptureScreen cameraPrompt />
      </AuthContext.Provider>,
    );
    expect(
      screen.getByText(
        "Your Florabase server (0.1.0-beta.12) does not support Field capture yet. Update the server to use it.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute(
      "href",
      "#/dashboard",
    );
    await waitFor(() => {
      expect(window.location.hash).toBe("#/field-capture");
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('native with ["device-auth", "field-capture"] allows Field capture, hides Save for later & To complete, and gates #/field-capture/drafts', async () => {
    setNativePlatform(true);
    applyServerCapabilities({
      capabilities: ["device-auth", "field-capture"],
      serverVersion: "0.1.0-beta.12",
    });

    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = requestUrl(input);
      requestedUrls.push(url);
      if (url.includes("/api/v1/botanical-identities")) {
        return Promise.resolve(jsonResponse({ items: [], total: 0 }));
      }
      if (url.includes("/api/v1/locations")) {
        return Promise.resolve(jsonResponse([]));
      }
      return Promise.resolve(jsonResponse({ items: [], total: 0 }));
    });

    const { unmount } = render(
      <AuthContext.Provider value={auth}>
        <FieldCaptureScreen />
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByRole("button", { name: "Save field capture" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save for later" })).toBeNull();
    expect(screen.queryByRole("link", { name: /To complete/i })).toBeNull();
    expect(
      requestedUrls.some((url) =>
        url.includes("/api/v1/field-captures/drafts"),
      ),
    ).toBe(false);
    unmount();

    // Direct navigation to #/field-capture/drafts shows the update-server notice
    render(
      <AuthContext.Provider value={auth}>
        <FieldCaptureDraftsScreen />
      </AuthContext.Provider>,
    );
    expect(
      screen.getByText(
        "Your Florabase server (0.1.0-beta.12) does not support saved field captures yet. Update the server to use it.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute(
      "href",
      "#/dashboard",
    );
    expect(
      requestedUrls.some((url) =>
        url.includes("/api/v1/field-captures/drafts"),
      ),
    ).toBe(false);
  });

  it("native with all capabilities keeps Field capture, Save for later, and To complete visible", async () => {
    setNativePlatform(true);
    applyServerCapabilities({
      capabilities: ["device-auth", "field-capture", "field-capture-drafts"],
      serverVersion: "0.1.0-beta.13",
    });

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.includes("/api/v1/field-captures/drafts")) {
        return Promise.resolve(jsonResponse({ items: [], total: 2 }));
      }
      if (url.includes("/api/v1/locations")) {
        return Promise.resolve(jsonResponse([]));
      }
      return Promise.resolve(jsonResponse({ items: [], total: 0 }));
    });

    render(
      <AuthContext.Provider value={auth}>
        <FieldCaptureScreen />
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByRole("button", { name: "Save field capture" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Save for later" }),
    ).toBeVisible();
    expect(
      await screen.findByRole("link", { name: /To complete.*2/i }),
    ).toBeVisible();
  });

  it("web/PWA never gates Field capture and has zero systemInfo dependency on the web path", async () => {
    setNativePlatform(false);
    // Even if the store is somehow populated, web ignores server capability gating.
    applyServerCapabilities({
      capabilities: ["device-auth"],
      serverVersion: "0.1.0-beta.12",
    });

    expect(hasServerCapability("field-capture")).toBe(true);
    expect(hasServerCapability("field-capture-drafts")).toBe(true);

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.includes("/api/v1/locations")) {
        return Promise.resolve(jsonResponse([]));
      }
      return Promise.resolve(jsonResponse({ items: [], total: 0 }));
    });

    render(
      <AuthContext.Provider value={auth}>
        <FieldCaptureScreen />
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByRole("button", { name: "Save field capture" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Save for later" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: /To complete/i })).toBeVisible();

    // Web isolation: capabilities.ts and field-capture/ must never import systemInfo or @capacitor/.
    const capabilitiesSource = readFileSync(
      resolve(__dirname, "./capabilities.ts"),
      "utf-8",
    );
    expect(capabilitiesSource).not.toMatch(/from\s+["'][^"']*systemInfo/);
    expect(capabilitiesSource).not.toMatch(/import\(\s*["'][^"']*systemInfo/);
    expect(capabilitiesSource).not.toMatch(/@capacitor\//);

    for (const file of [
      "../field-capture/FieldCaptureScreen.tsx",
      "../field-capture/FieldCaptureDraftsScreen.tsx",
      "../shell/WorkbenchShell.tsx",
      "../shell/CommandPalette.tsx",
      "../shell/RecordSheet.tsx",
    ]) {
      const source = readFileSync(resolve(__dirname, file), "utf-8");
      expect(source).not.toMatch(/from\s+["'][^"']*systemInfo/);
      expect(source).not.toMatch(/import\(\s*["'][^"']*systemInfo/);
      expect(source).not.toMatch(/@capacitor\//);
    }

    // Shared-list contract: every capability checked by the frontend is in backend/openapi.json.
    const openapiPath = existsSync("/backend/openapi.json")
      ? "/backend/openapi.json"
      : resolve(__dirname, "../../../backend/openapi.json");
    const openapi = JSON.parse(readFileSync(openapiPath, "utf-8")) as {
      components: {
        schemas: {
          SystemInfoResponse: {
            properties: {
              capabilities: { items: { enum: string[] } };
            };
          };
        };
      };
    };
    const advertised =
      openapi.components.schemas.SystemInfoResponse.properties.capabilities
        .items.enum;
    for (const capability of SERVER_CAPABILITIES) {
      expect(advertised).toContain(capability);
    }
  });
});
