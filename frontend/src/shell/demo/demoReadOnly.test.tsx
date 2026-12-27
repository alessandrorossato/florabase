import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { App } from "../../App";
import { defaultTestSession } from "../../test/auth";
import collection from "../../test/demoCollection.json";
import { DEMO_TOUR_DISMISSED_KEY } from "./tourSteps";

/** A small collection as the API returns it, one record of each kind. */
const answers: Record<string, unknown> = collection;
const writes = vi.fn();
const id = (n: number) =>
  `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function openApp(demo: boolean, hash = "#/dashboard") {
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const request =
      input instanceof Request
        ? input
        : new Request(new URL(input, "http://localhost"), init);
    const { pathname } = new URL(request.url);
    if (pathname.endsWith("/auth/session"))
      return Promise.resolve(
        json(defaultTestSession({ demo_readonly: demo, owner: !demo })),
      );
    if (pathname.endsWith("/auth/csrf"))
      return Promise.resolve(json({ csrf_token: "test-csrf" }));
    if (request.method !== "GET") writes(request.method, pathname);
    return Promise.resolve(
      pathname in answers
        ? json(answers[pathname])
        : /\/(saved-views|geographic-places)$/.test(pathname)
          ? json([])
          : json({ detail: "Not found" }, 404),
    );
  });
  window.history.replaceState(null, "", hash);
  render(<App />);
  await screen.findByRole("navigation", { name: "Workspaces" });
}

function openAddress(hash: string) {
  act(() => {
    window.location.hash = hash;
  });
}

/** The controls of the open page and of its Actions menu, by accessible name or text. */
function controls(): string[] {
  for (const button of document.querySelectorAll("main button"))
    if (
      button.textContent === "Actions" &&
      button.getAttribute("aria-expanded") === "false"
    )
      fireEvent.click(button);
  return [
    ...document.querySelectorAll(
      "main :is(button, a[href]), .overflow-popover :is(button, a[href])",
    ),
  ].map((item) =>
    (item.getAttribute("aria-label") ?? item.textContent)
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function missing(names: string[]): string[] {
  const shown = controls();
  return names.filter((name) => !shown.includes(name));
}

/**
 * Every page a visitor reaches: the actions that change data, and what stays for reading. A row
 * shows its page is ready by its first `reads` entry, so it needs at least one.
 */
const pages: { hash: string; writes: string[]; reads: string[] }[] = [
  {
    hash: "#/dashboard",
    writes: ["All 13 choices", "I got seeds", "I sowed"],
    reads: ["Species: 42", "All 13 in Schedule", "Open Journal"],
  },
  {
    hash: "#/collection",
    writes: [
      "New seed lot",
      "New sowing",
      "New plant",
      "Record harvest",
      "New supplier",
      "New order",
    ],
    reads: ["Stored material", "Seeds", "Spending"],
  },
  {
    hash: "#/activity",
    writes: ["Plan work"],
    reads: ["Germination to check", "Calendar"],
  },
  {
    hash: "#/explore",
    writes: ["New botanical identity"],
    reads: ["WFO confirmed", "Lineage"],
  },
  {
    hash: "#/sourcing",
    writes: [],
    reads: ["Lots without an order", "Suppliers"],
  },
  {
    hash: "#/you",
    writes: ["Sign out"],
    reads: ["All settings", "Help"],
  },
  {
    hash: "#/plants",
    writes: ["New plant or group", "Select items"],
    reads: ["Gallery"],
  },
  {
    hash: "#/seeds",
    writes: ["New seed lot", "Select items"],
    reads: ["Gallery"],
  },
  {
    hash: "#/sowings",
    writes: ["New sowing", "Select items"],
    reads: ["Remove lifecycle filter", "Gallery"],
  },
  {
    hash: "#/cuttings",
    writes: ["Take or add cuttings", "Select items"],
    reads: ["Rooting attempts", "Gallery"],
  },
  {
    hash: "#/harvests?tab=stored-material",
    writes: ["Record harvest"],
    reads: ["Stored material"],
  },
  {
    hash: "#/orders",
    writes: ["New Order"],
    reads: ["OOS-2210", "Filters"],
  },
  {
    hash: "#/suppliers",
    writes: ["New supplier"],
    reads: ["Vivaio Due Fossi"],
  },
  {
    hash: "#/locations",
    writes: ["New location"],
    reads: ["Remove state filter", "Filters (1)"],
  },
  {
    hash: "#/identities",
    writes: [
      "New botanical identity",
      "Create or record for Epipremnum aureum",
    ],
    reads: ["Browse catalogue", "Enrichment status"],
  },
  {
    hash: "#/geography/sites",
    writes: ["New provenance site"],
    reads: ["Geography"],
  },
  {
    hash: "#/geography/places",
    writes: ["New local place"],
    reads: ["Geography"],
  },
  { hash: "#/media", writes: ["Add new media"], reads: ["Marbled leaves"] },
  { hash: "#/events", writes: ["Add entry"], reads: ["Diary"] },
  {
    hash: "#/acquisitions",
    writes: ["New acquisition"],
    reads: ["Filters"],
  },
  { hash: "#/labels", writes: ["Set as default"], reads: ["Print"] },
  {
    hash: "#/data-sources",
    writes: ["Preview unlabelled common names"],
    reads: ["GeoNames website"],
  },
  {
    hash: `#/plants/${id(1)}`,
    writes: [
      "Add photo to Living room monstera",
      "Add journal entry",
      "Edit Plant",
      "Re-identify",
      "Schedule activity",
      "Record harvest",
      "Take cuttings",
    ],
    reads: ["View all 2 in Schedule", "Show QR code", "Print label"],
  },
  {
    hash: `#/plants/${id(1)}?tab=activity`,
    writes: ["Add entry", "Record phenology", "Edit", "Delete"],
    reads: ["Observations", "Print label"],
  },
  {
    hash: `#/plants/${id(1)}?tab=photos`,
    writes: ["Choose file", "Paste image link", "From library"],
    reads: ["Actions for Leaves"],
  },
  {
    hash: `#/plant-groups/${id(9)}`,
    writes: [
      "Edit Plant group",
      "Record harvest",
      "Take cuttings",
      "Extract plant",
      "Split into Plants…",
    ],
    reads: ["0extracted", "Print label"],
  },
  {
    hash: `#/seeds/${id(19)}`,
    writes: ["Start sowing", "Edit seed lot", "Plan activity", "Move…"],
    reads: ["All activity", "Print label"],
  },
  {
    hash: `#/sowings/${id(23)}`,
    writes: ["Create Plant", "Edit Sowing", "Actions", "Plan activity"],
    reads: ["Open Germination"],
  },
  {
    hash: `#/sowings/${id(23)}?tab=germination`,
    writes: ["Add observation", "Align", "Observation actions"],
    reads: ["Germination1"],
  },
  {
    hash: `#/harvests/${id(30)}`,
    writes: ["Edit harvest", "Actions"],
    reads: ["Show disposition history"],
  },
  {
    hash: `#/cuttings/lots/${id(36)}`,
    writes: ["Edit vegetative lot", "Re-identify", "Plan activity"],
    reads: ["Geranium on the sill"],
  },
  {
    hash: `#/cuttings/attempts/${id(44)}`,
    writes: ["Establish Plant or group", "Edit attempt", "Plan activity"],
    reads: ["3rooted"],
  },
  {
    hash: `#/orders/${id(53)}`,
    writes: ["Add seed lot", "Edit Order", "Actions"],
    reads: ["View physical seed lots"],
  },
  {
    hash: `#/acquisitions/${id(89)}`,
    writes: ["Link material…", "Unlink Marta's blue hydrangea"],
    reads: ["Marta's blue hydrangea"],
  },
  {
    hash: `#/suppliers/${id(5)}`,
    writes: ["Edit supplier", "Actions"],
    reads: ["11Direct items"],
  },
  {
    hash: `#/locations/${id(79)}`,
    writes: ["Create child", "Edit location", "Schedule activity"],
    reads: ["Contents18"],
  },
  {
    hash: `#/identities/${id(60)}`,
    writes: ["Add to collection", "Edit botanical identity", "Actions", "Link"],
    reads: ["Pothos for the study"],
  },
  {
    hash: `#/identities/${id(60)}?tab=about`,
    writes: [
      "Write a note",
      "Check for a newer version",
      "Use a different article",
      "Use the automatic article",
      "Italian",
    ],
    reads: ["Epipremnum aureum"],
  },
];

beforeEach(() => {
  writes.mockClear();
  window.sessionStorage.setItem(DEMO_TOUR_DISMISSED_KEY, "true");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

// A page is a lazy chunk plus its first reads: on a busy machine that can pass the default second.
const PAGE_LOAD = { timeout: 10_000 };

it("offers the owner every action on every page", async () => {
  await openApp(false);
  for (const page of pages) {
    openAddress(page.hash);
    await waitFor(() => {
      expect(missing([...page.reads, ...page.writes]), page.hash).toEqual([]);
    }, PAGE_LOAD);
  }
}, 60_000);

it("offers a demo visitor only what reads", async () => {
  await openApp(true);
  for (const page of pages) {
    openAddress(page.hash);
    await waitFor(() => {
      expect(missing(page.reads), page.hash).toEqual([]);
    }, PAGE_LOAD);
    const shown = controls();
    expect(
      page.writes.filter((name) => shown.includes(name)),
      page.hash,
    ).toEqual([]);
  }
  expect(writes).not.toHaveBeenCalled();
}, 60_000);

it.each([
  ["#/orders?action=create", "#/orders", "OOS-2210"],
  [`#/plants/${id(1)}/edit`, `#/plants/${id(1)}`, "Show QR code"],
])("opens the reading page for %s in the demo", async (form, page, ready) => {
  await openApp(true, form);
  await waitFor(() => {
    expect(controls()).toContain(ready);
  });
  expect(window.location.hash).toBe(page);
  expect(document.querySelector("main form, [role=dialog]")).toBeNull();
  // The same address followed inside the app.
  openAddress("#/dashboard");
  await waitFor(() => {
    expect(controls()).toContain("All 13 in Schedule");
  });
  openAddress(form);
  await waitFor(() => {
    expect(controls()).toContain(ready);
  });
  expect(window.location.hash).toBe(page);
});

it.each([
  ["#/record", "What do you want to record?"],
  ["#/record?flow=moved", "What do you want to record?"],
  ["#/quick-add", "What do you want to record?"],
  ["#/field-capture", "Field capture"],
  ["#/field-capture/drafts", "Field capture"],
  ["#/field-capture/outbox", "Field capture"],
])("explains %s in the demo and leads back", async (address, title) => {
  await openApp(true, address);
  expect(
    await screen.findByRole("heading", { level: 1, name: title }),
  ).toBeVisible();
  expect(screen.getByText(/^Demo mode is read-only/)).toBeVisible();
  expect(controls()).toContain("Open Today");
  expect(document.querySelector("main :is(input, textarea)")).toBeNull();
});
