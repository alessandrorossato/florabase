import { answerDiscard, clickOutside } from "../test/discard";
import { pickReference } from "../test/referencePicker";
import { browserBack, browserForward } from "../test/history";
import { expectFormSection } from "../test/formSections";
import { createMediaQueryList } from "../test/mediaQuery";
import {
  directoryControls,
  selectDirectoryFilter,
} from "../test/directoryFilters";
import {
  act,
  fireEvent,
  waitFor,
  cleanup,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { App } from "../App";
// These cases exercise Sowing interactions; App.lazy.test.tsx owns chunk loading.
import "./SowingScreen";
import { openSection } from "../test/navigation";
import { expectInvalidField } from "../components/form/formTestHelpers";

const identityId = "01900000-0000-7000-8000-000000000101";
const seedLotId = "01900000-0000-7000-8000-000000000201";
const inactiveSeedLotId = "01900000-0000-7000-8000-000000000202";
const locationId = "01900000-0000-7000-8000-000000000301";
const sowingId = "01900000-0000-7000-8000-000000000401";

const identity = {
  id: identityId,
  scientific_name: "Clitoria ternatea",
  cultivar_name: null,
  common_name: "Butterfly pea",
  display_label: "Clitoria ternatea",
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};

function seedLot(id = seedLotId, lifecycle = "active") {
  return {
    id,
    botanical_identity_id: identityId,
    botanical_identity: {
      id: identityId,
      display_label: identity.display_label,
    },
    label: id === seedLotId ? "Blue packet" : "Archive packet",
    source_kind: "unknown",
    source_detail: null,
    supplier_id: null,
    supplier: null,
    material_provenance_place_id: null,
    material_provenance: null,
    acquisition_date: null,
    harvest_date: null,
    quantity: null,
    expected_viability_until: null,
    location_id: null,
    location: null,
    lifecycle,
    notes: null,
    created_at: "2026-08-31T10:00:00Z",
    updated_at: "2026-08-31T10:00:00Z",
  };
}

const location = {
  id: locationId,
  name: "Tray shelf",
  parent_id: null,
  display_path: "Greenhouse → Tray shelf",
  retired_at: null,
  created_at: "2026-08-31T10:00:00Z",
  updated_at: "2026-08-31T10:00:00Z",
};

function sowing(overrides: Record<string, unknown> = {}) {
  return {
    id: sowingId,
    seed_lot_id: seedLotId,
    seed_lot: {
      id: seedLotId,
      label: "Blue packet",
      lifecycle: "active",
      botanical_identity_id: identityId,
      botanical_identity_display_label: "Clitoria ternatea",
    },
    label: "Tray A",
    sowing_date: { precision: "month", year: 2026, month: 8 },
    quantity: {
      kind: "seed_count",
      value: "20",
      unit: null,
      is_approximate: false,
    },
    germinated_count: 12,
    location_id: locationId,
    location: { id: locationId, display_path: location.display_path },
    substrate: "Coco coir",
    method_container: "Covered tray",
    pretreatment: "Scarified",
    temperature_min_c: "20.5",
    temperature_max_c: "28",
    environment: "Bright shade",
    lifecycle: "active",
    notes: "Check daily.",
    created_at: "2026-08-31T10:00:00Z",
    updated_at: "2026-08-31T10:00:00Z",
    ...overrides,
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type Handler = (
  path: string,
  init?: RequestInit,
) => Response | Promise<Response> | undefined;

function body(init?: RequestInit): Record<string, unknown> {
  if (typeof init?.body !== "string") throw new Error("Expected JSON body");
  return JSON.parse(init.body) as Record<string, unknown>;
}

/**
 * A new sowing goes through the action queue: the tests' server records it as it does one from
 * `POST /sowings`, and answers in the words of the action.
 */
async function recordSowingAction(handler: Handler, init?: RequestInit) {
  const { action } = body(init) as {
    action: { type: string; sowing: Record<string, unknown> };
  };
  if (action.type === "germination_add") {
    const answer = await handler("/api/v1/offline-actions", init);
    if (!answer) throw new Error("Unhandled germination count");
    return answer;
  }
  expect(action.type).toBe("sowing_create");
  const response = await handler("/api/v1/sowings", {
    ...init,
    body: JSON.stringify(action.sowing),
  });
  if (!response) throw new Error("Unhandled new sowing");
  const answer = (await response.json()) as {
    id?: string;
    detail?: { loc?: string[] }[];
  };
  if (response.ok)
    return json({
      id: "answer",
      type: action.type,
      outcome: "applied",
      event_ids: [],
      batch_id: null,
      skipped: [],
      move_records: [],
      sowing_id: answer.id,
      observation_id: null,
      entry_not_saved: false,
      replayed: false,
    });
  const { detail } = answer;
  return json(
    {
      detail: Array.isArray(detail)
        ? detail.map((item) => ({
            ...item,
            loc: ["body", "action", "sowing_create", "sowing"].concat(
              item.loc?.slice(1) ?? [],
            ),
          }))
        : detail,
    },
    response.status,
  );
}

function mockApi(handler: Handler) {
  return vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (path.endsWith("/auth/session"))
      return Promise.resolve(
        json({
          user_id: "user",
          login_name: "owner",
          display_name: "Owner",
          owner: true,
        }),
      );
    if (path.endsWith("/auth/csrf"))
      return Promise.resolve(json({ csrf_token: "csrf" }));
    if (path.endsWith("/health"))
      return Promise.resolve(json({ status: "ok" }));
    if (path === "/api/v1/botanical-identities")
      return Promise.resolve(json([identity]));
    if (path === "/api/v1/offline-actions")
      return recordSowingAction(handler, init);
    const response = handler(path, init);
    if (!response)
      throw new Error(`Unhandled request: ${path} ${init?.method ?? "GET"}`);
    return Promise.resolve(response);
  });
}

function sowingHandler(sowings: unknown[], custom?: Handler): Handler {
  return (path, init) => {
    const customResponse = custom?.(path, init);
    if (customResponse !== undefined) return customResponse;
    if (path === "/api/v1/sowings" && (!init?.method || init.method === "GET"))
      return json(sowings);
    if (
      path.startsWith("/api/v1/sowings/") &&
      (!init?.method || init.method === "GET")
    ) {
      const id = path.split("/").at(-1);
      const match = sowings.find(
        (item) =>
          typeof item === "object" &&
          item !== null &&
          "id" in item &&
          item.id === id,
      );
      return match ? json(match) : json({ detail: "not found" }, 404);
    }
    if (path === "/api/v1/seed-lots")
      return json([seedLot(), seedLot(inactiveSeedLotId, "discarded")]);
    if (path === "/api/v1/locations") return json([location]);
    return undefined;
  };
}

function setViewportMatches(matches: boolean) {
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    createMediaQueryList(query, matches),
  );
  // Layouts that follow the viewport (MOBILE-UX-001 phone toolbar) re-read it on resize.
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

async function openSowings() {
  // Existing interaction cases exercise the list-to-detail mobile path.
  setViewportMatches(true);
  const user = userEvent.setup();
  render(<App />);
  await openSection(user, "Sowings");
  await screen.findByRole("heading", { name: "Sowings", level: 1 });
  return user;
}

beforeEach(() => {
  window.history.replaceState(null, "", "#/dashboard");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("germination tab keeps simple and dated totals distinct and supports correction", async () => {
  const observationId = "01900000-0000-7000-8000-000000000501";
  let observations: {
    id: string;
    observed_on: string;
    newly_germinated_count: number;
    created_at: string;
    updated_at: string;
  }[] = [];
  const germination = () => ({
    sowing_id: sowingId,
    sowing_date: { precision: "day", year: 2026, month: 4, day: 10 },
    quantity: {
      kind: "seed_count",
      value: "20",
      unit: null,
      is_approximate: false,
    },
    simple_germinated_count: 12,
    observations,
    summary: {
      observed_cumulative_count: observations[0]?.newly_germinated_count ?? 0,
      first_germination_on: observations[0]?.newly_germinated_count
        ? observations[0].observed_on
        : null,
      days_to_first_germination: observations[0]?.newly_germinated_count
        ? 4
        : null,
      last_observation_on: observations[0]?.observed_on ?? null,
      germination_percentage: observations.length ? "40" : null,
      cumulative_series: observations.map((item) => ({
        observed_on: item.observed_on,
        newly_germinated_count: item.newly_germinated_count,
        cumulative_germinated_count: item.newly_germinated_count,
        days_since_sowing: 4,
      })),
      t50_days: null,
    },
  });
  mockApi(
    sowingHandler([sowing()], (path, init) => {
      if (path === `/api/v1/sowings/${sowingId}/germination`)
        return json(germination());
      if (path === "/api/v1/offline-actions" && init?.method === "POST") {
        const payload = (body(init) as { action: Record<string, unknown> })
          .action;
        expect(payload).toMatchObject({
          type: "germination_add",
          sowing_id: sowingId,
        });
        observations = [
          {
            id: observationId,
            observed_on: String(payload.observed_on),
            newly_germinated_count: Number(payload.newly_germinated_count),
            created_at: "2026-04-14T10:00:00Z",
            updated_at: "2026-04-14T10:00:00Z",
          },
        ];
        return json({
          id: "answer",
          type: "germination_add",
          outcome: "applied",
          event_ids: [],
          skipped: [],
          move_records: [],
          observation_id: observationId,
          entry_not_saved: false,
          replayed: false,
        });
      }
      if (
        path ===
          `/api/v1/sowings/${sowingId}/germination-observations/${observationId}` &&
        init?.method === "PUT"
      ) {
        observations = [
          {
            ...observations[0],
            newly_germinated_count: Number(body(init).newly_germinated_count),
          },
        ];
        return json(germination());
      }
      if (
        path ===
          `/api/v1/sowings/${sowingId}/germination-observations/${observationId}` &&
        init?.method === "DELETE"
      ) {
        observations = [];
        return json(germination());
      }
      return undefined;
    }),
  );
  const user = await openSowings();
  await user.click(
    await screen.findByRole("link", { name: /Tray A.*Clitoria ternatea/s }),
  );
  await assertDedicatedDetails();
  await user.click(screen.getByRole("tab", { name: "Germination" }));
  expect(await screen.findByText("No observations yet.")).toBeInTheDocument();
  expect(
    screen.getByText(/add dated observations to see observed germination/i),
  ).toBeInTheDocument();
  const add = screen.getByRole("button", { name: "Add observation" });
  await user.click(add);
  clickOutside(screen.getByRole("dialog"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await user.click(add);
  await user.type(screen.getByLabelText("Date"), "2026-04-14");
  await user.type(screen.getByLabelText("Newly germinated"), "8");
  clickOutside(screen.getByRole("dialog"));
  await answerDiscard(user, "keep");
  await user.click(screen.getByRole("button", { name: "Save observation" }));
  expect(await screen.findByText(/40%/)).toBeInTheDocument();
  expect(
    within(screen.getByRole("tabpanel", { name: "Germination" })).getByText(
      /Recorded total \(12\) differs from dated observations \(8\)/i,
    ),
  ).toBeInTheDocument();
  const germPanel = screen.getByRole("tabpanel", { name: "Germination" });
  await user.click(
    within(germPanel).getByRole("button", { name: "Observation actions" }),
  );
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  await user.clear(screen.getByLabelText("Newly germinated"));
  await user.type(screen.getByLabelText("Newly germinated"), "0");
  await user.click(screen.getByRole("button", { name: "Save observation" }));
  expect((await screen.findAllByText("0")).length).toBeGreaterThanOrEqual(2);
  await user.click(
    within(germPanel).getByRole("button", { name: "Observation actions" }),
  );
  await user.click(screen.getByRole("menuitem", { name: "Delete" }));
  expect(
    screen.getByText(/simple germinated total will not change/),
  ).toBeInTheDocument();
  // A delete confirmation is answered with its buttons.
  clickOutside(screen.getByRole("dialog"));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Delete observation" }));
  expect(await screen.findByText("No observations yet.")).toBeInTheDocument();
});

test("navigation exposes loading, empty, and missing-SeedLot states", async () => {
  mockApi((path) => {
    if (path === "/api/v1/sowings")
      return new Promise<Response>(() => undefined);
    if (path === "/api/v1/seed-lots" || path === "/api/v1/locations")
      return json([]);
    return undefined;
  });
  await openSowings();
  expect(screen.getByRole("status")).toHaveTextContent("Loading Sowings");

  cleanup();
  vi.restoreAllMocks();
  mockApi(
    sowingHandler([], (path) =>
      path === "/api/v1/seed-lots" ? json([]) : undefined,
    ),
  );
  await openSowings();
  expect(
    await screen.findByRole("heading", { name: "No Sowings recorded yet" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "New sowing" })).toBeDisabled();
  expect(screen.getByText(/SeedLot is required/)).toBeInTheDocument();
});

test("Dashboard New sowing route opens the existing form with SeedLot selection", async () => {
  window.history.replaceState(null, "", "#/sowings?action=create");
  mockApi(sowingHandler([]));
  setViewportMatches(true);
  render(<App />);
  expect(
    await screen.findByRole("heading", { name: "Record Sowing" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "New sowing" }),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("SeedLot")).toBeInTheDocument();
});

test("the seed list is read only for the form, and a failed read can be retried", async () => {
  let failures = 1;
  const fetchMock = mockApi(
    sowingHandler([sowing()], (path) =>
      path === "/api/v1/seed-lots" && failures-- > 0
        ? json({ detail: "failed" }, 500)
        : undefined,
    ),
  );
  const user = await openSowings();
  await screen.findByRole("link", { name: /Tray A/ });
  const seedLotReads = () =>
    fetchMock.mock.calls.filter(([input]) => input === "/api/v1/seed-lots");
  expect(seedLotReads()).toHaveLength(0);
  await user.click(screen.getByRole("button", { name: "New sowing" }));
  expect(
    await screen.findByText("Florabase could not load the choices."),
  ).toBeVisible();
  expect(screen.getByLabelText("SeedLot")).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => {
    expect(screen.getByLabelText("SeedLot")).toBeEnabled();
  });
  expect(seedLotReads()).toHaveLength(2);
});

test("list failure is explicit and retryable", async () => {
  mockApi((path) => {
    if (path === "/api/v1/sowings") return json({ detail: "failed" }, 500);
    if (path === "/api/v1/seed-lots" || path === "/api/v1/locations")
      return json([]);
    return undefined;
  });
  await openSowings();
  expect(await screen.findByRole("alert")).toHaveTextContent("could not load");
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
});

test("FN-02 Sowings sort by name and sowing date", async () => {
  mockApi(
    sowingHandler([
      sowing({ id: "b", label: "Tray B", sowing_date: null }),
      sowing({
        id: "c",
        label: "Tray C",
        sowing_date: { precision: "year", year: 2024 },
      }),
      sowing({
        id: "a",
        label: "Tray A",
        sowing_date: { precision: "day", year: 2026, month: 3, day: 1 },
      }),
    ]),
  );
  const user = await openSowings();
  await screen.findByText("Tray B");
  const labels = () =>
    screen.getAllByText(/^Tray [ABC]$/).map((node) => node.textContent);
  expect(labels()).toEqual(["Tray B", "Tray C", "Tray A"]);
  const sort = (await directoryControls(user)).getByRole("combobox", {
    name: "Sort by",
  });
  await user.selectOptions(sort, "name");
  expect(labels()).toEqual(["Tray A", "Tray B", "Tray C"]);
  await user.selectOptions(sort, "newest");
  expect(labels()).toEqual(["Tray A", "Tray C", "Tray B"]);
  await user.selectOptions(sort, "oldest");
  expect(labels()).toEqual(["Tray C", "Tray A", "Tray B"]);
  expect(window.location.hash).toContain("sort=oldest");
});

test("compact summaries, search fields, lifecycle views, selection, detail, and Back are accessible", async () => {
  const completed = sowing({
    id: "history",
    label: "GA3 test",
    lifecycle: "completed",
    seed_lot: {
      ...sowing().seed_lot,
      label: "Archive packet",
      botanical_identity_display_label: "Solanum quitoense",
    },
    location: { id: locationId, display_path: "Cold frame → West" },
    quantity: {
      kind: "seed_count",
      value: "20",
      unit: null,
      is_approximate: true,
    },
  });
  mockApi(sowingHandler([sowing(), completed]));
  const user = await openSowings();
  await screen.findByRole("link", {
    name: /Tray A.*Clitoria ternatea.*12 of 20 germinated/s,
  });
  expect(screen.queryByText("GA3 test")).not.toBeInTheDocument();

  await selectDirectoryFilter(user, "Lifecycle", "completed");
  expect(screen.getByText("GA3 test")).toBeInTheDocument();
  expect(
    screen.getByText(/12 germinated · exact seed count unavailable/),
  ).toBeInTheDocument();
  await selectDirectoryFilter(user, "Lifecycle", "all");

  const search = screen.getByRole("searchbox", { name: "Search Sowings" });
  for (const query of ["Clitoria", "Tray A", "Tray shelf", "Blue packet"]) {
    await user.clear(search);
    await user.type(search, query);
    expect(screen.getByText("Tray A")).toBeInTheDocument();
  }
  await user.clear(search);
  const selectedRow = screen.getByRole("link", {
    name: /Tray A.*Clitoria ternatea.*12 of 20 germinated/s,
  });
  await user.click(selectedRow);
  await assertDedicatedDetails();
  expect(
    await screen.findByRole("heading", { name: "Details" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Coco coir")).toBeInTheDocument();
  expect(screen.getByText("20.5–28 °C")).toBeInTheDocument();
  expect(screen.getByText("Check daily.")).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "← Back to Sowings" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "New sowing" }),
  ).not.toBeInTheDocument();
  // RecordFrame action contract: 1 primary (Create Plant) + Actions menu
  expect(screen.getByRole("link", { name: "Create Plant" })).toBeVisible();
  const actionsBtn = screen.getByRole("button", { name: "Actions" });
  expect(actionsBtn).toBeVisible();
  await user.click(actionsBtn);
  expect(
    screen.getByRole("menuitem", { name: "Record germination" }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Edit Sowing" })).toBeVisible();
  expect(
    screen.getByRole("menuitem", { name: "Create Plant group" }),
  ).toBeVisible();
  await user.click(
    within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByRole(
      "link",
      { name: "Sowings" },
    ),
  );
  expect(screen.getByRole("list", { name: "Sowing collection" })).toHaveFocus();
});

test("germination progress uses only an exact positive seed-count denominator", async () => {
  const records = [
    sowing(),
    sowing({
      id: "approx",
      label: "Estimated count",
      quantity: {
        kind: "seed_count",
        value: "20",
        unit: null,
        is_approximate: true,
      },
    }),
    sowing({
      id: "weight",
      label: "Weighed tray",
      quantity: {
        kind: "weight",
        value: "0.5",
        unit: "g",
        is_approximate: false,
      },
    }),
    sowing({ id: "unknown", label: "Unknown tray", quantity: null }),
    sowing({ id: "none", label: "No observations", germinated_count: null }),
    sowing({
      id: "zero",
      label: "Zero exact seeds",
      quantity: {
        kind: "seed_count",
        value: "0",
        unit: null,
        is_approximate: false,
      },
      germinated_count: 0,
    }),
  ];
  mockApi(
    sowingHandler(records, (path) =>
      path === "/api/v1/sowings/zero/germination"
        ? json({
            sowing_id: "zero",
            sowing_date: { precision: "month", year: 2026, month: 8 },
            quantity: {
              kind: "seed_count",
              value: "0",
              unit: null,
              is_approximate: false,
            },
            simple_germinated_count: 0,
            observations: [],
            summary: {
              observed_cumulative_count: 1,
              first_germination_on: "2026-08-15",
              days_to_first_germination: 1,
              last_observation_on: "2026-08-15",
              germination_percentage: "50",
              cumulative_series: [],
              t50_days: 1,
            },
          })
        : undefined,
    ),
  );
  const user = await openSowings();
  await screen.findByRole("list", { name: "Sowing collection" });
  await selectDirectoryFilter(user, "Lifecycle", "all");
  const list = await screen.findByRole("list", { name: "Sowing collection" });
  const row = (label: string) =>
    within(list).getByRole("link", {
      name: new RegExp(
        `^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*${label}`,
      ),
    });
  expect(row("Tray A")).toHaveTextContent("12 of 20 germinated · 60%");
  expect(within(row("Tray A")).getByRole("progressbar")).toHaveAttribute(
    "value",
    "60",
  );
  for (const label of ["Estimated count", "Weighed tray", "Unknown tray"]) {
    expect(row(label)).toHaveTextContent(
      "12 germinated · exact seed count unavailable",
    );
    expect(
      within(row(label)).queryByRole("progressbar"),
    ).not.toBeInTheDocument();
  }
  expect(row("No observations")).toHaveTextContent("Germination not recorded");
  expect(row("Zero exact seeds")).toHaveTextContent(
    "0 germinated · 0 seeds recorded",
  );
  expect(
    within(row("Zero exact seeds")).queryByRole("progressbar"),
  ).not.toBeInTheDocument();
  await user.click(row("Zero exact seeds"));
  await assertDedicatedDetails();
  expect(
    await screen.findByRole("heading", { name: "Details" }),
  ).toBeInTheDocument();
  const detail = screen.getByRole("region", {
    name: "Sowing detail and editor",
  });
  expect(within(detail).getByText(/0 germinated/)).toBeInTheDocument();
  expect(within(detail).queryByRole("progressbar")).not.toBeInTheDocument();
  await user.click(within(detail).getByRole("tab", { name: "Germination" }));
  expect(
    await within(detail).findByText("No observations yet."),
  ).toBeInTheDocument();
  expect(within(detail).queryByText("50%")).not.toBeInTheDocument();
  expect(
    within(detail).queryByText(/Time to 50% \(T50\)/),
  ).not.toBeInTheDocument();
});

test("detail loading and failure have semantic states", async () => {
  let rejectDetail = false;
  mockApi(
    sowingHandler([sowing()], (path) => {
      if (path === `/api/v1/sowings/${sowingId}`) {
        if (rejectDetail) return json({ detail: "failed" }, 500);
        return new Promise<Response>(() => undefined);
      }
      return undefined;
    }),
  );
  const user = await openSowings();
  await user.click(
    await screen.findByRole("link", { name: /Clitoria ternatea/ }),
  );
  await assertDedicatedDetails();
  expect(screen.getByRole("status")).toHaveTextContent("Loading Sowing detail");

  cleanup();
  vi.restoreAllMocks();
  rejectDetail = true;
  mockApi(
    sowingHandler([sowing()], (path) =>
      path === `/api/v1/sowings/${sowingId}`
        ? json({ detail: "failed" }, 500)
        : undefined,
    ),
  );
  const retryUser = await openSowings();
  await retryUser.click(
    await screen.findByRole("link", { name: /Clitoria ternatea/ }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not load this Sowing",
  );
  expect(
    screen.getByRole("button", { name: "Retry detail" }),
  ).toBeInTheDocument();
});

test("UX-ENTRY-001 Save and add another keeps the SeedLot for the next Sowing", async () => {
  const payloads: Record<string, unknown>[] = [];
  let records: unknown[] = [];
  mockApi(
    sowingHandler(records, (path, init) => {
      if (path === "/api/v1/sowings" && init?.method === "POST") {
        payloads.push(body(init));
        const created = sowing({
          ...payloads.at(-1),
          id: `created-${String(payloads.length)}`,
        });
        records = [...records, created];
        return json(created, 201);
      }
      if (
        path === "/api/v1/sowings" &&
        (!init?.method || init.method === "GET")
      )
        return json(records);
      return undefined;
    }),
  );
  const user = await openSowings();
  await user.click(await screen.findByRole("button", { name: "New sowing" }));
  await pickReference(
    user,
    screen.getByLabelText("SeedLot"),
    /Clitoria ternatea · Blue packet/,
  );
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Sowing label"), "Tray 1");
  expectFormSection("Notes");
  await user.click(
    screen.getByRole("button", { name: "Save and add another" }),
  );
  expect(
    await screen.findByText("Sowing was recorded. Add the next one."),
  ).toBeInTheDocument();
  expect(screen.getByLabelText("SeedLot")).toHaveValue(
    "Clitoria ternatea · Blue packet",
  );
  expectFormSection("Essentials");
  expect(screen.getByLabelText("Sowing label")).toHaveValue("");
  await user.type(screen.getByLabelText("Sowing label"), "Tray 2");
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  expect(await screen.findByText("Sowing was recorded.")).toBeInTheDocument();
  expect(payloads.map((item) => [item.seed_lot_id, item.label])).toEqual([
    [seedLotId, "Tray 1"],
    [seedLotId, "Tray 2"],
  ]);
});

test("minimal creation requires only an understandable SeedLot choice", async () => {
  const payloads: Record<string, unknown>[] = [];
  let records: unknown[] = [];
  mockApi(
    sowingHandler(records, (path, init) => {
      if (path === "/api/v1/sowings" && init?.method === "POST") {
        payloads.push(body(init));
        const created = sowing({ ...payloads.at(-1), id: "created" });
        records = [created];
        expect(new Headers(init.headers).get("X-CSRF-Token")).toBe("csrf");
        return json(created, 201);
      }
      if (
        path === "/api/v1/sowings" &&
        (!init?.method || init.method === "GET")
      )
        return json(records);
      if (path === "/api/v1/sowings/created") return json(records[0]);
      return undefined;
    }),
  );
  const user = await openSowings();
  const trigger = await screen.findByRole("button", { name: "New sowing" });
  expect(trigger).toHaveAttribute("aria-expanded", "false");
  await user.click(trigger);
  expect(
    screen.queryByRole("button", { name: "New sowing" }),
  ).not.toBeInTheDocument();
  const selector = screen.getByLabelText("SeedLot");
  await user.click(selector);
  expect(
    screen.getByRole("option", {
      name: /Clitoria ternatea · Blue packet/,
    }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("option", {
      name: /Archive packet · discarded/,
    }),
  ).toBeInTheDocument();
  await pickReference(user, selector, /Clitoria ternatea · Blue packet/);
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  expect(await screen.findByText("Sowing was recorded.")).toBeInTheDocument();
  expect(payloads[0]).toMatchObject({
    seed_lot_id: seedLotId,
    label: null,
    sowing_date: null,
    quantity: null,
    germinated_count: null,
    lifecycle: "active",
  });
});

test("layered help explains ambiguous Sowing fields without adding chrome to Notes", async () => {
  mockApi(sowingHandler([]));
  const user = await openSowings();
  await user.click(await screen.findByRole("button", { name: "New sowing" }));

  expect(screen.getByLabelText("SeedLot")).toHaveAccessibleDescription(
    /One source SeedLot; historical lots remain available/,
  );
  expectFormSection("Material & location");
  expect(
    screen.getByRole("group", { name: /Quantity sown/ }),
  ).toHaveAccessibleDescription(
    /leave the quantity unknown rather than guessing/i,
  );
  expect(screen.getByLabelText("Current location")).toHaveAccessibleDescription(
    /not where its biological material originated/i,
  );
  expectFormSection("Notes");
  expect(
    screen.getByLabelText("Notes", { selector: "textarea" }),
  ).not.toHaveAttribute("aria-describedby");
});

test("full creation preserves partial dates, quantity kinds, germination, location, and cultivation fields", async () => {
  const payloads: Record<string, unknown>[] = [];
  let records: unknown[] = [];
  mockApi(
    sowingHandler(records, (path, init) => {
      if (path === "/api/v1/sowings" && init?.method === "POST") {
        const payload = body(init);
        payloads.push(payload);
        const created = sowing({
          ...payload,
          id: `created-${String(payloads.length)}`,
        });
        records = [created];
        return json(created, 201);
      }
      if (
        path === "/api/v1/sowings" &&
        (!init?.method || init.method === "GET")
      )
        return json(records);
      if (path.startsWith("/api/v1/sowings/")) return json(records[0]);
      return undefined;
    }),
  );
  const user = await openSowings();
  await user.click(await screen.findByRole("button", { name: "New sowing" }));
  expectFormSection("Essentials");
  await pickReference(
    user,
    screen.getByLabelText("SeedLot"),
    /Clitoria ternatea · Blue packet/,
  );
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Sowing label"), "Heat mat");
  expectFormSection("Essentials");
  await user.selectOptions(
    screen.getByLabelText("Sowing date precision"),
    "year",
  );
  expectFormSection("Essentials");
  await user.clear(screen.getByLabelText("Year"));
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Year"), "2024");
  expectFormSection("Material & location");
  await user.selectOptions(
    screen.getByLabelText("Quantity sown kind"),
    "weight",
  );
  expectFormSection("Material & location");
  await user.type(screen.getByLabelText("Amount"), "2.50");
  expectFormSection("Material & location");
  await user.selectOptions(screen.getByLabelText("Unit"), "mg");
  expectFormSection("Material & location");
  await user.click(screen.getByLabelText("Approximate"));
  expectFormSection("Notes");
  expectFormSection("Outcome & status");
  await user.type(screen.getByLabelText("Germinated count"), "12");
  expectFormSection("Material & location");
  await pickReference(
    user,
    screen.getByLabelText("Current location"),
    location.display_path,
  );
  expectFormSection("Cultivation");
  await user.type(screen.getByLabelText("Substrate"), "Sand");
  expectFormSection("Cultivation");
  await user.type(screen.getByLabelText("Method / container"), "Tray");
  expectFormSection("Cultivation");
  await user.type(screen.getByLabelText("Pretreatment"), "Soaked");
  expectFormSection("Cultivation");
  await user.type(screen.getByLabelText("Minimum °C"), "-2.5");
  expectFormSection("Cultivation");
  await user.type(screen.getByLabelText("Maximum °C"), "24");
  expectFormSection("Cultivation");
  await user.type(screen.getByLabelText("Environment / conditions"), "Outside");
  expectFormSection("Outcome & status");
  await user.selectOptions(screen.getByLabelText("Lifecycle"), "completed");
  expectFormSection("Notes");
  await user.type(
    screen.getByLabelText("Notes", { selector: "textarea" }),
    "Historical entry",
  );
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  await screen.findByText("Sowing was recorded.");
  expect(payloads[0]).toMatchObject({
    label: "Heat mat",
    sowing_date: { precision: "year", year: 2024 },
    quantity: {
      kind: "weight",
      value: "2.50",
      unit: "mg",
      is_approximate: true,
    },
    germinated_count: 12,
    location_id: locationId,
    temperature_min_c: "-2.5",
    temperature_max_c: "24",
    lifecycle: "completed",
  });
});

test.each([
  ["year", { precision: "year", year: 2024 }],
  ["month", { precision: "month", year: 2024, month: 1 }],
  ["day", { precision: "day", year: 2024, month: 1, day: 1 }],
] as const)(
  "Sowing date preserves %s precision",
  async (precision, expected) => {
    let submitted: Record<string, unknown> | null = null;
    let records: unknown[] = [];
    mockApi(
      sowingHandler(records, (path, init) => {
        if (path === "/api/v1/sowings" && init?.method === "POST") {
          submitted = body(init);
          const created = sowing({ ...submitted, id: `created-${precision}` });
          records = [created];
          return json(created, 201);
        }
        if (
          path === "/api/v1/sowings" &&
          (!init?.method || init.method === "GET")
        )
          return json(records);
        if (path.startsWith("/api/v1/sowings/")) return json(records[0]);
        return undefined;
      }),
    );
    const user = await openSowings();
    await user.click(await screen.findByRole("button", { name: "New sowing" }));
    expectFormSection("Essentials");
    await pickReference(
      user,
      screen.getByLabelText("SeedLot"),
      /Clitoria ternatea · Blue packet/,
    );
    expectFormSection("Essentials");
    await user.selectOptions(
      screen.getByLabelText("Sowing date precision"),
      precision,
    );
    expectFormSection("Essentials");
    await user.clear(screen.getByLabelText("Year"));
    expectFormSection("Essentials");
    await user.type(screen.getByLabelText("Year"), "2024");
    // Month and day are typed: the field no longer fills them with 1.
    for (const part of ["Month", "Day"] as const)
      if (part.toLowerCase() in expected) {
        expectFormSection("Essentials");
        await user.type(screen.getByLabelText(part), "1");
      }
    expectFormSection("Notes");
    await user.click(screen.getByRole("button", { name: "Record Sowing" }));
    await screen.findByText("Sowing was recorded.");
    expect(submitted).toEqual(
      expect.objectContaining({ sowing_date: expected }),
    );
  },
);

test("germination and temperature validation applies only to trustworthy bounds", async () => {
  let posts = 0;
  mockApi(
    sowingHandler([], (path, init) => {
      if (path === "/api/v1/sowings" && init?.method === "POST") {
        posts += 1;
        return json(
          sowing({ ...body(init), id: `created-${String(posts)}` }),
          201,
        );
      }
      return undefined;
    }),
  );
  const user = await openSowings();
  await user.click(await screen.findByRole("button", { name: "New sowing" }));
  expectFormSection("Essentials");
  await pickReference(
    user,
    screen.getByLabelText("SeedLot"),
    /Clitoria ternatea · Blue packet/,
  );
  expectFormSection("Material & location");
  await user.selectOptions(
    screen.getByLabelText("Quantity sown kind"),
    "seed_count",
  );
  expectFormSection("Material & location");
  await user.type(screen.getByLabelText("Amount"), "10");
  expectFormSection("Notes");
  expectFormSection("Outcome & status");
  await user.type(screen.getByLabelText("Germinated count"), "12");
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  await expectInvalidField(
    screen.getByLabelText("Germinated count"),
    /cannot exceed an exact seed count/,
  );
  expect(posts).toBe(0);

  expectFormSection("Material & location");
  await user.click(screen.getByLabelText("Approximate"));
  expectFormSection("Cultivation");
  await user.type(screen.getByLabelText("Minimum °C"), "30");
  expectFormSection("Cultivation");
  await user.type(screen.getByLabelText("Maximum °C"), "20");
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  await expectInvalidField(
    screen.getByLabelText("Minimum °C"),
    /Minimum temperature cannot be greater/,
  );
  expect(posts).toBe(0);
  expectFormSection("Cultivation");
  await user.clear(screen.getByLabelText("Minimum °C"));
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  await waitFor(() => {
    expect(posts).toBe(1);
  });

  cleanup();
  vi.restoreAllMocks();
  posts = 0;
  mockApi(
    sowingHandler([], (path, init) => {
      if (path === "/api/v1/sowings" && init?.method === "POST") {
        posts += 1;
        return json(sowing({ ...body(init), id: "weighted" }), 201);
      }
      return undefined;
    }),
  );
  const weightUser = await openSowings();
  await weightUser.click(
    await screen.findByRole("button", { name: "New sowing" }),
  );
  expectFormSection("Essentials");
  await pickReference(
    weightUser,
    screen.getByLabelText("SeedLot"),
    /Clitoria ternatea · Blue packet/,
  );
  expectFormSection("Material & location");
  await weightUser.selectOptions(
    screen.getByLabelText("Quantity sown kind"),
    "weight",
  );
  expectFormSection("Material & location");
  await weightUser.type(screen.getByLabelText("Amount"), "2");
  expectFormSection("Notes");
  expectFormSection("Outcome & status");
  await weightUser.type(screen.getByLabelText("Germinated count"), "12");
  expectFormSection("Notes");
  await weightUser.click(screen.getByRole("button", { name: "Record Sowing" }));
  await waitFor(() => {
    expect(posts).toBe(1);
  });
});

test("the single full editor preserves exact values and failed edits, then changes lifecycle", async () => {
  const updates: Record<string, unknown>[] = [];
  let current = sowing();
  let fail = true;
  mockApi(
    sowingHandler([current], (path, init) => {
      if (path === `/api/v1/sowings/${sowingId}` && init?.method === "PUT") {
        updates.push(body(init));
        if (fail) return json({ detail: "failure" }, 500);
        current = sowing({ ...updates.at(-1) });
        return json(current);
      }
      if (
        path === "/api/v1/sowings" &&
        (!init?.method || init.method === "GET")
      )
        return json([current]);
      return undefined;
    }),
  );
  const user = await openSowings();
  await user.click(
    await screen.findByRole("link", { name: /Clitoria ternatea/ }),
  );
  await assertDedicatedDetails();
  await user.click(await screen.findByRole("button", { name: "Actions" }));
  await user.click(screen.getByRole("button", { name: "Edit Sowing" }));
  expect(screen.getByLabelText("Amount")).toHaveValue("20");
  expect(screen.getByLabelText("Minimum °C")).toHaveValue("20.5");
  expectFormSection("Essentials");
  await user.clear(screen.getByLabelText("Sowing label"));
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Sowing label"), "Unsaved correction");
  expectFormSection("Outcome & status");
  await user.selectOptions(screen.getByLabelText("Lifecycle"), "failed");
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not save or refresh",
  );
  expect(screen.getByLabelText("Sowing label")).toHaveValue(
    "Unsaved correction",
  );
  fail = false;
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(
    await screen.findByText("Sowing changes were saved."),
  ).toBeInTheDocument();
  expect(updates.at(-1)).toMatchObject({
    lifecycle: "failed",
    label: "Unsaved correction",
  });
  expect(screen.getAllByText("Failed").length).toBeGreaterThan(0);
});

test("validation, forbidden, and expired-session API failures remain explicit", async () => {
  let mode: "validation" | "forbidden" | "session" = "validation";
  mockApi(
    sowingHandler([], (path, init) => {
      if (path === "/api/v1/sowings" && init?.method === "POST") {
        if (mode === "validation")
          return json(
            {
              detail: [
                {
                  loc: ["body", "quantity", "value"],
                  msg: "Input should be greater than 0",
                  type: "greater_than",
                  ctx: { gt: 0 },
                },
                {
                  loc: ["body", "label"],
                  msg: "String should have at most 200 characters",
                  type: "string_too_long",
                  ctx: { max_length: 200 },
                },
              ],
            },
            422,
          );
        if (mode === "forbidden") return json({ detail: "forbidden" }, 403);
        return json({ detail: "expired" }, 401);
      }
      return undefined;
    }),
  );
  const user = await openSowings();
  await user.click(await screen.findByRole("button", { name: "New sowing" }));
  expectFormSection("Essentials");
  await pickReference(
    user,
    screen.getByLabelText("SeedLot"),
    /Clitoria ternatea · Blue packet/,
  );
  await user.selectOptions(
    screen.getByLabelText("Quantity sown kind"),
    "seed_count",
  );
  await user.type(screen.getByLabelText("Amount"), "5");
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  await expectInvalidField(
    screen.getByLabelText("Sowing label"),
    "Use at most 200 characters.",
  );
  await expectInvalidField(
    screen.getByLabelText("Amount"),
    "Enter a value greater than 0.",
    { focused: false },
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "2 fields need attention",
  );
  mode = "forbidden";
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not authorize",
  );
  mode = "session";
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  expect(
    await screen.findByRole("button", { name: "Sign in" }),
  ).toBeInTheDocument();
  expect(screen.getByText(/session expired/)).toBeInTheDocument();
});

test("desktop Sowing row opens dedicated Details and retains Overview and Lineage", async () => {
  mockApi(sowingHandler([sowing()]));
  const user = await openSowings();
  setViewportMatches(false);
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Open details |Details |Edit ).*Tray A.*Clitoria ternatea/,
    }),
  );
  await assertDedicatedDetails();
  expect(await screen.findByRole("heading", { name: "Tray A" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Lineage" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Overview" })).toBeVisible();
  expect(
    screen.queryByRole("complementary", { name: /Quick preview|inspection/i }),
  ).not.toBeInTheDocument();
});

test("Sowing Details stays dedicated after narrowing and Back returns to the directory", async () => {
  mockApi(sowingHandler([sowing()]));
  const user = await openSowings();
  setViewportMatches(false);
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Open details |Details |Edit ).*Tray A.*Clitoria ternatea/,
    }),
  );
  await assertDedicatedDetails();
  setViewportMatches(true);
  expect(
    screen.queryByRole("complementary", { name: /Quick preview|inspection/i }),
  ).not.toBeInTheDocument();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  expect(
    await screen.findByRole("list", { name: "Sowing collection" }),
  ).toBeVisible();
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Open details |Details |Edit ).*Tray A.*Clitoria ternatea/,
    }),
  );
  await assertDedicatedDetails();
});

test("propagation paths distinguish direct results from retained extracted individuals", async () => {
  const directId = "direct-result";
  const groupId = "source-group";
  const extractedId = "extracted-result";
  mockApi(
    sowingHandler([sowing()], (path) => {
      if (path === `/api/v1/sowings/${sowingId}/propagation-summary`)
        return json({
          sowing_id: sowingId,
          lifecycle: "active",
          germinated_count: 12,
          exact_descendant_count: 1,
          approximate_plant_group_count: 0,
          unknown_plant_group_count: 0,
          plants: [
            {
              id: directId,
              botanical_identity_id: identityId,
              label: "Direct specimen",
              lifecycle: "active",
              originating_plant_group_id: null,
            },
            {
              id: extractedId,
              botanical_identity_id: identityId,
              label: "Historical extraction",
              lifecycle: "reintegrated",
              originating_plant_group_id: groupId,
            },
          ],
          plant_groups: [
            {
              id: groupId,
              botanical_identity_id: identityId,
              label: "Original group",
              lifecycle: "reversed",
              quantity: null,
            },
          ],
        });
      if (path.endsWith("/lineage")) {
        return json({
          subject: {
            kind: "seed_lot",
            id: seedLotId,
            label: "Blue packet",
            lifecycle: "active",
            botanical_identity: {
              id: identityId,
              display_label: "Clitoria ternatea",
            },
          },
          ancestors: [],
        });
      }
      if (path.startsWith(`/api/v1/lineage/sowing/${sowingId}/children`)) {
        return json({
          items: [
            {
              record: {
                kind: "plant",
                id: "direct-plant",
                label: "Direct specimen",
                lifecycle: "active",
              },
              origin: null,
              harvest_conversion: null,
              descendant_count: 0,
            },
            {
              record: {
                kind: "plant_group",
                id: "group-1",
                label: "Original group",
                lifecycle: "reversed",
              },
              origin: null,
              harvest_conversion: null,
              descendant_count: 1,
            },
          ],
          total: 2,
          offset: 0,
          limit: 25,
        });
      }
      return undefined;
    }),
  );
  const user = await openSowings();
  await user.click(
    await screen.findByRole("link", { name: /Tray A.*Clitoria ternatea/s }),
  );
  await assertDedicatedDetails();
  expect(
    screen.queryByRole("region", { name: "Propagation path" }),
  ).not.toBeInTheDocument();
  expect(
    await screen.findByText(/2 plants · 1 plant group/),
  ).toBeInTheDocument();
  await user.click(screen.getByRole("tab", { name: "Lineage" }));
  const ancestors = await screen.findByLabelText("Ancestors");
  expect(
    within(ancestors).getByRole("link", { name: /Blue packet/ }),
  ).toHaveAttribute("href", `#/seeds/${seedLotId}?tab=lineage`);
  const recorded = await screen.findByLabelText("Derivatives");
  expect(
    within(recorded).getByRole("link", { name: /Direct specimen/ }),
  ).toHaveAttribute("href", "#/plants/direct-plant?tab=lineage");
  expect(
    within(recorded).getByRole("link", { name: /Original group/ }),
  ).toHaveAttribute("href", "#/plant-groups/group-1?tab=lineage");
});

test("BULK-001 Sowing selection excludes completed records and resets with filters", async () => {
  mockApi(
    sowingHandler([
      sowing(),
      sowing({
        id: "completed",
        label: "Completed tray",
        lifecycle: "completed",
      }),
    ]),
  );
  const user = await openSowings();
  await selectDirectoryFilter(user, "Lifecycle", "all");
  await user.click(screen.getByRole("button", { name: "Select items" }));
  await user.click(screen.getByRole("button", { name: "Select visible" }));
  expect(screen.getByText("1 selected")).toBeVisible();
  expect(
    screen.getByRole("checkbox", { name: /Completed tray/ }),
  ).toBeDisabled();
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    "2 items",
  );
  await selectDirectoryFilter(user, "Lifecycle", "active");
  expect(screen.getByLabelText("Directory results")).toHaveTextContent(
    "1 item",
  );
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
});

test("detail Sowing edit opens a dialog, guards dismissal, traps focus and returns to its trigger", async () => {
  mockApi(sowingHandler([sowing()]));
  window.history.replaceState(null, "", `#/sowings/${sowingId}`);
  setViewportMatches(false);
  const user = userEvent.setup();
  render(<App />);
  const trigger = await screen.findByRole("button", { name: "Edit Sowing" });
  const oldHash = window.location.hash;
  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Edit Sowing" });
  expect(document.querySelector(".collection-context-page")).toHaveAttribute(
    "inert",
  );
  const first = within(dialog).getByRole("link", {
    name: "Sowings",
  });
  expect(first).toHaveFocus();
  await user.keyboard("{Shift>}{Tab}{/Shift}");
  expect(
    within(dialog).getByRole("button", { name: "Save changes" }),
  ).toHaveFocus();
  await user.keyboard("{Tab}");
  expect(first).toHaveFocus();
  const label = within(dialog).getByLabelText("Sowing label");
  const before = (label as HTMLInputElement).value;
  await user.type(label, " draft");
  const keepEditing = async () => {
    const discard = await screen.findByRole("dialog", {
      name: "Discard unsaved sowing changes?",
    });
    await user.click(
      within(discard).getByRole("button", { name: "Continue editing" }),
    );
    expect(label).toHaveValue(before + " draft");
  };
  await user.keyboard("{Escape}");
  await keepEditing();
  // Backdrop uses the same guard.
  vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
    left: 100,
    top: 100,
    right: 1060,
    bottom: 800,
    width: 960,
    height: 700,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  });
  fireEvent.click(dialog, { clientX: 20, clientY: 20 });
  await keepEditing();
  expect(window.location.hash).toContain("tab=edit");
  act(() => {
    window.history.back();
  });
  await keepEditing();
  await waitFor(() => {
    expect(window.location.hash).toContain("tab=edit");
  });
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await user.click(
    within(
      await screen.findByRole("dialog", {
        name: "Discard unsaved sowing changes?",
      }),
    ).getByRole("button", { name: "Discard changes" }),
  );
  await waitFor(() => {
    expect(window.location.hash).toBe(oldHash);
  });
  expect(
    screen.queryByRole("dialog", { name: "Edit Sowing" }),
  ).not.toBeInTheDocument();
  await waitFor(() => {
    expect(trigger).toHaveFocus();
  });
});

test.each(["tab=edit", "action=edit"])(
  "direct Sowing edit %s opens a dialog over the detail page with dirty Cancel",
  async (query) => {
    mockApi(sowingHandler([sowing()]));
    window.history.replaceState(null, "", `#/sowings/${sowingId}?${query}`);
    const user = userEvent.setup();
    render(<App />);
    const dialog = await screen.findByRole("dialog", { name: "Edit Sowing" });
    const label = await within(dialog).findByLabelText("Sowing label");
    expect(
      screen.getByRole("heading", { level: 1, name: "Tray A", hidden: true }),
    ).toBeInTheDocument();
    expect(
      document.querySelector(".edit-workspace-fallback"),
    ).not.toBeInTheDocument();
    await user.type(label, " draft");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const discard = await screen.findByRole("dialog", {
      name: "Discard unsaved sowing changes?",
    });
    await user.click(
      within(discard).getByRole("button", { name: "Continue editing" }),
    );
    expect((label as HTMLInputElement).value).toContain("draft");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await user.click(
      within(
        await screen.findByRole("dialog", {
          name: "Discard unsaved sowing changes?",
        }),
      ).getByRole("button", { name: "Discard changes" }),
    );
    expect(
      await screen.findByRole("button", { name: "Edit Sowing" }),
    ).toBeVisible();
    expect(window.location.hash).toBe(`#/sowings/${sowingId}`);
  },
);

test.each(["overview", "lineage"])(
  "Back from clean Sowing edit retains the %s detail tab and trigger",
  async (tab) => {
    mockApi(sowingHandler([sowing()]));
    window.history.replaceState(null, "", `#/sowings/${sowingId}?tab=${tab}`);
    const user = userEvent.setup();
    render(<App />);
    const trigger = await screen.findByRole("button", { name: "Edit Sowing" });
    await user.click(trigger);
    expect(screen.getByRole("dialog", { name: "Edit Sowing" })).toBeVisible();
    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(
      screen.getByRole("tab", {
        name: tab === "overview" ? "Overview" : "Lineage",
      }),
    ).toHaveAttribute("aria-selected", "true");
    expect(trigger).toHaveFocus();
  },
);

test("direct Sowing edit waits for the routed record before loading its draft", async () => {
  const first = sowing({ label: "First record" });
  const second = sowing({ id: "second-record", label: "Second record" });
  mockApi(sowingHandler([first, second]));
  window.history.replaceState(null, "", `#/sowings/${sowingId}?tab=edit`);
  render(<App />);
  expect(await screen.findByLabelText("Sowing label")).toHaveValue(
    "First record",
  );
  act(() => {
    window.location.hash = "/sowings/second-record?tab=edit";
  });
  await waitFor(() => {
    expect(screen.getByLabelText("Sowing label")).toHaveValue("Second record");
  });
});

test("saving Sowing edit retains its detail tab and connected focus trigger across a new revision", async () => {
  let current = sowing();
  const custom: Handler = (path, init) => {
    if (path === `/api/v1/sowings/${sowingId}` && init?.method === "PUT") {
      current = sowing({ ...body(init), updated_at: "2026-10-16T12:30:00Z" });
      return json(current);
    }
    if (path === "/api/v1/sowings" && (!init?.method || init.method === "GET"))
      return json([current]);
    return undefined;
  };
  mockApi(sowingHandler([current], custom));
  window.history.replaceState(null, "", `#/sowings/${sowingId}?tab=lineage`);
  const user = userEvent.setup();
  render(<App />);
  const trigger = await screen.findByRole("button", { name: "Edit Sowing" });
  await user.click(trigger);
  const label = screen.getByLabelText("Sowing label");
  await user.clear(label);
  await user.type(label, "Saved correction");
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Sowing changes were saved.");
  await waitFor(() => {
    expect(trigger).toHaveFocus();
  });
  expect(trigger.isConnected).toBe(true);
  expect(screen.getByRole("tab", { name: "Lineage" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(
    screen.getByRole("heading", { name: "Saved correction" }),
  ).toBeVisible();
});

test("Sowing row retains germination, direct commands and creation-only menu", async () => {
  mockApi(sowingHandler([sowing()]));
  const user = await openSowings();
  setViewportMatches(false);
  const row = await screen.findByRole("link", {
    name: /^(?!Create or record for |Open details |Details |Edit ).*Tray A.*Clitoria ternatea/,
  });
  expect(row).not.toHaveTextContent("Blue packet");
  expect(row).not.toHaveTextContent(location.display_path);
  expect(row).toHaveTextContent("germinated");
  expect(screen.getByRole("link", { name: /Tray A/ })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Edit Tray A" }),
  ).not.toBeInTheDocument();
  const trigger = screen.getByRole("button", {
    name: "Create or record for Tray A",
  });
  await user.click(trigger);
  const menu = screen.getByRole("group", {
    name: "Create or record for Tray A menu",
  });
  expect(
    within(menu).queryByRole("button", { name: /Details|Edit/ }),
  ).not.toBeInTheDocument();
  expect(
    within(menu).getByRole("link", { name: "Create plant from Tray A" }),
  ).toHaveAttribute(
    "href",
    `#/plants?action=from-sowing&sowing=${sowing().id}&kind=plant`,
  );
  expect(
    within(menu).getByRole("link", { name: "Create plant group from Tray A" }),
  ).toHaveAttribute(
    "href",
    `#/plants?action=from-sowing&sowing=${sowing().id}&kind=group`,
  );
  expect(
    within(menu).getByRole("link", { name: "Record germination for Tray A" }),
  ).toHaveAttribute("href", `#/sowings/${sowing().id}?tab=germination`);
  await user.keyboard("{Escape}");
  expect(trigger).toHaveFocus();
  await user.click(screen.getByRole("link", { name: /Tray A/ }));
  await assertDedicatedDetails();
  expect(await screen.findByRole("heading", { name: "Tray A" })).toBeVisible();
  expect(screen.getAllByText(/Blue packet/).length).toBeGreaterThan(0);
  expect(
    screen.getAllByText(location.display_path, { exact: false }).length,
  ).toBeGreaterThan(0);
});

test("old Sowing propagation URL opens the canonical Lineage tab and empty summary", async () => {
  mockApi(
    sowingHandler([sowing()], (path) => {
      if (path.endsWith("/propagation-summary"))
        return json({
          plants: [],
          plant_groups: [],
          exact_descendant_count: 0,
          approximate_plant_group_count: 0,
          unknown_plant_group_count: 0,
        });
      if (path.endsWith("/lineage"))
        return json({
          subject: {
            kind: "seed_lot",
            id: seedLotId,
            label: "Blue packet",
            lifecycle: "active",
            botanical_identity: {
              id: identityId,
              display_label: "Clitoria ternatea",
            },
          },
          ancestors: [],
        });
      if (path.startsWith(`/api/v1/lineage/sowing/${sowingId}/children`))
        return json({ items: [], total: 0, offset: 0, limit: 25 });
      return undefined;
    }),
  );
  window.location.hash = `#/sowings/${sowingId}?tab=propagation`;
  render(<App />);
  expect(await screen.findByRole("tab", { name: "Lineage" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(window.location.hash).toBe(`#/sowings/${sowingId}?tab=lineage`);
  const path = await screen.findByLabelText("Ancestors");
  expect(
    within(path).getByRole("link", { name: /Blue packet/ }),
  ).toHaveAttribute("href", `#/seeds/${seedLotId}?tab=lineage`);
});

test("Sowing Details offers Undo creation in its header without an inline operation panel", async () => {
  mockApi(
    sowingHandler([sowing()], (path) =>
      path.endsWith("/creation-reversal")
        ? json({
            status: "blocked",
            reasons: [
              {
                code: "downstream_lineage",
                message: "A descendant depends on this Sowing.",
                entity_type: "plant",
                entity_id: "child",
              },
            ],
            retained_observation_ids: [],
          })
        : undefined,
    ),
  );
  const user = await openSowings();
  await user.click(
    await screen.findByRole("link", { name: /Tray A.*Clitoria ternatea/s }),
  );
  await assertDedicatedDetails();
  const more = screen.getByRole("button", { name: "Actions" });
  expect(more.closest(".record-header")).toBeInTheDocument();
  expect(screen.queryByText(/Creation operation/)).not.toBeInTheDocument();
  await user.click(more);
  await user.click(screen.getByRole("menuitem", { name: "Undo creation" }));
  const dialog = screen.getByRole("dialog", { name: "Undo sowing creation" });
  expect(
    await within(dialog).findByText("A descendant depends on this Sowing."),
  ).toBeVisible();
  expect(
    within(dialog).getByRole("link", { name: "Open related item" }),
  ).toHaveAttribute("href", "#/plants/child");
});

test.each([false, true])(
  "New Sowing Back uses Sowings as parent (Dashboard entry=%s)",
  async (fromDashboard) => {
    mockApi(sowingHandler([sowing()]));
    const user = fromDashboard ? userEvent.setup() : await openSowings();
    if (fromDashboard) {
      render(<App />);
      await screen.findByRole("heading", { name: "Today" });
      await user.click(
        within(
          screen.getByRole("navigation", { name: "Mobile primary navigation" }),
        ).getByRole("link", { name: "Collection" }),
      );
      await user.click(await screen.findByRole("link", { name: "New sowing" }));
    } else await user.click(screen.getByRole("button", { name: "New sowing" }));
    await screen.findByRole("heading", { name: "Record Sowing" });
    expect(window.location.hash).toBe("#/sowings?action=create");
    await browserBack();
    await waitFor(() => {
      expect(
        document.querySelector(".ui-directory-records"),
      ).toBeInTheDocument();
    });
    expect(window.location.hash).toBe("#/sowings");
    expect(
      await screen.findByRole("button", { name: "New sowing" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Record Sowing" }),
    ).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "New sowing" })).toHaveFocus();
    });
  },
);

test("identity-scoped Sowings uses the actual SeedLot identity and retains text search", async () => {
  const own = sowing();
  const other = sowing({
    id: "01900000-0000-7000-8000-000000000599",
    label: "Tray B",
    seed_lot: {
      ...own.seed_lot,
      botanical_identity_id: "01900000-0000-7000-8000-000000000199",
    },
  });
  mockApi(sowingHandler([own, other]));
  const hash = `#/sowings?identity_id=${identityId}&lifecycle=all&q=Tray`;
  window.history.replaceState(null, "", hash);
  const user = userEvent.setup();
  render(<App />);
  expect(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Tray A/,
    }),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Tray B/,
    }),
  ).toBeNull();
  await user.click(
    screen.getByRole("button", { name: "Remove botanical identity filter" }),
  );
  expect(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Tray B/,
    }),
  ).toBeVisible();
  expect(window.location.hash).toContain("q=Tray");
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  await waitFor(() => {
    expect(
      screen.queryByRole("link", {
        name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Tray B/,
      }),
    ).toBeNull();
  });
  expect(window.location.hash).toBe(hash);
  expect(
    screen.getByRole("button", { name: "Remove botanical identity filter" }),
  ).toHaveTextContent(identity.display_label);
  await browserForward();
  expect(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Tray B/,
    }),
  ).toBeVisible();
  expect(window.location.hash).not.toContain("identity_id=");
  expect(window.location.hash).toContain("q=Tray");
  await browserBack();
  await waitFor(() => {
    expect(
      screen.queryByRole("link", {
        name: /^(?!Create or record for |Create or record for |Open details |Preview |Details |Edit ).*Tray B/,
      }),
    ).toBeNull();
  });
  expect(window.location.hash).toBe(hash);
});

test("Sowing Gallery Details and browser Back preserve search and presentation", async () => {
  mockApi(sowingHandler([sowing()]));
  const user = await openSowings();
  setViewportMatches(false);
  await user.type(screen.getByLabelText("Search Sowings"), "Tray");
  await user.click(screen.getByRole("button", { name: "Gallery" }));
  await user.click(
    await screen.findByRole("link", {
      name: /^(?!Create or record for |Open details |Details |Edit ).*Tray A.*Clitoria ternatea/,
    }),
  );
  await assertDedicatedDetails();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  expect(await screen.findByRole("button", { name: "List" })).toBeVisible();
  expect(screen.getByLabelText("Search Sowings")).toHaveValue("Tray");
  expect(
    screen.queryByRole("complementary", { name: /Quick preview|inspection/i }),
  ).not.toBeInTheDocument();
});

/** Assert the dedicated route and exclusive list/detail rendering boundary. */
async function assertDedicatedDetails() {
  await waitFor(() => {
    expect(window.location.hash).toMatch(
      /^#\/(seeds|sowings|plants|plant-groups)\//,
    );
    expect(
      document.querySelector(".ui-record-detail-workspace"),
    ).toBeInTheDocument();
    expect(
      document.querySelector(".ui-directory-records"),
    ).not.toBeInTheDocument();
  });
}

test("Sowing row navigation never appends Details and supports a second record after Back", async () => {
  mockApi(
    sowingHandler([sowing(), sowing({ id: "other-sowing", label: "Tray B" })]),
  );
  const user = await openSowings();
  await user.click(
    screen.getByRole("link", {
      name: /^(?!Create or record for |Open details |Details |Edit ).*Tray A.*Clitoria/,
    }),
  );
  await assertDedicatedDetails();
  await browserBack();
  await waitFor(() => {
    expect(document.querySelector(".ui-directory-records")).toBeInTheDocument();
  });
  const list = await screen.findByRole("list", { name: "Sowing collection" });
  await user.click(
    within(list).getByRole("link", {
      name: /^(?!Create or record for |Open details |Details |Edit ).*Tray B.*Clitoria/,
    }),
  );
  await assertDedicatedDetails();
  expect(window.location.hash).toContain("other-sowing");
  expect(await screen.findByRole("heading", { name: "Tray B" })).toBeVisible();
});

test("Sowing Details focuses its title and browser Back restores the opened row", async () => {
  mockApi(sowingHandler([sowing()]));
  const user = await openSowings();
  await user.click(await screen.findByRole("link", { name: /Tray A/ }));
  await waitFor(() => {
    expect(screen.getByRole("heading", { name: "Tray A" })).toHaveFocus();
  });
  await browserBack();
  await waitFor(() => {
    expect(
      within(screen.getByRole("list", { name: "Sowing collection" })).getByRole(
        "link",
        {
          name: /^(?!Create or record for |Open details |Details |Edit ).*Tray A.*Clitoria ternatea/,
        },
      ),
    ).toHaveFocus();
  });
});

test("an incomplete Sowing date is refused and never posted", async () => {
  const posts: unknown[] = [];
  mockApi(
    sowingHandler([], (path, init) => {
      if (path === "/api/v1/sowings" && init?.method === "POST") {
        posts.push(body(init));
        return json(sowing({ id: "never" }), 201);
      }
      return undefined;
    }),
  );
  const user = await openSowings();
  await user.click(await screen.findByRole("button", { name: "New sowing" }));
  expectFormSection("Essentials");
  await pickReference(
    user,
    screen.getByLabelText("SeedLot"),
    /Clitoria ternatea · Blue packet/,
  );
  expectFormSection("Essentials");
  await user.selectOptions(
    screen.getByLabelText("Sowing date precision"),
    "month",
  );
  expectFormSection("Essentials");
  await user.type(screen.getByLabelText("Year"), "2024");
  expectFormSection("Notes");
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  expect(
    (await screen.findAllByText(/Sowing date is incomplete/)).length,
  ).toBeGreaterThan(0);
  expect(screen.getByLabelText("Month")).toHaveValue(null);
  expect(posts).toHaveLength(0);
});

test("switching direct edit records clears a half-typed date and shows each stored date", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  const first = sowing({ label: "First record", sowing_date: null });
  const second = sowing({
    id: "second-record",
    label: "Second record",
    sowing_date: null,
  });
  const third = sowing({
    id: "third-record",
    label: "Third record",
    sowing_date: { precision: "year", year: 2019 },
  });
  mockApi(sowingHandler([first, second, third]));
  window.history.replaceState(null, "", `#/sowings/${sowingId}?tab=edit`);
  const user = userEvent.setup();
  render(<App />);
  expect(await screen.findByLabelText("Sowing label")).toHaveValue(
    "First record",
  );
  // The edit dialog commits closed and opens in a passive effect (showModal). Label
  // queries already match its fields, but role queries such as the section tabs only
  // see them once the dialog is open, so wait for the accessible dialog first.
  await screen.findByRole("dialog", { name: "Edit Sowing" });
  expectFormSection("Essentials");
  await user.selectOptions(
    screen.getByLabelText("Sowing date precision"),
    "month",
  );
  await user.type(screen.getByLabelText("Year"), "2024");
  act(() => {
    window.location.hash = "/sowings/second-record?tab=edit";
  });
  await user.click(
    within(
      await screen.findByRole("dialog", {
        name: "Discard unsaved sowing changes?",
      }),
    ).getByRole("button", { name: "Discard changes" }),
  );
  await waitFor(() => {
    expect(screen.getByLabelText("Sowing label")).toHaveValue("Second record");
  });
  // The other record's unknown date opens as unknown, not as the fragment typed before.
  expect(screen.getByLabelText("Sowing date precision")).toHaveValue("");
  expect(screen.queryByLabelText("Year")).not.toBeInTheDocument();
  act(() => {
    window.location.hash = "/sowings/third-record?tab=edit";
  });
  await waitFor(() => {
    expect(screen.getByLabelText("Sowing label")).toHaveValue("Third record");
  });
  expect(screen.getByLabelText("Sowing date precision")).toHaveValue("year");
  expect(screen.getByLabelText("Year")).toHaveValue(2019);
  expect(screen.queryByLabelText("Month")).not.toBeInTheDocument();
});

test("a half-typed date on an unknown-date Sowing counts as an unsaved change", async () => {
  mockApi(sowingHandler([sowing({ sowing_date: null })]));
  window.history.replaceState(null, "", `#/sowings/${sowingId}`);
  setViewportMatches(false);
  const user = userEvent.setup();
  render(<App />);
  const trigger = await screen.findByRole("button", { name: "Edit Sowing" });
  await user.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Edit Sowing" });
  // Untouched: closes without asking.
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("dialog", { name: "Discard unsaved sowing changes?" }),
  ).not.toBeInTheDocument();
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit Sowing" }),
    ).not.toBeInTheDocument();
  });
  await user.click(trigger);
  const reopened = screen.getByRole("dialog", { name: "Edit Sowing" });
  expect(reopened).not.toBe(dialog);
  await user.selectOptions(
    within(reopened).getByLabelText("Sowing date precision"),
    "month",
  );
  await user.type(within(reopened).getByLabelText("Year"), "2024");
  await user.keyboard("{Escape}");
  await user.click(
    within(
      await screen.findByRole("dialog", {
        name: "Discard unsaved sowing changes?",
      }),
    ).getByRole("button", { name: "Continue editing" }),
  );
  expect(within(reopened).getByLabelText("Year")).toHaveValue(2024);
  await user.click(within(reopened).getByRole("button", { name: "Cancel" }));
  await user.click(
    within(
      await screen.findByRole("dialog", {
        name: "Discard unsaved sowing changes?",
      }),
    ).getByRole("button", { name: "Discard changes" }),
  );
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit Sowing" }),
    ).not.toBeInTheDocument();
  });
  // Reopening shows the stored unknown date, not the discarded fragment.
  await user.click(trigger);
  expect(screen.getByLabelText("Sowing date precision")).toHaveValue("");
  expect(screen.queryByLabelText("Year")).not.toBeInTheDocument();
});

test("UI-POLISH-008 R5: germination Align runs only after click + confirm and refreshes header counts", async () => {
  let current = sowing({ germinated_count: 12 });
  let putCalls = 0;
  let lastPutBody: Record<string, unknown> | null = null;
  mockApi(
    sowingHandler([current], (path, init) => {
      if (path === `/api/v1/sowings/${sowingId}/germination`) {
        return json({
          sowing_id: sowingId,
          observations: [
            {
              id: "obs-1",
              sowing_id: sowingId,
              observed_on: "2026-04-14",
              newly_germinated_count: 8,
              notes: null,
              created_at: "2026-04-14T10:00:00Z",
              updated_at: "2026-04-14T10:00:00Z",
            },
          ],
          summary: {
            observed_cumulative_count: 8,
            observation_count: 1,
            first_germination_date: "2026-04-14",
            last_germination_date: "2026-04-14",
            days_to_first_germination: 10,
            sown_seed_count: 20,
            observed_germination_rate: 0.4,
            t50_days: null,
            simple_germinated_count: current.germinated_count,
            cumulative_series: [
              {
                observed_on: "2026-04-14",
                days_since_sowing: 10,
                newly_germinated_count: 8,
                cumulative_count: 8,
                cumulative_rate: 0.4,
              },
            ],
          },
        });
      }
      if (path === `/api/v1/sowings/${sowingId}` && init?.method === "PUT") {
        putCalls += 1;
        lastPutBody = body(init);
        current = sowing({
          ...current,
          germinated_count: Number(lastPutBody.germinated_count),
          updated_at: "2026-04-15T12:00:00Z",
        });
        return json(current);
      }
      if (
        path === `/api/v1/sowings/${sowingId}` &&
        (!init?.method || init.method === "GET")
      ) {
        return json(current);
      }
      return undefined;
    }),
  );
  window.history.replaceState(
    null,
    "",
    `#/sowings/${sowingId}?tab=germination`,
  );
  const user = userEvent.setup();
  render(<App />);
  const alignBtn = await screen.findByRole("button", { name: "Align" });
  expect(putCalls).toBe(0);

  // Cancel leaves backend untouched.
  await user.click(alignBtn);
  const confirmDialog = screen.getByRole("dialog", {
    name: "Align germinated total?",
  });
  await user.click(
    within(confirmDialog).getByRole("button", { name: "Cancel" }),
  );
  expect(putCalls).toBe(0);

  // Confirm calls PUT with observedTotal (8) and refreshes header counts.
  await user.click(alignBtn);
  const confirmDialog2 = screen.getByRole("dialog", {
    name: "Align germinated total?",
  });
  await user.click(
    within(confirmDialog2).getByRole("button", { name: "Align total" }),
  );
  await waitFor(() => {
    expect(putCalls).toBe(1);
  });
  expect(lastPutBody).toMatchObject({ germinated_count: 8 });
  // Switch back to Overview and confirm header stat shows aligned count (8).
  await user.click(screen.getByRole("tab", { name: "Overview" }));
  expect(await screen.findByText("8")).toBeVisible();
});

test("UI-POLISH-008: Sowing Actions menu puts Delete last after separator and tab switch uses replaceState", async () => {
  mockApi(sowingHandler([sowing()]));
  window.history.replaceState(null, "", `#/sowings/${sowingId}`);
  const user = userEvent.setup();
  render(<App />);
  const actionsBtn = await screen.findByRole("button", { name: "Actions" });
  await user.click(actionsBtn);
  const items = screen.getAllByRole("menuitem");
  const last = items[items.length - 1];
  expect(last).toHaveTextContent(/Delete/i);
  expect(screen.getByRole("separator")).toBeInTheDocument();

  const pushSpy = vi.spyOn(window.history, "pushState");
  const replaceSpy = vi.spyOn(window.history, "replaceState");
  const recordTablist = screen.getByRole("tablist", {
    name: "Sections",
  });
  await user.click(
    within(recordTablist).getByRole("tab", { name: "Activity" }),
  );
  expect(pushSpy).not.toHaveBeenCalled();
  expect(replaceSpy).toHaveBeenCalled();
  expect(window.location.hash).toBe(`#/sowings/${sowingId}?tab=activity`);
});

test("a deleted Sowing's address shows Sowing not found with directory and search recovery (UX-30)", async () => {
  window.history.replaceState(
    null,
    "",
    "#/sowings/01900000-0000-7000-8000-000000009999",
  );
  mockApi(sowingHandler([sowing()]));
  render(<App />);
  expect(
    await screen.findByRole(
      "heading",
      { level: 1, name: "Sowing not found" },
      { timeout: 10_000 },
    ),
  ).toBeVisible();
  expect(
    screen.getByText("This sowing no longer exists or was deleted."),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Back to Sowings" })).toHaveAttribute(
    "href",
    "#/sowings",
  );
  expect(
    screen.getByRole("link", { name: "Search the collection" }),
  ).toHaveAttribute("href", "#/dashboard?kind=sowing");
});

test("a refusal about one Sowing value marks that value", async () => {
  mockApi(
    sowingHandler([], (path, init) =>
      path === "/api/v1/sowings" && init?.method === "POST"
        ? json(
            {
              detail: {
                code: "location_not_found",
                message: "Location not found",
              },
            },
            404,
          )
        : undefined,
    ),
  );
  const user = await openSowings();
  await user.click(await screen.findByRole("button", { name: "New sowing" }));
  await pickReference(
    user,
    screen.getByLabelText("SeedLot"),
    /Clitoria ternatea · Blue packet/,
  );
  await user.click(screen.getByRole("button", { name: "Record Sowing" }));
  await expectInvalidField(
    screen.getByLabelText("Current location"),
    "Location not found",
  );
});
