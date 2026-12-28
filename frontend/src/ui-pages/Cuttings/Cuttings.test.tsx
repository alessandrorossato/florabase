import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../../auth/context";
import { expectInvalidField } from "../../components/form/formTestHelpers";
import { FieldOutboxContext } from "../../field-capture/outbox/context";
import { answerDiscard } from "../../test/discard";
import { acquireTestAuth } from "../../test/auth";
import { outboxWithWaitingMove } from "../../test/waitingMove";
import { Cuttings } from "./Cuttings";

/** The ancestry endpoint a Lineage tab reads for direct descendants: none recorded. */
const noDescendants = { items: [], total: 0, offset: 0, limit: 25 };

const sessionExpired = vi.fn();
let auth: AuthContextValue;
beforeEach(async () => {
  const acquired = await acquireTestAuth({ csrfToken: "csrf-test" });
  auth = { ...acquired.auth, sessionExpired };
});
const lot = {
  id: "lot",
  label: "Bench cuttings",
  botanical_identity_id: "identity",
  material_type: "stem_cutting",
  source_kind: "collection_produced",
  lifecycle: "exhausted",
  quantity: null,
  initial_quantity: null,
  updated_at: "2026-11-10T11:00:00Z",
};
const attempt = {
  id: "attempt",
  label: "Perlite trial",
  vegetative_lot_id: "lot",
  vegetative_lot: lot,
  lifecycle: "active",
  rooted_count: null,
  rooting_rate_percent: null,
  quantity: null,
  observations: [],
  operation_receipt_id: "receipt",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
function show(props: Parameters<typeof Cuttings>[0] = {}) {
  render(
    <AuthContext.Provider value={auth}>
      <Cuttings {...props} />
    </AuthContext.Provider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionExpired.mockClear();
  window.history.replaceState(null, "", "/");
});

test.each([false, true])(
  "taking cuttings from a Plant preserves explicit count and start date overrides (%s)",
  async (override) => {
    const fetch = vi.fn((path: string) => {
      if (path === "/api/v1/plants")
        return Promise.resolve(
          json([
            {
              id: "mother",
              label: "Rosemary mother",
              lifecycle: "active",
              botanical_identity_id: "identity",
            },
          ]),
        );
      if (path === "/api/v1/botanical-identities")
        return Promise.resolve(
          json([
            {
              id: "identity",
              display_label: "Rosemary",
              scientific_name: "Salvia rosmarinus",
            },
          ]),
        );
      if (path === "/api/v1/propagation-attempts/fast-create")
        return Promise.resolve(
          json(
            {
              vegetative_lot: lot,
              propagation_attempt: attempt,
              operation_receipt_id: "receipt",
            },
            201,
          ),
        );
      return Promise.resolve(json([]));
    });
    vi.stubGlobal("fetch", fetch);
    show({
      route: "new",
      sourceId: "mother",
      sourceType: "plant",
      identityId: "identity",
    });
    const user = userEvent.setup();
    await waitFor(() => {
      expect(
        screen.getByRole("combobox", { name: "Mother specimen" }),
      ).toHaveValue("Rosemary mother");
    });
    expect(
      screen.getByRole("checkbox", {
        name: "Start rooting attempt immediately",
      }),
    ).toBeChecked();
    await user.selectOptions(
      screen.getByLabelText("Taken or acquired on precision"),
      "year",
    );
    await user.clear(screen.getByRole("spinbutton", { name: "Year" }));
    await user.type(screen.getByRole("spinbutton", { name: "Year" }), "2025");
    await user.selectOptions(
      screen.getByLabelText("Taken or acquired on precision"),
      "month",
    );
    await user.click(screen.getByRole("button", { name: "Save cuttings" }));
    expect(fetch).not.toHaveBeenCalledWith(
      "/api/v1/propagation-attempts/fast-create",
      expect.anything(),
    );
    expect(screen.getByRole("spinbutton", { name: "Month" })).toBeInvalid();
    await user.selectOptions(
      screen.getByLabelText("Taken or acquired on precision"),
      "year",
    );
    if (override) {
      await user.click(
        screen.getByRole("checkbox", {
          name: "Use the taken or acquired date",
        }),
      );
      await user.selectOptions(
        screen.getByLabelText("Starting quantity precision"),
        "exact",
      );
      const count = screen.getByLabelText("Starting quantity count");
      await user.clear(count);
      await user.type(count, "3");
    }
    await user.click(screen.getByRole("button", { name: "Save cuttings" }));
    await waitFor(() => {
      expect(window.location.hash).toBe("#/cuttings/attempts/attempt");
    });
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/propagation-attempts/fast-create",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"mother_plant_id":"mother"') as unknown,
      }),
    );
    expect(fetch).toHaveBeenCalledWith(
      "/api/v1/propagation-attempts/fast-create",
      expect.objectContaining({
        body: expect.stringContaining(
          override
            ? '"quantity":{"value":3,"is_approximate":false},"started_on":null'
            : '"started_on":{"precision":"year","year":2025},"quantity":null',
        ) as unknown,
      }),
    );
  },
);

test.each([
  [null, "Rooting pending"],
  [0, "0 rooted · starting count unknown"],
  [2, "2 rooted · starting count unknown"],
])("attempt overview distinguishes rooted count %s", async (count, message) => {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      if (path === "/api/v1/propagation-attempts/attempt")
        return Promise.resolve(json({ ...attempt, rooted_count: count }));
      if (path.endsWith("/propagation-summary"))
        return Promise.resolve(json({ offspring: [] }));
      if (path.endsWith("/lineage"))
        return Promise.resolve(json({ ancestors: [] }));
      if (path.startsWith("/api/v1/lineage/"))
        return Promise.resolve(json(noDescendants));
      if (path.endsWith("/primary-photo")) return Promise.resolve(json(null));
      return Promise.resolve(json([]));
    }),
  );
  show({ route: "attempts", id: "attempt" });
  expect(await screen.findByText(message)).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Establish Plant or group" }) !== null,
  ).toBe(count !== 0);
});

test("undo retains rooting observations only after confirmation", async () => {
  const fetch = vi.fn((path: string, options?: RequestInit) => {
    if (path === "/api/v1/propagation-attempts/attempt")
      return Promise.resolve(json(attempt));
    if (path.endsWith("/propagation-summary"))
      return Promise.resolve(json({ offspring: [] }));
    if (path.endsWith("/lineage"))
      return Promise.resolve(json({ ancestors: [] }));
    if (path.startsWith("/api/v1/lineage/"))
      return Promise.resolve(json(noDescendants));
    if (path.endsWith("/primary-photo")) return Promise.resolve(json(null));
    if (path.endsWith("/reversal"))
      return Promise.resolve(
        options?.method === "POST"
          ? new Response(null, { status: 204 })
          : json({
              status: "confirmation_required",
              retained_observation_ids: ["observation"],
              reasons: [],
            }),
      );
    return Promise.resolve(json([]));
  });
  vi.stubGlobal("fetch", fetch);
  show({ route: "attempts", id: "attempt" });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(
    screen.getByRole("menuitem", { name: "Undo starting attempt" }),
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "Undo cutting operation" }),
  );
  const confirmation = await dialog.findByRole("button", {
    name: "Confirm undo",
  });
  expect(confirmation).toBeDisabled();
  await user.click(
    dialog.getByRole("checkbox", {
      name: "Keep recorded observations on the reversed result",
    }),
  );
  await user.click(confirmation);
  expect(fetch).toHaveBeenCalledWith(
    "/api/v1/cutting-operations/receipt/reversal",
    expect.objectContaining({
      method: "POST",
      body: '{"confirm_retained_observations":true}',
    }),
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Undo cutting operation" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Rooting overview" }),
    ).toHaveFocus();
  });
});

test("cuttings session expiry returns to the sign-in flow", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(json({}, 401))),
  );
  show();
  await waitFor(() => {
    expect(sessionExpired).toHaveBeenCalled();
  });
});

test("cuttings directory keeps statuses, long labels, views, and preview usable", async () => {
  const longName =
    "Salvia rosmarinus 'Tuscan Blue' mother plant cutting batch from the east greenhouse bench";
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      if (path.startsWith("/api/v1/vegetative-lots?"))
        return Promise.resolve(
          json([{ ...lot, label: longName, lifecycle: "exhausted" }]),
        );
      if (path.startsWith("/api/v1/propagation-attempts?"))
        return Promise.resolve(
          json([
            {
              ...attempt,
              label: "Long label rooting trial in coarse perlite and pumice",
              lifecycle: "active",
            },
          ]),
        );
      return Promise.resolve(json([]));
    }),
  );
  show();
  const user = userEvent.setup();
  const lotPreview = await screen.findByRole("link", {
    name: new RegExp(`^${longName}`),
  });
  expect(lotPreview).toHaveAttribute("href", `#/cuttings/lots/${lot.id}`);
  expect(lotPreview).not.toHaveAttribute("aria-pressed");
  expect(
    screen.getByRole("heading", { level: 1, name: "Cuttings" }),
  ).toBeInTheDocument();
  expect(
    screen
      .getByRole("heading", { level: 1, name: "Cuttings" })
      .closest(".page-header"),
  ).toHaveClass("page-header--directory");
  expect(lotPreview.querySelector(".ui-record-summary")).toBeNull();
  expect(
    lotPreview.querySelector(".ui-record-identity > .ui-record-secondary"),
  ).not.toBeNull();
  expect(screen.getByText("Exhausted")).toHaveClass("ui-status-chip");
  expect(
    screen.queryByRole("button", { name: /Open details|Edit/i }),
  ).not.toBeInTheDocument();
  // Like the other collection directories, a row opens the record itself.
  await user.click(lotPreview);
  expect(window.location.hash).toBe(`#/cuttings/lots/${lot.id}`);
  window.history.replaceState(null, "", "#/cuttings");

  await user.click(screen.getByRole("button", { name: "Gallery" }));
  expect(screen.getByRole("list", { name: "Material lots" })).toHaveClass(
    "ui-directory-records--gallery",
  );
  await user.click(screen.getByRole("button", { name: "Rooting attempts" }));
  const attemptPreview = await screen.findByRole("link", {
    name: /^Long label rooting trial in coarse perlite and pumice/,
  });
  expect(attemptPreview).toBeVisible();
  expect(attemptPreview.querySelector(".ui-record-summary")).toBeNull();
  expect(
    attemptPreview.querySelector(".ui-record-identity > .ui-record-secondary"),
  ).not.toBeNull();
  expect(screen.getByText("Active")).toHaveClass("ui-status-chip");
});

test("cuttings directory pagination advances and returns to the prior page", async () => {
  const firstPage = Array.from({ length: 50 }, (_, index) => ({
    ...lot,
    id: `lot-${String(index)}`,
    label: `Cuttings batch ${String(index)}`,
    lifecycle: "active",
  }));
  const secondPage = [{ ...lot, id: "lot-50", label: "Cuttings batch 50" }];
  const fetch = vi.fn((path: string) => {
    if (path.startsWith("/api/v1/vegetative-lots?")) {
      const offset = new URL(path, window.location.origin).searchParams.get(
        "offset",
      );
      return Promise.resolve(json(offset === "50" ? secondPage : firstPage));
    }
    return Promise.resolve(json([]));
  });
  vi.stubGlobal("fetch", fetch);
  show();
  const user = userEvent.setup();
  expect(
    await screen.findByRole("link", {
      name: /^Cuttings batch 0(?!\d)/,
    }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Next page" }));
  expect(
    await screen.findByRole("link", {
      name: /^Cuttings batch 50(?!\d)/,
    }),
  ).toBeVisible();
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining("offset=50"),
    expect.any(Object),
  );
  await user.click(screen.getByRole("button", { name: "Previous page" }));
  expect(
    await screen.findByRole("link", {
      name: /^Cuttings batch 0(?!\d)/,
    }),
  ).toBeVisible();
});

test("lot details save corrections with the version of the displayed lot", async () => {
  const fetch = vi.fn((path: string, options?: RequestInit) => {
    if (path === "/api/v1/vegetative-lots/lot") {
      if (options?.method === "PUT") return Promise.resolve(json(lot));
      return Promise.resolve(
        json({ ...lot, source_kind: "unknown", attempts: [] }),
      );
    }
    if (path.endsWith("/lineage"))
      return Promise.resolve(json({ ancestors: [] }));
    if (path.startsWith("/api/v1/lineage/"))
      return Promise.resolve(json(noDescendants));
    if (path.endsWith("/primary-photo")) return Promise.resolve(json(null));
    return Promise.resolve(json([]));
  });
  vi.stubGlobal("fetch", fetch);
  show({ route: "lots", id: "lot" });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Edit vegetative lot" }),
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "Edit vegetative lot" }),
  );
  await user.selectOptions(dialog.getByLabelText("Lot status"), "active");
  await user.click(dialog.getByRole("button", { name: "Save lot" }));
  const request = fetch.mock.calls.find(
    ([, options]) => options?.method === "PUT",
  );
  expect(request?.[0]).toBe("/api/v1/vegetative-lots/lot");
  const body = request?.[1]?.body;
  expect(
    typeof body === "string" ? (JSON.parse(body) as unknown) : body,
  ).toMatchObject({
    botanical_identity_id: lot.botanical_identity_id,
    expected_updated_at: lot.updated_at,
    lifecycle: "active",
    quantity: null,
  });
  await waitFor(() => {
    expect(
      screen.getByRole("button", { name: "Edit vegetative lot" }),
    ).toHaveFocus();
  });
});

test.each([
  ["#/cuttings", "No material lots yet. Take or add cuttings to get started."],
  ["#/cuttings?q=basil", "No cuttings match these filters."],
])(
  "Cuttings distinguishes a new collection from empty search results (%s)",
  async (hash, message) => {
    window.history.replaceState(null, "", hash);
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(json([]))),
    );
    show();
    expect(await screen.findByText(message)).toBeVisible();
  },
);

test("cutting records use the shared record mask: header, tabs restored from and kept in the route", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      if (path === "/api/v1/vegetative-lots/lot")
        return Promise.resolve(
          json({
            ...lot,
            attempts: [{ ...attempt, vegetative_lot: undefined }],
          }),
        );
      if (path === "/api/v1/propagation-attempts/attempt")
        return Promise.resolve(json(attempt));
      if (path.endsWith("/propagation-summary"))
        return Promise.resolve(json({ offspring: [] }));
      if (path.endsWith("/lineage"))
        return Promise.resolve(json({ ancestors: [] }));
      if (path.startsWith("/api/v1/lineage/"))
        return Promise.resolve(json(noDescendants));
      if (path.endsWith("/primary-photo")) return Promise.resolve(json(null));
      return Promise.resolve(json([]));
    }),
  );
  window.history.replaceState(null, "", "#/cuttings/lots/lot?tab=attempts");
  show({ route: "lots", id: "lot" });
  const user = userEvent.setup();
  expect(
    await screen.findByRole("heading", { level: 1, name: "Bench cuttings" }),
  ).toBeVisible();
  expect(screen.getByText("Exhausted")).toBeVisible();
  expect(screen.getByRole("tab", { name: "Rooting attempts" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByRole("link", { name: "Perlite trial" })).toHaveAttribute(
    "href",
    "#/cuttings/attempts/attempt",
  );
  await user.click(screen.getByRole("tab", { name: "Lineage" }));
  expect(window.location.hash).toBe("#/cuttings/lots/lot?tab=lineage");
  expect(
    screen.queryByRole("link", { name: "Full lineage" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Overview" }));
  expect(window.location.hash).toBe("#/cuttings/lots/lot");
  expect(screen.getByRole("heading", { name: "Activity" })).toBeVisible();
  // Part C.1: later route change to ?tab=... on a mounted Cuttings record switches tabs.
  window.history.replaceState(null, "", "#/cuttings/lots/lot?tab=lineage");
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  expect(await screen.findByRole("tab", { name: "Lineage" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  // Check Actions menu has Delete permanently last after separator.
  await user.click(screen.getByRole("button", { name: "Actions" }));
  const items = screen.getAllByRole("menuitem");
  expect(items[items.length - 1]).toHaveTextContent("Delete permanently");
  expect(screen.getByRole("separator")).toBeInTheDocument();
  cleanup();

  window.history.replaceState(null, "", "#/cuttings/attempts/attempt");
  show({ route: "attempts", id: "attempt" });
  expect(
    await screen.findByRole("heading", { level: 1, name: "Perlite trial" }),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Establish Plant or group" }),
  ).toBeVisible();
  expect(screen.getByRole("heading", { name: "Activity" })).toBeVisible();
  await user.click(screen.getByRole("tab", { name: "Observations" }));
  expect(window.location.hash).toBe(
    "#/cuttings/attempts/attempt?tab=observations",
  );
  expect(screen.getByText("No rooting observations recorded.")).toBeVisible();
});

test("cuttings Sort by asks the server from the first page and survives a record type switch (UX-SORT-002)", async () => {
  const rows = Array.from({ length: 50 }, (_, index) => ({
    ...lot,
    id: `lot-${String(index)}`,
    label: `Cuttings batch ${String(index)}`,
    lifecycle: "active",
  }));
  const fetch = vi.fn((path: string) =>
    Promise.resolve(
      json(path.startsWith("/api/v1/vegetative-lots?") ? rows : []),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  window.history.replaceState(null, "", "#/cuttings");
  show();
  const user = userEvent.setup();
  await screen.findByRole("link", { name: /^Cuttings batch 0(?!\d)/ });
  await user.click(screen.getByRole("button", { name: "Next page" }));
  const sort = screen.getByRole("combobox", { name: "Sort by" });
  expect(
    within(sort)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual([
    "Default order",
    "Name A–Z",
    "Name Z–A",
    "Newest taken or acquired date first",
    "Oldest taken or acquired date first",
  ]);
  await user.selectOptions(sort, "newest");
  await waitFor(() => {
    expect(fetch).toHaveBeenLastCalledWith(
      "/api/v1/vegetative-lots?q=&limit=50&offset=0&sort=newest",
      expect.any(Object),
    );
  });
  expect(window.location.hash).toContain("sort=newest");
  await user.click(screen.getByRole("button", { name: "Rooting attempts" }));
  await waitFor(() => {
    expect(fetch).toHaveBeenLastCalledWith(
      "/api/v1/propagation-attempts?q=&limit=50&offset=0&sort=newest",
      expect.any(Object),
    );
  });
  expect(
    screen.getByRole("option", { name: "Newest start date first" }),
  ).toBeInTheDocument();
});

test("MOVE-001 cuttings lots join the shared bulk Move; attempts and inactive lots do not", async () => {
  const requests: { path: string; body?: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      requests.push({ path, body: init?.body as string | undefined });
      if (path.startsWith("/api/v1/vegetative-lots?"))
        return Promise.resolve(
          json([
            {
              ...lot,
              id: "active-lot",
              label: "Fig tips",
              lifecycle: "active",
            },
            lot,
          ]),
        );
      if (path.startsWith("/api/v1/propagation-attempts?"))
        return Promise.resolve(json([attempt]));
      if (path === "/api/v1/locations")
        return Promise.resolve(
          json([
            {
              id: "bench",
              display_path: "Greenhouse → Bench",
              retired_at: null,
              usage_scopes: ["vegetative_lots"],
            },
          ]),
        );
      if (path === "/api/v1/moves/preview")
        return Promise.resolve(
          json({
            target_location_id: "bench",
            target_location: "Greenhouse → Bench",
            target_updated_at: "2026-11-01T00:00:00Z",
            selected_count: 1,
            move_count: 1,
            unchanged_count: 0,
            can_apply: true,
            rows: [
              {
                kind: "vegetative_lot",
                id: "active-lot",
                label: "Fig tips",
                current_location_id: null,
                current_location: null,
                updated_at: lot.updated_at,
                status: "move",
                code: null,
                message: null,
              },
            ],
          }),
        );
      return Promise.resolve(json([]));
    }),
  );
  show();
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Select items" }));
  expect(
    screen.getByRole("checkbox", {
      name: "Select Cuttings lot · Bench cuttings",
    }),
  ).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Select visible" }));
  expect(screen.getByText("1 selected")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Bulk actions" }));
  await user.click(screen.getByRole("button", { name: "Move to location" }));
  const dialog = screen.getByRole("dialog", { name: "Move to location" });
  await user.click(
    await within(dialog).findByRole("combobox", { name: "Target Location" }),
  );
  await user.click(
    within(dialog).getByRole("option", { name: "Greenhouse → Bench" }),
  );
  await user.click(
    within(dialog).getByRole("button", { name: "Preview move" }),
  );
  expect(
    await within(dialog).findByRole("button", { name: "Apply move (1)" }),
  ).toBeEnabled();
  const preview = requests.find((row) => row.path === "/api/v1/moves/preview");
  expect(JSON.parse(preview?.body ?? "{}")).toEqual({
    targets: [{ kind: "vegetative_lot", id: "active-lot" }],
    to_location_id: "bench",
  });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Exit selection" }));
  await user.click(screen.getByRole("button", { name: "Rooting attempts" }));
  await screen.findByRole("link", { name: /^Perlite trial/ });
  expect(
    screen.queryByRole("button", { name: "Select items" }),
  ).not.toBeInTheDocument();
});

test.each([
  { answer: "Collected in the wild", source: "self_collected", wild: true },
  { answer: "Gift or swap", source: "gift_exchange", wild: false },
  { answer: "Unknown", source: "unknown", wild: false },
])(
  "ACQUISITION-001 $answer keeps the cuttings source and adds only a wild acquisition",
  async ({ answer, source, wild }) => {
    const bodies: Record<string, unknown>[] = [];
    const fetch = vi.fn((path: string, init?: RequestInit) => {
      if (path === "/api/v1/botanical-identities")
        return Promise.resolve(
          json([
            {
              id: "identity",
              display_label: "Rosemary",
              scientific_name: "Salvia rosmarinus",
            },
          ]),
        );
      if (path === "/api/v1/acquisitions/accession-preview")
        return Promise.resolve(
          json({ template: null, next_accession_number: null }),
        );
      if (path === "/api/v1/vegetative-lots" && init?.method === "POST") {
        bodies.push(JSON.parse(init.body as string) as Record<string, unknown>);
        return Promise.resolve(json(lot, 201));
      }
      return Promise.resolve(json([]));
    });
    vi.stubGlobal("fetch", fetch);
    show({ route: "new" });
    const user = userEvent.setup();
    const identity = await screen.findByRole("combobox", {
      name: "Botanical identity",
    });
    await waitFor(() => {
      expect(identity).toBeEnabled();
    });
    await user.type(identity, "Rosemary");
    await user.click(screen.getByRole("option", { name: "Rosemary" }));
    await user.click(screen.getByRole("radio", { name: answer }));
    if (wild)
      await user.type(screen.getByLabelText("Permit reference"), "EXP-1");
    await user.click(screen.getByRole("button", { name: "Save cuttings" }));
    await waitFor(() => {
      expect(bodies).toHaveLength(1);
    });
    expect(bodies[0]).toMatchObject({ source_kind: source });
    expect(bodies[0].supplier_id ?? null).toBeNull();
    if (wild)
      expect(bodies[0]).toHaveProperty("acquisition", {
        accession_number: null,
        provenance_type: "W",
        collector: null,
        collector_number: null,
        permit_reference: "EXP-1",
      });
    else expect(bodies[0]).not.toHaveProperty("acquisition");
  },
);

test("UI-POLISH-008: Cuttings route tab prop syncs initial tab and tab switches use replaceState", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      if (path === "/api/v1/vegetative-lots/lot")
        return Promise.resolve(json({ ...lot, attempts: [] }));
      if (path.endsWith("/lineage"))
        return Promise.resolve(json({ ancestors: [] }));
      if (path.startsWith("/api/v1/lineage/"))
        return Promise.resolve(json(noDescendants));
      if (path.endsWith("/primary-photo")) return Promise.resolve(json(null));
      return Promise.resolve(json([]));
    }),
  );
  show({ route: "lots", id: "lot", tab: "lineage" });
  expect(await screen.findByRole("tab", { name: "Lineage" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const pushSpy = vi.spyOn(window.history, "pushState");
  const replaceSpy = vi.spyOn(window.history, "replaceState");
  const user = userEvent.setup();
  await user.click(screen.getByRole("tab", { name: "Activity" }));
  expect(pushSpy).not.toHaveBeenCalled();
  expect(replaceSpy).toHaveBeenCalled();
});

test("UI-POLISH-009 A2: direct edit route opens Cuttings lot and attempt editors in dialogs over detail pages and Back closes them", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      if (path === "/api/v1/vegetative-lots/lot")
        return Promise.resolve(json({ ...lot, attempts: [] }));
      if (path === "/api/v1/propagation-attempts/attempt")
        return Promise.resolve(json({ ...attempt, observations: [] }));
      if (path.endsWith("/propagation-summary"))
        return Promise.resolve(json({ offspring: [] }));
      if (path.endsWith("/lineage"))
        return Promise.resolve(json({ ancestors: [] }));
      if (path.startsWith("/api/v1/lineage/"))
        return Promise.resolve(json(noDescendants));
      if (path.endsWith("/primary-photo")) return Promise.resolve(json(null));
      return Promise.resolve(json([]));
    }),
  );

  window.history.replaceState(null, "", "#/cuttings/lots/lot");
  window.history.pushState(null, "", "#/cuttings/lots/lot/edit");
  show({ route: "lots", id: "lot", tab: "edit" });
  expect(
    await screen.findByRole("dialog", { name: "Edit vegetative lot" }),
  ).toBeVisible();
  expect(document.querySelector("h1")).toHaveTextContent(lot.label);
  await import("../../test/history").then(({ browserBack }) => browserBack());
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit vegetative lot" }),
    ).not.toBeInTheDocument();
  });

  cleanup();
  window.history.replaceState(null, "", "#/cuttings/attempts/attempt");
  window.history.pushState(null, "", "#/cuttings/attempts/attempt/edit");
  show({ route: "attempts", id: "attempt", tab: "edit" });
  expect(
    await screen.findByRole("dialog", { name: "Edit rooting attempt" }),
  ).toBeVisible();
  expect(document.querySelector("h1")).toHaveTextContent(attempt.label);
  await import("../../test/history").then(({ browserBack }) => browserBack());
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit rooting attempt" }),
    ).not.toBeInTheDocument();
  });
});

test.each([
  [
    "lots",
    "Cuttings lot not found",
    "This cuttings lot no longer exists or was deleted.",
  ],
  [
    "attempts",
    "Rooting attempt not found",
    "This rooting attempt no longer exists or was deleted.",
  ],
] as const)(
  "a deleted cuttings %s address shows its not-found page (UX-30)",
  async (route, title, message) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(json({ detail: { message: "Not found" } }, 404)),
      ),
    );
    show({ route, id: "missing" });
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: title,
      }),
    ).toBeVisible();
    expect(screen.getByText(message)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Back to Cuttings" }),
    ).toHaveAttribute("href", "#/cuttings");
    expect(
      screen.getByRole("link", { name: "Search the collection" }),
    ).toHaveAttribute("href", "#/dashboard");
  },
);

/** Answers the reads a cutting page makes; `save` answers every write. */
function stubCuttings(
  detail: object,
  save: () => Response | Promise<Response>,
) {
  const fetch = vi.fn((path: string, options?: RequestInit) => {
    if (options?.method && options.method !== "GET")
      return Promise.resolve(save());
    if (
      path.startsWith("/api/v1/acquisitions?") ||
      path.startsWith("/api/v1/orders?")
    )
      return Promise.resolve(
        json({ items: [], total: 0, offset: 0, limit: 100 }),
      );
    if (path === "/api/v1/acquisitions/accession-preview")
      return Promise.resolve(json({ next_accession_number: null }));
    if (path === "/api/v1/vegetative-lots/lot")
      return Promise.resolve(json({ ...lot, attempts: [], ...detail }));
    if (path === "/api/v1/propagation-attempts/attempt")
      return Promise.resolve(json({ ...attempt, ...detail }));
    if (path.endsWith("/propagation-summary"))
      return Promise.resolve(json({ offspring: [] }));
    if (path.endsWith("/lineage"))
      return Promise.resolve(json({ ancestors: [] }));
    if (path.startsWith("/api/v1/lineage/"))
      return Promise.resolve(json(noDescendants));
    if (path.endsWith("/primary-photo")) return Promise.resolve(json(null));
    return Promise.resolve(json([]));
  });
  vi.stubGlobal("fetch", fetch);
  return () => fetch.mock.calls.filter(([, options]) => options?.method);
}

test("new cuttings name the missing identity and every refused value at its field (FORM-VALIDATION-001)", async () => {
  const writes = stubCuttings({}, () =>
    json(
      {
        detail: [
          {
            type: "greater_than",
            loc: ["body", "vegetative_lot", "initial_quantity", "value"],
            msg: "Input should be greater than 0",
            ctx: { gt: 0 },
          },
          {
            type: "string_too_long",
            loc: ["body", "propagation_attempt", "substrate"],
            msg: "String should have at most 500 characters",
            ctx: { max_length: 500 },
          },
        ],
      },
      422,
    ),
  );
  show({ route: "new" });
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("checkbox", { name: "Start rooting attempt immediately" }),
  );
  await user.selectOptions(
    screen.getByLabelText("Initial lot quantity precision"),
    "approximate",
  );
  await user.type(screen.getByLabelText("Minimum temperature (°C)"), "20");
  await user.type(screen.getByLabelText("Maximum temperature (°C)"), "10");
  await user.click(screen.getByRole("button", { name: "Save cuttings" }));
  expect(writes()).toHaveLength(0);
  await expectInvalidField(
    screen.getByRole("combobox", { name: /^Botanical identity/ }),
    "Select a botanical identity or a mother specimen.",
  );
  await expectInvalidField(
    screen.getByLabelText("Maximum temperature (°C)"),
    "Maximum temperature must be at least the minimum.",
    { focused: false },
  );
  cleanup();

  show({ route: "new", sourceId: "mother", sourceType: "plant" });
  await user.selectOptions(
    screen.getByLabelText("Initial lot quantity precision"),
    "approximate",
  );
  await user.click(screen.getByRole("button", { name: "Save cuttings" }));
  await expectInvalidField(
    screen.getByLabelText("Initial lot quantity count"),
    "Enter a value greater than 0.",
  );
  await expectInvalidField(
    screen.getByLabelText("Substrate"),
    "Use at most 500 characters.",
    { focused: false },
  );
  expect(writes()).toHaveLength(1);
});

test("an edited rooting attempt checks its outcome before saving (FORM-VALIDATION-001)", async () => {
  const writes = stubCuttings(
    {
      quantity: { value: 5, is_approximate: false },
      started_on: { precision: "year", year: 2026 },
    },
    () =>
      json(
        {
          detail: {
            code: "observed_count_exceeds_quantity",
            message: "An observation exceeds the exact starting count",
          },
        },
        409,
      ),
  );
  window.history.replaceState(null, "", "#/cuttings/attempts/attempt/edit");
  show({ route: "attempts", id: "attempt", tab: "edit" });
  const dialog = within(
    await screen.findByRole("dialog", { name: "Edit rooting attempt" }),
  );
  const user = userEvent.setup();
  const rooted = dialog.getByLabelText("Rooted count");
  await user.type(rooted, "6");
  await user.selectOptions(dialog.getByLabelText("Ended on precision"), "year");
  await user.type(
    within(dialog.getByRole("group", { name: "Ended on" })).getByLabelText(
      "Year",
    ),
    "2025",
  );
  await user.click(dialog.getByRole("button", { name: "Save attempt" }));
  await expectInvalidField(
    rooted,
    "Rooted count exceeds the exact starting count.",
  );
  await expectInvalidField(
    dialog.getByLabelText("Ended on precision"),
    "End date precedes start date.",
    { focused: false },
  );
  expect(writes()).toHaveLength(0);

  await user.clear(rooted);
  await user.type(rooted, "2");
  await user.selectOptions(dialog.getByLabelText("Ended on precision"), "");
  await user.click(dialog.getByRole("button", { name: "Save attempt" }));
  expect(
    await dialog.findByText("An observation exceeds the exact starting count"),
  ).toBeVisible();
  expect(
    dialog.getByRole("group", { name: "Starting quantity" }),
  ).toHaveAccessibleDescription(
    /An observation exceeds the exact starting count/,
  );
});

test("a labelled lot names its species in Details and lists its activity by the dates shown", async () => {
  const inner = stubCuttings(
    {
      lifecycle: "active",
      taken_on: { year: 2026, month: 3, day: 2 },
      created_at: "2026-11-10T11:00:00Z",
      attempts: [
        {
          ...attempt,
          started_on: { year: 2026, month: 5, day: 4 },
          created_at: "2026-04-01T09:00:00Z",
        },
      ],
    },
    () => json({}),
  );
  expect(inner()).toEqual([]);
  const answer = globalThis.fetch as unknown as (
    path: string,
    options?: RequestInit,
  ) => Promise<Response>;
  vi.stubGlobal("fetch", (path: string, options?: RequestInit) =>
    path === "/api/v1/botanical-identities/identity"
      ? Promise.resolve(
          json({ id: "identity", display_label: "Salvia rosmarinus" }),
        )
      : answer(path, options),
  );
  show({ route: "lots", id: "lot" });
  const term = await screen.findByText("Botanical identity", {
    selector: "dt",
  });
  const row = term.closest("div") ?? term;
  expect(
    await within(row).findByRole("link", { name: "Salvia rosmarinus" }),
  ).toHaveAttribute("href", "#/identities/identity");
  expect(within(row).queryByText("Bench cuttings")).toBeNull();
  const activity = screen.getByRole("region", { name: "Activity" });
  expect(
    within(activity)
      .getAllByRole("listitem")
      .map((item) => item.textContent.slice(0, 10)),
  ).toEqual(["2026-05-04", "2026-03-02"]);
});
test.each([
  ["lots", "lot", "vegetative_lot"],
  ["attempts", "attempt", "propagation_attempt"],
] as const)(
  "the %s header names its photo source without a floating label",
  async (route, id, target) => {
    stubCuttings({}, () => json({}));
    const answer = globalThis.fetch as unknown as (
      path: string,
      options?: RequestInit,
    ) => Promise<Response>;
    vi.stubGlobal("fetch", (path: string, options?: RequestInit) =>
      path === `/api/v1/collection-records/${target}/${id}/primary-photo`
        ? Promise.resolve(
            json({ kind: "local", photo_id: "p", thumbnail_url: "/own" }),
          )
        : answer(path, options),
    );
    show({ route, id });
    const source = await screen.findByText("Primary photo");
    expect(source.closest(".record-header__thumb")).not.toBeNull();
    expect(source).toHaveClass("sr-only");
    expect(source).not.toHaveClass("record-visual__source");
  },
);
test("the cutting editor closes on a click outside, asks first when changed and stays while saving", async () => {
  stubCuttings(
    { lifecycle: "active", quantity: { value: 4, is_approximate: false } },
    () => new Promise<Response>(() => undefined),
  );
  show({ route: "lots", id: "lot" });
  const user = userEvent.setup();
  const outside = { clientX: -10, clientY: -10 };
  const editor = () =>
    screen.queryByRole("dialog", { name: "Edit vegetative lot" });
  const open = async () => {
    await user.click(
      await screen.findByRole("button", { name: "Edit vegetative lot" }),
    );
    return screen.getByRole("dialog", { name: "Edit vegetative lot" });
  };

  fireEvent.click(await open(), outside);
  await waitFor(() => {
    expect(editor()).toBeNull();
  });

  const dialog = await open();
  await user.type(within(dialog).getByLabelText(/label/i), " two");
  fireEvent.click(dialog, outside);
  expect(
    await screen.findByRole("dialog", { name: "Discard unsaved changes?" }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Continue editing" }));

  await user.click(within(dialog).getByRole("button", { name: "Save lot" }));
  fireEvent.click(dialog, outside);
  expect(
    screen.queryByRole("dialog", { name: "Discard unsaved changes?" }),
  ).toBeNull();
  expect(dialog).toBeVisible();
});
test("a refused start marks the quantity it concerns (FORM-VALIDATION-001)", async () => {
  stubCuttings(
    { lifecycle: "active", quantity: { value: 4, is_approximate: false } },
    () =>
      json(
        {
          detail: {
            code: "insufficient_stock",
            message: "Starting quantity exceeds the available cuttings",
          },
        },
        409,
      ),
  );
  show({ route: "lots", id: "lot" });
  const user = userEvent.setup();
  await user.click(
    (await screen.findAllByRole("button", { name: "New attempt" }))[0],
  );
  const dialog = within(
    screen.getByRole("dialog", { name: "Start rooting attempt" }),
  );
  await user.selectOptions(dialog.getByLabelText("Material use"), "partial");
  await user.click(dialog.getByRole("button", { name: "Start attempt" }));
  expect(
    await dialog.findByText("Starting quantity exceeds the available cuttings"),
  ).toBeVisible();
  await waitFor(() => {
    expect(dialog.getByLabelText("Starting quantity precision")).toHaveFocus();
  });
});

test("a lot with a move waiting to be sent says so in the list and in its header", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      if (path.startsWith("/api/v1/vegetative-lots?"))
        return Promise.resolve(
          json([
            { ...lot, lifecycle: "active" },
            { ...lot, id: "other", label: "Other cuttings" },
          ]),
        );
      if (path === "/api/v1/vegetative-lots/lot")
        return Promise.resolve(json({ ...lot, attempts: [] }));
      if (path.endsWith("/propagation-summary"))
        return Promise.resolve(json({ offspring: [] }));
      if (path.endsWith("/lineage"))
        return Promise.resolve(json({ ancestors: [] }));
      if (path.startsWith("/api/v1/lineage/"))
        return Promise.resolve(json(noDescendants));
      if (path.endsWith("/primary-photo")) return Promise.resolve(json(null));
      return Promise.resolve(json([]));
    }),
  );
  const outbox = outboxWithWaitingMove("vegetative_lot", "lot");
  const page = (props: Parameters<typeof Cuttings>[0]) => (
    <AuthContext.Provider value={auth}>
      <FieldOutboxContext value={outbox}>
        <Cuttings {...props} />
      </FieldOutboxContext>
    </AuthContext.Provider>
  );
  render(page({}));
  expect(
    await screen.findByRole("link", { name: /Bench cuttings/ }),
  ).toHaveTextContent("Greenhouse · Waiting to send");
  expect(
    screen.getByRole("link", { name: /Other cuttings/ }),
  ).not.toHaveTextContent("Waiting to send");
  cleanup();

  render(page({ route: "lots", id: "lot" }));
  // The header and the Location row say the same.
  const places = await screen.findAllByRole("link", { name: "Greenhouse" });
  expect(places).toHaveLength(2);
  for (const place of places)
    expect(place.parentElement).toHaveTextContent("Waiting to send");
  expect(places[0].closest(".record-header__location")).not.toBeNull();
});

test("a lot without a place leaves no empty location in its header", async () => {
  stubCuttings({}, () => json(lot));
  show({ route: "lots", id: "lot" });
  await screen.findByRole("heading", { name: "Bench cuttings", level: 1 });
  expect(document.querySelector(".record-header")).not.toBeNull();
  expect(document.querySelector(".record-header__location")).toBeNull();
});

test.each([false, true])(
  "Settings asks once for each changed acquisition and cutting draft (lot edited: %s)",
  async (dirty) => {
    stubCuttings(
      { lifecycle: "active", source_kind: "purchased", acquisition: null },
      () => json({}),
    );
    show({ route: "lots", id: "lot" });
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Edit vegetative lot" }),
    );
    const editor = screen.getByRole("dialog", { name: "Edit vegetative lot" });
    if (dirty)
      await user.type(within(editor).getByLabelText(/label/i), " draft");
    await user.click(
      within(editor).getByRole("button", { name: "Link acquisition…" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "New acquisition…" }),
    );
    await user.click(
      screen.getByRole("radio", { name: "From a garden, nursery or grower" }),
    );
    await user.click(screen.getByText("Accession number and notes"));
    await user.click(
      screen.getByRole("link", { name: "set a template in Settings" }),
    );
    const navigated = new Promise<void>((resolve) => {
      window.addEventListener(
        "hashchange",
        () => {
          resolve();
        },
        { once: true },
      );
    });
    await answerDiscard(user, "discard");
    if (dirty) await answerDiscard(user, "discard");
    await waitFor(() => {
      expect(window.location.hash).toBe("#/recording-defaults");
    });
    await navigated;
    expect(
      screen.queryByRole("dialog", { name: /^Discard unsaved/ }),
    ).toBeNull();
  },
);

test("UI-POLISH-010: cuttings gallery shows botanical identity covers via RecordVisual without per-card requests", async () => {
  const fetch = vi.fn((path: string) => {
    if (path.startsWith("/api/v1/vegetative-lots?"))
      return Promise.resolve(json([lot]));
    if (path === "/api/v1/locations") return Promise.resolve(json([]));
    return Promise.resolve(json([]));
  });
  vi.stubGlobal("fetch", fetch);
  const { RecordIdentities } =
    await import("../../components/recordPresentation");
  const coverIdentity = {
    id: lot.botanical_identity_id,
    display_label: "Rosemary",
    scientific_name: "Salvia rosmarinus",
    common_name: "Rosemary",
    cultivar_name: null,
    compact_cover_kind: "local" as const,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  render(
    <AuthContext.Provider value={auth}>
      <RecordIdentities.Provider
        value={new Map([[coverIdentity.id, coverIdentity]])}
      >
        <Cuttings />
      </RecordIdentities.Provider>
    </AuthContext.Provider>,
  );
  const user = userEvent.setup();
  await screen.findByRole("link", { name: /Bench cuttings/ });
  await user.click(screen.getByRole("button", { name: "Gallery" }));
  const cardVisual = document.querySelector(
    ".ui-directory-card .record-visual--cutting",
  );
  expect(cardVisual).not.toBeNull();
  expect(cardVisual).toHaveAttribute(
    "title",
    "Botanical identity cover · reference",
  );
  const requestedPaths = fetch.mock.calls.map(([url]) => url);
  expect(
    requestedPaths.filter((url) => url.includes("/vegetative-lots/")),
  ).toHaveLength(0);
});
