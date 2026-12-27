import type { components } from "../api/schema";
import { hasServerCapability } from "../mobile/capabilities";

/** What the phone keeps (OFFLINE-PACK-001): these lists, a few single answers and the details. */
export type DetailKind =
  components["schemas"]["OfflineDetailsPage"]["items"][number]["kind"];

export const DETAIL_KINDS = [
  "plant",
  "plant_group",
  "seed_lot",
  "sowing",
  "vegetative_lot",
  "propagation_attempt",
  "harvest",
  "supplier",
  "order",
  "acquisition",
  "event",
  "botanical_identity",
] as const satisfies readonly DetailKind[];

/** Answered whole in one read. */
export const WHOLE_LISTS = [
  "plants",
  "plant-groups",
  "seed-lots",
  "sowings",
  "harvests",
  "suppliers",
  "botanical-identities",
  "locations",
  "events",
  "events/rooting-observations",
  "geographic-places",
  "provenance-sites",
  "harvest-inventory",
  "harvest-seed-conversions",
] as const;

/** Answered a page at a time; `query` asks for every row. */
export const PAGED_LISTS = [
  { name: "vegetative-lots", query: "limit=100" },
  { name: "propagation-attempts", query: "limit=100" },
  { name: "acquisitions", query: "limit=100" },
  { name: "crosses", query: "limit=100" },
  { name: "orders", query: "limit=100" },
  { name: "history", query: "limit=100" },
  {
    name: "schedule",
    query: "status=planned&status=completed&status=cancelled&limit=100",
  },
  {
    name: "schedule/routines",
    query: "limit=100",
  },
  // Always 100 at a time.
  { name: "saved-views", query: "" },
] as const;

export const SINGLE_READS = ["dashboard", "application-settings"] as const;

export type ListName =
  (typeof WHOLE_LISTS)[number] | (typeof PAGED_LISTS)[number]["name"];

export const PAGE_SIZE = 100;

type Read = (path: string) => Promise<unknown>;
type Keep = (name: string, body: unknown) => Promise<void>;

/** The list may change between two of its pages: read again until the count agrees. */
const PAGED_ATTEMPTS = 3;

async function readPages(
  read: Read,
  name: string,
  query: string,
): Promise<unknown[]> {
  let rows = new Map<string, unknown>();
  for (let attempt = 0; attempt < PAGED_ATTEMPTS; attempt += 1) {
    rows = new Map();
    let total: number | null = null;
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const parts = [query, offset ? `offset=${String(offset)}` : ""];
      const body = (await read(
        `/api/v1/${name}?${parts.filter(Boolean).join("&")}`,
      )) as unknown[] | { items: unknown[]; total: number };
      const page = Array.isArray(body) ? body : body.items;
      if (!Array.isArray(body)) total = body.total;
      for (const row of page as { id?: string; key?: string }[])
        rows.set(row.id ?? row.key ?? "", row);
      if (page.length < PAGE_SIZE) break;
    }
    if (total === null || total === rows.size) break;
  }
  return [...rows.values()];
}

/**
 * Reads the whole collection, one request at a time so that the server and the pages in use are
 * not slowed down, and hands every part to `keep` as soon as it is here.
 */
export async function readCollection(
  read: Read,
  keep: Keep,
  day: string,
): Promise<void> {
  await keep("dashboard", await read(`/api/v1/dashboard?today=${day}`));
  await keep(
    "application-settings",
    await read("/api/v1/application-settings"),
  );
  for (const name of WHOLE_LISTS)
    await keep(name, await read(`/api/v1/${name}`));
  for (const { name, query } of PAGED_LISTS) {
    if (
      name === "schedule/routines" &&
      !hasServerCapability("schedule-routines")
    ) {
      continue;
    }
    await keep(
      name,
      await readPages(
        read,
        name,
        name === "schedule" || name === "schedule/routines"
          ? `${query}&today=${day}`
          : query,
      ),
    );
  }
  for (const kind of DETAIL_KINDS) {
    let after: string | null = null;
    do {
      const page = (await read(
        `/api/v1/offline/details?kind=${kind}&limit=${String(PAGE_SIZE)}${after ? `&after=${after}` : ""}`,
      )) as components["schemas"]["OfflineDetailsPage"];
      for (const item of page.items)
        await keep(detailName(kind, item.id), item);
      after = page.next_after;
    } while (after);
  }
}

export function detailName(kind: DetailKind, id: string): string {
  return `details/${kind}/${id}`;
}
