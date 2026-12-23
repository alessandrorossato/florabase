import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import type { GeographicPlaceResponse } from "./api";
import { GeographyScreen } from "./GeographyScreen";

let auth: AuthContextValue;
beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

const world: GeographicPlaceResponse = {
  id: "01900000-0000-7000-8000-000000000001",
  name: "World",
  parent_id: null,
  display_path: "World",
  place_kind: "canonical",
  place_type: null,
  provenance_site_count: 0,
  native_range_count: 0,
  direct_usage_count: 0,
  supplier_count: 0,
  subtree_provenance_site_count: 1,
  subtree_native_range_count: 19,
  subtree_direct_usage_count: 2,
  subtree_supplier_count: 0,
  source_name: "unicode_cldr",
  source_version: "48.2.1",
  source_code_type: "un_m49",
  source_code: "001",
  retired_at: null,
  created_at: "2026-09-08T00:00:00Z",
  updated_at: "2026-09-08T00:00:00Z",
};
const italy: GeographicPlaceResponse = {
  ...world,
  id: "01900000-0000-7000-8000-000000000002",
  name: "Italy",
  parent_id: world.id,
  display_path: "World → Italy",
  native_range_count: 19,
  source_code_type: "iso_3166_1_alpha_2",
  source_code: "IT",
};
const valley: GeographicPlaceResponse = {
  ...world,
  id: "01900000-0000-7000-8000-000000000003",
  name: "Hidden valley",
  parent_id: world.id,
  display_path: "World → Hidden valley",
  place_kind: "custom",
  place_type: "locality",
  subtree_provenance_site_count: 0,
  subtree_native_range_count: 0,
  subtree_direct_usage_count: 0,
  source_name: null,
  source_version: null,
  source_code_type: null,
  source_code: null,
  retired_at: "2026-10-01T00:00:00Z",
};

function show(props: { initialPlaceId?: string } = {}) {
  vi.spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.resolve(
      new Response(JSON.stringify([world, italy, valley]), {
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  render(
    <AuthContext.Provider value={auth}>
      <GeographyScreen {...props} />
    </AuthContext.Provider>,
  );
}

test("rows show the total beneath a place, its own part and only useful tags", async () => {
  show();
  const row = await screen.findByRole("link", { name: /^Italy/ });
  expect(row).toHaveAccessibleName(/22 linked items, 19 directly here/);
  expect(row).toHaveTextContent("22 · 19 here");
  expect(row).not.toHaveTextContent(/canonical|active|IT\b/i);

  const local = screen.getByRole("link", { name: /^Hidden valley/ });
  expect(local).toHaveTextContent("Local");
  expect(local).toHaveTextContent(/retired/i);
  expect(local).toHaveTextContent("nothing yet");

  await userEvent.type(screen.getByLabelText("Search places"), "italy");
  expect(screen.getByRole("link", { name: /^Italy/ })).toHaveTextContent(
    "World → Italy",
  );
});

test("the place page splits the totals by type and holds the code", async () => {
  show({ initialPlaceId: italy.id });
  expect(await screen.findByText("ISO 3166-1 IT")).toBeInTheDocument();
  const totals = screen.getByLabelText("Linked here and in the places beneath");
  expect(totals).toHaveTextContent("Native ranges19");
  expect(totals).toHaveTextContent("Collection references2 · 0 here");
});
