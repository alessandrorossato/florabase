import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { answerDiscard, clickOutside } from "../test/discard";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { NativeScanButton, NativeScanLayer } from "./NativeLabelScan";
import { scanTargetToPhotoTarget, type ScanTarget } from "./scanActions";
import { scanSession } from "./scanSession";

// PHOTO-RESIZE-001: the post-scan Take photo stages the resized copy.
vi.mock("../photos/resizePhoto", () => ({
  resizePhoto: vi.fn((file: File) =>
    Promise.resolve(
      new File(["resized"], `resized-${file.name}`, { type: file.type }),
    ),
  ),
}));

const plantId = "0190d2a8-0000-7000-8000-000000000002";
const otherId = "0190d2a8-0000-7000-8000-000000000009";
type CapacitorWindow = typeof globalThis & { Capacitor?: unknown };
let auth: AuthContextValue;
const scan = vi.fn<() => Promise<unknown>>();
const openAppSettings = vi.fn(() => Promise.resolve());

const fetch = vi.fn((path: string) =>
  Promise.resolve(
    path.includes(otherId)
      ? new Response(JSON.stringify({ detail: "Not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        })
      : new Response(
          JSON.stringify({
            id: plantId,
            label: "Bench 3 basil",
            botanical_identity: { display_label: "Ocimum basilicum" },
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
  ),
);

beforeEach(async () => {
  auth = (
    await acquireTestAuth({
      session: { user_id: "u", display_name: null },
      csrfToken: "csrf",
    })
  ).auth;
  vi.stubGlobal("fetch", fetch);
  (globalThis as CapacitorWindow).Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      QrScanner: {
        scan,
        openAppSettings,
        consumeLaunchAction: () => Promise.resolve({}),
      },
    },
  };
});
afterEach(() => {
  cleanup();
  act(() => {
    scanSession.end();
  });
  vi.unstubAllGlobals();
  fetch.mockReset();
  scan.mockReset();
  openAppSettings.mockClear();
  delete (globalThis as CapacitorWindow).Capacitor;
});

function label(id: string) {
  return { value: `https://florabase.example/#/plants/${id}` };
}

test("Scan label opens the scanned record through labelRoute", async () => {
  scan.mockResolvedValueOnce(label(plantId));
  const onRoute = vi.fn();
  render(<NativeScanButton onRoute={onRoute} />);
  await userEvent.click(screen.getByRole("button", { name: "Scan label" }));
  expect(onRoute).toHaveBeenCalledWith(`#/plants/${plantId}`);
  expect(scanSession.get()).toEqual({
    route: `#/plants/${plantId}`,
    sheetOpen: true,
  });
});

test("an unrecognised code stays in the sheet with the web wording", async () => {
  scan.mockResolvedValueOnce({ value: "javascript:alert(1)" });
  const onRoute = vi.fn();
  render(<NativeScanButton onRoute={onRoute} />);
  await userEvent.click(screen.getByRole("button", { name: "Scan label" }));
  expect(onRoute).not.toHaveBeenCalled();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "That code is not a Florabase label.",
  );
});

test("a permanent camera denial offers Android settings, without retrying", async () => {
  scan.mockRejectedValueOnce(
    Object.assign(new Error("denied"), {
      code: "PERMISSION_DENIED",
      data: { permanent: true },
    }),
  );
  render(<NativeScanButton onRoute={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Scan label" }));
  await userEvent.click(
    await screen.findByRole("button", { name: "Open Android settings" }),
  );
  expect(openAppSettings).toHaveBeenCalledTimes(1);
  expect(scan).toHaveBeenCalledTimes(1);
});

function mountLayer(hash: string) {
  const onNavigate = vi.fn();
  const view = render(
    <AuthContext.Provider value={auth}>
      <NativeScanLayer hash={hash} onNavigate={onNavigate} />
    </AuthContext.Provider>,
  );
  return { onNavigate, view };
}

test("after a scan: quick actions, then Scan next from the bench bar", async () => {
  act(() => {
    scanSession.start(`#/plants/${plantId}`);
  });
  const { onNavigate, view } = mountLayer(`#/plants/${plantId}`);
  const sheet = screen.getByRole("dialog", { name: "Label scanned" });
  expect(await within(sheet).findByText("Bench 3 basil")).toBeVisible();
  const actions = within(sheet).getByRole("navigation", {
    name: "Quick actions for this Plant",
  });
  // MOBILE-UX-001 (c): field actions pinned in order; Print label sits apart below.
  expect(
    Array.from(actions.querySelectorAll("a, button")).map(
      (node) => node.textContent,
    ),
  ).toEqual(["Add Journal entry", "Take photo", "Move…", "Scan next label"]);
  expect(
    within(actions).queryByRole("link", { name: "Print label" }),
  ).toBeNull();
  expect(
    within(sheet).getByRole("link", { name: "Print label" }),
  ).toBeVisible();
  await userEvent.click(
    within(actions).getByRole("link", { name: "Add Journal entry" }),
  );
  expect(onNavigate).toHaveBeenCalledWith(
    `#/plants/${plantId}?tab=activity&entry=new`,
  );

  // Back on the record after saving: the bench bar offers Scan next.
  view.rerender(
    <AuthContext.Provider value={auth}>
      <NativeScanLayer
        hash={`#/plants/${plantId}?tab=events`}
        onNavigate={onNavigate}
      />
    </AuthContext.Provider>,
  );
  const bar = screen.getByRole("region", { name: "Label scanning" });
  scan.mockResolvedValueOnce({
    value: `https://florabase.example/#/plant-groups/${otherId}`,
  });
  await userEvent.click(
    within(bar).getByRole("button", { name: "Scan next label" }),
  );
  expect(onNavigate).toHaveBeenLastCalledWith(`#/plant-groups/${otherId}`);
  expect(scanSession.get().sheetOpen).toBe(true);
});

test("after a scan: Move… records a dated move and closes the sheet", async () => {
  const json = (body: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  const posts: { path: string; body: unknown }[] = [];
  fetch.mockImplementation((path: string, init?: RequestInit) => {
    if (path === "/api/v1/locations")
      return json([
        {
          id: "bench",
          display_path: "Greenhouse → Bench",
          retired_at: null,
          usage_scopes: ["plants"],
        },
      ]);
    if (path.startsWith("/api/v1/moves")) {
      posts.push({
        path,
        body: JSON.parse(typeof init?.body === "string" ? init.body : "{}"),
      });
      if (path === "/api/v1/moves/preview")
        return json({
          target_location_id: "bench",
          target_location: "Greenhouse → Bench",
          target_updated_at: "2026-11-01T00:00:00Z",
          selected_count: 1,
          move_count: 1,
          unchanged_count: 0,
          can_apply: true,
          rows: [
            {
              kind: "plant",
              id: plantId,
              label: "Bench 3 basil",
              current_location_id: null,
              current_location: null,
              updated_at: "2026-11-02T00:00:00Z",
              status: "move",
              code: null,
              message: null,
            },
          ],
        });
      return json({
        batch_id: "batch",
        moved_count: 1,
        unchanged_count: 0,
        results: [
          {
            kind: "plant",
            id: plantId,
            label: "Bench 3 basil",
            status: "moved",
            from_location: null,
            to_location: { id: "bench", display_path: "Greenhouse → Bench" },
            updated_at: "2026-11-03T00:00:00Z",
          },
        ],
      });
    }
    return json({
      id: plantId,
      label: "Bench 3 basil",
      botanical_identity: { display_label: "Ocimum basilicum" },
    });
  });
  act(() => {
    scanSession.start(`#/plants/${plantId}`);
  });
  mountLayer(`#/plants/${plantId}`);
  const sheet = screen.getByRole("dialog", { name: "Label scanned" });
  expect(await within(sheet).findByText("Bench 3 basil")).toBeVisible();
  const user = userEvent.setup();
  await user.click(within(sheet).getByRole("button", { name: "Move…" }));
  const dialog = screen.getByRole("dialog", { name: "Move to location" });
  await user.click(
    await within(dialog).findByRole("combobox", { name: "Target Location" }),
  );
  await user.click(
    within(dialog).getByRole("option", { name: "Greenhouse → Bench" }),
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Preview move" }),
  );
  await user.click(
    await within(dialog).findByRole("button", { name: "Apply move (1)" }),
  );
  await user.click(await within(dialog).findByRole("button", { name: "Done" }));
  expect(posts.map((post) => post.path)).toEqual([
    "/api/v1/moves/preview",
    "/api/v1/moves",
  ]);
  expect(posts[1].body).toMatchObject({
    to_location_id: "bench",
    occurred_on: { precision: "day" },
    targets: [{ kind: "plant", id: plantId }],
  });
  expect(scanSession.get().sheetOpen).toBe(false);
});

test("a label from another instance or a deleted record says so", async () => {
  act(() => {
    scanSession.start(`#/plants/${otherId}`);
  });
  mountLayer(`#/plants/${otherId}`);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This label does not match an item on this server.",
  );
  expect(
    screen.queryByRole("navigation", { name: /Quick actions/ }),
  ).toBeNull();
  expect(screen.getByRole("button", { name: "Scan next label" })).toBeVisible();
});

test("Done or leaving the records ends the bench session", async () => {
  act(() => {
    scanSession.start(`#/plants/${plantId}`);
    scanSession.closeSheet();
  });
  const { view } = mountLayer(`#/plants/${plantId}`);
  await userEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(scanSession.get().route).toBeNull();

  act(() => {
    scanSession.start(`#/plants/${plantId}`);
    scanSession.closeSheet();
  });
  view.rerender(
    <AuthContext.Provider value={auth}>
      <NativeScanLayer hash="#/dashboard" onNavigate={vi.fn()} />
    </AuthContext.Provider>,
  );
  expect(scanSession.get().route).toBeNull();
  expect(screen.queryByRole("region", { name: "Label scanning" })).toBeNull();
});

test.each([
  [
    "plant",
    `#/plants/${plantId}`,
    `/api/v1/collection-records/plant/${plantId}/photos/local`,
  ],
  [
    "plant-group",
    `#/plant-groups/${plantId}`,
    `/api/v1/collection-records/plant_group/${plantId}/photos/local`,
  ],
  [
    "seed-lot",
    `#/seeds/${plantId}`,
    `/api/v1/collection-records/seed_lot/${plantId}/photos/local`,
  ],
  [
    "stored-material",
    `#/harvests/${plantId}?inventory=${otherId}`,
    `/api/v1/collection-records/harvest/${plantId}/photos/local`,
  ],
] as const)(
  "post-scan Take photo uploads to the scanned %s record with optional caption",
  async (_kind, route, expectedUploadPath) => {
    const uploadedUrls: string[] = [];
    fetch.mockImplementation((path: string, init?: RequestInit) => {
      if (init?.method === "POST" && path.endsWith("/photos/local")) {
        uploadedUrls.push(path);
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "photo-1",
              attachment_id: "att-1",
              media_asset_id: "asset-1",
              display_order: 0,
              original_filename: "field.jpg",
              media_type: "image/jpeg",
              caption: "Bench photo",
              attribution: null,
              deletion_pending: false,
              content_url: "/api/v1/attachments/att-1/content",
              created_at: "2026-12-05T12:00:00Z",
              updated_at: "2026-12-05T12:00:00Z",
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: plantId,
            label: "Scanned specimen",
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      );
    });

    act(() => {
      scanSession.start(route);
    });
    render(
      <AuthContext.Provider value={auth}>
        <NativeScanLayer hash={route} onNavigate={vi.fn()} />
      </AuthContext.Provider>,
    );
    const sheet = screen.getByRole("dialog", { name: "Label scanned" });
    const cameraInput =
      sheet.querySelector<HTMLInputElement>(
        'input[type="file"][capture="environment"]',
      ) ?? undefined;
    expect(cameraInput).toBeDefined();
    if (!cameraInput) throw new Error("expected camera input");

    const user = userEvent.setup();
    const photo = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
      "field.jpg",
      {
        type: "image/jpeg",
      },
    );
    await user.upload(cameraInput, photo);
    expect(
      await within(sheet).findByText("Selected photo: resized-field.jpg"),
    ).toBeVisible();
    await user.type(
      within(sheet).getByLabelText("Caption (optional)"),
      "Bench photo",
    );
    await user.click(within(sheet).getByRole("button", { name: "Save photo" }));

    expect(
      await within(sheet).findByText("Photo added to this item."),
    ).toBeVisible();
    expect(uploadedUrls).toEqual([expectedUploadPath]);
    expect(
      within(sheet).getByRole("button", { name: "Scan next label" }),
    ).toBeVisible();
  },
);

test("post-scan Take photo retries on upload failure and rejects unsupported targets", async () => {
  expect(
    scanTargetToPhotoTarget({
      kind: "stored-material",
      noun: "Stored material",
      recordId: otherId,
      apiPath: `/api/v1/harvests/${plantId}`,
    }),
  ).toBeNull();
  expect(
    scanTargetToPhotoTarget({
      kind: "unknown" as ScanTarget["kind"],
      noun: "Unknown",
      recordId: plantId,
      apiPath: "/api/v1/unknown",
    }),
  ).toBeNull();

  let attempt = 0;
  let failFirst: () => void = () => undefined;
  fetch.mockImplementation((path: string, init?: RequestInit) => {
    if (init?.method === "POST" && path.endsWith("/photos/local")) {
      attempt += 1;
      if (attempt === 1) {
        return new Promise((resolve) => {
          failFirst = () => {
            resolve(
              new Response(JSON.stringify({ detail: "Unavailable" }), {
                status: 503,
                headers: { "Content-Type": "application/json" },
              }),
            );
          };
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            id: "photo-1",
            attachment_id: "att-1",
            media_asset_id: "asset-1",
            display_order: 0,
            original_filename: "field.jpg",
            media_type: "image/jpeg",
            caption: null,
            attribution: null,
            deletion_pending: false,
            content_url: "/api/v1/attachments/att-1/content",
            created_at: "2026-12-05T12:00:00Z",
            updated_at: "2026-12-05T12:00:00Z",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        ),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({ id: plantId, label: "Bench 3 basil" }), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  });

  act(() => {
    scanSession.start(`#/plants/${plantId}`);
  });
  render(
    <AuthContext.Provider value={auth}>
      <NativeScanLayer hash={`#/plants/${plantId}`} onNavigate={vi.fn()} />
    </AuthContext.Provider>,
  );
  const sheet = screen.getByRole("dialog", { name: "Label scanned" });
  const cameraInput =
    sheet.querySelector<HTMLInputElement>('input[type="file"]');
  if (!cameraInput) throw new Error("expected camera input");

  const user = userEvent.setup();
  const photo = new File(
    [new Uint8Array([0xff, 0xd8, 0xff, 0xd9])],
    "field.jpg",
    {
      type: "image/jpeg",
    },
  );
  await user.upload(cameraInput, photo);
  await within(sheet).findByRole("button", { name: "Save photo" });
  clickOutside(sheet);
  await answerDiscard(user, "keep");
  await user.click(within(sheet).getByRole("button", { name: "Save photo" }));
  // Nothing closes the sheet while the photo is being saved.
  clickOutside(sheet);
  expect(screen.getAllByRole("dialog")).toEqual([sheet]);
  await waitFor(() => {
    expect(attempt).toBe(1);
  });
  failFirst();

  const retryButton = await within(sheet).findByRole("button", {
    name: "Retry photo",
  });
  await user.click(retryButton);
  expect(
    await within(sheet).findByText("Photo added to this item."),
  ).toBeVisible();
  expect(attempt).toBe(2);
});

test("field_capture launcher shortcut navigates to #/field-capture?camera=1", async () => {
  (globalThis as CapacitorWindow).Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      QrScanner: {
        scan,
        openAppSettings,
        consumeLaunchAction: () => Promise.resolve({ action: "field_capture" }),
      },
    },
  };
  const onNavigate = vi.fn();
  render(
    <AuthContext.Provider value={auth}>
      <NativeScanLayer hash="#/dashboard" onNavigate={onNavigate} />
    </AuthContext.Provider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(onNavigate).toHaveBeenCalledWith("#/field-capture?camera=1");
});
