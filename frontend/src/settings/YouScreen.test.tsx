import "fake-indexeddb/auto";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { App } from "../App";
import {
  configureNativeBearerTransport,
  resetAuthTransport,
} from "../auth/transport";
import { resetOfflineCopies } from "../cache/offlineCopies";
import { clearReadCache } from "../cache/readCache";
import {
  updateOfflineSessionServerInfo,
  updateOfflineSessionUser,
} from "../field-capture/outbox/db";
import {
  FieldOutboxContext,
  type OutboxContextValue,
} from "../field-capture/outbox/context";
import type { Connection } from "../shell/useConnectionState";
import { expectHeadingOrder } from "../test/headings";
import { YouScreen } from "./YouScreen";

const native = vi.hoisted(() => vi.fn(() => false));
vi.mock("../mobile/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../mobile/runtime")>()),
  isNativeShell: native,
}));

const connected: Connection = {
  problem: null,
  checking: false,
  onRetry: vi.fn(),
};

function show(
  props: Partial<Parameters<typeof YouScreen>[0]> = {},
  outbox: Partial<OutboxContextValue> = {},
) {
  const onSignOut = vi.fn();
  render(
    <FieldOutboxContext.Provider
      value={
        {
          waitingCount: 0,
          flushing: false,
          pausedForAuth: false,
          ...outbox,
        } as OutboxContextValue
      }
    >
      <YouScreen
        signedInAs="Test Owner"
        demoReadOnly={false}
        signingOut={false}
        signOutDisabled={false}
        onSignOut={onSignOut}
        connection={connected}
        {...props}
      />
    </FieldOutboxContext.Provider>,
  );
  return { onSignOut };
}
const linkTargets = () =>
  screen.getAllByRole("link").map((link) => link.getAttribute("href"));

beforeEach(() => {
  native.mockReturnValue(false);
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  resetAuthTransport();
  resetOfflineCopies();
  await clearReadCache();
  window.history.replaceState(null, "", "#/dashboard");
});

test("the owner sees the connection, the theme, the way to Settings and sign out", async () => {
  const user = userEvent.setup();
  const { onSignOut } = show();
  expect(
    screen.getByRole("heading", { level: 1, name: "You and this app" }),
  ).toBeVisible();
  expectHeadingOrder();
  expect(screen.getByText("Signed in as Test Owner")).toBeVisible();
  expect(screen.getByText("Connected")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(
    within(screen.getByRole("radiogroup", { name: "Appearance" })).getAllByRole(
      "radio",
    ),
  ).toHaveLength(3);
  expect(linkTargets()).toEqual(["#/settings-overview", "#/help"]);
  await user.click(screen.getByRole("radio", { name: "Dark" }));
  expect(document.documentElement).toHaveAttribute("data-appearance", "dark");
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  expect(onSignOut).toHaveBeenCalledOnce();
});

test("signing out disables the You page Sign out button with a busy label", () => {
  show({ signingOut: true });
  expect(screen.getByRole("button", { name: "Signing out…" })).toBeDisabled();
});

test("Reminders is offered in the Android app only", () => {
  native.mockReturnValue(true);
  show();
  expect(screen.getByRole("link", { name: "Reminders" })).toHaveAttribute(
    "href",
    "#/account",
  );
  cleanup();
  show({ demoReadOnly: true });
  expect(screen.queryByRole("link", { name: "Reminders" })).toBeNull();
});

test("a demo visitor gets the theme, All settings and Help", () => {
  show(
    { demoReadOnly: true, signedInAs: "Demo visitor", signOutDisabled: true },
    { waitingCount: 2 },
  );
  expect(screen.getByText("Demo visitor (read-only)")).toBeVisible();
  expect(screen.getByRole("radiogroup", { name: "Appearance" })).toBeVisible();
  expect(linkTargets()).toEqual(["#/settings-overview", "#/help"]);
  expect(screen.queryByText("Connected")).toBeNull();
  expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
});

test("offline explains itself, offers Try again, counts what waits and says why sign out rests", async () => {
  const user = userEvent.setup();
  const onRetry = vi.fn();
  show(
    {
      connection: { problem: "limited", checking: false, onRetry },
      signOutDisabled: true,
    },
    { waitingCount: 3 },
  );
  expect(screen.getByText("Offline")).toBeVisible();
  expect(screen.getByText(/^Offline mode\./)).toBeVisible();
  expect(
    screen.getByRole("link", { name: "3 waiting to send" }),
  ).toHaveAttribute("href", "#/field-capture/outbox");
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(onRetry).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Sign out" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Sign out" }),
  ).toHaveAccessibleDescription("Signing out needs a connection.");
});

test("while it asks again, sends or waits for a sign-in, the page says so", async () => {
  const user = userEvent.setup();
  const onRetry = vi.fn();
  show({ connection: { problem: "server", checking: true, onRetry } });
  await user.click(screen.getByRole("button", { name: "Checking…" }));
  expect(onRetry).not.toHaveBeenCalled();
  cleanup();
  show({}, { waitingCount: 1, flushing: true });
  expect(screen.getByText("Sending")).toBeVisible();
  cleanup();
  show({}, { waitingCount: 1, pausedForAuth: true });
  expect(
    screen.getByText("Sign in again to send waiting captures."),
  ).toBeVisible();
});

const SERVER_URL = "https://garden.example.test";
/** A cold start of the Android app without its server. */
async function openOffline(hash: string) {
  await clearReadCache();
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
    display_name: "Garden Owner",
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
  window.history.replaceState(null, "", hash);
  render(<App />);
}

test("a cold start without the server opens the page for the owner, not as a demo visitor", async () => {
  await openOffline("#/you");
  expect(
    await screen.findByRole("heading", { level: 1, name: "You and this app" }),
  ).toBeVisible();
  const page = within(screen.getByRole("main"));
  expect(page.getByText("Signed in as Garden Owner")).toBeVisible();
  expect(page.getByText("Offline")).toBeVisible();
  expect(page.getByRole("button", { name: "Sign out" })).toBeDisabled();
  expect(screen.queryByText("Not available offline")).toBeNull();
});

test("a cold start without the server opens Explore, so its readable page can be reached", async () => {
  await openOffline("#/explore");
  expect(
    await screen.findByRole("heading", { level: 1, name: "Explore" }),
  ).toBeVisible();
  const page = within(screen.getByRole("main"));
  const item = (name: string) =>
    page.getByRole("heading", { level: 2, name }).closest("li") as HTMLElement;
  expect(item("Botanical identities")).not.toHaveTextContent(
    "Needs connection",
  );
  for (const name of ["Taxonomy", "Media", "Geography"])
    expect(item(name)).toHaveTextContent("Needs connection");
  expect(page.queryByText(/could not be loaded/)).toBeNull();
  // Spending is not kept on this device.
  act(() => {
    window.location.hash = "#/sourcing";
  });
  expect(await screen.findByText("Not available offline")).toBeVisible();
});

test("a server that went away without a network event is noticed when the page opens", async () => {
  let up = true;
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const path = input instanceof Request ? input.url : String(input);
    if (!up) return Promise.reject(new TypeError("unreachable"));
    const body = path.endsWith("/auth/session")
      ? {
          user_id: "user-1",
          login_name: "owner",
          display_name: "Garden Owner",
          owner: true,
          demo_readonly: false,
        }
      : path.endsWith("/auth/csrf")
        ? { csrf_token: "csrf" }
        : path.endsWith("/health")
          ? { status: "ok" }
          : [];
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  window.history.replaceState(null, "", "#/settings-overview");
  render(<App />);
  await screen.findByRole("heading", { level: 1, name: "Settings" });
  up = false;
  act(() => {
    window.location.hash = "#/you";
  });
  await screen.findByRole("heading", { level: 1, name: "You and this app" });
  const main = screen.getByRole("main");
  expect(await within(main).findByText("Offline")).toBeVisible();
  expect(within(main).queryByText("Connected")).toBeNull();
});
