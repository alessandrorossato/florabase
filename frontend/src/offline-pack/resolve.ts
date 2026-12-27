import { adaptToDay } from "../cache/offlineDay";
import type { KnownAbsent } from "./absent";
import { DETAIL_KINDS, type DetailKind, type ListName } from "./contents";

/**
 * OFFLINE-PACK-001: answers a page's GET from the lists and details the phone keeps, the way the
 * server would. A path or a filter it does not know has no answer: the page then says that it
 * needs a connection, never something made up. `resolve.contract.test.ts` compares every answer
 * with a real server.
 */
export type Row = Record<string, unknown> & { id: string };

export interface PackReader {
  list(name: ListName): Promise<Row[] | null>;
  value(name: "dashboard" | "application-settings"): Promise<unknown>;
  detail(kind: DetailKind, id: string): Promise<Row | null>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LISTS = new Set<string>([
  "plants",
  "plant-groups",
  "seed-lots",
  "sowings",
  "harvests",
  "suppliers",
  "botanical-identities",
  "locations",
  "events",
  "geographic-places",
  "provenance-sites",
  "harvest-inventory",
  "harvest-seed-conversions",
] satisfies ListName[]);

/** The filters of the lists that are otherwise read whole: parameter to field. */
const LIST_FILTERS: Partial<Record<string, Record<string, string>>> = {
  sowings: { seed_lot_id: "seed_lot_id" },
  harvests: { plant_id: "plant_id", plant_group_id: "plant_group_id" },
  "harvest-inventory": { harvest_id: "harvest_id" },
  "harvest-seed-conversions": {
    inventory_id: "inventory_id",
    seed_lot_id: "seed_lot_id",
  },
};

const DETAILED: Partial<Record<string, DetailKind>> = {
  plants: "plant",
  "plant-groups": "plant_group",
  "seed-lots": "seed_lot",
  sowings: "sowing",
  "vegetative-lots": "vegetative_lot",
  "propagation-attempts": "propagation_attempt",
  harvests: "harvest",
  suppliers: "supplier",
  orders: "order",
  acquisitions: "acquisition",
  events: "event",
  "botanical-identities": "botanical_identity",
};

const SINGLE_IN_DETAILS = {
  suppliers: "supplier",
  acquisitions: "acquisition",
  "vegetative-lots": "vegetative_lot",
  "propagation-attempts": "propagation_attempt",
} as const;

/** What a record's page reads below the record: path to the part of its details. */
const PARTS: Record<string, string> = {
  moves: "moves",
  identifications: "identifications",
  germination: "germination",
  "propagation-summary": "propagation",
  synonyms: "names",
  profile: "profile",
  "profile/native-ranges": "native_ranges",
  about: "about",
  "external-taxon-link": "external_taxon_link",
  "cover-image": "cover",
};

export async function resolveFromPack(
  pack: PackReader,
  path: string,
): Promise<unknown> {
  const [base, query = ""] = path.split("?", 2);
  const [root, ...rest] = base.replace(/^\/api\/v1\//, "").split("/");
  const params = new URLSearchParams(query);

  if (rest.length === 0) return collection(pack, root, params);
  if (root === "collection-records") {
    const [kind, id, asked] = rest;
    const part = RECORD_PHOTOS[asked];
    return part && rest.length === 3 && isDetailKind(kind) && only(params)
      ? partOf(pack, kind, id.toLowerCase(), part)
      : undefined;
  }
  if (base === "/api/v1/events/rooting-observations")
    return only(params)
      ? orNone(await pack.list("events/rooting-observations"))
      : undefined;
  if (root === "schedule" && rest[0] === "routines") {
    if (rest.length === 1) return scheduleRoutines(pack, params);
    if (rest.length === 2 && UUID.test(rest[1]) && only(params, "today"))
      return find(pack, "schedule/routines", rest[1].toLowerCase());
    return undefined;
  }
  const id = rest[0].toLowerCase();
  if (!UUID.test(id)) return undefined;
  if (rest.length === 1) return record(pack, root, id, params);
  return only(params)
    ? below(pack, root, id, rest.slice(1).join("/"))
    : undefined;
}

const RECORD_PHOTOS: Partial<Record<string, string>> = {
  photos: "photos",
  "primary-photo": "primary_photo",
};

function isDetailKind(kind: string): kind is DetailKind {
  return (DETAIL_KINDS as readonly string[]).includes(kind);
}

function orNone<T>(value: T | null): T | undefined {
  return value ?? undefined;
}

/** Whether the question has no parameter outside `known`: an unknown one has no answer here. */
function only(params: URLSearchParams, ...known: string[]): boolean {
  return [...params.keys()].every((name) => known.includes(name));
}

async function partOf(
  pack: PackReader,
  kind: DetailKind,
  id: string,
  part: string,
): Promise<unknown> {
  const details = await pack.detail(kind, id);
  // A supplier's own photo comes with the supplier.
  if (kind === "supplier" && part === "primary_photo")
    return (details?.detail as Row | undefined)?.primary_photo;
  if (!details || !(part in details)) return undefined;
  if (part === "profile" && details.profile === null)
    return {
      absent: "botanical_profile_not_found",
    } satisfies KnownAbsent;
  return details[part];
}

async function find(
  pack: PackReader,
  list: ListName,
  id: string,
): Promise<Row | undefined> {
  return (await pack.list(list))?.find((row) => row.id === id);
}

async function record(
  pack: PackReader,
  root: string,
  id: string,
  params: URLSearchParams,
): Promise<unknown> {
  switch (root) {
    case "schedule": {
      const row = only(params, "today")
        ? await find(pack, "schedule", id)
        : undefined;
      const day = params.get("today");
      return row && day ? adaptToDay(row, day) : undefined;
    }
    case "orders":
      return only(params, "seed_lots_offset", "vegetative_lots_offset")
        ? order(pack, id, params)
        : undefined;
    case "suppliers":
    case "acquisitions":
    case "vegetative-lots":
    case "propagation-attempts":
      return only(params)
        ? partOf(pack, SINGLE_IN_DETAILS[root], id, "detail")
        : undefined;
    case "botanical-identities": {
      const row = only(params)
        ? await find(pack, "botanical-identities", id)
        : undefined;
      // The single read leaves the directory's own columns empty.
      return (
        row && {
          ...row,
          collection_counts: null,
          compact_cover_kind: null,
          compact_external_cover_url: null,
        }
      );
    }
    default:
      return only(params) && LISTS.has(root)
        ? find(pack, root as ListName, id)
        : undefined;
  }
}

/** The page reads an order's lots 50 at a time; the copy has them all. */
async function order(
  pack: PackReader,
  id: string,
  params: URLSearchParams,
): Promise<unknown> {
  const detail = (await pack.detail("order", id))?.detail as
    Record<string, unknown> | undefined;
  if (!detail) return undefined;
  const answer = { ...detail };
  for (const lots of ["seed_lots", "vegetative_lots"]) {
    const offset = count(params, `${lots}_offset`, 0);
    answer[lots] = (detail[lots] as Row[]).slice(offset, offset + 50);
    answer[`${lots}_offset`] = offset;
    answer[`${lots}_limit`] = 50;
  }
  return answer;
}

async function below(
  pack: PackReader,
  root: string,
  id: string,
  rest: string,
): Promise<unknown> {
  if (rest === "events" && (root === "plants" || root === "plant-groups")) {
    const type = root === "plants" ? "plant" : "plant_group";
    if (!(await find(pack, root, id))) return undefined;
    return (await pack.list("events"))?.filter((event) => {
      const target = event.target as { type: string; id: string };
      return target.type === type && target.id === id;
    });
  }
  if (rest === "collection" && root === "botanical-identities")
    return identityCollection(pack, id);
  const kind = DETAILED[root];
  return kind && Object.hasOwn(PARTS, rest)
    ? partOf(pack, kind, id, PARTS[rest])
    : undefined;
}

async function identityCollection(
  pack: PackReader,
  id: string,
): Promise<unknown> {
  const identity = (await record(
    pack,
    "botanical-identities",
    id,
    new URLSearchParams(),
  )) as Row | undefined;
  const [seedLots, sowings, plants, groups, harvests, events] =
    await Promise.all([
      pack.list("seed-lots"),
      pack.list("sowings"),
      pack.list("plants"),
      pack.list("plant-groups"),
      pack.list("harvests"),
      pack.list("events"),
    ]);
  if (!identity || !seedLots || !sowings || !plants || !groups) return;
  if (!harvests || !events) return;
  const ownLots = seedLots.filter((row) => row.botanical_identity_id === id);
  const lotIds = new Set<unknown>(ownLots.map((row) => row.id));
  const own = (value: unknown) =>
    (value as { botanical_identity?: { id: string } } | null)
      ?.botanical_identity?.id === id;
  return {
    // This read leaves the other names and the review mark to the identity's own.
    identity: {
      ...identity,
      common_names: [],
      synonyms: [],
      needs_enrichment_review: false,
    },
    seed_lots: ownLots,
    sowings: sowings.filter((row) => lotIds.has(row.seed_lot_id)),
    plants: plants.filter((row) => row.botanical_identity_id === id),
    plant_groups: groups.filter((row) => row.botanical_identity_id === id),
    harvests: harvests.filter((row) => own(row.source)),
    events: events.filter((row) => own(row.target)),
  };
}

async function collection(
  pack: PackReader,
  root: string,
  params: URLSearchParams,
): Promise<unknown> {
  switch (root) {
    case "dashboard": {
      const day = params.get("today");
      const body = await pack.value("dashboard");
      if (!body || !day || !only(params, "today")) return undefined;
      const asked = (body as { overview: { today: string } }).overview.today;
      return asked === day ? body : adaptToDay(body, day);
    }
    case "application-settings":
      return only(params)
        ? orNone(await pack.value("application-settings"))
        : undefined;
    case "saved-views": {
      if (!only(params, "surface", "offset")) return undefined;
      const surface = params.get("surface");
      const views = await pack.list("saved-views");
      const offset = count(params, "offset", 0);
      return views
        ?.filter((view) => surface === null || view.surface === surface)
        .slice(offset, offset + 100);
    }
    case "schedule":
      return schedule(pack, params);
    case "crosses":
      return crosses(pack, params);
    case "orders":
      return orders(pack, params);
    case "acquisitions":
      return only(params, "limit", "offset")
        ? totalled(await pack.list("acquisitions"), params, 50, false)
        : undefined;
    case "vegetative-lots":
      return vegetativeLots(pack, params);
    case "propagation-attempts":
      return attempts(pack, params);
    case "history":
      return history(pack, params);
    default: {
      if (!LISTS.has(root)) return undefined;
      const filters = LIST_FILTERS[root] ?? {};
      if (!only(params, ...Object.keys(filters))) return undefined;
      const rows = await pack.list(root as ListName);
      return rows?.filter((row) =>
        [...params].every(([name, value]) => row[filters[name]] === value),
      );
    }
  }
}

function count(
  params: URLSearchParams,
  name: string,
  otherwise: number,
): number {
  const value = Number(params.get(name) ?? otherwise);
  return Number.isInteger(value) && value >= 0 ? value : otherwise;
}

/** One page of a list the server answers with its total. */
function totalled(
  rows: Row[] | null,
  params: URLSearchParams,
  pageSize: number,
  withPosition = true,
): unknown {
  if (!rows) return undefined;
  const offset = count(params, "offset", 0);
  const limit = count(params, "limit", pageSize);
  return {
    items: rows.slice(offset, offset + limit),
    total: rows.length,
    ...(withPosition ? { offset, limit } : {}),
  };
}

function contains(needle: string, ...values: unknown[]): boolean {
  const wanted = needle.trim().toLowerCase();
  return values.some(
    (value) =>
      typeof value === "string" && value.toLowerCase().includes(wanted),
  );
}

type SortName = "name" | "name_desc" | "newest" | "oldest";
interface PartialDate {
  year: number | null;
  month?: number | null;
  day?: number | null;
}

/** `db/ordering.py`: missing values stay last, and the id keeps equal rows in a stable order. */
function directoryOrder(
  rows: Row[],
  sort: SortName,
  name: (row: Row) => string | null,
  date: (row: Row) => PartialDate | null,
): Row[] {
  const direction = sort === "name_desc" || sort === "newest" ? -1 : 1;
  const byName = sort === "name" || sort === "name_desc";
  const key = (row: Row): (string | number)[] | null => {
    if (byName) {
      const value = name(row);
      return value === null ? null : [value];
    }
    const value = date(row);
    return value?.year ? [value.year, value.month ?? 0, value.day ?? 0] : null;
  };
  return rows
    .map((row) => ({ row, key: key(row) }))
    .sort((a, b) => {
      if (!a.key || !b.key)
        return a.key ? -1 : b.key ? 1 : direction * compare(a.row.id, b.row.id);
      for (let index = 0; index < a.key.length; index += 1) {
        const order = byName
          ? names.compare(String(a.key[index]), String(b.key[index]))
          : compare(a.key[index], b.key[index]);
        if (order) return direction * order;
      }
      return direction * compare(a.row.id, b.row.id);
    })
    .map(({ row }) => row);
}

const names = new Intl.Collator("en", { sensitivity: "variant" });

function compare<T extends string | number>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

async function scheduleRoutines(
  pack: PackReader,
  params: URLSearchParams,
): Promise<unknown> {
  const today = params.get("today");
  const rows = await pack.list("schedule/routines");
  if (
    !today ||
    !rows ||
    !only(
      params,
      ...["today", "state", "activity_kind", "target_kind", "target_id"],
      ...["q", "offset", "limit"],
    )
  )
    return undefined;
  const states = params.getAll("state");
  const kinds = params.getAll("activity_kind");
  const targets = params.getAll("target_kind");
  const targetId = params.get("target_id");
  const q = params.get("q") ?? "";
  const named = q.trim() ? await identitiesNamed(pack, q) : null;
  const matching: Row[] = [];
  for (const row of rows) {
    const target = row.target as { kind: string; id: string } | null;
    if (
      (!states.length || states.includes(row.state as string)) &&
      (!kinds.length || kinds.includes(row.activity_kind as string)) &&
      (!targets.length || (target !== null && targets.includes(target.kind))) &&
      (!targetId || target?.id === targetId) &&
      (!named ||
        contains(q, row.title, row.notes) ||
        (target !== null && (await targetNamed(pack, target, q, named))))
    )
      matching.push(row);
  }
  const page = totalled(matching, params, 50) as { items: Row[] };
  return {
    ...page,
    items: page.items.map((row) => ({
      ...row,
      next_activity: row.next_activity
        ? adaptToDay(row.next_activity, today)
        : null,
    })),
    today,
  };
}

/** Identities whose botanical name or any common name contains the text. */
async function identitiesNamed(
  pack: PackReader,
  q: string,
): Promise<ReadonlySet<string>> {
  const rows = (await pack.list("botanical-identities")) ?? [];
  return new Set(
    rows
      .filter((row) =>
        contains(
          q,
          row.scientific_name,
          row.cultivar_name,
          row.common_name,
          ...((row.common_names as { name: string }[] | undefined) ?? []).map(
            ({ name }) => name,
          ),
        ),
      )
      .map(({ id }) => id),
  );
}

/** Where a schedulable record is kept, and the lot that carries its identity, if another does. */
const TARGET_LISTS: Record<
  string,
  { list: ListName; lots?: { list: ListName; key: string } }
> = {
  plant: { list: "plants" },
  plant_group: { list: "plant-groups" },
  seed_lot: { list: "seed-lots" },
  vegetative_lot: { list: "vegetative-lots" },
  sowing: { list: "sowings", lots: { list: "seed-lots", key: "seed_lot_id" } },
  propagation_attempt: {
    list: "propagation-attempts",
    lots: { list: "vegetative-lots", key: "vegetative_lot_id" },
  },
};

/** A record matches by its own label or by the names of its botanical identity. */
async function targetNamed(
  pack: PackReader,
  target: { kind: string; id: string; label?: string },
  q: string,
  named: ReadonlySet<string>,
): Promise<boolean> {
  if (target.kind === "botanical_identity") return named.has(target.id);
  const kept = TARGET_LISTS[target.kind] as
    (typeof TARGET_LISTS)[string] | undefined;
  if (!kept) return contains(q, target.label);
  const row = (await pack.list(kept.list))?.find(({ id }) => id === target.id);
  if (contains(q, row?.label)) return true;
  const carrier = kept.lots
    ? (await pack.list(kept.lots.list))?.find(
        ({ id }) => id === row?.[kept.lots?.key ?? ""],
      )
    : row;
  return named.has(String(carrier?.botanical_identity_id));
}

async function schedule(
  pack: PackReader,
  params: URLSearchParams,
): Promise<unknown> {
  const today = params.get("today");
  const rows = await pack.list("schedule");
  if (
    !today ||
    !rows ||
    !only(
      params,
      ...["status", "window", "activity_kind", "target_kind", "target_id"],
      ...["routine_id", "q", "due_from", "due_to", "today", "offset", "limit"],
    )
  )
    return undefined;
  const statuses = params.getAll("status");
  const kinds = params.getAll("activity_kind");
  const targets = params.getAll("target_kind");
  const targetId = params.get("target_id");
  const routineId = params.get("routine_id");
  const [from, to] = [params.get("due_from"), params.get("due_to")];
  const q = params.get("q") ?? "";
  const week = dayAfter(today, 7);
  const window = params.get("window") ?? "all";
  const matching = rows.filter((row) => {
    const due = row.due_on as string;
    const target = row.target as { kind: string; id: string } | null;
    return (
      (statuses.length ? statuses : ["planned"]).includes(
        row.status as string,
      ) &&
      (!kinds.length || kinds.includes(row.activity_kind as string)) &&
      (!targets.length || (target !== null && targets.includes(target.kind))) &&
      (!targetId || target?.id === targetId) &&
      (!routineId ||
        (row.routine as { id: string } | null)?.id === routineId) &&
      (!from || due >= from) &&
      (!to || due <= to) &&
      (!q.trim() || contains(q, row.title, row.notes)) &&
      (window === "all" ||
        (window === "overdue" && row.status === "planned" && due < today) ||
        (window === "today" && due === today) ||
        (window === "next_seven_days" && due > today && due <= week) ||
        (window === "later" && due > week))
    );
  });
  const planned = rows.filter(({ status }) => status === "planned");
  const page = totalled(matching, params, 50) as { items: Row[] };
  return {
    ...page,
    items: page.items.map((row) => adaptToDay(row, today)),
    today,
    overdue_count: planned.filter((row) => (row.due_on as string) < today)
      .length,
    today_count: planned.filter((row) => row.due_on === today).length,
  };
}

function dayAfter(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function crosses(
  pack: PackReader,
  params: URLSearchParams,
): Promise<unknown> {
  const rows = await pack.list("crosses");
  const roles = [
    "seed_plant_id",
    "seed_plant_group_id",
    "parent_plant_id",
    "parent_plant_group_id",
  ];
  if (!rows || !only(params, "limit", "offset", "status", ...roles))
    return undefined;
  const statuses = params.getAll("status");
  const matching = rows.filter(
    (row) =>
      (!statuses.length || statuses.includes(row.status as string)) &&
      roles.every((role) => {
        const id = params.get(role);
        if (!id) return true;
        const kind = role.includes("group") ? "plant_group" : "plant";
        const parents = role.startsWith("seed")
          ? [row.seed_parent]
          : [row.seed_parent, row.pollen_parent];
        return (parents as ({ kind: string; id: string } | null)[]).some(
          (parent) => parent?.kind === kind && parent.id === id,
        );
      }),
  );
  return totalled(matching, params, 25);
}

async function orders(
  pack: PackReader,
  params: URLSearchParams,
): Promise<unknown> {
  const rows = await pack.list("orders");
  if (!rows || !only(params, "q", "supplier_id", "sort", "offset", "limit"))
    return undefined;
  const q = params.get("q") ?? "";
  const supplier = params.get("supplier_id");
  const matching = rows.filter(
    (row) =>
      (!q ||
        contains(
          q,
          row.order_reference,
          (row.supplier as { name: string } | null)?.name,
          row.notes,
        )) &&
      (!supplier || row.supplier_id === supplier),
  );
  return totalled(
    directoryOrder(
      matching,
      (params.get("sort") as SortName | null) ?? "newest",
      (row) => row.order_reference as string | null,
      (row) => row.ordered_on as PartialDate | null,
    ),
    params,
    50,
  );
}

async function byId(
  pack: PackReader,
  list: ListName,
): Promise<Map<string, Row>> {
  return new Map((await pack.list(list))?.map((row) => [row.id, row]));
}

function sliced(rows: Row[], params: URLSearchParams): Row[] {
  const offset = count(params, "offset", 0);
  return rows.slice(offset, offset + count(params, "limit", 50));
}

const LOT_FIELDS = [
  "material_type",
  "source_kind",
  "lifecycle",
  "botanical_identity_id",
  "mother_plant_id",
  "mother_plant_group_id",
  "location_id",
];

async function vegetativeLots(
  pack: PackReader,
  params: URLSearchParams,
): Promise<unknown> {
  const rows = await pack.list("vegetative-lots");
  if (
    !rows ||
    !only(
      params,
      "q",
      "sort",
      "offset",
      "limit",
      "has_known_mother",
      ...LOT_FIELDS,
    )
  )
    return undefined;
  const [identities, plants, groups] = await Promise.all([
    byId(pack, "botanical-identities"),
    byId(pack, "plants"),
    byId(pack, "plant-groups"),
  ]);
  const identity = (row: Row) =>
    identities.get(row.botanical_identity_id as string);
  const q = params.get("q") ?? "";
  const known = params.get("has_known_mother");
  const matching = rows.filter(
    (row) =>
      LOT_FIELDS.every(
        (field) => !params.has(field) || row[field] === params.get(field),
      ) &&
      (known === null ||
        (known === "true") ===
          Boolean(row.mother_plant_id ?? row.mother_plant_group_id)) &&
      (!q.trim() ||
        contains(
          q,
          row.label,
          identity(row)?.scientific_name,
          identity(row)?.common_name,
          identity(row)?.cultivar_name,
          plants.get(row.mother_plant_id as string)?.label,
          groups.get(row.mother_plant_group_id as string)?.label,
        )),
  );
  const sort = params.get("sort") as SortName | null;
  return sliced(
    sort
      ? directoryOrder(
          matching,
          sort,
          (row) =>
            (row.label ??
              identity(row)?.common_name ??
              identity(row)?.cultivar_name ??
              identity(row)?.scientific_name ??
              null) as string | null,
          (row) => row.taken_on as PartialDate | null,
        )
      : matching,
    params,
  );
}

const ATTEMPT_FIELDS = ["vegetative_lot_id", "lifecycle", "location_id"];
const ATTEMPT_LOT_FIELDS = [
  "botanical_identity_id",
  "mother_plant_id",
  "mother_plant_group_id",
];

async function attempts(
  pack: PackReader,
  params: URLSearchParams,
): Promise<unknown> {
  const rows = await pack.list("propagation-attempts");
  if (
    !rows ||
    !only(
      params,
      "q",
      "sort",
      "offset",
      "limit",
      ...ATTEMPT_FIELDS,
      ...ATTEMPT_LOT_FIELDS,
    )
  )
    return undefined;
  const [identities, lots] = await Promise.all([
    byId(pack, "botanical-identities"),
    byId(pack, "vegetative-lots"),
  ]);
  const lot = (row: Row) => lots.get(row.vegetative_lot_id as string);
  const identity = (row: Row) =>
    identities.get(row.botanical_identity_id as string);
  const q = params.get("q") ?? "";
  const matching = rows.filter(
    (row) =>
      ATTEMPT_FIELDS.every(
        (field) => !params.has(field) || row[field] === params.get(field),
      ) &&
      ATTEMPT_LOT_FIELDS.every(
        (field) =>
          !params.has(field) || lot(row)?.[field] === params.get(field),
      ) &&
      (!q.trim() ||
        contains(
          q,
          row.label,
          row.substrate,
          lot(row)?.label,
          identity(row)?.scientific_name,
          identity(row)?.common_name,
          identity(row)?.cultivar_name,
        )),
  );
  const sort = params.get("sort") as SortName | null;
  return sliced(
    sort
      ? directoryOrder(
          matching,
          sort,
          (row) =>
            (row.label as string | null) ??
            [identity(row)?.scientific_name, identity(row)?.cultivar_name]
              .filter(Boolean)
              .join(" "),
          (row) => row.started_on as PartialDate | null,
        )
      : matching,
    params,
  );
}

/** `history/service.py`: the kinds of event behind each Journal entry type. */
const ENTRY_TYPES: Partial<Record<string, string[]>> = {
  care: ["watering", "feeding"],
  observations: ["observation", "flowering", "fruiting", "measurement"],
  cultivation: [
    "movement",
    "repotting",
    "pruning",
    "treatment",
    "harvest",
    "extraction",
    "reintegration",
  ],
  status: ["transfer", "death", "loss", "discarded"],
};
const ACTION_KINDS = [
  "movement",
  "transfer",
  "death",
  "loss",
  "discarded",
  "harvest",
];
const ROOTING_STAGES: Partial<Record<string, string>> = {
  callus: "Callus",
  root_initials: "Root initials",
  rooted: "Rooted",
  loss: "Loss",
  inspection: "Inspection",
};
const SOURCE_LABELS: Partial<Record<string, string>> = {
  operation_receipt: "Sowing Propagation",
  germination: "Germination",
  rooting_observation: "Rooting observation",
  harvest: "Harvest",
  disposition: "Stored material",
  conversion: "Stored material",
  scheduled_activity: "Scheduled activity",
};

interface Entry extends Row {
  source_kind: string;
  source_id: string;
  subtype: string;
  category: string;
  occurred_on: PartialDate | null;
  occurred_at: string | null;
  recorded_at: string;
  primary: { kind: string; label: string };
  related: { label: string }[];
  identity: { label: string } | null;
}

function inDiary(entry: Entry): boolean {
  if (entry.source_kind === "rooting_observation") return true;
  return (
    entry.source_kind === "event" &&
    entry.status === null &&
    !["extraction", "reintegration"].includes(entry.subtype) &&
    (!ACTION_KINDS.includes(entry.subtype) || entry.notes !== null)
  );
}

function sourceLabel(entry: Entry): string {
  if (entry.source_kind !== "event")
    return SOURCE_LABELS[entry.source_kind] ?? "";
  return entry.status !== null ||
    ["extraction", "reintegration"].includes(entry.subtype)
    ? "Collection operation"
    : "Journal";
}

/** A month or a year counts as all its days; without a date, the UTC day of recording. */
function inPeriod(
  entry: Entry,
  from: string | null,
  to: string | null,
): boolean {
  if (!from && !to) return true;
  const date = entry.occurred_on;
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");
  let first: string;
  let last: string;
  if (date) {
    const year = pad(date.year ?? 0, 4);
    const month = date.month ? pad(date.month) : null;
    const day = date.day ? pad(date.day) : null;
    first = `${year}-${month ?? "01"}-${day ?? "01"}`;
    // As text, day 31 follows every real day of a shorter month.
    last = `${year}-${month ?? "12"}-${day ?? "31"}`;
  } else {
    first = last = new Date(entry.occurred_at ?? entry.recorded_at)
      .toISOString()
      .slice(0, 10);
  }
  return (!from || last >= from) && (!to || first <= to);
}

async function history(
  pack: PackReader,
  params: URLSearchParams,
): Promise<unknown> {
  const rows = (await pack.list("history")) as Entry[] | null;
  if (
    !rows ||
    !only(
      params,
      ...["category", "subject_kind", "year", "offset", "limit"],
      ...["q", "scope", "entry_type", "occurred_from", "occurred_to"],
    )
  )
    return undefined;
  const categories = params.getAll("category");
  const subjects = params.getAll("subject_kind");
  const types = params.getAll("entry_type");
  const kinds = types.flatMap((type) => ENTRY_TYPES[type] ?? []);
  const year = params.get("year");
  const from = params.get("occurred_from");
  const to = params.get("occurred_to");
  const q = params.get("q") ?? "";
  const movedWithin = new Set(
    q.trim()
      ? (await pack.list("events"))
          ?.filter((event) =>
            contains(
              q,
              (event.destination_location as { display_path: string } | null)
                ?.display_path,
            ),
          )
          .map(({ id }) => id)
      : [],
  );
  const matching = rows.filter(
    (entry) =>
      (params.get("scope") !== "diary" || inDiary(entry)) &&
      (!types.length ||
        (entry.source_kind === "event" && kinds.includes(entry.subtype)) ||
        (types.includes("observations") &&
          entry.source_kind === "rooting_observation")) &&
      (!categories.length || categories.includes(entry.category)) &&
      (!subjects.length || subjects.includes(entry.primary.kind)) &&
      (!year ||
        (entry.occurred_on?.year ??
          new Date(entry.occurred_at ?? entry.recorded_at).getUTCFullYear()) ===
          Number(year)) &&
      inPeriod(entry, from, to) &&
      (!q.trim() ||
        contains(
          q,
          entry.title,
          entry.context,
          entry.primary.label,
          ...entry.related.map(({ label }) => label),
          sourceLabel(entry),
          entry.notes,
          entry.identity?.label,
          entry.source_kind === "rooting_observation"
            ? ROOTING_STAGES[entry.subtype]
            : null,
        ) ||
        (entry.source_kind === "event" && movedWithin.has(entry.source_id))),
  );
  return totalled(matching, params, 50);
}
