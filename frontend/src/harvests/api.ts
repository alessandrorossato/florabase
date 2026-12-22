import type { FormErrorSpec } from "../components/form/formErrors";
import type { ReferenceChoice } from "../seed-lots/ReferencePicker";
import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { harvestsCatalog } from "../i18n/catalogs/harvests";
const t = getT(harvestsCatalog);

export type Harvest = components["schemas"]["HarvestResponse"];
export type HarvestWrite = components["schemas"]["HarvestWrite"];
export type HarvestItem = components["schemas"]["HarvestItemWrite"];
export type MaterialKind = components["schemas"]["MaterialKind"];
export function listHarvests(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
  botanicalIdentityId?: string,
): Promise<Harvest[]> {
  const query = new URLSearchParams();
  if (botanicalIdentityId)
    query.set("botanical_identity_id", botanicalIdentityId);
  return requestJson(`/api/v1/harvests${query.size ? `?${query}` : ""}`, {
    capability,
    signal,
  });
}
export function getHarvest(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<Harvest> {
  return requestJson(`/api/v1/harvests/${encodeURIComponent(id)}`, {
    capability,
    signal,
  });
}
export function saveHarvest(
  id: string | null,
  payload: HarvestWrite,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<Harvest> {
  return requestJson(
    `/api/v1/harvests${id ? `/${encodeURIComponent(id)}` : ""}`,
    {
      capability,
      method: id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
      body: JSON.stringify(payload),
    },
  );
}
export function deleteHarvest(
  id: string,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/harvests/${encodeURIComponent(id)}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": token },
  });
}
export const materials: { id: MaterialKind; label: string }[] = [
  { id: "fruit", label: t("api.fruit") },
  { id: "flower", label: t("api.flowers") },
  { id: "leaf", label: t("api.leaves") },
  { id: "root", label: t("api.roots") },
  { id: "seed", label: t("api.seeds") },
  { id: "stem_or_shoot", label: t("api.stemShoot") },
  { id: "whole_plant", label: t("api.wholePlant") },
  { id: "other", label: t("api.other") },
];
export function quantityLabel(item: HarvestItem): string {
  const q = item.quantity;
  return q
    ? `${q.is_approximate ? t("api.about") : ""}${String(q.value)} ${q.kind === "item_count" ? "items" : (q.unit ?? "g")}`
    : t("api.quantityNotRecorded");
}
export function materialSummary(harvest: Harvest): string {
  const kinds = [...new Set(harvest.items.map((item) => item.material_kind))];
  return kinds
    .map(
      (kind) =>
        materials.find((material) => material.id === kind)?.label ?? kind,
    )
    .join(" · ");
}

export function identityChoices(
  sources: { botanical_identity: { id: string; display_label: string } }[],
): ReferenceChoice[] {
  return [
    ...new Map(
      sources.map(({ botanical_identity: identity }) => [
        identity.id,
        { id: identity.id, label: identity.display_label },
      ]),
    ).values(),
  ].sort((a, b) => a.label.localeCompare(b.label));
}

export const harvestErrorSpec: FormErrorSpec = {
  codes: {
    plant_not_found: "plant_id",
    plant_group_not_found: "plant_group_id",
    invalid_harvest_item: "items",
    harvest_item_has_inventory: "items",
  },
  fallback: t("harvestForm.couldNotSaveTheHarvest"),
};
