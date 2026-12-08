import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { App } from "../App";
import { RecordPresentationProvider } from "../components/RecordPresentationProvider";
import { EvidenceTiles } from "../occurrence-map/EvidenceTiles";
import { PlantScreen } from "../plants/PlantScreen";
import { useProtectedImage } from "../photos/useProtectedImage";
import { openFormSection } from "../test/formSections";
import * as authApiModule from "./api";
import {
  activeCsrfToken,
  AuthRequestLockedError,
  StaleAuthEpochError,
  downloadProtectedFile,
  getProtectedAuthEpoch,
  isProtectedRequestAuthorized,
  isReauthenticationState,
  openProtectedTab,
  requestJson,
  requestProtectedBlob,
  subscribeAuthInvalidation,
  type ProtectedRequestCapability,
} from "./api";
import * as authProviderModule from "./AuthProvider";
import { AuthProvider } from "./AuthProvider";
import * as authContextModule from "./context";
import { useAuth, type AuthContextValue } from "./context";

const identityId = "01900000-0000-7000-8000-000000000101";
const supplierId = "01900000-0000-7000-8000-000000000301";
const locationId = "01900000-0000-7000-8000-000000000401";
const placeId = "01900000-0000-7000-8000-000000000501";
const plantId = "01900000-0000-7000-8000-000000000701";

const identity = {
  id: identityId,
  scientific_name: "Persea americana",
  cultivar_name: null,
  common_name: "Avocado",
  display_label: "Persea americana",
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};

const supplier = {
  id: supplierId,
  name: "Rossi Nursery",
  kind: "nursery",
  website: null,
  email: null,
  phone: null,
  notes: null,
  retired_at: null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};

const location = {
  id: locationId,
  name: "Bench 4",
  parent_id: null,
  display_path: "Greenhouse → Bench 4",
  retired_at: null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};

const place = {
  id: placeId,
  name: "Sicily",
  parent_id: "world",
  display_path: "World → Europe → Italy → Sicily",
  place_kind: "custom",
  place_type: "other_named_area",
  provenance_site_count: 0,
  direct_usage_count: 0,
  source_name: null,
  source_version: null,
  source_code_type: null,
  source_code: null,
  retired_at: null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};

function makePlant(label = "Avocado #1", notes = "Grafted specimen.") {
  return {
    id: plantId,
    botanical_identity_id: identityId,
    botanical_identity: { id: identityId, display_label: "Persea americana" },
    label,
    originating_sowing_id: null,
    originating_sowing: null,
    originating_plant_group_id: null,
    originating_plant_group: null,
    direct_origin_kind: "purchased",
    direct_origin_detail: null,
    supplier_id: supplierId,
    supplier: { id: supplierId, name: supplier.name },
    material_provenance_place_id: placeId,
    material_provenance: { id: placeId, display_path: place.display_path },
    location_id: locationId,
    location: { id: locationId, display_path: location.display_path },
    collection_entry_date: { precision: "year", year: 2025 },
    lifecycle: "active",
    notes,
    created_at: "2026-08-31T10:00:00Z",
    updated_at: "2026-08-31T10:00:00Z",
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function methodOf(init?: RequestInit): string {
  return (init?.method ?? "GET").toUpperCase();
}

function pathOf(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
}

function parseBody(
  init?: RequestInit,
): Record<string, string | null | undefined> {
  return JSON.parse(
    typeof init?.body === "string" ? init.body : "{}",
  ) as Record<string, string | null | undefined>;
}

function mockSyncFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Response,
) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => Promise.resolve(handler(input, init)));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "#/dashboard");
  window.localStorage.clear();
  window.sessionStorage.clear();
});

async function openPlantEditDialog(user: ReturnType<typeof userEvent.setup>) {
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(await screen.findByRole("menuitem", { name: "Edit Plant" }));
}

test("reauthentication preserves EditWorkspace Plant draft, traps Escape/Tab, unlocks focus for same user, and leaves zero storage leakage", async () => {
  let currentPlant = makePlant();
  let currentSession = {
    user_id: "owner-1",
    login_name: "alice",
    display_name: "Alice Owner",
    owner: true,
  };
  let csrfToken = "csrf-epoch-1";
  let expireNextPatch = true;
  let blockProtectedReads = false;
  const protectedRequestsDuringLock: string[] = [];
  const patchCsrfHeaders: string[] = [];

  const fetchSpy = mockSyncFetch((input, init) => {
    const path = pathOf(input);
    const method = methodOf(init);
    if (path.endsWith("/auth/session")) return json(currentSession);
    if (path.endsWith("/auth/csrf")) return json({ csrf_token: csrfToken });
    if (path.endsWith("/health")) return json({ status: "ok" });
    if (path === "/api/v1/auth/login" && method === "POST") {
      const body = parseBody(init);
      if (body.password !== "valid-secret") {
        return json({ detail: "Invalid login name or password." }, 401);
      }
      csrfToken = "csrf-epoch-2";
      blockProtectedReads = false;
      currentSession = {
        user_id: "owner-1",
        login_name: body.login_name ?? "alice",
        display_name: "Alice Owner",
        owner: true,
      };
      return json({ ...currentSession, csrf_token: csrfToken });
    }
    if (blockProtectedReads) {
      protectedRequestsDuringLock.push(`${method} ${path}`);
      return json({ detail: "Should not have been called while locked" }, 500);
    }
    if (path === "/api/v1/plants" && method === "GET")
      return json([currentPlant]);
    if (path === "/api/v1/plant-groups" && method === "GET") return json([]);
    if (path === `/api/v1/plants/${plantId}` && method === "GET")
      return json(currentPlant);
    if (path === `/api/v1/plants/${plantId}` && method === "PUT") {
      const headers = new Headers(init?.headers);
      patchCsrfHeaders.push(headers.get("X-CSRF-Token") ?? "");
      if (expireNextPatch) {
        expireNextPatch = false;
        blockProtectedReads = true;
        return json({ detail: "Authentication required" }, 401);
      }
      const body = parseBody(init);
      currentPlant = makePlant(
        body.label ?? currentPlant.label,
        body.notes ?? "",
      );
      return json(currentPlant);
    }
    if (path.endsWith("/events")) return json([]);
    if (path === "/api/v1/botanical-identities") return json([identity]);
    if (path === "/api/v1/provenance-sites") return json([]);
    if (path === "/api/v1/sowings") return json([]);
    if (path === "/api/v1/suppliers") return json([supplier]);
    if (path === "/api/v1/geographic-places") return json([place]);
    if (path === "/api/v1/locations") return json([location]);
    throw new Error(`Unhandled fetch: ${method} ${path}`);
  });

  window.history.replaceState(null, "", `#/plants/${plantId}`);
  const user = userEvent.setup();
  const { container } = render(<App />);

  await openPlantEditDialog(user);

  const editDialog = await screen.findByRole("dialog", { name: "Edit Plant" });
  const labelInput = within(editDialog).getByLabelText("Label");
  await user.clear(labelInput);
  await user.type(labelInput, "Avocado #1 edited draft");

  await openFormSection(user, "Lifecycle & notes");
  const notesInput = within(editDialog).getByLabelText("Notes");
  await user.clear(notesInput);
  await user.type(notesInput, "Sensitive unsaved graft note.");

  const saveButton = within(editDialog).getByRole("button", {
    name: "Save changes",
  });
  saveButton.focus();
  await user.click(saveButton);

  const reauthHeading = await screen.findByRole("heading", {
    name: "Session expired — sign in again",
  });
  const reauthDialog = reauthHeading.closest("dialog");
  if (!reauthDialog) throw new Error("Expected reauth dialog element");
  expect(
    (document.getElementById("reauth-login-name") as HTMLInputElement).value,
  ).toBe("alice");
  expect(screen.getByRole("alert")).toHaveTextContent(/session expired/i);

  // Retained workspace remains direct child of <main> (CSS main > .application-shell) and is hidden/inert.
  const mainEl = container.querySelector("main");
  const appShell = mainEl?.querySelector(":scope > .application-shell");
  expect(appShell).not.toBeNull();
  expect(appShell).toHaveAttribute("hidden");
  expect(appShell).toHaveAttribute("inert");
  expect(appShell).toHaveAttribute("aria-hidden", "true");

  // No draft or auth tokens leaked to browser storage.
  for (const storage of [window.localStorage, window.sessionStorage]) {
    const dump = JSON.stringify(
      Object.fromEntries(
        Object.keys(storage)
          .filter((key) => key !== "florabase.appearance.v1")
          .map((key) => [key, storage.getItem(key)]),
      ),
    );
    expect(dump).not.toContain("Avocado #1 edited draft");
    expect(dump).not.toContain("Sensitive unsaved graft note");
    expect(dump).not.toContain("csrf-epoch");
    expect(dump).not.toContain("valid-secret");
  }

  // Protected request gate refuses requests synchronously while locked without touching fetch.
  const callsBeforeLockCheck = fetchSpy.mock.calls.length;
  expect(isProtectedRequestAuthorized()).toBe(false);
  expect(fetchSpy.mock.calls.length).toBe(callsBeforeLockCheck);

  // Escape and Tab cannot close #reauth-dialog or underlying EditWorkspace.
  fireEvent.keyDown(reauthDialog, { key: "Escape" });
  const cancelEvent = new Event("cancel", { cancelable: true });
  reauthDialog.dispatchEvent(cancelEvent);
  expect(cancelEvent.defaultPrevented).toBe(true);
  await user.keyboard("{Tab}");
  expect(reauthHeading).toBeInTheDocument();

  // Failed reauthentication keeps draft locked, clears password input, and preserves EditWorkspace.
  const passwordInput = document.getElementById(
    "reauth-password",
  ) as HTMLInputElement;
  await user.type(passwordInput, "wrong-password");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /login name or password was not accepted/i,
  );
  expect(passwordInput.value).toBe("");
  expect(appShell).toHaveAttribute("hidden");

  // Same-user reauthentication unlocks without losing unsaved edits or auto-replaying PUT.
  await user.type(passwordInput, "valid-secret");
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => {
    expect(
      screen.queryByRole("heading", {
        name: "Session expired — sign in again",
      }),
    ).not.toBeInTheDocument();
  });
  expect(protectedRequestsDuringLock).toEqual([]);
  expect(appShell).not.toHaveAttribute("hidden");
  expect(appShell).not.toHaveAttribute("inert");
  expect(appShell).not.toHaveAttribute("aria-hidden");
  // Did NOT auto-replay PUT on login: only the expired epoch-1 PUT happened so far.
  expect(patchCsrfHeaders).toEqual(["csrf-epoch-1"]);

  // Dirty form inputs and EditWorkspace modal survived completely intact!
  const restoredLabel =
    within(editDialog).getByLabelText<HTMLInputElement>("Label");
  const restoredNotes =
    within(editDialog).getByLabelText<HTMLTextAreaElement>("Notes");
  expect(restoredLabel.value).toBe("Avocado #1 edited draft");
  expect(restoredNotes.value).toBe("Sensitive unsaved graft note.");
  expect(document.activeElement).toBe(
    within(editDialog).getByRole("button", { name: "Save changes" }),
  );

  // Manual retry succeeds using the fresh Epoch-2 CSRF token!
  await user.click(
    within(editDialog).getByRole("button", { name: "Save changes" }),
  );
  await waitFor(() => {
    expect(patchCsrfHeaders).toEqual(["csrf-epoch-1", "csrf-epoch-2"]);
  });
  expect(
    await screen.findByRole("heading", { name: /Avocado #1 edited draft/i }),
  ).toBeInTheDocument();
});

test("cross-user login (Scenario H) synchronously destroys prior owner tree with zero transient exposure", async () => {
  const plantsAlice = [makePlant("Alice secret botanical specimen", "Private")];
  const plantsBob = [makePlant("Bob specimen", "Public")];
  let currentUser = "alice";
  let blockProtectedReads = false;

  mockSyncFetch((input, init) => {
    const path = pathOf(input);
    const method = methodOf(init);
    if (path.endsWith("/auth/session"))
      return json({
        user_id: currentUser === "alice" ? "user-alice" : "user-bob",
        login_name: currentUser,
        display_name: currentUser === "alice" ? "Alice" : "Bob",
        owner: currentUser === "alice",
      });
    if (path.endsWith("/auth/csrf"))
      return json({ csrf_token: `csrf-${currentUser}` });
    if (path.endsWith("/health")) return json({ status: "ok" });
    if (path === "/api/v1/auth/login" && method === "POST") {
      currentUser = "bob";
      blockProtectedReads = false;
      return json({
        user_id: "user-bob",
        login_name: "bob",
        display_name: "Bob",
        owner: false,
        csrf_token: "csrf-bob",
      });
    }
    if (blockProtectedReads) return json({ detail: "Locked" }, 500);
    if (path === "/api/v1/plants" && method === "GET")
      return json(currentUser === "alice" ? plantsAlice : plantsBob);
    if (path === "/api/v1/plant-groups" && method === "GET") return json([]);
    if (path === `/api/v1/plants/${plantId}` && method === "GET")
      return json(currentUser === "alice" ? plantsAlice[0] : plantsBob[0]);
    if (path === `/api/v1/plants/${plantId}` && method === "PUT") {
      blockProtectedReads = true;
      return json({ detail: "Expired" }, 401);
    }
    if (path.endsWith("/events")) return json([]);
    if (path === "/api/v1/botanical-identities") return json([identity]);
    if (path === "/api/v1/provenance-sites") return json([]);
    if (path === "/api/v1/sowings") return json([]);
    if (path === "/api/v1/suppliers") return json([supplier]);
    if (path === "/api/v1/geographic-places") return json([place]);
    if (path === "/api/v1/locations") return json([location]);
    throw new Error(`Unhandled fetch: ${method} ${path}`);
  });

  window.history.replaceState(null, "", `#/plants/${plantId}`);
  const user = userEvent.setup();
  const { container } = render(<App />);

  await openPlantEditDialog(user);
  const labelInput = await screen.findByLabelText("Label");
  await user.clear(labelInput);
  await user.type(labelInput, "Alice transient secret draft");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await screen.findByRole("heading", {
    name: "Session expired — sign in again",
  });

  // Observe every DOM mutation once Bob submits credentials to prove zero transient frame of Alice's workspace.
  let observedAliceLeakAfterBobLogin = false;
  const observer = new MutationObserver(() => {
    const visibleShell = container.querySelector(
      ".application-shell:not([hidden])",
    );
    if (visibleShell?.textContent.includes("Alice transient secret draft")) {
      observedAliceLeakAfterBobLogin = true;
    }
  });
  observer.observe(container, {
    childList: true,
    subtree: true,
    attributes: true,
    characterData: true,
  });

  const loginInput = document.getElementById(
    "reauth-login-name",
  ) as HTMLInputElement;
  await user.clear(loginInput);
  await user.type(loginInput, "bob");
  await user.type(
    document.getElementById("reauth-password") as HTMLInputElement,
    "bob-secret",
  );
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => {
    expect(
      screen.queryByRole("heading", {
        name: "Session expired — sign in again",
      }),
    ).not.toBeInTheDocument();
  });
  observer.disconnect();

  expect(observedAliceLeakAfterBobLogin).toBe(false);
  expect(
    screen.queryByDisplayValue("Alice transient secret draft"),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText(/Alice secret botanical specimen/),
  ).not.toBeInTheDocument();
  expect(await screen.findByText(/Signed in as Bob/i)).toBeInTheDocument();
  expect(await screen.findAllByText(/Bob specimen/i)).not.toHaveLength(0);
});

test("explicit Discard unsaved changes and sign out destroys retained tree cleanly", async () => {
  let loggedOut = false;
  mockSyncFetch((input, init) => {
    const path = pathOf(input);
    const method = methodOf(init);
    if (path.endsWith("/auth/session"))
      return loggedOut
        ? json({ detail: "Not signed in" }, 401)
        : json({
            user_id: "owner-1",
            login_name: "alice",
            display_name: "Alice",
            owner: true,
          });
    if (path.endsWith("/auth/csrf")) return json({ csrf_token: "csrf-1" });
    if (path.endsWith("/auth/logout") && method === "POST") {
      loggedOut = true;
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/health")) return json({ status: "ok" });
    if (path === "/api/v1/plants" && method === "GET")
      return json([makePlant()]);
    if (path === "/api/v1/plant-groups" && method === "GET") return json([]);
    if (path === `/api/v1/plants/${plantId}` && method === "GET")
      return json(makePlant());
    if (path === `/api/v1/plants/${plantId}` && method === "PUT")
      return json({ detail: "Expired" }, 401);
    if (path.endsWith("/events")) return json([]);
    if (path === "/api/v1/botanical-identities") return json([identity]);
    if (path === "/api/v1/provenance-sites") return json([]);
    if (path === "/api/v1/sowings") return json([]);
    if (path === "/api/v1/suppliers") return json([supplier]);
    if (path === "/api/v1/geographic-places") return json([place]);
    if (path === "/api/v1/locations") return json([location]);
    throw new Error(`Unhandled fetch: ${method} ${path}`);
  });

  window.history.replaceState(null, "", `#/plants/${plantId}`);
  const user = userEvent.setup();
  render(<App />);

  await openPlantEditDialog(user);
  const labelInput = await screen.findByLabelText("Label");
  await user.clear(labelInput);
  await user.type(labelInput, "Draft to discard");
  await user.click(screen.getByRole("button", { name: "Save changes" }));

  await screen.findByRole("heading", {
    name: "Session expired — sign in again",
  });
  await user.click(
    screen.getByRole("button", {
      name: "Discard unsaved changes and sign out",
    }),
  );

  // Cold Sign-in form replaces the retained tree cleanly.
  expect(
    await screen.findByText(/Sign in with the local owner account/i),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  expect(
    screen.queryByDisplayValue("Draft to discard"),
  ).not.toBeInTheDocument();
  expect(document.querySelector(".application-shell")).toBeNull();
});

test("backend outage (Scenario F: 503 then network recovery) keeps session authenticated, retains draft, and saves on manual retry", async () => {
  let failMode: "503" | "network" | "none" = "503";
  let putCount = 0;
  let currentPlant = makePlant();

  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path = pathOf(input);
    const method = methodOf(init);
    if (path.endsWith("/auth/session"))
      return Promise.resolve(
        json({
          user_id: "owner-1",
          login_name: "alice",
          display_name: "Alice",
          owner: true,
        }),
      );
    if (path.endsWith("/auth/csrf"))
      return Promise.resolve(json({ csrf_token: "csrf-1" }));
    if (path.endsWith("/health"))
      return Promise.resolve(json({ status: "ok" }));
    if (path === "/api/v1/plants" && method === "GET")
      return Promise.resolve(json([currentPlant]));
    if (path === "/api/v1/plant-groups" && method === "GET")
      return Promise.resolve(json([]));
    if (path === `/api/v1/plants/${plantId}` && method === "GET")
      return Promise.resolve(json(currentPlant));
    if (path === `/api/v1/plants/${plantId}` && method === "PUT") {
      putCount++;
      if (failMode === "503")
        return Promise.resolve(json({ detail: "Unavailable" }, 503));
      if (failMode === "network")
        return Promise.reject(new TypeError("Failed to fetch"));
      const body = parseBody(init);
      currentPlant = makePlant(body.label ?? currentPlant.label);
      return Promise.resolve(json(currentPlant));
    }
    if (path.endsWith("/events")) return Promise.resolve(json([]));
    if (path === "/api/v1/botanical-identities")
      return Promise.resolve(json([identity]));
    if (path === "/api/v1/provenance-sites") return Promise.resolve(json([]));
    if (path === "/api/v1/sowings") return Promise.resolve(json([]));
    if (path === "/api/v1/suppliers") return Promise.resolve(json([supplier]));
    if (path === "/api/v1/geographic-places")
      return Promise.resolve(json([place]));
    if (path === "/api/v1/locations") return Promise.resolve(json([location]));
    throw new Error(`Unhandled fetch: ${method} ${path}`);
  });

  window.history.replaceState(null, "", `#/plants/${plantId}`);
  const user = userEvent.setup();
  render(<App />);
  await openPlantEditDialog(user);
  const labelInput = await screen.findByLabelText("Label");
  await user.clear(labelInput);
  await user.type(labelInput, "Avocado after outage");

  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not save|check the connection/i,
  );
  expect(
    screen.queryByRole("heading", { name: "Session expired — sign in again" }),
  ).not.toBeInTheDocument();

  failMode = "network";
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    /could not save|check the connection/i,
  );

  failMode = "none";
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(
    await screen.findByRole("heading", { name: /Avocado after outage/i }),
  ).toBeInTheDocument();
  expect(putCount).toBe(3);
});

test("Scenarios A & B: requestJson fences stale Epoch-1 200 responses and delayed Epoch-1 401 errors after Epoch-2 login", async () => {
  const epoch1Response = deferred<Response>();
  const epoch1Delayed401 = deferred<Response>();
  const epoch1BodyJson = deferred<unknown>();

  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.endsWith("/api/v1/auth/session")) {
        return Promise.resolve(
          json({
            user_id: "owner-1",
            login_name: "owner-1",
            display_name: "Owner 1",
            owner: true,
          }),
        );
      }
      if (
        url.endsWith("/api/v1/auth/csrf") ||
        url.endsWith("/api/v1/auth/login")
      ) {
        return Promise.resolve(json({ csrf_token: "csrf-owner-1" }));
      }
      if (url.endsWith("/api/v1/plants")) return epoch1Response.promise;
      if (url.endsWith("/api/v1/sowings")) return epoch1Delayed401.promise;
      if (url.endsWith("/api/v1/orders")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ "Content-Type": "application/json" }),
          json: () => epoch1BodyJson.promise,
        } as unknown as Response);
      }
      return Promise.resolve(json({}));
    });

  const authRef: { current: AuthContextValue | null } = { current: null };
  function Probe() {
    authRef.current = useAuth();
    return null;
  }
  const view = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => {
    expect(authRef.current?.state.status).toBe("authenticated");
  });
  const epoch1Capability = authRef.current?.capability;
  if (!epoch1Capability) throw new Error("Expected Epoch-1 capability");
  const initialEpoch = getProtectedAuthEpoch();

  const p200 = requestJson("/api/v1/plants", {
    capability: epoch1Capability,
  }).catch((error: unknown) => error);
  const p401 = requestJson("/api/v1/sowings", {
    capability: epoch1Capability,
  }).catch((error: unknown) => error);
  const pBody = requestJson("/api/v1/orders", {
    capability: epoch1Capability,
  }).catch((error: unknown) => error);

  // Locking gate refuses same-owner capability synchronously without touching fetch.
  act(() => {
    authRef.current?.sessionExpired();
  });
  expect(isProtectedRequestAuthorized()).toBe(false);
  const callsBeforeLockedCheck = fetchMock.mock.calls.length;
  await expect(
    requestJson("/api/v1/plants", { capability: epoch1Capability }),
  ).rejects.toBeInstanceOf(AuthRequestLockedError);
  expect(fetchMock.mock.calls.length).toBe(callsBeforeLockedCheck);

  await act(async () => {
    await authRef.current?.reauthenticate?.({
      login_name: "owner-1",
      password: "pw",
    });
  });
  const nextEpoch = getProtectedAuthEpoch();
  expect(nextEpoch).toBeGreaterThan(initialEpoch);
  expect(authRef.current?.state.status).toBe("authenticated");

  epoch1Response.resolve(json([{ id: "stale" }]));
  epoch1Delayed401.resolve(json({ detail: "Expired" }, 401));
  epoch1BodyJson.resolve([{ id: "stale-body" }]);

  expect(await p200).toBeInstanceOf(StaleAuthEpochError);
  expect(await p401).toBeInstanceOf(StaleAuthEpochError);
  expect(await pBody).toBeInstanceOf(StaleAuthEpochError);
  expect(authRef.current?.state.status).toBe("authenticated");
  expect(getProtectedAuthEpoch()).toBe(nextEpoch);

  view.unmount();
});

test("Scenario C: concurrent cookie-changing auth operations serialize without interleaving", async () => {
  const events: string[] = [];
  const loginGate = deferred<Response>();
  const logoutGate = deferred<Response>();

  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = pathOf(input);
    const method = methodOf(init);
    events.push(`start:${method}:${path}`);
    if (path.endsWith("/auth/session")) {
      events.push("end:GET:/auth/session");
      return json({
        user_id: "owner-1",
        login_name: "alice",
        display_name: "Alice",
        owner: true,
      });
    }
    if (path.endsWith("/auth/csrf")) {
      events.push("end:GET:/auth/csrf");
      return json({ csrf_token: "csrf-1" });
    }
    if (path.endsWith("/auth/logout")) {
      const resp = await logoutGate.promise;
      events.push("end:POST:/auth/logout");
      return resp;
    }
    if (path.endsWith("/auth/login")) {
      const resp = await loginGate.promise;
      events.push("end:POST:/auth/login");
      return resp;
    }
    throw new Error(`Unexpected fetch: ${method} ${path}`);
  });

  let api!: ReturnType<typeof useAuth>;
  function Harness() {
    api = useAuth();
    return <div>{api.state.status}</div>;
  }

  render(
    <AuthProvider>
      <Harness />
    </AuthProvider>,
  );

  await waitFor(() => {
    expect(api.state.status).toBe("authenticated");
  });

  events.length = 0;
  let logoutPromise!: Promise<void>;
  let loginPromise!: Promise<void>;
  act(() => {
    logoutPromise = api.logOut();
    loginPromise = api.logIn({ login_name: "alice", password: "secret" });
  });

  await waitFor(() => {
    expect(events).toContain("start:POST:/api/v1/auth/logout");
  });
  // Login must NOT start while logout cookie op is still in flight.
  expect(events).not.toContain("start:POST:/api/v1/auth/login");

  logoutGate.resolve(new Response(null, { status: 204 }));
  await waitFor(() => {
    expect(events).toContain("start:POST:/api/v1/auth/login");
  });
  expect(events.indexOf("end:POST:/auth/logout")).toBeLessThan(
    events.indexOf("start:POST:/api/v1/auth/login"),
  );

  loginGate.resolve(
    json({
      user_id: "owner-1",
      login_name: "alice",
      display_name: "Alice",
      owner: true,
      csrf_token: "csrf-2",
    }),
  );
  await Promise.all([logoutPromise, loginPromise]);
});

test("Scenario G: EvidenceTiles aborts in-flight tile requests and cancels pending retry timers on auth lock", async () => {
  vi.useFakeTimers();
  const signals: AbortSignal[] = [];
  let fetchCount = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    if (url.endsWith("/api/v1/auth/session")) {
      return Promise.resolve(
        json({
          user_id: "owner-1",
          login_name: "owner-1",
          display_name: "Owner 1",
          owner: true,
        }),
      );
    }
    if (url.endsWith("/api/v1/auth/csrf")) {
      return Promise.resolve(json({ csrf_token: "csrf-owner-1" }));
    }
    fetchCount++;
    if (init?.signal) signals.push(init.signal);
    if (fetchCount === 1) {
      return Promise.resolve(new Response(null, { status: 503 }));
    }
    return new Promise<Response>(() => {
      // Keep second tile request pending until aborted.
    });
  });

  const authRef: { current: AuthContextValue | null } = { current: null };
  function Probe() {
    authRef.current = useAuth();
    return null;
  }
  const view = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  for (let i = 0; i < 8; i += 1) {
    if (authRef.current?.state.status === "authenticated") break;
    await act(async () => {
      await Promise.resolve();
    });
  }
  const capability = authRef.current?.capability;
  if (!capability) throw new Error("Expected authenticated capability");

  const report = vi.fn();
  const tiles = new EvidenceTiles(
    (coords) =>
      `/api/v1/tiles/${String(coords.z)}/${String(coords.x)}/${String(coords.y)}.png`,
    report,
    capability,
  );
  const done1 = vi.fn();
  const done2 = vi.fn();

  tiles.createTile({ x: 0, y: 0, z: 1 } as never, done1);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  // Tile 1 received 503 and scheduled a 500ms retry timer.
  expect(fetchCount).toBe(1);

  tiles.createTile({ x: 1, y: 0, z: 1 } as never, done2);
  await act(async () => {
    await Promise.resolve();
  });
  expect(fetchCount).toBe(2);
  expect(signals[1]?.aborted).toBe(false);

  // Locking auth gate aborts in-flight tile requests and clears retry timers.
  act(() => {
    authRef.current?.sessionExpired();
  });
  expect(signals[1]?.aborted).toBe(true);

  act(() => {
    vi.advanceTimersByTime(5000);
  });
  // Retry timer must NOT fire after lock.
  expect(fetchCount).toBe(2);

  // Creating a tile while locked fails fast with zero network traffic.
  const done3 = vi.fn();
  tiles.createTile({ x: 2, y: 0, z: 1 } as never, done3);
  expect(fetchCount).toBe(2);
  expect(done3).toHaveBeenCalledTimes(1);

  tiles.cancel();
  view.unmount();
});

test("domain editors beyond PlantScreen (BotanicalIdentityScreen) retain unsaved draft across 401 recovery", async () => {
  let expireFirstPut = true;
  let savedCommon = "Avocado";
  mockSyncFetch((input, init) => {
    const path = pathOf(input);
    const method = methodOf(init);
    if (path.endsWith("/auth/session"))
      return json({
        user_id: "owner-1",
        login_name: "alice",
        display_name: "Alice",
        owner: true,
      });
    if (path.endsWith("/auth/csrf")) return json({ csrf_token: "csrf-bio" });
    if (path.endsWith("/health")) return json({ status: "ok" });
    if (path === "/api/v1/auth/login" && method === "POST")
      return json({
        user_id: "owner-1",
        login_name: "alice",
        display_name: "Alice",
        owner: true,
        csrf_token: "csrf-bio-2",
      });
    if (path === "/api/v1/botanical-identities" && method === "GET")
      return json([{ ...identity, common_name: savedCommon }]);
    if (path === `/api/v1/botanical-identities/${identityId}`) {
      if (method === "GET")
        return json({
          botanical_identity: { ...identity, common_name: savedCommon },
          ...identity,
          common_name: savedCommon,
          seed_lots: [],
          sowings: [],
          plants: [],
          plant_groups: [],
          harvests: [],
          vegetative_lots: [],
          propagation_attempts: [],
        });
      if (method === "PUT") {
        if (expireFirstPut) {
          expireFirstPut = false;
          return json({ detail: "Expired" }, 401);
        }
        const body = parseBody(init);
        savedCommon = body.common_name ?? "";
        return json({ ...identity, common_name: savedCommon });
      }
    }
    if (path.endsWith("/native-ranges") || path.endsWith("/events"))
      return json([]);
    if (path.endsWith("/cover-image") || path.endsWith("/external-taxon-link"))
      return json(null);
    if (path.includes("/profile"))
      return json({
        description: null,
        synonyms: [],
        native_ranges: [],
        native_range_status: "none",
      });
    if (path.endsWith("/occurrence-evidence")) return json({ summary: null });
    if (path.includes("/synonyms")) return json({ items: [], total: 0 });
    if (path.startsWith("/api/v1/botanical-identities/"))
      return json({
        botanical_identity: { ...identity, common_name: savedCommon },
        seed_lots: [],
        sowings: [],
        plants: [],
        plant_groups: [],
        harvests: [],
        events: [],
      });
    if (path === "/api/v1/plants") return json([]);
    if (path === "/api/v1/plant-groups") return json([]);
    if (path === "/api/v1/seed-lots") return json([]);
    if (path === "/api/v1/sowings") return json([]);
    if (path === "/api/v1/cuttings" || path.startsWith("/api/v1/vegetative"))
      return json([]);
    if (path.startsWith("/api/v1/propagation")) return json([]);
    if (path === "/api/v1/provenance-sites") return json([]);
    if (path === "/api/v1/botanical-profiles") return json(null);
    return json([]);
  });

  window.history.replaceState(null, "", `#/identities/${identityId}`);
  const user = userEvent.setup();
  render(<App />);
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(
    screen.getByRole("menuitem", { name: "Edit botanical identity" }),
  );
  const commonInput = await screen.findByLabelText("Common name");
  await user.clear(commonInput);
  await user.type(commonInput, "Hass avocado draft");
  await user.click(screen.getByRole("button", { name: /^Save/i }));

  await screen.findByRole("heading", {
    name: "Session expired — sign in again",
  });
  await user.type(
    document.getElementById("reauth-password") as HTMLInputElement,
    "secret",
  );
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => {
    expect(
      screen.queryByRole("heading", {
        name: "Session expired — sign in again",
      }),
    ).not.toBeInTheDocument();
  });
  expect(screen.getByLabelText("Common name")).toHaveValue(
    "Hass avocado draft",
  );
});

test("tile-only HTTP 401 without JSON 401 triggers reauth dialog, preserves active dirty editor, and supports same-user save and cross-user reset", async () => {
  let currentPlant = makePlant();
  let currentUser: "alice" | "bob" = "alice";
  let csrfToken = "csrf-tile-1";
  let tileUnauthorized = false;
  const putCsrfHeaders: string[] = [];

  mockSyncFetch((input, init) => {
    const path = pathOf(input);
    const method = methodOf(init);
    if (path.endsWith("/auth/session"))
      return json({
        user_id: currentUser === "alice" ? "user-alice" : "user-bob",
        login_name: currentUser,
        display_name: currentUser === "alice" ? "Alice" : "Bob",
        owner: true,
      });
    if (path.endsWith("/auth/csrf")) return json({ csrf_token: csrfToken });
    if (path.endsWith("/health")) return json({ status: "ok" });
    if (path === "/api/v1/auth/login" && method === "POST") {
      const body = parseBody(init);
      currentUser = body.login_name === "bob" ? "bob" : "alice";
      csrfToken = currentUser === "bob" ? "csrf-bob" : "csrf-tile-2";
      tileUnauthorized = false;
      return json({
        user_id: currentUser === "alice" ? "user-alice" : "user-bob",
        login_name: currentUser,
        display_name: currentUser === "alice" ? "Alice" : "Bob",
        owner: true,
        csrf_token: csrfToken,
      });
    }
    if (path.includes("/occurrence-evidence/tiles/")) {
      if (tileUnauthorized) {
        return new Response(null, { status: 401 });
      }
      return new Response(null, { status: 204 });
    }
    if (path === "/api/v1/plants" && method === "GET")
      return json([currentPlant]);
    if (path === "/api/v1/plant-groups" && method === "GET") return json([]);
    if (path === `/api/v1/plants/${plantId}` && method === "GET")
      return json(currentPlant);
    if (path === `/api/v1/plants/${plantId}` && method === "PUT") {
      const headers = new Headers(init?.headers);
      putCsrfHeaders.push(headers.get("X-CSRF-Token") ?? "");
      const body = parseBody(init);
      currentPlant = makePlant(body.label ?? currentPlant.label);
      return json(currentPlant);
    }
    if (path.endsWith("/events")) return json([]);
    if (path === "/api/v1/botanical-identities") return json([identity]);
    if (path === "/api/v1/provenance-sites") return json([]);
    if (path === "/api/v1/sowings") return json([]);
    if (path === "/api/v1/suppliers") return json([supplier]);
    if (path === "/api/v1/geographic-places") return json([place]);
    if (path === "/api/v1/locations") return json([location]);
    throw new Error(`Unhandled fetch: ${method} ${path}`);
  });

  window.history.replaceState(null, "", `#/plants/${plantId}`);
  const user = userEvent.setup();
  let liveCapability!: ProtectedRequestCapability;

  function TileRecoveryHost() {
    const auth = useAuth();
    liveCapability = auth.capability;
    if (auth.state.status === "restoring") return null;
    const locked = isReauthenticationState(auth.state);
    return (
      <main>
        <div
          className="application-shell"
          hidden={locked || undefined}
          inert={locked || undefined}
        >
          {auth.state.status === "authenticated" && (
            <p>Signed in as {auth.state.session.display_name}</p>
          )}
          <RecordPresentationProvider
            key={auth.workspaceKey ?? 0}
            fetchIdentities={false}
          >
            <PlantScreen initialId={plantId} />
          </RecordPresentationProvider>
        </div>
        {locked && (
          <dialog open aria-label="Session expired — sign in again">
            <h3>Session expired — sign in again</h3>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                const loginName = data.get("login_name");
                const password = data.get("password");
                void auth.reauthenticate?.({
                  login_name: typeof loginName === "string" ? loginName : "",
                  password: typeof password === "string" ? password : "",
                });
              }}
            >
              <input
                id="reauth-login-name"
                name="login_name"
                defaultValue={
                  isReauthenticationState(auth.state)
                    ? auth.state.retainedIdentity.login_name
                    : ""
                }
              />
              <input id="reauth-password" name="password" type="password" />
              <button type="submit">Sign in</button>
            </form>
          </dialog>
        )}
      </main>
    );
  }

  const { container } = render(
    <AuthProvider>
      <TileRecoveryHost />
    </AuthProvider>,
  );

  await openPlantEditDialog(user);
  const editDialog = await screen.findByRole("dialog", { name: "Edit Plant" });
  const labelInput = within(editDialog).getByLabelText("Label");
  await user.clear(labelInput);
  await user.type(labelInput, "Avocado tile recovery draft");

  // Trigger a tile-only HTTP 401 via EvidenceTiles with zero JSON 401s.
  tileUnauthorized = true;
  const tiles = new EvidenceTiles(
    (coords) =>
      `/api/v1/botanical-identities/${identityId}/occurrence-evidence/tiles/${String(coords.z)}/${String(coords.x)}/${String(coords.y)}.png`,
    vi.fn(),
    liveCapability,
  );
  tiles.createTile({ x: 0, y: 0, z: 2 } as never, vi.fn());

  const reauthHeading = await screen.findByRole("heading", {
    name: "Session expired — sign in again",
  });
  expect(reauthHeading).toBeInTheDocument();
  const appShell = container.querySelector("main > .application-shell");
  expect(appShell).toHaveAttribute("hidden");
  expect(appShell).toHaveAttribute("inert");

  // Same-user reauthentication keeps dirty editor intact and enables manual Save with new CSRF.
  await user.type(
    document.getElementById("reauth-password") as HTMLInputElement,
    "alice-secret",
  );
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => {
    expect(
      screen.queryByRole("heading", {
        name: "Session expired — sign in again",
      }),
    ).not.toBeInTheDocument();
  });
  expect(within(editDialog).getByLabelText("Label")).toHaveValue(
    "Avocado tile recovery draft",
  );
  await user.click(
    within(editDialog).getByRole("button", { name: "Save changes" }),
  );
  await waitFor(() => {
    expect(putCsrfHeaders).toEqual(["csrf-tile-2"]);
  });

  // Trigger another tile-only 401 while editing and recover as Bob (Scenario H).
  await openPlantEditDialog(user);
  const editDialog2 = await screen.findByRole("dialog", { name: "Edit Plant" });
  const labelInput2 = within(editDialog2).getByLabelText("Label");
  await user.clear(labelInput2);
  await user.type(labelInput2, "Alice secret after tile 401");

  tileUnauthorized = true;
  tiles.createTile({ x: 1, y: 0, z: 2 } as never, vi.fn());
  await screen.findByRole("heading", {
    name: "Session expired — sign in again",
  });

  const loginInput = document.getElementById(
    "reauth-login-name",
  ) as HTMLInputElement;
  await user.clear(loginInput);
  await user.type(loginInput, "bob");
  await user.type(
    document.getElementById("reauth-password") as HTMLInputElement,
    "bob-secret",
  );
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => {
    expect(
      screen.queryByRole("heading", {
        name: "Session expired — sign in again",
      }),
    ).not.toBeInTheDocument();
  });
  expect(
    screen.queryByDisplayValue("Alice secret after tile 401"),
  ).not.toBeInTheDocument();
  expect(await screen.findByText(/Signed in as Bob/i)).toBeInTheDocument();

  tiles.cancel();
});

test("F2 pre-commit race: different-owner reauthentication revokes former-owner attached EvidenceTiles before React teardown commits while same-owner recovery redraws", async () => {
  vi.useFakeTimers();
  let serverOwner: "alice" | "bob" = "alice";
  let tileStatus = 204;
  const tileFetches: { url: string; serverOwner: "alice" | "bob" }[] = [];

  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = pathOf(input);
    const method = methodOf(init);
    if (url.endsWith("/auth/session")) {
      return Promise.resolve(
        json({
          user_id: serverOwner === "alice" ? "user-alice" : "user-bob",
          login_name: serverOwner,
          display_name: serverOwner === "alice" ? "Alice" : "Bob",
          owner: true,
        }),
      );
    }
    if (url.endsWith("/auth/csrf")) {
      return Promise.resolve(json({ csrf_token: `csrf-${serverOwner}` }));
    }
    if (url === "/api/v1/auth/login" && method === "POST") {
      const body = parseBody(init);
      serverOwner = body.login_name === "bob" ? "bob" : "alice";
      tileStatus = 204;
      return Promise.resolve(
        json({
          user_id: serverOwner === "alice" ? "user-alice" : "user-bob",
          login_name: serverOwner,
          display_name: serverOwner === "alice" ? "Alice" : "Bob",
          owner: true,
          csrf_token: `csrf-${serverOwner}-2`,
        }),
      );
    }
    if (url.includes("/occurrence-map/tiles/")) {
      tileFetches.push({ url, serverOwner });
      const status = url.includes("/retry503/") ? 503 : tileStatus;
      return Promise.resolve(new Response(null, { status }));
    }
    throw new Error(`Unhandled fetch: ${method} ${url}`);
  });

  let api!: ReturnType<typeof useAuth>;
  function Harness() {
    api = useAuth();
    return (
      <div key={api.workspaceKey} data-owner-key={String(api.workspaceKey)}>
        {api.state.status}
      </div>
    );
  }

  render(
    <AuthProvider>
      <Harness />
    </AuthProvider>,
  );

  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(api.state.status).toBe("authenticated");

  // 1. Alice attaches an EvidenceTiles layer with an active 503 retry timer, then hits tile 401.
  const aliceLayer = new EvidenceTiles(
    (c) =>
      c.x === 9
        ? `/api/v1/botanical-identities/${identityId}/occurrence-map/tiles/retry503/${String(c.z)}/${String(c.x)}/${String(c.y)}.png`
        : `/api/v1/botanical-identities/${identityId}/occurrence-map/tiles/alice-layer/${String(c.z)}/${String(c.x)}/${String(c.y)}.png`,
    vi.fn(),
    api.capability,
  );
  (aliceLayer as unknown as { attached: boolean }).attached = true;
  const aliceRedraw = vi.spyOn(aliceLayer, "redraw").mockImplementation(() => {
    aliceLayer.createTile({ x: 0, y: 0, z: 4 } as never, vi.fn());
    return aliceLayer;
  });

  aliceLayer.createTile({ x: 9, y: 0, z: 2 } as never, vi.fn());
  await act(async () => {
    await Promise.resolve();
  });
  tileStatus = 401;
  aliceLayer.createTile({ x: 1, y: 0, z: 2 } as never, vi.fn());
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(api.state.status).toBe("unauthenticated");
  const countAfterFirstLock = tileFetches.length;

  // Same-owner reauthentication automatically redraws Alice's preserved layer.
  await act(async () => {
    await api.reauthenticate?.({ login_name: "alice", password: "pw" });
  });
  expect(api.workspaceKey).toBe(0);
  expect(aliceRedraw).toHaveBeenCalledTimes(1);
  expect(tileFetches.slice(countAfterFirstLock)).toEqual([
    {
      url: `/api/v1/botanical-identities/${identityId}/occurrence-map/tiles/alice-layer/4/0/0.png`,
      serverOwner: "alice",
    },
  ]);

  // 2. Expire Alice again with another queued 503 retry timer while aliceLayer stays attached (delayed teardown!).
  aliceRedraw.mockClear();
  aliceLayer.createTile({ x: 9, y: 0, z: 3 } as never, vi.fn());
  await act(async () => {
    await Promise.resolve();
  });
  tileStatus = 401;
  aliceLayer.createTile({ x: 2, y: 0, z: 3 } as never, vi.fn());
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(api.state.status).toBe("unauthenticated");
  const fetchesBeforeBobLogin = tileFetches.length;

  // Switch owner to Bob WITHOUT unmounting/removing aliceLayer (simulating delayed teardown & pre-commit window).
  await act(async () => {
    await api.reauthenticate?.({ login_name: "bob", password: "pw" });
  });
  expect(api.state.status).toBe("authenticated");
  expect(api.workspaceKey).toBe(1);
  expect(aliceRedraw).not.toHaveBeenCalled();

  // Even with delayed teardown, timers firing, or explicit redraw/retry/createTile calls on Alice's old layer:
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10000);
  });
  aliceLayer.retryFailed();
  aliceLayer.redraw();
  aliceLayer.createTile({ x: 3, y: 0, z: 5 } as never, vi.fn());

  // ZERO former-owner requests EVER hit the network with Bob's replacement session.
  expect(tileFetches.slice(fetchesBeforeBobLogin)).toEqual([]);
  expect(
    tileFetches.some(
      (entry) =>
        entry.url.includes("alice-layer") && entry.serverOwner === "bob",
    ),
  ).toBe(false);

  // Meanwhile Bob's newly mounted EvidenceTiles layer acquires Bob's session and loads normally.
  const bobLayer = new EvidenceTiles(
    (c) =>
      `/api/v1/botanical-identities/${identityId}/occurrence-map/tiles/bob-layer/${String(c.z)}/${String(c.x)}/${String(c.y)}.png`,
    vi.fn(),
    api.capability,
  );
  bobLayer.createTile({ x: 0, y: 0, z: 1 } as never, vi.fn());
  await act(async () => {
    await Promise.resolve();
  });
  expect(tileFetches.slice(fetchesBeforeBobLogin)).toEqual([
    {
      url: `/api/v1/botanical-identities/${identityId}/occurrence-map/tiles/bob-layer/1/0/0.png`,
      serverOwner: "bob",
    },
  ]);

  aliceLayer.cancel();
  bobLayer.cancel();
});

test("forged, missing, wrong-generation, and revoked capabilities fail closed before fetch across JSON, blob, download, tab, and tiles", async () => {
  let activeOwner = "owner-a";
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url.endsWith("/api/v1/auth/session")) {
        return Promise.resolve(
          json({
            user_id: activeOwner,
            login_name: activeOwner,
            display_name: activeOwner,
            owner: true,
          }),
        );
      }
      if (url.endsWith("/api/v1/auth/csrf")) {
        return Promise.resolve(json({ csrf_token: `csrf-${activeOwner}` }));
      }
      if (url.endsWith("/api/v1/auth/login")) {
        const bodyText = typeof init?.body === "string" ? init.body : "{}";
        const body = JSON.parse(bodyText) as { login_name?: string };
        activeOwner = body.login_name ?? activeOwner;
        return Promise.resolve(json({ csrf_token: `csrf-${activeOwner}` }));
      }
      if (url.endsWith("/api/v1/auth/logout")) {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      );
    });
  const openSpy = vi.spyOn(window, "open");

  const authRef: { current: AuthContextValue | null } = { current: null };
  function Probe() {
    authRef.current = useAuth();
    return null;
  }

  // Provider 1: obtain a real capability then retire the provider via unmount.
  const firstProvider = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => {
    expect(authRef.current?.state.status).toBe("authenticated");
  });
  const retiredProviderCap = authRef.current?.capability;
  if (!retiredProviderCap) throw new Error("Expected retiredProviderCap");
  firstProvider.unmount();

  // Provider 2: obtain capability for owner-a, then switch to owner-b (wrong-generation/revoked).
  const secondProvider = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => {
    expect(authRef.current?.state.status).toBe("authenticated");
  });
  const wrongGenCap = authRef.current?.capability;
  if (!wrongGenCap) throw new Error("Expected wrongGenCap");
  act(() => {
    authRef.current?.sessionExpired();
  });
  await act(async () => {
    await authRef.current?.reauthenticate?.({
      login_name: "owner-b",
      password: "pw",
    });
  });
  await waitFor(() => {
    expect(authRef.current?.state.status).toBe("authenticated");
  });

  const forged = {
    isAuthorized: () => true,
    subscribeInvalidation: () => () => undefined,
    subscribePermanentRevocation: () => () => undefined,
  } as unknown as ProtectedRequestCapability;

  fetchSpy.mockClear();
  openSpy.mockClear();

  const tileLayerRevoked = new EvidenceTiles(
    () => "/api/v1/botanical-identities/1/occurrence-map/tiles/a/1/0/0.png",
    vi.fn(),
    retiredProviderCap,
  );
  const tileLayerForged = new EvidenceTiles(
    () => "/api/v1/botanical-identities/1/occurrence-map/tiles/b/1/0/0.png",
    vi.fn(),
    forged,
  );

  for (const bad of [
    undefined as unknown as ProtectedRequestCapability,
    forged,
    retiredProviderCap,
    wrongGenCap,
  ]) {
    await expect(
      requestJson("/api/v1/plants", { capability: bad }),
    ).rejects.toThrow();
    await expect(
      requestProtectedBlob("/api/v1/media-assets/a/thumbnail", {
        capability: bad,
      }),
    ).rejects.toThrow();
    await expect(
      downloadProtectedFile({
        path: "/api/v1/exports/plants.csv",
        capability: bad,
        fallbackFilename: "plants.csv",
      }),
    ).rejects.toThrow();
    await expect(
      openProtectedTab({
        path: "/api/v1/attachments/a/content",
        capability: bad,
      }),
    ).rejects.toThrow();
  }

  tileLayerRevoked.createTile({ x: 0, y: 0, z: 1 } as never, vi.fn());
  tileLayerForged.createTile({ x: 0, y: 0, z: 1 } as never, vi.fn());
  await Promise.resolve();

  // Not a single forged/missing/revoked/wrong-generation call may reach fetch() or window.open().
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(openSpy).not.toHaveBeenCalled();
  tileLayerRevoked.cancel();
  tileLayerForged.cancel();
  secondProvider.unmount();
});

test("A -> B -> A permanent revocation keeps Alice's prior capability unusable and rejects delayed Epoch-1 bodies across owner switches", async () => {
  let owner = "alice";
  let resolveSlowBody: ((value: Response) => void) | undefined;
  const fetchSpy = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.endsWith("/auth/session")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            user_id: owner,
            login_name: owner,
            display_name: owner,
            owner: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (url.endsWith("/auth/csrf")) {
      return Promise.resolve(
        new Response(JSON.stringify({ csrf_token: `${owner}-csrf` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url.endsWith("/auth/login")) {
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as { login_name: string })
          : { login_name: "alice" };
      owner = body.login_name;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            user_id: owner,
            login_name: owner,
            display_name: owner,
            owner: true,
            csrf_token: `${owner}-csrf`,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    if (url === "/api/v1/slow-epoch-1") {
      return new Promise<Response>((resolve) => {
        resolveSlowBody = resolve;
      });
    }
    if (url.endsWith("/health")) {
      return Promise.resolve(
        new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ owner }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
  vi.stubGlobal("fetch", fetchSpy);

  let api!: ReturnType<typeof useAuth>;
  function Harness() {
    api = useAuth();
    return null;
  }
  render(
    <AuthProvider>
      <Harness />
    </AuthProvider>,
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(api.state.status).toBe("authenticated");
  const aliceCap1 = api.capability;
  const aliceRevocations: number[] = [];
  const unsubPre = aliceCap1.subscribeInvalidation(() => {
    aliceRevocations.push(getProtectedAuthEpoch());
  });

  // Start a slow request under Alice's cap1 before expiry.
  const slowEpoch1Promise = requestJson("/api/v1/slow-epoch-1", {
    capability: aliceCap1,
  });

  // Trigger lock -> dispatch count during lock must stay 0.
  act(() => {
    api.sessionExpired();
  });
  expect(api.state.status).toBe("unauthenticated");
  const callsWhileLocked = fetchSpy.mock.calls.length;
  await expect(
    requestJson("/api/v1/plants", { capability: aliceCap1 }),
  ).rejects.toThrow();
  expect(fetchSpy.mock.calls.length).toBe(callsWhileLocked);

  // Switch A -> B (Bob). Synchronous pre-commit invalidation must fire and revoke aliceCap1 forever.
  await act(async () => {
    await api.reauthenticate?.({ login_name: "bob", password: "pw" });
  });
  expect(aliceCap1.isAuthorized()).toBe(false);
  expect(aliceRevocations.length).toBeGreaterThanOrEqual(1);

  // Switch B -> A (Alice logs back in as a fresh workspace).
  act(() => {
    api.sessionExpired();
  });
  await act(async () => {
    await api.reauthenticate?.({ login_name: "alice", password: "pw" });
  });
  const aliceCap2 = api.capability;
  expect(aliceCap2).not.toBe(aliceCap1);
  expect(aliceCap2.isAuthorized()).toBe(true);
  // Alice's original capability remains PERMANENTLY revoked even though owner === "alice" again.
  expect(aliceCap1.isAuthorized()).toBe(false);

  const dispatchesBeforeOldCap = fetchSpy.mock.calls.length;
  await expect(
    requestJson("/api/v1/plants", { capability: aliceCap1 }),
  ).rejects.toThrow();
  await expect(
    requestProtectedBlob("/api/v1/media-assets/a/thumbnail", {
      capability: aliceCap1,
    }),
  ).rejects.toThrow();
  expect(fetchSpy.mock.calls.length).toBe(dispatchesBeforeOldCap);

  // Delayed Epoch-1 response arriving after A -> B -> A must reject as stale and never surface stale data.
  resolveSlowBody?.(
    new Response(JSON.stringify({ stale: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  await expect(slowEpoch1Promise).rejects.toThrow();

  // Fresh Alice cap2 dispatches cleanly.
  const freshResult = await requestJson<{ owner: string }>("/api/v1/plants", {
    capability: aliceCap2,
  });
  expect(freshResult.owner).toBe("alice");
  expect(fetchSpy.mock.calls.length).toBe(dispatchesBeforeOldCap + 1);

  // Post-teardown subscription on already-revoked cap1 remains unauthorized and safe to unsubscribe.
  const postListener = vi.fn();
  const unsubPost = aliceCap1.subscribeInvalidation(postListener);
  expect(aliceCap1.isAuthorized()).toBe(false);
  unsubPre();
  unsubPost();
});

test("StrictMode + provider unmount with pending session restore prevents old capability handoff into replacement provider", async () => {
  let resolveSession: ((res: Response) => void) | null = null;
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.endsWith("/auth/session")) {
      return new Promise<Response>((resolve) => {
        resolveSession = resolve;
      });
    }
    if (url.endsWith("/auth/csrf")) {
      return Promise.resolve(
        new Response(JSON.stringify({ csrf_token: "csrf-new" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(new Response("{}", { status: 200 }));
  });

  let capFromFirst: ProtectedRequestCapability | undefined;
  function Probe() {
    const auth = useAuth();
    capFromFirst = auth.capability;
    return <span>{auth.state.status}</span>;
  }

  const first = render(
    <StrictMode>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </StrictMode>,
  );
  // Complete initial StrictMode restoration so firstCap is genuinely authorized before unmount.
  await waitFor(() => {
    expect(resolveSession).not.toBeNull();
  });
  const finishFirst = resolveSession as ((res: Response) => void) | null;
  if (!finishFirst) throw new Error("Expected first session resolver");
  resolveSession = null;
  finishFirst(
    new Response(
      JSON.stringify({
        user_id: "alice",
        login_name: "alice",
        display_name: "Alice",
        owner: true,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ),
  );
  await waitFor(() => {
    expect(capFromFirst?.isAuthorized()).toBe(true);
  });
  const firstCap = capFromFirst;
  expect(firstCap?.isAuthorized()).toBe(true);
  first.unmount();
  expect(firstCap?.isAuthorized()).toBe(false);

  // Mount replacement AuthProvider; previously authorized capability must NEVER regain authorization or dispatch fetch.
  const second = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => {
    expect(resolveSession).not.toBeNull();
  });
  const finishSecond = resolveSession as ((res: Response) => void) | null;
  if (!finishSecond) throw new Error("Expected second session resolver");
  resolveSession = null;
  finishSecond(
    new Response(
      JSON.stringify({
        user_id: "alice",
        login_name: "alice",
        display_name: "Alice",
        owner: true,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    ),
  );
  await waitFor(() => {
    expect(capFromFirst).not.toBe(firstCap);
    expect(capFromFirst?.isAuthorized()).toBe(true);
  });
  expect(firstCap?.isAuthorized()).toBe(false);
  if (!firstCap) {
    throw new Error("Expected firstCap to be captured");
  }
  const fetchCallsBeforeStale = vi.mocked(globalThis.fetch).mock.calls.length;
  await expect(
    requestJson("/api/v1/plants", {
      capability: firstCap,
    }),
  ).rejects.toThrow();
  expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(
    fetchCallsBeforeStale,
  );
  second.unmount();
});

test("P2.1: provider replacement during pending restoration CSRF rotation serializes server rotation and preserves replacement CSRF validity", async () => {
  // Independent server-side CSRF digest model: each POST /api/v1/auth/csrf rotates
  // serverActiveCsrf upon completion regardless of client-side unmount/abort.
  let serverActiveCsrf = "csrf-initial";
  let sessionCallCount = 0;
  let csrfCallCount = 0;
  const firstCsrfServerWrite = deferred<Response>();

  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.endsWith("/api/v1/auth/session")) {
      sessionCallCount += 1;
      return Promise.resolve(
        json({
          user_id: "alice",
          login_name: "alice",
          display_name: "Alice",
          owner: true,
        }),
      );
    }
    if (url.endsWith("/api/v1/auth/csrf") && method === "POST") {
      csrfCallCount += 1;
      if (csrfCallCount === 1) {
        return new Promise<Response>((resolve, reject) => {
          const onAbort = () => {
            reject(new DOMException("Aborted", "AbortError"));
          };
          if (init?.signal?.aborted) {
            onAbort();
            return;
          }
          init?.signal?.addEventListener("abort", onAbort, { once: true });
          void firstCsrfServerWrite.promise.then(resolve, reject);
        });
      }
      const rotated = `csrf-server-gen-${String(csrfCallCount)}`;
      serverActiveCsrf = rotated;
      return Promise.resolve(json({ csrf_token: rotated }));
    }
    if (url.endsWith("/api/v1/plants") && method === "POST") {
      const headers = new Headers(init?.headers);
      if (headers.get("X-CSRF-Token") !== serverActiveCsrf) {
        return Promise.resolve(json({ detail: "Invalid CSRF token" }, 403));
      }
      return Promise.resolve(json({ id: "plant-ok" }));
    }
    return Promise.resolve(json({}));
  });

  const latestAuthRef: { current: AuthContextValue | null } = { current: null };
  let retiredStates: string[] = [];
  function RetiredProbe() {
    const auth = useAuth();
    retiredStates.push(auth.state.status);
    latestAuthRef.current = auth;
    return <span>{auth.state.status}</span>;
  }
  function ReplacementProbe() {
    const auth = useAuth();
    latestAuthRef.current = auth;
    return (
      <span>
        {auth.state.status}:{activeCsrfToken(auth.state) || "none"}
      </span>
    );
  }

  const first = render(
    <AuthProvider>
      <RetiredProbe />
    </AuthProvider>,
  );

  await waitFor(() => {
    expect(sessionCallCount).toBe(1);
    expect(csrfCallCount).toBe(1);
  });
  const retiredAuth = latestAuthRef.current;
  expect(retiredAuth?.capability.isAuthorized()).toBe(false);

  // Replace provider while Provider 1's restoration POST /api/v1/auth/csrf is still in flight.
  retiredStates = [];
  first.unmount();
  const second = render(
    <AuthProvider>
      <ReplacementProbe />
    </AuthProvider>,
  );

  // Flush microtasks: replacement restoration MUST wait for Provider 1's dispatched CSRF rotation.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(sessionCallCount).toBe(1);
  expect(csrfCallCount).toBe(1);

  // Retired provider cannot enqueue new lifecycle work or unlock.
  await retiredAuth?.logIn({ login_name: "alice", password: "pw" });
  expect(sessionCallCount).toBe(1);
  expect(csrfCallCount).toBe(1);

  // Settle Provider 1's server-side CSRF rotation.
  serverActiveCsrf = "csrf-retired-1";
  firstCsrfServerWrite.resolve(json({ csrf_token: "csrf-retired-1" }));

  // Replacement provider now runs GET /session + POST /csrf AFTER retired rotation settled.
  await waitFor(() => {
    expect(sessionCallCount).toBe(2);
    expect(csrfCallCount).toBe(2);
    expect(latestAuthRef.current?.state.status).toBe("authenticated");
  });

  // Retired provider never published authenticated state after unmount.
  expect(retiredStates).not.toContain("authenticated");
  expect(retiredAuth?.capability.isAuthorized()).toBe(false);

  // Replacement provider published the fresh server-current CSRF token; mutation succeeds (200).
  const replacementAuth = latestAuthRef.current;
  if (replacementAuth?.state.status !== "authenticated") {
    throw new Error("Expected replacement provider to authenticate");
  }
  expect(replacementAuth.state.csrfToken).toBe("csrf-server-gen-2");
  expect(serverActiveCsrf).toBe("csrf-server-gen-2");

  const result = await requestJson<{ id: string }>("/api/v1/plants", {
    capability: replacementAuth.capability,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": replacementAuth.state.csrfToken,
    },
    body: JSON.stringify({ label: "After replacement" }),
  });
  expect(result.id).toBe("plant-ok");
  second.unmount();
});

test("P2.2: useProtectedImage releases loaded object URLs synchronously at permanent capability revocation before passive cleanup, while preserving same-owner locks and handling races", async () => {
  let activeOwner: "alice" | "bob" = "alice";
  let blobCounter = 0;
  const createdUrls: string[] = [];
  const revokedUrls: string[] = [];
  const createSpy = vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
    blobCounter += 1;
    const url = `blob:protected-${String(blobCounter)}`;
    createdUrls.push(url);
    return url;
  });
  const revokeSpy = vi
    .spyOn(URL, "revokeObjectURL")
    .mockImplementation((url) => {
      revokedUrls.push(url);
    });

  const pendingStaleBlobRef: {
    current: ReturnType<typeof deferred<Response>> | null;
  } = { current: null };
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.endsWith("/api/v1/auth/session")) {
      return Promise.resolve(
        json({
          user_id: activeOwner,
          login_name: activeOwner,
          display_name: activeOwner === "alice" ? "Alice" : "Bob",
          owner: true,
        }),
      );
    }
    if (url.endsWith("/api/v1/auth/csrf") && method === "POST") {
      return Promise.resolve(json({ csrf_token: `csrf-${activeOwner}` }));
    }
    if (url.endsWith("/api/v1/auth/login") && method === "POST") {
      const bodyText = typeof init?.body === "string" ? init.body : "{}";
      const body = JSON.parse(bodyText) as {
        login_name?: string;
      };
      activeOwner = body.login_name === "bob" ? "bob" : "alice";
      return Promise.resolve(json({ csrf_token: `csrf-${activeOwner}` }));
    }
    if (url.endsWith("/api/v1/media-assets/stale/thumbnail")) {
      const d = deferred<Response>();
      pendingStaleBlobRef.current = d;
      return d.promise;
    }
    if (url.includes("/api/v1/media-assets/")) {
      return Promise.resolve(
        new Response(new Blob(["png-bytes"], { type: "image/png" }), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        }),
      );
    }
    return Promise.resolve(json({ detail: "Expired" }, 401));
  });

  const currentAuthRef: { current: AuthContextValue | null } = {
    current: null,
  };
  function ImageProbe({ rawUrl }: { rawUrl: string | null }) {
    const auth = useAuth();
    currentAuthRef.current = auth;
    const [targetRef, media] = useProtectedImage({ rawUrl, lazy: false });
    return (
      <div ref={targetRef}>
        {media.src ? <img alt="Protected" src={media.src} /> : null}
      </div>
    );
  }

  function WorkspaceHost({ rawUrl }: { rawUrl: string | null }) {
    const { workspaceKey } = useAuth();
    return <ImageProbe key={workspaceKey} rawUrl={rawUrl} />;
  }

  const view = render(
    <AuthProvider>
      <WorkspaceHost rawUrl="/api/v1/media-assets/one/thumbnail" />
    </AuthProvider>,
  );

  const img1 = await screen.findByRole("img", { name: "Protected" });
  const firstBlobUrl = img1.getAttribute("src");
  expect(firstBlobUrl).toBe("blob:protected-1");
  expect(revokedUrls).toEqual([]);

  // Source replacement releases image 1 immediately and cleans up its subscription.
  view.rerender(
    <AuthProvider>
      <WorkspaceHost rawUrl="/api/v1/media-assets/two/thumbnail" />
    </AuthProvider>,
  );
  await waitFor(() => {
    expect(screen.getByRole("img", { name: "Protected" })).toHaveAttribute(
      "src",
      "blob:protected-2",
    );
  });
  expect(revokedUrls).toEqual(["blob:protected-1"]);

  // Temporary same-owner lock MUST preserve the loaded object URL.
  const aliceAuth = currentAuthRef.current;
  if (!aliceAuth) {
    throw new Error("Expected Alice auth context");
  }
  const aliceCap = aliceAuth.capability;
  await expect(
    requestJson("/api/v1/protected-trigger-401", { capability: aliceCap }),
  ).rejects.toThrow();
  await waitFor(() => {
    expect(currentAuthRef.current?.state.status).toBe("unauthenticated");
  });
  expect(revokedUrls).toEqual(["blob:protected-1"]);
  expect(screen.getByRole("img", { name: "Protected" })).toHaveAttribute(
    "src",
    "blob:protected-2",
  );

  // Same-owner recovery keeps the identical capability and object URL alive.
  await act(async () => {
    await currentAuthRef.current?.reauthenticate?.({
      login_name: "alice",
      password: "pw",
    });
  });
  expect(currentAuthRef.current?.capability).toBe(aliceCap);
  expect(revokedUrls).toEqual(["blob:protected-1"]);

  // Trigger lock again, then reauthenticate as Bob (owner switch).
  // Observe revocation at the synchronous gate unlock boundary BEFORE React passive cleanup runs.
  await expect(
    requestJson("/api/v1/protected-trigger-401", { capability: aliceCap }),
  ).rejects.toThrow();
  await waitFor(() => {
    expect(currentAuthRef.current?.state.status).toBe("unauthenticated");
  });

  let revokedBeforeReplacementUnlock = false;
  const unsubBoundary = subscribeAuthInvalidation(() => {
    if (isProtectedRequestAuthorized()) {
      revokedBeforeReplacementUnlock = revokedUrls.includes("blob:protected-2");
    }
  });

  await act(async () => {
    await currentAuthRef.current?.reauthenticate?.({
      login_name: "bob",
      password: "pw",
    });
  });
  unsubBoundary();

  // Former-owner URL was revoked synchronously BEFORE Bob's workspace unlocked (not deferred to passive cleanup)
  // and revoked exactly once even after React passive unmount cleanup flushed.
  expect(revokedBeforeReplacementUnlock).toBe(true);
  expect(revokedUrls.filter((u) => u === "blob:protected-2")).toHaveLength(1);

  // Stale response completion race: start a blob fetch under Bob, then permanently revoke via unmount
  // before the response resolves -> must NOT create or leak an object URL.
  const createdBeforeStale = createdUrls.length;
  view.rerender(
    <AuthProvider>
      <WorkspaceHost rawUrl="/api/v1/media-assets/stale/thumbnail" />
    </AuthProvider>,
  );
  await waitFor(() => {
    expect(pendingStaleBlobRef.current).not.toBeNull();
  });
  const staleDeferred = pendingStaleBlobRef.current;
  if (!staleDeferred) throw new Error("Expected pending stale blob");
  view.unmount();
  staleDeferred.resolve(
    new Response(new Blob(["late-bytes"], { type: "image/png" }), {
      status: 200,
      headers: { "Content-Type": "image/png" },
    }),
  );
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(createdUrls.length).toBe(createdBeforeStale);

  createSpy.mockRestore();
  revokeSpy.mockRestore();
});

test("P2.3: gate attachment and capability issuance are lexically private to AuthProvider with no unrestricted module export", async () => {
  // 1. Exported runtime surface audit + negative control for accidental re-export.
  const forbiddenExports = [
    "attachAuthRequestGate",
    "acquireWorkspaceCapability",
    "getActiveAuthProviderId",
    "syncAuthRequestGate",
    "invalidateProtectedWorkspace",
    "enqueueAuthCookieOperation",
    "revokedAuthCapability",
    "issueWorkspaceCapabilityForProvider",
  ];
  const apiExports = Object.keys(authApiModule).sort();
  const providerExports = Object.keys(authProviderModule).sort();
  const contextExports = Object.keys(authContextModule).sort();

  for (const forbidden of forbiddenExports) {
    expect(apiExports).not.toContain(forbidden);
    expect(providerExports).not.toContain(forbidden);
    expect(contextExports).not.toContain(forbidden);
  }
  const expectedPublicApiExports = [
    "ApiError",
    "AuthRequestLockedError",
    "NativeFileActionUnavailableError",
    "ProtectedTabBlockedError",
    "StaleAuthEpochError",
    "activeCsrfToken",
    "changePassword",
    "classifyResourceUrl",
    "createDeviceSession",
    "downloadProtectedFile",
    "getProtectedAuthEpoch",
    "getProtectedWorkspaceGeneration",
    "getSession",
    "isDemoReadOnlyError",
    "isExpectedAuthCancellation",
    "isPresentationRetainedState",
    "isProtectedRequestAuthorized",
    "isReauthenticationState",
    "listDeviceSessions",
    "login",
    "logout",
    "openProtectedTab",
    "parseContentDispositionFilename",
    "recoverCsrf",
    "requestJson",
    "requestProtectedBlob",
    "revokeAllDeviceSessions",
    "revokeCurrentDeviceSession",
    "revokeDeviceSession",
    "subscribeAuthInvalidation",
  ];
  expect(apiExports).toEqual(expectedPublicApiExports);
  expect(providerExports).toEqual(
    ["AuthProvider", ...expectedPublicApiExports].sort(),
  );

  // 2. Real AuthProvider lifecycle verification: legitimate attachment, same-owner identity
  // preservation, provider replacement/retirement, former-owner rejection, and A->B->A revocation.
  let activeOwner: "alice" | "bob" = "alice";
  const protectedCalls: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.endsWith("/api/v1/auth/session")) {
      return Promise.resolve(
        json({
          user_id: activeOwner,
          login_name: activeOwner,
          display_name: activeOwner === "alice" ? "Alice" : "Bob",
          owner: true,
        }),
      );
    }
    if (url.endsWith("/api/v1/auth/csrf") && method === "POST") {
      return Promise.resolve(json({ csrf_token: `csrf-${activeOwner}` }));
    }
    if (url.endsWith("/api/v1/auth/login") && method === "POST") {
      const bodyText = typeof init?.body === "string" ? init.body : "{}";
      const body = JSON.parse(bodyText) as { login_name?: string };
      activeOwner = body.login_name === "bob" ? "bob" : "alice";
      return Promise.resolve(json({ csrf_token: `csrf-${activeOwner}` }));
    }
    protectedCalls.push(url);
    return Promise.resolve(json({ ok: true, owner: activeOwner }));
  });

  const authRef: { current: AuthContextValue | null } = { current: null };
  function Probe() {
    authRef.current = useAuth();
    return null;
  }

  const first = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => {
    expect(authRef.current?.state.status).toBe("authenticated");
  });

  // Public auth context exposes no gate attachment or capability issuance authority.
  const firstContext = authRef.current;
  if (!firstContext) throw new Error("Expected first AuthContextValue");
  for (const forbidden of forbiddenExports) {
    expect(Object.keys(firstContext)).not.toContain(forbidden);
  }
  const capAlice1 = firstContext.capability;
  expect(capAlice1.isAuthorized()).toBe(true);

  await expect(
    requestJson("/api/v1/plants", { capability: capAlice1 }),
  ).resolves.toEqual({ ok: true, owner: "alice" });
  expect(protectedCalls).toEqual(["/api/v1/plants"]);

  // Same-owner lock & recovery preserves exact capability object identity.
  act(() => {
    authRef.current?.sessionExpired();
  });
  expect(capAlice1.isAuthorized()).toBe(false);
  await act(async () => {
    await authRef.current?.reauthenticate?.({
      login_name: "alice",
      password: "pw",
    });
  });
  expect(authRef.current?.capability).toBe(capAlice1);
  expect(capAlice1.isAuthorized()).toBe(true);

  // Provider replacement retires Provider 1 permanently; stale Provider 1 actions cannot
  // mutate Provider 2 or mint fresh capabilities.
  const retiredContext = authRef.current;
  first.unmount();
  expect(capAlice1.isAuthorized()).toBe(false);

  const second = render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await waitFor(() => {
    expect(authRef.current?.state.status).toBe("authenticated");
  });
  const capAlice2 = authRef.current?.capability;
  if (!capAlice2) throw new Error("Expected replacement capability");
  expect(capAlice2).not.toBe(capAlice1);
  expect(capAlice2.isAuthorized()).toBe(true);
  expect(capAlice1.isAuthorized()).toBe(false);

  await act(async () => {
    retiredContext?.sessionExpired();
    await retiredContext?.logIn({ login_name: "bob", password: "pw" });
  });
  expect(authRef.current?.state.status).toBe("authenticated");
  expect(capAlice2.isAuthorized()).toBe(true);

  // A -> B -> A owner switch permanently revokes former-owner capabilities before native fetch.
  act(() => {
    authRef.current?.sessionExpired();
  });
  await act(async () => {
    await authRef.current?.reauthenticate?.({
      login_name: "bob",
      password: "pw",
    });
  });
  const capBob = authRef.current?.capability;
  if (!capBob) throw new Error("Expected Bob capability");
  expect(capBob.isAuthorized()).toBe(true);
  expect(capAlice2.isAuthorized()).toBe(false);

  act(() => {
    authRef.current?.sessionExpired();
  });
  await act(async () => {
    await authRef.current?.reauthenticate?.({
      login_name: "alice",
      password: "pw",
    });
  });
  const capAlice3 = authRef.current?.capability;
  if (!capAlice3) throw new Error("Expected Alice Epoch-3 capability");
  expect(capAlice3.isAuthorized()).toBe(true);
  expect(capAlice1.isAuthorized()).toBe(false);
  expect(capAlice2.isAuthorized()).toBe(false);
  expect(capBob.isAuthorized()).toBe(false);

  const callsBeforeRejected = protectedCalls.length;
  for (const stale of [capAlice1, capAlice2, capBob]) {
    await expect(
      requestJson("/api/v1/plants", { capability: stale }),
    ).rejects.toThrow();
  }
  expect(protectedCalls.length).toBe(callsBeforeRejected);

  second.unmount();
});
