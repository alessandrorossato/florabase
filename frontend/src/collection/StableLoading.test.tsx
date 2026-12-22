import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AcquisitionsScreen } from "../acquisitions/AcquisitionsScreen";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { SupplierScreen } from "../suppliers/SupplierScreen";
import { acquireTestAuth } from "../test/auth";
import { WorkspaceHome } from "../workspaces/WorkspaceHome";
import { clearDashboardCache, type DashboardResponse } from "./api";
import { DashboardOverview } from "./DashboardScreen";
import { emptyOverview } from "./dashboardFixtures";

/**
 * ASYNC-STATE-001 on real screens: Today, a workspace home, a directory and a record. Each request
 * waits until the test answers it, so every state between "asked" and "answered" is checked.
 */
interface Pending {
  path: string;
  answer: (body: unknown, status?: number) => void;
}
let auth: AuthContextValue;
let pending: Pending[] = [];

beforeEach(async () => {
  auth = { ...(await acquireTestAuth()).auth, sessionExpired: vi.fn() };
  pending = [];
  clearDashboardCache();
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const path =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    return new Promise<Response>((resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"));
      });
      pending.push({
        path,
        answer: (body, status = 200) => {
          resolve(
            new Response(JSON.stringify(body), {
              status,
              headers: { "Content-Type": "application/json" },
            }),
          );
        },
      });
    });
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

/** The newest unanswered request for a path. */
async function asked(path: string): Promise<Pending> {
  return vi.waitFor(() => {
    const found = pending.findLast((request) => request.path.includes(path));
    if (!found) throw new Error(`No request for ${path}`);
    pending = pending.filter((request) => request !== found);
    return found;
  });
}

function mount(ui: ReactElement) {
  const wrap = (next: ReactElement) => (
    <AuthContext.Provider value={auth}>{next}</AuthContext.Provider>
  );
  const view = render(wrap(ui));
  return {
    show: (next: ReactElement) => {
      view.rerender(wrap(next));
    },
    /** A new session callback makes every screen read again, like a return to the app. */
    readAgain: () => {
      auth = { ...auth, sessionExpired: vi.fn() };
      view.rerender(wrap(ui));
    },
  };
}

const stale = "Could not refresh. This may be out of date.";
const today = (plants: number): DashboardResponse => ({
  counts: {
    active_plants: plants,
    active_plant_groups: 1,
    active_seed_lots: 2,
    active_sowings: 3,
    botanical_identities: 4,
    events: 5,
  },
  recent_events: [],
  overview: emptyOverview,
});

test("Today draws its panels at once, keeps its numbers when a refresh fails and recovers", async () => {
  const user = userEvent.setup();
  const view = mount(<DashboardOverview />);
  const snapshot = screen.getByRole("region", { name: "Collection snapshot" });
  expect(
    screen.getByRole("region", { name: "Recent activity" }),
  ).toBeInTheDocument();
  expect(within(snapshot).queryByText(/\d/)).toBeNull();
  (await asked("/dashboard")).answer(today(17));
  expect(
    await screen.findByRole("link", { name: "Individual Plants: 17" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Collection snapshot" })).toBe(
    snapshot,
  );

  view.readAgain();
  expect(
    screen.getByRole("link", { name: "Individual Plants: 17" }),
  ).toBeInTheDocument();
  (await asked("/dashboard")).answer({}, 500);
  expect(await screen.findByText(stale)).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Individual Plants: 17" }),
  ).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "Retry" }));
  (await asked("/dashboard")).answer(today(18));
  expect(
    await screen.findByRole("link", { name: "Individual Plants: 18" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(stale)).toBeNull();
});

test("Today shows the numbers of an earlier visit while it asks again", async () => {
  mount(<DashboardOverview />);
  (await asked("/dashboard")).answer(today(17));
  await screen.findByRole("link", { name: "Individual Plants: 17" });
  cleanup();
  mount(<DashboardOverview />);
  expect(
    screen.getByRole("link", { name: "Individual Plants: 17" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/^Loading/)).toBeNull();
});

test("a workspace home keeps its sections and the counts that arrived when another part fails", async () => {
  mount(<WorkspaceHome id="sourcing" />);
  const list = screen.getByRole("list", { name: "Sourcing sections" });
  expect(within(list).getAllByRole("listitem").length).toBeGreaterThan(1);
  // No count is invented while the counts are on their way.
  expect(within(list).queryByText(/^\d/)).toBeNull();
  (await asked("/suppliers")).answer({}, 500);
  (await asked("/dashboard")).answer(today(17));
  (await asked("/orders")).answer({ items: [], total: 6, offset: 0, limit: 1 });
  await waitFor(() => {
    expect(within(list).getByText("6")).toBeInTheDocument();
  });
  expect(
    await screen.findByText(
      "Some counts could not be loaded; the others are up to date.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByRole("list", { name: "Sourcing sections" })).toBe(list);
  expect(screen.getByRole("button", { name: "Retry counts" })).toBeEnabled();
});

const supplier = (id: string, name: string) => ({
  id,
  name,
  kind: "nursery",
  website: null,
  email: null,
  phone: null,
  notes: null,
  retired_at: null,
  created_at: "2026-10-05T10:00:00Z",
  updated_at: "2026-10-05T10:00:00Z",
  primary_photo: null,
  usage_counts: {
    seed_lots_active: 0,
    seed_lots_total: 0,
    plants_active: 0,
    plants_total: 0,
    plant_groups_active: 0,
    plant_groups_total: 0,
    direct_records_active: 0,
    direct_records_total: 0,
  },
});

test("a directory draws a frame, keeps its rows when a refresh fails and offers Retry", async () => {
  const user = userEvent.setup();
  const view = mount(<SupplierScreen />);
  expect(screen.getByText("Loading suppliers…")).toHaveAttribute(
    "role",
    "status",
  );
  expect(document.querySelector(".ui-skeleton")).toHaveAttribute(
    "aria-hidden",
    "true",
  );
  (await asked("/suppliers")).answer([supplier("a", "Alpine nursery")]);
  const row = await screen.findByRole("link", { name: /Alpine nursery/ });
  expect(document.querySelector(".ui-skeleton")).toBeNull();

  view.readAgain();
  expect(row).toBeInTheDocument();
  (await asked("/suppliers")).answer({}, 500);
  expect(await screen.findByText(stale)).toBeInTheDocument();
  expect(row).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Retry" }));
  (await asked("/suppliers")).answer([supplier("b", "Bay nursery")]);
  expect(
    await screen.findByRole("link", { name: /Bay nursery/ }),
  ).toBeInTheDocument();
  expect(screen.queryByText(stale)).toBeNull();
});

test("a directory that never loaded says so and offers Retry", async () => {
  const user = userEvent.setup();
  mount(<SupplierScreen />);
  (await asked("/suppliers")).answer({}, 500);
  await user.click(
    await screen.findByRole("button", { name: "Retry directory" }),
  );
  (await asked("/suppliers")).answer([supplier("a", "Alpine nursery")]);
  expect(
    await screen.findByRole("link", { name: /Alpine nursery/ }),
  ).toBeInTheDocument();
});

const acquisition = (id: string, number: string) => ({
  id,
  accession_number: number,
  provenance_type: "W",
  received_on: { precision: "year", year: 2026 },
  collector: `Collector of ${number}`,
  collector_number: null,
  permit_reference: null,
  notes: null,
  material_count: 0,
  materials: [],
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
});

test("a record never shows the previous record's data, not even while the next one loads or fails", async () => {
  const view = mount(<AcquisitionsScreen initialId="a" />);
  expect(screen.getByText("Loading acquisition…")).toBeInTheDocument();
  (await asked("/acquisitions/a")).answer(acquisition("a", "2026-0001"));
  expect(
    await screen.findByRole("heading", { level: 1, name: "2026-0001" }),
  ).toBeInTheDocument();

  view.show(<AcquisitionsScreen initialId="b" />);
  expect(screen.queryByText(/2026-0001/)).toBeNull();
  expect(screen.getByText("Loading acquisition…")).toBeInTheDocument();
  (await asked("/acquisitions/b")).answer({}, 500);
  expect(
    await screen.findByRole("button", { name: "Retry" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/2026-0001/)).toBeNull();
});

test("a Supplier record keeps its data after a failed refresh and never shows another Supplier", async () => {
  const detail = (id: string, name: string) => ({
    ...supplier(id, name),
    seed_lots: [],
    plants: [],
    plant_groups: [],
    recent_acquisitions: [],
  });
  window.history.replaceState(null, "", "#/suppliers/a");
  const view = mount(<SupplierScreen initialId="a" />);
  (await asked("/suppliers/a")).answer(detail("a", "Alpine nursery"));
  await screen.findByRole("heading", { level: 1, name: "Alpine nursery" });
  view.readAgain();
  (await asked("/suppliers/a")).answer({}, 500);
  expect(await screen.findByText(stale)).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { level: 1, name: "Alpine nursery" }),
  ).toBeInTheDocument();

  window.history.replaceState(null, "", "#/suppliers/b");
  view.show(<SupplierScreen initialId="b" />);
  expect(
    screen.queryByRole("heading", { level: 1, name: "Alpine nursery" }),
  ).toBeNull();
  expect(screen.queryByText(stale)).toBeNull();
});
