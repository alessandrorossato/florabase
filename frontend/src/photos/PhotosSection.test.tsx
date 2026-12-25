import { answerDiscard, clickOutside } from "../test/discard";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { PhotosSection } from "./PhotosSection";
import type { CollectionPhoto, ExternalImage, PrimaryPhoto } from "./api";

const targetId = "01900000-0000-7000-8000-000000000701";
const localId = "01900000-0000-7000-8000-000000000801";
const externalId = "01900000-0000-7000-8000-000000000802";
let auth: AuthContextValue;
beforeEach(async () => {
  auth = (
    await acquireTestAuth({
      session: {
        display_name: "Owner",
        canonical_origin: "http://localhost:5173",
      },
      csrfToken: "csrf-test",
    })
  ).auth;
});

const photos: CollectionPhoto[] = [
  {
    kind: "local",
    display_order: 0,
    id: localId,
    attachment_id: "01900000-0000-7000-8000-000000000901",
    original_filename: "leaf.png",
    media_type: "image/png",
    caption: null,
    attribution: null,
    deletion_pending: false,
    content_url:
      "/api/v1/attachments/01900000-0000-7000-8000-000000000901/content",
    created_at: "2026-09-13T10:00:00Z",
    updated_at: "2026-09-13T10:00:00Z",
  },
  {
    kind: "external",
    display_order: 1,
    id: externalId,
    image_url: "https://images.example.test/specimen.jpg",
    source_url: "https://example.test/specimen",
    attribution: "Ada Example",
    caption: "Flowering specimen",
    created_at: "2026-09-13T11:00:00Z",
    updated_at: "2026-09-13T11:00:00Z",
  },
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function requestPath(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

function renderSection(
  primaryPhoto: PrimaryPhoto | null = null,
  onPrimaryChanged?: (photo: PrimaryPhoto | null) => void,
) {
  return render(
    <AuthContext.Provider value={auth}>
      <PhotosSection
        target="plant"
        targetId={targetId}
        targetLabel="Avocado #1"
        primaryPhoto={primaryPhoto}
        onPrimaryChanged={onPrimaryChanged}
      />
    </AuthContext.Provider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("renders uploaded photos lazily and never loads an external image", async () => {
  Object.defineProperties(window, {
    innerWidth: { configurable: true, value: 390 },
    innerHeight: { configurable: true, value: 844 },
  });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = requestPath(input);
    if (url.endsWith("/thumbnail")) {
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    }
    return Promise.resolve(json(photos));
  });
  renderSection();

  expect(await screen.findByText("Uploaded photo")).toBeVisible();
  const local = await screen.findByRole("img", {
    name: "Photo for Avocado #1",
  });
  expect(local).toHaveAttribute("loading", "lazy");
  expect(local.getAttribute("src")).toMatch(/^blob:/);
  expect(fetch).toHaveBeenCalledWith(
    `/api/v1/collection-photos/local/${localId}/thumbnail`,
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(
    screen.getByText("External reference · not stored locally"),
  ).toBeVisible();
  expect(
    screen.queryByRole("img", { name: "Flowering specimen" }),
  ).not.toBeInTheDocument();
  const source = screen.getByRole("link", { name: "Source: example.test" });
  expect(source).toHaveAttribute("rel", "noopener noreferrer");

  expect(screen.queryByRole("button", { name: "Preview once" })).toBeNull();
  expect(
    fetch.mock.calls.filter(
      ([input]) => !requestPath(input).endsWith("/thumbnail"),
    ),
  ).toHaveLength(1);
});

test("shows an understandable failure state for an uploaded image", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    if (requestPath(input).endsWith("/thumbnail")) {
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    }
    return Promise.resolve(json(photos));
  });
  renderSection();
  const local = await screen.findByRole("img", {
    name: "Photo for Avocado #1",
  });
  local.dispatchEvent(new Event("error"));
  expect(
    await screen.findByText("The uploaded image content is unavailable."),
  ).toBeVisible();
});

test.each([false, true])(
  "primary photo deletion clears displayed designation even if refresh fails: %s",
  async (refreshFails) => {
    let deleted = false;
    const onPrimaryChanged = vi.fn();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation((input, init) => {
        if (init?.method === "PATCH") return Promise.resolve(json(photos[1]));
        if (init?.method === "DELETE") {
          deleted = true;
          return Promise.resolve(new Response(null, { status: 204 }));
        }
        if (typeof input === "string" && input.endsWith("/primary-photo"))
          return refreshFails
            ? Promise.reject(new Error("Primary metadata request failed"))
            : Promise.resolve(json(null));
        return Promise.resolve(json(deleted ? [photos[0]] : photos));
      });
    const user = userEvent.setup();
    renderSection(
      { kind: "external", photo_id: externalId, thumbnail_url: null },
      onPrimaryChanged,
    );
    await screen.findByText("External reference · not stored locally");
    const externalCard = screen
      .getByText("External reference · not stored locally")
      .closest<HTMLElement>("article");
    if (!externalCard) throw new Error("External image card was not rendered");
    await user.click(
      within(externalCard).getByRole("button", { name: "Edit details" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Edit photo details" });
    await user.clear(within(dialog).getByLabelText(/Caption/));
    await user.type(
      within(dialog).getByLabelText(/Caption/),
      "Updated caption",
    );
    const form = dialog.querySelector("form");
    if (!form) throw new Error("External image edit form was not rendered");
    fireEvent.submit(form);
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        `/api/v1/collection-photos/external/${externalId}`,
        expect.objectContaining({
          method: "PATCH",
          credentials: "same-origin",
        }),
      );
    });

    const refreshedCard = screen
      .getByText("External reference · not stored locally")
      .closest<HTMLElement>("article");
    if (!refreshedCard)
      throw new Error("External image card was not refreshed");
    expect(within(refreshedCard).getByText("Primary")).toBeVisible();
    await user.click(
      within(refreshedCard).getByRole("button", {
        name: "Unlink from this item",
      }),
    );
    const removal = screen.getByRole("dialog", {
      name: "Unlink external image reference?",
    });
    expect(removal).toHaveTextContent(
      /media asset, other item links, and identity cover references remain/i,
    );
    await user.click(
      within(removal).getByRole("button", { name: "Unlink from this item" }),
    );
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        `/api/v1/collection-photos/external/${externalId}`,
        expect.objectContaining({ method: "DELETE" }),
      );
    });
    await waitFor(() => {
      expect(onPrimaryChanged).toHaveBeenCalledWith(null);
    });
    expect(screen.queryByText("Primary")).not.toBeInTheDocument();
    expect(
      screen.queryByText("External reference · not stored locally"),
    ).not.toBeInTheDocument();
    if (refreshFails)
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Media was unlinked, but photos could not be refreshed.",
      );
  },
);

test("supports zero-photo state and an accessible upload workflow", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json([]))
    .mockResolvedValueOnce(json(photos[0], 201))
    .mockResolvedValueOnce(json([photos[0]]));
  const user = userEvent.setup();
  renderSection();
  expect(await screen.findByText("No photos yet.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Add new media" }));
  const dialog = screen.getByRole("dialog", { name: "Add new media" });
  expect(within(dialog).queryByLabelText(/attribution/i)).toBeNull();
  expect(within(dialog).queryByLabelText(/licence/i)).toBeNull();
  const file = new File(["png"], "leaf.png", { type: "image/png" });
  await user.upload(within(dialog).getByLabelText("Image file"), file);
  await user.type(within(dialog).getByLabelText(/Caption/), "New leaf");
  const uploadForm = dialog.querySelector("form");
  if (!uploadForm) throw new Error("Photo upload form was not rendered");
  fireEvent.submit(uploadForm);
  expect(await screen.findByText("Photo was added.")).toBeVisible();
  const uploadCall = fetch.mock.calls.find(
    ([, init]) => init?.method === "POST",
  );
  expect(uploadCall?.[1]?.body).toBeInstanceOf(FormData);
  const sent = uploadCall?.[1]?.body as FormData;
  expect(sent.get("attribution")).toBeNull();
  expect(sent.get("licence_label")).toBeNull();
  expect(sent.get("licence_url")).toBeNull();
  expect(uploadCall?.[1]?.headers).toBeInstanceOf(Headers);
  expect((uploadCall?.[1]?.headers as Headers).get("Content-Type")).toBeNull();
});

test("primary selection is explicit and removing designation retains gallery photos", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const path =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (path.endsWith("/primary-photo") && init?.method === "PUT") {
        if (typeof init.body !== "string")
          throw new Error("Primary selection must use a JSON request body");
        const body = JSON.parse(init.body) as {
          kind: string;
          photo_id: string;
        };
        return Promise.resolve(
          json({
            ...body,
            thumbnail_url:
              body.kind === "local"
                ? `/api/v1/collection-photos/local/${body.photo_id}/thumbnail`
                : null,
          }),
        );
      }
      if (path.endsWith("/primary-photo") && init?.method === "DELETE")
        return Promise.resolve(new Response(null, { status: 204 }));
      return Promise.resolve(json(photos));
    });
  const user = userEvent.setup();
  renderSection();
  await screen.findByText("Uploaded photo");
  expect(screen.queryByText("Primary")).not.toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Set local photo as primary" }),
  );
  expect(await screen.findByText("Primary")).toBeVisible();
  expect(fetch).toHaveBeenCalledWith(
    `/api/v1/collection-records/plant/${targetId}/primary-photo`,
    expect.objectContaining({ method: "PUT" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Set Flowering specimen as primary" }),
  );
  expect(screen.getByText("Primary").closest("article")).toHaveTextContent(
    "External reference · not stored locally",
  );
  expect(
    screen.queryByRole("img", { name: "Flowering specimen" }),
  ).not.toBeInTheDocument();
  await user.click(
    screen.getByRole("button", {
      name: "Remove primary designation from Flowering specimen",
    }),
  );
  expect(await screen.findByText(/designation was removed/i)).toBeVisible();
  expect(screen.getAllByRole("article")).toHaveLength(2);
  expect(
    fetch.mock.calls.filter(([, init]) => init?.method === "DELETE"),
  ).toHaveLength(1);
});

test.each(["sowing", "event"] as const)(
  "%s Photos do not expose primary actions",
  async (target) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json(photos));
    render(
      <AuthContext.Provider value={auth}>
        <PhotosSection
          target={target}
          targetId={targetId}
          targetLabel="Evidence"
        />
      </AuthContext.Provider>,
    );
    await screen.findByText("Uploaded photo");
    expect(
      screen.queryByRole("button", { name: /primary/i }),
    ).not.toBeInTheDocument();
  },
);

test("record-linked external media renders its saved local thumbnail without previewing remotely", async () => {
  const stored = photos.map((photo) =>
    photo.kind === "external"
      ? {
          ...photo,
          thumbnail_url: "/api/v1/media-assets/saved/thumbnail?v=1",
          content_url: "/api/v1/attachments/saved/content",
          fetched_at: "2026-10-01T12:00:00Z",
        }
      : photo,
  );
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = requestPath(input);
    if (url.includes("/thumbnail")) {
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    }
    return Promise.resolve(json(stored));
  });
  renderSection();
  const image = await screen.findByRole("img", { name: "Flowering specimen" });
  expect(image.getAttribute("src")).toMatch(/^blob:/);
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/media-assets/saved/thumbnail?v=1",
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(
    screen.queryByRole("button", { name: "Preview once" }),
  ).not.toBeInTheDocument();
});

test("compact attached media retains primary, metadata, details and explicit unlink workflows", async () => {
  const copy = {
    ...photos[1],
    media_asset_id: "asset-copy",
    content_url: "/api/v1/media-assets/asset-copy/content",
    thumbnail_url: "/api/v1/media-assets/asset-copy/thumbnail",
  };
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const path =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (path.endsWith("/primary-photo") && init?.method === "DELETE")
        return Promise.resolve(new Response(null, { status: 204 }));
      if (path.includes("/thumbnail"))
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          }),
        );
      return Promise.resolve(json([photos[0], copy]));
    });
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <PhotosSection
        target="seed_lot"
        targetId={targetId}
        targetLabel="Packet"
        presentation="compact"
        primaryPhoto={{
          kind: "external",
          photo_id: externalId,
          thumbnail_url: copy.thumbnail_url,
        }}
      />
    </AuthContext.Provider>,
  );
  await screen.findByText("Flowering specimen");
  expect(screen.getByRole("region", { name: "Photos" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Photos" })).toHaveClass(
    "sr-only",
  );
  expect(
    screen.queryByText(/Saved copies load from Florabase/),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Choose file" })).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Paste image link" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "From library" })).toBeVisible();
  expect(
    screen.getByRole("link", {
      name: "Open media details for Flowering specimen",
    }),
  ).toHaveAttribute("href", "#/media/asset-copy");
  expect(
    (
      await screen.findByRole("img", { name: "Flowering specimen" })
    ).getAttribute("src"),
  ).toMatch(/^blob:/);
  expect(fetch).toHaveBeenCalledWith(
    copy.thumbnail_url,
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(
    screen.queryByRole("button", { name: "Edit details" }),
  ).not.toBeInTheDocument();
  const imageLink = screen.getByRole("link", {
    name: "Open media details for Flowering specimen",
  });
  imageLink.focus();
  expect(imageLink).toHaveFocus();
  await user.tab();
  expect(
    screen.getByRole("button", { name: "Actions for Flowering specimen" }),
  ).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(
    screen.getByRole("link", { name: "Open media details" }),
  ).toHaveAttribute("href", "#/media/asset-copy");
  await user.click(
    screen.getByRole("button", {
      name: "Remove primary designation from Flowering specimen",
    }),
  );
  expect(
    await screen.findByText(
      "Primary designation was removed. The photo remains in Photos.",
    ),
  ).toBeVisible();
  expect(screen.getByText("Flowering specimen")).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Actions for Flowering specimen" }),
  );
  await user.click(screen.getByRole("button", { name: "Edit details" }));
  const editor = screen.getByRole("dialog", { name: "Edit photo details" });
  expect(within(editor).queryByLabelText(/Attribution/)).toBeNull();
  expect(within(editor).queryByLabelText(/Licence/)).toBeNull();
  await user.click(within(editor).getByRole("button", { name: "Cancel" }));
  await user.click(
    screen.getByRole("button", { name: "Actions for Flowering specimen" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Unlink from this item" }),
  );
  const removal = screen.getByRole("dialog", {
    name: "Unlink external image reference?",
  });
  expect(removal).toHaveTextContent(/retained|remain/i);
  await user.click(within(removal).getByRole("button", { name: "Cancel" }));
  expect(
    fetch.mock.calls.some(
      ([input, init]) =>
        (typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url
        ).includes("/external/") && init?.method === "DELETE",
    ),
  ).toBe(false);
});

const savedExternal = {
  ...photos[1],
  media_asset_id: externalId,
  thumbnail_url: `/api/v1/media-assets/${externalId}/thumbnail?v=saved`,
  content_url: `/api/v1/attachments/${externalId}/content`,
  fetched_at: "2026-10-15T10:00:00Z",
} as ExternalImage;

async function addExternal(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole("button", {
      name: "Add external image",
    }),
  );
  expect(screen.queryByLabelText(/Attribution/i)).toBeNull();
  expect(screen.queryByLabelText(/Licence/i)).toBeNull();
  expect(
    screen.queryByRole("checkbox", { name: "Save a local copy in Florabase" }),
  ).toBeNull();
  await user.type(
    screen.getByLabelText("HTTPS image URL"),
    "https://images.example.test/specimen.jpg",
  );
  await user.type(
    screen.getByLabelText("HTTPS source/page URL"),
    "https://example.test/specimen",
  );
}

test("new external image always saves a local copy with no licence or toggle inputs", async () => {
  let added = false;
  let saved = false;
  const requests: string[] = [];
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const path = requestPath(input);
      requests.push(`${init?.method ?? "GET"} ${path}`);
      if (path.endsWith("/photos/external")) {
        added = true;
        return Promise.resolve(
          json({ ...photos[1], media_asset_id: externalId }, 201),
        );
      }
      if (path.endsWith("/save-local-copy")) {
        expect(new Headers(init?.headers).get("X-CSRF-Token")).toBe(
          "csrf-test",
        );
        saved = true;
        return Promise.resolve(json({ id: externalId }));
      }
      if (path.includes("/thumbnail")) {
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          }),
        );
      }
      return Promise.resolve(
        json(added ? [saved ? savedExternal : photos[1]] : []),
      );
    });
  const user = userEvent.setup();
  renderSection();
  await addExternal(user);
  await user.click(screen.getByRole("button", { name: "Add image" }));
  expect(await screen.findByText("Photo was added.")).toBeVisible();
  expect(
    requests.filter((path) => path.includes("/save-local-copy")),
  ).toHaveLength(1);
  expect(
    (
      await screen.findByRole("img", { name: "Flowering specimen" })
    ).getAttribute("src"),
  ).toMatch(/^blob:/);
  expect(requests).toContain(`GET ${savedExternal.thumbnail_url ?? ""}`);
  expect(
    screen.queryByRole("button", { name: "Preview once" }),
  ).not.toBeInTheDocument();
  expect(
    requests.indexOf(`POST /api/v1/media-assets/${externalId}/save-local-copy`),
  ).toBeGreaterThan(
    requests.indexOf(
      `POST /api/v1/collection-records/plant/${targetId}/photos/external`,
    ),
  );
  expect(
    fetch.mock.calls.every(([input]) =>
      requestPath(input).startsWith("/api/v1/"),
    ),
  ).toBe(true);
});

test("copy failure retains one linked reference and Retry saves it without recreating metadata", async () => {
  let created = 0;
  let copyAttempts = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const path = requestPath(input);
    if (path.endsWith("/photos/external")) {
      created++;
      return Promise.resolve(
        json({ ...photos[1], media_asset_id: externalId }, 201),
      );
    }
    if (path.endsWith("/save-local-copy")) {
      copyAttempts++;
      return Promise.resolve(
        copyAttempts === 1
          ? json({ detail: "Unavailable" }, 422)
          : json({ id: externalId }),
      );
    }
    if (path.endsWith("/primary-photo")) return Promise.resolve(json(null));
    if (path.includes("/thumbnail"))
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    return Promise.resolve(
      json(created ? [copyAttempts > 1 ? savedExternal : photos[1]] : []),
    );
  });
  const user = userEvent.setup();
  renderSection();
  await addExternal(user);
  await user.click(screen.getByRole("button", { name: "Add image" }));
  expect(
    await screen.findByText(
      "External reference saved. Local copy could not be downloaded.",
    ),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Retry save" }));
  expect(await screen.findByText("Local copy saved.")).toBeVisible();
  expect(created).toBe(1);
  expect(copyAttempts).toBe(2);
  expect(
    (
      await screen.findByRole("img", { name: "Flowering specimen" })
    ).getAttribute("src"),
  ).toMatch(/^blob:/);
  expect(
    screen.queryByRole("button", { name: "Preview once" }),
  ).not.toBeInTheDocument();
});

test.each(["standard", "compact"] as const)(
  "an older link-only photo is saved from its own card: %s",
  async (presentation) => {
    let saved = false;
    let attempts = 0;
    let failFirst: () => void = () => undefined;
    const linkOnly = { ...photos[1], media_asset_id: externalId };
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const path = requestPath(input);
      if (path.endsWith("/save-local-copy")) {
        saved = ++attempts > 1;
        if (saved) return Promise.resolve(json({ id: externalId }));
        return new Promise<Response>((resolve) => {
          failFirst = () => {
            resolve(json({ detail: "Unavailable" }, 422));
          };
        });
      }
      if (path.endsWith("/primary-photo")) return Promise.resolve(json(null));
      if (path.includes("/thumbnail"))
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" })),
        );
      return Promise.resolve(json([saved ? savedExternal : linkOnly]));
    });
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={auth}>
        <PhotosSection
          target="seed_lot"
          targetId={targetId}
          targetLabel="Packet"
          presentation={presentation}
        />
      </AuthContext.Provider>,
    );
    const save = await screen.findByRole("button", {
      name: "Save local copy of Flowering specimen",
    });
    expect(screen.queryByRole("img")).toBeNull();
    await user.click(save);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    failFirst();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Local copy could not be downloaded.",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Save local copy of Flowering specimen",
      }),
    );
    expect(await screen.findByText("Local copy saved.")).toBeVisible();
    expect(
      (
        await screen.findByRole("img", { name: "Flowering specimen" })
      ).getAttribute("src"),
    ).toMatch(/^blob:/);
    expect(
      screen.queryByRole("button", { name: /Save local copy/ }),
    ).toBeNull();
    expect(
      fetch.mock.calls.every(([input]) =>
        requestPath(input).startsWith("/api/v1/"),
      ),
    ).toBe(true);
  },
);

test("saved external photos render protected thumbnails after reload without remote preview", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    if (requestPath(input).includes("/thumbnail")) {
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    }
    return Promise.resolve(json([savedExternal]));
  });
  renderSection();
  expect(
    (
      await screen.findByRole("img", { name: "Flowering specimen" })
    ).getAttribute("src"),
  ).toMatch(/^blob:/);
  expect(fetch).toHaveBeenCalledWith(
    savedExternal.thumbnail_url,
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(
    screen.queryByRole("button", { name: "Preview once" }),
  ).not.toBeInTheDocument();
  expect(
    fetch.mock.calls.filter(
      ([input]) => !requestPath(input).includes("/thumbnail"),
    ),
  ).toHaveLength(1);
});

test("empty Photos uses compact detail content and keeps all three media actions", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(json([]));
  renderSection();
  const message = await screen.findByText("No photos yet.");
  expect(message.closest(".detail-empty-message")).toBeInTheDocument();
  expect(message.closest(".empty-state")).toBeNull();
  expect(screen.getByRole("button", { name: "Add new media" })).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Link existing media" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Add external image" }),
  ).toBeVisible();
});

test("Take photo uses environment capture input and refuses unsupported types and >25 MiB files", async () => {
  const urlOf = (input: RequestInfo | URL): string =>
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input) => {
      const url = urlOf(input);
      if (url.endsWith("/photos")) {
        return Promise.resolve(
          new Response("[]", {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.startsWith("/api/v1/media-defaults")) {
        return Promise.resolve(
          new Response("{}", {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        );
      }
      if (url.endsWith("/photos/local")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: "photo-cap-1",
              kind: "local",
              caption: null,
              attribution: null,
              display_order: 0,
              deletion_pending: false,
              media_asset_id: "asset-cap-1",
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 404 }));
    });

  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <PhotosSection
        target="plant"
        targetId="0190d2a8-0000-7000-8000-000000000010"
        targetLabel="Test plant"
      />
    </AuthContext.Provider>,
  );

  await user.click(
    await screen.findByRole("button", { name: "Add new media" }),
  );
  const dialog = screen.getByRole("dialog", { name: "Add new media" });
  expect(
    within(dialog).getByRole("button", { name: "Take photo" }),
  ).toBeVisible();

  const captureInput = dialog.querySelector<HTMLInputElement>(
    'input[type="file"][capture]',
  );
  if (!captureInput) throw new Error("Expected capture input");
  expect(captureInput).toHaveAttribute("accept", "image/*");
  expect(captureInput).toHaveAttribute("capture", "environment");

  const heic = new File(["heic-data"], "IMG_1.heic", { type: "image/heic" });
  await user.upload(captureInput, heic);
  expect(within(dialog).getByRole("alert")).toHaveTextContent(
    /JPEG, PNG, and WebP/i,
  );

  const oversized = new File(["x"], "huge.jpg", { type: "image/jpeg" });
  Object.defineProperty(oversized, "size", { value: 25 * 1024 * 1024 + 1 });
  await user.upload(captureInput, oversized);
  expect(within(dialog).getByRole("alert")).toHaveTextContent(/25 MiB/i);
  expect(
    fetchMock.mock.calls.some(([u]) => urlOf(u).endsWith("/photos/local")),
  ).toBe(false);

  const validPhoto = new File(["jpeg-bytes"], "JPEG_20261204_120000_1.jpg", {
    type: "image/jpeg",
  });
  await user.upload(captureInput, validPhoto);
  expect(
    within(dialog).getByText(/Selected photo: JPEG_20261204_120000_1\.jpg/),
  ).toBeVisible();
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => {
    expect(
      fetchMock.mock.calls.some(([u]) => urlOf(u).endsWith("/photos/local")),
    ).toBe(true);
  });
});

test("compact drop zone validates dropped photos, preselects the dropped file, notifies on multiple drops, and uploads it on save", async () => {
  const fetchMock = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const url = requestPath(input);
      if (url.endsWith("/photos/local") && init?.method === "POST") {
        return Promise.resolve(json(photos[0], 201));
      }
      return Promise.resolve(json([]));
    });

  const user = userEvent.setup();
  const { container } = render(
    <AuthContext.Provider value={auth}>
      <PhotosSection
        target="seed_lot"
        targetId={targetId}
        targetLabel="Packet #1"
        presentation="compact"
      />
    </AuthContext.Provider>,
  );

  await screen.findByText(/Drag photos here/i);
  const dropzone = container.querySelector<HTMLElement>(".photos-dropzone");
  if (!dropzone) throw new Error("Expected compact PhotosDropZone");

  // Invalid file is rejected without opening the dialog
  const invalid = new File(["heic"], "bad.heic", { type: "image/heic" });
  fireEvent.drop(dropzone, { dataTransfer: { files: [invalid] } });
  expect(screen.getByRole("alert")).toHaveTextContent(/JPEG, PNG, and WebP/i);
  expect(
    screen.queryByRole("dialog", { name: "Add new media" }),
  ).not.toBeInTheDocument();

  // Multiple valid files: selects first, shows notice about the rest, opens editor
  const first = new File(["jpg-1"], "packet-front.jpg", { type: "image/jpeg" });
  const second = new File(["jpg-2"], "packet-back.jpg", { type: "image/jpeg" });
  fireEvent.drop(dropzone, { dataTransfer: { files: [first, second] } });

  const dialog = await screen.findByRole("dialog", { name: "Add new media" });
  expect(
    within(dialog).getByText("Selected photo: packet-front.jpg"),
  ).toBeVisible();
  expect(
    screen.getByText(/Selected packet-front\.jpg\. 1 other dropped file/i),
  ).toBeVisible();

  await user.click(within(dialog).getByRole("button", { name: "Save" }));

  await waitFor(() => {
    const uploadCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        requestPath(input).endsWith("/photos/local") && init?.method === "POST",
    );
    expect(uploadCall).toBeDefined();
    const body = uploadCall?.[1]?.body;
    expect(body).toBeInstanceOf(FormData);
    const uploaded = (body as FormData).get("file");
    expect(uploaded).toBeInstanceOf(File);
    expect((uploaded as File).name).toBe("packet-front.jpg");
  });
});

test("the photo form closes on a click outside and asks once something changed", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(json([]));
  const user = userEvent.setup();
  renderSection();
  const add = await screen.findByRole("button", { name: "Add new media" });
  await user.click(add);
  clickOutside(screen.getByRole("dialog"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(add);
  await user.type(screen.getByLabelText(/Caption/), "New leaf");
  clickOutside(screen.getByRole("dialog"));
  await answerDiscard(user, "keep");
  expect(screen.getByLabelText(/Caption/)).toHaveValue("New leaf");
  clickOutside(screen.getByRole("dialog"));
  await answerDiscard(user, "discard");
  expect(screen.queryByRole("dialog")).toBeNull();
  // The next form starts clean.
  await user.click(add);
  clickOutside(screen.getByRole("dialog"));
  expect(screen.queryByRole("dialog")).toBeNull();
});
