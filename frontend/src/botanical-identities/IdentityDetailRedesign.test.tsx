import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { BotanicalIdentityScreen } from "./BotanicalIdentityScreen";

let auth: AuthContextValue;
const identityId = "01900000-0000-7000-8000-000000000777";
const identity = {
  id: identityId,
  scientific_name: "Achillea millefolium",
  cultivar_name: null,
  common_name: "Yarrow",
  display_label: "Achillea millefolium",
  synonyms: ["Achillea lanulosa"],
  collection_counts: {
    seed_lots: 1,
    sowings: 0,
    plants: 1,
    plant_groups: 0,
  },
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(async () => {
  auth = (
    await acquireTestAuth({
      session: {
        user_id: "owner-1",
        display_name: "Owner",
        canonical_origin: "http://localhost:15174",
      },
      csrfToken: "csrf-token",
    })
  ).auth;
  window.history.replaceState(null, "", `#/identities/${identityId}`);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "#/");
});

function mockIdentityFetch(
  custom?: (path: string, init?: RequestInit) => Response | undefined,
) {
  return vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const path =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (custom) {
      const handled = custom(path, init);
      if (handled !== undefined) return Promise.resolve(handled);
    }
    if (path === "/api/v1/botanical-identities")
      return Promise.resolve(json([identity]));
    if (path === `/api/v1/botanical-identities/${identityId}`)
      return Promise.resolve(json(identity));
    if (path === `/api/v1/botanical-identities/${identityId}/usage`)
      return Promise.resolve(
        json({
          identity_id: identityId,
          can_delete: true,
          can_delete_if_cover_removed: false,
          can_merge: true,
          merged_into: null,
          groups: [],
          merge_candidates: [],
        }),
      );
    if (path === `/api/v1/botanical-identities/${identityId}/collection`)
      return Promise.resolve(
        json({
          identity,
          seed_lots: [
            {
              id: "lot-1",
              label: "Meadow seeds",
              lifecycle: "active",
              acquisition_date: { precision: "year", year: 2026 },
              botanical_identity: {
                id: identityId,
                display_label: identity.display_label,
              },
              created_at: "2026-10-01T00:00:00Z",
              updated_at: "2026-10-01T00:00:00Z",
            },
          ],
          sowings: [],
          plants: [
            {
              id: "plant-1",
              label: "Border yarrow",
              lifecycle: "active",
              collection_entry_date: {
                precision: "month",
                year: 2026,
                month: 4,
              },
              botanical_identity: {
                id: identityId,
                display_label: identity.display_label,
              },
              created_at: "2026-10-01T00:00:00Z",
              updated_at: "2026-10-01T00:00:00Z",
            },
          ],
          plant_groups: [],
          harvests: [],
          events: [],
        }),
      );
    if (path === `/api/v1/botanical-identities/${identityId}/taxonomy`)
      return Promise.resolve(
        json({
          source_available: true,
          source_preparing: false,
          source: {
            version: "2026.06",
            checksum: "chk",
            license: "https://cc0",
          },
          link: null,
          related: [],
        }),
      );
    if (path === `/api/v1/botanical-identities/${identityId}/profile`)
      return Promise.resolve(
        json({ detail: { code: "botanical_profile_not_found" } }, 404),
      );
    if (
      path ===
      `/api/v1/botanical-identities/${identityId}/profile/native-ranges`
    )
      return Promise.resolve(json([]));
    if (
      path === `/api/v1/botanical-identities/${identityId}/external-taxon-link`
    )
      return Promise.resolve(json(null));
    if (path === `/api/v1/botanical-identities/${identityId}/reconciliation`)
      return Promise.resolve(
        json({
          identity,
          original_scientific_name: identity.scientific_name,
          original_cultivar_name: null,
          original_common_name: "Yarrow",
          original_display_label: identity.display_label,
          former_names: [],
          has_source_conflict: false,
          conflicts: [],
          source_assessments: [],
          suggestions: [],
          reconciliations: [],
        }),
      );
    if (path === "/api/v1/saved-views?surface=botanical_identities")
      return Promise.resolve(json([]));
    return Promise.resolve(json({}));
  });
}

test("UI-POLISH-008 R3/R6 identity header, scoped common_name slot, Collection tab, replaceState tabs and single-identity Recheck", async () => {
  const previewPayloads: unknown[] = [];
  const applyPayloads: unknown[] = [];
  mockIdentityFetch((path, init) => {
    if (
      path === "/api/v1/taxonomy/recheck/preview" &&
      init?.method === "POST"
    ) {
      previewPayloads.push(
        JSON.parse(typeof init.body === "string" ? init.body : "{}"),
      );
      return json({
        scope: "all",
        source_available: true,
        source_preparing: false,
        wcvp_available: false,
        wcvp_preparing: false,
        confirmation_token: "tok-single-1",
        counts: {
          scanned: 1,
          up_to_date: 0,
          refreshable: 0,
          auto_linkable: 1,
          wcvp_enrichable: 0,
          needs_review: 0,
          unmatched: 0,
        },
        actions: [
          {
            identity_id: identityId,
            display_label: identity.display_label,
            outcome: "link",
            target_taxon_id: "wfo-000001",
            target_scientific_name: "Achillea millefolium",
            target_authorship: "L.",
            target_rank: "species",
            target_status: "accepted",
            identity_updated_at: identity.updated_at,
          },
        ],
        review_items: [],
      });
    }
    if (path === "/api/v1/taxonomy/recheck/apply" && init?.method === "POST") {
      applyPayloads.push(
        JSON.parse(typeof init.body === "string" ? init.body : "{}"),
      );
      return json({
        applied: 1,
        skipped_changed: 0,
        failed: 0,
        wcvp_follow_up_count: 0,
        results: [],
      });
    }
    return undefined;
  });

  const replaceSpy = vi.spyOn(window.history, "replaceState");
  const pushSpy = vi.spyOn(window.history, "pushState");
  const user = userEvent.setup();

  render(
    <AuthContext.Provider value={auth}>
      <BotanicalIdentityScreen initialId={identityId} />
    </AuthContext.Provider>,
  );

  // R1: single h1 with identity name; active seed promotes Start sowing primary button.
  expect(
    await screen.findByRole("heading", {
      name: "Achillea millefolium",
      level: 1,
    }),
  ).toBeVisible();
  expect(
    await screen.findByRole("button", { name: "Start sowing" }),
  ).toBeVisible();

  // R3: scoped common_name slot ready for NAMES-001; no Danger zone block on Overview.
  const commonSlot = document.querySelector(
    '[data-slot="common-names-future"]',
  );
  expect(commonSlot).toHaveTextContent("Yarrow");
  expect(screen.queryByText("Danger zone")).not.toBeInTheDocument();

  // Detail header exposes top-level Edit button; Actions menu lists remaining actions with Delete last.
  expect(
    screen.getByRole("button", { name: "Edit botanical identity" }),
  ).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Actions" }));
  const items = screen.getAllByRole("menuitem");
  expect(items.map((item) => item.textContent)).toEqual([
    "Add seed lot",
    "Add cuttings",
    "Start sowing",
    "Add plant",
    "Add plant group",
    "Record harvest",
    "Recheck taxonomy",
    "Delete botanical identity",
  ]);
  await user.keyboard("{Escape}");

  // R6: clicking Collection tab uses replaceState, never pushState, and lists exact API records.
  replaceSpy.mockClear();
  pushSpy.mockClear();
  await user.click(screen.getByRole("tab", { name: "Collection" }));
  expect(replaceSpy).toHaveBeenCalledWith(
    null,
    "",
    `#/identities/${identityId}?tab=collection`,
  );
  expect(pushSpy).not.toHaveBeenCalled();
  expect(screen.getByRole("link", { name: "Meadow seeds" })).toHaveAttribute(
    "href",
    "#/seeds/lot-1",
  );
  expect(screen.getByRole("link", { name: "Border yarrow" })).toHaveAttribute(
    "href",
    "#/plants/plant-1",
  );

  // R3: Reference tab renders single-identity Recheck backed by TAXONOMY-004 preview + apply.
  await user.click(screen.getByRole("tab", { name: "Reference" }));
  await user.click(
    await screen.findByText("Advanced: links, manual search, exclusions"),
  );
  const recheckBtn = await screen.findByRole("button", { name: "Recheck" });
  await user.click(recheckBtn);

  await waitFor(() => {
    expect(previewPayloads).toEqual([
      { scope: "all", identity_ids: [identityId] },
    ]);
  });
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: /Apply/i }));
  await waitFor(() => {
    expect(applyPayloads).toHaveLength(1);
    expect(applyPayloads[0]).toMatchObject({
      confirmation_token: "tok-single-1",
    });
  });
});

test("UI-POLISH-009 A2: direct edit route opens Botanical identity editor in a dialog over the detail page and Back closes it", async () => {
  mockIdentityFetch((path) =>
    path === "/api/v1/geographic-places" ? json([]) : undefined,
  );
  window.history.replaceState(null, "", `#/identities/${identityId}`);
  window.history.pushState(null, "", `#/identities/${identityId}?tab=edit`);
  render(
    <AuthContext.Provider value={auth}>
      <BotanicalIdentityScreen initialId={identityId} initialTab="edit" />
    </AuthContext.Provider>,
  );

  const dialog = await screen.findByRole("dialog", {
    name: "Edit botanical identity",
  });
  expect(dialog).toBeVisible();
  expect(document.querySelector("h1")).toHaveTextContent(
    "Achillea millefolium",
  );
  expect(
    within(dialog).queryByRole("button", { name: "Close editor" }),
  ).not.toBeInTheDocument();

  await import("../test/history").then(({ browserBack }) => browserBack());
  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", { name: "Edit botanical identity" }),
    ).not.toBeInTheDocument();
  });
});

test("closing the editor opened from Reference gives focus back to its button and reads the facts again", async () => {
  let reads = 0;
  mockIdentityFetch((path) => {
    if (path === "/api/v1/geographic-places") return json([]);
    if (path === `/api/v1/botanical-identities/${identityId}/profile`)
      reads += 1;
    return undefined;
  });
  window.history.replaceState(
    null,
    "",
    `#/identities/${identityId}?tab=reference`,
  );
  const user = userEvent.setup();
  render(
    <AuthContext.Provider value={auth}>
      <BotanicalIdentityScreen initialId={identityId} initialTab="reference" />
    </AuthContext.Provider>,
  );
  const edit = await screen.findByRole("button", {
    name: "Add profile",
  });
  await user.click(edit);
  await screen.findByRole("dialog", { name: "Edit botanical identity" });
  const before = reads;
  await user.keyboard("{Escape}");
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  await waitFor(() => {
    expect(reads).toBeGreaterThan(before);
  });
  expect(edit).toBeInTheDocument();
  expect(edit).toHaveFocus();
});

test("the edit route can open the native range part directly", async () => {
  mockIdentityFetch((path) =>
    path === "/api/v1/geographic-places" ? json([]) : undefined,
  );
  window.history.replaceState(
    null,
    "",
    `#/identities/${identityId}?tab=edit&part=native-range`,
  );
  render(
    <AuthContext.Provider value={auth}>
      <BotanicalIdentityScreen initialId={identityId} initialTab="edit" />
    </AuthContext.Provider>,
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Edit botanical identity",
  });
  expect(
    within(dialog).getByRole("button", { name: "Native range" }),
  ).toHaveAttribute("aria-current", "true");
});
