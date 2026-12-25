import { expectInvalidField } from "../components/form/formTestHelpers";
import { selectDirectoryFilter } from "../test/directoryFilters";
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { ApiError } from "../auth/api";
import { acquireTestAuth } from "../test/auth";
import { RecordIdentities } from "../components/recordPresentation";
import { HarvestScreen } from "./HarvestScreen";
import { HarvestForm } from "./HarvestForm";
import type { Harvest } from "./api";
import * as api from "./api";
import * as inventoryApi from "./inventoryApi";
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  listHarvests: vi.fn(),
  getHarvest: vi.fn(),
  saveHarvest: vi.fn(),
  deleteHarvest: vi.fn(),
}));
vi.mock("./inventoryApi", async (original) => ({
  ...(await original<typeof import("./inventoryApi")>()),
  inventoryList: vi.fn(() => Promise.resolve([])),
}));
vi.mock("../plants/api", () => ({
  listPlants: vi.fn(() =>
    Promise.resolve([
      {
        id: "plant-1",
        label: "Coffee",
        lifecycle: "dead",
        botanical_identity: {
          id: "identity-1",
          display_label: "Coffea arabica",
        },
      },
    ]),
  ),
  listPlantGroups: vi.fn(() =>
    Promise.resolve([
      {
        id: "group-1",
        label: "Okra Burgundy",
        lifecycle: "active",
        botanical_identity: {
          id: "identity-1",
          display_label: "Abelmoschus esculentus",
        },
      },
    ]),
  ),
}));
vi.mock("../photos/PhotosSection", () => ({
  PhotosSection: ({
    target,
    onPrimaryChanged,
  }: {
    target: string;
    onPrimaryChanged: (photo: unknown) => void;
  }) => (
    <section aria-label="Harvest media">
      <span>{target} media</span>
      <button
        onClick={() => {
          onPrimaryChanged({
            kind: "local",
            photo_id: "photo-1",
            thumbnail_url: "/safe-harvest.jpg",
          });
        }}
      >
        Set primary test image
      </button>
    </section>
  ),
}));
let auth: AuthContextValue;
const harvest: Harvest = {
  id: "harvest-1",
  plant_id: "plant-1",
  plant_group_id: null,
  label: null,
  display_title: "Coffee — Fruit harvest",
  source: {
    id: "plant-1",
    type: "plant",
    display_name: "Coffee",
    label: "Coffee",
    lifecycle: "dead",
    botanical_identity: { id: "identity-1", display_label: "Coffea arabica" },
    primary_photo: {
      kind: "local",
      photo_id: "source-photo",
      thumbnail_url: "/source.jpg",
    },
  },
  occurred_on: { precision: "month", year: 2026, month: 8 },
  notes: "Picked ripe fruit",
  event_id: "event-1",
  primary_photo: null,
  items: [
    {
      id: "item-1",
      display_order: 0,
      material_kind: "fruit",
      description: null,
      quantity: {
        kind: "item_count",
        value: "12",
        unit: null,
        is_approximate: false,
      },
    },
  ],
  created_at: "2026-08-21T12:00:00Z",
  updated_at: "2026-08-21T12:00:00Z",
};
function wrap(children: React.ReactNode) {
  return render(
    <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>,
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
beforeEach(async () => {
  auth = (
    await acquireTestAuth({
      session: { user_id: "owner-id" },
      csrfToken: "token",
    })
  ).auth;
  vi.spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(
      new Response(new Blob(["img"], { type: "image/png" }), { status: 200 }),
    ),
  );
  window.history.replaceState(null, "", "#/harvests");
  vi.clearAllMocks();
  vi.mocked(api.listHarvests).mockResolvedValue([harvest]);
  vi.mocked(api.getHarvest).mockResolvedValue(harvest);
  vi.mocked(api.saveHarvest).mockResolvedValue(harvest);
});
describe("Harvest directory and detail", () => {
  it("historical rows retain material summaries and navigate directly without Preview", async () => {
    const user = userEvent.setup();
    wrap(<HarvestScreen />);
    const row = await screen.findByRole("link", {
      name: /^(?!Open details |Edit ).*Coffee — Fruit harvest/,
    });
    expect(row).toHaveTextContent("Fruit");
    expect(row).not.toHaveTextContent("12 items");
    expect(
      within(row).queryByText("Coffee", { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("complementary", { name: /preview|inspection/i }),
    ).not.toBeInTheDocument();
    await user.click(row);
    expect(window.location.hash).toBe("#/harvests/harvest-1");
    await selectDirectoryFilter(user, "Material", "leaf");
    expect(screen.getByText("No Harvests match these filters.")).toBeVisible();
    await selectDirectoryFilter(user, "Material", "");
    await user.type(screen.getByLabelText("Search Harvests"), "missing");
    expect(screen.getByText("No Harvests match these filters.")).toBeVisible();
  });
  it("renders compact detail, notes, owned Event and shared media/primary updates", async () => {
    const user = userEvent.setup();
    wrap(<HarvestScreen initialId="harvest-1" />);
    expect(
      await screen.findByRole("heading", { name: harvest.display_title }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: /View owned harvest entry/ }),
    ).toHaveAttribute("href", "#/plants/plant-1?tab=events&event=event-1");
    expect(screen.getByText("Picked ripe fruit")).toBeVisible();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add photo/ })).toBeVisible();
    // Photos live in their own record tab, like every collection detail.
    await user.click(screen.getByRole("tab", { name: "Photos" }));
    await user.click(
      screen.getByRole("button", { name: "Set primary test image" }),
    );
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    const updatedImage = await screen.findByRole("img");
    expect(updatedImage.getAttribute("src")).toMatch(/^blob:/);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/safe-harvest.jpg",
      expect.objectContaining({ credentials: "same-origin" }),
    );
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete harvest" }));
    expect(
      screen.getByRole("dialog", { name: "Delete harvest" }),
    ).toHaveTextContent("Linked media remain in the Media library");
  });
  it("a deleted harvest's address shows Harvest not found (UX-30)", async () => {
    vi.mocked(api.getHarvest).mockRejectedValueOnce(new ApiError(404));
    wrap(<HarvestScreen initialId="harvest-missing" />);
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Harvest not found",
      }),
    ).toBeVisible();
    expect(
      screen.getByText("This harvest no longer exists or was deleted."),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Back to Harvests" }),
    ).toHaveAttribute("href", "#/harvests");
    expect(
      screen.getByRole("link", { name: "Search the collection" }),
    ).toHaveAttribute("href", "#/dashboard?kind=harvest");
  });
  it("allows retry after a directory failure", async () => {
    vi.mocked(api.listHarvests).mockRejectedValueOnce(new ApiError(503));
    const user = userEvent.setup();
    wrap(<HarvestScreen />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load Harvests",
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("link", {
        name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Coffee — Fruit harvest/,
      }),
    ).toBeVisible();
  });
});
describe("Atomic Harvest form", () => {
  it("never submits an incomplete occurrence date", async () => {
    const user = userEvent.setup();
    wrap(
      <HarvestForm sourceId="plant-1" onClose={vi.fn()} onSaved={vi.fn()} />,
    );
    await screen.findByRole("combobox", { name: "Harvest source" });
    await user.selectOptions(
      screen.getByLabelText("Quantity type 1"),
      "item_count",
    );
    await user.type(screen.getByLabelText("Quantity 1"), "12");
    await user.selectOptions(
      screen.getByLabelText("Occurrence date precision"),
      "month",
    );
    await user.type(screen.getByLabelText("Year"), "2026");
    await user.click(
      screen.getByRole("button", { name: /Record Harvest|Save harvest/ }),
    );
    expect(screen.getByLabelText("Month")).toBeInvalid();
    expect(screen.getByLabelText("Month")).toHaveValue(null);
    expect(api.saveHarvest).not.toHaveBeenCalled();
  });
  it("submits preselected inactive Plant with partial date and exact count", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    wrap(
      <HarvestForm sourceId="plant-1" onClose={vi.fn()} onSaved={onSaved} />,
    );
    await screen.findByRole("combobox", { name: "Harvest source" });
    await user.selectOptions(
      screen.getByLabelText("Quantity type 1"),
      "item_count",
    );
    await user.clear(screen.getByLabelText("Quantity 1"));
    await user.type(screen.getByLabelText("Quantity 1"), "12");
    await user.selectOptions(
      screen.getByLabelText("Occurrence date precision"),
      "month",
    );
    await user.clear(screen.getByLabelText("Year"));
    await user.type(screen.getByLabelText("Year"), "2026");
    await user.clear(screen.getByLabelText("Month"));
    await user.type(screen.getByLabelText("Month"), "8");
    await user.click(
      screen.getByRole("button", { name: /Record Harvest|Save harvest/ }),
    );
    await waitFor(() => {
      expect(api.saveHarvest).toHaveBeenCalledWith(
        null,
        expect.objectContaining({
          plant_id: "plant-1",
          plant_group_id: null,
          occurred_on: { precision: "month", year: 2026, month: 8 },
          items: [
            expect.objectContaining({
              material_kind: "fruit",
              quantity: {
                kind: "item_count",
                value: "12",
                unit: null,
                is_approximate: false,
              },
            }),
          ],
        }),
        "token",
        auth.capability,
      );
    });
    expect(onSaved).toHaveBeenCalledWith(harvest);
  });
  it("adds keyboard material lines, approximate weight, unknown quantity and focus after removal", async () => {
    const user = userEvent.setup();
    wrap(
      <HarvestForm
        sourceType="plant_group"
        sourceId="group-1"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await screen.findByRole("combobox", { name: "Harvest source" });
    screen.getByRole("button", { name: "Add material line" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getByLabelText("Material 2")).toHaveFocus();
    });
    await user.selectOptions(screen.getByLabelText("Material 2"), "seed");
    await user.selectOptions(
      screen.getByLabelText("Quantity type 2"),
      "weight",
    );
    await user.clear(screen.getByLabelText("Quantity 2"));
    await user.type(screen.getByLabelText("Quantity 2"), "0.0000000001");
    expect(screen.getByLabelText("Quantity 2")).toBeValid();
    await user.selectOptions(screen.getByLabelText("Weight unit 2"), "kg");
    await user.selectOptions(
      screen.getByLabelText("Quantity precision 2"),
      "approximate",
    );
    await user.click(
      screen.getByRole("button", { name: /Record Harvest|Save harvest/ }),
    );
    await waitFor(() => {
      expect(api.saveHarvest).toHaveBeenCalledWith(
        null,
        expect.objectContaining({
          plant_id: null,
          plant_group_id: "group-1",
          occurred_on: null,
          items: [
            expect.objectContaining({ quantity: null }),
            expect.objectContaining({
              material_kind: "seed",
              quantity: {
                kind: "weight",
                value: "0.0000000001",
                unit: "kg",
                is_approximate: true,
              },
            }),
          ],
        }),
        "token",
        auth.capability,
      );
    });
    await user.click(
      screen.getByRole("button", { name: "Remove material line 1" }),
    );
    await waitFor(() => {
      expect(screen.getByLabelText("Material 1")).toHaveFocus();
    });
    expect(
      screen.getByRole("button", { name: "Remove material line 1" }),
    ).toBeDisabled();
  });
  it("edits source type while retaining item UUID and identifies row errors", async () => {
    vi.mocked(api.saveHarvest).mockRejectedValue(
      new ApiError(422, null, {
        detail: [
          {
            loc: ["body", "items", 0, "quantity"],
            msg: "Value error, Quantity must be positive",
            type: "value_error",
          },
          {
            loc: ["body", "label"],
            msg: "String should have at most 255 characters",
            type: "string_too_long",
            ctx: { max_length: 255 },
          },
        ],
      }),
    );
    const user = userEvent.setup();
    wrap(<HarvestForm harvest={harvest} onClose={vi.fn()} onSaved={vi.fn()} />);
    await screen.findByRole("combobox", { name: "Harvest source" });
    await user.selectOptions(
      screen.getByLabelText("Source type"),
      "plant_group",
    );
    const picker = await screen.findByRole("combobox", {
      name: "Harvest source",
    });
    await user.click(picker);
    await user.click(
      await screen.findByRole("option", { name: /Okra Burgundy/ }),
    );
    await user.click(
      screen.getByRole("button", { name: /Record Harvest|Save harvest/ }),
    );
    await expectInvalidField(
      screen.getByLabelText("Label"),
      "Use at most 255 characters.",
    );
    await expectInvalidField(
      screen.getByLabelText("Quantity type 1"),
      "Quantity must be positive",
      { focused: false },
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "2 fields need attention",
    );
    expect(api.saveHarvest).toHaveBeenCalledWith(
      "harvest-1",
      expect.objectContaining({
        plant_group_id: "group-1",
        items: [expect.objectContaining({ id: "item-1" })],
      }),
      "token",
      auth.capability,
    );
  });
  it("requires a selected source rather than accepting typed search text", async () => {
    wrap(<HarvestForm onClose={vi.fn()} onSaved={vi.fn()} />);
    await screen.findByRole("combobox", { name: "Harvest source" });
    fireEvent.submit(
      screen
        .getByRole("button", { name: /Record Harvest|Save harvest/ })
        .closest("form") ?? document.createElement("form"),
    );
    await expectInvalidField(
      screen.getByRole("combobox", { name: "Harvest source" }),
      /^Choose a source/,
    );
    expect(api.saveHarvest).not.toHaveBeenCalled();
  });
});

it("filters exact source identity across Plants and groups and composes search/material/source", async () => {
  const group: Harvest = {
    ...harvest,
    id: "group-harvest",
    display_title: "Group collection",
    source: { ...harvest.source, id: "group", type: "plant_group" },
    items: [{ ...harvest.items[0], material_kind: "seed" }],
  };
  const other: Harvest = {
    ...harvest,
    id: "other-harvest",
    display_title: "Coffea arabica misleading title",
    source: {
      ...harvest.source,
      botanical_identity: { id: "identity-2", display_label: "Acer palmatum" },
    },
  };
  const rows = [harvest, group, other];
  vi.mocked(api.listHarvests).mockImplementation(
    (_capability, _signal, identity) =>
      Promise.resolve(
        rows.filter(
          (row) => !identity || row.source.botanical_identity.id === identity,
        ),
      ),
  );
  const user = userEvent.setup();
  wrap(<HarvestScreen />);
  await screen.findByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*misleading title/,
  });
  await user.click(screen.getByRole("button", { name: "Filters" }));
  const picker = screen.getByRole("combobox", { name: "Botanical identity" });
  expect(picker).toHaveAttribute("placeholder", "All botanical identities");
  await user.type(picker, "Coffea");
  await user.keyboard("{Enter}");
  await user.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => {
    expect(api.listHarvests).toHaveBeenLastCalledWith(
      auth.capability,
      expect.any(AbortSignal),
      "identity-1",
    );
  });
  expect(
    screen.queryByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*misleading title/,
    }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    /1–2 of 2 items/,
  );
  await selectDirectoryFilter(user, "Material", "seed");
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    /1–1 of 1 item/,
  );
  await selectDirectoryFilter(user, "Source type", "plant");
  expect(screen.getByText("No Harvests match these filters.")).toBeVisible();
  await selectDirectoryFilter(user, "Source type", "plant_group");
  await user.type(screen.getByLabelText("Search Harvests"), "missing");
  expect(screen.getByText("No Harvests match these filters.")).toBeVisible();
  await user.clear(screen.getByLabelText("Search Harvests"));
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    /1–1 of 1 item/,
  );
  await user.click(screen.getByRole("button", { name: /^Filters/ }));
  await user.click(
    screen.getByRole("button", { name: "Clear botanical identity filter" }),
  );
  const cleared = screen.getByRole("combobox", { name: "Botanical identity" });
  expect(cleared).toHaveValue("");
  expect(cleared).toHaveFocus();
  await user.keyboard("{Escape}");
  await selectDirectoryFilter(user, "Material", "");
  await selectDirectoryFilter(user, "Source type", "");
  await screen.findByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*misleading title/,
  });
});

it("distinguishes an empty collection from an empty identity result and retains choices", async () => {
  vi.mocked(api.listHarvests)
    .mockResolvedValueOnce([harvest])
    .mockResolvedValue([]);
  const user = userEvent.setup();
  const view = wrap(<HarvestScreen />);
  await screen.findByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Coffee — Fruit harvest/,
  });
  await user.click(screen.getByRole("button", { name: /^Filters/ }));
  await user.type(
    screen.getByRole("combobox", { name: "Botanical identity" }),
    "Coffea",
  );
  await user.keyboard("{Enter}");
  expect(
    await screen.findByText("No Harvests match these filters."),
  ).toBeVisible();
  view.unmount();
  wrap(<HarvestScreen />);
  expect(await screen.findByText(/No Harvests recorded yet/)).toBeVisible();
});

it("BULK-001 does not expose multi-selection for historical Harvest occurrences", async () => {
  wrap(<HarvestScreen />);
  await screen.findByRole("link", {
    name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Coffee — Fruit harvest/,
  });
  expect(
    screen.queryByRole("button", { name: "Select records" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
});

it("opens generic Harvest creation as a full-page aggregate with accessible date precision", async () => {
  window.history.replaceState(null, "", "#/harvests?action=create");
  wrap(<HarvestScreen startCreating />);
  expect(screen.getByRole("heading", { name: "New Harvest" })).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await screen.findByRole("combobox", { name: "Harvest source" });
  for (const name of ["Source", "Harvest", "Materials collected", "Notes"]) {
    expect(screen.getByRole("region", { name })).toBeVisible();
  }
  expect(screen.getByLabelText("Occurrence date precision")).toBeVisible();
  expect(
    screen.queryByText("Precision", { exact: true }),
  ).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(window.location.hash).toBe("#/harvests");
  expect(api.saveHarvest).not.toHaveBeenCalled();
});

it("guards every Harvest editor dismissal and returns focus to the detail Edit", async () => {
  const user = userEvent.setup();
  window.history.replaceState(null, "", "#/harvests/harvest-1");
  wrap(<HarvestScreen initialId="harvest-1" />);
  const trigger = await screen.findByRole("button", { name: "Edit harvest" });
  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Edit harvest" });
  await within(dialog).findByRole("combobox", { name: "Harvest source" });
  await user.type(within(dialog).getByLabelText("Label"), " corrected");
  const keepEditing = async () => {
    const discard = await screen.findByRole("dialog", {
      name: "Discard unsaved Harvest changes?",
    });
    await user.click(
      within(discard).getByRole("button", { name: "Continue editing" }),
    );
    expect(dialog).toBeVisible();
  };
  await user.keyboard("{Escape}");
  await keepEditing();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await keepEditing();
  fireEvent.click(dialog, { clientX: -1, clientY: -1 });
  await keepEditing();
  await user.keyboard("{Escape}");
  await user.click(
    within(
      screen.getByRole("dialog", { name: "Discard unsaved Harvest changes?" }),
    ).getByRole("button", {
      name: "Discard changes",
    }),
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit harvest" }),
    ).not.toBeInTheDocument();
  });
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Edit harvest" })).toHaveFocus();
  });
});

it("opens a direct Harvest Edit URL as a dialog over the detail page", async () => {
  window.history.replaceState(null, "", "#/harvests/harvest-1?action=edit");
  wrap(<HarvestScreen initialId="harvest-1" initialTab="edit" />);
  const dialog = await screen.findByRole("dialog", { name: "Edit harvest" });
  await within(dialog).findByRole("combobox", { name: "Harvest source" });
  expect(within(dialog).getByLabelText("Material 1")).toHaveValue("fruit");
  expect(
    within(dialog).getByRole("button", { name: "Save harvest" }),
  ).toBeVisible();
  expect(document.querySelector("h1")).toBeInTheDocument();
});

it("guards browser Back with the same dirty draft and restores the detail Edit trigger", async () => {
  window.history.replaceState(null, "", "#/harvests/harvest-1");
  wrap(<HarvestScreen initialId="harvest-1" />);
  const user = userEvent.setup();
  const edit = await screen.findByRole("button", { name: "Edit harvest" });
  await user.click(edit);
  await user.type(await screen.findByLabelText("Label"), " corrected");
  act(() => {
    window.history.back();
  });
  const discard = await screen.findByRole("dialog", {
    name: "Discard unsaved Harvest changes?",
  });
  await waitFor(() => {
    expect(window.location.hash).toContain("action=edit");
  });
  await user.click(
    within(discard).getByRole("button", { name: "Continue editing" }),
  );
  expect(screen.getByLabelText("Label")).toHaveValue(" corrected");
  expect(screen.getByRole("dialog", { name: "Edit harvest" })).toBeVisible();
  act(() => {
    window.history.back();
  });
  await user.click(
    within(
      await screen.findByRole("dialog", {
        name: "Discard unsaved Harvest changes?",
      }),
    ).getByRole("button", { name: "Discard changes" }),
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit harvest" }),
    ).not.toBeInTheDocument();
  });
  await waitFor(() => {
    expect(edit).toHaveFocus();
  });
});

it("saves contextual corrections and restores focus to the retained detail action", async () => {
  window.history.replaceState(null, "", "#/harvests/harvest-1");
  wrap(<HarvestScreen initialId="harvest-1" />);
  const user = userEvent.setup();
  const edit = await screen.findByRole("button", { name: "Edit harvest" });
  await user.click(edit);
  await user.type(await screen.findByLabelText("Label"), " corrected");
  await user.click(screen.getByRole("button", { name: "Save harvest" }));
  await screen.findByText("Harvest saved.");
  expect(api.saveHarvest).toHaveBeenCalledWith(
    "harvest-1",
    expect.objectContaining({
      label: "corrected",
      items: [expect.objectContaining({ id: "item-1" })],
    }),
    "token",
    auth.capability,
  );
  expect(
    screen.queryByRole("dialog", { name: "Edit harvest" }),
  ).not.toBeInTheDocument();
  expect(edit).toHaveFocus();
});

it("Harvest deletion opens on Cancel and retains pending and failed confirmation", async () => {
  const user = userEvent.setup();
  let rejectDelete!: (reason: Error) => void;
  vi.mocked(api.deleteHarvest).mockImplementation(
    () =>
      new Promise<void>((_, reject) => {
        rejectDelete = reject;
      }),
  );
  wrap(<HarvestScreen initialId={harvest.id} />);
  const more = await screen.findByRole("button", {
    name: "Actions",
  });
  await user.click(more);
  await user.click(screen.getByRole("menuitem", { name: "Delete harvest" }));
  let dialog = screen.getByRole("dialog", { name: "Delete harvest" });
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(api.deleteHarvest).not.toHaveBeenCalled();
  expect(more).toHaveFocus();
  await user.click(more);
  await user.click(screen.getByRole("menuitem", { name: "Delete harvest" }));
  dialog = screen.getByRole("dialog", { name: "Delete harvest" });
  const confirm = within(dialog).getByRole("button", {
    name: "Delete harvest and Journal entry",
  });
  expect(confirm).toHaveClass("button--danger");
  await user.click(confirm);
  await user.keyboard("{Escape}");
  expect(dialog).toBeInTheDocument();
  act(() => {
    rejectDelete(new Error("offline"));
  });
  expect(await within(dialog).findByRole("alert")).toBeVisible();
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(more).toHaveFocus();
});

it("Harvest fallback image is labelled with its actual owner", async () => {
  const identity = {
    ...harvest.source.botanical_identity,
    scientific_name: "Coffea arabica",
    cultivar_name: null,
    common_name: "Coffee",
    created_at: harvest.created_at,
    updated_at: harvest.updated_at,
    compact_cover_kind: "local" as const,
  };
  const withPrimaryPhoto: Harvest = {
    ...harvest,
    id: "harvest-2",
    display_title: "Second collection",
    primary_photo: {
      kind: "local",
      photo_id: "harvest-photo",
      thumbnail_url: "/harvest.jpg",
    },
  };
  vi.mocked(api.listHarvests).mockResolvedValue([harvest, withPrimaryPhoto]);
  wrap(
    <RecordIdentities.Provider value={new Map([[identity.id, identity]])}>
      <HarvestScreen />
    </RecordIdentities.Provider>,
  );

  const fallback = within(
    await screen.findByRole("link", {
      name: /^(?!Open details |Edit ).*Coffee — Fruit harvest/,
    }),
  );
  expect(
    fallback.getByText("Botanical identity cover · reference"),
  ).toBeVisible();
  expect(
    (
      await fallback.findByRole("img", {
        name: `Botanical identity cover for ${harvest.display_title}`,
      })
    ).getAttribute("src"),
  ).toMatch(/^blob:/);
  expect(globalThis.fetch).toHaveBeenCalledWith(
    "/api/v1/botanical-identities/identity-1/cover-image/thumbnail",
    expect.objectContaining({ credentials: "same-origin" }),
  );

  const primary = within(
    screen.getByRole("link", {
      name: /^(?!Open details |Edit ).*Second collection/,
    }),
  );
  expect(
    (
      await primary.findByRole("img", {
        name: "Primary photo for Second collection",
      })
    ).getAttribute("src"),
  ).toMatch(/^blob:/);
  expect(primary.getByText("Primary photo")).toBeVisible();
  expect(globalThis.fetch).toHaveBeenCalledWith(
    "/harvest.jpg",
    expect.objectContaining({ credentials: "same-origin" }),
  );
  expect(
    vi
      .mocked(globalThis.fetch)
      .mock.calls.map(([input]) =>
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      ),
  ).not.toContain("/source.jpg");
});

it("Harvest directory never substitutes source-record photos and navigates to the selected record", async () => {
  const second = {
    ...harvest,
    id: "harvest-2",
    display_title: "Second collection",
    primary_photo: {
      photo_id: "photo-2",
      kind: "local" as const,
      thumbnail_url: "/api/v1/collection-photos/photo-2/thumbnail",
    },
  };
  vi.mocked(api.listHarvests).mockResolvedValue([harvest, second]);
  const user = userEvent.setup();
  wrap(<HarvestScreen />);
  const first = await screen.findByRole("link", {
    name: new RegExp(`^(?!Open details |Edit ).*${harvest.display_title}`),
  });
  expect(within(first).queryByRole("img")).not.toBeInTheDocument();
  expect(within(first).getByText("Harvest image placeholder")).toBeVisible();
  const next = screen.getByRole("link", {
    name: /^(?!Open details |Edit ).*Second collection/,
  });
  expect((await within(next).findByRole("img")).getAttribute("src")).toMatch(
    /^blob:/,
  );
  expect(globalThis.fetch).toHaveBeenCalledWith(
    second.primary_photo.thumbnail_url,
    expect.objectContaining({ credentials: "same-origin" }),
  );
  await user.click(next);
  expect(window.location.hash).toBe("#/harvests/harvest-2");
  expect(
    screen.queryByRole("complementary", { name: /preview|inspection/i }),
  ).not.toBeInTheDocument();
});

it("Harvest Details focuses its title and reconnects focus to the returning row", async () => {
  const { rerender } = wrap(<HarvestScreen />);
  await userEvent.setup().click(
    await screen.findByRole("link", {
      name: /^(?!Open details |Edit ).*Coffee — Fruit harvest/,
    }),
  );
  rerender(
    <AuthContext.Provider value={auth}>
      <HarvestScreen initialId={harvest.id} />
    </AuthContext.Provider>,
  );
  await waitFor(() => {
    expect(
      screen.getByRole("heading", { name: harvest.display_title }),
    ).toHaveFocus();
  });
  rerender(
    <AuthContext.Provider value={auth}>
      <HarvestScreen />
    </AuthContext.Provider>,
  );
  await waitFor(() => {
    expect(
      screen.getByRole("link", {
        name: /^(?!Open details |Edit ).*Coffee — Fruit harvest/,
      }),
    ).toHaveFocus();
  });
});

it("sorts Harvests by name and harvest date before pagination with undated last and URL round-trip (UX-SORT-001)", async () => {
  const rows: Harvest[] = [
    {
      ...harvest,
      id: "harvest-07",
      display_title: "Harvest 07",
      occurred_on: null,
    },
    ...Array.from({ length: 25 }, (_, i) => i + 1)
      .filter((n) => n !== 7)
      .map((n) => ({
        ...harvest,
        id: `harvest-${String(n).padStart(2, "0")}`,
        display_title: `Harvest ${String(n).padStart(2, "0")}`,
        occurred_on: { precision: "year" as const, year: 2000 + n },
      })),
  ];
  vi.mocked(api.listHarvests).mockResolvedValue(rows);
  window.history.replaceState(null, "", "#/harvests");
  const user = userEvent.setup();
  const { unmount } = wrap(<HarvestScreen />);

  const list = () => screen.getByRole("list", { name: "Harvest directory" });
  const first = () => within(list()).getAllByRole("listitem")[0];

  await screen.findByRole("list", { name: "Harvest directory" });
  expect(first()).toHaveTextContent("Harvest 07");

  const sort = screen.getByRole("combobox", { name: "Sort by" });
  expect(
    within(sort)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual([
    "Default order",
    "Name A–Z",
    "Name Z–A",
    "Newest harvest date first",
    "Oldest harvest date first",
  ]);

  await user.selectOptions(sort, "name_desc");
  expect(window.location.hash).toContain("sort=name_desc");
  expect(first()).toHaveTextContent("Harvest 25");
  await user.click(screen.getByRole("button", { name: "Next page" }));
  expect(first()).toHaveTextContent("Harvest 05");

  await user.selectOptions(sort, "newest");
  expect(window.location.hash).toContain("sort=newest");
  expect(first()).toHaveTextContent("Harvest 25");
  await user.click(screen.getByRole("button", { name: "Next page" }));
  expect(within(list()).getAllByRole("listitem").at(-1)).toHaveTextContent(
    "Harvest 07",
  );

  await user.selectOptions(sort, "oldest");
  expect(window.location.hash).toContain("sort=oldest");
  expect(first()).toHaveTextContent("Harvest 01");
  await user.click(screen.getByRole("button", { name: "Next page" }));
  expect(within(list()).getAllByRole("listitem").at(-1)).toHaveTextContent(
    "Harvest 07",
  );

  // URL round-trip
  unmount();
  window.history.replaceState(null, "", "#/harvests?sort=newest");
  wrap(<HarvestScreen />);
  await screen.findByRole("list", { name: "Harvest directory" });
  expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue(
    "newest",
  );
  expect(first()).toHaveTextContent("Harvest 25");
});

it("Harvest detail shows status chip, Record disposition primary action when held, compact table, Almanac and Lineage tab (UI-POLISH-006)", async () => {
  vi.mocked(api.getHarvest).mockResolvedValue(harvest);
  vi.mocked(inventoryApi.inventoryList).mockResolvedValue([
    {
      id: "inv-1",
      harvest_id: harvest.id,
      harvest_item_id: harvest.items[0].id,
      harvest_title: harvest.display_title,
      material_kind: harvest.items[0].material_kind,
      description: null,
      source: harvest.source,
      quantity: harvest.items[0].quantity ?? null,
      state: "active",
      location: null,
      has_dispositions: false,
      created_at: harvest.created_at,
      updated_at: harvest.updated_at,
    },
  ]);
  window.history.replaceState(null, "", `#/harvests/${harvest.id}`);
  const user = userEvent.setup();
  wrap(<HarvestScreen initialId={harvest.id} />);
  expect(
    await screen.findByRole("heading", { name: harvest.display_title }),
  ).toBeVisible();
  expect(
    screen.getAllByRole("tab").map((tab) => tab.firstChild?.textContent),
  ).toEqual(["Overview", "Converted lots", "Photos", "Lineage"]);
  expect(
    await screen.findByRole("button", {
      name: "Record disposition",
    }),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "Full lineage" }),
  ).not.toBeInTheDocument();
  const almanac = screen.getByRole("region", { name: "Almanac" });
  expect(almanac).toBeVisible();
  expect(
    almanac.querySelector('.action-icon [data-icon="harvest"]'),
  ).toBeInTheDocument();
  expect(screen.getByRole("table")).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "Lineage" }));
  expect(window.location.hash).toBe(`#/harvests/${harvest.id}?tab=lineage`);
  await user.click(screen.getByRole("button", { name: "Actions" }));
  const items = screen.getAllByRole("menuitem");
  expect(items.map((el) => el.textContent.trim())).toEqual(["Delete harvest"]);
  expect(screen.getByRole("button", { name: "Edit harvest" })).toBeVisible();
  // Delete is the only menu entry, so no separator precedes it.
  expect(screen.queryByRole("separator")).not.toBeInTheDocument();
});
