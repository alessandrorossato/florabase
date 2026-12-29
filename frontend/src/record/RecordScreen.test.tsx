import { expectInvalidField } from "../components/form/formTestHelpers";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { CommonNamesField } from "../botanical-identities/CommonNamesField";
import type { BotanicalIdentityResponse } from "../botanical-identities/api";
import { RecordIdentities } from "../components/recordPresentation";
import { EventJournal } from "../events/EventJournal";
import * as eventsApi from "../events/api";
import { HelpScreen } from "../settings/HelpScreen";
import { acquireTestAuth } from "../test/auth";
import { Cuttings } from "../ui-pages/Cuttings/Cuttings";
import { RecordScreen } from "./RecordScreen";
import { recordChoiceUsage, recordScopeKey } from "./storage";

let auth: AuthContextValue;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(async () => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "#/record");
  auth = (
    await acquireTestAuth({
      session: { user_id: "user-1", display_name: "Grower" },
      csrfToken: "csrf-1",
    })
  ).auth;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ENTRY-FLOW-001 RecordScreen hub, flows & rulings", () => {
  it("renders single h1, Recently used top 3 and synonym search", async () => {
    const scope = recordScopeKey("user-1");
    recordChoiceUsage(scope, "got-seeds");
    recordChoiceUsage(scope, "got-seeds");
    recordChoiceUsage(scope, "journal");
    recordChoiceUsage(scope, "moved");
    recordChoiceUsage(scope, "cross");

    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={auth}>
        <RecordScreen onNavigate={vi.fn()} />
      </AuthContext.Provider>,
    );

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", {
        name: "What do you want to record?",
        level: 1,
      }),
    ).toBeVisible();

    const recent = screen.getByRole("list", { name: "Recently used" });
    expect(within(recent).getAllByRole("link")).toHaveLength(3);
    expect(
      within(recent).getByRole("link", { name: /I got seeds/ }),
    ).toBeVisible();

    await user.type(screen.getByRole("searchbox"), "water");
    const all = screen.getByRole("list", { name: "All choices" });
    expect(
      within(all).getByRole("link", {
        name: /Something happened to my plants/,
      }),
    ).toBeVisible();
    expect(within(all).queryByRole("link", { name: /I got seeds/ })).toBeNull();
  });

  it("I got seeds creates species + supplier + order in one request, guards double-click (R2), and Save and record another retains shared defaults (Q2)", async () => {
    const user = userEvent.setup();
    let acquireCalls = 0;
    let releaseFirst!: () => void;
    let lastBody: Record<string, unknown> | null = null;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.startsWith("/api/v1/botanical-identities"))
          return jsonResponse([]);
        if (url.startsWith("/api/v1/suppliers")) return jsonResponse([]);
        if (url.startsWith("/api/v1/orders"))
          return jsonResponse({ items: [], total: 0, offset: 0, limit: 50 });
        if (url.startsWith("/api/v1/locations")) return jsonResponse([]);
        if (url.startsWith("/api/v1/taxonomy/wfo/search"))
          return jsonResponse({ items: [], total: 0, offset: 0, limit: 10 });
        if (url === "/api/v1/application-settings")
          return jsonResponse({ default_currency: "GBP" });
        if (url === "/api/v1/entry/acquire" && init?.method === "POST") {
          acquireCalls += 1;
          lastBody = JSON.parse(
            typeof init.body === "string" ? init.body : "{}",
          ) as Record<string, unknown>;
          if (acquireCalls === 1) {
            await new Promise<void>((resolve) => {
              releaseFirst = resolve;
            });
          }
          return jsonResponse(
            {
              record_kind: "seed_lot",
              record_id: `lot-${String(acquireCalls)}`,
              identity_id: "id-1",
              identity_display_label: "Acer palmatum",
              identity_created: acquireCalls === 1,
              wfo_linked: false,
              supplier_id: "sup-1",
              supplier_created: acquireCalls === 1,
              order_id: "ord-1",
              order_created: acquireCalls === 1,
              acquisition_id: null,
              acquisition_created: false,
            },
            201,
          );
        }
        return jsonResponse({});
      }),
    );

    const onNavigate = vi.fn();
    render(
      <AuthContext.Provider value={auth}>
        <RecordScreen initialFlow="got-seeds" onNavigate={onNavigate} />
      </AuthContext.Provider>,
    );

    // Step 1: Species (+ casual "What's this?" explanation)
    const speciesInput = await screen.findByLabelText(/Species/i);
    expect(screen.getByText("What’s this?")).toBeVisible();
    await user.type(speciesInput, "Acer palmatum");
    await user.click(screen.getByRole("button", { name: "Next" }));

    // Step 2: Source — new supplier + new order
    await user.click(screen.getByRole("radio", { name: "+ New supplier" }));
    await user.type(screen.getByLabelText(/Supplier name/i), "Alpine Seeds");
    await user.click(screen.getByRole("radio", { name: "+ New order" }));
    await user.type(screen.getByLabelText(/Order reference/i), "ORD-99");
    // The server's default currency arrives with the first amount (ORDER-002).
    const currency = screen.getByLabelText(/Currency/);
    await waitFor(() => {
      expect(currency).toHaveAttribute("placeholder", "GBP");
    });
    expect(currency).toHaveValue("");
    await user.type(screen.getByLabelText(/Goods total/), "15");
    expect(currency).toHaveValue("GBP");
    await user.click(screen.getByRole("button", { name: "Next" }));

    // Step 3: Details
    await user.click(screen.getByText("More details"));
    const origin = screen.getByRole("combobox", { name: "Origin" });
    expect(origin).toHaveValue("U");
    expect(
      within(origin)
        .getAllByRole("option")
        .map((item) => [item.getAttribute("value"), item.textContent]),
    ).toEqual([
      ["W", "Collected in the wild"],
      ["Z", "Grown from wild material"],
      ["G", "From a garden, nursery or grower"],
      ["U", "Unknown"],
    ]);
    await user.type(screen.getByLabelText(/Label/i), "Packet A");
    await user.click(screen.getByRole("button", { name: "Next" }));

    // Step 4: Review shows live "Will create" summary
    expect(screen.getAllByText("1 new species").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText("1 new supplier (Alpine Seeds)").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("1 new order (ORD-99)").length).toBeGreaterThan(
      0,
    );

    // R2: double-click "Save and record another" sends exactly 1 request and disables both buttons
    const saveAnother = screen.getByRole("button", {
      name: "Save and record another",
    });
    const saveOpen = screen.getByRole("button", { name: "Save and open" });
    const clickPromise = user.dblClick(saveAnother);
    await waitFor(() => {
      expect(acquireCalls).toBe(1);
    });
    expect(saveAnother).toBeDisabled();
    expect(saveOpen).toBeDisabled();
    releaseFirst();
    await clickPromise;

    expect(acquireCalls).toBe(1);
    expect(lastBody).toMatchObject({
      identity: { new: { scientific_name: "Acer palmatum" } },
      supplier: { new: { name: "Alpine Seeds", kind: "seller" } },
      order: {
        new: {
          order_reference: "ORD-99",
          total_price: "15",
          currency: "GBP",
        },
      },
      material: {
        kind: "seed_lot",
        source_kind: "purchased",
        label: "Packet A",
      },
    });

    // Q2: returned to Step 1 with species preselected & focused, link to saved seed lot visible
    const savedLink = await screen.findByRole("link", {
      name: "Acer palmatum",
    });
    expect(savedLink).toHaveAttribute("href", "#/seeds/lot-1");
    const step1Input = screen.getByLabelText(/Species/i);
    expect(step1Input).toHaveValue("Acer palmatum");
    await waitFor(() => {
      expect(step1Input).toHaveFocus();
    });
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("+ Record marks each step's fields and returns to the first one the server refused", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string, init?: RequestInit) => {
        if (init?.method === "POST")
          return Promise.resolve(
            jsonResponse(
              {
                detail: [
                  {
                    loc: ["body", "supplier", "new", "name"],
                    msg: "Value error, Text must be a single line",
                    type: "value_error",
                  },
                  {
                    loc: ["body", "material", "seed_lot", "quantity", "value"],
                    msg: "Input should be greater than 0",
                    type: "greater_than",
                    ctx: { gt: 0 },
                  },
                ],
              },
              422,
            ),
          );
        return Promise.resolve(
          jsonResponse(input.startsWith("/api/v1/orders") ? { items: [] } : []),
        );
      }),
    );
    render(
      <AuthContext.Provider value={auth}>
        <RecordScreen initialFlow="got-seeds" onNavigate={vi.fn()} />
      </AuthContext.Provider>,
    );
    const next = () => user.click(screen.getByRole("button", { name: "Next" }));
    const species = await screen.findByRole("combobox", { name: /Species/ });
    await next();
    await expectInvalidField(
      species,
      "Enter a species name before continuing.",
    );
    await user.type(species, "Acer palmatum");
    await next();
    await user.click(screen.getByRole("radio", { name: "+ New supplier" }));
    await next();
    await expectInvalidField(
      screen.getByLabelText(/Supplier name/),
      "Enter the new supplier's name.",
    );
    await user.type(screen.getByLabelText(/Supplier name/), "Alpine Seeds");
    await next();
    await user.click(screen.getByRole("radio", { name: "Seed count" }));
    await next();
    await expectInvalidField(
      screen.getByLabelText(/^Amount$/),
      "Enter a valid positive number for quantity.",
    );
    await user.type(screen.getByLabelText(/^Amount$/), "12");
    await next();
    await user.click(screen.getByRole("button", { name: "Save and open" }));

    // Back on the source step, with only that step's error.
    await expectInvalidField(
      await screen.findByLabelText(/Supplier name/),
      "Text must be a single line",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/Supplier name/), " Ltd");
    await next();
    await expectInvalidField(
      screen.getByLabelText(/^Amount$/),
      "Enter a value greater than 0.",
    );
  });

  it("deep-link parent picker navigates to existing workflow with parent preselected", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.startsWith("/api/v1/seed-lots")) {
          return Promise.resolve(
            jsonResponse([
              {
                id: "seed-1",
                label: "Basil packet",
                lifecycle: "active",
                botanical_identity: {
                  id: "id-1",
                  display_label: "Ocimum basilicum",
                },
              },
            ]),
          );
        }
        return Promise.resolve(jsonResponse({ items: [], total: 0 }));
      }),
    );

    const onNavigate = vi.fn();
    render(
      <AuthContext.Provider value={auth}>
        <RecordScreen initialFlow="sowed" onNavigate={onNavigate} />
      </AuthContext.Provider>,
    );

    const row = await screen.findByRole("button", { name: /Basil packet/ });
    await user.click(row);
    expect(onNavigate).toHaveBeenCalledWith(
      "#/sowings?action=start&seedLot=seed-1",
    );
  });

  it("finds material by any common name of its identity, ignoring accents", async () => {
    const user = userEvent.setup();
    const oak = {
      id: "id-oak",
      scientific_name: "Quercus robur",
      display_label: "Quercus robur",
      common_name: "English oak",
      common_names: [
        { name: "English oak", language: "en", is_preferred: true },
        { name: "Fàrnia", language: "it", is_preferred: true },
      ],
    } as unknown as BotanicalIdentityResponse;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url.startsWith("/api/v1/plants"))
          return Promise.resolve(
            jsonResponse(
              [
                ["plant-1", "P-001", "id-oak", "Quercus robur"],
                ["plant-2", "P-002", "id-basil", "Ocimum basilicum"],
              ].map(([id, label, identityId, name]) => ({
                id,
                label,
                lifecycle: "active",
                botanical_identity_id: identityId,
                botanical_identity: { id: identityId, display_label: name },
              })),
            ),
          );
        return Promise.resolve(jsonResponse([]));
      }),
    );
    render(
      <AuthContext.Provider value={auth}>
        <RecordIdentities value={new Map([[oak.id, oak]])}>
          <RecordScreen initialFlow="moved" onNavigate={vi.fn()} />
        </RecordIdentities>
      </AuthContext.Provider>,
    );

    expect(await screen.findByText("P-002")).toBeVisible();
    await user.type(screen.getByRole("searchbox"), "farnia");
    expect(screen.getByText("P-001")).toBeVisible();
    expect(screen.queryByText("P-002")).toBeNull();
    // The row says which plant this is by its common name in the active language.
    expect(
      screen.getByText(/Quercus robur · Plant · English oak/),
    ).toBeVisible();
  });

  it("Cuttings LotPage ?action=start-attempt opens StartDialog once and clears action via replaceState (R9)", async () => {
    const lotId = "0190d2a8-0000-7000-8000-000000000099";
    window.history.replaceState(
      null,
      "",
      `#/cuttings/lots/${lotId}?action=start-attempt`,
    );
    const replaceSpy = vi.spyOn(window.history, "replaceState");

    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.includes(`/api/v1/vegetative-lots/${lotId}`)) {
          return Promise.resolve(
            jsonResponse({
              id: lotId,
              label: "Rosemary cuttings",
              material_type: "stem_cutting",
              lifecycle: "active",
              quantity_count: 4,
              quantity_is_approximate: false,
              source_kind: "collection_produced",
              source_detail: null,
              source_plant: null,
              source_plant_group: null,
              botanical_identity: {
                id: "id-1",
                display_label: "Salvia rosmarinus",
                scientific_name: "Salvia rosmarinus",
              },
              location: null,
              location_id: null,
              supplier: null,
              supplier_id: null,
              order: null,
              order_id: null,
              acquisition: null,
              acquisition_id: null,
              acquired_on: null,
              notes: null,
              identification_qualifier: null,
              primary_photo: null,
              photos: [],
              attempts: [],
              created_at: "2026-10-01T00:00:00Z",
              updated_at: "2026-10-01T00:00:00Z",
            }),
          );
        }
        return Promise.resolve(jsonResponse([]));
      }),
    );

    const user = userEvent.setup();
    render(
      <AuthContext.Provider value={auth}>
        <Cuttings route="lots" id={lotId} />
      </AuthContext.Provider>,
    );

    const dialog = await screen.findByRole("dialog", {
      name: /Start rooting attempt/i,
    });
    expect(dialog).toBeVisible();
    expect(replaceSpy).toHaveBeenCalled();
    expect(window.location.hash).not.toContain("action=start-attempt");

    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("dialog", { name: /Start rooting attempt/i }),
    ).toBeNull();
    // Firing popstate (Back) does not reopen the dialog because action was cleared.
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(
      screen.queryByRole("dialog", { name: /Start rooting attempt/i }),
    ).toBeNull();
  });

  it("HelpScreen renders the User guide link at the running release tag", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          jsonResponse({
            version: "0.1.0-beta.14",
            commit: "abc1234",
            built_at: "2026-12-13T00:00:00Z",
            source: "https://github.com/alessandrorossato/florabase",
          }),
        ),
      ),
    );
    render(
      <AuthContext.Provider value={auth}>
        <HelpScreen />
      </AuthContext.Provider>,
    );
    const link = await screen.findByRole("link", { name: /User guide/i });
    await waitFor(() => {
      expect(link).toHaveAttribute(
        "href",
        "https://github.com/alessandrorossato/florabase/blob/v0.1.0-beta.14/docs/user-guide/README.md",
      );
    });
  });

  it("UX-23 CommonNamesField uses explicit Preferred toggle, secondary + Add name, help text under label, no lone star or raw bullet", () => {
    const { container } = render(
      <CommonNamesField
        idPrefix="ux23"
        value={[
          {
            id: "cn-1",
            name: "Sweet basil",
            language: "en",
            is_preferred: true,
          },
        ]}
        onChange={vi.fn()}
      />,
    );
    expect(container.textContent).not.toContain("★");
    expect(container.textContent).not.toContain("☆");
    expect(container.textContent).not.toContain("•");
    const preferred = screen.getByRole("button", {
      name: /Preferred/i,
    });
    expect(preferred).toHaveAttribute("aria-pressed", "true");
    const addBtn = screen.getByRole("button", { name: "+ Add name" });
    expect(addBtn).toHaveClass("button--secondary");
  });

  it("UX-12 legacy harvest/movement/flowering events still display and edit cleanly", async () => {
    const user = userEvent.setup();
    vi.spyOn(eventsApi, "listEvents").mockResolvedValue([
      {
        id: "ev-legacy",
        target: {
          type: "plant",
          id: "p-1",
          label: "Specimen #1",
          lifecycle: "active",
          botanical_identity: { id: "id-1", display_label: "Rosa canina" },
        },
        kind: "flowering",
        occurred_on: { precision: "day", year: 2026, month: 5, day: 12 },
        notes: "First blooms",
        destination_location_id: null,
        destination_location: null,
        recipient: null,
        resulting_plant_id: null,
        resulting_plant: null,
        measurement_corrections: [],
        created_at: "2026-05-12T10:00:00Z",
        updated_at: "2026-05-12T10:00:00Z",
      },
    ]);

    render(
      <AuthContext.Provider value={auth}>
        <EventJournal
          targetKind="plant"
          targetId="p-1"
          targetLabel="Specimen #1"
          locations={[]}
          onTargetRefresh={() => Promise.resolve()}
        />
      </AuthContext.Provider>,
    );

    expect(await screen.findByText("First blooms")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText("Entry type")).toHaveValue("flowering");
  });

  it("R5 catalogue guard: no in-scope string uses 'record' as a noun", () => {
    const readCatalog = (name: string) =>
      JSON.parse(
        readFileSync(
          resolve(__dirname, `../i18n/locales/en/${name}.json`),
          "utf-8",
        ),
      ) as Record<string, string>;

    const shell = readCatalog("shell");
    const collection = readCatalog("collection");
    const bulk = readCatalog("bulk");
    const record = readCatalog("record");

    const inScope: [string, string][] = [
      // Shell / CommandPalette (§1.2 + R5)
      ["shell.commandPalette.records", shell["commandPalette.records"]],
      [
        "shell.commandPalette.searchingRecords",
        shell["commandPalette.searchingRecords"],
      ],
      [
        "shell.commandPalette.recordSearchIsUnavailableRight",
        shell["commandPalette.recordSearchIsUnavailableRight"],
      ],
      [
        "shell.commandPalette.matchingRecords",
        shell["commandPalette.matchingRecords"],
      ],
      [
        "shell.commandPalette.matchingRecordsShowing",
        shell["commandPalette.matchingRecordsShowing"],
      ],
      [
        "shell.commandPalette.noRecordsMatch",
        shell["commandPalette.noRecordsMatch"],
      ],
      [
        "shell.commandPalette.jumpToAnySectionOr",
        shell["commandPalette.jumpToAnySectionOr"],
      ],
      [
        "shell.commandPalette.searchRecordsSectionsAndActions",
        shell["commandPalette.searchRecordsSectionsAndActions"],
      ],
      // Collection / Today (§1.2 + R5)
      [
        "collection.dashboardScreen.activeIndividualRecords",
        collection["dashboardScreen.activeIndividualRecords"],
      ],
      [
        "collection.dashboardScreen.activePropagationRecords",
        collection["dashboardScreen.activePropagationRecords"],
      ],
      [
        "collection.dashboardScreen.collectionWideNotTiedTo",
        collection["dashboardScreen.collectionWideNotTiedTo"],
      ],
      [
        "collection.dashboardSearch.noRecordsMatchThisSearch",
        collection["dashboardSearch.noRecordsMatchThisSearch"],
      ],
      // Bulk (R5)
      ["bulk.bulkCare.records", bulk["bulkCare.records"]],
      ["bulk.bulkCare.selectedRecords", bulk["bulkCare.selectedRecords"]],
      ["bulk.bulkCare.skippedRecords2", bulk["bulkCare.skippedRecords2"]],
      ["bulk.careApi.records", bulk["careApi.records"]],
      // Every string in the new record catalogue
      ...Object.entries(record).map(([k, v]): [string, string] => [
        `record.${k}`,
        v,
      ]),
    ];

    // Noun uses: "records" (plural), "a record", "the record", "new record", "each record", "record search"
    const nounRecordPattern =
      /\b(records|a record|the record|new record|each record|matching record|skipped record|selected record|record search)\b/i;

    for (const [key, value] of inScope) {
      expect(value, `missing in-scope key ${key}`).toBeDefined();
      expect(
        value,
        `in-scope key ${key} must not use "record" as a noun`,
      ).not.toMatch(nounRecordPattern);
    }
  });

  it("cuttings flow filters locations by vegetative_lots scope (Fix 1)", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.includes("/api/v1/botanical-identities"))
          return jsonResponse([]);
        if (url.includes("/api/v1/locations")) {
          return jsonResponse([
            {
              id: "loc-veg",
              name: "Mist bench",
              display_path: "Mist bench",
              kind: "bench",
              usage_scopes: ["vegetative_lots"],
              retired_at: null,
            },
            {
              id: "loc-plant",
              name: "Garden bed",
              display_path: "Garden bed",
              kind: "bed",
              usage_scopes: ["plants"],
              retired_at: null,
            },
            {
              id: "loc-seed",
              name: "Seed fridge",
              display_path: "Seed fridge",
              kind: "storage",
              usage_scopes: ["seed_lots"],
              retired_at: null,
            },
          ]);
        }
        if (url.includes("/api/v1/suppliers")) return jsonResponse([]);
        if (url.includes("/api/v1/orders"))
          return jsonResponse({ items: [], total: 0, offset: 0, limit: 100 });
        return jsonResponse({});
      }),
    );

    render(
      <AuthContext.Provider value={auth}>
        <RecordScreen initialFlow="got-cuttings" />
      </AuthContext.Provider>,
    );

    await user.type(await screen.findByLabelText(/Species/i), "Ficus carica");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));

    const locInput = screen.getByLabelText("Location");
    await user.click(locInput);
    expect(await screen.findByText("Mist bench")).toBeVisible();
    expect(screen.queryByText("Garden bed")).toBeNull();
    expect(screen.queryByText("Seed fridge")).toBeNull();
  });

  it("got-plant flow omits wild origin and links to Field capture (Fix 4)", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.includes("/api/v1/botanical-identities"))
          return jsonResponse([]);
        if (url.includes("/api/v1/locations")) return jsonResponse([]);
        if (url.includes("/api/v1/suppliers")) return jsonResponse([]);
        if (url.includes("/api/v1/orders"))
          return jsonResponse({ items: [], total: 0, offset: 0, limit: 100 });
        return jsonResponse({});
      }),
    );

    render(
      <AuthContext.Provider value={auth}>
        <RecordScreen initialFlow="got-plant" />
      </AuthContext.Provider>,
    );

    await user.type(await screen.findByLabelText(/Species/i), "Olea europaea");
    await user.click(screen.getByRole("button", { name: "Next" }));

    const originSelect = screen.getByLabelText("How did you get it?");
    const options = within(originSelect).getAllByRole("option");
    expect(options.map((o) => o.textContent)).not.toContain(
      "Collected in the wild",
    );
    const wildLink = screen.getByRole("link", {
      name: "I collected in the wild",
    });
    expect(wildLink).toHaveAttribute("href", "#/field-capture");
  });

  describe("AddSpeciesFlow links the World Flora Online name picked", () => {
    const created = {
      id: "id-qsuber",
      display_label: "Quercus suber",
      scientific_name: "Quercus suber",
      updated_at: "2026-12-13T10:00:00Z",
    };
    const source = { checksum: "c".repeat(64) };
    const linkTo = (taxonId: string) => ({
      version: "version-1",
      evidence: { taxon: { source_taxon_id: taxonId } },
    });

    /** Adds Quercus suber; `taxonomy` is what the server says of it once it is saved. */
    async function add(
      taxonomy: () => Response,
      link: () => Response = () => jsonResponse({}),
    ) {
      const sent: unknown[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
          const url =
            typeof input === "string"
              ? input
              : input instanceof URL
                ? input.toString()
                : input.url;
          const call = `${init?.method ?? "GET"} ${url.split("?")[0] ?? ""}`;
          switch (call) {
            case "GET /api/v1/botanical-identities":
              return Promise.resolve(jsonResponse([]));
            case "GET /api/v1/explore/taxonomy/candidates":
              return Promise.resolve(
                jsonResponse([
                  {
                    taxon: {
                      source_taxon_id: "wfo-0000000001",
                      scientific_name: "Quercus suber",
                      authorship: "L.",
                      taxonomic_status: "Accepted",
                      rank: "species",
                    },
                    classification: [
                      { rank: "family", scientific_name: "Fagaceae" },
                    ],
                    accepted: null,
                  },
                ]),
              );
            case "POST /api/v1/botanical-identities":
              return Promise.resolve(jsonResponse(created, 201));
            case "GET /api/v1/botanical-identities/id-qsuber/taxonomy":
              return Promise.resolve(taxonomy());
            case "PUT /api/v1/botanical-identities/id-qsuber/taxonomy/link":
              sent.push(
                JSON.parse(typeof init?.body === "string" ? init.body : "{}"),
              );
              return Promise.resolve(link());
            default:
              return Promise.resolve(
                jsonResponse({ detail: `Not an address: ${call}` }, 404),
              );
          }
        }),
      );
      const user = userEvent.setup();
      render(
        <AuthContext.Provider value={auth}>
          <RecordScreen initialFlow="add-species" />
        </AuthContext.Provider>,
      );
      const input = await screen.findByRole("combobox", { name: /Species/i });
      await user.click(screen.getByRole("button", { name: "Save species" }));
      await expectInvalidField(
        input,
        "Enter a species name before continuing.",
      );
      await user.type(input, "Quercus");
      await user.click(
        await screen.findByRole("option", { name: /Quercus suber/i }),
      );
      await user.click(screen.getByRole("button", { name: "Save species" }));
      const status = await screen.findByText(/Saved species/);
      expect(
        within(status).getByRole("link", { name: "Quercus suber" }),
      ).toHaveAttribute("href", "#/identities/id-qsuber");
      return { status, sent };
    }

    it.each([
      ["nothing", null, null],
      ["another name", linkTo("wfo-0000000002"), "version-1"],
    ])(
      "when the server linked %s by itself",
      async (_, link, expectedVersion) => {
        const { status, sent } = await add(() =>
          jsonResponse({ source_available: true, source, link, related: [] }),
        );
        expect(status).toHaveClass("notice--success");
        expect(sent).toEqual([
          {
            source_taxon_id: "wfo-0000000001",
            checksum: source.checksum,
            expected_version: expectedVersion,
            identity_updated_at: created.updated_at,
          },
        ]);
      },
    );

    it("sends nothing when the server already linked that name", async () => {
      const { status, sent } = await add(() =>
        jsonResponse({
          source_available: true,
          source,
          link: linkTo("wfo-0000000001"),
          related: [],
        }),
      );
      expect(status).toHaveClass("notice--success");
      expect(sent).toEqual([]);
    });

    it.each([
      ["WFO is not available", { source: null }, 200],
      ["the link is refused", { source }, 409],
    ])("keeps the species and warns when %s", async (_, answer, linkStatus) => {
      const { status } = await add(
        () =>
          jsonResponse({
            source_available: answer.source !== null,
            link: null,
            related: [],
            ...answer,
          }),
        () => jsonResponse({ detail: "Changed" }, linkStatus),
      );
      expect(status).toHaveClass("notice--warning");
      expect(status).toHaveTextContent(/World Flora Online link could not/i);
    });
  });
});
