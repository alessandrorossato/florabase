import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  AuthContext,
  type AuthContextValue,
  type AuthState,
} from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { IdentityOrigins } from "./IdentityOrigins";
import type { ProvenanceMapSite } from "../provenance-map/api";

const provenanceMapCalls = vi.hoisted(() => [] as { wheelZoom?: boolean }[]);

vi.mock("../provenance-map/ProvenanceMap", () => ({
  ProvenanceMap: (props: {
    wheelZoom?: boolean;
    sites: ProvenanceMapSite[];
    onSelect: (id: string) => void;
  }) => {
    provenanceMapCalls.push({ wheelZoom: props.wheelZoom });
    return (
      <div className="provenance-map" role="region" aria-label="Origins map" />
    );
  },
}));

let auth: AuthContextValue;
let authState: AuthState;

beforeEach(async () => {
  const acquired = await acquireTestAuth({ csrfToken: "csrf" });
  auth = acquired.auth;
  authState = acquired.auth.state;
  provenanceMapCalls.length = 0;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("MAPS-IDENTITY-001 collection origins uses MapWorkspace, enables wheel zoom, and inspects sites in the panel", async () => {
  const sites = [
    {
      id: "site-1",
      name: "Mount Etna slope",
      geographic_place_path: "World › Europe › Italy",
      latitude: "37.7510",
      longitude: "14.9934",
      coordinate_accuracy_m: "500",
      records: [
        {
          id: "lot-1",
          record_type: "seed_lot",
          label: "Lot A",
          lifecycle: "active",
          is_active: true,
          botanical_identity: {
            id: "id-1",
            display_label: "Aloe vera",
          },
        },
      ],
    },
  ] as unknown as ProvenanceMapSite[];

  const user = userEvent.setup();
  const { container } = render(
    <AuthContext.Provider value={{ ...auth, state: authState }}>
      <IdentityOrigins id="id-1" initialSites={sites} />
    </AuthContext.Provider>,
  );

  expect(container.querySelector(".maps-workspace")).not.toBeNull();
  expect(provenanceMapCalls.some((call) => call.wheelZoom === true)).toBe(true);

  const siteButton = screen.getByRole("button", { name: /Mount Etna slope/ });
  await user.click(siteButton);
  expect(siteButton).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByText("World › Europe › Italy")).toBeVisible();
  expect(screen.getByText(/37\.7510, 14\.9934/)).toBeVisible();
  expect(screen.getByText("Lot A")).toBeVisible();
});
