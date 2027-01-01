import { beforeAll, describe, expect, it } from "vitest";

import {
  DETAIL_KINDS,
  detailName,
  readCollection,
  type DetailKind,
} from "./contents";
import { resolveFromPack, type PackReader, type Row } from "./resolve";

/**
 * Compares every answer of the phone's copy with the server it was read from, for every record.
 * It needs a server with the golden data, so it runs only when one is named:
 * docs/develop/development.md, "Offline copy contract".
 */
const { OFFLINE_CONTRACT_URL, OFFLINE_CONTRACT_ORIGIN } = process.env;
const DAY = new Date().toISOString().slice(0, 10);

describe.skipIf(!OFFLINE_CONTRACT_URL)(
  "the phone's copy answers like the server",
  () => {
    let cookie = "";
    const kept = new Map<string, unknown>();
    const pack: PackReader = {
      list: (name) =>
        Promise.resolve((kept.get(name) as Row[] | undefined) ?? null),
      value: (name) => Promise.resolve(kept.get(name)),
      detail: (kind, id) =>
        Promise.resolve(
          (kept.get(detailName(kind, id)) as Row | undefined) ?? null,
        ),
    };

    async function get(
      path: string,
    ): Promise<{ status: number; body: unknown }> {
      const response = await fetch(`${OFFLINE_CONTRACT_URL ?? ""}${path}`, {
        headers: { cookie },
      });
      return { status: response.status, body: await response.json() };
    }

    const rows = (name: string) => kept.get(name) as Row[];

    /** Asks both, a few at a time, and lists the questions with different answers. */
    async function compare(paths: string[]): Promise<void> {
      expect(paths.length).toBeGreaterThan(0);
      const different: string[] = [];
      const queue = [...paths];
      await Promise.all(
        Array.from({ length: 8 }, async () => {
          for (let path = queue.shift(); path; path = queue.shift()) {
            const { status, body } = await get(path);
            const answer = await resolveFromPack(pack, path);
            try {
              if (status === 404)
                expect(answer).toEqual({
                  absent: (body as { detail: { code: string } }).detail.code,
                });
              // Today's photos are a new random choice in every answer.
              else if (path.startsWith("/api/v1/dashboard"))
                expect({ ...(answer as object), photos: [] }).toEqual({
                  ...(body as object),
                  photos: [],
                });
              else expect(answer).toEqual(body);
            } catch (error: unknown) {
              different.push(`${path}: ${String(error).slice(0, 900)}`);
            }
          }
        }),
      );
      expect(different.length, different.slice(0, 3).join("\n\n")).toBe(0);
    }

    beforeAll(async () => {
      const login = await fetch(
        `${OFFLINE_CONTRACT_URL ?? ""}/api/v1/auth/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: OFFLINE_CONTRACT_ORIGIN ?? "",
          },
          body: JSON.stringify({
            login_name: process.env.OFFLINE_CONTRACT_LOGIN,
            password: process.env.OFFLINE_CONTRACT_PASSWORD,
          }),
        },
      );
      expect(login.status).toBe(200);
      cookie = login.headers
        .getSetCookie()
        .map((item) => item.split(";")[0])
        .join("; ");
      await readCollection(
        async (path) => {
          const { status, body } = await get(path);
          expect(status, path).toBe(200);
          return body;
        },
        (name, body) => {
          kept.set(name, body);
          return Promise.resolve();
        },
        DAY,
      );
    }, 60_000);

    const pages: Record<string, string> = {
      plant: "plants",
      plant_group: "plant-groups",
      seed_lot: "seed-lots",
      sowing: "sowings",
      vegetative_lot: "vegetative-lots",
      propagation_attempt: "propagation-attempts",
      harvest: "harvests",
      supplier: "suppliers",
      order: "orders",
      acquisition: "acquisitions",
      event: "events",
      botanical_identity: "botanical-identities",
    };
    const below: Partial<Record<DetailKind, string[]>> = {
      plant: ["events", "moves", "identifications"],
      plant_group: ["events", "moves", "identifications"],
      seed_lot: ["moves", "identifications"],
      sowing: ["moves", "germination", "propagation-summary"],
      vegetative_lot: ["moves", "identifications"],
      propagation_attempt: ["propagation-summary"],
      botanical_identity: [
        ...["synonyms", "profile", "profile/native-ranges", "about"],
        ...["external-taxon-link", "cover-image", "collection"],
      ],
    };

    it.each(DETAIL_KINDS.filter((kind) => kind !== "acquisition"))(
      "every %s and what its page reads",
      async (kind) => {
        const list = pages[kind];
        await compare(
          rows(list).flatMap(({ id }) => [
            ...(kind === "event"
              ? []
              : [
                  `/api/v1/${list}/${id}${kind === "order" ? "?seed_lots_offset=0" : ""}`,
                ]),
            ...(below[kind] ?? []).map(
              (part) => `/api/v1/${list}/${id}/${part}`,
            ),
            ...(["order", "botanical_identity"].includes(kind)
              ? []
              : [`/api/v1/collection-records/${kind}/${id}/photos`]),
            ...(["order", "event", "sowing", "botanical_identity"].includes(
              kind,
            )
              ? []
              : [`/api/v1/collection-records/${kind}/${id}/primary-photo`]),
          ]),
        );
      },
      120_000,
    );

    it("the lists behind the pages, with their filters, search and order", async () => {
      const planned = `/api/v1/schedule?status=planned&today=${DAY}`;
      const week = new Date(Date.now() + 6 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const history = "/api/v1/history?offset=0";
      const lots = rows("vegetative-lots");
      const plants = new Set(rows("plants").map(({ id }) => id));
      const propagated = new Set(
        rows("propagation-attempts").map((row) => row.vegetative_lot_id),
      );
      // A mother is optional: filter by one that is in the data, for both lists.
      const linked = lots.find(
        ({ id, mother_plant_id }) =>
          plants.has(mother_plant_id as string) && propagated.has(id),
      );
      if (!linked)
        throw new Error(
          "The data needs a vegetative lot with a mother plant and a propagation attempt.",
        );
      expect(
        lots.some((row) => !row.mother_plant_id && !row.mother_plant_group_id),
        "The data needs a vegetative lot without a known mother.",
      ).toBe(true);
      const sorts = ["name", "name_desc", "newest", "oldest"];
      await compare([
        ...[
          "suppliers",
          "plants",
          "locations",
          "events",
          "geographic-places",
        ].map((name) => `/api/v1/${name}`),
        `/api/v1/dashboard?today=${DAY}`,
        "/api/v1/application-settings",
        "/api/v1/events/rooting-observations",
        "/api/v1/saved-views",
        "/api/v1/saved-views?surface=orders",
        ...rows("seed-lots")
          .slice(0, 40)
          .map(({ id }) => `/api/v1/sowings?seed_lot_id=${id}`),
        ...rows("plants")
          .slice(0, 40)
          .flatMap(({ id }) => [
            `/api/v1/harvests?plant_id=${id}`,
            `/api/v1/crosses?limit=100&parent_plant_id=${id}`,
            `${planned}&target_kind=plant&target_id=${id}&offset=0&limit=3`,
          ]),
        ...rows("plant-groups")
          .slice(0, 40)
          .map(({ id }) => `/api/v1/harvests?plant_group_id=${id}`),
        ...rows("harvests").map(
          ({ id }) => `/api/v1/harvest-inventory?harvest_id=${id}`,
        ),
        ...rows("harvest-inventory").map(
          ({ id }) => `/api/v1/harvest-seed-conversions?inventory_id=${id}`,
        ),
        ...rows("schedule").map(
          ({ id }) => `/api/v1/schedule/${id}?today=${DAY}`,
        ),
        `${planned}&offset=0&limit=50`,
        `${planned}&offset=5&limit=10`,
        ...["overdue", "today", "next_seven_days", "later"].map(
          (name) => `${planned}&window=${name}&offset=0&limit=50`,
        ),
        `${planned}&q=golden&offset=0&limit=50`,
        `${planned}&target_kind=plant&target_kind=seed_lot&offset=0&limit=50`,
        `${planned}&due_from=${DAY}&due_to=${week}&offset=0&limit=100`,
        `/api/v1/schedule?status=completed&status=cancelled&today=${DAY}&offset=0&limit=50`,
        ...["", "&state=active&state=paused", "&state=ended"].map(
          (filter) =>
            `/api/v1/schedule/routines?today=${DAY}&offset=0&limit=100${filter}`,
        ),
        ...["golden", "water", "solanum", "tomato", "plant", "100%"].map(
          (q) =>
            `/api/v1/schedule/routines?today=${DAY}&offset=0&limit=100&q=${encodeURIComponent(q)}`,
        ),
        ...["plant", "location", "sowing"].map(
          (kind) =>
            `/api/v1/schedule/routines?today=${DAY}&offset=0&limit=50&target_kind=${kind}`,
        ),
        `/api/v1/schedule/routines?today=${DAY}&offset=1&limit=2&activity_kind=water`,
        ...rows("schedule/routines").map(
          ({ id }) =>
            `/api/v1/schedule?status=planned&status=completed&status=cancelled&routine_id=${id}&today=${DAY}&offset=0&limit=50`,
        ),
        "/api/v1/acquisitions?limit=100",
        "/api/v1/orders?offset=0&limit=20",
        "/api/v1/orders?offset=20&limit=20",
        "/api/v1/orders?offset=0&limit=100&q=supplier%201",
        ...sorts.map(
          (sort) => `/api/v1/orders?offset=0&limit=100&sort=${sort}`,
        ),
        `/api/v1/orders?offset=0&limit=100&supplier_id=${rows("suppliers")[3].id}`,
        ...["vegetative-lots", "propagation-attempts"].flatMap((name) => [
          `/api/v1/${name}?q=&limit=50&offset=0`,
          `/api/v1/${name}?q=golden&limit=50&offset=0`,
          ...sorts.map(
            (sort) => `/api/v1/${name}?q=&limit=50&offset=0&sort=${sort}`,
          ),
          `/api/v1/${name}?q=&limit=50&offset=0&botanical_identity_id=${String(linked.botanical_identity_id)}`,
          `/api/v1/${name}?q=&limit=50&offset=0&mother_plant_id=${String(linked.mother_plant_id)}`,
        ]),
        ...["true", "false"].map(
          (known) =>
            `/api/v1/vegetative-lots?q=&limit=50&offset=0&has_known_mother=${known}`,
        ),
        history,
        "/api/v1/history?scope=diary&offset=0",
        "/api/v1/history?scope=diary&offset=100",
        ...["care", "observations", "cultivation", "status"].map(
          (type) => `${history}&scope=diary&entry_type=${type}`,
        ),
        ...[
          "event",
          "propagation",
          "germination",
          "harvest",
          "material",
          "schedule",
        ].map((name) => `${history}&category=${name}`),
        ...["plant", "seed_lot", "sowing"].map(
          (kind) => `${history}&subject_kind=${kind}`,
        ),
        ...["2024", "2025", "2026"].map((year) => `${history}&year=${year}`),
        ...[
          "occurred_from=2026-01-01",
          "occurred_to=2025-12-31",
          "occurred_from=2025-02-28&occurred_to=2025-06-15",
          "occurred_from=2026-06-30&occurred_to=2026-07-01",
        ].map((range) => `${history}&${range}`),
        ...[
          "golden",
          "Rooted",
          "stored material",
          "seed box",
          "Beta",
          "journal",
        ].map((q) => `${history}&q=${encodeURIComponent(q)}`),
      ]);
    }, 120_000);
  },
);
