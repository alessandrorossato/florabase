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
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { dismissTopLayer } from "../components/controlLayers";
import { expectInvalidField } from "../components/form/formTestHelpers";
import {
  applyServerCapabilities,
  resetServerCapabilities,
} from "../mobile/capabilities";
import { acquireTestAuth } from "../test/auth";
import { BotanicalIdentityCover } from "./BotanicalIdentityCover";
import type { BotanicalIdentityCover as Cover } from "../botanical-identities/api";

let auth: AuthContextValue;
beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf-test" })).auth;
});

const identityId = "01900000-0000-7000-8000-000000000501";
const external: Cover = {
  kind: "external",
  id: "01900000-0000-7000-8000-000000000601",
  image_url: "https://images.example.test/flower.jpg",
  source_url: "https://example.test/flower",
  attribution: "Ada Example",
  licence_label: "CC BY 4.0",
  licence_url: "https://creativecommons.org/licenses/by/4.0/",
  created_at: "2026-09-14T08:00:00Z",
  updated_at: "2026-09-14T08:00:00Z",
};
const local: Cover = {
  kind: "local",
  id: "01900000-0000-7000-8000-000000000601",
  attachment_id: "01900000-0000-7000-8000-000000000602",
  original_filename: "flower.png",
  media_type: "image/png",
  deletion_pending: false,
  content_url:
    "/api/v1/attachments/01900000-0000-7000-8000-000000000602/content",
  created_at: "2026-09-14T08:00:00Z",
  updated_at: "2026-09-14T08:00:00Z",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderCover() {
  return render(
    <AuthContext.Provider value={auth}>
      <BotanicalIdentityCover
        csrfToken="csrf-test"
        identityId={identityId}
        identityLabel="Passiflora edulis"
      />
    </AuthContext.Provider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("a new external cover is stored without a privacy step and shown from the stored copy", async () => {
  const assetId = "01900000-0000-7000-8000-000000000603";
  const requests: string[] = [];
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const path = input as string;
      requests.push(`${init?.method ?? "GET"} ${path}`);
      if (path.endsWith("/cover-image/external"))
        return Promise.resolve(
          json({
            ...external,
            media_asset_id: assetId,
            content_url: "/api/v1/attachments/snapshot/content",
          }),
        );
      if (path.endsWith("/content"))
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" })),
        );
      return Promise.resolve(json(null));
    });
  const user = userEvent.setup();
  renderCover();
  await user.click(
    await screen.findByRole("button", { name: "Set cover image" }),
  );
  await user.click(screen.getByRole("button", { name: "Use external image" }));
  const dialog = screen.getByRole("dialog", { name: "Set identity cover" });
  expect(within(dialog).queryByRole("checkbox")).toBeNull();
  expect(dialog).not.toHaveTextContent(/IP address/);
  await user.type(
    within(dialog).getByLabelText("Image URL"),
    external.image_url,
  );
  await user.type(
    within(dialog).getByLabelText("Source/page URL"),
    external.source_url,
  );
  await user.click(within(dialog).getByRole("button", { name: "Save cover" }));

  const image = await screen.findByRole("img", {
    name: "Representative image for Passiflora edulis",
  });
  expect(image.getAttribute("src")).toMatch(/^blob:/);
  expect(requests.join()).not.toContain("save-local-copy");
  expect(requests.every((request) => request.includes(" /api/v1/"))).toBe(true);
  const write = fetch.mock.calls.find(([input]) =>
    (input as string).endsWith("/cover-image/external"),
  );
  expect(JSON.parse(write?.[1]?.body as string)).toMatchObject({
    image_url: external.image_url,
    source_url: external.source_url,
    save_local_copy: true,
  });
  expect(screen.getByText("Ada Example")).toBeVisible();
  expect(screen.getByRole("link", { name: "Source" })).toHaveAttribute(
    "rel",
    "noopener noreferrer",
  );
  expect(
    screen.getByRole("link", { name: "Licence: CC BY 4.0" }),
  ).toHaveAttribute("href", external.licence_url);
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

test("the app saves the cover first and copies it after on an older server, which refuses the new field", async () => {
  olderServer();
  const assetId = "01900000-0000-7000-8000-000000000603";
  const writes: [string, unknown][] = [];
  let copied = false;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path = input as string;
    if (init?.method)
      writes.push([
        path.split("/").slice(-1)[0] ?? "",
        init.body ? JSON.parse(init.body as string) : null,
      ]);
    if (path.endsWith("/save-local-copy")) {
      copied = true;
      return Promise.resolve(json({ id: assetId }));
    }
    if (path.endsWith("/content"))
      return Promise.resolve(new Response(new Blob(["img"])));
    if (path.endsWith("/cover-image") && !copied)
      return Promise.resolve(json(null));
    return Promise.resolve(
      json({
        ...external,
        media_asset_id: assetId,
        content_url: copied ? "/api/v1/attachments/snapshot/content" : null,
      }),
    );
  });
  const user = userEvent.setup();
  renderCover();
  await user.click(
    await screen.findByRole("button", { name: "Set cover image" }),
  );
  await user.click(screen.getByRole("button", { name: "Use external image" }));
  expect(screen.queryByText(/nothing is saved/)).toBeNull();
  await user.type(screen.getByLabelText("Image URL"), external.image_url);
  await user.click(screen.getByRole("button", { name: "Save cover" }));
  expect(
    await screen.findByText("Cover image was saved with a local copy."),
  ).toBeVisible();
  expect(writes).toEqual([
    [
      "external",
      {
        image_url: external.image_url,
        source_url: external.image_url,
        privacy_acknowledged: true,
      },
    ],
    ["save-local-copy", null],
  ]);
});

test.each([false, true])(
  "a cover that is only a link shows a placeholder until its copy is saved (featured: %s)",
  async (featured) => {
    const assetId = "01900000-0000-7000-8000-000000000603";
    let saved = false;
    let attempts = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const path = input as string;
      if (path.endsWith("/save-local-copy")) {
        attempts += 1;
        if (attempts === 1) return Promise.resolve(json({}, 502));
        saved = true;
        return Promise.resolve(json({ id: assetId }));
      }
      if (path.endsWith("/content"))
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" })),
        );
      return Promise.resolve(
        json({
          ...external,
          media_asset_id: assetId,
          content_url: saved ? "/api/v1/attachments/snapshot/content" : null,
        }),
      );
    });
    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={auth}>
        <BotanicalIdentityCover
          featured={featured}
          csrfToken="csrf-test"
          identityId={identityId}
          identityLabel="Passiflora edulis"
        />
      </AuthContext.Provider>,
    );
    expect(
      await screen.findByText(
        "This cover is still only a link. Save a local copy to show it.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("img")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save local copy" }));
    expect(
      await screen.findByText(/could not save a local copy.*still only a link/),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save local copy" }));
    expect(
      (
        await screen.findByRole("img", {
          name: "Representative image for Passiflora edulis",
        })
      ).getAttribute("src"),
    ).toMatch(/^blob:/);
    expect(screen.queryByText(/still only a link/)).toBeNull();
  },
);

test("renders local content lazily, reports breakage, uploads a replacement, and restores focus", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      if (url.endsWith("/content")) {
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          }),
        );
      }
      if (init?.method === "POST") {
        return Promise.resolve(
          json({ ...local, original_filename: "new.png" }),
        );
      }
      return Promise.resolve(json(local));
    });
  const user = userEvent.setup();
  renderCover();
  const image = await screen.findByRole("img", {
    name: "Representative image for Passiflora edulis",
  });
  expect(image.getAttribute("src")).toMatch(/^blob:/);
  expect(image).toHaveAttribute("loading", "lazy");
  fireEvent.error(image);
  expect(
    await screen.findByText(/uploaded cover image is unavailable/i),
  ).toBeVisible();

  const change = screen.getByRole("button", { name: "Change cover" });
  await user.click(change);
  screen.getByRole("dialog", { name: "Change identity cover" });
  await user.keyboard("{Escape}");
  expect(change).toHaveFocus();

  await user.click(change);
  const reopened = screen.getByRole("dialog", {
    name: "Change identity cover",
  });
  const file = new File(["png"], "new.png", { type: "image/png" });
  await user.upload(within(reopened).getByLabelText("Image file"), file);
  const form = reopened.querySelector("form");
  if (!form) throw new Error("Local cover form was not rendered");
  fireEvent.submit(form);
  expect(await screen.findByText("Cover image was saved.")).toBeVisible();
  const upload = fetch.mock.calls.find(
    ([, init]) => init?.method === "POST",
  )?.[1];
  expect(upload?.method).toBe("POST");
  expect(upload?.body).toBeInstanceOf(FormData);
  expect(new Headers(upload?.headers).get("Content-Type")).toBeNull();
});

test("compacts URL-like attribution instead of exposing a raw URL", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    json({
      ...external,
      attribution: "https://photos.example.test/archive/very-long-credit",
    }),
  );
  renderCover();
  expect(await screen.findByText("photos.example.test")).toBeVisible();
  expect(
    screen.queryByText("https://photos.example.test/archive/very-long-credit"),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Source" })).toHaveAttribute(
    "href",
    external.source_url,
  );
});

test("removes only the pending cover reference and retains the media asset", async () => {
  const pending: Cover = {
    ...local,
    deletion_pending: true,
    content_url: null,
  };
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(json(pending))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const user = userEvent.setup();
  renderCover();
  expect(
    await screen.findByText(/local media deletion is pending/i),
  ).toBeVisible();
  expect(screen.queryByRole("img")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry removal" }));
  const dialog = screen.getByRole("dialog", { name: "Remove identity cover?" });
  expect(dialog).toHaveTextContent(
    /removes only the BotanicalIdentity cover reference/i,
  );
  expect(dialog).toHaveTextContent(/collection links remain in the Gallery/i);
  await user.click(
    within(dialog).getByRole("button", { name: "Remove cover" }),
  );
  await waitFor(() => {
    expect(fetch).toHaveBeenLastCalledWith(
      `/api/v1/botanical-identities/${identityId}/cover-image`,
      expect.objectContaining({ method: "DELETE" }),
    );
  });
  expect(
    await screen.findByText(
      "Cover reference removed. Media asset retained in the Gallery.",
    ),
  ).toBeVisible();
});

test("external identity cover prefers its persistent protected local copy", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.endsWith("/content")) {
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    }
    return Promise.resolve(
      json({
        ...external,
        content_url: "/api/v1/attachments/snapshot/content",
        thumbnail_url: "/api/v1/media-assets/snapshot/thumbnail?v=1",
        fetched_at: "2026-10-01T12:00:00Z",
      }),
    );
  });
  renderCover();
  const img = await screen.findByRole("img", {
    name: "Representative image for Passiflora edulis",
  });
  expect(img.getAttribute("src")).toMatch(/^blob:/);
});

test("cover draft dismissal and source switching require explicit discard while preserving values", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(json(null));
  const user = userEvent.setup();
  renderCover();
  await user.click(
    await screen.findByRole("button", { name: "Set cover image" }),
  );
  const outside = { clientX: -10, clientY: -10 };
  fireEvent.click(screen.getByRole("dialog"), outside);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Set cover image" }));
  await user.click(screen.getByRole("button", { name: "Use external image" }));
  const imageUrl = screen.getByLabelText(/Image URL/);
  await user.type(imageUrl, "https://images.example.test/draft.jpg");
  await user.keyboard("{Escape}");
  expect(
    await screen.findByText("Discard unsaved cover changes?"),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Continue editing" }));
  fireEvent.click(screen.getByRole("dialog"), outside);
  expect(
    await screen.findByText("Discard unsaved cover changes?"),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Continue editing" }));
  expect(imageUrl).toHaveValue("https://images.example.test/draft.jpg");
  await user.click(screen.getByRole("button", { name: "Upload local image" }));
  expect(
    await screen.findByText("Discard unsaved cover changes?"),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Continue editing" }));
  expect(imageUrl).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(
    await screen.findByRole("button", { name: "Discard changes" }),
  );
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("an address that cannot be downloaded saves nothing and can be corrected in place", async () => {
  const assetId = "01900000-0000-7000-8000-000000000603";
  const calls: string[] = [];
  let working = false;
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url.endsWith("/cover-image/external"))
      return Promise.resolve(
        working
          ? json({
              ...external,
              media_asset_id: assetId,
              content_url: "/api/v1/attachments/snapshot/content",
            })
          : json(
              {
                detail: {
                  code: "external_fetch_failed",
                  message: "The external image is unavailable. Try again.",
                },
              },
              422,
            ),
      );
    if (url.endsWith("/cover-image")) return Promise.resolve(json(null));
    return Promise.resolve(new Response(new Blob(["img"]), { status: 200 }));
  });
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <BotanicalIdentityCover
        featured
        csrfToken="csrf-test"
        identityId={identityId}
        identityLabel="Passiflora edulis"
      />
    </AuthContext.Provider>,
  );
  await user.click(
    await screen.findByRole("button", { name: "Set cover image" }),
  );
  await user.click(screen.getByRole("button", { name: "Use external image" }));
  const dialog = screen.getByRole("dialog", { name: "Set identity cover" });
  const address = within(dialog).getByLabelText("Image URL");
  await user.type(address, "https://images.example.test/dead.jpg");
  await user.click(within(dialog).getByRole("button", { name: "Save cover" }));
  await expectInvalidField(address, /external image is unavailable/);
  expect(address).toHaveValue("https://images.example.test/dead.jpg");
  expect(screen.queryByText("Not saved locally")).toBeNull();

  working = true;
  await user.clear(address);
  await user.type(address, external.image_url);
  await user.click(within(dialog).getByRole("button", { name: "Save cover" }));
  expect(await screen.findByText("Cover image was saved.")).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls.join()).not.toContain("save-local-copy");
});

test("integrated Manage cover menu closes on outside tap, Escape, and phone Back with focus return", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(json(external));
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <div>
        <BotanicalIdentityCover
          integrated
          csrfToken="csrf-test"
          identityId={identityId}
          identityLabel="Passiflora edulis"
        />
        <button type="button">Outside target</button>
      </div>
    </AuthContext.Provider>,
  );

  const trigger = await screen.findByRole("button", { name: "Manage cover" });
  expect(trigger).toHaveAttribute("aria-expanded", "false");

  // Open -> outside tap closes and restores focus
  await user.click(trigger);
  expect(screen.getByRole("button", { name: "Change cover" })).toBeVisible();
  fireEvent.pointerDown(
    screen.getByRole("button", { name: "Outside target" }),
    { pointerType: "mouse" },
  );
  expect(
    screen.queryByRole("button", { name: "Change cover" }),
  ).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();

  // Open -> Escape closes and restores focus
  await user.click(trigger);
  expect(screen.getByRole("button", { name: "Remove cover" })).toBeVisible();
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("button", { name: "Remove cover" }),
  ).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();

  // Open -> phone Back closes and restores focus
  await user.click(trigger);
  expect(screen.getByRole("button", { name: "Change cover" })).toBeVisible();
  let handled = false;
  act(() => {
    handled = dismissTopLayer();
  });
  expect(handled).toBe(true);
  expect(
    screen.queryByRole("button", { name: "Change cover" }),
  ).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

test("a refused cover names every field at once, and a missing page URL blames the image URL (FORM-VALIDATION-001)", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(json(null));
  const user = userEvent.setup();
  renderCover();
  await user.click(
    await screen.findByRole("button", { name: "Set cover image" }),
  );
  await user.click(screen.getByRole("button", { name: "Save cover" }));
  await expectInvalidField(
    screen.getByLabelText("Image file"),
    /choose a jpeg, png/i,
  );
  await user.click(screen.getByRole("button", { name: "Use external image" }));
  await user.click(screen.getByRole("button", { name: "Save cover" }));
  const url = screen.getByLabelText("Image URL");
  await expectInvalidField(url, "Enter a value.");
  expect(fetch).toHaveBeenCalledTimes(1);

  const refused = "Value error, External image hosts must be public";
  fetch.mockResolvedValueOnce(
    json(
      {
        detail: ["image_url", "source_url"].map((name) => ({
          loc: ["body", name],
          msg: refused,
          type: "value_error",
        })),
      },
      422,
    ),
  );
  await user.type(url, "https://localhost/flower.jpg");
  await user.click(screen.getByRole("button", { name: "Save cover" }));
  await expectInvalidField(url, "External image hosts must be public");
  expect(screen.getByLabelText("Source/page URL")).not.toHaveAttribute(
    "aria-invalid",
  );
});
