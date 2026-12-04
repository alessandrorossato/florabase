import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { collectionCatalog } from "../i18n/catalogs/collection";
const t = getT(collectionCatalog);

export type SearchKind = components["schemas"]["SearchKind"];
export type SearchResponse = components["schemas"]["SearchResponse"];

export interface SearchState {
  q: string;
  kinds: SearchKind[];
  identityId: string;
  lifecycle: string;
  locationId: string;
  supplierId: string;
  provenancePlaceId: string;
  provenanceSiteId: string;
  eventKind: string;
  year: string;
}

export const searchKinds: SearchKind[] = [
  "seed_lot",
  "sowing",
  "plant",
  "plant_group",
  "harvest",
  "event",
  "media_asset",
  "botanical_identity",
  "botanical_profile",
  "supplier",
  "order",
  "location",
  "geographic_place",
  "provenance_site",
];

export function readSearchState(hash = window.location.hash): SearchState {
  const query = hash.split("?", 2)[1] ?? "";
  const params = new URLSearchParams(query);
  return {
    q: params.get("q") ?? "",
    kinds: params
      .getAll("kind")
      .filter((kind): kind is SearchKind =>
        searchKinds.includes(kind as SearchKind),
      ),
    identityId: params.get("identity_id") ?? "",
    lifecycle: params.get("lifecycle") ?? "",
    locationId: params.get("location_id") ?? "",
    supplierId: params.get("supplier_id") ?? "",
    provenancePlaceId: params.get("provenance_place_id") ?? "",
    provenanceSiteId: params.get("provenance_site_id") ?? "",
    eventKind: params.get("event_kind") ?? "",
    year: params.get("year") ?? "",
  };
}

export function activeSearch(state: SearchState): boolean {
  return Boolean(
    state.q.trim() ||
    state.kinds.length ||
    state.identityId ||
    state.lifecycle ||
    state.locationId ||
    state.supplierId ||
    state.provenancePlaceId ||
    state.provenanceSiteId ||
    state.eventKind ||
    state.year,
  );
}

export function searchParams(state: SearchState): URLSearchParams {
  const params = new URLSearchParams();
  if (state.q.trim()) params.set("q", state.q.trim());
  for (const kind of searchKinds.filter((kind) => state.kinds.includes(kind)))
    params.append("kind", kind);
  if (state.identityId)
    params.set("identity_id", state.identityId.toLowerCase());
  if (state.lifecycle) params.set("lifecycle", state.lifecycle);
  if (state.locationId)
    params.set("location_id", state.locationId.toLowerCase());
  if (state.supplierId)
    params.set("supplier_id", state.supplierId.toLowerCase());
  if (state.provenancePlaceId)
    params.set("provenance_place_id", state.provenancePlaceId.toLowerCase());
  if (state.provenanceSiteId)
    params.set("provenance_site_id", state.provenanceSiteId.toLowerCase());
  if (state.eventKind) params.set("event_kind", state.eventKind);
  if (state.year) params.set("year", state.year);
  return params;
}

export function searchHash(state: SearchState): string {
  const query = searchParams(state).toString();
  return `#/dashboard${query ? `?${query}` : ""}`;
}

export function getSearch(
  state: SearchState,
  offset: number,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  const params = searchParams(state);
  params.set("offset", String(offset));
  return requestJson<SearchResponse>(`/api/v1/search?${params.toString()}`, {
    capability,
    signal,
  });
}

/** Singular record-kind names, shared by Dashboard search and the command palette. */
export const searchKindLabels: Record<SearchKind, string> = {
  seed_lot: t("searchApi.seedLot"),
  sowing: t("searchApi.sowing"),
  plant: t("searchApi.plant"),
  plant_group: t("searchApi.plantGroup"),
  harvest: t("searchApi.harvest"),
  media_asset: t("searchApi.media"),
  event: t("searchApi.event"),
  botanical_identity: t("searchApi.botanicalIdentity"),
  botanical_profile: t("searchApi.referenceKnowledge"),
  supplier: t("searchApi.supplier"),
  order: t("searchApi.order"),
  acquisition: t("searchApi.acquisition"),
  location: t("searchApi.location"),
  geographic_place: t("searchApi.geographicPlace"),
  provenance_site: t("searchApi.provenanceSite"),
};

export const lifecycles: Partial<Record<SearchKind, string[]>> = {
  seed_lot: ["active", "exhausted", "discarded", "lost"],
  sowing: ["active", "reversed", "completed", "failed", "abandoned"],
  plant: [
    "active",
    "reversed",
    "reintegrated",
    "transferred",
    "dead",
    "lost",
    "discarded",
  ],
  plant_group: [
    "active",
    "reversed",
    "transferred",
    "completed",
    "dead",
    "lost",
    "discarded",
  ],
};
export const eventKinds = [
  "observation",
  "movement",
  "repotting",
  "flowering",
  "fruiting",
  "pruning",
  "treatment",
  "harvest",
  "extraction",
  "reintegration",
  "transfer",
  "death",
  "loss",
  "discarded",
  "measurement",
  "other",
];
