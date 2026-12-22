import type { FormErrorSpec } from "../components/form/formErrors";
/** CROSS-001: crosses (pollinations), external parents and the two-line pedigree. */
import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { crossesCatalog } from "../i18n/catalogs/crosses";
const t = getT(crossesCatalog);

export type Cross = components["schemas"]["CrossResponse"];
export type CrossList = components["schemas"]["CrossList"];
export type CrossCreate = components["schemas"]["CrossCreate"];
export type CrossUpdate = components["schemas"]["CrossUpdate"];
export type CrossStatus = Cross["status"];
export type PollenKind = components["schemas"]["PollenKind"];
export type ParentKind = "plant" | "plant_group";
export type ExternalParent = components["schemas"]["ExternalParentResponse"];
export type Pedigree = components["schemas"]["PedigreeResponse"];
export type PedigreeLink = components["schemas"]["PedigreeLink"];
export type PedigreeMember = components["schemas"]["PedigreeMember"];
export type PedigreeEndpoint = "plants" | "plant-groups" | "seed-lots";

export const crossStatusLabels: Record<CrossStatus, string> = {
  pollinated: t("api.pollinated"),
  set: t("api.fruitSet"),
  failed: t("api.failed"),
  harvested: t("api.harvested"),
};

export const pollenKindLabels: Record<PollenKind, string> = {
  plant: t("api.plant"),
  plant_group: t("api.plantGroup"),
  external: t("api.externalParent"),
  open: t("api.openPollinated"),
  unknown: t("api.unknown"),
  self: t("api.self"),
};

/** Readable pollen parent of a cross: record label, external name or the kind. */
export function pollenLabel(cross: Cross): string {
  if (cross.pollen_parent)
    return (
      cross.pollen_parent.label ??
      (cross.pollen_parent.kind === "plant"
        ? t("api.unlabelledPlant")
        : t("api.unlabelledPlantGroup"))
    );
  if (cross.external_parent) return cross.external_parent.name;
  return pollenKindLabels[cross.pollen_kind];
}

export function crossName(cross: Cross): string {
  const seed =
    cross.seed_parent.label ??
    (cross.seed_parent.kind === "plant"
      ? t("api.unlabelledPlant")
      : t("api.unlabelledPlantGroup"));
  return cross.code ?? `${seed} × ${pollenLabel(cross)}`;
}

function json(method: string, token: string, body: unknown) {
  return {
    method,
    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify(body),
  };
}

export function listCrosses(
  filter: {
    parentKind: ParentKind;
    parentId: string;
    /** Only crosses with this record as seed parent (harvest conversion). */
    seedOnly?: boolean;
    statuses?: CrossStatus[];
  },
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<CrossList> {
  const params = new URLSearchParams({ limit: "100" });
  const prefix = filter.seedOnly ? "seed" : "parent";
  params.set(
    filter.parentKind === "plant"
      ? `${prefix}_plant_id`
      : `${prefix}_plant_group_id`,
    filter.parentId,
  );
  for (const status of filter.statuses ?? []) params.append("status", status);
  return requestJson(`/api/v1/crosses?${params.toString()}`, {
    capability,
    signal,
  });
}

export function createCross(
  payload: CrossCreate,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<Cross> {
  return requestJson("/api/v1/crosses", {
    capability,
    ...json("POST", token, payload),
  });
}

export function updateCross(
  cross: Cross,
  changes: Partial<CrossUpdate>,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<Cross> {
  const pollen: CrossUpdate["pollen"] = cross.pollen_parent
    ? { kind: cross.pollen_kind, id: cross.pollen_parent.id }
    : cross.external_parent
      ? { kind: "external", external_parent_id: cross.external_parent.id }
      : { kind: cross.pollen_kind };
  const body: CrossUpdate = {
    seed_parent: { kind: cross.seed_parent.kind, id: cross.seed_parent.id },
    pollen,
    occurred_on: cross.occurred_on,
    code: cross.code,
    notes: cross.notes,
    expected_updated_at: cross.updated_at,
    ...changes,
  };
  return requestJson(`/api/v1/crosses/${cross.id}`, {
    capability,
    ...json("PUT", token, body),
  });
}

export function deleteCross(
  crossId: string,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<void> {
  return requestJson(`/api/v1/crosses/${crossId}`, {
    capability,
    method: "DELETE",
    headers: { "X-CSRF-Token": token },
  });
}

export function listExternalParents(
  query: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<ExternalParent[]> {
  const params = new URLSearchParams({ limit: "25" });
  if (query.trim()) params.set("q", query.trim());
  return requestJson(`/api/v1/external-parents?${params.toString()}`, {
    capability,
    signal,
  });
}

export function getPedigree(
  endpoint: PedigreeEndpoint,
  id: string,
  generations: number,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<Pedigree> {
  return requestJson(
    `/api/v1/${endpoint}/${id}/pedigree?generations=${String(generations)}`,
    { capability, signal },
  );
}

/** The API's message for a refused cross write, or a generic fallback. */
export function crossError(failure: unknown, fallback: string): string {
  const body = (failure as { body?: { detail?: unknown } } | null)?.body;
  const detail = body?.detail;
  if (detail && typeof detail === "object" && "message" in detail)
    return String(detail.message);
  return fallback;
}

export const crossErrorSpec: FormErrorSpec = {
  aliases: { "pollen.external_parent_id": "pollen.external_parent.name" },
  codes: {
    cross_code_taken: "code",
    self_cross_by_record: "pollen.id",
    external_parent_not_found: "pollen.external_parent.name",
    external_parent_name_taken: "pollen.external_parent.name",
  },
  fallback: t("crossDialog.couldNotRecordTheCross"),
};
