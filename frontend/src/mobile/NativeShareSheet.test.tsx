import {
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
import { SHARE_SEARCH_TARGETS } from "./incomingShare";
import { takeSharedPhoto } from "../field-capture/sharedPhoto";
import { NativeShareLayer } from "./NativeShareSheet";

const scanLabelMock = vi.hoisted(() => vi.fn());
vi.mock("./qrScanner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./qrScanner")>();
  return {
    ...actual,
    scanLabel: scanLabelMock,
  };
});

const stagedId = "0190d2a8-0000-7000-8000-000000000099";
const stagedPath = `/data/user/0/io.github.alessandrorossato.florabase/cache/shared-in/${stagedId}.jpg`;
const previewUrl = `https://localhost/_capacitor_file_${stagedPath}`;
const recordId = "0190d2a8-0000-7000-8000-000000000011";

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
}

let auth: AuthContextValue;

beforeEach(async () => {
  auth = (
    await acquireTestAuth({
      session: { user_id: "u", display_name: "Ada" },
      csrfToken: "csrf-token",
    })
  ).auth;
  scanLabelMock.mockReset();
});

afterEach(() => {
  cleanup();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  vi.restoreAllMocks();
});

function installSharePlugin(
  consumeResult: Record<string, unknown>,
  clearPendingShare = vi.fn(() => Promise.resolve()),
) {
  const consumePendingShare = vi.fn(() => Promise.resolve(consumeResult));
  const addListener = vi.fn(() => Promise.resolve({ remove: vi.fn() }));
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    convertFileSrc: (path: string) =>
      `https://localhost/_capacitor_file_${path}`,
    Plugins: {
      IncomingShare: {
        consumePendingShare,
        clearPendingShare,
        deleteCapturedTempFile: vi.fn(() => Promise.resolve()),
        addListener,
      },
    },
  };
  return { consumePendingShare, clearPendingShare, addListener };
}

test("keeps a pending share staged while signed out and opens the sheet after login", async () => {
  const { consumePendingShare } = installSharePlugin({
    id: stagedId,
    filePath: stagedPath,
    filename: "bench-shot.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 2048,
  });

  const unauth: AuthContextValue = {
    ...auth,
    state: { status: "unauthenticated" },
  };
  const { rerender } = render(
    <AuthContext.Provider value={unauth}>
      <NativeShareLayer onNavigate={vi.fn()} />
    </AuthContext.Provider>,
  );

  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(consumePendingShare).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog", { name: "Add shared photo" })).toBeNull();

  rerender(
    <AuthContext.Provider value={auth}>
      <NativeShareLayer onNavigate={vi.fn()} />
    </AuthContext.Provider>,
  );

  expect(
    await screen.findByRole("dialog", { name: "Add shared photo" }),
  ).toBeVisible();
  expect(consumePendingShare).toHaveBeenCalledTimes(1);
});

test("attaches a shared photo via record search with caption, never auto-uploads, and cleans cache", async () => {
  const { clearPendingShare } = installSharePlugin({
    id: stagedId,
    filePath: stagedPath,
    filename: "basil-leaf.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 4096,
  });

  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input) => {
      const url = urlOf(input);
      if (url.startsWith("/api/v1/media-defaults")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              media_default_attribution: "Ada",
              media_default_licence_label: "CC BY 4.0",
              media_default_licence_url:
                "https://creativecommons.org/licenses/by/4.0/",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url.startsWith("/api/v1/search?")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              query: "basil",
              total: 1,
              offset: 0,
              limit: 10,
              groups: [
                {
                  kind: "plant",
                  total: 1,
                  items: [
                    {
                      kind: "plant",
                      id: recordId,
                      title: "Basil mother plant",
                      context: "Ocimum basilicum",
                      href: `#/plants/${recordId}`,
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url === previewUrl) {
        return Promise.resolve(
          new Response(new Blob(["jpeg-bytes"], { type: "image/jpeg" }), {
            status: 200,
          }),
        );
      }
      if (url === `/api/v1/collection-records/plant/${recordId}/photos/local`) {
        return Promise.resolve(
          new Response(JSON.stringify({ id: "photo-1", kind: "local" }), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(new Response("{}", { status: 404 }));
    });

  const onNavigate = vi.fn();
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <NativeShareLayer onNavigate={onNavigate} />
    </AuthContext.Provider>,
  );

  const dialog = await screen.findByRole("dialog", {
    name: "Add shared photo",
  });
  expect(
    within(dialog).getByRole("button", { name: "Save photo" }),
  ).toBeDisabled();
  // Never auto-uploads on open.
  expect(
    fetchMock.mock.calls.some(([u]) => urlOf(u).includes("/photos/local")),
  ).toBe(false);

  await user.type(within(dialog).getByLabelText("Find an item"), "basil");
  const hit = await within(dialog).findByRole("button", {
    name: /Basil mother plant/,
  });
  await user.click(hit);
  await user.type(within(dialog).getByLabelText("Caption"), "Morning sun");
  await user.click(within(dialog).getByRole("button", { name: "Save photo" }));

  await waitFor(() => {
    expect(onNavigate).toHaveBeenCalledWith(`#/plants/${recordId}`);
  });
  expect(clearPendingShare).toHaveBeenCalledWith({ id: stagedId });
});

test("attaches a shared photo to a Plant found via label scan", async () => {
  const { clearPendingShare } = installSharePlugin({
    id: stagedId,
    filePath: stagedPath,
    filename: "scanned-plant.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 3000,
  });
  scanLabelMock.mockResolvedValue({
    kind: "route",
    route: `#/plants/${recordId}`,
  });

  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = urlOf(input);
    if (url.startsWith("/api/v1/media-defaults")) {
      return Promise.resolve(
        new Response(JSON.stringify({}), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url === `/api/v1/plants/${recordId}`) {
      return Promise.resolve(
        new Response(JSON.stringify({ label: "Bench A1 Basil" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    if (url === previewUrl) {
      return Promise.resolve(
        new Response(new Blob(["jpeg"], { type: "image/jpeg" }), {
          status: 200,
        }),
      );
    }
    if (url === `/api/v1/collection-records/plant/${recordId}/photos/local`) {
      return Promise.resolve(
        new Response(JSON.stringify({ id: "photo-2", kind: "local" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  });

  const onNavigate = vi.fn();
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <NativeShareLayer onNavigate={onNavigate} />
    </AuthContext.Provider>,
  );

  const dialog = await screen.findByRole("dialog", {
    name: "Add shared photo",
  });
  await user.click(within(dialog).getByRole("button", { name: "Scan label" }));
  expect(
    await within(dialog).findByText("Selected: Bench A1 Basil"),
  ).toBeVisible();

  await user.click(within(dialog).getByRole("button", { name: "Save photo" }));
  await waitFor(() => {
    expect(onNavigate).toHaveBeenCalledWith(`#/plants/${recordId}`);
  });
  expect(clearPendingShare).toHaveBeenCalledWith({ id: stagedId });
});

test.each(SHARE_SEARCH_TARGETS)(
  "every listed searchable photo target kind (%s) uploads to its collection-records endpoint",
  async (kind) => {
    installSharePlugin({
      id: stagedId,
      filePath: stagedPath,
      filename: "specimen.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 1024,
    });

    const uploadedUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.startsWith("/api/v1/media-defaults")) {
        return Promise.resolve(
          new Response(JSON.stringify({}), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.startsWith("/api/v1/search?")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              query: "rec",
              total: 1,
              offset: 0,
              limit: 10,
              groups: [
                {
                  kind,
                  total: 1,
                  items: [
                    {
                      kind,
                      id: recordId,
                      title: `Target ${kind}`,
                      context: "",
                      href: `#/${kind}/${recordId}`,
                    },
                  ],
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      if (url === previewUrl) {
        return Promise.resolve(
          new Response(new Blob(["jpeg"], { type: "image/jpeg" }), {
            status: 200,
          }),
        );
      }
      if (url.endsWith("/photos/local")) {
        uploadedUrls.push(url);
        return Promise.resolve(
          new Response(JSON.stringify({ id: "p-1", kind: "local" }), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      return Promise.resolve(new Response("{}", { status: 404 }));
    });

    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={auth}>
        <NativeShareLayer onNavigate={vi.fn()} />
      </AuthContext.Provider>,
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Add shared photo",
    });
    await user.type(within(dialog).getByLabelText("Find an item"), "rec");
    await user.click(
      await within(dialog).findByRole("button", { name: `Target ${kind}` }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Save photo" }),
    );

    await waitFor(() => {
      expect(uploadedUrls).toEqual([
        `/api/v1/collection-records/${kind}/${recordId}/photos/local`,
      ]);
    });
  },
);

test.each([
  ["non_image", /not an image/i],
  ["unsupported_format", /JPEG, PNG, and WebP/i],
  ["too_large", /25 MiB/i],
  ["unsupported_uri", /content providers/i],
] as const)(
  "shows a clear refusal notice for rejected share (%s)",
  async (code, pattern) => {
    installSharePlugin({ rejected: code });
    render(
      <AuthContext.Provider value={auth}>
        <NativeShareLayer onNavigate={vi.fn()} />
      </AuthContext.Provider>,
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Add shared photo",
    });
    expect(within(dialog).getByRole("alert")).toHaveTextContent(pattern);
  },
);

test("cancelling the share sheet deletes the staged cache file", async () => {
  const { clearPendingShare } = installSharePlugin({
    id: stagedId,
    filePath: stagedPath,
    filename: "discard-me.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 1024,
  });
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({}), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );

  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <NativeShareLayer onNavigate={vi.fn()} />
    </AuthContext.Provider>,
  );

  const dialog = await screen.findByRole("dialog", {
    name: "Add shared photo",
  });
  await user.type(within(dialog).getByLabelText("Caption"), "Morning sun");
  clickOutside(dialog);
  await answerDiscard(user, "keep");
  expect(clearPendingShare).not.toHaveBeenCalled();
  await user.clear(within(dialog).getByLabelText("Caption"));
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(clearPendingShare).toHaveBeenCalledWith({ id: stagedId });
  expect(screen.queryByRole("dialog", { name: "Add shared photo" })).toBeNull();
});

test("starts a new field capture with the shared photo (MOBILE-UX-001 c)", async () => {
  const { clearPendingShare } = installSharePlugin({
    id: stagedId,
    filePath: stagedPath,
    filename: "field-shot.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 1024,
  });
  vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
    Promise.resolve(
      urlOf(input) === previewUrl
        ? new Response(new Blob(["jpeg"], { type: "image/jpeg" }))
        : new Response(JSON.stringify({}), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
    ),
  );
  const onNavigate = vi.fn();
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <NativeShareLayer onNavigate={onNavigate} />
    </AuthContext.Provider>,
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Add shared photo",
  });
  await user.click(
    within(dialog).getByRole("button", {
      name: "New field capture with this photo",
    }),
  );
  await waitFor(() => {
    expect(onNavigate).toHaveBeenCalledWith("#/field-capture");
  });
  expect(clearPendingShare).toHaveBeenCalledWith({ id: stagedId });
  const handed = takeSharedPhoto();
  expect(handed?.name).toBe("field-shot.jpg");
  expect(takeSharedPhoto()).toBeNull();
});

test("record search waits for a pause in typing before it asks the server", async () => {
  installSharePlugin({
    id: stagedId,
    filePath: stagedPath,
    filename: "basil.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 1024,
  });
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(JSON.stringify({ groups: [], total: 0 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <NativeShareLayer onNavigate={vi.fn()} />
    </AuthContext.Provider>,
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Add shared photo",
  });
  await user.type(within(dialog).getByLabelText("Find an item"), "basil");
  await waitFor(() => {
    expect(
      fetchMock.mock.calls.filter(([input]) =>
        urlOf(input).startsWith("/api/v1/search"),
      ),
    ).toHaveLength(1);
  });
  expect(
    fetchMock.mock.calls
      .map(([input]) => urlOf(input))
      .filter((url) => url.startsWith("/api/v1/search")),
  ).toEqual([expect.stringContaining("q=basil")]);
});
