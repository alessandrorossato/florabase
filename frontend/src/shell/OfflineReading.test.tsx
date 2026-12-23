import "fake-indexeddb/auto";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../auth/AuthProvider";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { useAuth } from "../auth/context";
import {
  configureNativeBearerTransport,
  resetAuthTransport,
} from "../auth/transport";
import { resetOfflineCopies } from "../cache/offlineCopies";
import { clearReadCache, writeCached } from "../cache/readCache";
import {
  updateOfflineSessionServerInfo,
  updateOfflineSessionUser,
} from "../field-capture/outbox/db";
import { DirectoryTools } from "../components/DirectoryTools";
import { RecordFrame } from "../components/detail/RecordFrame";
import { LookOnlyContext } from "../components/lookOnly";
import { isOfflineReadablePage } from "./offlinePages";
import { OfflineNotice, OfflineReading } from "./OfflineReading";

const SERVER_URL = "https://garden.example.test";
const captured: {
  real: ProtectedRequestCapability | null;
  page: ProtectedRequestCapability | null;
} = { real: null, page: null };

function Shell({ children }: { children: React.ReactNode }) {
  const { capability, state } = useAuth();
  useEffect(() => {
    captured.real = capability;
  }, [capability]);
  return state.status === "offline" ? children : <p>{state.status}</p>;
}

function Page({ path }: { path: string }) {
  const { capability, state } = useAuth();
  const [text, setText] = useState("");
  useEffect(() => {
    captured.page = capability;
    requestJson<string[]>(path, { capability }).then(
      (body) => {
        setText(body.join());
      },
      (error: unknown) => {
        setText(error instanceof TypeError ? "unreachable" : "other");
      },
    );
  }, [capability, path]);
  return (
    <>
      <p>
        {state.status === "authenticated" && state.session.demo_readonly
          ? "look only"
          : "can change"}
      </p>
      <output>{text}</output>
    </>
  );
}

const show = (path: string) =>
  render(
    <AuthProvider>
      <Shell>
        <OfflineNotice onRetry={() => undefined} />
        <OfflineReading active>
          <Page path={path} />
        </OfflineReading>
      </Shell>
    </AuthProvider>,
  );

beforeEach(async () => {
  await clearReadCache();
  resetOfflineCopies();
  await updateOfflineSessionServerInfo(SERVER_URL, {
    capabilities: ["device-auth", "field-capture"],
    serverVersion: "0.1.0-beta.15",
    apiVersion: 1,
    minClientVersion: "0.1.0-beta.8",
    runtimeConfig: {
      mapOnlineEnabled: false,
      mapTileUrl: "",
      mapAttribution: "",
    },
  });
  await updateOfflineSessionUser(SERVER_URL, {
    user_id: "user-1",
    login_name: "owner",
    display_name: "Owner",
    owner: true,
    demo_readonly: false,
  });
  configureNativeBearerTransport({
    serverUrl: SERVER_URL,
    initialToken: "test-token",
    saveToken: () => Promise.resolve(),
    clearToken: () => Promise.resolve(),
    getDefaultDeviceLabel: () => Promise.resolve("Phone"),
  });
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  resetAuthTransport();
  await clearReadCache();
});

describe("OFFLINE-READ-001 reading without the server", () => {
  it("shows the saved copy read-only while the real session stays locked", async () => {
    await writeCached(`${SERVER_URL}|user-1`, "/api/v1/plants", ["Aloe"]);
    show("/api/v1/plants");
    expect(await screen.findByText("Aloe")).toBeVisible();
    expect(screen.getByText("look only")).toBeVisible();
    expect(screen.getByText(/^Offline copy from/)).toBeVisible();
    expect(captured.real?.isAuthorized()).toBe(false);
    const calls = vi.mocked(globalThis.fetch).mock.calls.length;
    if (!captured.page) throw new Error("no page");
    await expect(
      requestJson("/api/v1/plants", {
        capability: captured.page,
        method: "POST",
        body: "{}",
      }),
    ).rejects.toBeInstanceOf(TypeError);
    expect(globalThis.fetch).toHaveBeenCalledTimes(calls);
  });

  it("says when nothing was saved, and never shows another user's copy", async () => {
    await writeCached(`${SERVER_URL}|user-2`, "/api/v1/plants", ["Not yours"]);
    show("/api/v1/plants");
    await waitFor(() => {
      expect(screen.getByText("unreachable")).toBeVisible();
    });
    expect(screen.getByText(/not saved on this device yet/)).toBeVisible();
  });

  it("opens reading pages only", () => {
    expect(isOfflineReadablePage({ section: "plants" })).toBe(true);
    expect(isOfflineReadablePage({ section: "plants", tab: "edit" })).toBe(
      false,
    );
    expect(isOfflineReadablePage({ section: "plants", action: "create" })).toBe(
      false,
    );
    expect(isOfflineReadablePage({ section: "settings" })).toBe(false);
  });
});

it("leaves out the buttons that cannot work without the server", () => {
  const page = (lookOnly: boolean) => (
    <LookOnlyContext value={lookOnly}>
      <DirectoryTools name="Plants" actions={<button>New plant</button>} />
      <RecordFrame
        kindLabel="Plant"
        title="Monstera"
        onAddPhoto={() => undefined}
        primaryAction={<button>Add journal entry</button>}
        onEdit={() => undefined}
        editLabel="Edit Plant"
        actions={[{ id: "move", label: "Move" }]}
      />
    </LookOnlyContext>
  );
  const { rerender } = render(page(false));
  expect(screen.getAllByRole("button").length).toBeGreaterThanOrEqual(5);
  rerender(page(true));
  expect(screen.queryAllByRole("button")).toEqual([]);
  expect(screen.getByRole("heading", { name: "Monstera" })).toBeVisible();
});
