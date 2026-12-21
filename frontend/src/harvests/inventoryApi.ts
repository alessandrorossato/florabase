import type { FormErrorSpec } from "../components/form/formErrors";
import type { components } from "../api/schema";
import {
  ApiError,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
import { getT } from "../i18n";
import { harvestsCatalog } from "../i18n/catalogs/harvests";
const t = getT(harvestsCatalog);

export type Inventory = components["schemas"]["InventoryResponse"];
export type InventoryWrite = components["schemas"]["InventoryWrite"] & {
  location_correction?: boolean;
};
export type Disposition = components["schemas"]["DispositionResponse"];
export type DispositionCreate = components["schemas"]["DispositionCreate"];
export type Quantity = components["schemas"]["HarvestQuantity-Input"];
export const dispositionKinds: {
  id: DispositionCreate["kind"];
  label: string;
}[] = [
  { id: "consumed", label: t("inventoryApi.consumed") },
  { id: "processed", label: t("inventoryApi.processed") },
  { id: "discarded", label: t("inventoryApi.discarded") },
  { id: "gifted", label: t("inventoryApi.gifted") },
  { id: "used_for_propagation", label: t("inventoryApi.usedForPropagation") },
];
export function inventoryList(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
  harvestId?: string,
): Promise<Inventory[]> {
  return requestJson(
    `/api/v1/harvest-inventory${harvestId ? `?harvest_id=${encodeURIComponent(harvestId)}` : ""}`,
    { capability, signal },
  );
}
export function saveInventory(
  itemId: string,
  inventoryId: string | undefined,
  payload: InventoryWrite,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<Inventory> {
  return requestJson(
    inventoryId
      ? `/api/v1/harvest-inventory/${encodeURIComponent(inventoryId)}`
      : `/api/v1/harvest-items/${encodeURIComponent(itemId)}/inventory`,
    {
      capability,
      method: inventoryId ? "PUT" : "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
      body: JSON.stringify(payload),
    },
  );
}
export function removeInventory(
  id: string,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/harvest-inventory/${encodeURIComponent(id)}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": token },
  });
}
export function dispositionHistory(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<Disposition[]> {
  return requestJson(
    `/api/v1/harvest-inventory/${encodeURIComponent(id)}/dispositions`,
    { capability, signal },
  );
}
export function recordDisposition(
  id: string,
  payload: DispositionCreate,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<Disposition[]> {
  return requestJson(
    `/api/v1/harvest-inventory/${encodeURIComponent(id)}/dispositions`,
    {
      capability,
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
      body: JSON.stringify(payload),
    },
  );
}
export function inventoryError(failure: unknown): string {
  if (failure instanceof ApiError) {
    const body = failure.body as
      { detail?: { message?: string } | { msg: string }[] } | undefined;
    if (Array.isArray(body?.detail))
      return body.detail
        .map((item) => item.msg.replace(/^Value error, /, ""))
        .join(". ");
    if (body?.detail?.message) return body.detail.message;
  }
  return t("inventoryApi.couldNotSaveStoredMaterial");
}
export function remainingLabel(inventory: {
  state: string;
  quantity?: Quantity | null;
}): string {
  if (inventory.state === "depleted")
    return t("inventoryApi.depletedNoMaterialHeld");
  const q = inventory.quantity;
  return q
    ? `${q.is_approximate ? t("inventoryApi.about") : ""}${String(q.value)} ${q.kind === "item_count" ? "items" : (q.unit ?? "")}`
    : t("inventoryApi.unknownQuantity");
}

/** Codes of stored material and of its conversion into a Seed lot. */
export const inventoryErrorSpec: FormErrorSpec = {
  codes: {
    location_not_found: "location_id",
    location_scope_not_supported: "location_id",
    botanical_identity_not_found: "botanical_identity_id",
    cross_not_found: "cross_id",
    cross_seed_parent_mismatch: "cross_id",
    cross_failed: "cross_id",
    incompatible_inventory_quantity: "quantity.value",
    initial_inventory_quantity_exceeded: "quantity.value",
    exact_disposition_quantity_required: "quantity.value",
    inventory_quantity_exceeded: "quantity.value",
    positive_seed_quantity_required: "quantity.value",
    exact_transfer_mismatch: "quantity.value",
    seed_weight_unit_required: "quantity.unit",
    approximate_remainder_required: "resulting_quantity.value",
    exact_remainder_derived: "resulting_quantity.value",
    unknown_inventory_remainder: "resulting_quantity.value",
    use_all_remainder: "resulting_quantity.value",
  },
  fallback: t("inventoryApi.couldNotSaveStoredMaterial"),
};
