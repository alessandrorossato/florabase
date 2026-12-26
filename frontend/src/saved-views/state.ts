import { directoryPath } from "../geography/routes";
import {
  historyHash,
  parseHistoryState,
  saveHistoryState,
} from "../history/state";
import type { components } from "../api/schema";
import {
  directoryNameSorts,
  directorySorts,
  type DirectoryNameSort,
  type DirectorySort,
} from "../components/directorySort";
import {
  eventKinds,
  lifecycles,
  readSearchState,
  searchHash,
  searchKinds,
  searchParams,
  type SearchState,
} from "../collection/searchApi";
import { getT } from "../i18n";
import { savedViewsCatalog } from "../i18n/catalogs/savedViews";
const t = getT(savedViewsCatalog);

export type Surface = components["schemas"]["SavedViewSurface"];
export type SavedState = components["schemas"]["SavedViewResponse"]["state"];
export type DirectorySurface = Exclude<Surface, "global_search" | "history">;
export const recordCategories = [
  "seed_lot",
  "sowing",
  "plant",
  "plant_group",
  "stored_material",
  "vegetative_lot",
  "propagation_attempt",
] as const;
export type RecordCategory = (typeof recordCategories)[number];
export interface DirectoryStates {
  cuttings: {
    record_type: "lots" | "attempts";
    q: string;
    lifecycle: string;
    material_type: string;
    source_kind: string;
    location_id: string;
    has_known_mother: string;
    sort: DirectorySort;
  };
  seed_lots: {
    identity_id: string;
    q: string;
    lifecycle: "active" | "history" | "all";
    sort: DirectorySort;
  };
  sowings: {
    identity_id: string;
    q: string;
    lifecycle: "active" | "completed" | "all";
    sort: DirectorySort;
  };
  plants: {
    identity_id: string;
    q: string;
    lifecycle: "active" | "history" | "all";
    type: "all" | "plant" | "group";
    sort: DirectorySort;
  };
  harvests: {
    q: string;
    material: string;
    source_type: string;
    identity_id: string;
    sort: DirectorySort;
  };
  stored_material: {
    sort: DirectoryNameSort;
    q: string;
    state: string;
    material: string;
    identity_id: string;
    location_id: string;
  };
  events: {
    q: string;
    category: ("care" | "observations" | "cultivation" | "status")[];
  };
  media: {
    q: string;
    kind: string;
    association: string;
    target:
      | ""
      | "collection"
      | "seed_lot"
      | "sowing"
      | "plant"
      | "plant_group"
      | "event"
      | "harvest"
      | "supplier"
      | "vegetative_lot"
      | "propagation_attempt";
    visibility: "shown" | "hidden" | "all";
    sort: DirectorySort;
  };
  species_distribution: {
    q: string;
    scope: "all" | "living" | "current" | "historical";
    identity: string;
  };
  native_ranges: {
    q: string;
    scope: "all" | "living" | "current" | "historical";
    mode: "overview" | "species";
    identity: string[];
    record: RecordCategory[];
    withRange: boolean;
  };
  botanical_identities: { q: string; sort: DirectoryNameSort };
  suppliers: { q: string; sort: DirectoryNameSort };
  orders: { q: string; supplier_id: string; sort: DirectorySort };
  locations: {
    q: string;
    state: "active" | "retired" | "all";
    scope: "all" | components["schemas"]["LocationUsageScope"];
  };
  geography: { q: string; mode: "places" | "sites" | "map" };
  provenance_map: {
    q: string;
    identity: string[];
    seed_lots: boolean;
    plants: boolean;
    cuttings: boolean;
  };
}

export const surfaceLabels: Record<Surface, string> = {
  global_search: t("state.globalSearch"),
  seed_lots: t("state.seedLots"),
  sowings: t("state.sowings"),
  cuttings: t("state.cuttings"),
  plants: t("state.plantsAndPlantGroups"),
  harvests: t("state.harvests"),
  stored_material: t("state.storedMaterial"),
  events: t("state.journal"),
  history: t("state.history"),
  media: t("state.mediaLibrary"),
  species_distribution: t("state.speciesDistribution"),
  native_ranges: t("state.nativeRanges"),
  botanical_identities: t("state.botanicalIdentities"),
  suppliers: t("state.suppliers"),
  orders: t("state.orders"),
  locations: t("state.locations"),
  geography: t("state.geography"),
  provenance_map: t("state.collectionOrigins"),
};
/**
 * What each directory shows with no filters chosen. Some start on active records only, and
 * the label says so. Global Search has no such list: without a search it is Today.
 */
export const defaultViewLabels: Record<Surface, string | null> = {
  global_search: null,
  seed_lots: t("state.default.activeSeedLots"),
  sowings: t("state.default.activeSowings"),
  cuttings: t("state.default.allMaterialLots"),
  plants: t("state.default.activePlants"),
  harvests: t("state.default.allHarvests"),
  stored_material: t("state.default.activeMaterial"),
  events: t("state.default.allEntries"),
  history: t("state.default.allHistory"),
  media: t("state.default.allMedia"),
  species_distribution: t("state.default.allSpecies"),
  native_ranges: t("state.default.allSpecies"),
  botanical_identities: t("state.default.allIdentities"),
  suppliers: t("state.default.allSuppliers"),
  orders: t("state.default.allOrders"),
  locations: t("state.default.activeLocations"),
  geography: t("state.default.allPlaces"),
  provenance_map: t("state.default.allOrigins"),
};
export const directoryRoutes: Record<DirectorySurface, string> = {
  seed_lots: "seeds",
  sowings: "sowings",
  cuttings: "cuttings",
  plants: "plants",
  harvests: "harvests",
  stored_material: "harvests?tab=stored-material",
  events: "events",
  media: "media",
  species_distribution: "species-distribution",
  native_ranges: "native-ranges",
  botanical_identities: "identities",
  suppliers: "suppliers",
  orders: "orders",
  locations: "locations",
  geography: "geography",
  provenance_map: "map",
};
export const defaults: DirectoryStates = {
  cuttings: {
    record_type: "lots",
    q: "",
    lifecycle: "",
    material_type: "",
    source_kind: "",
    location_id: "",
    has_known_mother: "",
    sort: "",
  },
  seed_lots: { identity_id: "", q: "", lifecycle: "active", sort: "" },
  sowings: { identity_id: "", q: "", lifecycle: "active", sort: "" },
  plants: {
    identity_id: "",
    q: "",
    lifecycle: "active",
    type: "all",
    sort: "",
  },
  harvests: {
    q: "",
    material: "",
    source_type: "",
    identity_id: "",
    sort: "",
  },
  stored_material: {
    sort: "",
    q: "",
    state: "active",
    material: "",
    identity_id: "",
    location_id: "",
  },
  events: { q: "", category: [] },
  media: {
    q: "",
    kind: "",
    association: "all",
    target: "",
    visibility: "shown",
    sort: "",
  },
  species_distribution: { q: "", scope: "all", identity: "" },
  native_ranges: {
    q: "",
    scope: "all",
    mode: "overview",
    identity: [],
    record: [],
    withRange: false,
  },
  botanical_identities: { q: "", sort: "" },
  suppliers: { q: "", sort: "" },
  orders: { q: "", supplier_id: "", sort: "" },
  locations: { q: "", state: "active", scope: "all" },
  geography: { q: "", mode: "places" },
  provenance_map: {
    q: "",
    identity: [],
    seed_lots: true,
    plants: true,
    cuttings: true,
  },
};
const materials = [
  "fruit",
  "flower",
  "leaf",
  "root",
  "seed",
  "stem_or_shoot",
  "whole_plant",
  "other",
];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const choices: Partial<
  Record<DirectorySurface, Record<string, readonly string[]>>
> = {
  species_distribution: { scope: ["all", "living", "current", "historical"] },
  native_ranges: {
    scope: ["all", "living", "current", "historical"],
    mode: ["overview", "species"],
  },
  seed_lots: { lifecycle: ["active", "history", "all"], sort: directorySorts },
  sowings: { lifecycle: ["active", "completed", "all"], sort: directorySorts },
  plants: {
    lifecycle: ["active", "history", "all"],
    type: ["all", "plant", "group"],
    sort: directorySorts,
  },
  harvests: {
    material: materials,
    source_type: ["plant", "plant_group"],
    sort: directorySorts,
  },
  stored_material: {
    sort: directoryNameSorts,
    state: ["active", "depleted", "all"],
    material: materials,
  },
  events: {
    category: ["all", "care", "observations", "cultivation", "status"],
  },
  media: {
    kind: ["local", "external"],
    association: ["all", "linked", "unlinked"],
    visibility: ["shown", "hidden", "all"],
    target: [
      "collection",
      "seed_lot",
      "sowing",
      "plant",
      "plant_group",
      "event",
      "harvest",
      "supplier",
      "vegetative_lot",
      "propagation_attempt",
    ],
    sort: directorySorts,
  },
  cuttings: {
    record_type: ["lots", "attempts"],
    lifecycle: [
      "active",
      "exhausted",
      "discarded",
      "lost",
      "completed",
      "failed",
      "abandoned",
      "reversed",
    ],
    material_type: ["stem_cutting", "leaf_cutting", "root_cutting"],
    source_kind: [
      "collection_produced",
      "purchased",
      "gift_exchange",
      "self_collected",
      "other",
      "unknown",
    ],
    has_known_mother: ["true", "false"],
    sort: directorySorts,
  },
  locations: {
    state: ["active", "retired", "all"],
    scope: [
      "all",
      "plants",
      "sowings",
      "seed_lots",
      "harvest_inventory",
      "vegetative_lots",
      "propagation_attempts",
    ],
  },
  geography: { mode: ["places", "sites", "map"] },
  botanical_identities: { sort: directoryNameSorts },
  suppliers: { sort: directoryNameSorts },
  orders: { sort: directorySorts },
};

function fieldValue(
  surface: DirectorySurface,
  key: string,
  value: unknown,
): string | boolean | string[] | null {
  if (surface === "events" && key === "category") {
    const values =
      value === "all" ? [] : typeof value === "string" ? [value] : value;
    const ordered = ["care", "observations", "cultivation", "status"];
    return Array.isArray(values) &&
      values.length <= 4 &&
      values.every((item) => ordered.includes(item as string))
      ? ordered.filter((item) => values.includes(item))
      : null;
  }
  if (
    (surface === "native_ranges" && (key === "identity" || key === "record")) ||
    (surface === "provenance_map" && key === "identity")
  ) {
    const values =
      key === "identity" && typeof value === "string" ? [value] : value;
    if (
      !Array.isArray(values) ||
      values.some((item) => typeof item !== "string")
    )
      return null;
    const normalized = [
      ...new Set((values as string[]).map((item) => item.toLowerCase())),
    ];
    if (key === "identity")
      return normalized.length <= 20 &&
        normalized.every((item) => uuid.test(item))
        ? normalized.sort()
        : null;
    return normalized.every((item) =>
      recordCategories.includes(item as RecordCategory),
    )
      ? recordCategories.filter((item) => normalized.includes(item))
      : null;
  }
  if (key === "q")
    return typeof value === "string" && Array.from(value.trim()).length <= 200
      ? value.trim()
      : null;
  if (
    key.endsWith("_id") ||
    (["species_distribution", "native_ranges"].includes(surface) &&
      key === "identity")
  )
    return typeof value === "string" && (!value || uuid.test(value))
      ? value.toLowerCase()
      : null;
  if (
    surface === "provenance_map" ||
    (surface === "native_ranges" && key === "withRange")
  )
    return typeof value === "boolean" ? value : null;
  return typeof value === "string" &&
    ((value === "" &&
      defaults[surface][key as keyof DirectoryStates[typeof surface]] === "") ||
      choices[surface]?.[key]?.includes(value))
    ? value
    : null;
}

export function directoryState<S extends DirectorySurface>(
  surface: S,
  input: SavedState,
  strict = true,
): DirectoryStates[S] | null {
  const base = defaults[surface];
  const result: Record<string, string | boolean | string[]> = { ...base };
  for (const [key, value] of Object.entries(input)) {
    if (!(key in base)) {
      if (strict) return null;
      continue;
    }
    const normalized = fieldValue(surface, key, value);
    if (normalized === null) {
      if (strict) return null;
      continue;
    }
    // Empty UI selections use defaults, except explicit all-state storage choice.
    result[key] = normalized;
  }
  if (
    surface === "cuttings" &&
    (result.record_type === "attempts"
      ? ["exhausted", "discarded", "lost"]
      : ["completed", "failed", "abandoned"]
    ).some((status) => status === result.lifecycle)
  )
    result.lifecycle = "";
  return result as DirectoryStates[S];
}

export function readDirectoryState<S extends DirectorySurface>(
  surface: S,
  hash = window.location.hash,
  fallback: Partial<DirectoryStates[S]> = {},
): DirectoryStates[S] {
  const [path, query = ""] = hash.split("?", 2);
  const params = new URLSearchParams(
    directoryPath(hash) === `#/${directoryRoutes[surface].split("?", 2)[0]}`
      ? query
      : "",
  );
  const input: SavedState = { ...fallback };
  if (surface === "geography" && path === "#/geography/sites")
    input.mode = "sites";
  if (surface === "geography" && path === "#/geography/places")
    input.mode = "places";
  for (const key of Object.keys(defaults[surface])) {
    const value = params.get(key);
    if (value !== null)
      input[key] = Array.isArray(
        defaults[surface][key as keyof DirectoryStates[S]],
      )
        ? params.getAll(key)
        : typeof defaults[surface][key as keyof DirectoryStates[S]] ===
            "boolean"
          ? value === "false"
            ? false
            : value === "true"
              ? true
              : value
          : value;
  }
  return directoryState(surface, input, false) ?? defaults[surface];
}

export function saveDirectoryState<S extends DirectorySurface>(
  surface: S,
  state: DirectoryStates[S],
): SavedState | null {
  const parsed = directoryState(surface, { ...state });
  if (!parsed) return null;
  const result: SavedState = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (
      value !== defaults[surface][key as keyof DirectoryStates[S]] &&
      value !== "" &&
      (!Array.isArray(value) || value.length > 0)
    )
      result[key] = value;
  }
  return result;
}

export function saveSearchState(state: SearchState): SavedState | null {
  const params = searchParams(state);
  const parsed = readSearchState(searchHash(state));
  if (
    Array.from(parsed.q).length > 120 ||
    parsed.kinds.length !== new Set(parsed.kinds).size
  )
    return null;
  for (const key of [
    "identityId",
    "locationId",
    "supplierId",
    "provenancePlaceId",
    "provenanceSiteId",
  ] as const) {
    if (parsed[key] && !uuid.test(parsed[key])) return null;
  }
  const kind = parsed.kinds.length === 1 ? parsed.kinds[0] : undefined;
  if (
    parsed.lifecycle &&
    (!kind || !lifecycles[kind]?.includes(parsed.lifecycle))
  )
    return null;
  if (
    parsed.eventKind &&
    (kind !== "event" || !eventKinds.includes(parsed.eventKind))
  )
    return null;
  if (
    parsed.year &&
    (!kind ||
      ![
        "seed_lot",
        "sowing",
        "plant",
        "plant_group",
        "event",
        "harvest",
      ].includes(kind) ||
      !/^\d{1,4}$/.test(parsed.year) ||
      Number(parsed.year) < 1)
  )
    return null;
  if (state.kinds.some((item) => !searchKinds.includes(item))) return null;
  const result: SavedState = {};
  for (const [key, value] of params) {
    if (key === "kind") result.kind = parsed.kinds;
    else result[key] = key === "year" ? Number(value) : value;
  }
  return result;
}

/** The directory with no filters chosen. */
export function defaultViewHash(surface: Surface): string {
  if (surface === "global_search") return "#/dashboard";
  // The bare Geography route is an overview page without this list.
  if (surface === "geography") return "#/geography/places";
  return `#/${surface === "history" ? "history" : directoryRoutes[surface]}`;
}

export function savedViewHash(
  surface: Surface,
  version: number,
  state: SavedState,
): string | null {
  if (version !== 1) return null;
  if (surface === "history") {
    const parsed = parseHistoryState(state);
    return parsed && Object.keys(saveHistoryState(parsed)).length
      ? historyHash(parsed)
      : null;
  }
  if (surface === "global_search") {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(state)) {
      if (
        key === "kind" &&
        Array.isArray(value) &&
        value.every((kind) => typeof kind === "string")
      ) {
        for (const kind of value) params.append("kind", kind);
      } else if (
        (key !== "year" && key !== "kind" && typeof value === "string") ||
        (key === "year" && typeof value === "number")
      )
        params.set(key, String(value));
      else return null;
    }
    const search = readSearchState(`#/dashboard?${params}`);
    const canonical = saveSearchState(search);
    if (
      !canonical ||
      !Object.keys(canonical).length ||
      Object.keys(state).some((key) => !(key in canonical)) ||
      (Array.isArray(state.kind) &&
        state.kind.some(
          (kind) =>
            !searchKinds.includes(kind as components["schemas"]["SearchKind"]),
        ))
    )
      return null;
    return searchHash(search);
  }
  if (!(surface in defaults)) return null;
  const parsed = directoryState(surface, state);
  if (!parsed) return null;
  const canonical = saveDirectoryState(surface, parsed);
  if (!canonical || !Object.keys(canonical).length) return null;
  const [route, query = ""] = directoryRoutes[surface].split("?", 2);
  const params = new URLSearchParams(query);
  for (const [key, value] of Object.entries(canonical)) {
    if (Array.isArray(value))
      for (const item of value) params.append(key, String(item));
    else params.set(key, String(value));
  }
  return `#/${route}${params.size ? `?${params}` : ""}`;
}
