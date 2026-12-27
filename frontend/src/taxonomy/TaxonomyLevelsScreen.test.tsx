import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthContext, type AuthContextValue } from "../auth/context";
import {
  applyServerCapabilities,
  resetServerCapabilities,
} from "../mobile/capabilities";
import { isNativeShell } from "../mobile/runtime";
import { acquireTestAuth } from "../test/auth";
import { getTree, type Tree } from "./api";
import { TaxonomyLevelsScreen } from "./TaxonomyLevelsScreen";

vi.mock("../mobile/runtime", () => ({
  isNativeShell: vi.fn(() => false),
}));
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  getTree: vi.fn(),
}));

const sampleTree: Tree = {
  source_available: true,
  source_preparing: false,
  source: {
    provider: "wfo",
    version: "2025.12",
    citation: "WFO 2025.12",
    license: "https://creativecommons.org/licenses/by/4.0/",
    archive_url: "https://zenodo.org/records/20782718",
    format_version: 1,
    retrieved_at: "2026-12-24T00:00:00Z",
    checksum: "abc",
  },
  counts: { represented: 1, living: 1, current: 1, historical: 0 },
  unresolved: 0,
  nodes: [
    {
      taxon: {
        source_taxon_id: "wfo-9000000001",
        scientific_name: "Solanales",
        authorship: "",
        rank: "order",
        parent_source_taxon_id: null,
        accepted_source_taxon_id: null,
        taxonomic_status: "accepted",
      },
      parent_id: null,
      counts: { represented: 1, living: 1, current: 1, historical: 0 },
      identity_ids: [],
    },
    {
      taxon: {
        source_taxon_id: "wfo-7000000561",
        scientific_name: "Solanaceae",
        authorship: "Juss.",
        rank: "family",
        parent_source_taxon_id: "wfo-9000000001",
        accepted_source_taxon_id: null,
        taxonomic_status: "accepted",
      },
      parent_id: "wfo-9000000001",
      counts: { represented: 1, living: 1, current: 1, historical: 0 },
      identity_ids: [],
    },
    {
      taxon: {
        source_taxon_id: "wfo-4000035789",
        scientific_name: "Solanum",
        authorship: "L.",
        rank: "genus",
        parent_source_taxon_id: "wfo-7000000561",
        accepted_source_taxon_id: null,
        taxonomic_status: "accepted",
      },
      parent_id: "wfo-7000000561",
      counts: { represented: 1, living: 1, current: 1, historical: 0 },
      identity_ids: [],
    },
    {
      taxon: {
        source_taxon_id: "wfo-0001031523",
        scientific_name: "Solanum lycopersicum",
        authorship: "L.",
        rank: "species",
        parent_source_taxon_id: "wfo-4000035789",
        accepted_source_taxon_id: null,
        taxonomic_status: "accepted",
      },
      parent_id: "wfo-4000035789",
      counts: { represented: 1, living: 1, current: 1, historical: 0 },
      identity_ids: ["01960000-0000-7000-8000-000000000002"],
    },
  ],
  identities: [
    {
      id: "01960000-0000-7000-8000-000000000002",
      display_label: "Solanum lycopersicum 'San Marzano'",
      scientific_name: "Solanum lycopersicum",
      common_name: "Tomato",
      cultivar_name: "San Marzano",
      representation: "living",
      matches_scope: true,
      living_records: 1,
      current_records: 1,
      retained_records: 1,
      source_taxon_id: "wfo-0001031523",
      classification_ids: [
        "wfo-9000000001",
        "wfo-7000000561",
        "wfo-4000035789",
        "wfo-0001031523",
      ],
    },
  ],
};

let auth: AuthContextValue;

function renderLevels() {
  return render(
    <AuthContext.Provider value={auth}>
      <TaxonomyLevelsScreen />
    </AuthContext.Provider>,
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
});

afterEach(() => {
  cleanup();
  resetServerCapabilities();
  vi.mocked(isNativeShell).mockReturnValue(false);
});

test("uses a real collection plant example with links for order, family, genus and species", async () => {
  vi.mocked(getTree).mockResolvedValue(sampleTree);
  renderLevels();

  expect(
    await screen.findByRole("link", { name: "Solanales" }),
  ).toHaveAttribute("href", "#/taxonomy/wfo-9000000001");
  expect(screen.getByRole("link", { name: "Solanaceae" })).toHaveAttribute(
    "href",
    "#/taxonomy/wfo-7000000561",
  );
  expect(screen.getByRole("link", { name: "Solanum" })).toHaveAttribute(
    "href",
    "#/taxonomy/wfo-4000035789",
  );
  expect(
    screen.getByRole("link", { name: "Solanum lycopersicum" }),
  ).toHaveAttribute(
    "href",
    "#/identities/01960000-0000-7000-8000-000000000002",
  );
  expect(screen.getByText("‘San Marzano’")).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: /San Marzano/ }),
  ).not.toBeInTheDocument();

  // Required accuracy points and secondary ranks.
  expect(
    screen.getByText(/usually breed with each other, as a general rule/i),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/not a level of the wild classification/i),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/not a measure of genetic distance/i),
  ).toBeInTheDocument();
  for (const rank of [
    "Subfamily",
    "Tribe",
    "Subspecies",
    "Variety",
    "Form",
    "Hybrid",
  ]) {
    expect(screen.getByText(rank)).toBeInTheDocument();
  }
});

test("falls back to fixed non-linked example when offline or collection is empty", async () => {
  vi.mocked(getTree).mockRejectedValue(new TypeError("offline"));
  renderLevels();

  expect(
    await screen.findByRole("heading", {
      level: 1,
      name: "How the levels work",
    }),
  ).toBeInTheDocument();
  expect(screen.getByText("Solanaceae")).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Solanaceae" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Solanum" }),
  ).not.toBeInTheDocument();
});

test("stays available on native without taxon-pages, showing taxon names as plain text", async () => {
  vi.mocked(isNativeShell).mockReturnValue(true);
  applyServerCapabilities({
    serverVersion: "0.1.0-beta.19",
    capabilities: ["device-auth"],
  });
  vi.mocked(getTree).mockResolvedValue(sampleTree);
  renderLevels();

  expect(
    await screen.findByRole("link", { name: "Solanum lycopersicum" }),
  ).toHaveAttribute(
    "href",
    "#/identities/01960000-0000-7000-8000-000000000002",
  );
  expect(screen.getByText("Solanaceae")).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Solanaceae" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Solanum" }),
  ).not.toBeInTheDocument();
});
