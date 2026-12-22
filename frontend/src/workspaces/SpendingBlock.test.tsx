import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { SpendingBlock } from "./SpendingBlock";
import { averageAmount, moneyList, type SourcingSummary } from "./spending";

const read = vi.hoisted(() => vi.fn());
vi.mock("./spending", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./spending")>()),
  getSourcingSummary: read,
}));

const nursery = { id: "supplier-1", name: "Green Nursery" };
const allTime: SourcingSummary = {
  period: { year: null },
  available_years: [2026, 2025],
  spend: [
    {
      currency: "EUR",
      goods: "113.10",
      shipping: "6.90",
      total: "120.00",
      priced_orders: 3,
    },
    {
      currency: "GBP",
      goods: "15",
      shipping: "0",
      total: "15",
      priced_orders: 1,
    },
  ],
  orders: { count: 6, priced: 4, unpriced: 2, undated: 0 },
  by_supplier: [
    { supplier: nursery, currency: "EUR", total: "100.00", orders: 2 },
    { supplier: nursery, currency: "GBP", total: "15", orders: 1 },
  ],
  by_supplier_kind: [
    { kind: "nursery", currency: "EUR", total: "100.00", orders: 2 },
  ],
  free: {
    zero_cost_orders: 1,
    gift_exchange_seed_lots: 2,
    gift_exchange_vegetative_lots: 0,
    gift_exchange_plants: 4,
  },
  wild: {
    self_collected_seed_lots: 3,
    self_collected_vegetative_lots: 1,
    wild_acquisitions: 2,
    propagated_from_wild_acquisitions: 0,
  },
  purchased_without_order: { seed_lots: 5, vegetative_lots: 1 },
  undated_records: 0,
};
const nothing: SourcingSummary = {
  ...allTime,
  period: { year: 2025 },
  spend: [],
  by_supplier: [],
  by_supplier_kind: [],
  orders: { count: 1, priced: 0, unpriced: 1, undated: 2 },
  undated_records: 3,
};

let auth: AuthContextValue;
beforeEach(async () => {
  auth = (await acquireTestAuth()).auth;
  read.mockResolvedValue(allTime);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const show = () =>
  render(
    <AuthContext.Provider value={auth}>
      <SpendingBlock />
    </AuthContext.Provider>,
  );
/** The indicator with this name. */
async function kpi(name: string) {
  const term = await screen.findByText(name, { selector: "dt, dt *" });
  return term.closest("div") as HTMLElement;
}

test("spending is shown per currency and never added up", async () => {
  show();
  expect(await kpi("Total spent")).toHaveTextContent(
    "Total spent€ 120.00 · £ 15.00including € 6.90 shipping",
  );
  expect(await kpi("Orders")).toHaveTextContent(
    "Orders6average € 40.00 · £ 15.00 per priced order · 2 without a price",
  );
  expect(screen.getByRole("link", { name: "Orders" })).toHaveAttribute(
    "href",
    "#/orders",
  );
  expect(await kpi("Free acquisitions")).toHaveTextContent(
    "Free acquisitions71 free order · 2 gift or exchange seed lots · 4 gift or exchange plants",
  );
  expect(await kpi("Collected in the wild")).toHaveTextContent(
    "Collected in the wild4seed and cuttings lots you collected · 2 wild acquisitions",
  );
  expect(await kpi("Purchased without an order")).toHaveTextContent(
    "Purchased without an order65 seed lots · 1 cuttings lot",
  );

  const suppliers = screen.getByRole("region", { name: "Top suppliers" });
  expect(
    within(suppliers)
      .getAllByRole("listitem")
      .map((item) => item.textContent),
  ).toEqual([
    "Green Nursery€\u00a0100.002 orders",
    "Green Nursery£\u00a015.001 order",
  ]);
  expect(
    within(suppliers).getAllByRole("link", { name: "Green Nursery" })[0],
  ).toHaveAttribute("href", "#/suppliers/supplier-1");
  expect(
    screen.getByRole("region", { name: "By supplier kind" }),
  ).toHaveTextContent("Nursery€ 100.002 orders");
});

test("a year is read on its own, says what it leaves out and explains missing totals", async () => {
  const user = userEvent.setup();
  show();
  await kpi("Total spent");
  const period = screen.getByRole("combobox", { name: "Period" });
  expect(
    within(period)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["All time", "2026", "2025"]);
  expect(period).toHaveValue("");

  read.mockResolvedValue(nothing);
  await user.selectOptions(period, "2025");
  expect(
    await screen.findByText("Totals appear here once orders have a price."),
  ).toBeVisible();
  expect(read).toHaveBeenLastCalledWith(
    "2025",
    auth.capability,
    expect.any(AbortSignal),
  );
  expect(
    screen.getByText("3 items without a date are not counted in 2025."),
  ).toBeVisible();
  expect(screen.queryByText("Total spent")).toBeNull();
  expect(screen.queryByRole("region", { name: "Top suppliers" })).toBeNull();
});

test.each([
  ["fails", () => read.mockRejectedValue(new Error("offline"))],
  ["is incomplete", () => read.mockResolvedValue({})],
])("the block disappears when its first read %s", async (_, answer) => {
  answer();
  const { container } = show();
  expect(screen.getByRole("status")).toHaveTextContent("Loading spending…");
  await vi.waitFor(() => {
    expect(container).toBeEmptyDOMElement();
  });
});

test("a year that fails keeps the period choice and can be retried", async () => {
  const user = userEvent.setup();
  show();
  await kpi("Total spent");
  read.mockRejectedValueOnce(new Error("offline"));
  const period = screen.getByRole("combobox", { name: "Period" });
  await user.selectOptions(period, "2026");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not load spending for this period.",
  );
  expect(period).toHaveValue("2026");
  read.mockResolvedValue({ ...allTime, period: { year: 2026 } });
  await user.click(screen.getByRole("button", { name: /again|retry/i }));
  expect(await kpi("Total spent")).toBeVisible();
});

test("a revisit shows the last amounts at once, and leaving stops the read", async () => {
  show();
  await kpi("Total spent");
  cleanup();
  let signal: AbortSignal | undefined;
  read.mockImplementation((_year: string, _owner: unknown, s: AbortSignal) => {
    signal = s;
    return new Promise(() => undefined);
  });
  show();
  expect(screen.getByText("Total spent")).toBeVisible();
  expect(screen.getByRole("option", { name: "2025" })).toBeVisible();
  await act(() => Promise.resolve());
  expect(signal?.aborted).toBe(false);
  cleanup();
  expect(signal?.aborted).toBe(true);
});

test("amounts stay exact text and averages round to hundredths", () => {
  expect(moneyList([{ currency: "EUR", amount: "0.10" }])).toBe("€\u00a00.10");
  expect(averageAmount("10", 3)).toBe("3.33");
  expect(averageAmount("20.00", 3)).toBe("6.67");
  expect(averageAmount("0.03", 2)).toBe("0.02");
  expect(averageAmount("0", 1)).toBe("0.00");
  expect(averageAmount("900719925474099300.10", 1)).toBe(
    "900719925474099300.10",
  );
});

test("a currency with only free orders stays out of the amounts", async () => {
  const free = {
    currency: "USD",
    goods: "0",
    shipping: "0",
    total: "0",
    priced_orders: 1,
  };
  read.mockResolvedValue({ ...allTime, spend: [...allTime.spend, free] });
  render(
    <AuthContext value={auth}>
      <SpendingBlock />
    </AuthContext>,
  );
  expect(await screen.findByText("€ 120.00 · £ 15.00")).toBeVisible();
  expect(screen.queryByText(/US\$/)).not.toBeInTheDocument();
});
