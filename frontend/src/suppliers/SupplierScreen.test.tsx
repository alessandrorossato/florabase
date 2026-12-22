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
import * as savedViewsApi from "../saved-views/api";
import { acquireTestAuth } from "../test/auth";
import { SupplierScreen } from "./SupplierScreen";
import { browserBack } from "../test/history";
import { recordRouteProps, useHashRoute } from "../test/hashRoute";

function requestUrl(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

const id = "01900000-0000-7000-8000-000000000911";
const photoId = "01900000-0000-7000-8000-000000000912";
const assetId = "01900000-0000-7000-8000-000000000913";
const thumb = `/api/v1/media-assets/${assetId}/thumbnail`;
let auth: AuthContextValue;
beforeEach(async () => {
  // The row of saved views loads with the page; these tests answer only the page's own requests.
  vi.spyOn(savedViewsApi, "listSavedViews").mockResolvedValue([]);
  auth = (
    await acquireTestAuth({
      session: {
        user_id: id,
        display_name: "Owner",
        canonical_origin: "http://localhost:15174",
      },
      csrfToken: "csrf",
    })
  ).auth;
});
const supplier = {
  id,
  name: "Review nursery",
  kind: "nursery",
  website: null,
  email: null,
  phone: null,
  notes: null,
  retired_at: null,
  created_at: "2026-10-05T10:00:00Z",
  updated_at: "2026-10-05T10:00:00Z",
  primary_photo: { kind: "local", photo_id: photoId, thumbnail_url: thumb },
  usage_counts: {
    seed_lots_active: 1,
    seed_lots_total: 2,
    plants_active: 0,
    plants_total: 0,
    plant_groups_active: 0,
    plant_groups_total: 0,
    direct_records_active: 1,
    direct_records_total: 2,
  },
};
function requestBody(init?: RequestInit): string {
  if (typeof init?.body !== "string") throw new Error("Expected JSON body");
  return init.body;
}
function json(value: unknown) {
  return new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  });
}
function mount(props: Parameters<typeof SupplierScreen>[0] = {}) {
  return render(
    <AuthContext.Provider value={auth}>
      <SupplierScreen {...props} />
    </AuthContext.Provider>,
  );
}
function RoutedSuppliers() {
  const hash = useHashRoute();
  return <SupplierScreen {...recordRouteProps(hash, "suppliers")} />;
}
/** Mount the screen with App-like hash routing, so Edit can reach its `?tab=edit` route. */
function mountRouted(hash: string) {
  window.history.replaceState(null, "", hash);
  return render(
    <AuthContext.Provider value={auth}>
      <RoutedSuppliers />
    </AuthContext.Provider>,
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

test("Supplier directory uses protected thumbnails, neutral absence and direct record navigation", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    if (requestUrl(input) === thumb) {
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    }
    return Promise.resolve(
      json([
        supplier,
        {
          ...supplier,
          id: assetId,
          name: "No image supplier",
          primary_photo: null,
        },
      ]),
    );
  });
  const user = userEvent.setup();
  mount();
  const row = await screen.findByRole("link", { name: "Review nursery" });
  const record = row.closest("li");
  if (!record) throw new Error("Expected a directory record");
  expect(
    (
      await within(record).findByRole("img", {
        name: "Primary photo for Review nursery",
      })
    ).getAttribute("src"),
  ).toMatch(/^blob:/);
  expect(fetch).toHaveBeenCalledWith(
    thumb,
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(screen.getByText("Supplier image placeholder")).toBeVisible();
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  expect(
    within(record).queryByRole("button", { name: /Create or record/ }),
  ).not.toBeInTheDocument();
  await user.click(row);
  expect(window.location.hash).toBe(`#/suppliers/${id}`);
});

test("reference-only Supplier primary does not contact its external host", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
    json([
      {
        ...supplier,
        primary_photo: {
          kind: "external",
          photo_id: photoId,
          thumbnail_url: null,
        },
      },
    ]),
  );
  mount();
  await screen.findByRole("link", { name: /Review nursery/ });
  expect(
    screen.queryByRole("img", {
      name: /Primary photo|Source primary photo|Cover/,
    }),
  ).not.toBeInTheDocument();
  expect(
    fetch.mock.calls.every(([url]) =>
      requestUrl(url).startsWith("/api/v1/suppliers"),
    ),
  ).toBe(true);
});

test("Supplier detail exposes compact Photos actions and updates/clears its representative image", async () => {
  let primary: object | null = supplier.primary_photo;
  let photos = [
    {
      kind: "local",
      id: photoId,
      media_asset_id: assetId,
      display_order: 0,
      attachment_id: assetId,
      original_filename: "supplier.png",
      media_type: "image/png",
      caption: "Representative",
      attribution: null,
      deletion_pending: false,
      content_url: `/api/v1/attachments/${assetId}/content`,
      created_at: supplier.created_at,
      updated_at: supplier.updated_at,
    },
  ];
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const path = requestUrl(input);
      if (path === thumb) {
        return Promise.resolve(
          new Response(new Blob(["img"], { type: "image/png" }), {
            status: 200,
          }),
        );
      }
      if (path.endsWith("/primary-photo")) {
        if (init?.method === "DELETE") primary = null;
        else if (init?.method === "PUT") primary = supplier.primary_photo;
        return Promise.resolve(
          init?.method === "DELETE"
            ? new Response(null, { status: 204 })
            : json(primary),
        );
      }
      if (path.endsWith(`/local/${photoId}`) && init?.method === "DELETE") {
        photos = [];
        primary = null;
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (path.endsWith("/photos")) return Promise.resolve(json(photos));
      if (path === `/api/v1/suppliers/${id}`)
        return Promise.resolve(
          json({
            ...supplier,
            seed_lots: [],
            plants: [],
            plant_groups: [],
            recent_acquisitions: [],
          }),
        );
      return Promise.resolve(json([supplier]));
    });
  const user = userEvent.setup();
  mount({ initialId: id, initialTab: "photos" });
  await screen.findByRole("heading", { name: "Review nursery" });
  expect(
    (
      await screen.findByRole("img", {
        name: "Primary photo for Review nursery",
      })
    ).getAttribute("src"),
  ).toMatch(/^blob:/);
  expect(fetch).toHaveBeenCalledWith(
    thumb,
    expect.objectContaining({ credentials: "same-origin" }),
  );
  for (const name of ["Choose file", "Paste image link", "From library"])
    expect(await screen.findByRole("button", { name })).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Actions for Representative" }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: "Remove primary designation from Representative",
    }),
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("img", { name: "Primary photo for Review nursery" }),
    ).not.toBeInTheDocument();
  });
  await user.click(
    screen.getByRole("button", { name: "Actions for Representative" }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: "Set Representative as primary",
    }),
  );
  await screen.findByRole("img", { name: "Primary photo for Review nursery" });
  const primaryCall = fetch.mock.calls.find(
    ([path, init]) =>
      requestUrl(path).endsWith("/primary-photo") && init?.method === "PUT",
  );
  expect(primaryCall).toBeDefined();
  expect(new Headers(primaryCall?.[1]?.headers).get("X-CSRF-Token")).toBe(
    "csrf",
  );
  await user.click(
    screen.getByRole("button", { name: "Actions for Representative" }),
  );
  await user.click(
    screen.getByRole("button", { name: "Unlink from this item" }),
  );
  const dialog = screen.getByRole("dialog");
  await user.click(
    within(dialog).getByRole("button", { name: "Unlink from this item" }),
  );
  await screen.findByText("No photos yet.");
  expect(
    screen.queryByRole("img", { name: "Primary photo for Review nursery" }),
  ).not.toBeInTheDocument();
});

test("Direct edit URL opens the editor from the loaded detail while directory is empty", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
    Promise.resolve(
      json(
        requestUrl(input) === "/api/v1/suppliers"
          ? []
          : {
              ...supplier,
              seed_lots: [],
              plants: [],
              plant_groups: [],
              recent_acquisitions: [],
            },
      ),
    ),
  );
  const user = userEvent.setup();
  mount({ initialId: id, initialTab: "edit" });
  // TaskDialog commits its form before showModal() makes the dialog accessible.
  const dialog = await screen.findByRole("dialog", {
    name: "Edit Review nursery",
  });
  expect(within(dialog).getByLabelText("Name")).toHaveValue("Review nursery");
  expect(
    screen.getByRole("heading", {
      level: 1,
      name: "Review nursery",
      hidden: true,
    }),
  ).toBeInTheDocument();
  fireEvent.change(within(dialog).getByLabelText("Name"), {
    target: { value: "Corrected nursery" },
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Save supplier" }),
  );
  await waitFor(() => {
    expect(fetch).toHaveBeenCalledWith(
      `/api/v1/suppliers/${id}`,
      expect.objectContaining({ method: "PUT" }),
    );
  });
});

test("leaving the direct edit URL closes the inline editor and restores its heading", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
    Promise.resolve(
      json(
        requestUrl(input) === "/api/v1/suppliers"
          ? [supplier]
          : {
              ...supplier,
              seed_lots: [],
              plants: [],
              plant_groups: [],
              recent_acquisitions: [],
            },
      ),
    ),
  );
  const { rerender } = mount({ initialId: id, initialTab: "edit" });
  await screen.findByDisplayValue("Review nursery");
  rerender(
    <AuthContext.Provider value={auth}>
      <SupplierScreen initialId={id} />
    </AuthContext.Provider>,
  );
  await waitFor(() => {
    expect(
      screen.queryByDisplayValue("Review nursery"),
    ).not.toBeInTheDocument();
  });
  const heading = screen.getByRole("heading", { name: "Review nursery" });
  await waitFor(() => {
    expect(heading).toHaveFocus();
  });
});

test("New supplier uses the full-width creation panel and saves a new record", async () => {
  const createdId = "01900000-0000-7000-8000-000000000914";
  let created: object | null = null;
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      if (
        requestUrl(input) === "/api/v1/suppliers" &&
        init?.method === "POST"
      ) {
        created = { ...supplier, id: createdId, name: "New nursery" };
        return Promise.resolve(json(created));
      }
      return Promise.resolve(json(created ? [supplier, created] : [supplier]));
    });
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole("button", { name: "New supplier" }));
  expect(window.location.hash).toBe("#/suppliers?action=create");
  expect(
    screen.getByRole("heading", { name: "Add supplier", level: 2 }),
  ).toBeVisible();
  expect(screen.getByLabelText("Name")).toBeRequired();
  // PROD-FIX-001: creation shows only the form; the directory and its results are hidden.
  expect(
    screen.queryByRole("heading", { name: "Supplier directory" }),
  ).toBeNull();
  expect(document.querySelector(".supplier-master")).toHaveAttribute("hidden");
  expect(document.querySelector(".supplier-master-detail")).toHaveClass(
    "is-detail-view",
  );
  await user.type(screen.getByLabelText("Name"), "New nursery");
  await user.click(screen.getByRole("button", { name: "Add supplier" }));
  await waitFor(() => {
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/suppliers",
      expect.objectContaining({ method: "POST" }),
    );
  });
  const post = fetch.mock.calls.find(
    ([path, init]) =>
      requestUrl(path) === "/api/v1/suppliers" && init?.method === "POST",
  );
  expect(new Headers(post?.[1]?.headers).get("X-CSRF-Token")).toBe("csrf");
  expect(JSON.parse(requestBody(post?.[1]))).toMatchObject({
    name: "New nursery",
    kind: "seller",
  });
  expect(
    await screen.findByRole("link", { name: "New nursery" }),
  ).toBeVisible();
});

test("New supplier Cancel and Back return to the directory and its create action", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(json([supplier]));
  const user = userEvent.setup();
  const { rerender } = mount();
  await user.click(await screen.findByRole("button", { name: "New supplier" }));
  expect(window.location.hash).toBe("#/suppliers?action=create");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(window.location.hash).toBe("#/suppliers");
  });
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "New supplier" })).toHaveFocus();
  });

  await user.click(screen.getByRole("button", { name: "New supplier" }));
  rerender(
    <AuthContext.Provider value={auth}>
      <SupplierScreen startCreating />
    </AuthContext.Provider>,
  );
  await browserBack();
  rerender(
    <AuthContext.Provider value={auth}>
      <SupplierScreen />
    </AuthContext.Provider>,
  );
  expect(window.location.hash).toBe("#/suppliers");
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "New supplier" })).toHaveFocus();
  });
  expect(
    screen.queryByRole("heading", { name: "Add supplier" }),
  ).not.toBeInTheDocument();
});

test("Supplier direct Edit opens a modal, saves with PUT and returns focus", async () => {
  let current = { ...supplier };
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const path = requestUrl(input);
      if (path === `/api/v1/suppliers/${id}` && init?.method === "PUT") {
        const body = JSON.parse(requestBody(init)) as { name: string };
        current = { ...current, name: body.name };
        return Promise.resolve(json(current));
      }
      if (path === `/api/v1/suppliers/${id}`)
        return Promise.resolve(
          json({
            ...current,
            seed_lots: [],
            plants: [],
            plant_groups: [],
            recent_acquisitions: [],
          }),
        );
      return Promise.resolve(json([current]));
    });
  const user = userEvent.setup();
  mountRouted(`#/suppliers/${id}`);
  const trigger = await screen.findByRole("button", {
    name: "Edit supplier",
  });
  await user.click(trigger);
  expect(window.location.hash).toBe(`#/suppliers/${id}?tab=edit`);
  const dialog = screen.getByRole("dialog", { name: "Edit Review nursery" });
  expect(document.querySelector(".collection-context-page")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  await waitFor(() => {
    expect(
      within(dialog).getByRole("link", { name: "Suppliers" }),
    ).toHaveFocus();
  });
  fireEvent.change(within(dialog).getByLabelText("Name"), {
    target: { value: "Corrected nursery" },
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Save supplier" }),
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: /Edit / }),
    ).not.toBeInTheDocument();
  });
  const put = fetch.mock.calls.find(
    ([path, init]) =>
      requestUrl(path) === `/api/v1/suppliers/${id}` && init?.method === "PUT",
  );
  expect(new Headers(put?.[1]?.headers).get("X-CSRF-Token")).toBe("csrf");
  expect(JSON.parse(requestBody(put?.[1]))).toMatchObject({
    name: "Corrected nursery",
  });
  expect(
    screen.getByRole("heading", { level: 1, name: "Corrected nursery" }),
  ).toBeVisible();
  await waitFor(() => {
    expect(window.location.hash).toBe(`#/suppliers/${id}`);
  });
  await waitFor(() => {
    expect(
      screen.getByRole("heading", { level: 1, name: "Corrected nursery" }),
    ).toHaveFocus();
  });
});

test("Contextual edit guards dirty dismissal, closes on outside click and Escape, and restores focus", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const path = requestUrl(input);
    return Promise.resolve(
      json(
        path === `/api/v1/suppliers/${id}`
          ? {
              ...supplier,
              seed_lots: [],
              plants: [],
              plant_groups: [],
              recent_acquisitions: [],
            }
          : [supplier],
      ),
    );
  });
  const user = userEvent.setup();
  mountRouted(`#/suppliers/${id}`);
  const trigger = await screen.findByRole("button", {
    name: "Edit supplier",
  });
  await user.click(trigger);
  let dialog = screen.getByRole("dialog", { name: "Edit Review nursery" });
  fireEvent.change(within(dialog).getByLabelText("Name"), {
    target: { value: "Draft nursery" },
  });
  await user.keyboard("{Escape}");
  const discard = screen.getByRole("dialog", {
    name: "Discard unsaved supplier changes?",
  });
  await user.click(
    within(discard).getByRole("button", { name: "Continue editing" }),
  );
  expect(
    screen.getByRole("dialog", { name: "Edit Review nursery" }),
  ).toBeInTheDocument();
  expect(screen.getByDisplayValue("Draft nursery")).toBeInTheDocument();

  await user.keyboard("{Escape}");
  await user.click(
    within(
      screen.getByRole("dialog", { name: "Discard unsaved supplier changes?" }),
    ).getByRole("button", { name: "Discard changes" }),
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: /Edit / }),
    ).not.toBeInTheDocument();
  });
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Edit supplier" })).toHaveFocus();
  });
  // No later frame may move focus to the heading (it once raced the trigger).
  await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  expect(screen.getByRole("button", { name: "Edit supplier" })).toHaveFocus();

  await user.click(screen.getByRole("button", { name: "Edit supplier" }));
  dialog = screen.getByRole("dialog", { name: "Edit Review nursery" });
  fireEvent.click(dialog, { clientX: 4, clientY: 4 });
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: /Edit / }),
    ).not.toBeInTheDocument();
  });
});

test("Supplier details link to exact filtered purchase Orders", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
    Promise.resolve(
      requestUrl(input) === "/api/v1/suppliers"
        ? json([supplier])
        : json({
            ...supplier,
            seed_lots: [],
            plants: [],
            plant_groups: [],
            recent_acquisitions: [],
          }),
    ),
  );
  mount({ initialId: id });
  expect(
    await screen.findByRole("link", { name: "View Orders for this Supplier" }),
  ).toHaveAttribute("href", `#/orders?supplier_id=${id}`);
});

test("Supplier Details and Back preserve canonical search and gallery history", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(json([supplier]));
  window.history.replaceState({ review: true }, "", "#/suppliers?q=Review");
  const user = userEvent.setup();
  mount();
  await screen.findByRole("link", { name: "Review nursery" });
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  const listCalls = fetch.mock.calls.filter(
    ([input]) => requestUrl(input) === "/api/v1/suppliers",
  ).length;
  await user.click(screen.getByRole("button", { name: "Gallery" }));
  expect(window.location.hash).toBe("#/suppliers?q=Review&view=gallery");
  expect(window.history.state).toEqual({ review: true });
  expect(screen.getByRole("list", { name: "Suppliers" })).toHaveClass(
    "ui-directory-records--gallery",
  );
  expect(
    fetch.mock.calls.filter(
      ([input]) => requestUrl(input) === "/api/v1/suppliers",
    ),
  ).toHaveLength(listCalls);
  await user.click(screen.getByRole("link", { name: "Review nursery" }));
  expect(window.location.hash).toBe(`#/suppliers/${id}`);
  await browserBack();
  expect(window.location.hash).toBe("#/suppliers?q=Review&view=gallery");
  expect(
    screen.getByRole("searchbox", { name: "Filter suppliers" }),
  ).toHaveValue("Review");
  window.localStorage.removeItem("florabase.directory-view.v1.suppliers");
});

test("Supplier rows expose no Edit action; detail Edit Cancel returns to its own action", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
    Promise.resolve(
      json(
        requestUrl(input) === "/api/v1/suppliers"
          ? [supplier]
          : {
              ...supplier,
              seed_lots: [],
              plants: [],
              plant_groups: [],
              recent_acquisitions: [],
            },
      ),
    ),
  );
  const user = userEvent.setup();
  mountRouted("#/suppliers?view=list");
  await user.click(await screen.findByRole("link", { name: "Review nursery" }));
  expect(
    screen.queryByRole("button", { name: /^Edit Review nursery/ }),
  ).not.toBeInTheDocument();
  const edit = await screen.findByRole("button", { name: "Edit supplier" });
  await user.click(edit);
  const editor = screen.getByRole("dialog", { name: "Edit Review nursery" });
  await user.click(within(editor).getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Edit supplier" })).toHaveFocus();
  });
  expect(window.location.hash).toBe(`#/suppliers/${id}`);
});

test("Supplier row and direct Details command navigate without a preview or creation menu", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(json([supplier]));
  const user = userEvent.setup();
  mount();
  const row = (
    await screen.findByRole("link", { name: "Review nursery" })
  ).closest("li");
  if (!row) throw new Error("Expected a directory row");
  expect(within(row).queryByRole("button")).not.toBeInTheDocument();
  expect(within(row).getByText("Active", { exact: true })).toBeVisible();
  expect(row.querySelector('[data-icon="eye"]')).not.toBeInTheDocument();
  await user.click(within(row).getByText("Review nursery", { exact: true }));
  expect(window.location.hash).toBe(`#/suppliers/${id}`);
  await browserBack();
  await user.click(within(row).getByRole("link", { name: /Review nursery/ }));
  expect(window.location.hash).toBe(`#/suppliers/${id}`);
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
});

test("Supplier Details focuses its title and reconnects focus to the returning row", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const path = requestUrl(input);
    if (
      path.includes("/seed-lots") ||
      path.includes("/plants") ||
      path.includes("/plant-groups")
    )
      return Promise.resolve(json([]));
    if (path.includes("/orders"))
      return Promise.resolve(
        json({ items: [], total: 0, offset: 0, limit: 50 }),
      );
    return Promise.resolve(
      json(
        path.endsWith(`/suppliers/${id}`)
          ? {
              ...supplier,
              seed_lots: [],
              plants: [],
              plant_groups: [],
              recent_acquisitions: [],
            }
          : [supplier],
      ),
    );
  });
  const { rerender } = mount();
  const row = await screen.findByRole("link", { name: supplier.name });
  await userEvent.setup().click(row);
  rerender(
    <AuthContext.Provider value={auth}>
      <SupplierScreen initialId={id} />
    </AuthContext.Provider>,
  );
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: supplier.name })).toHaveFocus();
  });
  rerender(
    <AuthContext.Provider value={auth}>
      <SupplierScreen />
    </AuthContext.Provider>,
  );
  await waitFor(() => {
    expect(screen.getByRole("link", { name: supplier.name })).toHaveFocus();
  });
});

test("Suppliers directory sorts by name before pagination and round-trips URL state (UX-SORT-001)", async () => {
  const rows = [
    {
      ...supplier,
      id: "01900000-0000-7000-8000-000000000907",
      name: "Nursery 07",
      primary_photo: null,
    },
    ...Array.from({ length: 25 }, (_, i) => i + 1)
      .filter((n) => n !== 7)
      .map((n) => ({
        ...supplier,
        id: `01900000-0000-7000-8000-0000000009${String(n).padStart(2, "0")}`,
        name: `Nursery ${String(n).padStart(2, "0")}`,
        primary_photo: null,
      })),
  ];
  vi.spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(json(rows)),
  );
  window.history.replaceState(null, "", "#/suppliers");
  const user = userEvent.setup();
  const { unmount } = mount();

  const list = () => screen.getByRole("list", { name: "Suppliers" });
  const first = () => within(list()).getAllByRole("listitem")[0];

  await screen.findByRole("list", { name: "Suppliers" });
  expect(first()).toHaveTextContent("Nursery 07");

  const sort = screen.getByRole("combobox", { name: "Sort by" });
  expect(
    within(sort)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Default order", "Name A–Z", "Name Z–A"]);

  await user.selectOptions(sort, "name_desc");
  expect(window.location.hash).toContain("sort=name_desc");
  expect(first()).toHaveTextContent("Nursery 25");

  await user.click(screen.getByRole("button", { name: "Next page" }));
  expect(first()).toHaveTextContent("Nursery 05");

  await user.selectOptions(sort, "name");
  expect(window.location.hash).toContain("sort=name");
  expect(first()).toHaveTextContent("Nursery 01");

  // URL round-trip
  unmount();
  window.history.replaceState(null, "", "#/suppliers?sort=name_desc");
  mount();
  await screen.findByRole("list", { name: "Suppliers" });
  expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue(
    "name_desc",
  );
  expect(first()).toHaveTextContent("Nursery 25");
});

test("a deleted Supplier's address shows Supplier not found (UX-30)", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) =>
      Promise.resolve(
        requestUrl(input) === `/api/v1/suppliers/${id}`
          ? new Response(JSON.stringify({ detail: "Not found" }), {
              status: 404,
              headers: { "Content-Type": "application/json" },
            })
          : json([]),
      ),
    ),
  );
  mount({ initialId: id });
  expect(
    await screen.findByRole("heading", {
      level: 1,
      name: "Supplier not found",
    }),
  ).toBeVisible();
  expect(
    screen.getByText("This supplier no longer exists or was deleted."),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Back to Suppliers" }),
  ).toHaveAttribute("href", "#/suppliers");
  expect(screen.queryByRole("alert")).toBeNull();
});
