import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "../App";
import type { EventResponse } from "../collection/api";
import "./BotanicalIdentityScreen";

const activeIdentity = {
  id: "01900000-0000-7000-8000-000000000701",
  scientific_name: "Coffea arabica",
  cultivar_name: null,
  common_name: "Arabica coffee",
  display_label: "Coffea arabica",
  synonyms: [],
  collection_counts: {
    seed_lots: 1,
    sowings: 1,
    plants: 1,
    plant_groups: 1,
  },
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
};

const historyEvents: EventResponse[] = [
  {
    id: "01900000-0000-7000-8000-000000000801",
    kind: "harvest",
    occurred_on: { precision: "day", year: 2026, month: 11, day: 2 },
    notes: "Ripe red cherries collected from lower branches.",
    target: {
      type: "plant",
      id: "01900000-0000-7000-8000-000000000301",
      label: "Courtyard coffee",
      lifecycle: "active",
      botanical_identity: {
        id: activeIdentity.id,
        display_label: activeIdentity.display_label,
      },
    },
    destination_location_id: null,
    destination_location: null,
    recipient: null,
    resulting_plant_id: null,
    resulting_plant: null,
    harvest_id: "01900000-0000-7000-8000-000000000901",
    harvest_title: "Coffea arabica — Fruit harvest",
    measurement_corrections: [],
    created_at: "2026-11-02T12:00:00Z",
    updated_at: "2026-11-02T12:00:00Z",
  },
  {
    id: "01900000-0000-7000-8000-000000000802",
    kind: "observation",
    occurred_on: { precision: "month", year: 2026, month: 10 },
    notes: "Green fruit swelling after autumn rain.",
    target: {
      type: "plant",
      id: "01900000-0000-7000-8000-000000000301",
      label: "Courtyard coffee",
      lifecycle: "active",
      botanical_identity: {
        id: activeIdentity.id,
        display_label: activeIdentity.display_label,
      },
    },
    destination_location_id: null,
    destination_location: null,
    recipient: null,
    resulting_plant_id: null,
    resulting_plant: null,
    measurement_corrections: [],
    created_at: "2026-10-15T09:00:00Z",
    updated_at: "2026-10-15T09:00:00Z",
  },
  {
    id: "01900000-0000-7000-8000-000000000803",
    kind: "repotting",
    occurred_on: { precision: "year", year: 2025 },
    notes: "Potted up the seedling bench cohort.",
    target: {
      type: "plant_group",
      id: "01900000-0000-7000-8000-000000000401",
      label: "Bench cohort",
      lifecycle: "active",
      botanical_identity: {
        id: activeIdentity.id,
        display_label: activeIdentity.display_label,
      },
    },
    destination_location_id: null,
    destination_location: null,
    recipient: null,
    resulting_plant_id: null,
    resulting_plant: null,
    measurement_corrections: [],
    created_at: "2025-05-01T09:00:00Z",
    updated_at: "2025-05-01T09:00:00Z",
  },
];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const namesake = {
  ...activeIdentity,
  id: "01900000-0000-7000-8000-000000000702",
};

function mockHistoryFetch(events: EventResponse[]) {
  return vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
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
      return Promise.resolve(json({ csrf_token: "csrf-token" }));
    if (path.endsWith("/health"))
      return Promise.resolve(json({ status: "ok" }));
    if (path === "/api/v1/saved-views?surface=botanical_identities")
      return Promise.resolve(json([]));
    if (path === "/api/v1/botanical-identities")
      return Promise.resolve(json([activeIdentity, namesake]));
    if (path === `/api/v1/botanical-identities/${namesake.id}/collection`)
      return Promise.resolve(
        json({
          identity: namesake,
          seed_lots: [],
          sowings: [],
          plants: [],
          plant_groups: [],
          harvests: [],
          events: [
            {
              ...historyEvents[0],
              notes: "Other plant",
              target: {
                ...historyEvents[0].target,
                botanical_identity: namesake,
              },
            },
          ],
        }),
      );
    if (path === `/api/v1/botanical-identities/${activeIdentity.id}/usage`)
      return Promise.resolve(
        json({
          identity_id: activeIdentity.id,
          can_delete: true,
          can_delete_if_cover_removed: false,
          can_merge: true,
          merged_into: null,
          groups: [],
          merge_candidates: [],
        }),
      );
    if (path === `/api/v1/botanical-identities/${activeIdentity.id}/collection`)
      return Promise.resolve(
        json({
          identity: activeIdentity,
          seed_lots: [],
          sowings: [],
          plants: [],
          plant_groups: [],
          harvests: [],
          events,
        }),
      );
    if (path === `/api/v1/botanical-identities/${activeIdentity.id}/profile`)
      return Promise.resolve(
        json({ detail: { code: "botanical_profile_not_found" } }, 404),
      );
    if (
      path ===
      `/api/v1/botanical-identities/${activeIdentity.id}/profile/native-ranges`
    )
      return Promise.resolve(json([]));
    if (
      path ===
      `/api/v1/botanical-identities/${activeIdentity.id}/external-taxon-link`
    )
      return Promise.resolve(json(null));
    if (path === `/api/v1/botanical-identities/${activeIdentity.id}/taxonomy`)
      return Promise.resolve(json(null));
    if (path === "/api/v1/provenance-sites") return Promise.resolve(json([]));
    return Promise.resolve(json({}));
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.history.replaceState(null, "", "#/");
});

test("identity History lists linked recorded events once, newest first, with Harvest links, precision and documented gaps", async () => {
  mockHistoryFetch(historyEvents);
  window.history.replaceState(
    null,
    "",
    `#/identities/${activeIdentity.id}?tab=history`,
  );
  const view = render(<App />);
  await vi.dynamicImportSettled();

  const panel = await screen.findByRole("tabpanel", { name: "Journal" });
  expect(
    within(panel).getByRole("heading", { name: "Journal entries", level: 2 }),
  ).toBeVisible();
  expect(
    within(panel).getByText(
      /Sowing and germination entries remain in their source directories\. This view does not infer earlier lifecycle facts from current state or include planned work\./,
    ),
  ).toBeVisible();
  expect(
    within(panel).getByRole("link", { name: "View all Sowings" }),
  ).toHaveAttribute(
    "href",
    `#/sowings?identity_id=${activeIdentity.id}&lifecycle=all`,
  );
  expect(
    within(panel).getByRole("link", { name: "View all Harvests" }),
  ).toHaveAttribute("href", `#/harvests?identity_id=${activeIdentity.id}`);

  const rows = within(panel).getAllByRole("listitem");
  expect(rows).toHaveLength(3);
  expect(rows.map((row) => row.querySelector("time")?.textContent)).toEqual([
    "2026-11-02",
    "2026-10",
    "2025",
  ]);

  const harvestLinks = within(panel).getAllByRole("link", {
    name: /Harvest: Coffea arabica — Fruit harvest/,
  });
  expect(harvestLinks).toHaveLength(1);
  expect(harvestLinks[0]).toHaveAttribute(
    "href",
    "#/harvests/01900000-0000-7000-8000-000000000901",
  );
  expect(
    within(rows[0]).getByRole("link", { name: "Courtyard coffee" }),
  ).toHaveAttribute(
    "href",
    "#/plants/01900000-0000-7000-8000-000000000301?tab=events",
  );
  expect(
    within(rows[2]).getByRole("link", { name: "Bench cohort" }),
  ).toHaveAttribute(
    "href",
    "#/plant-groups/01900000-0000-7000-8000-000000000401?tab=events",
  );
  expect(
    within(panel).queryByRole("link", { name: activeIdentity.display_label }),
  ).toBeNull();

  view.unmount();
  vi.restoreAllMocks();
  mockHistoryFetch([]);
  window.history.replaceState(
    null,
    "",
    `#/identities/${activeIdentity.id}?tab=history`,
  );
  render(<App />);
  await vi.dynamicImportSettled();

  const emptyPanel = await screen.findByRole("tabpanel", { name: "Journal" });
  expect(
    within(emptyPanel).getByText(
      "No Journal entries belong to plants or plant groups with this identity.",
    ),
  ).toBeVisible();
  expect(within(emptyPanel).queryByRole("listitem")).toBeNull();
});

test("identity Journal groups by month/year/undated, filters full set including later pages, orders same-day ties deterministically, and restores URL state", async () => {
  const manyEvents: EventResponse[] = [
    ...historyEvents,
    {
      ...historyEvents[0],
      id: "01900000-0000-7000-8000-000000000804",
      kind: "watering",
      occurred_on: { precision: "day", year: 2026, month: 11, day: 2 },
      notes: "Morning soak before harvest.",
      harvest_id: null,
      harvest_title: null,
      created_at: "2026-11-02T08:00:00Z",
      updated_at: "2026-11-02T08:00:00Z",
    },
    {
      ...historyEvents[1],
      id: "01900000-0000-7000-8000-000000000805",
      kind: "observation",
      occurred_on: null,
      notes: "Historical note without recorded date.",
      created_at: "2024-01-01T00:00:00Z",
      updated_at: "2024-01-01T00:00:00Z",
    },
    ...Array.from({ length: 24 }, (_, idx) => ({
      ...historyEvents[1],
      id: `01900000-0000-7000-8000-0000000008${String(10 + idx).padStart(2, "0")}`,
      kind: "observation" as const,
      occurred_on: {
        precision: "day" as const,
        year: 2026,
        month: 9,
        day: 25 - idx,
      },
      notes:
        idx === 23
          ? "Needle on page two: rare leaf variegation spotted."
          : `Routine September check ${String(idx + 1)}.`,
      created_at: `2026-09-${String(25 - idx).padStart(2, "0")}T10:00:00Z`,
      updated_at: `2026-09-${String(25 - idx).padStart(2, "0")}T10:00:00Z`,
    })),
  ];

  mockHistoryFetch(manyEvents);
  window.history.replaceState(
    null,
    "",
    `#/identities/${activeIdentity.id}?tab=activity`,
  );
  const view = render(<App />);
  await vi.dynamicImportSettled();

  const panel = await screen.findByRole("tabpanel", { name: "Journal" });
  expect(within(panel).getAllByRole("listitem")).toHaveLength(25);
  expect(within(panel).queryByText(/rare leaf variegation/)).toBeNull();
  expect(
    within(panel).getByRole("link", { name: "View Schedule (all identities)" }),
  ).toHaveAttribute("href", "#/schedule");
  expect(within(panel).getByText("29 entries")).toBeVisible();
  expect(
    within(panel).getByRole("navigation", { name: "Identity journal pages" }),
  ).toBeVisible();
  expect(
    within(panel).getByRole("heading", { name: "Harvest", level: 4 }),
  ).toBeVisible();
  expect(
    within(panel).getByRole("heading", { name: "November 2026", level: 3 }),
  ).toBeVisible();
  expect(
    within(panel).getByRole("heading", { name: "October 2026", level: 3 }),
  ).toBeVisible();

  // Same-day tie on 2026-11-02: 12:00 harvest precedes 08:00 watering in newest-first order.
  const page1Items = within(panel).getAllByRole("listitem");
  expect(page1Items).toHaveLength(25);
  expect(within(page1Items[0]).getByText(/Ripe red cherries/)).toBeVisible();
  expect(within(page1Items[1]).getByText(/Morning soak/)).toBeVisible();

  const state = { collectionReturnFocus: "coffee", custom: 42 };
  window.history.replaceState(
    state,
    "",
    window.location.hash + "&taxonomy_return=%23%2Ftaxonomy",
  );
  const replace = vi.spyOn(window.history, "replaceState");
  // Search finds the entry that was on page 2 across the complete identity set.
  fireEvent.change(within(panel).getByLabelText("Search entries"), {
    target: { value: "variegation" },
  });
  expect(within(panel).getByText("Showing 1 of 29 entries")).toBeVisible();
  expect(within(panel).getAllByRole("listitem")).toHaveLength(1);
  expect(within(panel).getByText(/rare leaf variegation/)).toBeVisible();
  expect(window.location.hash).toContain("journal_q=variegation");
  expect(replace).toHaveBeenCalledTimes(1);
  expect(window.history.state).toEqual(state);
  expect(window.location.hash).toContain("taxonomy_return=%23%2Ftaxonomy");

  // Zero-match filter keeps controls visible and offers Reset filters.
  fireEvent.change(within(panel).getByLabelText("Search entries"), {
    target: { value: "no-such-term-xyz" },
  });
  expect(
    within(panel).getByText("No journal entries match the current filters."),
  ).toBeVisible();
  fireEvent.click(within(panel).getByRole("button", { name: "Reset filters" }));
  expect(within(panel).getByText("29 entries")).toBeVisible();
  // Controls that disappear hand keyboard focus to the result they changed.
  expect(within(panel).getByText("29 entries")).toHaveFocus();
  // A page change shows the start of the new page and moves focus there.
  const count = within(panel).getByText("29 entries");
  const shown: (string | undefined)[] = [];
  count.scrollIntoView = () => {
    shown.push(within(panel).getByText(/^Page \d of 2$/).textContent);
  };
  for (const [button, page] of [
    ["Next →", "Page 2 of 2"],
    ["← Previous", "Page 1 of 2"],
  ]) {
    const control = within(panel).getByRole("button", { name: button });
    control.focus();
    fireEvent.click(control);
    expect(shown.pop()).toBe(page);
    expect(count).toHaveFocus();
    expect(count).toHaveAccessibleDescription(page);
  }
  // Filters keep the reader where they are.
  fireEvent.change(within(panel).getByLabelText("Activity type"), {
    target: { value: "watering" },
  });
  fireEvent.click(
    within(panel).getByRole("button", { name: "Remove filter: Watering" }),
  );
  expect(within(panel).getByText("29 entries")).toHaveFocus();
  expect(shown).toEqual([]);

  expect(window.history.state).toEqual(state);
  // Flip to oldest first: undated entry appears first under "Date not recorded", followed by 2025.
  fireEvent.change(within(panel).getByLabelText("Order"), {
    target: { value: "oldest" },
  });
  expect(
    within(panel).getByRole("heading", { name: "Date not recorded", level: 3 }),
  ).toBeVisible();
  expect(
    within(panel).getByRole("heading", { name: "2025", level: 3 }),
  ).toBeVisible();
  expect(window.location.hash).toContain("journal_order=oldest");

  // Subject type + date range filter excludes undated entries and preserves URL on remount (Back).
  fireEvent.change(within(panel).getByLabelText("Subject type"), {
    target: { value: "plant_group" },
  });
  fireEvent.change(within(panel).getByLabelText("From date"), {
    target: { value: "2025-01-01" },
  });
  expect(within(panel).getByText("Showing 1 of 29 entries")).toBeVisible();
  expect(
    within(panel).getByRole("link", { name: "Bench cohort" }),
  ).toBeVisible();

  const savedHash = window.location.hash;
  view.unmount();
  window.history.replaceState(null, "", savedHash);
  render(<App />);
  await vi.dynamicImportSettled();

  const restoredPanel = await screen.findByRole("tabpanel", {
    name: "Journal",
  });
  expect(
    within(restoredPanel).getByText("Showing 1 of 29 entries"),
  ).toBeVisible();
  expect(
    within(restoredPanel).getByLabelText<HTMLSelectElement>("Subject type")
      .value,
  ).toBe("plant_group");
});

test("reconciles journal URLs, handles history traversal and rejects inverted partial dates", async () => {
  mockHistoryFetch(historyEvents);
  const base = `#/identities/${activeIdentity.id}?tab=history`;
  const state = { custom: 42 };
  const subject = `plant_group:${historyEvents[2].target.id}`;
  window.history.replaceState(
    state,
    "",
    base +
      "&journal_subject_type=plant&journal_subject=" +
      subject +
      "&journal_kind=unknown&journal_page=40&other=keep",
  );
  const replace = vi.spyOn(window.history, "replaceState");
  const view = render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  await vi.dynamicImportSettled();
  const panel = await screen.findByRole("tabpanel", { name: "Journal" });
  // The Journal is on screen before it corrects the address: let React finish first.
  await act(() => Promise.resolve());
  expect(within(panel).getByLabelText("Subject")).toHaveValue("");
  expect(within(panel).getByLabelText("Subject type")).toHaveValue("plant");
  expect(within(panel).getAllByRole("listitem")).toHaveLength(2);
  expect(panel.textContent).not.toContain(subject);
  expect(window.location.hash).toBe(
    base + "&journal_subject_type=plant&other=keep",
  );
  expect(window.history.state).toEqual(state);
  expect(replace).toHaveBeenCalledTimes(1);
  replace.mockClear();
  const search = within(panel).getByLabelText("Search entries");
  fireEvent.change(search, { target: { value: "Ripe" } });
  fireEvent.change(search, { target: { value: "Ripe red" } });
  expect(replace).toHaveBeenCalledTimes(2);
  expect(window.history.state).toEqual(state);
  const forward = window.location.hash;
  for (const hash of [base, forward, base]) {
    window.history.pushState(state, "", hash);
    fireEvent(window, new PopStateEvent("popstate", { state }));
    expect(search).toHaveValue(hash === forward ? "Ripe red" : "");
  }
  expect(replace).toHaveBeenCalledTimes(2);
  for (const [from, to] of [
    ["2025-09-01", "2025-03-01"],
    ["2026-10-20", "2026-10-05"],
    ["2026-11-03", "2026-11-01"],
  ]) {
    fireEvent.change(within(panel).getByLabelText("From date"), {
      target: { value: from },
    });
    fireEvent.change(within(panel).getByLabelText("To date"), {
      target: { value: to },
    });
    expect(
      within(panel).getByText(
        "The end date must be on or after the start date.",
      ),
    ).toBeVisible();
    expect(within(panel).queryByRole("listitem")).toBeNull();
    fireEvent.click(
      within(panel).getByRole("button", { name: "Reset filters" }),
    );
  }
  fireEvent.change(within(panel).getByLabelText("Activity type"), {
    target: { value: "harvest" },
  });
  fireEvent.change(within(panel).getByLabelText("Subject"), {
    target: { value: `plant:${historyEvents[0].target.id}` },
  });
  fireEvent.change(within(panel).getByLabelText("To date"), {
    target: { value: "2026-11-02" },
  });
  expect(within(panel).getByText("Showing 1 of 3 entries")).toBeVisible();
  window.history.pushState(state, "", "#/today");
  fireEvent(window, new PopStateEvent("popstate", { state }));
  view.unmount();
  expect(window.location.hash).toBe("#/today");
});

test("returning from a journal entry restores its filtered page and reading position only for that entry", async () => {
  const events = Array.from({ length: 26 }, (_, index) => ({
    ...historyEvents[0],
    id: `event-${String(index)}`,
    notes: `Coffee ${String(index)}`,
  }));
  mockHistoryFetch(events);
  const base = `#/identities/${activeIdentity.id}?tab=activity`;
  window.history.replaceState({ custom: 42 }, "", base);
  const view = render(<App />);
  await vi.dynamicImportSettled();
  const panel = await screen.findByRole("tabpanel", { name: "Journal" });
  fireEvent.change(within(panel).getByLabelText("Search entries"), {
    target: { value: "Coffee" },
  });
  fireEvent.click(within(panel).getByRole("button", { name: "Next →" }));
  const hash = window.location.hash;
  expect(hash).toContain("journal_page=2");
  const scroll = vi.spyOn(window, "scrollTo");
  Object.defineProperty(window, "scrollY", { configurable: true, value: 638 });
  const link = within(panel).getByRole("link", { name: "Courtyard coffee" });
  // Let React handle the click, then drive the two history entries explicitly.
  window.addEventListener(
    "click",
    (event) => {
      event.preventDefault();
    },
    { once: true },
  );
  fireEvent.click(link);
  const state: unknown = window.history.state;
  expect(state).toMatchObject({ custom: 42 });
  expect(state).toMatchObject({ identityJournalReturn: { hash, top: 638 } });
  view.unmount();
  window.history.pushState(null, "", link.getAttribute("href"));
  window.history.replaceState(state, "", hash);
  scroll.mockClear();
  render(<App />);
  await vi.dynamicImportSettled();
  const restored = await screen.findByRole("tabpanel", { name: "Journal" });
  expect(within(restored).getByText("Page 2 of 2")).toBeVisible();
  expect(within(restored).getByLabelText("Search entries")).toHaveValue(
    "Coffee",
  );
  expect(scroll).toHaveBeenLastCalledWith(0, 638);
  // The Journal is on screen before its scroll listener is attached: let React finish first.
  await act(() => Promise.resolve());
  // The restoring scroll itself keeps the position, so Forward and Back still return to it.
  fireEvent.scroll(window);
  expect(window.history.state).toEqual(state);
  // Reading on ends that journey: a later, unrelated return does not jump back.
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
  fireEvent.scroll(window);
  expect(window.history.state).toEqual({ custom: 42 });
  expect(window.location.hash).toBe(hash);
  cleanup();
  scroll.mockClear();
  render(<App />);
  await vi.dynamicImportSettled();
  await screen.findByRole("tabpanel", { name: "Journal" });
  expect(scroll).not.toHaveBeenCalledWith(0, 638);
  cleanup();
  scroll.mockClear();
  window.history.replaceState(state, "", base);
  render(<App />);
  await vi.dynamicImportSettled();
  await screen.findByRole("tabpanel", { name: "Journal" });
  expect(scroll).not.toHaveBeenCalledWith(0, 638);
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
});

test("switching between identities with the same name uses their exact collection", async () => {
  mockHistoryFetch(historyEvents);
  window.history.replaceState(
    null,
    "",
    `#/identities/${activeIdentity.id}?tab=activity`,
  );
  render(<App />);
  await vi.dynamicImportSettled();
  expect(await screen.findByText("3 entries")).toBeVisible();
  expect(screen.queryByText("Other plant")).toBeNull();
  window.history.pushState(
    null,
    "",
    `#/identities/${namesake.id}?tab=activity`,
  );
  fireEvent(window, new PopStateEvent("popstate"));
  expect(await screen.findByText("Other plant")).toBeVisible();
  expect(screen.getByText("1 entry")).toBeVisible();
  expect(screen.queryByText(/Ripe red cherries/)).toBeNull();
});
