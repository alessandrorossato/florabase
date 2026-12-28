import { expectInvalidField } from "../components/form/formTestHelpers";
import { pickReference } from "../test/referencePicker";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { ApiError } from "../auth/api";
import { FieldOutboxContext } from "../field-capture/outbox/context";
import { acquireTestAuth } from "../test/auth";
import { outboxWithWaitingMove } from "../test/waitingMove";
import {
  StoredMaterialDirectory,
  StoredMaterialSection,
} from "./StoredMaterial";
import { InventoryDialog } from "./InventoryDialog";
import { type Harvest } from "./api";
import * as api from "./inventoryApi";
import { type Inventory } from "./inventoryApi";
vi.mock("./inventoryApi", async (original) => ({
  ...(await original<typeof import("./inventoryApi")>()),
  inventoryList: vi.fn(),
  saveInventory: vi.fn(),
  recordDisposition: vi.fn(),
  removeInventory: vi.fn(),
  dispositionHistory: vi.fn(),
}));
vi.mock("../locations/api", async (original) => ({
  ...(await original<typeof import("../locations/api")>()),
  listLocations: vi.fn(() =>
    Promise.resolve([
      {
        id: "storage",
        display_path: "Fridge → Long seed drawer",
        usage_scopes: ["harvest_inventory"],
        retired_at: null,
      },
    ]),
  ),
}));
let auth: AuthContextValue;
const item: Harvest["items"][number] = {
  display_order: 0,
  description: null,
  id: "item",
  material_kind: "seed",
  quantity: {
    kind: "item_count",
    value: "10",
    unit: null,
    is_approximate: false,
  },
};
const source: Harvest["source"] = {
  id: "source",
  type: "plant",
  label: "Old coffee",
  display_name: "Old coffee",
  lifecycle: "dead",
  botanical_identity: { id: "identity", display_label: "Coffea arabica" },
};
const harvest: Harvest = {
  id: "harvest",
  plant_id: "source",
  plant_group_id: null,
  label: null,
  display_title: "Coffee seed harvest",
  source,
  occurred_on: null,
  notes: null,
  event_id: "event",
  items: [{ ...item, id: "item", display_order: 0, description: null }],
  created_at: "2026-10-03T00:00:00Z",
  updated_at: "2026-10-03T00:00:00Z",
};
const inventory: Inventory = {
  id: "inventory",
  harvest_item_id: "item",
  harvest_id: "harvest",
  harvest_title: harvest.display_title,
  source,
  material_kind: "seed",
  description: null,
  state: "active",
  quantity: item.quantity ?? null,
  location: null,
  has_dispositions: false,
  created_at: harvest.created_at,
  updated_at: harvest.updated_at,
};
function wrap(child: React.ReactNode) {
  return render(
    <AuthContext.Provider value={auth}>{child}</AuthContext.Provider>,
  );
}
beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "token" })).auth;
  window.history.replaceState(null, "", "#/harvests?tab=stored-material");
  vi.mocked(api.inventoryList).mockResolvedValue([]);
  vi.mocked(api.saveInventory).mockResolvedValue(inventory);
  vi.mocked(api.recordDisposition).mockResolvedValue([]);
  vi.mocked(api.dispositionHistory).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("focuses the exact retained inventory reached from History", async () => {
  window.history.replaceState(
    null,
    "",
    "#/harvests/harvest?inventory=inventory",
  );
  vi.mocked(api.inventoryList).mockResolvedValue([inventory]);
  wrap(<StoredMaterialSection harvest={harvest} />);
  await waitFor(() => {
    expect(document.getElementById("inventory-inventory")).toHaveFocus();
  });
});
it("a QR inventory hash change focuses the retained record on an already-open Harvest", async () => {
  window.history.replaceState(null, "", "#/harvests/harvest");
  vi.mocked(api.inventoryList).mockResolvedValue([inventory]);
  wrap(<StoredMaterialSection harvest={harvest} />);
  await screen.findByText("Remaining");
  window.history.replaceState(
    null,
    "",
    "#/harvests/harvest?inventory=inventory",
  );
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  // The section registers its hashchange listener in a passive effect, which may not have
  // flushed yet when the event fires. The effect then focuses from the current hash when it
  // registers, so focus still lands on the record: wait for it rather than assuming the
  // listener was already attached (this synchronous assertion failed intermittently).
  await waitFor(() => {
    expect(document.getElementById("inventory-inventory")).toHaveFocus();
  });
});
it("shows untracked opt-in separately from historical collection", async () => {
  wrap(<StoredMaterialSection harvest={harvest} />);
  expect(
    await screen.findByText("Not tracked as stored material"),
  ).toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: "Track stored material" }),
  );
  const dialog = screen.getByRole("dialog", { name: "Track stored material" });
  expect(within(dialog).getByText("Collected:")).toBeVisible();
  expect(within(dialog).getByLabelText("Remaining now amount")).toHaveValue(
    "10",
  );
  expect(screen.queryByText(/Add to seed inventory/i)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /transfer|death|seedlot/i }),
  ).not.toBeInTheDocument();
});
it("confirms a smaller current amount with explicit Location selection", async () => {
  const saved = vi.fn();
  wrap(<InventoryDialog item={item} onClose={vi.fn()} onSaved={saved} />);
  await screen.findByLabelText("Storage Location");
  await userEvent.clear(screen.getByLabelText("Remaining now amount"));
  await userEvent.type(screen.getByLabelText("Remaining now amount"), "8");
  await userEvent.click(screen.getByLabelText("Storage Location"));
  await userEvent.click(
    screen.getByRole("option", { name: "Fridge → Long seed drawer" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Track stored material" }),
  );
  expect(api.saveInventory).toHaveBeenCalledWith(
    "item",
    undefined,
    {
      state: "active",
      quantity: { ...item.quantity, value: "8" },
      location_id: "storage",
    },
    "token",
    auth.capability,
  );
  expect(saved).toHaveBeenCalled();
});
it.each(api.dispositionKinds)(
  "records exact partial $label with no client-rounded arithmetic",
  async ({ id }) => {
    wrap(
      <InventoryDialog
        item={item}
        inventory={inventory}
        disposition
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText("Disposition"), id);
    await userEvent.type(screen.getByLabelText("Amount used amount"), "3");
    expect(
      screen.getByText(/exact amount used will be subtracted/),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Record disposition" }),
    );
    expect(api.recordDisposition).toHaveBeenCalledWith(
      "inventory",
      expect.objectContaining({
        kind: id,
        mode: "partial",
        quantity: { ...item.quantity, value: "3" },
        resulting_quantity: null,
      }),
      "token",
      auth.capability,
    );
  },
);
it("requires confirmed approximate remainder and preserves weight units", async () => {
  const stock: Inventory = {
    ...inventory,
    quantity: { kind: "weight", unit: "g", value: "100", is_approximate: true },
  };
  wrap(
    <InventoryDialog
      item={item}
      inventory={stock}
      disposition
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  expect(screen.getByText(/About 100 g/)).toBeVisible();
  await userEvent.selectOptions(
    screen.getByLabelText("Amount used precision"),
    "unknown",
  );
  await userEvent.type(
    screen.getByLabelText("Confirmed remaining now amount"),
    "60",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Record disposition" }),
  );
  expect(api.recordDisposition).toHaveBeenCalledWith(
    "inventory",
    expect.objectContaining({
      quantity: null,
      resulting_quantity: {
        kind: "weight",
        unit: "g",
        value: "60",
        is_approximate: true,
      },
    }),
    "token",
    auth.capability,
  );
});
it("unknown partial stock stays unknown and use-all is explicit", async () => {
  wrap(
    <InventoryDialog
      item={item}
      inventory={{ ...inventory, quantity: null }}
      disposition
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  expect(screen.getByText("Remaining quantity stays unknown.")).toBeVisible();
  await userEvent.selectOptions(
    screen.getByLabelText("Material leaving stock"),
    "use_all",
  );
  expect(
    screen.queryByLabelText("Amount used precision"),
  ).not.toBeInTheDocument();
  expect(screen.getByText(/marks stored material depleted/)).toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: "Record disposition" }),
  );
  expect(api.recordDisposition).toHaveBeenCalledWith(
    "inventory",
    expect.objectContaining({
      mode: "use_all",
      quantity: null,
      resulting_quantity: null,
    }),
    "token",
    auth.capability,
  );
});
it("retains disposition history, blocks removal and permits current correction", async () => {
  vi.mocked(api.inventoryList).mockResolvedValue([
    { ...inventory, state: "depleted", quantity: null, has_dispositions: true },
  ]);
  vi.mocked(api.dispositionHistory).mockResolvedValue([
    {
      id: "fact",
      inventory_id: "inventory",
      kind: "gifted",
      mode: "use_all",
      occurred_on: null,
      quantity: item.quantity ?? null,
      before: { state: "active", quantity: item.quantity ?? null },
      after: { state: "depleted", quantity: null },
      notes: "Given to a friend",
      created_at: harvest.created_at,
    },
  ]);
  wrap(<StoredMaterialSection harvest={harvest} />);
  await userEvent.click(
    await screen.findByRole("button", { name: "More Seeds actions" }),
  );
  await screen.findByRole("button", { name: "Edit stored material" });
  expect(
    screen.queryByRole("button", { name: "Record disposition" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Remove tracking" }),
  ).not.toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Show disposition history" }),
  );
  expect(await screen.findByText("Given to a friend")).toBeVisible();
  expect(screen.getByText("After: Depleted · no material held")).toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: "More Seeds actions" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Edit stored material" }),
  );
  // MOVE-001: an existing inventory shows its Location read-only, changed through Move….
  expect(
    await screen.findByText("Correct location without history"),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText("Storage Location")).not.toBeInTheDocument();
  await userEvent.selectOptions(
    screen.getByLabelText("Inventory state"),
    "active",
  );
  await userEvent.click(
    within(
      screen.getByRole("dialog", { name: "Edit stored material" }),
    ).getByRole("button", { name: "Edit stored material" }),
  );
  expect(api.saveInventory).toHaveBeenCalledWith(
    "item",
    "inventory",
    expect.objectContaining({
      state: "active",
      quantity: null,
      location_correction: false,
    }),
    "token",
    auth.capability,
  );
  // MOVE-001 review F1: without a correction the stale form Location is not sent.
  expect(vi.mocked(api.saveInventory).mock.calls[0][2]).not.toHaveProperty(
    "location_id",
  );
});
it("removes never-used tracking only after explicit confirmation", async () => {
  vi.mocked(api.inventoryList).mockResolvedValue([inventory]);
  wrap(<StoredMaterialSection harvest={harvest} />);
  await userEvent.click(
    await screen.findByRole("button", { name: "More Seeds actions" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Remove tracking" }),
  );
  const dialog = screen.getByRole("dialog", {
    name: "Remove inventory tracking",
  });
  await userEvent.click(
    within(dialog).getByRole("button", { name: "Remove tracking" }),
  );
  expect(api.removeInventory).toHaveBeenCalledWith(
    "inventory",
    "token",
    auth.capability,
  );
});
it("directory defaults to active and retained depleted state remains reachable", async () => {
  vi.mocked(api.inventoryList).mockResolvedValue([
    inventory,
    { ...inventory, id: "depleted", state: "depleted", quantity: null },
  ]);
  wrap(<StoredMaterialDirectory />);
  expect(await screen.findByLabelText("Directory results")).toHaveTextContent(
    /1–1 of 1 item/,
  );
  await userEvent.click(
    await screen.findByRole("button", {
      name: "Create or record for Coffee seed harvest",
    }),
  );
  expect(
    screen.getByRole("link", {
      name: /Coffee seed harvest/,
    }),
  ).toHaveAttribute("href", "#/harvests/harvest?inventory=inventory");
  await userEvent.click(screen.getByRole("button", { name: /^Filters/ }));
  await userEvent.selectOptions(screen.getByLabelText("State"), "depleted");
  await userEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(screen.getByText(/Depleted · no material held/)).toBeVisible();
  expect(api.dispositionHistory).not.toHaveBeenCalled();
});
it("shows domain conflict, preserves entered data, and focuses the amount", async () => {
  vi.mocked(api.recordDisposition).mockRejectedValue(
    new ApiError(409, null, {
      detail: {
        code: "inventory_quantity_exceeded",
        message: "Partial usage must be smaller than the exact balance",
      },
    }),
  );
  wrap(
    <InventoryDialog
      item={item}
      inventory={inventory}
      disposition
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  await userEvent.type(screen.getByLabelText("Amount used amount"), "11");
  await userEvent.click(
    screen.getByRole("button", { name: "Record disposition" }),
  );
  await expectInvalidField(
    screen.getByLabelText("Amount used amount"),
    /^Partial usage must be smaller/,
  );
  expect(screen.getByLabelText("Amount used amount")).toHaveValue("11");
});

it("asks for a whole number of items before sending", async () => {
  wrap(
    <InventoryDialog
      item={item}
      inventory={inventory}
      disposition
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  await userEvent.type(screen.getByLabelText("Amount used amount"), "1.5");
  await userEvent.click(
    screen.getByRole("button", { name: "Record disposition" }),
  );
  await expectInvalidField(
    screen.getByLabelText("Amount used amount"),
    "Enter a whole number.",
  );
  expect(api.recordDisposition).not.toHaveBeenCalled();
});

it("filters stored material by exact source identity with state, material, Location and text", async () => {
  const stored: Inventory = {
    ...inventory,
    location: { id: "storage", display_path: "Fridge → Long seed drawer" },
  };
  const other: Inventory = {
    ...stored,
    id: "other-inventory",
    harvest_id: "other-harvest",
    harvest_title: "Coffea arabica misleading title",
    source: {
      ...source,
      type: "plant_group",
      botanical_identity: { id: "other", display_label: "Acer palmatum" },
    },
  };
  vi.mocked(api.inventoryList).mockResolvedValue([
    stored,
    other,
    { ...stored, id: "depleted", state: "depleted", quantity: null },
  ]);
  const user = userEvent.setup();
  wrap(<StoredMaterialDirectory />);
  await screen.findByLabelText("Directory results");
  await user.click(screen.getByRole("button", { name: /^Filters/ }));
  await user.type(
    screen.getByRole("combobox", { name: "Botanical identity" }),
    "Coffea",
  );
  await user.keyboard("{Enter}");
  expect(
    screen.queryByText("Coffea arabica misleading title"),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    /1–1 of 1 item/,
  );
  await user.selectOptions(screen.getByLabelText("Material"), "fruit");
  expect(
    screen.getByText("No stored material matches these filters."),
  ).toBeVisible();
  await user.selectOptions(screen.getByLabelText("Material"), "seed");
  await pickReference(
    user,
    screen.getByLabelText("Storage Location"),
    "Fridge → Long seed drawer",
  );
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.type(screen.getByLabelText("Search stored material"), "missing");
  expect(
    screen.getByText("No stored material matches these filters."),
  ).toBeVisible();
  await user.clear(screen.getByLabelText("Search stored material"));
  await user.click(screen.getByRole("button", { name: /^Filters/ }));
  await user.selectOptions(screen.getByLabelText("State"), "");
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    /1–2 of 2 items/,
  );
  await user.click(
    screen.getByRole("button", { name: "Clear botanical identity filter" }),
  );
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    /1–3 of 3 items/,
  );
  expect(api.inventoryList).toHaveBeenCalledTimes(1);
});

it("BULK-001 selects only active Stored material and clears on search", async () => {
  vi.mocked(api.inventoryList).mockResolvedValue([
    inventory,
    { ...inventory, id: "depleted", state: "depleted", quantity: null },
  ]);
  wrap(<StoredMaterialDirectory />);
  const user = userEvent.setup();
  await screen.findByLabelText("Directory results");
  await user.click(screen.getByRole("button", { name: "Select items" }));
  await user.click(screen.getByRole("button", { name: "Select visible" }));
  expect(screen.getByText("1 selected")).toBeVisible();
  expect(
    screen.getByRole("checkbox", { name: /Select Stored seed/ }),
  ).toBeChecked();
  await user.type(
    screen.getByRole("searchbox", { name: /Search stored material/i }),
    "Coffee",
  );
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
});

it("Stored labels remain on the owning Harvest workflow and are excluded from the creation menu", async () => {
  vi.mocked(api.inventoryList).mockResolvedValue([inventory]);
  const view = wrap(<StoredMaterialDirectory />);
  const details = await screen.findByRole("link", {
    name: /Coffee seed harvest/,
  });
  expect(details).toHaveAttribute(
    "href",
    "#/harvests/harvest?inventory=inventory",
  );
  await userEvent.click(
    await screen.findByRole("button", {
      name: "Create or record for Coffee seed harvest",
    }),
  );
  expect(
    screen.queryByRole("link", { name: "Print label" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create Seed lot" })).toBeVisible();
  view.unmount();
  wrap(<StoredMaterialSection harvest={harvest} />);
  await userEvent.click(
    await screen.findByRole("button", { name: "More Seeds actions" }),
  );
  expect(
    await screen.findByRole("link", { name: "Print label" }),
  ).toHaveAttribute("href", "#/labels?kind=stored-material&record=inventory");
});

it("uses complete media, identity and metric columns with grouped tools and removable filters", async () => {
  vi.mocked(api.inventoryList).mockResolvedValue([
    { ...inventory, quantity: null },
  ]);
  wrap(<StoredMaterialDirectory />);
  const user = userEvent.setup();
  await screen.findByLabelText("Directory results");
  const toolbar = screen.getByRole("group", {
    name: "Stored material toolbar",
  });
  expect(within(toolbar).getByRole("searchbox")).toBeVisible();
  const row = within(
    screen.getByRole("list", { name: "Stored material directory" }),
  ).getByRole("link", {
    name: /Coffee seed harvest/,
  });
  const directoryRow = row.closest("li");
  if (!directoryRow) throw new Error("Stored material must be in a row");
  expect(row).toHaveAttribute("href", "#/harvests/harvest?inventory=inventory");
  expect(row).not.toHaveAttribute("aria-pressed");
  expect(
    within(directoryRow).queryByRole("button", { name: /Open details|Edit/i }),
  ).not.toBeInTheDocument();
  expect(
    within(directoryRow).queryByRole("link", { name: /Open details|Edit/i }),
  ).not.toBeInTheDocument();
  await user.click(row);
  expect(window.location.hash).toBe("#/harvests/harvest?inventory=inventory");
  expect(
    screen.queryByRole("complementary", {
      name: "Stored material inspection",
    }),
  ).not.toBeInTheDocument();

  expect(
    within(row).getByText("Coffee seed harvest", { exact: false }),
  ).toBeVisible();
  expect(row).toHaveTextContent("Unknown quantity");
  expect(row).toHaveTextContent("Storage Location not recorded");
  expect(row).not.toHaveTextContent("Depleted");
  expect(within(row).getByText("Active", { exact: true })).toBeVisible();
  await user.type(within(toolbar).getByRole("searchbox"), "Coffee");
  await user.click(screen.getByRole("button", { name: "Remove state filter" }));
  expect(within(toolbar).getByRole("searchbox")).toHaveValue("Coffee");
  await user.click(within(toolbar).getByRole("button", { name: "Filters" }));
  expect(
    screen
      .getAllByRole("combobox")
      .map(
        (element) =>
          element.getAttribute("aria-label") ??
          document.querySelector(`label[for="${element.id}"]`)?.textContent,
      ),
  ).toEqual([
    "Sort by",
    "Botanical identity",
    "State",
    "Storage Location",
    "Material",
    "Items per page",
  ]);
});

it("restores focus to More after cancelling an inventory correction", async () => {
  vi.mocked(api.inventoryList).mockResolvedValue([inventory]);
  wrap(<StoredMaterialSection harvest={harvest} />);
  const user = userEvent.setup();
  const more = await screen.findByRole("button", {
    name: "More Seeds actions",
  });
  await user.click(more);
  await user.click(
    screen.getByRole("button", { name: "Edit stored material" }),
  );
  const dialog = screen.getByRole("dialog", { name: "Edit stored material" });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(more).toHaveFocus();
});

it("tracking removal opens safely on Cancel and restores More", async () => {
  const user = userEvent.setup();
  vi.mocked(api.inventoryList).mockResolvedValue([inventory]);
  wrap(<StoredMaterialSection harvest={harvest} />);
  const more = await screen.findByRole("button", {
    name: "More Seeds actions",
  });
  await user.click(more);
  await user.click(screen.getByRole("button", { name: "Remove tracking" }));
  const dialog = screen.getByRole("dialog", {
    name: "Remove inventory tracking",
  });
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
  expect(
    within(dialog).getByRole("button", { name: "Remove tracking" }),
  ).toHaveClass("button--danger");
  await user.keyboard("{Enter}");
  expect(api.removeInventory).not.toHaveBeenCalled();
  expect(more).toHaveFocus();
});

it.each([false, true])(
  "protects changed inventory/disposition drafts (%s) and closes pristine forms",
  async (disposition) => {
    const user = userEvent.setup();
    const close = vi.fn();
    const rendered = wrap(
      <InventoryDialog
        item={item}
        inventory={inventory}
        disposition={disposition}
        onClose={close}
        onSaved={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(close).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("dialog", {
        name: "Discard unsaved stored material changes?",
      }),
    ).not.toBeInTheDocument();
    close.mockClear();
    if (disposition)
      await user.type(screen.getByLabelText("Notes"), "retain draft");
    else
      await user.selectOptions(
        screen.getByLabelText("Inventory state"),
        "depleted",
      );
    await user.keyboard("{Escape}");
    expect(
      await screen.findByRole("dialog", {
        name: "Discard unsaved stored material changes?",
      }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Continue editing" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      await screen.findByRole("dialog", {
        name: "Discard unsaved stored material changes?",
      }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Continue editing" }));
    expect(close).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(
      await screen.findByRole("button", { name: "Discard changes" }),
    );
    expect(close).toHaveBeenCalledOnce();
    rendered.unmount();
  },
);

it("retains tracking removal through pending Escape and failure", async () => {
  const user = userEvent.setup();
  let rejectRemoval!: (reason: Error) => void;
  vi.mocked(api.removeInventory).mockImplementation(
    () =>
      new Promise<void>((_, reject) => {
        rejectRemoval = reject;
      }),
  );
  vi.mocked(api.inventoryList).mockResolvedValue([inventory]);
  wrap(<StoredMaterialSection harvest={harvest} />);
  const more = await screen.findByRole("button", {
    name: "More Seeds actions",
  });
  await user.click(more);
  await user.click(screen.getByRole("button", { name: "Remove tracking" }));
  const dialog = screen.getByRole("dialog", {
    name: "Remove inventory tracking",
  });
  await user.click(
    within(dialog).getByRole("button", { name: "Remove tracking" }),
  );
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
  await user.keyboard("{Escape}");
  expect(dialog).toBeInTheDocument();
  rejectRemoval(new Error("offline"));
  await waitFor(() => {
    expect(within(dialog).getByRole("alert")).toBeVisible();
  });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(more).toHaveFocus();
});

it("directory Edit opens the exact inventory's existing editor and returns focus without saving", async () => {
  if (!item.quantity)
    throw new Error("Expected a quantified inventory fixture");
  const second = {
    ...inventory,
    id: "second-inventory",
    harvest_item_id: "second-item",
    quantity: { ...item.quantity, value: "7" },
  };
  vi.mocked(api.inventoryList).mockResolvedValue([inventory, second]);
  window.history.replaceState(
    null,
    "",
    "#/harvests/harvest?inventory=second-inventory&inventoryAction=edit",
  );
  const user = userEvent.setup();
  wrap(
    <StoredMaterialSection
      harvest={{
        ...harvest,
        items: [
          ...harvest.items,
          { ...harvest.items[0], id: "second-item", display_order: 1 },
        ],
      }}
    />,
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Edit stored material",
  });
  expect(within(dialog).getByLabelText("Remaining now amount")).toHaveValue(
    "7",
  );
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await waitFor(() => {
    expect(document.getElementById("inventory-second-inventory")).toHaveFocus();
  });
  expect(api.saveInventory).not.toHaveBeenCalled();
});

it("sorts Stored material by name before pagination and round-trips URL state (UX-SORT-001)", async () => {
  const rows: Inventory[] = [
    {
      ...inventory,
      id: "inv-07",
      harvest_item_id: "item-07",
      harvest_title: "Batch 07",
    },
    ...Array.from({ length: 25 }, (_, i) => i + 1)
      .filter((n) => n !== 7)
      .map((n) => ({
        ...inventory,
        id: `inv-${String(n).padStart(2, "0")}`,
        harvest_item_id: `item-${String(n).padStart(2, "0")}`,
        harvest_title: `Batch ${String(n).padStart(2, "0")}`,
      })),
  ];
  vi.mocked(api.inventoryList).mockResolvedValue(rows);
  window.history.replaceState(null, "", "#/harvests?tab=stored-material");
  const user = userEvent.setup();
  const { unmount } = wrap(<StoredMaterialDirectory />);

  const list = () =>
    screen.getByRole("list", { name: "Stored material directory" });
  const first = () => within(list()).getAllByRole("listitem")[0];

  await screen.findByRole("list", { name: "Stored material directory" });
  expect(first()).toHaveTextContent("Batch 07");

  const sort = screen.getByRole("combobox", { name: "Sort by" });
  expect(
    within(sort)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["Default order", "Name A–Z", "Name Z–A"]);

  await user.selectOptions(sort, "name_desc");
  expect(window.location.hash).toContain("sort=name_desc");
  expect(first()).toHaveTextContent("Batch 25");

  await user.click(screen.getByRole("button", { name: "Next page" }));
  expect(first()).toHaveTextContent("Batch 05");

  await user.selectOptions(sort, "name");
  expect(window.location.hash).toContain("sort=name");
  expect(first()).toHaveTextContent("Batch 01");

  // URL round-trip
  unmount();
  window.history.replaceState(
    null,
    "",
    "#/harvests?tab=stored-material&sort=name_desc",
  );
  wrap(<StoredMaterialDirectory />);
  await screen.findByRole("list", { name: "Stored material directory" });
  expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue(
    "name_desc",
  );
  expect(first()).toHaveTextContent("Batch 25");
});

it("closes on a click outside, and asks first when something changed", async () => {
  const onClose = vi.fn();
  wrap(<InventoryDialog item={item} onClose={onClose} onSaved={vi.fn()} />);
  const dialog = screen.getByRole("dialog", { name: "Track stored material" });
  fireEvent.click(dialog, { clientX: -10, clientY: -10 });
  expect(onClose).toHaveBeenCalledTimes(1);
  await userEvent.type(screen.getByLabelText("Remaining now amount"), "8");
  fireEvent.click(dialog, { clientX: -10, clientY: -10 });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("dialog", {
      name: "Discard unsaved stored material changes?",
    }),
  ).toBeVisible();
});
it("directory shows where a stored item goes while its move waits to be sent", async () => {
  vi.mocked(api.inventoryList).mockResolvedValue([
    { ...inventory, location: { id: "storage", display_path: "Fridge" } },
    { ...inventory, id: "other", harvest_title: "Other harvest" },
  ]);
  wrap(
    <FieldOutboxContext
      value={outboxWithWaitingMove("harvest_inventory", "inventory")}
    >
      <StoredMaterialDirectory />
    </FieldOutboxContext>,
  );
  const moved = await screen.findByRole("link", {
    name: /Coffee seed harvest/,
  });
  expect(moved).toHaveTextContent("Fridge");
  expect(moved).toHaveTextContent("Greenhouse · Waiting to send");
  expect(
    screen.getByRole("link", { name: /Other harvest/ }),
  ).not.toHaveTextContent("Waiting to send");
});
