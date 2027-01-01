import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { ServerErrorNotice } from "../shell/ServerErrorNotice";
import { notifyServerError } from "../shell/serverErrorNotice";
import { acquireTestAuth } from "../test/auth";
import type { BulkCatalogAddResponse, CatalogPageResponse } from "./api";
import { ReferenceCatalogScreen } from "./ReferenceCatalogScreen";

let auth: AuthContextValue;

const SOURCE_META = {
  provider: "wfo" as const,
  version: "2026-06",
  checksum: "7".repeat(64),
  archive_url: "https://example.test/wfo.zip",
  license: "https://creativecommons.org/publicdomain/zero/1.0/",
  citation: "World Flora Online",
  retrieved_at: "2026-10-09T00:00:00Z",
  format_version: 1 as const,
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function pageResponse(
  overrides: Partial<CatalogPageResponse>,
): CatalogPageResponse {
  return {
    items: [],
    next_cursor: null,
    partial: false,
    source: SOURCE_META,
    wcvp_available: true,
    wcvp_preparing: false,
    ...overrides,
  };
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

beforeEach(async () => {
  auth = (
    await acquireTestAuth({
      session: {
        user_id: "01900000-0000-7000-8000-000000000001",
        display_name: "Owner",
        canonical_origin: "http://localhost:15174",
      },
      csrfToken: "csrf-catalog",
    })
  ).auth;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("drills Family -> Genus -> Taxa, handles partial Load more, bulk adds, and resolves conflicts", async () => {
  const bulkRequests: { url: string; method: string; body: unknown }[] = [];
  const linkRequests: { url: string; method: string; body: unknown }[] = [];

  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = urlOf(input);
    const method = init?.method ?? "GET";

    if (url.includes("/api/v1/reference-catalog/wfo/families?")) {
      return Promise.resolve(
        jsonResponse(
          pageResponse({
            items: [
              {
                id: "wfo-4000000101",
                scientific_name: "Fagaceae",
                authorship: "Dumort.",
                rank: "family",
                status: "accepted",
                accepted_id: "wfo-4000000101",
                accepted_name: "Fagaceae",
                family: "Fagaceae",
                selectable: true,
                unselectable_reason: null,
                in_collection_identity_id: null,
              },
            ],
          }),
        ),
      );
    }
    if (
      url.includes(
        "/api/v1/reference-catalog/wfo/families/wfo-4000000101/genera",
      )
    ) {
      return Promise.resolve(
        jsonResponse(
          pageResponse({
            items: [
              {
                id: "wfo-4000000201",
                scientific_name: "Quercus",
                authorship: "L.",
                rank: "genus",
                status: "accepted",
                accepted_id: "wfo-4000000201",
                accepted_name: "Quercus",
                family: "Fagaceae",
                selectable: true,
                unselectable_reason: null,
                in_collection_identity_id: null,
              },
            ],
          }),
        ),
      );
    }
    if (
      url.includes("/api/v1/reference-catalog/wfo/genera/wfo-4000000201/taxa")
    ) {
      if (url.includes("cursor=page2")) {
        return Promise.resolve(
          jsonResponse(
            pageResponse({
              items: [
                {
                  id: "wfo-0000000303",
                  scientific_name: "Quercus alba",
                  authorship: "L.",
                  rank: "species",
                  status: "accepted",
                  accepted_id: "wfo-0000000303",
                  accepted_name: "Quercus alba",
                  family: "Fagaceae",
                  selectable: true,
                  unselectable_reason: null,
                  in_collection_identity_id: null,
                },
              ],
              next_cursor: null,
              partial: false,
            }),
          ),
        );
      }
      return Promise.resolve(
        jsonResponse(
          pageResponse({
            items: [
              {
                id: "wfo-0000000301",
                scientific_name: "Quercus robur",
                authorship: "L.",
                rank: "species",
                status: "accepted",
                accepted_id: "wfo-0000000301",
                accepted_name: "Quercus robur",
                family: "Fagaceae",
                selectable: true,
                unselectable_reason: null,
                in_collection_identity_id: null,
              },
              {
                id: "wfo-0000000302",
                scientific_name: "Quercus pedunculata",
                authorship: "Ehrh.",
                rank: "species",
                status: "synonym",
                accepted_id: "wfo-0000000301",
                accepted_name: "Quercus robur",
                family: "Fagaceae",
                selectable: true,
                unselectable_reason: null,
                in_collection_identity_id: null,
              },
              {
                id: "wfo-0000000305",
                scientific_name: "Quercus incerta",
                authorship: "Anon.",
                rank: "species",
                status: "unplaced",
                accepted_id: null,
                accepted_name: null,
                family: null,
                selectable: false,
                unselectable_reason: "unplaced_no_accepted_target",
                in_collection_identity_id: null,
              },
              {
                id: "wfo-0000000306",
                scientific_name: "Quercus suber",
                authorship: "L.",
                rank: "species",
                status: "accepted",
                accepted_id: "wfo-0000000306",
                accepted_name: "Quercus suber",
                family: "Fagaceae",
                selectable: true,
                unselectable_reason: null,
                in_collection_identity_id:
                  "01900000-0000-7000-8000-000000000999",
              },
            ],
            next_cursor: "page2",
            partial: true,
          }),
        ),
      );
    }
    if (
      url.includes("/api/v1/botanical-identities/from-catalog") &&
      method === "POST"
    ) {
      bulkRequests.push({
        url,
        method,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      });
      const result: BulkCatalogAddResponse = {
        summary: {
          requested: 2,
          created: 1,
          needs_review: 0,
          already_in_collection: 0,
          conflict: 1,
          failed: 0,
        },
        wfo_version: "2026-06",
        wfo_checksum: SOURCE_META.checksum,
        wcvp_available: true,
        results: [
          {
            requested_wfo_id: "wfo-0000000301",
            resolved_wfo_id: "wfo-0000000301",
            scientific_name: "Quercus robur",
            status: "created",
            identity_id: "01900000-0000-7000-8000-000000000111",
            existing_identity_id: null,
            existing_identity_updated_at: null,
            wfo_status: "linked",
            wcvp_status: "linked",
            wcvp_classifier_outcome: "auto_eligible",
            wcvp_reason_codes: ["exact_accepted_match"],
            native_range_status: "applied",
            origin_distribution_status: "applied",
            applied_place_count: 2,
            error_code: null,
            message: null,
          },
          {
            requested_wfo_id: "wfo-0000000303",
            resolved_wfo_id: "wfo-0000000303",
            scientific_name: "Quercus alba",
            status: "conflict",
            identity_id: null,
            existing_identity_id: "01900000-0000-7000-8000-000000000222",
            existing_identity_updated_at: "2026-10-01T00:00:00Z",
            wfo_status: "skipped",
            wcvp_status: "skipped",
            wcvp_classifier_outcome: null,
            wcvp_reason_codes: [],
            native_range_status: "not_applicable",
            origin_distribution_status: "not_applicable",
            applied_place_count: 0,
            error_code: "botanical_identity_conflict",
            message: "Already exists.",
          },
        ],
      };
      return Promise.resolve(jsonResponse(result));
    }
    if (
      url.includes(
        "/api/v1/botanical-identities/01900000-0000-7000-8000-000000000222/taxonomy/link",
      ) &&
      method === "PUT"
    ) {
      linkRequests.push({
        url,
        method,
        body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
      });
      return Promise.resolve(jsonResponse({ ok: true }));
    }
    return Promise.resolve(jsonResponse({}));
  });

  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <ReferenceCatalogScreen />
    </AuthContext.Provider>,
  );

  // Level 0: Family
  expect(await screen.findByText("Fagaceae")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Browse genera" }));

  // Level 1: Genus
  expect(await screen.findByText("Quercus")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Browse taxa" }));

  // Level 2: Taxa with synonym target, unplaced disabled checkbox, In collection link, partial Load more
  expect(await screen.findByText("Quercus robur")).toBeInTheDocument();
  expect(screen.getByText("→ Quercus robur")).toBeInTheDocument();
  expect(screen.getByText("Unplaced — no accepted target")).toBeInTheDocument();
  expect(
    screen.getByRole("checkbox", { name: "Select Quercus incerta" }),
  ).toBeDisabled();
  expect(screen.getByRole("link", { name: "In collection" })).toHaveAttribute(
    "href",
    "#/identities/01900000-0000-7000-8000-000000000999",
  );
  expect(
    screen.getByText(
      "Reached the scan limit for this filter. Load more to keep scanning.",
    ),
  ).toBeInTheDocument();

  // Load more appends Quercus alba
  await user.click(screen.getByRole("button", { name: "Load more" }));
  expect(await screen.findByText("Quercus alba")).toBeInTheDocument();

  // Select two species and add to collection
  await user.click(
    screen.getByRole("checkbox", { name: "Select Quercus robur" }),
  );
  await user.click(
    screen.getByRole("checkbox", { name: "Select Quercus alba" }),
  );

  const tray = screen.getByRole("complementary", {
    name: "Selected catalogue taxa",
  });
  expect(within(tray).getByText("2 selected")).toBeInTheDocument();
  const rangeCheckbox = within(tray).getByRole("checkbox", {
    name: "Fill from local reference data",
  });
  expect(rangeCheckbox).toBeChecked();

  await user.click(
    within(tray).getByRole("button", { name: "Add to collection" }),
  );

  // Result dialog with summary, native-range count, and conflict link action
  const dialog = await screen.findByRole("dialog", {
    name: "Catalogue import results",
  });
  expect(
    within(dialog).getByText("Added · 2 native places & origin filled"),
  ).toBeInTheDocument();
  expect(within(dialog).getByText("1 conflict")).toBeInTheDocument();
  expect(bulkRequests).toHaveLength(1);
  expect(bulkRequests[0].body).toEqual({
    wfo_ids: ["wfo-0000000301", "wfo-0000000303"],
    apply_native_range: true,
  });

  await user.click(
    within(dialog).getByRole("button", { name: "Link this identity instead" }),
  );
  expect(await within(dialog).findByText("Linked to WFO")).toBeInTheDocument();
  expect(linkRequests).toHaveLength(1);
  expect(linkRequests[0].body).toEqual({
    source_taxon_id: "wfo-0000000303",
    checksum: SOURCE_META.checksum,
    expected_version: null,
    identity_updated_at: "2026-10-01T00:00:00Z",
  });
});

test("renders preparing state from 503 taxonomy_preparing with Data sources link", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = urlOf(input);
    if (url.includes("/api/v1/system/references")) {
      return Promise.resolve(
        jsonResponse({
          mode: "auto",
          wfo: {
            state: "preparing",
            available: false,
            status: "Downloading WFO 2026-06…",
          },
          wcvp_v16: {
            state: "preparing",
            available: false,
            status: "Waiting…",
          },
        }),
      );
    }
    return Promise.resolve(
      jsonResponse(
        {
          detail: {
            code: "taxonomy_preparing",
            message: "Reference data is being prepared.",
          },
        },
        503,
      ),
    );
  });

  render(
    <AuthContext.Provider value={auth}>
      <ReferenceCatalogScreen />
    </AuthContext.Provider>,
  );

  expect(
    await screen.findByRole("heading", {
      name: "Reference catalogue is being prepared",
    }),
  ).toBeInTheDocument();
  expect(
    await screen.findByText("Downloading WFO 2026-06…"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Open Data sources" }),
  ).toHaveAttribute("href", "#/data-sources");
});

test.each([{ demo_readonly: true }, { owner: false }])(
  "hides selection controls and add tray in read-only mode %o",
  async (viewer) => {
    const demoAuth = (
      await acquireTestAuth({
        session: {
          user_id: "01900000-0000-7000-8000-000000000001",
          display_name: "Demo visitor",
          canonical_origin: "http://localhost:15174",
          ...viewer,
        },
      })
    ).auth;

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(
        pageResponse({
          wcvp_available: false,
          items: [
            {
              id: "wfo-4000000101",
              scientific_name: "Fagaceae",
              authorship: "Dumort.",
              rank: "family",
              status: "accepted",
              accepted_id: "wfo-4000000101",
              accepted_name: "Fagaceae",
              family: "Fagaceae",
              selectable: true,
              unselectable_reason: null,
              in_collection_identity_id: null,
            },
          ],
        }),
      ),
    );

    render(
      <AuthContext.Provider value={demoAuth}>
        <ReferenceCatalogScreen />
      </AuthContext.Provider>,
    );

    expect(await screen.findByText("Fagaceae")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Select page" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add to collection" }),
    ).not.toBeInTheDocument();
  },
);

test("scopes 503 taxonomy_unavailable locally with retry and diagnostic reference without triggering global ServerErrorNotice, preserves unrelated global alerts, and recovers on retry", async () => {
  const user = userEvent.setup();
  let available = false;
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = urlOf(input);
    if (url.includes("/api/v1/system/references")) {
      return Promise.resolve(
        jsonResponse({
          mode: "auto",
          wfo: {
            state: "manual",
            status: "manual",
            reason: null,
            available: false,
          },
          wcvp_v16: {
            state: "off",
            status: "off",
            reason: null,
            available: false,
          },
        }),
      );
    }
    if (url.includes("/api/v1/reference-catalog/wfo/families")) {
      if (!available) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              detail: {
                code: "taxonomy_unavailable",
                message: "Local WFO index is missing.",
              },
            }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                "X-Request-ID": "req-wfo-missing-1",
              },
            },
          ),
        );
      }
      return Promise.resolve(
        jsonResponse(
          pageResponse({
            items: [
              {
                id: "wfo-4000000101",
                scientific_name: "Fagaceae",
                authorship: "Dumort.",
                rank: "family",
                status: "accepted",
                accepted_id: "wfo-4000000101",
                accepted_name: "Fagaceae",
                family: "Fagaceae",
                selectable: true,
                unselectable_reason: null,
                in_collection_identity_id: null,
              },
            ],
          }),
        ),
      );
    }
    return Promise.resolve(jsonResponse({}));
  });

  const { rerender } = render(
    <AuthContext.Provider value={auth}>
      <ServerErrorNotice />
      <ReferenceCatalogScreen />
    </AuthContext.Provider>,
  );

  // Local explanation + diagnostic reference + setup + retry appear; NO global alert
  expect(
    await screen.findByText("Local WFO index is missing."),
  ).toBeInTheDocument();
  expect(screen.getByText("req-wfo-missing-1")).toBeInTheDocument();
  expect(screen.queryByText("manual")).toBeNull();
  expect(
    screen.getByRole("link", { name: /Open Data sources/i }),
  ).toHaveAttribute("href", "#/data-sources");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();

  // Unrelated pending global alert stays intact when leaving ReferenceCatalogScreen
  notifyServerError("req-unrelated-500");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "req-unrelated-500",
  );
  rerender(
    <AuthContext.Provider value={auth}>
      <ServerErrorNotice />
      <div>Other route</div>
    </AuthContext.Provider>,
  );
  expect(
    screen.queryByText("Local WFO index is missing."),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("req-unrelated-500");

  // Dismiss unrelated alert, return to catalogue, and verify Retry recovers
  await user.click(screen.getByRole("button", { name: "Dismiss" }));
  rerender(
    <AuthContext.Provider value={auth}>
      <ServerErrorNotice />
      <ReferenceCatalogScreen />
    </AuthContext.Provider>,
  );
  expect(await screen.findByText("req-wfo-missing-1")).toBeInTheDocument();
  available = true;
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Fagaceae")).toBeInTheDocument();
  expect(screen.queryByText("req-wfo-missing-1")).not.toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("scopes 503 taxonomy_preparing locally without triggering global ServerErrorNotice", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = urlOf(input);
    if (url.includes("/api/v1/system/references")) {
      return Promise.resolve(
        jsonResponse({
          mode: "auto",
          wfo: {
            state: "preparing",
            status: "preparing",
            reason: null,
            available: false,
          },
          wcvp_v16: {
            state: "off",
            status: "off",
            reason: null,
            available: false,
          },
        }),
      );
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          detail: {
            code: "taxonomy_preparing",
            message: "Preparing local WFO index.",
          },
        }),
        {
          status: 503,
          headers: {
            "Content-Type": "application/json",
            "X-Request-ID": "req-wfo-prep-1",
          },
        },
      ),
    );
  });

  render(
    <AuthContext.Provider value={auth}>
      <ServerErrorNotice />
      <ReferenceCatalogScreen />
    </AuthContext.Provider>,
  );

  expect(
    await screen.findByText("Preparing local WFO index."),
  ).toBeInTheDocument();
  expect(screen.getByText("req-wfo-prep-1")).toBeInTheDocument();
  expect(screen.queryByText("preparing")).toBeNull();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test.each([
  [
    "unrelated 503",
    503,
    JSON.stringify({
      detail: { code: "upstream_timeout", message: "Upstream busy" },
    }),
    "req-503-unrelated",
  ],
  ["malformed 503", 503, "not-json-body", "req-503-malformed"],
  [
    "real 500 even with taxonomy_unavailable code",
    500,
    JSON.stringify({
      detail: { code: "taxonomy_unavailable", message: "Internal crash" },
    }),
    "req-real-500",
  ],
])(
  "retains global ServerErrorNotice for %s",
  async (_label, status, body, requestId) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(body, {
        status,
        headers: {
          "Content-Type": "application/json",
          "X-Request-ID": requestId,
        },
      }),
    );

    render(
      <AuthContext.Provider value={auth}>
        <ServerErrorNotice />
        <ReferenceCatalogScreen />
      </AuthContext.Provider>,
    );

    const alerts = await screen.findAllByRole("alert");
    expect(
      alerts.some(
        (el) =>
          el.classList.contains("server-error-notice") &&
          el.textContent.includes(requestId),
      ),
    ).toBe(true);
  },
);

test("ignores a late 500 response after departing ReferenceCatalogScreen", async () => {
  let resolveFetch: ((response: Response) => void) | undefined;
  vi.spyOn(globalThis, "fetch").mockImplementation(
    () =>
      new Promise<Response>((resolve) => {
        resolveFetch = resolve;
      }),
  );

  const { rerender } = render(
    <AuthContext.Provider value={auth}>
      <ServerErrorNotice />
      <ReferenceCatalogScreen />
    </AuthContext.Provider>,
  );

  // Leave the route before the response arrives
  rerender(
    <AuthContext.Provider value={auth}>
      <ServerErrorNotice />
      <div>Departed</div>
    </AuthContext.Provider>,
  );

  resolveFetch?.(
    new Response(JSON.stringify({ detail: "boom" }), {
      status: 500,
      headers: {
        "Content-Type": "application/json",
        "X-Request-ID": "req-late-500",
      },
    }),
  );
  await act(() => Promise.resolve());
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("keeps the cursor and reference on failure, then retries the same page", async () => {
  const user = userEvent.setup();
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      jsonResponse(pageResponse({ next_cursor: "more", partial: true })),
    )
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          detail: { code: "taxonomy_unavailable", message: "Index missing" },
        }),
        { status: 503, headers: { "X-Request-ID": "req-page" } },
      ),
    )
    .mockResolvedValueOnce(jsonResponse(pageResponse({})));
  render(
    <AuthContext.Provider value={auth}>
      <ReferenceCatalogScreen />
    </AuthContext.Provider>,
  );
  await user.click(await screen.findByRole("button", { name: "Load more" }));
  expect(await screen.findByText("req-page")).toBeVisible();
  expect(screen.getByText("Index missing")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(fetch.mock.calls[2][0]).toBe(fetch.mock.calls[1][0]);
  expect(screen.queryByText("req-page")).toBeNull();
});

test.each([200, 500])(
  "ignores late page %s after changing the query",
  async (status) => {
    const user = userEvent.setup();
    let resolve!: (response: Response) => void;
    const late = new Promise<Response>((done) => {
      resolve = done;
    });
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse(pageResponse({ next_cursor: "more", partial: true })),
      )
      .mockReturnValueOnce(late)
      .mockResolvedValueOnce(jsonResponse(pageResponse({})));
    render(
      <AuthContext.Provider value={auth}>
        <ServerErrorNotice />
        <ReferenceCatalogScreen />
      </AuthContext.Provider>,
    );
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    await user.type(screen.getByLabelText("Search WFO catalogue"), "Acer");
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledTimes(3);
    });
    expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(true);
    await act(async () => {
      resolve(
        new Response(JSON.stringify(pageResponse({})), {
          status,
          headers: { "X-Request-ID": "req-late-page" },
        }),
      );
      await late;
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("req-late-page")).toBeNull();
  },
);

test("keyboard focus follows Retry to each answer and leaves a reader who moved on", async () => {
  const user = userEvent.setup();
  const answers: ((response: Response) => void)[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
    urlOf(input).includes("/wfo/families")
      ? new Promise((resolve) => answers.push(resolve))
      : Promise.resolve(jsonResponse({}, 404)),
  );
  const answer = (code: string | null, status = 503) => {
    answers.pop()?.(
      code
        ? jsonResponse({ detail: { code, message: code } }, status)
        : jsonResponse(pageResponse({})),
    );
  };
  render(
    <AuthContext.Provider value={auth}>
      <ReferenceCatalogScreen />
    </AuthContext.Provider>,
  );
  const retry = async () => {
    (await screen.findByRole("button", { name: "Retry" })).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText("Loading botanical catalogue…")).toHaveFocus();
  };

  answer("taxonomy_unavailable");
  const unavailable = "Reference catalogue is unavailable";
  expect(await screen.findByText(unavailable)).not.toHaveFocus();
  // The index is still missing, twice in a row.
  for (let round = 0; round < 2; round += 1) {
    await retry();
    answer("taxonomy_unavailable");
    expect(await screen.findByText(unavailable)).toHaveFocus();
  }
  await retry();
  answer("boom", 500);
  expect(await screen.findByText("boom")).toHaveFocus();
  await retry();
  screen.getByLabelText("Search WFO catalogue").focus();
  answer("taxonomy_unavailable");
  await screen.findByText(unavailable);
  expect(screen.getByLabelText("Search WFO catalogue")).toHaveFocus();
  await retry();
  answer(null);
  await waitFor(() => {
    expect(document.activeElement).toHaveClass("reference-catalog-source-bar");
  });
});
