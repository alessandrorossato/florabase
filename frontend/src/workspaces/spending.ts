import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { formatMoney } from "../i18n/format";

export type SourcingSummary = components["schemas"]["SourcingSummaryResponse"];

/** Spending of one calendar year, or of all time when `year` is empty. */
export function getSourcingSummary(
  year: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SourcingSummary> {
  return requestJson(
    `/api/v1/sourcing/summary${year ? `?year=${encodeURIComponent(year)}` : ""}`,
    { capability, signal },
  );
}

/** One amount per currency, side by side: amounts in different currencies are never added. */
export function moneyList(
  amounts: readonly { currency: string; amount: string }[],
): string {
  return amounts
    .map(({ currency, amount }) => formatMoney(amount, currency))
    .join(" · ");
}

export const isZeroAmount = (amount: string) => /^[0.]*$/.test(amount);

/** A total divided by its orders, to the nearest hundredth. */
export function averageAmount(total: string, orders: number): string {
  const [whole = "0", decimals = ""] = total.split(".");
  // Four decimals are kept before rounding once, so 0.005 does not depend on binary fractions.
  const scaled = BigInt(whole + decimals.padEnd(4, "0").slice(0, 4));
  const divisor = BigInt(orders) * 100n;
  const cents = (scaled * 2n + divisor) / (divisor * 2n);
  const text = cents.toString().padStart(3, "0");
  return `${text.slice(0, -2)}.${text.slice(-2)}`;
}
