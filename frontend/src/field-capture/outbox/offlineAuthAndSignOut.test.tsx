import "fake-indexeddb/auto";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App";
import { AuthProvider } from "../../auth/AuthProvider";
import { useAuth } from "../../auth/context";
import { NativeApp } from "../../mobile/NativeApp";
import {
  configureNativeBearerTransport,
  resetAuthTransport,
} from "../../auth/transport";
import {
  enqueueOutboxEntry,
  listOutboxEntries,
  loadReadyOfflineSessionMeta,
  OUTBOX_DB_NAME,
  resetOutboxDbConnectionForTests,
  updateOfflineSessionServerInfo,
  updateOfflineSessionUser,
} from "./db";
import type { CaptureOutboxEntry } from "./types";

const SERVER_URL = "https://florabase.example.test";

function makeEntry(
  overrides: Partial<CaptureOutboxEntry> = {},
): CaptureOutboxEntry {
  return {
    id: overrides.id ?? "offline-cap-1",
    serverUrl: overrides.serverUrl ?? SERVER_URL,
    userId: overrides.userId ?? "user-1",
    kind: "capture",
    idempotencyKey: overrides.idempotencyKey ?? "idem-offline-1",
    payload: {
      material: "seed_lot",
      identity: {
        new: {
          scientific_name: "Aloe vera",
          cultivar_name: null,
          common_name: null,
          wfo: null,
        },
      },
      captured_on: { precision: "day", year: 2026, month: 12, day: 6 },
      position: null,
      collector: null,
      collector_number: null,
      material_type: null,
      quantity: null,
      label: null,
      location_id: null,
      notes: null,
    },
    displaySpeciesName: "Aloe vera",
    status: "pending",
    createdAt: "2026-12-06T10:00:00.000Z",
    updatedAt: "2026-12-06T10:00:00.000Z",
    attempts: 0,
    nextAttemptAt: null,
    lastError: null,
    ...overrides,
  };
}

async function seedOfflineMeta(userId = "user-1"): Promise<void> {
  await updateOfflineSessionServerInfo(SERVER_URL, {
    capabilities: ["device-auth", "field-capture", "field-capture-drafts"],
    serverVersion: "0.1.0-beta.13",
    apiVersion: 1,
    minClientVersion: "0.1.0-beta.8",
    runtimeConfig: {
      mapOnlineEnabled: false,
      mapTileUrl: "",
      mapAttribution: "",
    },
  });
  await updateOfflineSessionUser(SERVER_URL, {
    user_id: userId,
    login_name: "owner",
    display_name: "Owner",
    owner: true,
    demo_readonly: false,
  });
}

async function deleteTestDb(): Promise<void> {
  resetOutboxDbConnectionForTests();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(OUTBOX_DB_NAME);
    req.onsuccess = () => {
      resolve();
    };
    req.onerror = () => {
      resolve();
    };
    req.onblocked = () => {
      resolve();
    };
  });
}

function AuthInspector() {
  const { state, capability } = useAuth();
  return (
    <div>
      <span data-testid="auth-status">{state.status}</span>
      <span data-testid="cap-authorized">
        {String(capability.isAuthorized())}
      </span>
      <span data-testid="auth-user">
        {state.status === "authenticated" || state.status === "offline"
          ? state.session.user_id
          : ""}
      </span>
    </div>
  );
}

describe("Android cold-start offline auth & sign-out guards (Ruling #4)", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    resetAuthTransport();
    window.history.replaceState(null, "", "#/dashboard");
    await deleteTestDb();
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    resetAuthTransport();
    await deleteTestDb();
  });

  it("enters offline state ONLY on a network error with locked capability, and leaves offline on live getSession()", async () => {
    await seedOfflineMeta("user-1");
    configureNativeBearerTransport({
      serverUrl: SERVER_URL,
      initialToken: "native-token-1",
      saveToken: () => Promise.resolve(),
      clearToken: () => Promise.resolve(),
      getDefaultDeviceLabel: () => Promise.resolve("Pixel"),
    });

    const addListener = vi.spyOn(window, "addEventListener");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("NetworkError"));

    render(
      <AuthProvider>
        <AuthInspector />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent("offline");
      // The reconnect listener attaches in a passive effect after the offline commit.
      expect(addListener).toHaveBeenCalledWith("online", expect.any(Function));
    });
    // Security invariant: capability.isAuthorized() MUST be false while offline.
    expect(screen.getByTestId("cap-authorized")).toHaveTextContent("false");
    expect(screen.getByTestId("auth-user")).toHaveTextContent("user-1");

    // Reconnecting with a different user switches scope to the new user.
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          user_id: "user-2",
          login_name: "other",
          display_name: "Other",
          owner: true,
          demo_readonly: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    act(() => {
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent(
        "authenticated",
      );
    });
    expect(screen.getByTestId("cap-authorized")).toHaveTextContent("true");
    expect(screen.getByTestId("auth-user")).toHaveTextContent("user-2");
  });

  it("asks the server again by itself while visible, until it answers", async () => {
    await seedOfflineMeta("user-1");
    configureNativeBearerTransport({
      serverUrl: SERVER_URL,
      initialToken: "native-token-1",
      saveToken: () => Promise.resolve(),
      clearToken: () => Promise.resolve(),
      getDefaultDeviceLabel: () => Promise.resolve("Pixel"),
    });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new TypeError("NetworkError"));
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const setTimer = vi.spyOn(window, "setTimeout");
    const nextTry = () => {
      const call = setTimer.mock.calls.findLast(
        ([, delay]) => delay === 30_000,
      );
      setTimer.mockClear();
      act(() => {
        (call?.[0] as () => void)();
      });
    };
    const tryIsPlanned = () =>
      waitFor(() => {
        expect(setTimer).toHaveBeenCalledWith(expect.any(Function), 30_000);
      });

    render(
      <AuthProvider>
        <AuthInspector />
      </AuthProvider>,
    );
    await tryIsPlanned();
    expect(screen.getByTestId("auth-status")).toHaveTextContent("offline");
    fetchMock.mockClear();

    visibility.mockReturnValue("hidden");
    nextTry();
    await tryIsPlanned();
    expect(fetchMock).not.toHaveBeenCalled();

    visibility.mockReturnValue("visible");
    nextTry();
    await tryIsPlanned();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("auth-status")).toHaveTextContent("offline");

    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          user_id: "user-1",
          login_name: "owner",
          display_name: "Owner",
          owner: true,
          demo_readonly: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    nextTry();
    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent(
        "authenticated",
      );
    });
  });

  it("never enters offline state on 401 or 500, and clears cached metadata on 401", async () => {
    await seedOfflineMeta("user-1");
    const clearToken = vi.fn(() => Promise.resolve());
    configureNativeBearerTransport({
      serverUrl: SERVER_URL,
      initialToken: "native-token-1",
      saveToken: () => Promise.resolve(),
      clearToken,
      getDefaultDeviceLabel: () => Promise.resolve("Pixel"),
    });

    // 500 -> recovery-failed (NOT offline)
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("Internal error", { status: 500 }),
    );
    const { unmount } = render(
      <AuthProvider>
        <AuthInspector />
      </AuthProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent(
        "recovery-failed",
      );
    });
    unmount();

    // 401 -> unauthenticated + clears cached metadata + clears bearer token
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("Unauthorized", { status: 401 }),
    );
    render(
      <AuthProvider>
        <AuthInspector />
      </AuthProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId("auth-status")).toHaveTextContent(
        "unauthenticated",
      );
    });
    expect(clearToken).toHaveBeenCalled();
    expect(await loadReadyOfflineSessionMeta(SERVER_URL)).toBeNull();
  });

  it("warns with unsent count on sign-out, keeps user signed in on Cancel, and preserves entries on Confirm", async () => {
    const user = userEvent.setup();
    const webScope = { serverUrl: window.location.origin, userId: "user-1" };
    await enqueueOutboxEntry(
      makeEntry({
        id: "unsent-1",
        serverUrl: webScope.serverUrl,
        userId: webScope.userId,
      }),
    );
    Object.defineProperty(navigator, "onLine", {
      value: false,
      configurable: true,
    });

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes("/api/v1/auth/session")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user_id: "user-1",
              login_name: "owner",
              display_name: "Owner",
              owner: true,
              demo_readonly: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.includes("/api/v1/auth/csrf")) {
        return Promise.resolve(
          new Response(JSON.stringify({ csrf_token: "csrf-1" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.includes("/api/v1/auth/logout")) {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });

    window.history.replaceState(null, "", "#/field-capture/outbox");
    render(<App />);

    // The direct route boots the shell and a lazy workspace, as in App.test.tsx openGeography();
    // then the outbox provider hydrates the waiting entry from IndexedDB.
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(
      await screen.findByText("Aloe vera", undefined, { timeout: 5000 }),
    ).toBeInTheDocument();

    const signOutButton = screen.getByRole("button", {
      name: /sign out/i,
    });
    await user.click(signOutButton);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      /1 unsent field capture saved on this device/i,
    );

    // Cancel keeps the user signed in.
    await user.click(screen.getByRole("button", { name: /cancel/i }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    // Confirm signs out while keeping the unsent entry in IndexedDB. On a phone the button is on
    // "You and this app".
    act(() => {
      window.location.hash = "#/you";
    });
    await screen.findByRole("heading", { level: 1, name: "You and this app" });
    await user.click(
      within(screen.getByRole("main")).getByRole("button", {
        name: /sign out/i,
      }),
    );
    const confirmDialog = await screen.findByRole("dialog");
    const confirmButtons = screen.getAllByRole("button", {
      name: /^sign out$/i,
    });
    await user.click(confirmButtons[confirmButtons.length - 1]);
    await waitFor(() => {
      expect(confirmDialog).not.toBeInTheDocument();
    });

    const stillStored = await listOutboxEntries(webScope);
    expect(stillStored).toHaveLength(1);
    expect(stillStored[0].id).toBe("unsent-1");
  });

  it("keeps waiting captures when the server refuses an app below min_client_version", async () => {
    await enqueueOutboxEntry(makeEntry({ id: "waiting-1" }));
    render(
      <NativeApp
        allowDebugHttp={false}
        urlStore={{
          load: () => Promise.resolve(SERVER_URL),
          save: () => Promise.resolve(),
          clear: () => Promise.resolve(),
        }}
        httpGet={(url) =>
          Promise.resolve({
            status: 200,
            data: url.endsWith("/api/v1/health")
              ? { status: "ok" }
              : {
                  server_version: "0.1.0-beta.20",
                  api_version: 1,
                  min_client_version: "0.1.0-beta.18",
                  capabilities: ["device-auth"],
                },
          })
        }
        appVersion="0.1.0-beta.15"
      />,
    );
    expect(await screen.findByText(/App update required/i)).toBeVisible();
    const waiting = await listOutboxEntries({
      serverUrl: SERVER_URL,
      userId: "user-1",
    });
    expect(waiting.map((entry) => entry.id)).toEqual(["waiting-1"]);
  });
});
