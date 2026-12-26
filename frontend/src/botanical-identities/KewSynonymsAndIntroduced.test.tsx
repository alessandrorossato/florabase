import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { isOfflineReadable } from "../cache/readCache";
import { NativeCoverageMap } from "../native-ranges/NativeCoverageMap";
import type { Geometry } from "../native-ranges/geometry";
import { App } from "../App";
import { createMediaQueryList } from "../test/mediaQuery";
import "./BotanicalIdentityScreen";

const tomato = {
  id: "01900000-0000-7000-8000-000000000801",
  scientific_name: "Solanum lycopersicum",
  cultivar_name: null,
  common_name: "Tomato",
  display_label: "Solanum lycopersicum",
  synonyms: ["Owner tomato syn"],
  collection_counts: {
    seed_lots: 0,
    sowings: 0,
    plants: 0,
    plant_groups: 0,
  },
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
};

const tomatoCultivar = {
  ...tomato,
  id: "01900000-0000-7000-8000-000000000802",
  cultivar_name: "San Marzano",
  display_label: "Solanum lycopersicum 'San Marzano'",
  synonyms: [],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockFetch(
  custom?: (path: string, init?: RequestInit) => Response | undefined,
) {
  return vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.pathname + input.search
          : input.url;
    const hit = custom?.(path, init);
    if (hit) return Promise.resolve(hit);
    if (path.endsWith("/auth/session")) {
      return Promise.resolve(
        json({
          user_id: "user",
          login_name: "owner",
          display_name: "Owner",
          owner: true,
        }),
      );
    }
    if (path.endsWith("/auth/csrf")) {
      return Promise.resolve(json({ csrf_token: "csrf-1" }));
    }
    if (path.endsWith("/health")) {
      return Promise.resolve(json({ status: "ok" }));
    }
    if (path === "/api/v1/application-settings") {
      return Promise.resolve(
        json({ online_enrichment_prompted_at: "2026-10-01T00:00:00Z" }),
      );
    }
    if (path === "/api/v1/enrichment-sources/online") {
      return Promise.resolve(
        json({
          enabled: false,
          prompted_at: "2026-10-01T00:00:00Z",
          languages: ["en"],
        }),
      );
    }
    if (path === "/api/v1/system/references") {
      return Promise.resolve(
        json({ wfo: { status: "ready" }, wcvp_v16: { status: "ready" } }),
      );
    }
    if (path === "/api/v1/saved-views?surface=botanical_identities") {
      return Promise.resolve(json([]));
    }
    if (path === "/api/v1/botanical-identities") {
      return Promise.resolve(json([tomato, tomatoCultivar]));
    }
    if (path === `/api/v1/botanical-identities/${tomato.id}`) {
      return Promise.resolve(json(tomato));
    }
    if (path === `/api/v1/botanical-identities/${tomatoCultivar.id}`) {
      return Promise.resolve(json(tomatoCultivar));
    }
    if (path.endsWith("/synonyms")) {
      return Promise.resolve(
        json([
          {
            id: "op-1",
            scientific_name: "Owner tomato syn",
            cultivar_name: null,
            common_name: null,
            display_label: "Owner tomato syn",
            authorship: null,
            status_kind: "operator_synonym",
            source_provider: "operator",
            source_version: null,
            source_taxon_id: null,
            accepted_source_taxon_id: null,
            origin_identity_id: null,
            effective_from: "2026-10-01T00:00:00Z",
            superseded_at: null,
          },
        ]),
      );
    }
    if (path.endsWith("/collection")) {
      return Promise.resolve(
        json({
          seed_lots: [],
          sowings: [],
          plants: [],
          plant_groups: [],
          vegetative_lots: [],
          propagation_attempts: [],
          harvests: [],
          events: [],
        }),
      );
    }
    if (path.endsWith("/profile")) {
      return Promise.resolve(json({ detail: "not found" }, 404));
    }
    if (path.endsWith("/profile/native-ranges")) {
      return Promise.resolve(json([]));
    }
    if (path.endsWith("/taxonomy")) {
      return Promise.resolve(json({ available: true, link: null }));
    }
    if (path.endsWith("/enrichment-sources")) {
      return Promise.resolve(json({ identity_id: tomato.id, sources: [] }));
    }
    return Promise.resolve(json([]));
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

test("readCache marks native-range-enrichment/kew-data offline readable", () => {
  expect(
    isOfflineReadable(
      `/api/v1/botanical-identities/${tomato.id}/native-range-enrichment/kew-data`,
    ),
  ).toBe(true);
});

test("Overview shows owner synonyms first, collapsible Kew synonyms with Show all, and species caption for cultivars", async () => {
  window.matchMedia = vi.fn().mockImplementation(createMediaQueryList);
  window.location.hash = `/identities/${tomatoCultivar.id}`;
  mockFetch((path) => {
    if (path.endsWith("/native-range-enrichment/kew-data")) {
      return json({
        available: true,
        source: {
          provider: "kew_wcvp",
          version: "16",
          archive_url: "https://example.org",
          checksum: "a".repeat(64),
          license: "https://creativecommons.org/licenses/by/3.0/",
          citation: "Govaerts R (ed.). 2026.",
          retrieved_at: "2026-06-04T00:00:00Z",
          coverage: "complete",
        },
        taxon_name: "Solanum lycopersicum",
        synonyms: [
          { name: "Amatula flava", authorship: "Medik." },
          { name: "Amatula rubra", authorship: "Medik." },
          { name: "Lycopersicon esculentum", authorship: "Mill." },
          { name: "Lycopersicon lycopersicum", authorship: "(L.) H.Karst." },
          { name: "Solanum humboldtii", authorship: "Willd." },
          {
            name: "Lycopersicon cerasiforme var. cognitum",
            authorship: "Mazk.",
          },
        ],
        introduced_countries: [],
        unplaced_introduced_areas: [],
      });
    }
    return undefined;
  });

  render(<App />);
  expect(
    await screen.findByText("From Kew (WCVP, species Solanum lycopersicum)"),
  ).toBeVisible();
  expect(screen.getByText("Owner tomato syn")).toBeVisible();
  expect(screen.getByText("Amatula flava")).toBeVisible();
  expect(
    screen.queryByText("Lycopersicon cerasiforme var. cognitum"),
  ).toBeNull();
  const showAll = screen.getByRole("button", { name: "Show all (6)" });
  await userEvent.click(showAll);
  expect(
    screen.getByText("Lycopersicon cerasiforme var. cognitum"),
  ).toBeVisible();
  expect(
    screen.getByText(/Royal Botanic Gardens, Kew \(WCVP v16, CC BY 3\.0\)/),
  ).toBeVisible();
});

test("kew-data failure never hides owner synonyms", async () => {
  window.matchMedia = vi.fn().mockImplementation(createMediaQueryList);
  window.location.hash = `/identities/${tomato.id}`;
  let kewCalled = false;
  mockFetch((path) => {
    if (path.endsWith("/native-range-enrichment/kew-data")) {
      kewCalled = true;
      return json({ detail: "boom" }, 500);
    }
    return undefined;
  });

  render(<App />);
  await waitFor(() => {
    expect(kewCalled).toBe(true);
    expect(screen.getByText("Owner tomato syn")).toBeVisible();
  });
  expect(screen.queryByText(/From Kew/)).toBeNull();
});

test("Directory search unions client filter with kew-synonym-matches and shows Kew synonym label", async () => {
  window.matchMedia = vi.fn().mockImplementation(createMediaQueryList);
  window.location.hash = "/identities";
  mockFetch((path) => {
    if (path.startsWith("/api/v1/botanical-identities/kew-synonym-matches")) {
      return json([
        { identity_id: tomato.id, matched_name: "Lycopersicon esculentum" },
      ]);
    }
    return undefined;
  });

  render(<App />);
  const searchBox = await screen.findByRole("searchbox");
  await userEvent.type(searchBox, "Lycopersicon esculentum");
  await waitFor(() => {
    expect(
      screen.getByText(/Kew synonym: Lycopersicon esculentum/),
    ).toBeVisible();
  });
});

test("NativeCoverageMap renders patterned introduced fill, overlap pattern, and legend only when introducedTerritories is passed", async () => {
  const geometry: Geometry = {
    source: "test",
    version: "1",
    license: "public-domain",
    scale: "1:50m",
    world: 100,
    units: {
      PE: "M0,0 L10,0 L10,10 L0,10 Z",
      AT: "M20,0 L30,0 L30,10 L20,10 Z",
      ES: "M40,0 L50,0 L50,10 L40,10 Z",
    },
    frames: {
      PE: [0, 0, 10, 10],
      AT: [20, 0, 30, 10],
      ES: [40, 0, 50, 10],
    },
    regions: {},
  };

  const { container } = render(
    <NativeCoverageMap
      territories={[
        { id: "p1", source_code: "PE", name: "Peru", identity_count: 1 },
        { id: "p2", source_code: "ES", name: "Spain", identity_count: 1 },
      ]}
      introducedTerritories={[
        { source_code: "AT", name: "Austria", areas: [] },
        { source_code: "ES", name: "Spain", areas: ["Canary Is."] },
      ]}
      geometry={{ status: "ready", data: geometry }}
      selected
      retry={vi.fn()}
    />,
  );

  expect(screen.getByText("Introduced (Kew WCVP)")).toBeVisible();
  expect(screen.getByText("Native and introduced")).toBeVisible();
  const austria = within(container).getByRole("button", {
    name: "Austria: introduced (Kew WCVP)",
  });
  expect(austria.getAttribute("fill")).toMatch(/^url\(#.*-introduced\)$/);
  const spain = within(container).getByRole("button", {
    name: "Spain: native and introduced (Kew WCVP, Canary Is.)",
  });
  expect(spain.getAttribute("fill")).toMatch(/^url\(#.*-native-introduced\)$/);

  // The tooltip names the coverage instead of "0 represented identities".
  await userEvent.hover(austria);
  const tooltip = screen.getByRole("tooltip");
  expect(tooltip).toHaveTextContent("Introduced (Kew WCVP)");
  expect(tooltip).not.toHaveTextContent("represented identities");
});
