import { answerDiscard, clickOutside } from "../test/discard";
import { selectDirectoryFilter } from "../test/directoryFilters";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import * as savedViewsApi from "../saved-views/api";
import {
  applyServerCapabilities,
  resetServerCapabilities,
} from "../mobile/capabilities";
import { acquireTestAuth } from "../test/auth";
import { tileRatio } from "./gallery";
import { MediaScreen } from "./MediaScreen";
import { MediaPicker } from "./MediaPicker";
import { MediaLinker } from "./MediaLinker";
import { MediaPreview } from "./MediaPreview";
import type { MediaAsset, MediaDetail, MediaLink } from "./api";

// PHOTO-RESIZE-001: Media uploads go through the device photo-size helper.
vi.mock("../photos/resizePhoto", () => ({
  resizePhoto: vi.fn((file: File) =>
    Promise.resolve(
      new File(["resized"], `resized-${file.name}`, { type: file.type }),
    ),
  ),
}));

const assetId = "01900000-0000-7000-8000-000000000910";
const recordId = "01900000-0000-7000-8000-000000000911";
const linkId = "01900000-0000-7000-8000-000000000912";
let auth: AuthContextValue;
beforeEach(async () => {
  // The row of saved views loads with the page; these tests answer only the page's own requests.
  vi.spyOn(savedViewsApi, "listSavedViews").mockResolvedValue([]);
  auth = (
    await acquireTestAuth({
      session: {
        user_id: recordId,
        display_name: "Owner",
        canonical_origin: "http://localhost:5173",
      },
      csrfToken: "test-csrf",
    })
  ).auth;
});
function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}
function asset(changes: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: assetId,
    kind: "local",
    title: "Garden image",
    attribution: "Gardener",
    licence_label: null,
    licence_url: null,
    image_url: null,
    source_url: null,
    original_filename: "garden.png",
    media_type: "image/png",
    byte_size: 1024,
    width: 640,
    height: 320,
    fetched_at: null,
    local_copy_cleanup_pending: false,
    deletion_pending: false,
    hidden_from_gallery: false,
    content_url: `/api/v1/attachments/${assetId}/content`,
    thumbnail_url: `/api/v1/media-assets/${assetId}/thumbnail`,
    collection_link_count: 0,
    cover_reference_count: 0,
    can_delete: true,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
    ...changes,
  };
}
function link(changes: Partial<MediaLink> = {}): MediaLink {
  return {
    id: linkId,
    media_asset_id: assetId,
    target_type: "plant",
    target_id: recordId,
    target_label: "Plant A",
    target_url: `#/plants/${recordId}`,
    caption: "In the garden",
    display_order: 2,
    is_primary: false,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
    ...changes,
  };
}
function detail(changes: Partial<MediaDetail> = {}): MediaDetail {
  return { ...asset(), links: [], covers: [], ...changes };
}
function json(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function page(items: MediaAsset[], total = items.length, offset = 0) {
  return { items, total, limit: 24, offset };
}
function mount(node: React.ReactNode) {
  return render(
    <AuthContext.Provider value={auth}>{node}</AuthContext.Provider>,
  );
}
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "#/media");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("Gallery distinguishes source and references, uses thumbnails and filters/paginates", async () => {
  window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
  const external = asset({
    id: recordId,
    kind: "external",
    title: "Remote reference",
    image_url: "https://images.example.test/image.jpg",
    source_url: "https://example.test/source",
    thumbnail_url: null,
    content_url: null,
    original_filename: null,
    media_type: null,
  });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = requestUrl(input);
    if (url.endsWith("/thumbnail") || url.endsWith("/content"))
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    if (url === `/api/v1/media-assets/${assetId}`)
      return Promise.resolve(
        json(detail({ cover_reference_count: 1, can_delete: false })),
      );
    return Promise.resolve(
      json(
        page(
          url.includes("association=unlinked")
            ? [external]
            : [
                asset({ cover_reference_count: 1, can_delete: false }),
                external,
              ],
          30,
          url.includes("offset=24") ? 24 : 0,
        ),
      ),
    );
  });
  const user = userEvent.setup();
  mount(<MediaScreen />);
  await screen.findByRole("link", { name: /Garden image/ });
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    "2 of 30 items",
  );
  const local = screen.getByRole("link", { name: "Garden image" });
  await waitFor(() => {
    expect(local.querySelector("img")?.getAttribute("src")).toMatch(/^blob:/);
  });
  expect(fetch).toHaveBeenCalledWith(
    `/api/v1/media-assets/${assetId}/thumbnail`,
    expect.objectContaining({ credentials: "same-origin" }),
  );
  const remote = screen.getByRole("link", {
    name: "Remote reference Not stored locally",
  });
  expect(remote.querySelector("img")).toBeNull();
  await user.click(screen.getByRole("link", { name: /Garden image/ }));
  expect(
    screen.getByRole("link", { name: "Open media details" }),
  ).toHaveAttribute("href", `#/media/${assetId}`);
  await user.click(screen.getByRole("button", { name: "Close preview" }));
  await selectDirectoryFilter(user, "Item links", "unlinked");
  await waitFor(() => {
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining("association=unlinked"),
      expect.anything(),
    );
  });
  expect(await screen.findByText("1 of 30 items")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Show more" }));
  await waitFor(() => {
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining("offset=24"),
      expect.anything(),
    );
  });
  expect(
    fetch.mock.calls.every(([input]) => requestUrl(input).startsWith("/api/")),
  ).toBe(true);
});

test("cover-only asset cannot be deleted and cover reference is separate from record links", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    json(
      detail({
        cover_reference_count: 1,
        can_delete: false,
        covers: [
          {
            id: linkId,
            botanical_identity_id: recordId,
            label: "Garden species",
            url: `#/identities/${recordId}`,
          },
        ],
      }),
    ),
  );
  mount(<MediaScreen initialId={assetId} />);
  await screen.findByRole("heading", { name: "Garden image" });
  expect(
    screen.getByRole("button", { name: "Delete media asset" }),
  ).toBeDisabled();
  expect(screen.getByText(/Deletion blocked: 0 item links/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Garden species" })).toHaveAttribute(
    "href",
    `#/identities/${recordId}`,
  );
  expect(screen.getByText(/No item links. This asset remains/)).toBeVisible();
});

test.each(["plant", "supplier"] as const)(
  "detail edits %s link context, selects primary and unlinks only the chosen record",
  async (target) => {
    let value = detail({
      collection_link_count: 2,
      can_delete: false,
      links: [
        link({ target_type: target }),
        link({
          id: recordId,
          target_label: "Plant B",
          target_id: linkId,
          caption: "Second plant",
        }),
      ],
    });
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) => {
        const url = requestUrl(input);
        if (init?.method === "PATCH") {
          value.links[0] = {
            ...value.links[0],
            caption: "Changed caption",
            display_order: 7,
          };
          return Promise.resolve(json(value.links[0]));
        }
        if (init?.method === "PUT") {
          value.links[0].is_primary = true;
          return Promise.resolve(
            json({
              kind: "local",
              photo_id: linkId,
              thumbnail_url: asset().thumbnail_url,
            }),
          );
        }
        if (init?.method === "DELETE") {
          value = {
            ...value,
            collection_link_count: 1,
            links: value.links.slice(1),
          };
          return Promise.resolve(new Response(null, { status: 204 }));
        }
        if (url.includes("media-assets")) return Promise.resolve(json(value));
        throw new Error(url);
      });
    const user = userEvent.setup();
    mount(<MediaScreen initialId={assetId} />);
    await screen.findByText("In the garden");
    await user.click(
      screen.getAllByRole("button", { name: "Edit link details" })[0],
    );
    const editor = screen.getByRole("dialog", {
      name: "Edit item link details",
    });
    await user.clear(within(editor).getByLabelText("Caption for this item"));
    await user.type(
      within(editor).getByLabelText("Caption for this item"),
      "Changed caption",
    );
    await user.clear(
      within(editor).getByLabelText("Display order for this item"),
    );
    await user.type(
      within(editor).getByLabelText("Display order for this item"),
      "7",
    );
    clickOutside(editor);
    await answerDiscard(user, "keep");
    await user.click(
      within(editor).getByRole("button", { name: "Save link details" }),
    );
    await screen.findByText("Changed caption");
    expect(fetch).toHaveBeenCalledWith(
      `/api/v1/media-links/${linkId}`,
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ caption: "Changed caption", display_order: 7 }),
      }),
    );
    await user.click(
      screen.getAllByRole("button", { name: "Set as primary" })[0],
    );
    await screen.findByRole("button", { name: "Clear primary" });
    expect(fetch).toHaveBeenCalledWith(
      `/api/v1/collection-records/${target}/${recordId}/primary-photo`,
      expect.objectContaining({ method: "PUT" }),
    );
    await user.click(
      screen.getAllByRole("button", { name: "Unlink from this item" })[0],
    );
    const confirmation = screen.getByRole("dialog", {
      name: "Unlink from this item?",
    });
    expect(
      within(confirmation).getByText(
        /asset, other links and cover references remain/,
      ),
    ).toBeVisible();
    await user.click(
      within(confirmation).getByRole("button", {
        name: "Unlink from this item",
      }),
    );
    await screen.findByText(
      "Item link removed. Media retained in the library.",
    );
    expect(screen.getByRole("link", { name: "Plant B" })).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Plant A" }),
    ).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith(
      `/api/v1/media-assets/${assetId}`,
      expect.objectContaining({ method: "DELETE" }),
    );
  },
);

test("Gallery uploads an unlinked original and keeps failure input recoverable", async () => {
  let saved = false;
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((_input, init) => {
      if (init?.method === "POST") {
        saved = true;
        return Promise.resolve(json(asset(), 201));
      }
      return Promise.resolve(json(page(saved ? [asset()] : [])));
    });
  const user = userEvent.setup();
  mount(<MediaScreen />);
  await screen.findByText(/No media yet\./);
  await user.click(screen.getByRole("button", { name: "Add new media" }));
  const editor = screen.getByRole("dialog", { name: "Add new media" });
  await user.upload(
    within(editor).getByLabelText("Image file"),
    new File(["image"], "garden.png", { type: "image/png" }),
  );
  await user.type(within(editor).getByLabelText("Title"), "Garden image");
  const form = editor.querySelector("form");
  if (!form) throw new Error("Media upload form missing");
  fireEvent.submit(form);
  await screen.findByText("Media asset added to the library.");
  const upload = fetch.mock.calls.find(([, init]) => init?.method === "POST");
  expect(upload?.[0]).toBe("/api/v1/media-assets/local");
  expect(upload?.[1]?.body).toBeInstanceOf(FormData);
  expect((upload?.[1]?.body as FormData).get("file")).toBeInstanceOf(File);
  // The resized file is uploaded, not the original.
  expect(((upload?.[1]?.body as FormData).get("file") as File).name).toBe(
    "resized-garden.png",
  );
  expect(new Headers(upload?.[1]?.headers).get("X-CSRF-Token")).toBe(
    "test-csrf",
  );
  expect(new Headers(upload?.[1]?.headers).get("Content-Type")).toBeNull();
});

test("Link existing picker reuses the asset ID with independent caption/order and duplicate errors", async () => {
  const onLinked = vi.fn();
  let conflict = true;
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((_input, init) =>
      init?.method === "POST"
        ? Promise.resolve(
            conflict
              ? json(
                  {
                    detail: {
                      message: "This record already links to that media asset.",
                    },
                  },
                  409,
                )
              : json(link(), 201),
          )
        : Promise.resolve(json(page([asset()]))),
    );
  const user = userEvent.setup();
  mount(
    <MediaPicker
      target="plant"
      targetId={recordId}
      targetLabel="Plant A"
      onClose={vi.fn()}
      onLinked={onLinked}
    />,
  );
  await user.click(await screen.findByRole("button", { name: /Garden image/ }));
  await user.type(
    screen.getByLabelText("Caption for this item"),
    "Evidence for A",
  );
  clickOutside(screen.getByRole("dialog"));
  await answerDiscard(user, "keep");
  await user.click(screen.getByRole("button", { name: "Link to this item" }));
  await screen.findByText("This record already links to that media asset.");
  expect(onLinked).not.toHaveBeenCalled();
  conflict = false;
  await user.click(screen.getByRole("button", { name: "Link to this item" }));
  await waitFor(() => {
    expect(onLinked).toHaveBeenCalledOnce();
  });
  expect(fetch).toHaveBeenCalledWith(
    `/api/v1/collection-records/plant/${recordId}/media-links`,
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        caption: "Evidence for A",
        display_order: 0,
        media_asset_id: assetId,
      }),
    }),
  );
  expect(
    fetch.mock.calls.some(([, init]) => init?.body instanceof FormData),
  ).toBe(false);
});

test("detail linker supports one-record-at-a-time selection without unsupported targets", async () => {
  const onLinked = vi.fn();
  vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) =>
    Promise.resolve(
      json(
        init?.method === "POST"
          ? link()
          : {
              items: [{ id: recordId, label: "Plant A" }],
              total: 1,
              limit: 20,
              offset: 0,
            },
      ),
    ),
  );
  const user = userEvent.setup();
  mount(<MediaLinker asset={asset()} onClose={vi.fn()} onLinked={onLinked} />);
  await user.click(await screen.findByRole("radio", { name: "Plant A" }));
  expect(screen.getByRole("option", { name: "Supplier" })).toBeInTheDocument();
  expect(
    screen.queryByRole("option", { name: "BotanicalIdentity" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Link media" }));
  await waitFor(() => {
    expect(onLinked).toHaveBeenCalledOnce();
  });
});

test("a link-only reference never offers or loads the remote image", () => {
  const external = asset({
    kind: "external",
    image_url: "https://images.example.test/photo.jpg",
    thumbnail_url: null,
    content_url: null,
  });
  mount(<MediaPreview asset={external} full />);
  expect(screen.getByText("Not stored locally")).toBeVisible();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("a saved external image shows its thumbnail and a loading state until the original arrives", async () => {
  const saved = asset({
    kind: "external",
    image_url: "https://images.example.test/photo.jpg",
  });
  let sendOriginal: (response: Response) => void = () => undefined;
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
    requestUrl(input).endsWith("/content")
      ? new Promise<Response>((resolve) => {
          sendOriginal = resolve;
        })
      : Promise.resolve(
          new Response(new Blob(["thumb"], { type: "image/png" })),
        ),
  );
  const { container } = mount(<MediaPreview asset={saved} full />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading image…");
  expect(screen.queryByText("Not stored locally")).toBeNull();
  await waitFor(() => {
    expect(container.querySelector("img")?.getAttribute("src")).toMatch(
      /^blob:/,
    );
  });
  // The thumbnail only stands in: the image itself is not announced yet.
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Loading image…");

  await waitFor(() => {
    expect(fetch).toHaveBeenCalledWith(saved.content_url, expect.anything());
  });
  sendOriginal(new Response(new Blob(["img"], { type: "image/png" })));
  expect(
    await screen.findByRole("img", { name: "Garden image" }),
  ).toBeVisible();
  expect(screen.queryByRole("status")).toBeNull();
  expect(
    fetch.mock.calls.every(([input]) =>
      requestUrl(input).startsWith("/api/v1/"),
    ),
  ).toBe(true);
});

test("a saved image whose original cannot be read says so instead of loading forever", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
    Promise.resolve(
      requestUrl(input).endsWith("/content")
        ? json({ detail: "Missing" }, 404)
        : new Response(new Blob(["thumb"], { type: "image/png" })),
    ),
  );
  mount(<MediaPreview asset={asset()} full />);
  expect(await screen.findByText("Image unavailable")).toBeVisible();
  expect(screen.queryByText("Loading image…")).toBeNull();
});

test("asset deletion is separate, confirmed and server reference guards stay visible", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((_input, init) =>
      Promise.resolve(
        init?.method === "DELETE"
          ? json(
              {
                detail: {
                  message: "Cannot delete: 1 cover reference remains.",
                },
              },
              409,
            )
          : json(detail()),
      ),
    );
  const user = userEvent.setup();
  mount(<MediaScreen initialId={assetId} />);
  await user.click(
    await screen.findByRole("button", { name: "Delete media asset" }),
  );
  const confirmation = screen.getByRole("dialog", {
    name: "Delete media asset permanently?",
  });
  expect(within(confirmation).getByText(/permanently deleted/)).toBeVisible();
  await user.click(
    within(confirmation).getByRole("button", { name: "Delete media asset" }),
  );
  expect(await within(confirmation).findByRole("alert")).toHaveTextContent(
    "Cannot delete: 1 cover reference remains.",
  );
  expect(fetch).toHaveBeenCalledWith(
    `/api/v1/media-assets/${assetId}`,
    expect.objectContaining({ method: "DELETE" }),
  );
});

test("external detail explicitly saves, refreshes and removes the persistent local copy", async () => {
  const user = userEvent.setup();
  let current = detail({
    kind: "external",
    image_url: "https://images.example.test/image.png",
    source_url: "https://example.test/source",
    content_url: null,
    thumbnail_url: null,
    links: [link()],
    can_delete: false,
  });
  const mutations: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, options?: RequestInit) => {
      const path = requestUrl(input);
      if (path.includes("/thumbnail") || path.endsWith("/content")) {
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          }),
        );
      }
      if (options?.method === "POST") {
        mutations.push(path);
        current = {
          ...current,
          content_url: `/api/v1/attachments/${String(mutations.length)}/content`,
          thumbnail_url: `/api/v1/media-assets/${assetId}/thumbnail?v=${String(mutations.length)}`,
          fetched_at: "2026-10-01T12:00:00Z",
        };
      }
      if (options?.method === "DELETE") {
        mutations.push(path);
        current = {
          ...current,
          content_url: null,
          thumbnail_url: null,
          fetched_at: null,
        };
      }
      return Promise.resolve(json(current));
    }),
  );
  mount(<MediaScreen initialId={assetId} />);
  expect(
    await screen.findByRole("button", { name: "Save local copy" }),
  ).toBeVisible();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Preview once" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save local copy" }));
  expect(
    await screen.findByText("External reference · local copy saved"),
  ).toBeVisible();
  expect(screen.getByText("2026-10-01")).toBeVisible();
  expect((await screen.findByRole("img")).getAttribute("src")).toMatch(
    /^blob:/,
  );
  expect(globalThis.fetch).toHaveBeenCalledWith(
    "/api/v1/attachments/1/content",
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(
    screen.queryByRole("button", { name: "Preview once" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Refresh local copy" }));
  await waitFor(() => {
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/v1/attachments/2/content",
      expect.objectContaining({ credentials: "same-origin" }),
    );
  });
  expect((await screen.findByRole("img")).getAttribute("src")).toMatch(
    /^blob:/,
  );
  await user.click(screen.getByRole("button", { name: "Remove local copy" }));
  const dialog = screen.getByRole("dialog", { name: "Remove local copy?" });
  expect(
    within(dialog).getByText(
      /item links, primary selections and covers remain/,
    ),
  ).toBeVisible();
  await user.click(
    within(dialog).getByRole("button", { name: "Remove local copy" }),
  );
  expect(
    await screen.findByRole("button", { name: "Save local copy" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Plant A" })).toBeVisible();
  expect(mutations).toEqual([
    `/api/v1/media-assets/${assetId}/save-local-copy`,
    `/api/v1/media-assets/${assetId}/refresh-local-copy`,
    `/api/v1/media-assets/${assetId}/local-copy`,
  ]);
});

test("Quick Preview saves an external reference only on request and refreshes gallery and preview", async () => {
  const user = userEvent.setup();
  window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
  const local = asset();
  const alreadySaved = asset({
    id: recordId,
    kind: "external",
    title: "Saved external image",
    image_url: "https://images.example.test/saved.jpg",
    source_url: "https://example.test/saved",
    content_url: `/api/v1/attachments/${recordId}/content`,
    thumbnail_url: `/api/v1/media-assets/${recordId}/thumbnail`,
  });
  const remoteId = "01900000-0000-7000-8000-000000000913";
  let remote = asset({
    id: remoteId,
    kind: "external",
    title: "Unsaved external image",
    image_url: "https://images.example.test/remote.jpg",
    source_url: "https://example.test/remote",
    content_url: null,
    thumbnail_url: null,
    original_filename: null,
    media_type: null,
  });
  const paths: string[] = [];
  const directory =
    "#/media?q=Review+v5&kind=external&association=unlinked&offset=24";
  window.history.replaceState(null, "", directory);
  window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, options?: RequestInit) => {
      const path = requestUrl(input);
      paths.push(path);
      if (path.includes("/thumbnail") || path.endsWith("/content"))
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          }),
        );
      if (path.startsWith("/api/v1/media-assets?"))
        return Promise.resolve(
          json(page([local, alreadySaved, remote], 27, 24)),
        );
      if (path === `/api/v1/media-assets/${remoteId}/save-local-copy`) {
        expect(options?.method).toBe("POST");
        expect(new Headers(options?.headers).get("X-CSRF-Token")).toBe(
          "test-csrf",
        );
        remote = {
          ...remote,
          content_url: `/api/v1/attachments/${remoteId}/content`,
          thumbnail_url: `/api/v1/media-assets/${remoteId}/thumbnail`,
          fetched_at: "2026-10-01T12:00:00Z",
        };
        return Promise.resolve(json(remote));
      }
      const id = path.split("/").at(-1);
      return Promise.resolve(
        json(detail(id === remoteId ? remote : alreadySaved)),
      );
    }),
  );
  mount(<MediaScreen />);
  const localCard = await waitFor(() => {
    const card = document.getElementById(
      `media-asset-${assetId}`,
    ) as HTMLButtonElement | null;
    expect(card).toBeInTheDocument();
    if (!card) throw new Error("Media card did not render");
    return card;
  });
  await user.click(localCard);
  expect(screen.queryByRole("button", { name: "Save local copy" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Close preview" }));
  await user.click(screen.getByRole("link", { name: /Saved external image/ }));
  expect(screen.queryByRole("button", { name: "Save local copy" })).toBeNull();
  expect(screen.queryByText("Protected local copy saved.")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Close preview" }));

  // Select the no-copy asset by its stable gallery button ID, as its title is shared.
  await user.click(
    await screen.findByRole("link", { name: /Unsaved external image/ }),
  );
  const preview = screen.getByRole("dialog", { name: "Quick Preview" });
  expect(
    within(preview).getByText("External reference · not stored locally"),
  ).toBeVisible();
  expect(
    within(preview).queryByRole("button", { name: "Preview once" }),
  ).toBeNull();
  expect(
    within(preview).getByRole("button", { name: "Save local copy" }),
  ).toBeVisible();
  expect(paths).not.toContain("https://images.example.test/remote.jpg");

  await user.click(
    within(preview).getByRole("button", { name: "Save local copy" }),
  );
  expect(
    await within(preview).findByText("Protected local copy saved."),
  ).toBeVisible();
  expect(
    within(preview).getByText("Protected local copy saved."),
  ).toHaveFocus();
  expect((await within(preview).findByRole("img")).getAttribute("src")).toMatch(
    /^blob:/,
  );
  expect(paths).toContain(`/api/v1/attachments/${remoteId}/content`);
  expect(
    within(preview).queryByRole("button", { name: "Save local copy" }),
  ).toBeNull();
  expect(window.location.hash).toBe(directory);
  expect(screen.getByRole("searchbox", { name: "Search media" })).toHaveValue(
    "Review v5",
  );
  await waitFor(() => {
    expect(
      paths.filter((path) => path.startsWith("/api/v1/media-assets?")),
    ).toHaveLength(2);
  });
  expect(preview).toBeVisible();
});

test("Quick Preview prevents duplicate saves and reports retryable save failures", async () => {
  const user = userEvent.setup();
  const remoteId = "01900000-0000-7000-8000-000000000913";
  const remote = asset({
    id: remoteId,
    kind: "external",
    title: "Unsaved external image",
    image_url: "https://images.example.test/remote.jpg",
    source_url: "https://example.test/remote",
    content_url: null,
    thumbnail_url: null,
    original_filename: null,
    media_type: null,
  });
  let resolveSave: ((response: Response) => void) | undefined;
  let saves = 0;
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const path = requestUrl(input);
      if (path.startsWith("/api/v1/media-assets?"))
        return Promise.resolve(json(page([remote])));
      if (path.endsWith("/save-local-copy")) {
        saves += 1;
        return new Promise<Response>((resolve) => {
          resolveSave = resolve;
        });
      }
      if (path.endsWith(remoteId)) return Promise.resolve(json(detail(remote)));
      return Promise.resolve(json(page([remote])));
    }),
  );
  mount(<MediaScreen />);
  await user.click(
    await screen.findByRole("link", { name: /Unsaved external image/ }),
  );
  const save = screen.getByRole("button", { name: "Save local copy" });
  await user.click(save);
  expect(
    await screen.findByRole("button", { name: "Saving local copy…" }),
  ).toBeDisabled();
  await user.dblClick(
    screen.getByRole("button", { name: "Saving local copy…" }),
  );
  expect(saves).toBe(1);
  resolveSave?.(
    json(
      {
        detail: {
          code: "external_fetch_failed",
          message: "The external image is unavailable. Try again.",
        },
      },
      422,
    ),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The external image is unavailable.",
  );
  expect(screen.getByRole("dialog", { name: "Quick Preview" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Save local copy" })).toBeEnabled();
});

test("failed refresh explains the error and keeps the saved image", async () => {
  const user = userEvent.setup();
  const current = detail({
    kind: "external",
    image_url: "https://images.example.test/image.png",
    fetched_at: "2026-10-01T12:00:00Z",
  });
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, options?: RequestInit) =>
      Promise.resolve(
        requestUrl(input).endsWith("/content") ||
          requestUrl(input).includes("/thumbnail")
          ? new Response(new Blob(["img"], { type: "image/png" }), {
              status: 200,
            })
          : options?.method === "POST"
            ? json(
                {
                  detail: {
                    code: "external_fetch_failed",
                    message: "The external image is unavailable. Try again.",
                  },
                },
                422,
              )
            : json(current),
      ),
    ),
  );
  mount(<MediaScreen initialId={assetId} />);
  await user.click(
    await screen.findByRole("button", { name: "Refresh local copy" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The external image is unavailable.",
  );
  expect((await screen.findByRole("img")).getAttribute("src")).toMatch(
    /^blob:/,
  );
});

test("Gallery and Quick Preview use only the protected snapshot of an external asset", async () => {
  const user = userEvent.setup();
  const stored = asset({
    kind: "external",
    image_url: "https://images.example.test/image.png",
    fetched_at: "2026-10-01T12:00:00Z",
  });
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) =>
      Promise.resolve(
        requestUrl(input).endsWith("/content") ||
          requestUrl(input).includes("/thumbnail")
          ? new Response(new Blob(["img"], { type: "image/png" }), {
              status: 200,
            })
          : json(
              requestUrl(input).includes("?") ? page([stored]) : detail(stored),
            ),
      ),
    ),
  );
  mount(<MediaScreen />);
  await user.click(await screen.findByRole("link", { name: /Garden image/ }));
  const preview = await screen.findByRole("dialog", { name: "Quick Preview" });
  expect((await within(preview).findByRole("img")).getAttribute("src")).toMatch(
    /^blob:/,
  );
  expect(globalThis.fetch).toHaveBeenCalledWith(
    stored.content_url,
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(globalThis.fetch).toHaveBeenCalledWith(
    stored.thumbnail_url,
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(
    screen.queryByRole("button", { name: "Preview once" }),
  ).not.toBeInTheDocument();
  expect(
    within(preview).getByText("External reference · local copy saved"),
  ).toBeVisible();
});

test("Target presets compose with source/search/pagination and keep explicit shared contexts", async () => {
  const onlySupplier = asset({
    title: "Supplier only",
    collection_link_count: 1,
  });
  const shared = asset({
    id: recordId,
    title: "Shared Supplier + Plant",
    collection_link_count: 3,
  });
  const onlyPlant = asset({
    id: linkId,
    title: "Plant only",
    collection_link_count: 1,
  });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const params = new URL(requestUrl(input), "http://localhost").searchParams;
    const target = params.get("target");
    const items =
      target === "supplier"
        ? [onlySupplier, shared]
        : target === "collection" || target === "plant"
          ? [shared, onlyPlant]
          : target
            ? []
            : [onlySupplier, shared, onlyPlant];
    return Promise.resolve(json(page(items, items.length)));
  });
  const user = userEvent.setup();
  mount(<MediaScreen />);
  await screen.findByRole("link", { name: /Supplier only/ });
  await user.click(screen.getByRole("button", { name: /^Filters/ }));
  const filter = screen.getByRole("combobox", { name: "Target" });
  expect(
    within(filter).getByRole("option", { name: "Suppliers" }),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Done" }));
  await selectDirectoryFilter(user, "Target", "collection");
  await screen.findByRole("link", { name: /Plant only/ });
  await waitFor(() => {
    expect(
      screen.queryByRole("link", { name: /Supplier only/ }),
    ).not.toBeInTheDocument();
  });
  expect(
    screen.getByRole("link", { name: /Shared Supplier \+ Plant/ }),
  ).toBeInTheDocument();
  await selectDirectoryFilter(user, "Target", "supplier");
  await screen.findByRole("link", { name: /Supplier only/ });
  expect(
    screen.queryByRole("link", { name: /Plant only/ }),
  ).not.toBeInTheDocument();
  await selectDirectoryFilter(user, "Target", "plant");
  await screen.findByRole("link", { name: /Plant only/ });
  expect(
    screen.queryByRole("link", { name: /Supplier only/ }),
  ).not.toBeInTheDocument();
  await selectDirectoryFilter(user, "Target", "seed_lot");
  await screen.findByText("No media match.");
  expect(
    screen.queryByText(/Add a local image or external reference/i),
  ).not.toBeInTheDocument();
  await selectDirectoryFilter(user, "Target", "");
  await screen.findByRole("link", { name: /Supplier only/ });
  await selectDirectoryFilter(user, "Target", "supplier");
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "Shared" },
  });
  await selectDirectoryFilter(user, "Source", "external");
  await waitFor(() => {
    expect(
      fetch.mock.calls.some(([input]) => {
        const p = new URL(requestUrl(input), "http://localhost").searchParams;
        return (
          p.get("query") === "Shared" &&
          p.get("target") === "supplier" &&
          p.get("kind") === "external" &&
          p.get("offset") === "0"
        );
      }),
    ).toBe(true);
  });
});

test("Supplier is available in bounded Link to record choices", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const path = requestUrl(input);
      if (init?.method === "POST")
        return Promise.resolve(
          json(
            link({
              target_type: "supplier",
              target_label: "Review nursery",
              target_url: `#/suppliers/${recordId}`,
            }),
          ),
        );
      return Promise.resolve(
        json({
          items: path.includes("/supplier")
            ? [{ id: recordId, label: "Review nursery" }]
            : [],
          total: path.includes("/supplier") ? 1 : 0,
          limit: 20,
          offset: 0,
        }),
      );
    });
  const linked = vi.fn();
  const user = userEvent.setup();
  mount(<MediaLinker asset={asset()} onClose={vi.fn()} onLinked={linked} />);
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Item type" }),
    "supplier",
  );
  await user.click(
    await screen.findByRole("radio", { name: "Review nursery" }),
  );
  await user.click(screen.getByRole("button", { name: "Link media" }));
  await waitFor(() => {
    expect(linked).toHaveBeenCalled();
  });
  expect(fetch).toHaveBeenCalledWith(
    `/api/v1/collection-records/supplier/${recordId}/media-links`,
    expect.objectContaining({ method: "POST" }),
  );
});

test("exact media detail reports a missing asset with a safe return link", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      json({ detail: { message: "Media asset not found" } }, 404),
    );
  mount(<MediaScreen initialId={assetId} />);
  // SHELL-A11Y-001 UX-30: the shared not-found page, not a bare error.
  expect(
    await screen.findByRole("heading", {
      name: "Media item not found",
      level: 1,
    }),
  ).toBeVisible();
  expect(
    screen.getByText("This media item no longer exists or was deleted."),
  ).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("link", { name: "Back to Media" })).toHaveAttribute(
    "href",
    "#/media",
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("img")).toBeNull();
});

test("exact media detail accepts case-insensitive UUID spelling", async () => {
  const lowerId = "01900000-0000-7000-8000-000000000abc";
  const upperId = lowerId.toUpperCase();
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = requestUrl(input);
    if (url.includes("/thumbnail") || url.endsWith("/content"))
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    return Promise.resolve(json(detail({ id: lowerId })));
  });
  mount(<MediaScreen initialId={upperId} />);
  expect(
    await screen.findByRole("heading", { name: "Garden image" }),
  ).toBeVisible();
  const detailCalls = fetch.mock.calls.filter(
    ([input]) =>
      !requestUrl(input).includes("/thumbnail") &&
      !requestUrl(input).endsWith("/content"),
  );
  expect(detailCalls).toHaveLength(1);
  expect(requestUrl(detailCalls[0]?.[0] ?? "")).toBe(
    `/api/v1/media-assets/${upperId}`,
  );
});

test("invalid media deep link is rejected before an API request", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  mount(<MediaScreen initialId="not-a-uuid" />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This media link has an invalid ID",
  );
  expect(fetch).not.toHaveBeenCalled();
});

test("changing the exact media target cancels a stale detail response", async () => {
  let finishFirst: ((response: Response) => void) | undefined;
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    if (requestUrl(input).endsWith(assetId))
      return new Promise<Response>((resolve) => {
        finishFirst = resolve;
      });
    return Promise.resolve(
      json(detail({ id: recordId, title: "Second target" })),
    );
  });
  const view = mount(<MediaScreen initialId={assetId} />);
  await waitFor(() => {
    expect(finishFirst).toBeDefined();
  });
  view.rerender(
    <AuthContext.Provider value={auth}>
      <MediaScreen initialId={recordId} />
    </AuthContext.Provider>,
  );
  expect(
    await screen.findByRole("heading", { name: "Second target" }),
  ).toBeInTheDocument();
  finishFirst?.(json(detail({ title: "Stale target" })));
  await waitFor(() => {
    expect(screen.queryByRole("heading", { name: "Stale target" })).toBeNull();
  });
});

test.each(["saved", "retry", "retain"] as const)(
  "new external Media editor always saves a local copy with no licence inputs: %s",
  async (outcome) => {
    const { MediaEditor } = await import("./MediaEditor");
    const onSaved = vi.fn<(value: MediaAsset) => void>();
    let created = 0;
    let attempts = 0;
    const reference = asset({
      kind: "external",
      content_url: null,
      thumbnail_url: null,
      image_url: "https://images.example.test/image.jpg",
      source_url: "https://example.test/source",
    });
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      if (requestUrl(input).endsWith("/media-assets/external")) {
        created++;
        return Promise.resolve(json(reference, 201));
      }
      if (requestUrl(input).endsWith("/save-local-copy")) {
        attempts++;
        return Promise.resolve(
          attempts === 1 && ["retry", "retain"].includes(outcome)
            ? json({ detail: "Unavailable" }, 422)
            : json(asset({ kind: "external" })),
        );
      }
      throw new Error(`Unexpected request ${requestUrl(input)}`);
    });
    mount(<MediaEditor onClose={vi.fn()} onSaved={onSaved} />);
    const user = userEvent.setup();
    expect(screen.queryByLabelText(/Attribution/i)).toBeNull();
    expect(screen.queryByLabelText(/Licence/i)).toBeNull();
    await user.click(screen.getByRole("radio", { name: "External reference" }));
    expect(
      screen.queryByRole("checkbox", {
        name: "Save a local copy in Florabase",
      }),
    ).toBeNull();
    expect(screen.queryByLabelText(/Attribution/i)).toBeNull();
    expect(screen.queryByLabelText(/Licence/i)).toBeNull();
    await user.type(
      screen.getByLabelText("Image URL"),
      "https://images.example.test/image.jpg",
    );
    await user.type(
      screen.getByLabelText("Source page URL"),
      "https://example.test/source",
    );
    await user.click(screen.getByRole("button", { name: "Save media" }));
    if (outcome === "retry" || outcome === "retain") {
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "external reference remains saved",
      );
      expect(onSaved).not.toHaveBeenCalled();
      await user.click(
        screen.getByRole("button", {
          name: outcome === "retry" ? "Retry save" : "Keep reference only",
        }),
      );
    }
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
    expect(created).toBe(1);
    expect(attempts).toBe(outcome === "retry" ? 2 : 1);
    expect(onSaved.mock.calls[0][0].content_url).toBe(
      outcome === "retain" ? null : asset().content_url,
    );
  },
);

test("deliberate preview loads one original and exact shared records, Escape restores the card", async () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = requestUrl(input);
    if (url.includes("/thumbnail") || url.endsWith("/content"))
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    return Promise.resolve(
      json(
        url.includes("?")
          ? page([asset()])
          : detail({
              links: [
                link(),
                link({
                  id: recordId,
                  target_label: "Plant B",
                  is_primary: true,
                }),
              ],
            }),
      ),
    );
  });
  const user = userEvent.setup();
  mount(<MediaScreen />);
  const card = await screen.findByRole("link", { name: /Garden image/ });
  expect(
    fetch.mock.calls.filter(([input]) => requestUrl(input).includes("?")),
  ).toHaveLength(1);
  card.focus();
  await user.keyboard("{Enter}");
  const preview = screen.getByRole("dialog", { name: "Quick Preview" });
  expect(
    within(preview).getByRole("button", { name: "Close preview" }),
  ).toHaveFocus();
  expect(
    await within(preview).findByRole("link", { name: "Plant B" }),
  ).toBeVisible();
  expect(
    within(preview).getByText("Plant · Primary image for this item"),
  ).toBeVisible();
  expect((await within(preview).findByRole("img")).getAttribute("src")).toMatch(
    /^blob:/,
  );
  expect(fetch).toHaveBeenCalledWith(
    asset().content_url,
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(
    fetch.mock.calls.filter(
      ([input]) =>
        !requestUrl(input).includes("/thumbnail") &&
        !requestUrl(input).endsWith("/content"),
    ),
  ).toHaveLength(2);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(card).toHaveFocus();
});

test("safe initial Cancel, Escape and retry deletion preserve reference conflict and pending safeguards", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((_input, init) =>
      Promise.resolve(
        init?.method === "DELETE"
          ? json({ detail: { message: "Still referenced" } }, 409)
          : json(detail({ deletion_pending: true })),
      ),
    );
  const user = userEvent.setup();
  mount(<MediaScreen initialId={assetId} />);
  const trigger = await screen.findByRole("button", {
    name: "Retry asset deletion",
  });
  // The page moves the focus to its heading in an effect, just after the first render.
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "Garden image" })).toHaveFocus();
  });
  trigger.focus();
  await user.keyboard("{Enter}");
  let dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  await user.click(
    within(dialog).getByRole("button", { name: "Delete media asset" }),
  );
  expect(await within(dialog).findByRole("alert")).toHaveTextContent(
    "Still referenced",
  );
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(trigger).toHaveFocus();
  expect(
    fetch.mock.calls.filter(([, init]) => init?.method === "DELETE"),
  ).toHaveLength(1);
  expect(screen.queryByRole("img")).toBeNull();
});

test("detail return preserves filters and page, restores initiating card and falls back when absent", async () => {
  const directory =
    "#/media?q=leaf&kind=local&association=linked&target=plant&offset=24";
  window.history.replaceState(
    { mediaFocus: assetId },
    "",
    directory.replace("#/media", `#/media/${assetId}`),
  );
  let exists = true;
  vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
    Promise.resolve(
      json(
        requestUrl(input).includes("?")
          ? page(exists ? [asset()] : [], exists ? 25 : 0, 24)
          : detail(),
      ),
    ),
  );
  const user = userEvent.setup();
  const view = mount(<MediaScreen initialId={assetId} />);
  await screen.findByRole("heading", { name: "Garden image" });
  const back = screen.getByRole("link", { name: "Media" });
  expect(back).toHaveAttribute("href", directory);
  await user.click(back);
  view.rerender(
    <AuthContext.Provider value={auth}>
      <MediaScreen />
    </AuthContext.Provider>,
  );
  const card = await screen.findByRole("link", { name: /Garden image/ });
  await waitFor(() => {
    expect(card).toHaveFocus();
  });
  expect(screen.getByRole("searchbox")).toHaveValue("leaf");
  expect(window.location.hash).toBe(directory);
  expect(screen.getByText("1 of 25 items")).toBeVisible();
  exists = false;
  view.unmount();
  mount(<MediaScreen />);
  await screen.findByText("No media match.");
  // The empty state renders at commit; focus moves to the heading in a passive effect that may
  // flush after findByText resolves (the pattern behind the StoredMaterial race). Wait for the
  // same assertion rather than racing it. Not reproduced in isolation (M6B: 0 of 32 stressed
  // runs); hardened on the code-level mechanism and still tracked.
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "Media" })).toHaveFocus();
  });
});

test("mobile activation carries exact filters and offset straight to details without an inspector", async () => {
  window.history.replaceState(
    null,
    "",
    "#/media?kind=local&target=plant&offset=24",
  );
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: true })),
  );
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    json(page([asset()], 25, 24)),
  );
  const user = userEvent.setup();
  mount(<MediaScreen />);
  await user.click(await screen.findByRole("link", { name: /Garden image/ }));
  expect(window.location.hash).toBe(
    `#/media/${assetId}?kind=local&target=plant&offset=24`,
  );
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("preview failure is recoverable and never loads an external reference", async () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
  const external = asset({
    kind: "external",
    content_url: null,
    thumbnail_url: null,
    image_url: "https://images.example.test/image.jpg",
  });
  let reads = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    if (requestUrl(input).includes("?"))
      return Promise.resolve(json(page([external])));
    return Promise.resolve(
      ++reads === 1
        ? json({ detail: { message: "Unavailable" } }, 503)
        : json(detail(external)),
    );
  });
  const user = userEvent.setup();
  mount(<MediaScreen />);
  await user.click(await screen.findByRole("link", { name: /Garden image/ }));
  const preview = screen.getByRole("dialog");
  expect(await within(preview).findByRole("alert")).toBeVisible();
  await user.click(
    within(preview).getByRole("button", { name: "Retry preview" }),
  );
  expect(
    await within(preview).findByRole("button", { name: "Save local copy" }),
  ).toBeVisible();
  expect(screen.queryByRole("img")).toBeNull();
  await user.click(
    within(preview).getByRole("button", { name: "Close preview" }),
  );
});

test("a deleted last page clamps to the final existing page and safely focuses the heading", async () => {
  window.history.replaceState(
    { mediaFocus: assetId },
    "",
    "#/media?kind=local&offset=24",
  );
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input) =>
      Promise.resolve(
        json(page([], 0, requestUrl(input).includes("offset=24") ? 24 : 0)),
      ),
    );
  mount(<MediaScreen />);
  await screen.findByText("No media match.");
  expect(window.location.hash).toBe("#/media?kind=local");
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "Media" })).toHaveFocus();
  });
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining("offset=0"),
    expect.anything(),
  );
});

test("confirmation success retains filtered directory context without touching other media", async () => {
  window.history.replaceState(null, "", `#/media/${assetId}?q=leaf&kind=local`);
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((_input, init) =>
      Promise.resolve(
        init?.method === "DELETE"
          ? new Response(null, { status: 204 })
          : json(detail()),
      ),
    );
  const user = userEvent.setup();
  mount(<MediaScreen initialId={assetId} />);
  await user.click(
    await screen.findByRole("button", { name: "Delete media asset" }),
  );
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  await user.click(
    within(dialog).getByRole("button", { name: "Delete media asset" }),
  );
  await waitFor(() => {
    expect(window.location.hash).toBe("#/media?q=leaf&kind=local");
  });
  expect(
    fetch.mock.calls
      .filter(([, init]) => init?.method === "DELETE")
      .map(([input]) => input),
  ).toEqual([`/api/v1/media-assets/${assetId}`]);
});

test("a missing thumbnail falls back without trying an original or remote URL", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
  );
  mount(<MediaPreview asset={asset()} />);
  fireEvent.error(await screen.findByRole("img"));
  expect(screen.getByRole("status")).toHaveTextContent("Image unavailable");
  expect(screen.queryByRole("img")).toBeNull();
});

test("closing a loading preview aborts its request and ignores a late detail response", async () => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false })),
  );
  let finish: ((value: Response) => void) | undefined;
  let signal: AbortSignal | null | undefined;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, options) => {
    const url = requestUrl(input);
    if (url.includes("/thumbnail"))
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    if (url.includes("?")) return Promise.resolve(json(page([asset()])));
    signal = options?.signal;
    return new Promise<Response>((resolve) => {
      finish = resolve;
    });
  });
  const user = userEvent.setup();
  mount(<MediaScreen />);
  const card = await screen.findByRole("link", { name: /Garden image/ });
  await user.click(card);
  expect(await screen.findByText("Loading preview…")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Close preview" }));
  expect(signal?.aborted).toBe(true);
  finish?.(json(detail()));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(card).toHaveFocus();
  await waitFor(() => {
    expect(card.querySelector("img")?.getAttribute("src")).toMatch(/^blob:/);
  });
});

test("Open original image streams protected blob to synchronous popup, handles blocker, and closes tab on 401 failure", async () => {
  const user = userEvent.setup();
  const detailValue = detail({
    content_url: `/api/v1/attachments/${assetId}/content`,
    thumbnail_url: `/api/v1/media-assets/${assetId}/thumbnail`,
  });
  let contentStatus = 200;
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = requestUrl(input);
    if (url.includes("/thumbnail")) {
      return Promise.resolve(
        new Response(new Blob(["thumb"], { type: "image/png" }), {
          status: 200,
        }),
      );
    }
    if (url.endsWith("/content")) {
      return Promise.resolve(
        contentStatus === 200
          ? new Response(new Blob(["original"], { type: "image/png" }), {
              status: 200,
            })
          : json({ detail: "Expired" }, contentStatus),
      );
    }
    return Promise.resolve(json(detailValue));
  });

  const popup = {
    opener: window,
    closed: false,
    location: { replace: vi.fn() },
    close: vi.fn(() => {
      popup.closed = true;
    }),
  };
  const openSpy = vi
    .spyOn(window, "open")
    .mockReturnValueOnce(popup as unknown as Window)
    .mockReturnValueOnce(null)
    .mockReturnValueOnce(popup as unknown as Window);

  mount(<MediaScreen initialId={assetId} />);
  const openBtn = await screen.findByRole("button", {
    name: "Open original image",
  });

  // 1. Success opens blank popup synchronously, clears opener, and navigates popup to protected blob URL.
  await user.click(openBtn);
  await waitFor(() => {
    expect(popup.location.replace).toHaveBeenCalledWith(
      expect.stringMatching(/^blob:/),
    );
  });
  expect(openSpy).toHaveBeenCalledWith("", "_blank");
  expect(popup.opener).toBeNull();

  // 2. Popup blocker surfaces clear alert without hitting /content endpoint.
  const callsBeforeBlocker = vi.mocked(globalThis.fetch).mock.calls.length;
  await user.click(openBtn);
  expect(await screen.findByRole("alert")).toHaveTextContent(/Pop-up blocked/i);
  expect(vi.mocked(globalThis.fetch).mock.calls.length).toBe(
    callsBeforeBlocker,
  );

  // 3. HTTP 401 during protected content fetch closes the pre-opened blank tab cleanly.
  popup.closed = false;
  contentStatus = 401;
  await user.click(openBtn);
  await waitFor(() => {
    expect(popup.close).toHaveBeenCalled();
  });
});

test("Sort by asks the server for the chosen order and returns to the first page (UX-SORT-002)", async () => {
  window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
  window.history.replaceState(null, "", "#/media?offset=24");
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = requestUrl(input);
    if (url.endsWith("/thumbnail"))
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    return Promise.resolve(
      json(page([asset()], 30, url.includes("offset=24") ? 24 : 0)),
    );
  });
  const user = userEvent.setup();
  mount(<MediaScreen />);
  await screen.findByRole("link", { name: /Garden image/ });
  const sort = screen.getByRole("combobox", { name: "Sort by" });
  expect(
    within(sort)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual([
    "Default order",
    "Name A–Z",
    "Name Z–A",
    "Newest added first",
    "Oldest added first",
  ]);
  await user.selectOptions(sort, "name");
  await waitFor(() => {
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/media-assets?limit=24&association=all&visibility=shown&sort=name&offset=0",
      expect.anything(),
    );
  });
  expect(window.location.hash).toContain("sort=name");
  expect(window.location.hash).not.toContain("offset=");
});

test("MediaEditor provides Take photo environment capture input and refuses unsupported types", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = requestUrl(input);
    if (url.startsWith("/api/v1/media-defaults"))
      return Promise.resolve(json({}));
    return Promise.resolve(json(page([])));
  });

  const user = userEvent.setup();
  mount(<MediaScreen />);
  await user.click(
    await screen.findByRole("button", { name: "Add new media" }),
  );
  const editor = screen.getByRole("dialog", { name: "Add new media" });
  expect(
    within(editor).getByRole("button", { name: "Take photo" }),
  ).toBeVisible();
  const captureInput = editor.querySelector<HTMLInputElement>(
    'input[type="file"][capture]',
  );
  if (!captureInput) throw new Error("Expected capture input");
  expect(captureInput).toHaveAttribute("accept", "image/*");
  expect(captureInput).toHaveAttribute("capture", "environment");

  const gif = new File(["GIF89a"], "anim.gif", { type: "image/gif" });
  await user.upload(captureInput, gif);
  expect(within(editor).getByRole("alert")).toHaveTextContent(
    /JPEG, PNG, and WebP/i,
  );
});

describe("MEDIA-GALLERY-001", () => {
  const photo = (n: number, value: Partial<MediaAsset> = {}) =>
    asset({
      id: `01900000-0000-7000-8000-${String(n).padStart(12, "0")}`,
      title: `Photo ${String(n)}`,
      created_at: "2026-12-10T12:00:00Z",
      thumbnail_url: null,
      ...value,
    });
  const library = Array.from({ length: 60 }, (_, index) => photo(index + 1));
  /** Answers like the API: a slice of the library. */
  function serve(items = library) {
    return vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = new URL(requestUrl(input), "http://localhost");
      if (!url.pathname.endsWith("/media-assets"))
        return Promise.resolve(json([]));
      const offset = Number(url.searchParams.get("offset"));
      const limit = Number(url.searchParams.get("limit"));
      return Promise.resolve(
        json(page(items.slice(offset, offset + limit), items.length, offset)),
      );
    });
  }
  const listCalls = (fetch: ReturnType<typeof serve>) =>
    fetch.mock.calls
      .map(([input]) => requestUrl(input))
      .filter((url) => url.includes("/media-assets?"));

  test("photos sit under the month they were added, and in one list when sorted by name", async () => {
    serve([
      photo(1),
      photo(2, { created_at: "2026-12-01T12:00:00Z" }),
      photo(3, { created_at: "2026-11-20T12:00:00Z" }),
    ]);
    const user = userEvent.setup();
    mount(<MediaScreen />);
    const december = await screen.findByRole("list", {
      name: "Added in December 2026",
    });
    expect(within(december).getAllByRole("link")).toHaveLength(2);
    expect(
      within(
        screen.getByRole("list", { name: "Added in November 2026" }),
      ).getAllByRole("link"),
    ).toHaveLength(1);
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort by" }),
      "name",
    );
    const all = await screen.findByRole("list", { name: "Media assets" });
    expect(within(all).getAllByRole("link")).toHaveLength(3);
    expect(screen.queryByText(/^Added in/)).toBeNull();
  });

  test("Show more continues the open month, keeps one history entry and ends on the first new photo", async () => {
    const fetch = serve();
    const user = userEvent.setup();
    const entries = window.history.length;
    mount(<MediaScreen />);
    const month = await screen.findByRole("list", {
      name: "Added in December 2026",
    });
    expect(within(month).getAllByRole("link")).toHaveLength(24);
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => {
      expect(within(month).getAllByRole("link")).toHaveLength(48);
    });
    expect(screen.getByRole("button", { name: "Show more" })).toHaveFocus();
    expect(window.location.hash).toBe("#/media?offset=24");
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => {
      expect(within(month).getAllByRole("link")).toHaveLength(60);
    });
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    expect(screen.getByRole("link", { name: "Photo 49" })).toHaveFocus();
    expect(window.history.length).toBe(entries);
    expect(listCalls(fetch)).toHaveLength(3);
  });

  test("a restored address shows every photo up to its page", async () => {
    window.history.replaceState(null, "", "#/media?offset=24");
    const fetch = serve();
    mount(<MediaScreen />);
    expect(await screen.findByRole("link", { name: "Photo 48" })).toBeVisible();
    expect(screen.getAllByRole("link", { name: /^Photo / })).toHaveLength(48);
    expect(listCalls(fetch)).toEqual([
      "/api/v1/media-assets?limit=48&association=all&visibility=shown&offset=0",
    ]);
  });

  test("an address past the end returns to the last page", async () => {
    window.history.replaceState(null, "", "#/media?offset=240");
    serve();
    mount(<MediaScreen />);
    expect(await screen.findByRole("link", { name: "Photo 60" })).toBeVisible();
    expect(window.location.hash).toBe("#/media?offset=48");
  });

  test("a photo that comes back twice is shown once", async () => {
    const fetch = serve();
    const user = userEvent.setup();
    mount(<MediaScreen />);
    await screen.findByRole("link", { name: "Photo 24" });
    // One photo was added meanwhile, so the second page starts one photo earlier.
    fetch.mockResolvedValueOnce(json(page(library.slice(23, 47), 61, 24)));
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await screen.findByRole("link", { name: "Photo 47" });
    expect(screen.getAllByRole("link", { name: "Photo 24" })).toHaveLength(1);
  });

  test("a failed Show more keeps the photos and can be tried again", async () => {
    const fetch = serve();
    const user = userEvent.setup();
    mount(<MediaScreen />);
    await screen.findByRole("link", { name: "Photo 24" });
    fetch.mockResolvedValueOnce(json({}, 503));
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load more photos.",
    );
    expect(screen.getByRole("link", { name: "Photo 1" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("link", { name: "Photo 48" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("tiles take the photo's shape, within limits, and a square without one", () => {
    const shape = (width: number | null, height: number | null) =>
      tileRatio(photo(1, { width, height, thumbnail_url: "/thumbnail" }));
    expect(shape(1600, 1200)).toBeCloseTo(4 / 3);
    expect(shape(6000, 1000)).toBe(3);
    expect(shape(200, 1000)).toBe(0.5);
    expect(shape(null, null)).toBe(1);
    expect(tileRatio(photo(1, { width: 1600, height: 1200 }))).toBe(1);
  });
});

test("adding media and linking it ask before an outside click drops what was entered", async () => {
  const { MediaEditor } = await import("./MediaEditor");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(
    json({ items: [], total: 0, offset: 0, limit: 20 }),
  );
  const user = userEvent.setup();
  for (const [form, field] of [
    [
      (onClose: () => void) => (
        <MediaEditor onClose={onClose} onSaved={vi.fn()} />
      ),
      "Title",
    ],
    [
      (onClose: () => void) => (
        <MediaLinker asset={asset()} onClose={onClose} onLinked={vi.fn()} />
      ),
      "Caption for this item",
    ],
  ] as const) {
    const onClose = vi.fn();
    mount(form(onClose));
    clickOutside(screen.getByRole("dialog"));
    expect(onClose).toHaveBeenCalledOnce();
    await user.type(screen.getByLabelText(field), "Kept");
    clickOutside(screen.getByRole("dialog"));
    await answerDiscard(user, "keep");
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByLabelText(field)).toHaveValue("Kept");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await answerDiscard(user, "discard");
    expect(onClose).toHaveBeenCalledTimes(2);
    cleanup();
  }
});

/** The Android app connected to a server of beta.18, before this function. */
function olderServer() {
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
  };
  applyServerCapabilities({
    capabilities: ["device-auth", "field-capture", "field-capture-drafts"],
    serverVersion: "0.1.0-beta.18",
  });
}
afterEach(() => {
  resetServerCapabilities();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
});

describe("hiding photos from the gallery (MEDIA-HIDE-001)", () => {
  const otherId = "01900000-0000-7000-8000-000000000913";
  /** A small server that keeps each photo's choice and applies the gallery filter. */
  function library(...assets: MediaAsset[]) {
    const changes: unknown[] = [];
    let failing = false;
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = new URL(requestUrl(input), "http://localhost");
      if (/\/(thumbnail|content)$/.test(url.pathname))
        return Promise.resolve(new Response("image"));
      const found = assets.find((item) => url.pathname.endsWith(item.id));
      if (found) {
        if (init?.method === "PATCH") {
          if (failing)
            return Promise.resolve(
              json({ detail: { code: "x", message: "No" } }, 503),
            );
          const change = JSON.parse(init.body as string) as {
            hidden_from_gallery: boolean;
          };
          changes.push(change);
          Object.assign(found, change);
          return Promise.resolve(json(found));
        }
        return Promise.resolve(json({ ...detail(), ...found }));
      }
      const visibility = url.searchParams.get("visibility") ?? "all";
      const items = assets.filter(
        (item) =>
          visibility === "all" ||
          item.hidden_from_gallery === (visibility === "hidden"),
      );
      return Promise.resolve(
        json({
          ...page(items),
          hidden_total: assets.filter((item) => item.hidden_from_gallery)
            .length,
        }),
      );
    });
    return {
      changes,
      fail: (value: boolean) => {
        failing = value;
      },
    };
  }
  beforeEach(() => {
    window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
  });

  test("Quick Preview hides a photo, and the hidden ones can be opened and shown again", async () => {
    const server = library(
      asset({ title: "Seller logo" }),
      asset({ id: otherId, title: "Fig tree" }),
    );
    const user = userEvent.setup();
    mount(<MediaScreen />);
    await user.click(await screen.findByRole("link", { name: /Seller logo/ }));
    await user.click(
      await screen.findByRole("button", { name: "Hide from gallery" }),
    );
    expect(
      await screen.findByText(/Photo hidden from the gallery/),
    ).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: /Seller logo/ })).toBeNull();
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("link", { name: /Fig tree/ })).toBeTruthy();
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("heading", { level: 1 }),
      );
    });

    await user.click(
      screen.getByRole("button", { name: "Show 1 hidden photo" }),
    );
    // The pressed button is gone; the keyboard goes on from the heading.
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { level: 1 }),
    );
    await user.click(
      await screen.findByRole("link", {
        name: /Seller logo.*Hidden from the gallery/,
      }),
    );
    expect(window.location.hash).toBe("#/media?visibility=hidden");
    await user.click(
      await screen.findByRole("button", { name: "Show in gallery" }),
    );
    expect(await screen.findByText("No matching hidden photos.")).toBeTruthy();
    expect(server.changes).toEqual([
      { hidden_from_gallery: true },
      { hidden_from_gallery: false },
    ]);
  });

  test("a failed change keeps the preview open and says so", async () => {
    const server = library(asset({ title: "Seller logo" }));
    server.fail(true);
    const user = userEvent.setup();
    mount(<MediaScreen />);
    await user.click(await screen.findByRole("link", { name: /Seller logo/ }));
    const hide = await screen.findByRole("button", {
      name: "Hide from gallery",
    });
    await user.click(hide);
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    server.fail(false);
    await user.click(hide);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  test("the detail page hides and shows, and says that items keep the photo", async () => {
    const server = library(asset());
    const user = userEvent.setup();
    mount(<MediaScreen initialId={assetId} />);
    await user.click(
      await screen.findByRole("button", { name: "Hide from gallery" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Show in gallery" }),
    );
    expect(
      await screen.findByText("The photo is in the gallery again."),
    ).toBeTruthy();
    expect(server.changes).toHaveLength(2);
  });

  test("when every match is hidden the empty gallery offers them", async () => {
    library(asset({ title: "Seller logo", hidden_from_gallery: true }));
    const user = userEvent.setup();
    mount(<MediaScreen />);
    expect(
      await screen.findByText(
        "All matching photos are hidden from the gallery.",
      ),
    ).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "Show 1 hidden photo" }),
    );
    expect(
      await screen.findByRole("link", { name: /Seller logo/ }),
    ).toBeTruthy();
  });

  test("Link existing still offers hidden photos", async () => {
    library(asset({ title: "Seller logo", hidden_from_gallery: true }));
    mount(
      <MediaPicker
        target="supplier"
        targetId={recordId}
        targetLabel="Nursery"
        onClose={vi.fn()}
        onLinked={vi.fn()}
      />,
    );
    expect((await screen.findAllByText(/Seller logo/)).length).toBeGreaterThan(
      0,
    );
  });

  test("the app offers no hiding on an older server, which refuses the choice", async () => {
    olderServer();
    library(asset({ title: "Fig tree" }));
    window.history.replaceState(null, "", "#/media?visibility=hidden");
    const user = userEvent.setup();
    mount(<MediaScreen />);
    await user.click(await screen.findByRole("link", { name: /Fig tree/ }));
    const preview = await screen.findByRole("dialog");
    await within(preview).findByRole("link", { name: "Open media details" });
    expect(screen.queryByRole("button", { name: /gallery/i })).toBeNull();
    expect(screen.queryByLabelText("Gallery")).toBeNull();
    cleanup();

    mount(<MediaScreen initialId={assetId} />);
    expect(
      await screen.findByRole("heading", { name: "Details" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /gallery/i })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Gallery" })).toBeNull();
  });

  test("search miss never invites a first upload, offers one reset that restores assets, and distinguishes genuine empty library", async () => {
    const existing = asset({ title: "Basil leaf close-up" });
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.includes("/api/v1/media") && url.includes("nonexistent-xyz")) {
        return Promise.resolve(json(page([], 0, 0)));
      }
      if (url.includes("/api/v1/media")) {
        return Promise.resolve(json(page([existing], 1, 0)));
      }
      return Promise.resolve(json([]));
    });
    const user = userEvent.setup();
    mount(<MediaScreen />);
    await screen.findByRole("link", { name: /Basil leaf close-up/ });

    const search = screen.getByRole("searchbox");
    await user.type(search, "nonexistent-xyz");

    expect(await screen.findByText("No media match.")).toBeInTheDocument();
    expect(
      screen.queryByText(/Add a local image or external reference/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add the first media item" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      await screen.findByRole("link", { name: /Basil leaf close-up/ }),
    ).toBeInTheDocument();
    expect(search).toHaveValue("");
  });

  test("scoped combined filters preserve target, kind, association, and visibility on Clear search, while Clear search and filters resets all", async () => {
    const plantPhoto = asset({
      title: "Scoped plant photo",
      kind: "local",
      collection_link_count: 1,
      hidden_from_gallery: true,
    });
    const seenUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.endsWith("/thumbnail") || url.endsWith("/content")) {
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          }),
        );
      }
      if (url.startsWith("/api/v1/media-assets")) {
        seenUrls.push(url);
        const parsed = new URL(url, "http://localhost");
        const q = parsed.searchParams.get("query") ?? "";
        if (q.includes("miss")) {
          return Promise.resolve(json(page([], 0, 0)));
        }
        return Promise.resolve(json(page([plantPhoto], 1, 0)));
      }
      return Promise.resolve(json([]));
    });
    window.history.replaceState(
      null,
      "",
      "#/media?target=plant&kind=local&association=linked&visibility=all",
    );
    const user = userEvent.setup();
    mount(<MediaScreen />);
    await screen.findByRole("link", { name: /Scoped plant photo/ });

    const search = screen.getByRole("searchbox");
    await user.type(search, "miss");
    expect(await screen.findByText("No media match.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      await screen.findByRole("link", { name: /Scoped plant photo/ }),
    ).toBeInTheDocument();
    expect(search).toHaveValue("");
    expect(window.location.hash).toContain("target=plant");
    expect(window.location.hash).toContain("kind=local");
    expect(window.location.hash).toContain("association=linked");
    expect(window.location.hash).toContain("visibility=all");
    const lastAfterSearchClear = seenUrls[seenUrls.length - 1];
    expect(lastAfterSearchClear).toContain("target=plant");
    expect(lastAfterSearchClear).toContain("kind=local");
    expect(lastAfterSearchClear).toContain("association=linked");
    expect(lastAfterSearchClear).toContain("visibility=all");
    expect(lastAfterSearchClear).not.toContain("query=");

    await user.type(search, "miss");
    expect(await screen.findByText("No media match.")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Clear search and filters" }),
    );
    await screen.findByRole("link", { name: /Scoped plant photo/ });
    expect(window.location.hash).not.toContain("target=");
    expect(window.location.hash).not.toContain("kind=");
    expect(window.location.hash).not.toContain("association=");
    expect(window.location.hash).not.toContain("visibility=");
  });

  test("hidden media search miss clears only query and preserves visibility=hidden, while empty hidden scope offers Reset filters", async () => {
    const hiddenPhoto = asset({
      title: "Hidden seedling tag",
      hidden_from_gallery: true,
    });
    let hasHidden = true;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.endsWith("/thumbnail") || url.endsWith("/content")) {
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          }),
        );
      }
      if (url.startsWith("/api/v1/media-assets")) {
        const parsed = new URL(url, "http://localhost");
        const q = parsed.searchParams.get("query") ?? "";
        const vis = parsed.searchParams.get("visibility") ?? "shown";
        if (q.includes("nope")) {
          return Promise.resolve(json(page([], 0, 0)));
        }
        if (vis === "hidden") {
          return Promise.resolve(
            json(hasHidden ? page([hiddenPhoto], 1, 0) : page([], 0, 0)),
          );
        }
        return Promise.resolve(
          json(page([asset({ title: "Public leaf" })], 1, 0)),
        );
      }
      return Promise.resolve(json([]));
    });
    window.history.replaceState(null, "", "#/media?visibility=hidden");
    const user = userEvent.setup();
    mount(<MediaScreen />);
    await screen.findByRole("link", { name: /Hidden seedling tag/ });

    const search = screen.getByRole("searchbox");
    await user.type(search, "nope");
    expect(
      await screen.findByText("No matching hidden photos."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      await screen.findByRole("link", { name: /Hidden seedling tag/ }),
    ).toBeInTheDocument();
    expect(window.location.hash).toContain("visibility=hidden");

    cleanup();
    hasHidden = false;
    window.history.replaceState(null, "", "#/media?visibility=hidden");
    mount(<MediaScreen />);
    expect(
      await screen.findByText("No matching hidden photos."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(
      await screen.findByRole("link", { name: /Public leaf/ }),
    ).toBeInTheDocument();
    expect(window.location.hash).not.toContain("visibility=hidden");
  });

  test("detail to Back preserves scoped media link and subsequent search reset keeps that scope", async () => {
    const scopedPhoto = asset({
      title: "Scoped cutting photo",
      kind: "external",
      collection_link_count: 1,
    });
    const scopedDetail = detail({
      title: "Scoped cutting photo",
      kind: "external",
      collection_link_count: 1,
      links: [link()],
    });
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.endsWith("/thumbnail") || url.endsWith("/content")) {
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          }),
        );
      }
      if (url === `/api/v1/media-assets/${assetId}`) {
        return Promise.resolve(json(scopedDetail));
      }
      if (url.startsWith("/api/v1/media-assets")) {
        const parsed = new URL(url, "http://localhost");
        if ((parsed.searchParams.get("query") ?? "").includes("zero")) {
          return Promise.resolve(json(page([], 0, 0)));
        }
        return Promise.resolve(json(page([scopedPhoto], 1, 0)));
      }
      return Promise.resolve(json([]));
    });
    window.history.replaceState(
      null,
      "",
      "#/media?target=plant&kind=external&association=linked",
    );
    const user = userEvent.setup();
    const { unmount } = mount(<MediaScreen />);
    await screen.findByRole("link", { name: /Scoped cutting photo/ });
    unmount();

    window.history.replaceState(
      null,
      "",
      `#/media/${assetId}?kind=external&association=linked&target=plant`,
    );
    const detailRender = mount(<MediaScreen initialId={assetId} />);
    expect(
      await screen.findByRole("heading", { name: "Scoped cutting photo" }),
    ).toBeInTheDocument();
    const backLink = screen.getByRole("link", { name: "Media" });
    const backHref = backLink.getAttribute("href") ?? "";
    expect(backHref).toContain("#/media?");
    expect(backHref).toContain("kind=external");
    expect(backHref).toContain("association=linked");
    expect(backHref).toContain("target=plant");
    detailRender.unmount();

    window.history.replaceState(null, "", backHref);
    mount(<MediaScreen />);
    await screen.findByRole("link", { name: /Scoped cutting photo/ });
    await user.type(screen.getByRole("searchbox"), "zero");
    expect(await screen.findByText("No media match.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      await screen.findByRole("link", { name: /Scoped cutting photo/ }),
    ).toBeInTheDocument();
    expect(window.location.hash).toContain("target=plant");
    expect(window.location.hash).toContain("kind=external");
    expect(window.location.hash).toContain("association=linked");
  });

  test("read-only viewer sees no first-upload CTA on empty library and can still clear search on scoped miss", async () => {
    auth = (
      await acquireTestAuth({
        session: {
          user_id: recordId,
          display_name: "Demo",
          owner: false,
          demo_readonly: true,
          canonical_origin: "http://localhost:5173",
        },
        csrfToken: "test-csrf",
      })
    ).auth;
    let emptyLibrary = true;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.endsWith("/thumbnail") || url.endsWith("/content")) {
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          }),
        );
      }
      if (url.startsWith("/api/v1/media-assets")) {
        const parsed = new URL(url, "http://localhost");
        if (
          emptyLibrary ||
          (parsed.searchParams.get("query") ?? "").includes("miss")
        ) {
          return Promise.resolve(json(page([], 0, 0)));
        }
        return Promise.resolve(
          json(page([asset({ title: "Demo gallery photo" })], 1, 0)),
        );
      }
      return Promise.resolve(json([]));
    });
    const user = userEvent.setup();
    window.history.replaceState(null, "", "#/media");
    mount(<MediaScreen />);
    expect(await screen.findByText("No media yet.")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add the first media item" }),
    ).not.toBeInTheDocument();

    cleanup();
    emptyLibrary = false;
    window.history.replaceState(null, "", "#/media?target=plant");
    mount(<MediaScreen />);
    await screen.findByRole("link", { name: /Demo gallery photo/ });
    await user.type(screen.getByRole("searchbox"), "miss");
    expect(await screen.findByText("No media match.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(
      await screen.findByRole("link", { name: /Demo gallery photo/ }),
    ).toBeInTheDocument();
    expect(window.location.hash).toContain("target=plant");
  });
});
