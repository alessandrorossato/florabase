import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { StrictMode } from "react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthContext } from "../../auth/context";
import type {
  BulkEnrichmentRunResponse,
  EnrichmentIdentityRow,
  EnrichmentReviewItem,
  SourceSetting,
} from "../../enrichment-sources/api";
import { acquireTestAuth } from "../../test/auth";
import { createMediaQueryList } from "../../test/mediaQuery";
import { Enrichment } from "./Enrichment";

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
}

const DEFAULT_SOURCES: SourceSetting[] = [
  {
    key: "wfo",
    kind: "local",
    fills: ["taxonomy"],
    enabled: true,
    availability: "ready",
  },
  {
    key: "wcvp",
    kind: "local",
    fills: ["native_range", "profile"],
    enabled: true,
    availability: "ready",
  },
  {
    key: "commons",
    kind: "online",
    fills: ["photo"],
    enabled: true,
    availability: "online_disabled",
  },
];

function makeRow(
  id: string,
  name: string,
  sources: EnrichmentIdentityRow["sources"],
): EnrichmentIdentityRow {
  return {
    id,
    display_label: name,
    scientific_name: name,
    created_at: "2026-12-10T10:00:00Z",
    last_checked_at: "2026-12-13T10:00:00Z",
    sources,
  };
}

async function renderEnrichment(options?: {
  owner?: boolean;
  demoReadOnly?: boolean;
  hash?: string;
}) {
  window.history.replaceState(null, "", options?.hash ?? "#/enrichment");
  const acquired = await acquireTestAuth({
    session: {
      display_name: "Owner",
      canonical_origin: "https://flora.example",
      owner: options?.owner ?? true,
      demo_readonly: options?.demoReadOnly ?? false,
      online_enrichment_prompt_needed: false,
    },
    csrfToken: "csrf-test-token",
  });
  return render(
    <StrictMode>
      <AuthContext.Provider
        value={{ ...acquired.auth, sessionExpired: vi.fn() }}
      >
        <Enrichment />
      </AuthContext.Provider>
    </StrictMode>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "#/");
});

describe("Enrichment page", () => {
  it.each([
    [true, "?tab=edit&part=native-range"],
    [false, "?tab=native-range"],
  ])(
    "shows an incomplete native range on a linked source (owner: %s)",
    async (owner, query) => {
      const id = "01960000-0000-7000-8000-000000000001";
      const cell = {
        status: "linked" as const,
        excluded: false,
        pending: false,
        reason_code: null,
        reason: null,
        checked_at: "2026-12-13T10:00:00Z",
      };
      const row = makeRow(id, "Viola tricolor", {
        wfo: cell,
        wcvp: {
          ...cell,
          reason_code: "native_range_unplaced",
          reason: "Ukraine",
        },
      });
      vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
        const url = urlOf(input);
        if (url.startsWith("/api/v1/enrichment/identities"))
          return Promise.resolve(jsonResponse([row]));
        if (url === "/api/v1/enrichment-sources")
          return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
        return Promise.resolve(jsonResponse([]));
      });
      await renderEnrichment({ owner });
      await userEvent.setup().click(
        await screen.findByRole("button", {
          name: /WCVP.*: Linked, incomplete/,
        }),
      );
      const popover = await screen.findByRole("dialog");
      expect(popover).toHaveTextContent("Ukraine");
      expect(
        within(popover).getByRole("link", { name: "Review native range" }),
      ).toHaveAttribute("href", `#/identities/${id}${query}`);
    },
  );

  it("renders one column per registered source with icon+text status chips and links", async () => {
    const sources: SourceSetting[] = [
      ...DEFAULT_SOURCES,
      {
        key: "custom_herbarium",
        kind: "online",
        fills: ["profile"],
        enabled: true,
        availability: "ready",
      },
    ];
    const row = makeRow(
      "01960000-0000-7000-8000-000000000001",
      "Acer palmatum",
      {
        wfo: {
          status: "linked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: "2026-12-13T10:00:00Z",
        },
        wcvp: {
          status: "needs_review",
          excluded: false,
          pending: false,
          reason_code: "homonym_ambiguity",
          reason: "Multiple homonyms match.",
          checked_at: "2026-12-13T10:00:00Z",
        },
        commons: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
        custom_herbarium: {
          status: "failed",
          excluded: false,
          pending: false,
          reason_code: "source_failed",
          reason: null,
          checked_at: "2026-12-13T10:00:00Z",
        },
      },
    );

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(sources));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "1" }));
      }
      if (url.includes("/api/v1/enrichment/identities")) {
        return Promise.resolve(
          jsonResponse([row], 200, { "X-Total-Count": "1" }),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    await renderEnrichment();

    const table = await screen.findByRole("table");
    const headers = within(table).getAllByRole("columnheader");
    expect(headers.map((h) => h.textContent)).toEqual([
      "",
      "Botanical identity",
      "World Flora Online (WFO)",
      "Kew WCVP",
      "Wikimedia Commons",
      "Source custom_herbarium",
    ]);

    const link = within(table).getByRole("link", { name: "Acer palmatum" });
    expect(link).toHaveAttribute(
      "href",
      "#/identities/01960000-0000-7000-8000-000000000001?tab=reference",
    );

    expect(within(table).getByText("Linked")).toBeInTheDocument();
    expect(within(table).getByText("To review")).toBeInTheDocument();
    expect(within(table).getByText("Never checked")).toBeInTheDocument();
    expect(within(table).getByText("Could not run")).toBeInTheDocument();
    // Every chip includes an icon alongside text (never colour alone)
    const chips = table.querySelectorAll(".enrichment-chip");
    expect(chips).toHaveLength(4);
    for (const chip of chips) {
      expect(chip.querySelector("svg")).not.toBeNull();
    }
  });

  it("round-trips source, status, search and sort filters through the URL hash", async () => {
    const user = userEvent.setup();
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      requestedUrls.push(url);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
    });

    await renderEnrichment({
      hash: "#/enrichment?source=wfo&status=never_checked&q=Acer&sort=last_checked",
    });

    await waitFor(() => {
      expect(
        requestedUrls.some(
          (url) =>
            url.includes("/api/v1/enrichment/identities") &&
            url.includes("source=wfo") &&
            url.includes("status=never_checked") &&
            url.includes("q=Acer") &&
            url.includes("sort=last_checked"),
        ),
      ).toBe(true);
    });

    expect(screen.getByRole("searchbox")).toHaveValue("Acer");
    expect(screen.getByLabelText("Sort by")).toHaveValue("last_checked");

    // Change sort and verify URL hash updates
    await user.selectOptions(screen.getByLabelText("Sort by"), "name_desc");
    expect(window.location.hash).toContain("sort=name_desc");
    expect(window.location.hash).toContain("source=wfo");
    expect(window.location.hash).toContain("status=never_checked");
    expect(window.location.hash).toContain("q=Acer");

    // Clear filters via empty state button and verify URL hash clears
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(window.location.hash).toBe("#/enrichment?sort=name_desc");
  });

  it("runs chunked batches of 100, shows progress, supports cancel between chunks, and shows summary", async () => {
    const user = userEvent.setup();
    const allIds = Array.from(
      { length: 250 },
      (_, idx) =>
        `01960000-0000-7000-8000-${String(idx + 1).padStart(12, "0")}`,
    );
    const firstRow = makeRow(allIds[0], "Acer palmatum", {
      wfo: {
        status: "never_checked",
        excluded: false,
        pending: false,
        reason_code: null,
        reason: null,
        checked_at: null,
      },
      wcvp: {
        status: "never_checked",
        excluded: false,
        pending: false,
        reason_code: null,
        reason: null,
        checked_at: null,
      },
      commons: {
        status: "never_checked",
        excluded: false,
        pending: false,
        reason_code: null,
        reason: null,
        checked_at: null,
      },
    });

    let resolveChunk1: ((value: Response) => void) | undefined;
    const chunkSizes: number[] = [];
    let reloadCount = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      if (url.includes("/api/v1/enrichment/identities")) {
        if (url.includes("limit=200")) {
          if (url.includes("cursor=page2")) {
            return Promise.resolve(
              jsonResponse(
                allIds.slice(200).map((id) => makeRow(id, `Sp ${id}`, {})),
                200,
                { "X-Total-Count": "250" },
              ),
            );
          }
          return Promise.resolve(
            jsonResponse(
              allIds.slice(0, 200).map((id) => makeRow(id, `Sp ${id}`, {})),
              200,
              { "X-Next-Cursor": "page2", "X-Total-Count": "250" },
            ),
          );
        }
        reloadCount += 1;
        return Promise.resolve(
          jsonResponse([firstRow], 200, { "X-Total-Count": "250" }),
        );
      }
      if (url.includes("/api/v1/enrichment/run")) {
        const parsed = JSON.parse(
          typeof init?.body === "string" ? init.body : "{}",
        ) as {
          identity_ids: string[];
        };
        chunkSizes.push(parsed.identity_ids.length);
        const body: BulkEnrichmentRunResponse = {
          requested: parsed.identity_ids.length,
          linked: 90,
          needs_review: 5,
          not_found: 3,
          unavailable: 0,
          failed: 1,
          skipped: 1,
          online_scheduled: 0,
          results: [],
        };
        if (chunkSizes.length === 1) {
          return new Promise<Response>((resolve) => {
            resolveChunk1 = resolve;
          }).then(() => jsonResponse(body));
        }
        return Promise.resolve(jsonResponse(body));
      }
      return Promise.resolve(jsonResponse({}));
    });

    await renderEnrichment();

    const runAllButton = await screen.findByRole("button", {
      name: "Run on all 250 matching",
    });
    await user.click(runAllButton);

    // ConfirmDialog shows count before running
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("250");
    await user.click(
      within(dialog).getByRole("button", { name: "Run on 250 species" }),
    );

    // Wait for first chunk (100 ids) to be in flight, then click Cancel
    await waitFor(() => {
      expect(chunkSizes).toEqual([100]);
    });
    expect(
      screen.getByText("Running enrichment: 0 / 250 completed"),
    ).toBeInTheDocument();

    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    await user.click(cancelBtn);
    expect(
      screen.getByRole("button", { name: "Stopping after current batch…" }),
    ).toBeDisabled();

    // Resolve chunk 1; loop must stop before chunk 2!
    resolveChunk1?.(jsonResponse({}));

    await waitFor(() => {
      expect(
        screen.getByText("Enrichment run stopped early (100 / 250)"),
      ).toBeInTheDocument();
    });
    expect(chunkSizes).toEqual([100]);
    expect(screen.getByText("Linked: 90")).toBeInTheDocument();
    expect(screen.getByText("To review: 5")).toBeInTheDocument();
    expect(screen.getByText("Not found: 3")).toBeInTheDocument();
    expect(screen.getByText("Failed: 1")).toBeInTheDocument();
    expect(screen.getByText("Skipped: 1")).toBeInTheDocument();
    // Table reloaded after completion
    await waitFor(() => {
      expect(reloadCount).toBeGreaterThanOrEqual(2);
    });
  });

  it("shows empty, error with retry, disabled-sources explanation, and read-only states", async () => {
    const user = userEvent.setup();

    // 1. Error state with Retry -> recovers to empty state with disabled sources notice
    let failIdentities = true;
    const allDisabled: SourceSetting[] = DEFAULT_SOURCES.map((s) => ({
      ...s,
      enabled: false,
    }));

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(allDisabled));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      if (url.includes("/api/v1/enrichment/identities")) {
        if (failIdentities) {
          return Promise.resolve(jsonResponse({ detail: "err" }, 500));
        }
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      return Promise.resolve(jsonResponse({}));
    });

    await renderEnrichment({ hash: "#/enrichment?status=never_checked" });
    expect(
      await screen.findByText(
        "Florabase could not load the enrichment status.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No enrichment source is active/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Run active sources" }),
    ).toBeDisabled();

    failIdentities = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText("No unchecked species match this filter."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/All species are up to date/i),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Quick add or CSV import start as never checked/i),
    ).toBeInTheDocument();

    // Clearing the never_checked filter when no identities exist shows the plain empty state
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(
      await screen.findByText("No botanical identities yet."),
    ).toBeInTheDocument();

    // Active search with no matches shows the filtered empty state
    await user.type(screen.getByRole("searchbox"), "ZZZ");
    expect(
      await screen.findByText("No species match these filters."),
    ).toBeInTheDocument();

    // 2. Read-only (non-owner) hides checkboxes and bulk run actions
    cleanup();
    const row = makeRow(
      "01960000-0000-7000-8000-000000000002",
      "Betula pendula",
      {
        wfo: {
          status: "linked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: "2026-12-13T10:00:00Z",
        },
      },
    );
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      return Promise.resolve(
        jsonResponse([row], 200, { "X-Total-Count": "1" }),
      );
    });

    await renderEnrichment({ owner: false });
    expect(
      await screen.findByText(/Read-only access: only the collection owner/i),
    ).toBeInTheDocument();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(
      screen.queryByRole("button", { name: /Run active sources/i }),
    ).not.toBeInTheDocument();
  });

  it("renders the To review tab with WFO links and Commons photo suggestion actions", async () => {
    const user = userEvent.setup();
    const wfoItem: EnrichmentReviewItem = {
      id: "01960000-0000-7000-8000-000000000101",
      identity_id: "01960000-0000-7000-8000-000000000011",
      display_label: "Acer ambiguum",
      scientific_name: "Acer ambiguum",
      source_key: "wfo",
      reason_code: "homonym_ambiguity",
      reason: "Two accepted WFO entries share this name.",
      checked_at: "2026-12-13T10:00:00Z",
      photo_suggestion: null,
    };
    const commonsItem: EnrichmentReviewItem = {
      id: "01960000-0000-7000-8000-000000000102",
      identity_id: "01960000-0000-7000-8000-000000000012",
      display_label: "Acer palmatum",
      scientific_name: "Acer palmatum",
      source_key: "commons",
      reason_code: "photo_suggestion",
      reason: "Wikimedia Commons photo waiting for approval.",
      checked_at: "2026-12-13T10:05:00Z",
      photo_suggestion: {
        file_title: "File:Acer palmatum.jpg",
        image_url: "https://upload.wikimedia.org/acer.jpg",
        file_page_url:
          "https://commons.wikimedia.org/wiki/File:Acer_palmatum.jpg",
        thumbnail_url: "https://upload.wikimedia.org/thumb/acer.jpg",
        author: "Alice Botanist",
        licence_label: "CC BY-SA 4.0",
        licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
        attribution: "Alice Botanist (CC BY-SA 4.0)",
      },
    };

    const calls: string[] = [];
    let accepted = false;

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = urlOf(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/commons/accept")) {
        accepted = true;
        return Promise.resolve(
          jsonResponse({
            identity_id: commonsItem.identity_id,
            species_level: false,
            online_pending: false,
            sources: [
              {
                key: "commons",
                kind: "online",
                fills: ["photo"],
                enabled: true,
                availability: "ready",
                excluded: false,
                pending: false,
                status: "linked",
                reason_code: "photo_added",
                reason: null,
                checked_at: "2026-12-13T10:10:00Z",
                photo_suggestion: null,
                media_asset_id: "01960000-0000-7000-8000-000000000999",
              },
            ],
          }),
        );
      }
      if (
        url.includes("/api/v1/media-assets/") &&
        url.includes("/save-local")
      ) {
        return Promise.resolve(jsonResponse({}));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        const items = accepted ? [wfoItem] : [wfoItem, commonsItem];
        return Promise.resolve(
          jsonResponse(items, 200, { "X-Total-Count": String(items.length) }),
        );
      }
      return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
    });

    await renderEnrichment({ hash: "#/enrichment?tab=review" });

    expect(
      await screen.findByText("Two accepted WFO entries share this name."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Review in Taxonomy → Needs review" }),
    ).toHaveAttribute(
      "href",
      "#/taxonomy?panel=unresolved&identity=01960000-0000-7000-8000-000000000011",
    );

    const thumb = screen.getByRole("img", {
      name: /Suggested photo from Wikimedia Commons: File:Acer palmatum\.jpg/i,
    });
    expect(thumb).toHaveAttribute(
      "src",
      "https://upload.wikimedia.org/thumb/acer.jpg",
    );
    expect(screen.getByText("Author: Alice Botanist")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add as photo" }));
    expect(
      await screen.findByText("Photo added as cover image."),
    ).toBeInTheDocument();
    expect(
      calls.some((entry) =>
        entry.includes(
          "POST /api/v1/botanical-identities/01960000-0000-7000-8000-000000000012/enrichment-sources/commons/accept",
        ),
      ),
    ).toBe(true);
  });

  it("supports row selection, select-all on page, and partial batch failure reporting", async () => {
    const user = userEvent.setup();
    const row1 = makeRow(
      "01960000-0000-7000-8000-000000000201",
      "Acer rubrum",
      {
        wfo: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
      },
    );
    const row2 = makeRow(
      "01960000-0000-7000-8000-000000000202",
      "Betula nigra",
      {
        wfo: {
          status: "never_checked",
          excluded: true,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
      },
    );

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      if (url.includes("/api/v1/enrichment/run")) {
        return Promise.resolve(jsonResponse({ detail: "boom" }, 500));
      }
      return Promise.resolve(
        jsonResponse([row1, row2], 200, { "X-Total-Count": "2" }),
      );
    });

    await renderEnrichment();
    await screen.findByRole("table");

    await user.click(screen.getByLabelText("Select all on this page"));
    const runBtn = screen.getByRole("button", {
      name: "Run active sources (2)",
    });
    expect(runBtn).toBeEnabled();
    await user.click(runBtn);

    expect(
      await screen.findByText("Enrichment run finished with partial failures"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/1 batch request failed while running/i),
    ).toBeInTheDocument();
  });

  it("renders phone cards instead of a table at phone width", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query: string) =>
      createMediaQueryList(query, query === "(max-width: 48rem)"),
    );
    const row = makeRow("01960000-0000-7000-8000-000000000301", "Acer rubrum", {
      wfo: {
        status: "linked",
        excluded: false,
        pending: false,
        reason_code: null,
        reason: null,
        checked_at: "2026-12-13T10:00:00Z",
      },
    });
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      return Promise.resolve(
        jsonResponse([row], 200, { "X-Total-Count": "1" }),
      );
    });

    await renderEnrichment();
    const list = await screen.findByRole("list", {
      name: "Botanical identities enrichment status",
    });
    expect(
      within(list).getByRole("link", { name: "Acer rubrum" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("supports keyboard arrow navigation on tabs and aborts preparing phase on Cancel", async () => {
    const user = userEvent.setup();
    const row = makeRow("01960000-0000-7000-8000-000000000401", "Acer rubrum", {
      wfo: {
        status: "never_checked",
        excluded: false,
        pending: false,
        reason_code: null,
        reason: null,
        checked_at: null,
      },
    });
    let prepareAborted = false;

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      if (
        url.includes("/api/v1/enrichment/identities") &&
        url.includes("limit=200")
      ) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            prepareAborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return Promise.resolve(
        jsonResponse([row], 200, { "X-Total-Count": "1" }),
      );
    });

    await renderEnrichment();
    await screen.findByRole("table");

    // Cancel during preparing phase aborts the id-collection request immediately
    await user.click(screen.getByRole("button", { name: "Run on 1 matching" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Run on 1 species" }),
    );
    expect(
      await screen.findByText("Collecting matching species…"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(prepareAborted).toBe(true);
    });
    expect(
      screen.queryByText("Collecting matching species…"),
    ).not.toBeInTheDocument();

    // Keyboard ArrowRight switches tabs with roving tabindex
    const overviewTab = screen.getByRole("tab", { name: "Overview" });
    const reviewTab = screen.getByRole("tab", { name: "To review" });
    expect(overviewTab).toHaveAttribute("tabindex", "0");
    expect(reviewTab).toHaveAttribute("tabindex", "-1");
    overviewTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(reviewTab).toHaveAttribute("aria-selected", "true");
    expect(reviewTab).toHaveAttribute("tabindex", "0");
    expect(overviewTab).toHaveAttribute("tabindex", "-1");
    expect(window.location.hash).toBe("#/enrichment?tab=review");
  });

  it("opens an accessible popover on non-linked cells with translated reason and Retry now action", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const row = makeRow(
      "01960000-0000-7000-8000-000000000099",
      "Abelmoschus esculentus",
      {
        wfo: {
          status: "linked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: "2026-12-20T09:00:00Z",
        },
        wcvp: {
          status: "unavailable",
          excluded: false,
          pending: false,
          reason_code: "preparing",
          reason: null,
          checked_at: "2026-12-20T09:00:00Z",
        },
        gbif: {
          status: "not_found",
          excluded: false,
          pending: false,
          reason_code: "no_match_found",
          reason: null,
          checked_at: "2026-12-20T09:00:00Z",
        },
        wikidata: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
        wikipedia: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
        commons: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
      },
    );

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = urlOf(input);
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push(`${method} ${url}`);
      if (url.includes("/enrichment-sources/wcvp/retry")) {
        return Promise.resolve(
          jsonResponse({
            identity_id: row.id,
            species_level: false,
            online_pending: false,
            sources: [],
          }),
        );
      }
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      return Promise.resolve(
        jsonResponse([row], 200, { "X-Total-Count": "1" }),
      );
    });

    await renderEnrichment();
    const table = await screen.findByRole("table");
    const unavailableBtn = within(table).getByRole("button", {
      name: /Kew WCVP: Not available/,
    });
    await user.click(unavailableBtn);

    const dialog = await screen.findByRole("dialog", {
      name: "Kew WCVP: Not available",
    });
    expect(
      within(dialog).getByText(
        "The local reference dataset is still being prepared.",
      ),
    ).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Retry now" }));
    await waitFor(() => {
      expect(calls).toContain(
        `POST /api/v1/botanical-identities/${row.id}/enrichment-sources/wcvp/retry`,
      );
    });
  });

  it("moves keyboard focus into the popover on Enter, reaches action via Tab, and restores focus on Escape", async () => {
    const user = userEvent.setup();
    const row = makeRow(
      "01960000-0000-7000-8000-000000000101",
      "Abelmoschus esculentus",
      {
        wfo: {
          status: "linked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: "2026-12-20T09:00:00Z",
        },
        wcvp: {
          status: "unavailable",
          excluded: false,
          pending: false,
          reason_code: "preparing",
          reason: null,
          checked_at: "2026-12-20T09:00:00Z",
        },
        gbif: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
        wikidata: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
        wikipedia: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
        commons: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
      },
    );

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      return Promise.resolve(
        jsonResponse([row], 200, { "X-Total-Count": "1" }),
      );
    });

    await renderEnrichment();
    const table = await screen.findByRole("table");
    const chip = within(table).getByRole("button", {
      name: /Kew WCVP: Not available/,
    });
    chip.focus();
    await user.keyboard("{Enter}");

    const dialog = await screen.findByRole("dialog", {
      name: "Kew WCVP: Not available",
    });
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Tab moves through close button to the Retry now action button inside the dialog
    const retryBtn = within(dialog).getByRole("button", { name: "Retry now" });
    await user.tab();
    if (document.activeElement !== retryBtn) {
      await user.tab();
    }
    expect(document.activeElement).toBe(retryBtn);

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Kew WCVP: Not available" }),
      ).not.toBeInTheDocument();
    });
    expect(document.activeElement).toBe(chip);
  });

  it("focuses the popover surface only after position is computed (not while visibility is hidden)", async () => {
    const user = userEvent.setup();
    const row = makeRow(
      "01960000-0000-7000-8000-000000000102",
      "Abelmoschus esculentus",
      {
        wfo: {
          status: "linked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: "2026-12-20T09:00:00Z",
        },
        wcvp: {
          status: "unavailable",
          excluded: false,
          pending: false,
          reason_code: "preparing",
          reason: null,
          checked_at: "2026-12-20T09:00:00Z",
        },
        gbif: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
        wikidata: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
        wikipedia: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
        commons: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
      },
    );

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      return Promise.resolve(
        jsonResponse([row], 200, { "X-Total-Count": "1" }),
      );
    });

    const focusObservations: {
      visibility: string;
      left: string;
      top: string;
    }[] = [];
    const originalFocus = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "focus",
    )?.value as ((options?: FocusOptions) => void) | undefined;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (
      this: HTMLElement,
      options?: FocusOptions,
    ) {
      if (this.getAttribute("role") === "dialog") {
        focusObservations.push({
          visibility: this.style.visibility,
          left: this.style.left,
          top: this.style.top,
        });
      }
      originalFocus?.call(this, options);
    });

    await renderEnrichment();
    const table = await screen.findByRole("table");
    const chip = within(table).getByRole("button", {
      name: /Kew WCVP: Not available/,
    });
    await user.click(chip);

    await screen.findByRole("dialog", { name: "Kew WCVP: Not available" });
    expect(focusObservations.length).toBeGreaterThanOrEqual(1);
    for (const obs of focusObservations) {
      expect(obs.visibility).not.toBe("hidden");
      expect(obs.left).not.toBe("");
      expect(obs.top).not.toBe("");
    }
  });

  it("never claims all species are up to date when the review queue is empty with no active sources", async () => {
    const inactiveSources: SourceSetting[] = [
      {
        key: "wfo",
        kind: "local",
        fills: ["taxonomy"],
        enabled: false,
        availability: "dataset_missing",
      },
      {
        key: "wcvp",
        kind: "local",
        fills: ["native_range", "profile"],
        enabled: false,
        availability: "dataset_missing",
      },
      {
        key: "commons",
        kind: "online",
        fills: ["photo"],
        enabled: false,
        availability: "online_disabled",
      },
    ];
    const row = makeRow(
      "01960000-0000-7000-8000-000000000010",
      "Acer palmatum",
      {
        wfo: {
          status: "never_checked",
          excluded: false,
          pending: false,
          reason_code: null,
          reason: null,
          checked_at: null,
        },
      },
    );

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(inactiveSources));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
      }
      return Promise.resolve(
        jsonResponse([row], 200, { "X-Total-Count": "1" }),
      );
    });

    await renderEnrichment({ hash: "#/enrichment?tab=review" });

    expect(
      await screen.findByText("No decisions waiting."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/All species are up to date/i),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByText(/No sources are active\./),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open Data sources" }),
    ).toHaveAttribute("href", "#/data-sources");

    // Read-only visitor sees inactive explanation without owner setup link
    cleanup();
    await renderEnrichment({
      owner: false,
      demoReadOnly: true,
      hash: "#/enrichment?tab=review",
    });
    expect(
      await screen.findByText("No decisions waiting."),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/No sources are active\./),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Open Data sources" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    {
      name: "all unavailable",
      sources: [
        { ...DEFAULT_SOURCES[0], availability: "dataset_missing" as const },
        { ...DEFAULT_SOURCES[1], availability: "preparing" as const },
        DEFAULT_SOURCES[2],
      ],
      hints: [
        "Dataset not loaded",
        "Dataset is being prepared",
        "Online sources are off",
      ],
    },
    {
      name: "partially available",
      sources: DEFAULT_SOURCES,
      hints: ["Online sources are off"],
    },
    {
      name: "failed source status",
      sources: null,
      hints: ["Could not load source status."],
    },
    { name: "all ready", sources: DEFAULT_SOURCES.slice(0, 2), hints: [] },
  ])("keeps a clear queue neutral with $name", async ({ sources, hints }) => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
      Promise.resolve(
        urlOf(input).includes("/api/v1/enrichment-sources")
          ? jsonResponse(sources, sources ? 200 : 500)
          : jsonResponse([], 200, { "X-Total-Count": "0" }),
      ),
    );
    await renderEnrichment({ hash: "#/enrichment?tab=review" });
    expect(await screen.findByText("No decisions waiting.")).toBeVisible();
    for (const hint of hints)
      expect(await screen.findByText(new RegExp(hint))).toBeVisible();
    expect(
      screen.queryByText(/No sources are active|All species are up to date/),
    ).toBeNull();
    if (hints.length)
      expect(
        screen.getByRole("link", { name: "Open Data sources" }),
      ).toHaveAttribute("href", "#/data-sources");
  });

  it.each([
    {
      name: "no identities",
      status: null,
      excluded: false,
      expected: "No botanical identities yet.",
    },
    {
      name: "all excluded",
      status: "never_checked",
      excluded: true,
      expected: "Excluded",
    },
    {
      name: "never checked",
      status: "never_checked",
      excluded: false,
      expected: "Never checked",
    },
    {
      name: "fully checked",
      status: "linked",
      excluded: false,
      expected: "Linked",
    },
    {
      name: "unavailable",
      status: "unavailable",
      excluded: false,
      expected: "Not available",
    },
    {
      name: "failed",
      status: "failed",
      excluded: false,
      expected: "Could not run",
    },
  ] as const)(
    "keeps $name in Overview and the empty decision queue neutral",
    async ({ status, excluded, expected }) => {
      const rows = status
        ? [
            makeRow("01960000-0000-7000-8000-000000000011", "Quercus robur", {
              wfo: {
                status,
                excluded,
                pending: false,
                reason_code: null,
                reason: null,
                checked_at:
                  status === "never_checked" ? null : "2026-12-13T10:00:00Z",
              },
            }),
          ]
        : [];
      vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
        const url = urlOf(input);
        if (url.includes("/enrichment-sources"))
          return Promise.resolve(jsonResponse([DEFAULT_SOURCES[0]]));
        if (url.includes("/enrichment/review"))
          return Promise.resolve(
            jsonResponse([], 200, { "X-Total-Count": "0" }),
          );
        return Promise.resolve(
          jsonResponse(rows, 200, { "X-Total-Count": String(rows.length) }),
        );
      });
      await renderEnrichment();
      expect(await screen.findByText(expected)).toBeVisible();
      await userEvent.click(screen.getByRole("tab", { name: "To review" }));
      expect(await screen.findByText("No decisions waiting.")).toBeVisible();
      expect(screen.queryByText(/All species are up to date/)).toBeNull();
    },
  );

  it("shows a stale link as pending with its reason in Overview", async () => {
    const row = makeRow(
      "01960000-0000-7000-8000-000000000011",
      "Quercus robur",
      {
        wcvp: {
          status: "needs_review",
          reason_code: "identity_name_changed",
          reason: null,
          excluded: false,
          pending: false,
          checked_at: "2026-12-13T10:00:00Z",
        },
      },
    );
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.includes("/enrichment-sources"))
        return Promise.resolve(jsonResponse([DEFAULT_SOURCES[1]]));
      if (url.includes("/enrichment/review"))
        return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "1" }));
      return Promise.resolve(
        jsonResponse([row], 200, { "X-Total-Count": "1" }),
      );
    });
    await renderEnrichment();
    const chip = await screen.findByRole("button", {
      name: /Kew WCVP: To review/,
    });
    await userEvent.click(chip);
    expect(await screen.findByRole("dialog")).toHaveTextContent(
      /name changed/i,
    );
    expect(
      within(screen.getByRole("tab", { name: "To review" })).getByText("1"),
    ).toBeVisible();
  });

  it("offers Clear filters on a filtered empty review queue, restores pending work, and preserves filters on navigation", async () => {
    const user = userEvent.setup();
    const pendingItem: EnrichmentReviewItem = {
      id: "01960000-0000-7000-8000-000000000020",
      identity_id: "01960000-0000-7000-8000-000000000021",
      display_label: "Fagus sylvatica",
      scientific_name: "Fagus sylvatica",
      source_key: "wfo",
      reason_code: "ambiguous_match",
      reason: "Multiple candidate names matched.",
      checked_at: "2026-12-20T10:00:00Z",
      photo_suggestion: null,
    };

    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.includes("/api/v1/enrichment-sources")) {
        return Promise.resolve(jsonResponse(DEFAULT_SOURCES));
      }
      if (url.includes("/api/v1/enrichment/review")) {
        if (url.includes("source=wcvp")) {
          return Promise.resolve(
            jsonResponse([], 200, { "X-Total-Count": "0" }),
          );
        }
        return Promise.resolve(
          jsonResponse([pendingItem], 200, { "X-Total-Count": "1" }),
        );
      }
      return Promise.resolve(jsonResponse([], 200, { "X-Total-Count": "0" }));
    });

    await renderEnrichment({ hash: "#/enrichment?tab=review&source=wcvp" });

    expect(
      await screen.findByText("No decisions match these filters."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/All species are up to date/i),
    ).not.toBeInTheDocument();

    // Pending badge count remains accurate while filtered
    const reviewTab = screen.getByRole("tab", { name: "To review" });
    expect(within(reviewTab).getByText("1")).toBeInTheDocument();

    const state = { returnFocus: "review" };
    window.history.replaceState(state, "", window.location.hash);
    const replace = vi.spyOn(window.history, "replaceState");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(replace).toHaveBeenCalledTimes(1);
    expect(window.history.state).toEqual(state);

    expect(await screen.findByText("Fagus sylvatica")).toBeInTheDocument();
    // The button is gone, so keyboard users continue from the open tab.
    expect(reviewTab).toHaveFocus();
    expect(
      screen.getByRole("link", { name: "Open Sources panel" }),
    ).toHaveAttribute(
      "href",
      "#/identities/01960000-0000-7000-8000-000000000021?tab=reference",
    );
    expect(window.location.hash).toBe("#/enrichment?tab=review");

    // Returning via Back/hashchange restores filtered review state
    window.history.replaceState(
      null,
      "",
      "#/enrichment?tab=review&source=wcvp",
    );
    window.dispatchEvent(new Event("popstate"));
    expect(
      await screen.findByText("No decisions match these filters."),
    ).toBeInTheDocument();
  });
});
