import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { expectInvalidField } from "./components/form/formTestHelpers";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { answerDiscard, clickOutside } from "./test/discard";

const identity = {
  id: "01900000-0000-7000-8000-000000000099",
  scientific_name: "Abelmoschus esculentus L.",
  cultivar_name: "Okra Burgundy",
  common_name: "Red okra",
  display_label: "Abelmoschus esculentus L. ‘Okra Burgundy’",
  compact_cover_kind: "local",
  collection_counts: {
    seed_lots: 1,
    sowings: 1,
    plants: 2,
    plant_groups: 0,
    vegetative_lots: 0,
    propagation_attempts: 0,
  },
  created_at: "2026-09-01T10:00:00Z",
  updated_at: "2026-09-01T10:00:00Z",
};
const external = {
  ...identity,
  id: "external",
  scientific_name: "Acer palmatum",
  cultivar_name: null,
  display_label: "Acer palmatum",
  compact_cover_kind: "external",
  compact_external_cover_url: "https://images.example.test/acer.jpg",
};
const empty = {
  ...identity,
  id: "empty",
  scientific_name: "Acer rubrum",
  cultivar_name: null,
  display_label: "Acer rubrum",
  compact_cover_kind: null,
};
const externalCover = {
  kind: "external",
  id: "01900000-0000-7000-8000-000000000601",
  image_url: "https://images.example.test/acer.jpg",
  source_url: "https://example.test/acer",
  attribution: "Ada Example",
  licence_label: "CC BY 4.0",
  licence_url: "https://creativecommons.org/licenses/by/4.0/",
  created_at: "2026-09-14T08:00:00Z",
  updated_at: "2026-09-14T08:00:00Z",
};
function json(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
function setup(hash = "#/identities", mobile = false) {
  window.history.replaceState(null, "", hash);
  vi.spyOn(window, "matchMedia").mockReturnValue({
    matches: mobile,
  } as MediaQueryList);
  const requested: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const path =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    requested.push(path);
    if (path.endsWith("/auth/session"))
      return Promise.resolve(
        json({ user_id: "owner", login_name: "owner", owner: true }),
      );
    if (path.endsWith("/auth/csrf"))
      return Promise.resolve(json({ csrf_token: "csrf" }));
    if (path.endsWith("/health"))
      return Promise.resolve(json({ status: "ok" }));
    if (path === "/api/v1/botanical-identities")
      return Promise.resolve(json([identity, external, empty]));
    if (path.endsWith("/usage"))
      return Promise.resolve(
        json({
          identity_id: identity.id,
          can_delete: true,
          can_delete_if_cover_removed: false,
          can_merge: true,
          merged_into: null,
          groups: [],
          merge_candidates: [],
        }),
      );
    if (path.endsWith("/external/cover-image"))
      return Promise.resolve(json(externalCover));
    if (path.endsWith("/cover-image/thumbnail"))
      return Promise.resolve(
        new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
      );
    if (path.endsWith("/cover-image")) return Promise.resolve(json(null));
    if (path.endsWith("/collection"))
      return Promise.resolve(
        json({
          identity,
          seed_lots: [],
          sowings: [],
          plants: [],
          plant_groups: [],
          harvests: [],
          events: [],
        }),
      );
    if (path.endsWith("/external-taxon-link"))
      return Promise.resolve(json(null));
    if (path.endsWith("/profile"))
      return Promise.resolve(
        new Response(
          JSON.stringify({ detail: { code: "botanical_profile_not_found" } }),
          { status: 404 },
        ),
      );
    if (
      path.endsWith("/profile/native-ranges") ||
      path.endsWith("/geographic-places")
    )
      return Promise.resolve(json([]));
    if (
      [
        "/api/v1/plants",
        "/api/v1/plant-groups",
        "/api/v1/seed-lots",
        "/api/v1/sowings",
        "/api/v1/suppliers",
        "/api/v1/locations",
        "/api/v1/provenance-sites",
      ].includes(path)
    )
      return Promise.resolve(json([]));
    throw new Error(`Unexpected request ${path}`);
  });
  return requested;
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("directory covers preserve protected media and keyboard activation opens dedicated Details", async () => {
  const requested = setup();
  const user = userEvent.setup();
  render(<App />);
  const card = await screen.findByRole(
    "link",
    {
      name: /Abelmoschus.*Okra Burgundy/,
    },
    { timeout: 3000 },
  );
  expect(within(card).getByText("Abelmoschus esculentus L.").tagName).toBe("I");
  expect(within(card).getByText("‘Okra Burgundy’")).toBeInTheDocument();
  expect(card).toHaveTextContent("1 seed lot · 2 plants");
  expect(card).not.toHaveTextContent("Selected");
  expect((await within(card).findByRole("img")).getAttribute("src")).toMatch(
    /^blob:/,
  );
  expect(requested).toContain(
    `/api/v1/botanical-identities/${identity.id}/cover-image/thumbnail`,
  );
  const noCover = screen.getByRole("link", {
    name: /Acer rubrum/,
  });
  expect(within(noCover).getByText("No cover image")).toBeInTheDocument();
  expect(within(noCover).queryByRole("img")).not.toBeInTheDocument();
  const externalCard = screen.getByRole("link", {
    name: /Acer palmatum/,
  });
  // Its cover is still only a link, so nothing is loaded from the image host.
  expect(within(externalCard).queryByRole("img")).not.toBeInTheDocument();

  card.focus();
  await user.keyboard("{Enter}");
  expect(window.location.hash).toBe(`#/identities/${identity.id}`);
  expect(
    await screen.findByRole("heading", {
      name: identity.display_label,
      level: 1,
    }),
  ).toBeVisible();
  expect(
    screen.queryByRole("region", { name: "Identity directory" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
  expect(requested).toContain("/api/v1/botanical-identities");
});

test("open details, browser back and forward preserve the directory and dedicated record boundary", async () => {
  setup();
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("link", {
      name: /Abelmoschus.*Okra Burgundy/,
    }),
  );

  const title = await screen.findByRole("heading", {
    level: 1,
    name: identity.display_label,
  });
  expect(title).toHaveFocus();
  expect(
    screen.queryByRole("region", { name: "Identity directory" }),
  ).not.toBeInTheDocument();
  const sectionTabs = screen.getByRole("tablist", { name: "Sections" });
  expect(
    within(sectionTabs)
      .getAllByRole("tab")
      .map((tab) => tab.getAttribute("id")),
  ).toEqual([
    "tab-overview",
    "tab-about",
    "tab-collection",
    "tab-reference",
    "tab-maps",
    "tab-photos",
    "tab-activity",
  ]);
  expect(
    screen.getByRole("region", { name: identity.display_label }),
  ).toContainElement(title);
  expect(document.querySelectorAll(".entity-hero")).toHaveLength(0);
  act(() => {
    window.history.back();
  });
  const card = await screen.findByRole("link", {
    name: /Abelmoschus.*Okra Burgundy/,
  });
  expect(card).not.toHaveAttribute("aria-pressed");
  await waitFor(() => {
    expect(card).toHaveFocus();
  });
  act(() => {
    window.history.forward();
  });
  expect(
    await screen.findByRole("heading", {
      level: 1,
      name: identity.display_label,
    }),
  ).toBeInTheDocument();
});

test("mobile identity activation opens full Details without an empty Preview", async () => {
  setup("#/identities", true);
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("link", {
      name: /Abelmoschus.*Okra Burgundy/,
    }),
  );
  expect(
    await screen.findByRole("heading", {
      name: identity.display_label,
      level: 1,
    }),
  ).toBeVisible();
  expect(window.location.hash).toBe(`#/identities/${identity.id}`);
  expect(
    screen.queryByRole("region", { name: "Identity directory" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
});

test("legacy collection deep links and same-record navigation restore the right accessible panel", async () => {
  setup(`#/identities/${identity.id}?tab=sowings`);
  render(<App />);
  const sectionTabs = await screen.findByRole("tablist", {
    name: "Sections",
  });
  expect(
    within(sectionTabs).getByRole("tab", { name: "Collection" }),
  ).toHaveAttribute("aria-selected", "true");
  expect(
    await screen.findByRole("button", { name: "Sowings", pressed: true }),
  ).toBeVisible();
  expect(
    screen.queryByRole("tablist", { name: "Collection sections" }),
  ).toBeNull();
  expect(
    screen.getByRole("link", { name: "Open in directory" }),
  ).toHaveAttribute("href", expect.stringContaining("identity_id="));
  act(() => {
    window.history.pushState(
      null,
      "",
      `#/identities/${identity.id}?tab=events`,
    );
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(
    await within(sectionTabs).findByRole("tab", { name: "Journal" }),
  ).toHaveAttribute("aria-selected", "true");
  expect(
    await screen.findByRole("tabpanel", { name: "Journal" }),
  ).toBeInTheDocument();
});

test("Reference is textual, contextual editing returns correctly, and Maps stays explicit", async () => {
  const requested = setup(`#/identities/${identity.id}`);
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("heading", {
    level: 1,
    name: identity.display_label,
  });
  await user.click(screen.getByRole("button", { name: "Add to collection" }));
  expect(screen.getByRole("link", { name: "Add plant" })).toHaveAttribute(
    "href",
    `#/plants?action=create&identity=${identity.id}&kind=plant`,
  );
  await user.keyboard("{Escape}");
  const sectionTabs = screen.getByRole("tablist", { name: "Sections" });
  await user.click(within(sectionTabs).getByRole("tab", { name: "Photos" }));
  await screen.findByRole("button", { name: "Set cover image" });
  await user.click(screen.getByRole("button", { name: "Set cover image" }));
  expect(screen.getByRole("dialog")).toHaveTextContent("Image file");
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "Set cover image" })).toHaveFocus();
  await user.click(within(sectionTabs).getByRole("tab", { name: "Reference" }));
  await screen.findByText("No botanical profile yet.");
  expect(screen.queryByRole("heading", { name: "Native range" })).toBeNull();
  expect(
    screen.queryByRole("heading", { name: "Occurrence evidence" }),
  ).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Description" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Add profile" }));
  const editor = await screen.findByRole("dialog", {
    name: "Edit botanical identity",
  });
  expect(
    within(editor).getByRole("button", { name: "Reference", current: true }),
  ).toBeVisible();
  expect(
    await within(editor).findByRole("textbox", { name: "Description" }),
  ).toBeVisible();
  await user.click(within(editor).getByRole("button", { name: "Close" }));
  await screen.findByRole("tabpanel", { name: "Reference" });
  const tabsAfterClose = screen.getByRole("tablist", {
    name: "Sections",
  });
  await user.click(within(tabsAfterClose).getByRole("tab", { name: "Maps" }));
  expect(
    await screen.findByRole("group", { name: "Geographic evidence" }),
  ).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Occurrences" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "GBIF occurrences" }));
  expect(
    await screen.findByRole("heading", { name: "Occurrences" }),
  ).toBeVisible();
  expect(
    requested.some((path) => /external-taxa\/search|occurrence/.test(path)),
  ).toBe(false);
  await user.click(screen.getByRole("button", { name: "Add range" }));
  const rangeEditor = await screen.findByRole("dialog", {
    name: "Edit botanical identity",
  });
  expect(
    within(rangeEditor).getByRole("button", {
      name: "Native range",
      current: true,
    }),
  ).toBeVisible();
  await user.click(
    await within(rangeEditor).findByRole("button", {
      name: "Manage native range",
    }),
  );
  expect(
    await within(rangeEditor).findByLabelText("Geographic place"),
  ).toBeVisible();
  await user.click(within(rangeEditor).getByRole("button", { name: "Close" }));
  expect(await screen.findByRole("tabpanel", { name: "Maps" })).toBeVisible();
});

test("identity keeps one canonical Details header and its actions across work tabs", async () => {
  setup(`#/identities/${identity.id}`);
  const user = userEvent.setup();
  render(<App />);
  const title = await screen.findByRole("heading", {
    level: 1,
    name: identity.display_label,
  });
  const header = title.closest(".record-header");
  expect(header).toBeInTheDocument();
  expect(
    within(header as HTMLElement).getByRole("button", {
      name: "Actions",
    }),
  ).toBeVisible();
  const sectionTabs = screen.getByRole("tablist", { name: "Sections" });
  await user.click(within(sectionTabs).getByRole("tab", { name: "Reference" }));
  expect(
    await screen.findByRole("heading", { name: "What we know" }),
  ).toBeVisible();
  expect(
    screen.getByRole("heading", { level: 1, name: identity.display_label }),
  ).toBe(title);
  await user.click(within(sectionTabs).getByRole("tab", { name: "Journal" }));
  expect(
    screen.getByRole("heading", { level: 1, name: identity.display_label }),
  ).toBe(title);
  expect(document.querySelectorAll(".record-header")).toHaveLength(1);
});

test("identity forms use named grouping with existing help and close with predictable focus", async () => {
  setup();
  const user = userEvent.setup();
  render(<App />);
  const create = await screen.findByRole("button", {
    name: "New botanical identity",
  });
  await user.click(create);
  const dialog = screen.getByRole("dialog", {
    name: "Create a botanical identity",
  });
  const fields = screen.getByRole("region", { name: "Botanical name" });
  expect(dialog).toContainElement(fields);
  expect(within(fields).getByLabelText("Scientific name")).toHaveFocus();
  expect(
    within(fields).getByLabelText("Scientific name"),
  ).toHaveAccessibleDescription(/without implying.*lineage/);
  expect(within(fields).getByLabelText("Cultivar")).toHaveAccessibleDescription(
    /without quotation marks/,
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(create).toHaveFocus();
  });
  await user.click(create);
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("dialog", { name: "Create a botanical identity" }),
  ).not.toBeInTheDocument();
  expect(create).toHaveFocus();
  await user.click(create);
  const reopened = screen.getByRole("dialog");
  await user.type(screen.getByLabelText("Scientific name"), "Hoya");
  clickOutside(reopened);
  await answerDiscard(user, "keep");
  expect(screen.getByLabelText("Scientific name")).toHaveValue("Hoya");
  clickOutside(reopened);
  await answerDiscard(user, "discard");
  await user.click(create);
  expect(screen.getByLabelText("Scientific name")).toHaveValue("");
  clickOutside(screen.getByRole("dialog"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("broken thumbnails have an intentional local fallback", async () => {
  setup();
  render(<App />);
  const card = await screen.findByRole("link", {
    name: /Abelmoschus.*Okra Burgundy/,
  });
  fireEvent.error(await within(card).findByRole("img"));
  expect(within(card).queryByRole("img")).not.toBeInTheDocument();
  expect(within(card).getByText("Cover unavailable")).toBeInTheDocument();
});

test("broken stored covers fall back inside their directory card", async () => {
  setup();
  render(<App />);
  const card = await screen.findByRole("link", {
    name: new RegExp(identity.scientific_name),
  });
  fireEvent.error(await within(card).findByRole("img"));
  expect(within(card).queryByRole("img")).not.toBeInTheDocument();
  expect(within(card).getByText("Cover unavailable")).toBeInTheDocument();
});

test("identity delete confirmation focuses Cancel and closes cleanly on Escape", async () => {
  setup(`#/identities/${identity.id}`);
  const user = userEvent.setup();
  render(<App />);
  const actionsButton = await screen.findByRole("button", { name: "Actions" });
  expect(screen.queryByText("Danger zone")).not.toBeInTheDocument();
  await user.click(actionsButton);
  await user.click(
    screen.getByRole("menuitem", { name: "Delete botanical identity" }),
  );
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  expect(
    within(dialog).getByRole("button", { name: "Delete botanical identity" }),
  ).toBeVisible();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("edit validation stays linked to the field and retains contextual help", async () => {
  setup(`#/identities/${identity.id}?tab=edit`);
  const original = vi.mocked(globalThis.fetch).getMockImplementation();
  if (!original) throw new Error("Missing request fixture");
  vi.mocked(globalThis.fetch).mockImplementation((input, init) => {
    if (init?.method === "PUT")
      return Promise.resolve(
        new Response(
          JSON.stringify({
            detail: [
              {
                loc: ["body", "scientific_name"],
                type: "value_error",
                msg: "Value must not be blank",
              },
            ],
          }),
          { status: 422 },
        ),
      );
    return original(input, init);
  });
  const user = userEvent.setup();
  render(<App />);
  const scientificName = await screen.findByLabelText("Scientific name");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await expectInvalidField(scientificName, "Value must not be blank");
  expect(scientificName).toHaveAccessibleDescription(
    /without implying.*lineage.*Value must not be blank/,
  );
  expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
});

test("Identity creation menu Add plant reaches the normal form with identity prefilled", async () => {
  setup();
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("button", {
      name: `Create or record for ${identity.display_label}`,
    }),
  );
  const action = screen.getByRole("link", {
    name: `Add plant for ${identity.display_label}`,
  });
  expect(action).toHaveAttribute(
    "href",
    `#/plants?action=create&identity=${identity.id}&kind=plant`,
  );
  await user.click(action);
  // Import completion alone does not flush the lazy workspace commit and effects.
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(
    await screen.findByRole("combobox", { name: /Botanical identity/ }),
  ).toHaveValue(identity.display_label);
  expect(window.location.hash).toBe(
    `#/plants?action=create&identity=${identity.id}&kind=plant`,
  );
  expect(
    screen.queryByRole("button", { name: "Record Plant group" }),
  ).not.toBeInTheDocument();
  expect(
    vi
      .mocked(fetch)
      .mock.calls.filter(
        ([input]) =>
          typeof input === "string" &&
          (input === "/api/v1/plants" || input === "/api/v1/plant-groups"),
      )
      .every(([, init]) => !init?.method || init.method === "GET"),
  ).toBe(true);
});

test("closing a direct identity Edit URL replaces it, so Back does not reopen the editor", async () => {
  setup("#/identities");
  window.history.pushState(null, "", `#/identities/${identity.id}?tab=edit`);
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByLabelText("Scientific name")).toHaveValue(
    identity.scientific_name,
  );
  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(await screen.findByRole("tab", { name: "Overview" })).toBeVisible();
  expect(window.location.hash).toBe(`#/identities/${identity.id}`);
  act(() => {
    window.history.back();
  });
  await waitFor(() => {
    expect(window.location.hash).toBe("#/identities");
  });
  expect(
    await screen.findByRole("region", { name: "Identity directory" }),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText("Scientific name")).not.toBeInTheDocument();
});

test("keeping a dirty identity draft after a typed URL restores the edit route and later navigation", async () => {
  setup(`#/identities/${identity.id}`);
  const user = userEvent.setup();
  render(<App />);
  await user.click(
    await screen.findByRole("button", { name: "Edit botanical identity" }),
  );
  const editHash = window.location.hash;
  expect(editHash).toContain("edit");
  const name = await screen.findByLabelText("Scientific name");
  await user.type(name, " draft");
  // A typed address has no forward entry for the guard to restore.
  act(() => {
    window.history.pushState(null, "", "#/identities");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await answerDiscard(user, "keep");
  await waitFor(() => {
    expect(window.location.hash).toBe(editHash);
  });
  expect(screen.getByLabelText("Scientific name")).toHaveValue(
    `${identity.scientific_name} draft`,
  );
  await user.click(screen.getByRole("button", { name: "Close" }));
  await answerDiscard(user, "discard");
  await waitFor(() => {
    expect(screen.queryByLabelText("Scientific name")).not.toBeInTheDocument();
  });
  act(() => {
    window.history.pushState(null, "", "#/identities");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  expect(
    await screen.findByRole("region", { name: "Identity directory" }),
  ).toBeInTheDocument();
});
