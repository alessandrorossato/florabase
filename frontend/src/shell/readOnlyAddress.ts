import { collectionPageParent } from "../components/recordNavigation";

/**
 * The reading page of an address that opens a create, edit or record form, or null when the
 * address already is one. The public demo opens this page instead, so a shared or typed address
 * never leads to a form that cannot be saved. Every other part of the address is kept.
 */
export function readOnlyAddress(hash: string): string | null {
  const parent = collectionPageParent(hash);
  if (parent) return parent;
  const [address, query = ""] = hash.split("?", 2);
  if (!address.startsWith("#/")) return null;
  const params = new URLSearchParams(query);
  // The former address of the QR destination form, now a dialog on Labels.
  if (
    (address === "#/settings" && params.get("tab") === "general") ||
    (address === "#/labels" && params.get("qr") === "edit")
  )
    return "#/labels";
  const path = address.replace(/\/edit$/, "");
  const before = params.size;
  params.delete("action");
  params.delete("inventoryAction");
  if (params.get("tab") === "edit") {
    params.delete("tab");
    params.delete("part");
  }
  if (params.get("entry") === "new") params.delete("entry");
  if (path === address && params.size === before) return null;
  const rest = params.toString();
  return rest ? `${path}?${rest}` : path;
}
