import type { FormErrorSpec } from "../components/form/formErrors";
import type { components } from "../api/schema";
import {
  ApiError,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
import { getT } from "../i18n";
import { formatMoney } from "../i18n/format";
import { ordersCatalog } from "../i18n/catalogs/orders";
const t = getT(ordersCatalog);

export type Order = components["schemas"]["OrderResponse"];
export type OrderDetail = components["schemas"]["OrderDetailResponse"];
export type OrderPage = components["schemas"]["OrderPage"];
export type OrderCreate = components["schemas"]["OrderCreate"];

export function listOrders(
  q = "",
  supplierId = "",
  offset = 0,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
  limit = 50,
  sort = "",
): Promise<OrderPage> {
  const params = new URLSearchParams({
    offset: String(offset),
    limit: String(limit),
  });
  if (q.trim()) params.set("q", q.trim());
  if (supplierId) params.set("supplier_id", supplierId);
  if (sort) params.set("sort", sort);
  return requestJson(`/api/v1/orders?${params}`, { capability, signal });
}
export function getOrder(
  id: string,
  offset = 0,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
  cuttingsOffset = 0,
): Promise<OrderDetail> {
  const params = new URLSearchParams({ seed_lots_offset: String(offset) });
  if (cuttingsOffset)
    params.set("vegetative_lots_offset", String(cuttingsOffset));
  return requestJson(`/api/v1/orders/${encodeURIComponent(id)}?${params}`, {
    capability,
    signal,
  });
}
export function saveOrder(
  id: string | undefined,
  payload: OrderCreate,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<Order> {
  return requestJson(
    `/api/v1/orders${id ? `/${encodeURIComponent(id)}` : ""}`,
    {
      capability,
      method: id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify(payload),
    },
  );
}
export function deleteOrder(
  id: string,
  csrf: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/orders/${encodeURIComponent(id)}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": csrf },
  });
}
export function orderTitle(order: Pick<Order, "order_reference">): string {
  return order.order_reference ?? t("api.purchaseOrder");
}
/** Goods plus shipping, or whichever of the two is recorded. */
export function orderTotal(
  order: Pick<Order, "order_total" | "currency">,
): string {
  return order.order_total == null
    ? t("api.priceUnknown")
    : formatMoney(order.order_total, order.currency ?? null);
}
export function orderDate(date: Order["ordered_on"]): string {
  if (!date) return t("api.dateUnknown");
  const year = String(date.year).padStart(4, "0");
  if (date.precision === "year") return year;
  const month = String(date.month).padStart(2, "0");
  return date.precision === "month"
    ? `${year}-${month}`
    : `${year}-${month}-${String(date.day).padStart(2, "0")}`;
}
export const orderErrorSpec: FormErrorSpec = {
  codes: {
    supplier_not_found: "supplier_id",
    supplier_retired: "supplier_id",
    order_supplier_conflict: "supplier_id",
  },
  // The merged Order is checked as a whole and refused with a technical report.
  codeMessages: { invalid_order: t("api.checkTheOrderDetails") },
  forbidden: t("api.florabaseCouldNotAuthorizeThis"),
  fallback: t("api.florabaseCouldNotCompleteThis"),
};

export function orderError(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as
      { detail?: { message?: string } | { msg: string }[] } | undefined;
    if (Array.isArray(body?.detail))
      return body.detail
        .map((item) => item.msg.replace(/^Value error, /, ""))
        .join(". ");
    if (body?.detail?.message) return body.detail.message;
    if (error.status === 403) return t("api.florabaseCouldNotAuthorizeThis");
  }
  return t("api.florabaseCouldNotCompleteThis");
}
