import { browserBack } from "../test/history";
import { recordRouteProps, useHashRoute } from "../test/hashRoute";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { expectInvalidField } from "../components/form/formTestHelpers";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { ApiError } from "../auth/api";
import { acquireTestAuth } from "../test/auth";
import { listSuppliers } from "../suppliers/api";
import {
  getOrder,
  listOrders,
  saveOrder,
  deleteOrder,
  orderTotal,
  type OrderDetail,
} from "./api";
import { previewPurchase, applyPurchase, purchaseChoices } from "./purchaseApi";
import { OrderScreen } from "./OrderScreen";
import { savedViewHash } from "../saved-views/state";

vi.mock("./purchaseApi", () => ({
  previewPurchase: vi.fn(),
  applyPurchase: vi.fn(),
  purchaseChoices: vi.fn(),
}));
const settings = vi.hoisted(() => vi.fn());
vi.mock("../settings/api", () => ({ getApplicationSettings: settings }));
vi.mock("../suppliers/api", () => ({ listSuppliers: vi.fn() }));
vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  getOrder: vi.fn(),
  listOrders: vi.fn(),
  saveOrder: vi.fn(),
  deleteOrder: vi.fn(),
}));
const id = "01900000-0000-7000-8000-000000000911";
const supplierId = "01900000-0000-7000-8000-000000000912";
let auth: AuthContextValue;
const detail: OrderDetail = {
  id,
  supplier_id: supplierId,
  supplier: { id: supplierId, name: "Nursery" },
  ordered_on: { precision: "month", year: 2026, month: 10 },
  order_reference: "REF-1",
  total_price: "42.5000",
  shipping_cost: null,
  order_total: "42.5000",
  currency: "EUR",
  notes: "Known purchase",
  seed_lot_count: 2,
  vegetative_lot_count: 0,
  created_at: "2026-10-08T10:00:00Z",
  updated_at: "2026-10-08T10:00:00Z",
  seed_lots: [
    {
      id: "01900000-0000-7000-8000-000000000921",
      label: "Packet A",
      botanical_identity: { id, display_label: "Basil" },
      lifecycle: "active",
      acquisition_date: null,
    },
    {
      id: "01900000-0000-7000-8000-000000000922",
      label: "Packet B",
      botanical_identity: { id, display_label: "Basil" },
      lifecycle: "active",
      acquisition_date: null,
    },
  ],
  seed_lots_total: 2,
  seed_lots_offset: 0,
  seed_lots_limit: 50,
  vegetative_lots: [],
  vegetative_lots_total: 0,
  vegetative_lots_offset: 0,
  vegetative_lots_limit: 50,
};
const supplier = {
  id: supplierId,
  name: "Nursery",
  kind: "nursery" as const,
  website: null,
  email: null,
  phone: null,
  notes: null,
  retired_at: null,
  created_at: detail.created_at,
  updated_at: detail.updated_at,
  usage_counts: {
    seed_lots_active: 0,
    seed_lots_total: 0,
    plants_active: 0,
    plants_total: 0,
    plant_groups_active: 0,
    plant_groups_total: 0,
    direct_records_active: 0,
    direct_records_total: 0,
  },
};
function mount(initialId?: string, initialTab?: string) {
  return render(
    <AuthContext.Provider value={auth}>
      <OrderScreen initialId={initialId} initialTab={initialTab} />
    </AuthContext.Provider>,
  );
}
function RoutedOrders() {
  const hash = useHashRoute();
  return <OrderScreen {...recordRouteProps(hash, "orders")} />;
}
/** Mount with App-like hash routing, so detail Edit reaches its `?tab=edit` route. */
function mountRouted(hash: string) {
  window.history.replaceState(null, "", hash);
  return render(
    <AuthContext.Provider value={auth}>
      <RoutedOrders />
    </AuthContext.Provider>,
  );
}
function orderRow() {
  return screen.findByRole("link", { name: "REF-1" });
}
beforeEach(async () => {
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
  window.history.replaceState(null, "", "#/orders");
  settings.mockResolvedValue({ default_currency: null });
  vi.mocked(listSuppliers).mockResolvedValue([supplier]);
  vi.mocked(listOrders).mockResolvedValue({
    items: [detail],
    total: 1,
    offset: 0,
    limit: 20,
  });
  vi.mocked(getOrder).mockResolvedValue(detail);
  vi.mocked(saveOrder).mockResolvedValue(detail);
  vi.mocked(deleteOrder).mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "#/dashboard");
});

test("directory exposes exact price, partial date, authoritative count and a hidden search label", async () => {
  const user = userEvent.setup();
  mount();
  const row = await orderRow();
  expect(
    screen
      .getByRole("heading", { level: 1, name: "Orders" })
      .closest(".page-header"),
  ).toHaveClass("page-header--directory");
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  expect(row.closest("li")).not.toHaveAttribute("data-selected");
  expect(screen.getByText("€ 42.50")).toBeVisible();
  expect(screen.getByText("2026-10 · Nursery")).toBeVisible();
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    /1–1 of 1 item/,
  );
  expect(screen.getByText("Search Orders", { selector: "label" })).toHaveClass(
    "sr-only",
  );

  await user.click(row);
  expect(window.location.hash).toBe(`#/orders/${id}`);
  await browserBack();

  fireEvent.change(screen.getByLabelText("Search Orders"), {
    target: { value: "ABC" },
  });
  await user.click(screen.getByRole("button", { name: "Filters" }));
  const filters = screen.getByRole("dialog", { name: "Orders filters" });
  const supplierControl = within(filters).getByRole("combobox", {
    name: "Supplier",
  });
  await user.click(supplierControl);
  await user.click(within(filters).getByRole("option", { name: "Nursery" }));
  await waitFor(() => {
    expect(listOrders).toHaveBeenLastCalledWith(
      "ABC",
      supplierId,
      0,
      auth.capability,
      expect.any(AbortSignal),
      20,
      "",
    );
  });
  expect(
    screen.getByRole("button", { name: "Remove supplier filter" }),
  ).toHaveTextContent("Supplier: Nursery");
  expect(
    savedViewHash("orders", 1, { q: "ABC", supplier_id: supplierId }),
  ).toBe(`#/orders?q=ABC&supplier_id=${supplierId}`);
});

test("empty, loading and error states are actionable", async () => {
  vi.mocked(listOrders).mockReturnValueOnce(new Promise(() => undefined));
  const view = mount();
  expect(screen.getByText("Loading Orders…")).toBeVisible();
  view.unmount();
  vi.mocked(listOrders).mockRejectedValueOnce(new ApiError(500));
  mount();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not load Orders",
  );
  vi.mocked(listOrders).mockResolvedValue({
    items: [],
    total: 0,
    offset: 0,
    limit: 20,
  });
  await userEvent.click(screen.getByRole("button", { name: "Retry Orders" }));
  expect(
    await screen.findByRole("heading", { name: "No orders yet" }),
  ).toBeVisible();
  expect(screen.queryByText(/0 total/i)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("navigation", { name: "Pagination" }),
  ).not.toBeInTheDocument();
});

test("new Order keeps unknown date and absent price, then sends the exact supplied pair", async () => {
  const user = userEvent.setup();
  mount();
  await orderRow();
  const create = screen.getByRole("button", { name: "New Order" });
  await user.click(create);
  const dialog = screen.getByRole("dialog", { name: "New Order" });
  expect(
    within(dialog).getByText("Order date precision", { selector: "label" }),
  ).toHaveClass("sr-only");
  expect(within(dialog).queryByText("Precision")).not.toBeInTheDocument();
  expect(within(dialog).getByLabelText("Goods total")).not.toBeRequired();
  expect(within(dialog).getByLabelText("Currency")).not.toBeRequired();
  expect(
    within(dialog).getByRole("combobox", { name: "Supplier" }),
  ).not.toBeRequired();
  expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeVisible();
  await user.type(within(dialog).getByLabelText("Order reference"), "NEW");
  await user.type(
    within(dialog).getByLabelText("Goods total"),
    "0.010000000000000001",
  );
  expect(within(dialog).getByLabelText("Currency")).toBeRequired();
  await user.type(within(dialog).getByLabelText("Currency"), "USD");
  expect(within(dialog).getByLabelText("Goods total")).toBeRequired();
  await user.clear(within(dialog).getByLabelText("Currency"));
  expect(within(dialog).getByLabelText("Goods total")).not.toBeRequired();
  await user.type(within(dialog).getByLabelText("Currency"), "USD");
  await user.click(
    within(dialog).getByRole("button", { name: "Create Order" }),
  );
  await waitFor(() => {
    expect(saveOrder).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        ordered_on: null,
        supplier_id: null,
        total_price: "0.010000000000000001",
        currency: "USD",
        order_reference: "NEW",
      }),
      "csrf",
      auth.capability,
    );
  });
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  expect(screen.getByRole("status")).toHaveTextContent("Order created.");
});

test("pristine backdrop click closes New Order and restores focus without confirmation", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  mount();
  await orderRow();
  const create = screen.getByRole("button", { name: "New Order" });
  await user.click(create);
  const dialog = screen.getByRole("dialog", { name: "New Order" });
  fireEvent.click(dialog, { clientX: 10, clientY: 10 });
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(create).toHaveFocus();
  confirm.mockRestore();
});

test("dirty New Order protects backdrop, Escape and Cancel; inside clicks never dismiss", async () => {
  const user = userEvent.setup();
  mount();
  await orderRow();
  await user.click(screen.getByRole("button", { name: "New Order" }));
  const dialog = screen.getByRole("dialog", { name: "New Order" });
  const reference = within(dialog).getByLabelText("Order reference");
  await user.type(reference, "DIRTY");
  fireEvent.click(reference);
  expect(screen.getByRole("dialog", { name: "New Order" })).toBeVisible();
  const keepEditing = async () => {
    const discard = await screen.findByRole("dialog", {
      name: "Discard unsaved Order changes?",
    });
    await user.click(
      within(discard).getByRole("button", { name: "Continue editing" }),
    );
    expect(screen.getByRole("dialog", { name: "New Order" })).toBeVisible();
    expect(reference).toHaveValue("DIRTY");
  };

  fireEvent.click(dialog, { clientX: 10, clientY: 10 });
  await keepEditing();

  fireEvent.keyDown(dialog, { key: "Escape" });
  await keepEditing();

  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await keepEditing();

  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await user.click(
    within(
      screen.getByRole("dialog", { name: "Discard unsaved Order changes?" }),
    ).getByRole("button", { name: "Discard changes" }),
  );
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

test("New Order dropdown clicks stay inside; Escape closes the picker before the dialog", async () => {
  const user = userEvent.setup();
  mount();
  await orderRow();
  await user.click(screen.getByRole("button", { name: "New Order" }));
  const dialog = screen.getByRole("dialog", { name: "New Order" });
  const supplierControl = within(dialog).getByRole("combobox", {
    name: "Supplier",
  });
  expect(supplierControl).toHaveAttribute("aria-expanded", "false");
  await user.click(supplierControl);
  await user.click(within(dialog).getByRole("option", { name: "Nursery" }));
  expect(dialog).toBeVisible();
  expect(supplierControl).toHaveValue("Nursery");

  await user.click(supplierControl);
  expect(within(dialog).getByRole("listbox")).toBeVisible();
  await user.keyboard("{Escape}");
  expect(within(dialog).queryByRole("listbox")).not.toBeInTheDocument();
  expect(dialog).toBeVisible();
  await user.keyboard("{Escape}");
  await user.click(
    within(
      screen.getByRole("dialog", { name: "Discard unsaved Order changes?" }),
    ).getByRole("button", { name: "Discard changes" }),
  );
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

test("detail dashboard keeps partial dates, exact totals and independent seed lots", async () => {
  const user = userEvent.setup();
  mount(id);
  expect(await screen.findByRole("heading", { name: "REF-1" })).toBeVisible();
  expect(screen.getByText("2026-10")).toBeVisible();
  // The subtitle, the goods and the total: no shipping is recorded on this Order.
  expect(screen.getAllByText("€ 42.50")).toHaveLength(3);
  expect(screen.getByRole("link", { name: "Nursery" })).toHaveAttribute(
    "href",
    `#/suppliers/${supplierId}`,
  );
  expect(screen.getByRole("link", { name: "Add seed lot" })).toHaveAttribute(
    "href",
    `#/seeds?action=create&order=${id}`,
  );
  expect(screen.queryByText("Remove this Order")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  expect(
    screen.getByRole("menuitem", { name: "Link existing seed lot" }),
  ).toBeVisible();
  const deleteItem = screen.getByRole("menuitem", { name: "Delete Order" });
  expect(deleteItem).toBeDisabled();
  expect(deleteItem).toHaveAttribute(
    "title",
    "Unlink every seed lot and cuttings lot before deleting this order.",
  );
  await user.keyboard("{Escape}");
  expect(screen.getByText("Known purchase")).toBeVisible();

  await user.click(screen.getByRole("tab", { name: "Seed lots" }));
  expect(await screen.findByRole("link", { name: "Packet A" })).toHaveAttribute(
    "href",
    `#/seeds/${detail.seed_lots[0]?.id ?? ""}`,
  );
  expect(screen.getByRole("link", { name: "Packet B" })).toBeVisible();
  expect(screen.getAllByText("Acquisition date unknown")).toHaveLength(2);
  expect(screen.getAllByText("Active")).toHaveLength(2);
  expect(orderTotal({ order_total: null, currency: null })).toBe(
    "Price unknown",
  );
});

test("a deleted Order's address shows Order not found, other failures stay retryable (UX-30)", async () => {
  vi.mocked(getOrder).mockRejectedValueOnce(new ApiError(404));
  mount(id);
  expect(
    await screen.findByRole("heading", { level: 1, name: "Order not found" }),
  ).toBeVisible();
  expect(
    screen.getByText("This order no longer exists or was deleted."),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to Orders" })).toHaveAttribute(
    "href",
    "#/orders",
  );
  expect(
    screen.getByRole("link", { name: "Search the collection" }),
  ).toHaveAttribute("href", "#/dashboard?kind=order");
  expect(screen.queryByRole("button", { name: "Retry Order" })).toBeNull();
});

test("edit preserves values and reports domain conflicts inside the modal", async () => {
  const user = userEvent.setup();
  mountRouted(`#/orders/${id}`);
  await screen.findByRole("heading", { name: "REF-1" });
  await user.click(screen.getByRole("button", { name: "Edit Order" }));
  expect(screen.getByLabelText("Goods total")).toHaveValue("42.5000");
  vi.mocked(saveOrder).mockRejectedValueOnce(
    new ApiError(409, null, {
      detail: { message: "Supplier conflicts with a linked SeedLot" },
    }),
  );
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Supplier conflicts",
  );
  expect(screen.getByRole("dialog", { name: "Edit Order" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "REF-1" })).toHaveFocus();
  });
});

test("direct edit route opens the editor dialog over the detail page and returns focus to the detail heading", async () => {
  const user = userEvent.setup();
  mountRouted(`#/orders/${id}?tab=edit`);
  const dialog = await screen.findByRole("dialog", { name: "Edit Order" });
  expect(
    screen.getByRole("heading", { level: 1, name: "REF-1", hidden: true }),
  ).toBeInTheDocument();
  expect(window.location.hash).toBe(`#/orders/${id}?tab=edit`);

  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(window.location.hash).toBe(`#/orders/${id}`);
  });
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "REF-1" })).toHaveFocus();
  });
});

test("leaving the direct edit URL closes the inline editor and restores its heading", async () => {
  const { rerender } = mount(id, "edit");
  expect(
    await screen.findByRole("heading", { name: "Edit Order" }),
  ).toBeVisible();
  rerender(
    <AuthContext.Provider value={auth}>
      <OrderScreen initialId={id} />
    </AuthContext.Provider>,
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("heading", { name: "Edit Order" }),
    ).not.toBeInTheDocument();
  });
  const heading = await screen.findByRole("heading", { name: "REF-1" });
  await waitFor(() => {
    expect(heading).toHaveFocus();
  });
});

test("unreferenced Order deletion requires explicit confirmation; server refusal remains visible", async () => {
  vi.mocked(getOrder).mockResolvedValue({
    ...detail,
    seed_lot_count: 0,
    seed_lots: [],
    seed_lots_total: 0,
    ordered_on: null,
    supplier: null,
    supplier_id: null,
    total_price: null,
    order_total: null,
    currency: null,
  });
  const user = userEvent.setup();
  mount(id);
  expect(await screen.findByText("Price unknown")).toBeVisible();
  expect(screen.getByText("Date unknown")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Delete Order" }));
  expect(deleteOrder).not.toHaveBeenCalled();
  vi.mocked(deleteOrder).mockRejectedValueOnce(
    new ApiError(409, null, {
      detail: { message: "This Order has linked SeedLots" },
    }),
  );
  await user.click(screen.getByRole("button", { name: "Confirm delete" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("linked SeedLots");
  await user.click(screen.getByRole("button", { name: "Confirm delete" }));
  await waitFor(() => {
    expect(window.location.hash).toBe("#/orders");
  });
});

test("opening an Orders Saved View resets pagination", async () => {
  vi.mocked(listOrders).mockResolvedValue({
    items: [detail],
    total: 51,
    offset: 0,
    limit: 20,
  });
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole("button", { name: "Next page" }));
  await waitFor(() => {
    expect(listOrders).toHaveBeenLastCalledWith(
      "",
      "",
      20,
      auth.capability,
      expect.any(AbortSignal),
      20,
      "",
    );
  });
  window.history.pushState(null, "", "#/orders?q=REF");
  window.dispatchEvent(new PopStateEvent("popstate"));
  await waitFor(() => {
    expect(listOrders).toHaveBeenLastCalledWith(
      "REF",
      "",
      0,
      auth.capability,
      expect.any(AbortSignal),
      20,
      "",
    );
  });
});

test("Order detail links an existing physical lot through shared preview and refreshes after Apply", async () => {
  vi.mocked(purchaseChoices).mockResolvedValue({
    items: [
      {
        id: supplierId,
        label: "Eligible packet",
        source_kind: "unknown",
        supplier: null,
        order_id: null,
      },
    ],
    total: 1,
    offset: 0,
    limit: 20,
  });
  vi.mocked(previewPurchase).mockResolvedValue({
    order: detail,
    seed_lot_id: supplierId,
    seed_lot_updated_at: detail.updated_at,
    current: { source_kind: "unknown" },
    current_supplier: null,
    proposed_source: "purchased",
    supplier_action: "fill",
    date_action: "copy",
    can_apply: true,
    conflict: null,
  });
  vi.mocked(applyPurchase).mockResolvedValue({
    order: detail,
    context: {
      source_kind: "purchased",
      order_id: id,
      supplier_id: supplierId,
    },
    confirmation: {
      context: { source_kind: "unknown" },
      expected_order_updated_at: detail.updated_at,
      use_order_supplier: true,
      use_order_date: false,
    },
    seed_lot: null,
  });
  mount(id);
  await screen.findByRole("heading", { name: "REF-1" });
  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await userEvent.click(
    screen.getByRole("menuitem", { name: "Link existing seed lot" }),
  );
  await userEvent.click(
    await screen.findByRole("button", { name: /Eligible packet/ }),
  );
  await screen.findByRole("dialog", { name: "Review purchase context" });
  expect(applyPurchase).not.toHaveBeenCalled();
  const calls = vi.mocked(getOrder).mock.calls.length;
  await userEvent.click(
    await screen.findByRole("button", { name: "Apply purchase context" }),
  );
  await waitFor(() => {
    expect(vi.mocked(getOrder).mock.calls.length).toBeGreaterThan(calls);
  });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("the explicit create route supports a real Order with all descriptive facts unknown", async () => {
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <OrderScreen startCreating />
    </AuthContext.Provider>,
  );
  const dialog = await screen.findByRole("dialog", { name: "New Order" });
  expect(
    within(dialog).getByRole("group", { name: "Order date" }),
  ).toHaveTextContent("Unknown");
  expect(saveOrder).not.toHaveBeenCalled();
  await user.click(
    within(dialog).getByRole("button", { name: "Create Order" }),
  );
  await waitFor(() => {
    expect(saveOrder).toHaveBeenCalledWith(
      undefined,
      {
        supplier_id: null,
        ordered_on: null,
        order_reference: null,
        total_price: null,
        shipping_cost: null,
        currency: null,
        notes: null,
      },
      "csrf",
      auth.capability,
    );
  });
});

test("Supplier filter popup stays anchored, wraps long names, and clears before closing the drawer", async () => {
  const longName =
    "Nursery-with-a-deliberately-long-name-that-must-wrap-without-overflowing";
  vi.mocked(listSuppliers).mockResolvedValue([{ ...supplier, name: longName }]);
  const user = userEvent.setup();
  window.history.replaceState(null, "", `#/orders?supplier_id=${supplierId}`);
  mount();
  await waitFor(() => {
    expect(listOrders).toHaveBeenCalledWith(
      "",
      supplierId,
      0,
      auth.capability,
      expect.any(AbortSignal),
      20,
      "",
    );
  });
  await waitFor(() => {
    expect(
      screen.getByRole("button", { name: "Remove supplier filter" }),
    ).toHaveTextContent(longName);
  });
  await user.click(screen.getByRole("button", { name: /^Filters/ }));
  const filters = screen.getByRole("dialog", { name: "Orders filters" });
  const control = within(filters).getByRole("combobox", {
    name: "Supplier",
  });
  expect(control).toHaveValue(longName);
  await user.click(control);
  const listbox = within(filters).getByRole("listbox");
  expect(listbox.closest(".reference-menu")?.parentElement).toBe(filters);
  expect(within(listbox).getByRole("option", { name: longName })).toBeVisible();
  await user.keyboard("{Escape}");
  expect(within(filters).queryByRole("listbox")).not.toBeInTheDocument();
  expect(filters).toBeVisible();
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("dialog", { name: "Orders filters" }),
  ).not.toBeInTheDocument();
});

test("typing a multi-character search query keeps focus while results are in flight", async () => {
  vi.mocked(listOrders).mockResolvedValueOnce({
    items: [detail],
    total: 1,
    offset: 0,
    limit: 20,
  });
  vi.mocked(listOrders).mockReturnValue(new Promise(() => undefined));
  const user = userEvent.setup();
  mount();
  await orderRow();
  const search = screen.getByLabelText("Search Orders");
  await user.click(search);
  await user.type(search, "ABC");
  expect(search).toHaveValue("ABC");
  expect(search).toHaveFocus();
  await waitFor(() => {
    expect(listOrders).toHaveBeenLastCalledWith(
      "ABC",
      "",
      0,
      auth.capability,
      expect.any(AbortSignal),
      20,
      "",
    );
  });
});

test("missing filtered Supplier remains visible as a clearable fallback option", async () => {
  const missing = "01900000-0000-7000-8000-000000000999";
  vi.mocked(listOrders).mockResolvedValue({
    items: [],
    total: 0,
    offset: 0,
    limit: 20,
  });
  const user = userEvent.setup();
  window.history.replaceState(null, "", `#/orders?supplier_id=${missing}`);
  mount();
  await waitFor(() => {
    expect(listOrders).toHaveBeenCalledWith(
      "",
      missing,
      0,
      auth.capability,
      expect.any(AbortSignal),
      20,
      "",
    );
  });
  const label = `Unavailable Supplier — ${missing}`;
  expect(
    screen.getByRole("button", { name: "Remove supplier filter" }),
  ).toHaveTextContent(label);
  await user.click(screen.getByRole("button", { name: /^Filters/ }));
  const filters = screen.getByRole("dialog", { name: "Orders filters" });
  const control = within(filters).getByRole("combobox", {
    name: "Supplier",
  });
  expect(control).toHaveValue(label);
  await user.click(control);
  expect(
    within(filters).getByRole("option", {
      name: `Unavailable Supplier — ${missing} (unavailable)`,
    }),
  ).toBeVisible();
});

test("Order Details and Back preserve Supplier, query, current page and gallery", async () => {
  window.history.replaceState(
    { review: true },
    "",
    `#/orders?q=REF&supplier_id=${supplierId}&view=list`,
  );
  vi.mocked(listOrders).mockResolvedValue({
    items: [detail],
    total: 51,
    offset: 0,
    limit: 20,
  });
  const user = userEvent.setup();
  mount();
  await orderRow();
  await user.click(screen.getByRole("button", { name: "Next page" }));
  await waitFor(() => {
    expect(listOrders).toHaveBeenLastCalledWith(
      "REF",
      supplierId,
      20,
      auth.capability,
      expect.any(AbortSignal),
      20,
      "",
    );
  });
  await orderRow();
  const requests = vi.mocked(listOrders).mock.calls.length;
  await user.click(screen.getByRole("button", { name: "Gallery" }));
  expect(window.location.hash).toBe(
    `#/orders?q=REF&supplier_id=${supplierId}&view=gallery`,
  );
  expect(window.history.state).toEqual({ review: true });
  expect(listOrders).toHaveBeenCalledTimes(requests);
  expect(screen.getByRole("list", { name: "Orders" })).toHaveClass(
    "ui-directory-records--gallery",
  );
  expect(screen.getByRole("button", { name: "Previous page" })).toBeVisible();
  await user.click(await orderRow());
  expect(window.location.hash).toBe(`#/orders/${id}`);
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  await browserBack();
  expect(window.location.hash).toBe(
    `#/orders?q=REF&supplier_id=${supplierId}&view=gallery`,
  );
  expect(screen.getByRole("button", { name: "Previous page" })).toBeVisible();
  window.localStorage.removeItem("florabase.directory-view.v1.orders");
});

test("Order rows expose no Edit action; detail Edit Cancel returns focus to Edit", async () => {
  const user = userEvent.setup();
  mountRouted("#/orders");
  await user.click(await orderRow());
  expect(
    screen.queryByRole("button", { name: "Edit REF-1" }),
  ).not.toBeInTheDocument();
  const edit = await screen.findByRole("button", { name: "Edit Order" });
  await user.click(edit);
  const editor = screen.getByRole("dialog", { name: "Edit Order" });
  await user.click(within(editor).getByRole("button", { name: "Cancel" }));
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Edit Order" })).toHaveFocus();
  });
  // No later frame may move focus to the heading (it once raced the trigger).
  await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  expect(screen.getByRole("button", { name: "Edit Order" })).toHaveFocus();
  expect(window.location.hash).toBe(`#/orders/${id}`);
});

test("Order row and direct Details command navigate without a preview or creation menu", async () => {
  const user = userEvent.setup();
  mount();
  const row = (await orderRow()).closest("li");
  if (!row) throw new Error("Expected a directory row");
  expect(
    within(row).queryByRole("link", { name: /Create or record/ }),
  ).not.toBeInTheDocument();
  await user.click(await orderRow());
  expect(window.location.hash).toBe(`#/orders/${id}`);
  await browserBack();
  await user.click(within(row).getByRole("link", { name: /REF-1/ }));
  expect(window.location.hash).toBe(`#/orders/${id}`);
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
});

test("Order Details focuses its title and reconnects focus to the returning row", async () => {
  const { rerender } = mount();
  await userEvent.setup().click(await orderRow());
  rerender(
    <AuthContext.Provider value={auth}>
      <OrderScreen initialId={detail.id} />
    </AuthContext.Provider>,
  );
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "REF-1" })).toHaveFocus();
  });
  rerender(
    <AuthContext.Provider value={auth}>
      <OrderScreen />
    </AuthContext.Provider>,
  );
  await waitFor(() => {
    expect(screen.getByRole("link", { name: "REF-1" })).toHaveFocus();
  });
});

test("an incomplete Order date blocks saving and is never sent; a stored date saves unchanged", async () => {
  const user = userEvent.setup();
  mount();
  await orderRow();
  await user.click(screen.getByRole("button", { name: "New Order" }));
  const dialog = screen.getByRole("dialog", { name: "New Order" });
  await user.selectOptions(
    within(dialog).getByLabelText("Order date precision"),
    "day",
  );
  await user.type(within(dialog).getByLabelText("Year"), "2026");
  await user.click(
    within(dialog).getByRole("button", { name: "Create Order" }),
  );
  expect(within(dialog).getByLabelText("Month")).toBeInvalid();
  expect(saveOrder).not.toHaveBeenCalled();
  await user.type(within(dialog).getByLabelText("Month"), "2");
  await user.type(within(dialog).getByLabelText("Day"), "29");
  await user.click(
    within(dialog).getByRole("button", { name: "Create Order" }),
  );
  // 2026 is not a leap year: 29 February stays incomplete.
  expect(saveOrder).not.toHaveBeenCalled();
  await user.clear(within(dialog).getByLabelText("Day"));
  await user.type(within(dialog).getByLabelText("Day"), "28");
  await user.click(
    within(dialog).getByRole("button", { name: "Create Order" }),
  );
  await waitFor(() => {
    expect(saveOrder).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        ordered_on: { precision: "day", year: 2026, month: 2, day: 28 },
      }),
      "csrf",
      auth.capability,
    );
  });
});

test("editing an Order without touching its month-precision date sends it unchanged", async () => {
  const user = userEvent.setup();
  mountRouted(`#/orders/${id}`);
  await screen.findByRole("heading", { name: "REF-1" });
  await user.click(screen.getByRole("button", { name: "Edit Order" }));
  expect(screen.getByLabelText("Order date precision")).toHaveValue("month");
  expect(screen.getByLabelText("Month")).toHaveValue(10);
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => {
    expect(saveOrder).toHaveBeenCalledWith(
      id,
      expect.objectContaining({
        ordered_on: { precision: "month", year: 2026, month: 10 },
      }),
      "csrf",
      auth.capability,
    );
  });
});

test("Sort by asks the server for the chosen order from the first page and round-trips the URL (UX-SORT-002)", async () => {
  vi.mocked(listOrders).mockResolvedValue({
    items: [detail],
    total: 51,
    offset: 0,
    limit: 20,
  });
  const user = userEvent.setup();
  const { unmount } = mount();
  await user.click(await screen.findByRole("button", { name: "Next page" }));
  const sort = screen.getByRole("combobox", { name: "Sort by" });
  expect(
    within(sort)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual([
    "Default order",
    "Name A–Z",
    "Name Z–A",
    "Newest order date first",
    "Oldest order date first",
  ]);
  await user.selectOptions(sort, "oldest");
  expect(window.location.hash).toContain("sort=oldest");
  await waitFor(() => {
    expect(listOrders).toHaveBeenLastCalledWith(
      "",
      "",
      0,
      auth.capability,
      expect.any(AbortSignal),
      20,
      "oldest",
    );
  });
  unmount();
  window.history.replaceState(null, "", "#/orders?sort=name_desc");
  mount();
  expect(await screen.findByRole("combobox", { name: "Sort by" })).toHaveValue(
    "name_desc",
  );
  await waitFor(() => {
    expect(listOrders).toHaveBeenLastCalledWith(
      "",
      "",
      0,
      auth.capability,
      expect.any(AbortSignal),
      20,
      "name_desc",
    );
  });
});

test("UI-POLISH-008 Order detail tab switching uses replaceState and supports legacy lots alias", async () => {
  const user = userEvent.setup();
  const replaceSpy = vi.spyOn(window.history, "replaceState");
  const pushSpy = vi.spyOn(window.history, "pushState");
  window.history.replaceState(null, "", `#/orders/${id}`);
  replaceSpy.mockClear();
  pushSpy.mockClear();

  const { unmount } = mount(id);
  expect(await screen.findByRole("heading", { name: "REF-1" })).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "Seed lots" }));
  expect(replaceSpy).toHaveBeenCalledWith(
    null,
    "",
    `#/orders/${id}?tab=seed-lots`,
  );
  expect(pushSpy).not.toHaveBeenCalled();

  unmount();
  mount(id, "lots");
  expect(await screen.findByRole("tab", { name: "Seed lots" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  replaceSpy.mockRestore();
  pushSpy.mockRestore();
});

test("an Order shows every refused value at its field (FORM-VALIDATION-001)", async () => {
  const user = userEvent.setup();
  mount();
  await orderRow();
  await user.click(screen.getByRole("button", { name: "New Order" }));
  const price = screen.getByLabelText("Goods total");
  const currency = screen.getByLabelText("Currency");
  await user.type(price, "12,50");
  await user.click(screen.getByRole("button", { name: "Create Order" }));
  await expectInvalidField(price, "Enter a number.");
  await expectInvalidField(currency, "Enter a value.", { focused: false });
  expect(saveOrder).not.toHaveBeenCalled();

  await user.clear(price);
  await user.type(currency, "eur");
  await user.click(screen.getByRole("button", { name: "Create Order" }));
  await expectInvalidField(price, "Enter a value.");
  await expectInvalidField(currency, /three capital letters/i, {
    focused: false,
  });

  await user.clear(currency);
  vi.mocked(saveOrder).mockRejectedValueOnce(
    new ApiError(422, null, {
      detail: [
        {
          loc: ["body", "order_reference"],
          msg: "Value error, Order reference must not contain control characters",
          type: "value_error",
        },
        {
          loc: ["body", "ordered_on", "year"],
          msg: "Input should be less than or equal to 9999",
          type: "less_than_equal",
          ctx: { le: 9999 },
        },
      ],
    }),
  );
  await user.click(screen.getByRole("button", { name: "Create Order" }));
  expect(
    await screen.findByText(
      "Order reference must not contain control characters",
    ),
  ).toBeVisible();
  expect(screen.getByLabelText("Order reference")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(screen.getByText("Enter a value of at most 9999.")).toBeVisible();

  vi.mocked(saveOrder).mockRejectedValueOnce(
    new ApiError(409, null, {
      detail: {
        code: "supplier_retired",
        message: "Choose an active Supplier for a new Order link",
      },
    }),
  );
  await user.click(screen.getByRole("button", { name: "Create Order" }));
  await expectInvalidField(
    screen.getByRole("combobox", { name: "Supplier" }),
    "Choose an active Supplier for a new Order link",
  );
});

test("a recorded shipping cost keeps the currency valid without a price", async () => {
  const user = userEvent.setup();
  vi.mocked(getOrder).mockResolvedValue({
    ...detail,
    total_price: null,
    shipping_cost: "4.00",
  });
  mountRouted(`#/orders/${id}?tab=edit`);
  const dialog = await screen.findByRole("dialog", { name: "Edit Order" });
  expect(within(dialog).getByLabelText("Goods total")).not.toBeRequired();
  const currency = within(dialog).getByLabelText("Currency");
  expect(currency).toBeRequired();
  await user.clear(currency);
  await user.click(
    within(dialog).getByRole("button", { name: "Save changes" }),
  );
  await expectInvalidField(currency, "Enter a value.");
  expect(saveOrder).not.toHaveBeenCalled();
});

test("goods, shipping and their sum show as one exact order total (ORDER-002)", async () => {
  const user = userEvent.setup();
  vi.mocked(getOrder).mockResolvedValue({
    ...detail,
    total_price: "1242.5",
    shipping_cost: "6.90",
    order_total: "1249.40",
  });
  mount(id);
  expect(
    await screen.findByText("€ 1,242.50 + € 6.90 shipping = € 1,249.40"),
  ).toBeVisible();
  expect(screen.getByText("€ 1,242.50")).toBeVisible();
  expect(screen.getByText("€ 6.90")).toBeVisible();

  cleanup();
  vi.mocked(getOrder).mockResolvedValue({
    ...detail,
    total_price: null,
    shipping_cost: "0",
    order_total: "0",
  });
  mountRouted(`#/orders/${id}`);
  const goods = (await screen.findByText("Goods")).closest("div");
  await user.click(
    within(goods as HTMLElement).getByRole("button", { name: /add/i }),
  );
  expect(
    await screen.findByRole("dialog", { name: "Edit Order" }),
  ).toBeVisible();
});

test("the directory shows the order total and the linked cuttings lots (ORDER-002)", async () => {
  vi.mocked(listOrders).mockResolvedValue({
    items: [
      {
        ...detail,
        shipping_cost: "7.50",
        order_total: "50.0000",
        vegetative_lot_count: 1,
      },
    ],
    total: 1,
    offset: 0,
    limit: 20,
  });
  mount();
  const row = await orderRow();
  expect(row).toBeVisible();
  expect(screen.getByText("€ 50.00")).toBeVisible();
  expect(screen.getByText("2 seed lots · 1 cuttings lot")).toBeVisible();
});

test("the default currency fills a new Order only once it has an amount (ORDER-002)", async () => {
  const user = userEvent.setup();
  settings.mockResolvedValue({ default_currency: "CHF" });
  mount();
  await orderRow();
  await user.click(screen.getByRole("button", { name: "New Order" }));
  const currency = screen.getByLabelText("Currency");
  await waitFor(() => {
    expect(currency).toHaveAttribute("placeholder", "CHF");
  });
  expect(currency).toHaveValue("");
  await user.type(screen.getByLabelText("Shipping"), "4");
  expect(currency).toHaveValue("CHF");
  expect(screen.getByLabelText("Goods total")).not.toBeRequired();
  await user.clear(screen.getByLabelText("Shipping"));
  expect(currency).toHaveValue("");
  await user.type(screen.getByLabelText("Goods total"), "12.5");
  await user.click(screen.getByRole("button", { name: "Create Order" }));
  await waitFor(() => {
    expect(saveOrder).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        total_price: "12.5",
        shipping_cost: null,
        currency: "CHF",
      }),
      "csrf",
      auth.capability,
    );
  });
});

test("a new Order without amounts is saved without the default currency (ORDER-002)", async () => {
  const user = userEvent.setup();
  settings.mockResolvedValue({ default_currency: "CHF" });
  mount();
  await orderRow();
  await user.click(screen.getByRole("button", { name: "New Order" }));
  await waitFor(() => {
    expect(screen.getByLabelText("Currency")).toHaveAttribute(
      "placeholder",
      "CHF",
    );
  });
  await user.type(screen.getByLabelText("Order reference"), "FREE");
  await user.click(screen.getByRole("button", { name: "Create Order" }));
  await waitFor(() => {
    expect(saveOrder).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        total_price: null,
        shipping_cost: null,
        currency: null,
      }),
      "csrf",
      auth.capability,
    );
  });
});

test("editing an Order never applies the default currency (ORDER-002)", async () => {
  const user = userEvent.setup();
  settings.mockResolvedValue({ default_currency: "CHF" });
  vi.mocked(getOrder).mockResolvedValue({
    ...detail,
    total_price: null,
    order_total: null,
    currency: null,
  });
  mountRouted(`#/orders/${id}?tab=edit`);
  const dialog = await screen.findByRole("dialog", { name: "Edit Order" });
  await user.type(within(dialog).getByLabelText("Shipping"), "4");
  expect(within(dialog).getByLabelText("Currency")).toHaveValue("");
  await user.click(
    within(dialog).getByRole("button", { name: "Save changes" }),
  );
  await expectInvalidField(
    within(dialog).getByLabelText("Currency"),
    "Enter a value.",
  );
  expect(settings).not.toHaveBeenCalled();
});

test("cuttings lots have their own tab, pages and delete guard (ORDER-002)", async () => {
  const user = userEvent.setup();
  const lotId = "01900000-0000-7000-8000-000000000931";
  vi.mocked(getOrder).mockResolvedValue({
    ...detail,
    seed_lot_count: 0,
    seed_lots: [],
    seed_lots_total: 0,
    vegetative_lot_count: 51,
    vegetative_lots_total: 51,
    vegetative_lots: [
      {
        id: lotId,
        label: "Fig cuttings",
        botanical_identity: { id, display_label: "Ficus carica" },
        lifecycle: "active",
        taken_on: { precision: "year", year: 2025, month: null, day: null },
      },
    ],
  });
  mount(id);
  await user.click(
    await screen.findByRole("button", { name: "View cuttings lots" }),
  );
  expect(screen.getByRole("tab", { name: /Cuttings/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByRole("link", { name: "Fig cuttings" })).toHaveAttribute(
    "href",
    `#/cuttings/lots/${lotId}`,
  );
  expect(screen.getByText("2025")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  expect(screen.getByRole("menuitem", { name: "Delete Order" })).toBeDisabled();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Next cuttings lots" }));
  await waitFor(() => {
    expect(getOrder).toHaveBeenLastCalledWith(
      id,
      0,
      auth.capability,
      expect.any(AbortSignal),
      50,
    );
  });
});

test("filtered zero Orders shows '0 matches' without misleading collection total or empty pagination, and reset restores unfiltered results", async () => {
  const user = userEvent.setup();
  vi.mocked(listOrders).mockImplementation((q) => {
    if (q === "impossible-order-query") {
      return Promise.resolve({ items: [], total: 0, offset: 0, limit: 20 });
    }
    if (q === "ORD") {
      return Promise.resolve({
        items: [detail],
        total: 1,
        offset: 0,
        limit: 20,
      });
    }
    return Promise.resolve({
      items: [
        detail,
        {
          ...detail,
          id: "01900000-0000-7000-8000-000000000099",
          order_reference: "ORD-2",
        },
      ],
      total: 2,
      offset: 0,
      limit: 20,
    });
  });

  mount();
  await orderRow();
  expect(screen.getByText(/· 2 total/)).toBeInTheDocument();

  const search = screen.getByRole("searchbox", { name: "Search Orders" });
  await user.type(search, "ORD");
  await waitFor(() => {
    expect(screen.queryByText(/total/i)).not.toBeInTheDocument();
  });

  await user.clear(search);
  await user.type(search, "impossible-order-query");

  const status = await screen.findByRole("status", { name: "0 matches" });
  expect(status).toHaveTextContent("0 matches");
  expect(screen.queryByText(/0 total/i)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("navigation", { name: "Pagination" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "No Orders found" }),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Clear search" }));
  await waitFor(() => {
    expect(screen.getByText(/· 2 total/)).toBeInTheDocument();
  });
  expect(search).toHaveValue("");
});

test("supplier-scoped search miss clears query first while preserving supplier and sort, keeps full reset distinct, and supports supplier-only empty reset", async () => {
  const user = userEvent.setup();
  const otherSupplierId = "01900000-0000-7000-8000-000000000913";
  const otherOrder: OrderDetail = {
    ...detail,
    id: "01900000-0000-7000-8000-000000000099",
    supplier_id: otherSupplierId,
    supplier: { id: otherSupplierId, name: "Seed House" },
    order_reference: "OTHER-9",
  };
  vi.mocked(listSuppliers).mockResolvedValue([
    supplier,
    { ...supplier, id: otherSupplierId, name: "Seed House" },
  ]);
  vi.mocked(listOrders).mockImplementation((q, filterSupplierId) => {
    if (q === "no-hit") {
      return Promise.resolve({ items: [], total: 0, offset: 0, limit: 20 });
    }
    if (filterSupplierId === supplierId) {
      return Promise.resolve({
        items: [detail],
        total: 1,
        offset: 0,
        limit: 20,
      });
    }
    if (filterSupplierId === otherSupplierId) {
      return Promise.resolve({ items: [], total: 0, offset: 0, limit: 20 });
    }
    return Promise.resolve({
      items: [detail, otherOrder],
      total: 2,
      offset: 0,
      limit: 20,
    });
  });

  window.history.replaceState(
    null,
    "",
    `#/orders?supplier_id=${supplierId}&sort=name`,
  );
  mount();
  await orderRow();
  expect(screen.queryByText(/total/i)).not.toBeInTheDocument();

  const search = screen.getByRole("searchbox", { name: "Search Orders" });
  await user.type(search, "no-hit");

  expect(
    await screen.findByRole("status", { name: "0 matches" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Clear search" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Clear search and filters" }),
  ).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Clear search" }));
  await orderRow();
  expect(search).toHaveValue("");
  expect(window.location.hash).toContain(`supplier_id=${supplierId}`);
  expect(window.location.hash).toContain("sort=name");
  expect(window.location.hash).not.toContain("q=");

  await user.type(search, "no-hit");
  expect(
    await screen.findByRole("status", { name: "0 matches" }),
  ).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Clear search and filters" }),
  );
  await waitFor(() => {
    expect(screen.getByText(/· 2 total/)).toBeInTheDocument();
  });
  expect(window.location.hash).not.toContain("supplier_id=");
  expect(window.location.hash).toContain("sort=name");

  cleanup();
  window.history.replaceState(
    null,
    "",
    `#/orders?supplier_id=${otherSupplierId}&sort=name`,
  );
  mount();
  expect(
    await screen.findByRole("status", { name: "0 matches" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Clear search" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Reset filters" }));
  await waitFor(() => {
    expect(screen.getByText(/· 2 total/)).toBeInTheDocument();
  });
  expect(window.location.hash).not.toContain("supplier_id=");
  expect(window.location.hash).toContain("sort=name");
});

test("whitespace-only query uses trimmed predicate consistently and scoped Orders preserves paging, failure recovery, and detail back navigation", async () => {
  const user = userEvent.setup();
  let failOnce = false;
  const pageTwoOrder: OrderDetail = {
    ...detail,
    id: "01900000-0000-7000-8000-000000000088",
    order_reference: "REF-PAGE-2",
  };
  vi.mocked(listOrders).mockImplementation(
    (q, filterSupplierId, offset = 0, _cap, _sig, limit = 20) => {
      if (failOnce) {
        failOnce = false;
        return Promise.reject(new ApiError(500, "Orders unavailable"));
      }
      if (q === "   " && !filterSupplierId) {
        return Promise.resolve({ items: [], total: 0, offset: 0, limit: 20 });
      }
      if (filterSupplierId === supplierId) {
        return Promise.resolve({
          items: [offset >= 20 ? pageTwoOrder : detail],
          total: 25,
          offset,
          limit,
        });
      }
      return Promise.resolve({ items: [], total: 0, offset: 0, limit: 20 });
    },
  );
  vi.mocked(getOrder).mockResolvedValue(pageTwoOrder);

  window.history.replaceState(null, "", "#/orders?q=%20%20%20");
  mount();
  expect(
    await screen.findByRole("heading", { name: "No orders yet" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("status", { name: "0 matches" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Add the first order" }),
  ).toBeVisible();

  cleanup();
  failOnce = true;
  window.history.replaceState(
    null,
    "",
    `#/orders?supplier_id=${supplierId}&sort=name`,
  );
  function RoutedOrders() {
    const route = useHashRoute();
    const match = /^#\/orders\/([^/?]+)/.exec(route);
    return <OrderScreen initialId={match ? match[1] : undefined} />;
  }
  render(
    <AuthContext.Provider value={auth}>
      <RoutedOrders />
    </AuthContext.Provider>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Florabase could not load Orders.",
  );
  await user.click(screen.getByRole("button", { name: "Retry Orders" }));
  await orderRow();

  await user.click(screen.getByRole("button", { name: "Next page" }));
  await screen.findByRole("link", { name: /REF-PAGE-2/ });
  await user.click(screen.getByRole("link", { name: /REF-PAGE-2/ }));
  expect(
    await screen.findByRole("heading", { name: /REF-PAGE-2/ }),
  ).toBeInTheDocument();

  await browserBack();
  expect(
    await screen.findByRole("link", { name: /REF-PAGE-2/ }),
  ).toBeInTheDocument();
  expect(window.location.hash).toContain(`supplier_id=${supplierId}`);
  expect(window.location.hash).toContain("sort=name");
});
