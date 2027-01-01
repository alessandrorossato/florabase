import {
  act,
  cleanup,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";
import type { ReactElement } from "react";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { TaxonomyScreen } from "./TaxonomyScreen";
import { IdentityTaxonomyPanel } from "./IdentityTaxonomyPanel";
import { ApiError } from "../auth/api";
import { getBotanicalIdentity } from "../botanical-identities/api";
import {
  getTree,
  getIdentityTaxonomy,
  searchCandidates,
  confirmLink,
  unlink,
  type Tree,
  type Taxon,
} from "./api";
import {
  readState,
  taxonomyHash,
  taxonomyIdentityHash,
  taxonomyReturnHash,
} from "./state";
vi.mock("../botanical-identities/api", () => ({
  getBotanicalIdentity: vi.fn(),
}));
vi.mock("./api", () => ({
  getTree: vi.fn(),
  getIdentityTaxonomy: vi.fn(),
  searchCandidates: vi.fn(),
  confirmLink: vi.fn(),
  unlink: vi.fn(),
}));
const sessionExpired = vi.fn();
let auth: AuthContextValue;
const rootId = "wfo-4100001250",
  genusId = "wfo-4000000001",
  speciesId = "wfo-0000000001";
const identityId = "019a0000-0000-7000-8000-000000000001";
const unresolvedId = "019a0000-0000-7000-8000-000000000002";
const taxon = (
  id: string,
  name: string,
  rank: string,
  parent: string | null,
): Taxon => ({
  source_taxon_id: id,
  scientific_name: name,
  authorship: "L.",
  rank,
  parent_source_taxon_id: parent,
  taxonomic_status: "accepted",
  accepted_source_taxon_id: id,
});
const root = taxon(rootId, "Plantae", "kingdom", "wfo-9971000003"),
  genus = taxon(genusId, "Ocimum", "genus", rootId),
  species = taxon(speciesId, "Ocimum basilicum", "species", genusId);
const source = {
  provider: "wfo" as const,
  version: "2026-06" as const,
  checksum:
    "75f1ad1f371978c9e46f3044152c07ed276fe57be9fb9a15b3621b19cf231987" as const,
  archive_url: "https://zenodo.org/records/20782718",
  license: "https://creativecommons.org/publicdomain/zero/1.0/",
  citation: "World Flora Online",
  retrieved_at: "2026-10-09T14:48:29Z",
  format_version: 1 as const,
};
const counts = { represented: 1, living: 1, current: 1, historical: 0 };
const linked = {
  id: identityId,
  display_label: "Local basil",
  scientific_name: "Local basil",
  common_name: "Basil",
  cultivar_name: null,
  representation: "living" as const,
  retained_records: 3,
  current_records: 3,
  living_records: 1,
  matches_scope: true,
  source_taxon_id: speciesId,
  classification_ids: [rootId, genusId, speciesId],
  unresolved_reason: null,
  synonym_of: null,
};
const unresolved = {
  ...linked,
  id: unresolvedId,
  display_label: "Unknown sage",
  scientific_name: "Unknown sage",
  common_name: null,
  source_taxon_id: null,
  classification_ids: [],
  unresolved_reason: "Not linked to taxonomy source",
};
const tree: Tree = {
  source,
  source_available: true,
  source_preparing: false,
  message: null,
  identities: [linked, unresolved],
  nodes: [root, genus, species].map((taxon) => ({
    taxon,
    parent_id:
      taxon.source_taxon_id === rootId ? null : taxon.parent_source_taxon_id,
    counts,
    identity_ids: [linked.id],
  })),
  counts: { ...counts, represented: 2 },
  unresolved: 1,
};
const link = {
  version: "version-1",
  evidence: {
    source,
    taxon: species,
    classification: [root, genus, species],
    identity_updated_at: "2026-10-09T00:00:00Z",
  },
  confirmed_at: "2026-10-09T14:48:29Z",
  stale: false,
};
afterEach(cleanup);
// jsdom has no pointer capture; the tree uses it for every pointer press.
beforeAll(() => {
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: () => false },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
});
afterAll(() => {
  delete (HTMLElement.prototype as Partial<HTMLElement>).setPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).hasPointerCapture;
  delete (HTMLElement.prototype as Partial<HTMLElement>).releasePointerCapture;
});
function render(ui: ReactElement) {
  return rtlRender(
    <AuthContext.Provider value={auth}>{ui}</AuthContext.Provider>,
  );
}
beforeEach(async () => {
  vi.resetAllMocks();
  const acquired = await acquireTestAuth({ csrfToken: "csrf" });
  auth = { ...acquired.auth, sessionExpired };
  window.history.replaceState(null, "", "#/taxonomy");
  vi.mocked(getTree).mockResolvedValue(tree);
  vi.mocked(searchCandidates).mockResolvedValue([]);
  vi.mocked(getBotanicalIdentity).mockResolvedValue({
    ...unresolved,
    id: unresolvedId,
    created_at: "2026-10-09T00:00:00Z",
    updated_at: "2026-10-09T00:00:00Z",
  });
  vi.mocked(getIdentityTaxonomy).mockResolvedValue({
    source_available: true,
    source_preparing: false,
    source,
    link: null,
    related: [],
  });
});

test("classification expansion, selection, distinct counts and unresolved identities", async () => {
  const user = userEvent.setup();
  render(<TaxonomyScreen />);
  await screen.findByRole("button", { name: "Ocimum genus 1 identity" });
  expect(
    screen.getByRole("heading", { name: "Taxonomy", level: 1 }),
  ).toBeVisible();
  expect(screen.getByRole("region", { name: "Taxonomic tree" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Needs review 1" })).toBeVisible();
  expect(
    screen.queryByRole("button", {
      name: "Ocimum basilicum species 1 identity",
    }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Expand Ocimum" }));
  expect(
    screen.getByRole("button", { name: "Collapse Ocimum" }),
  ).toHaveAttribute("aria-expanded", "true");
  await user.click(
    screen.getByRole("button", { name: "Ocimum genus 1 identity" }),
  );
  expect(window.location.hash).toContain(`taxon=${genusId}`);
  const detail = screen.getByRole("region", { name: "Selected taxon detail" });
  for (const label of ["All 1", "Living 1", "Current 1", "Historical 0"])
    expect(within(detail).getByRole("button", { name: label })).toBeVisible();
  expect(
    within(detail).getByRole("link", { name: /^Local basil/ }),
  ).toHaveAttribute("href", taxonomyIdentityHash(identityId, readState()));
  await user.click(
    within(detail).getByRole("button", { name: "Historical 0" }),
  );
  expect(
    within(detail).getByText(
      "No historical identities here with these filters.",
    ),
  ).toBeVisible();
  const before = vi.mocked(getTree).mock.calls.length;
  await user.click(screen.getByRole("button", { name: "Collapse Ocimum" }));
  expect(vi.mocked(getTree).mock.calls).toHaveLength(before);
  await user.click(screen.getByRole("button", { name: "Needs review 1" }));
  expect(
    screen.getByRole("list", { name: "Unresolved taxonomy" }),
  ).toHaveTextContent("Unknown sage");
  expect(
    await screen.findByRole("link", { name: "Open botanical identity →" }),
  ).toHaveAttribute(
    "href",
    taxonomyIdentityHash(unresolvedId, readState(), true),
  );
  expect(getBotanicalIdentity).toHaveBeenCalledWith(
    unresolvedId,
    auth.capability,
    expect.any(AbortSignal),
  );
});

test("compressed intermediate ranks remain in the full path and can be restored in the hierarchy", async () => {
  const bridge = taxon("wfo-4000000002", "Nepetoideae", "subfamily", rootId);
  vi.mocked(getTree).mockResolvedValue({
    ...tree,
    nodes: [
      tree.nodes[0],
      { taxon: bridge, parent_id: rootId, counts, identity_ids: [identityId] },
      { ...tree.nodes[1], parent_id: bridge.source_taxon_id },
      tree.nodes[2],
    ],
  });
  window.history.replaceState(null, "", `#/taxonomy?taxon=${speciesId}`);
  const user = userEvent.setup();
  render(<TaxonomyScreen />);
  const path = await screen.findByRole("navigation", {
    name: "Classification",
  });
  expect(path).toHaveTextContent("PlantaeOcimumOcimum basilicum");
  await user.click(screen.getByText("Source details"));
  expect(screen.getByText("Nepetoideae (subfamily)")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Nepetoideae subfamily 1 identity" }),
  ).toBeNull();
  await user.click(screen.getByRole("button", { name: "Filters" }));
  await user.click(
    screen.getByRole("checkbox", { name: "Show every source rank" }),
  );
  await user.click(screen.getByRole("button", { name: "Done" }));
  expect(
    screen.getByRole("button", { name: "Nepetoideae subfamily 1 identity" }),
  ).toBeVisible();
});

test("scope and category OR filters, search, URL restoration and unavailable selection", async () => {
  const user = userEvent.setup();
  render(<TaxonomyScreen />);
  await screen.findByText("2 represented identities · 1 unresolved taxonomy");
  await user.click(screen.getByRole("button", { name: "Filters" }));
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Collection representation" }),
    "living",
  );
  await user.click(screen.getByRole("checkbox", { name: "Seeds" }));
  await user.click(screen.getByRole("checkbox", { name: "Plants" }));
  await user.click(screen.getByRole("button", { name: "Done" }));
  await user.type(
    screen.getByRole("searchbox", { name: "Search collection taxonomy" }),
    "Basil",
  );
  await waitFor(() => {
    expect(getTree).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scope: "living",
        record: ["seed_lot", "plant"],
        q: "Basil",
      }),
      auth.capability,
      expect.any(AbortSignal),
    );
  });
  expect(window.location.hash).toContain(
    "record=seed_lot&record=plant&q=Basil",
  );
  act(() => {
    window.history.replaceState(
      null,
      "",
      "#/taxonomy?scope=historical&taxon=wfo-9999999999",
    );
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await screen.findByText(
    "Selected taxon is missing or no longer eligible under these filters.",
  );
  await user.click(screen.getByRole("button", { name: "Filters (1)" }));
  expect(
    screen.getByRole("combobox", { name: "Collection representation" }),
  ).toHaveValue("historical");
  expect(screen.getByRole("checkbox", { name: "Seeds" })).not.toBeChecked();
});

test("optional source absence and empty filter results stay explicit", async () => {
  vi.mocked(getIdentityTaxonomy).mockResolvedValue({
    source_available: false,
    source_preparing: false,
    source: null,
    link: null,
    related: [],
    message: "Not installed",
  });
  vi.mocked(getTree).mockResolvedValue({
    ...tree,
    source_available: false,
    source: null,
    nodes: [],
    unresolved: 2,
    message: "The reviewed WFO taxonomy source is not installed.",
    identities: [unresolved, { ...unresolved, id: "identity-3" }],
  });
  render(<TaxonomyScreen />);
  await screen.findByText(/The optional WFO source is/);
  expect(
    screen.getByRole("button", { name: "Retry source" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Classified —" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Local identities 2" }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    screen.getByRole("list", { name: "Unresolved taxonomy" }),
  ).toHaveTextContent("Unknown sage");
  expect(
    await screen.findByText(/Taxonomy source unavailable/),
  ).toBeInTheDocument();
});

test("Retry source refreshes the selected identity editor when the configured source becomes available", async () => {
  window.history.replaceState(
    null,
    "",
    `#/taxonomy?panel=unresolved&identity=${unresolvedId}`,
  );
  vi.mocked(getTree)
    .mockResolvedValueOnce({
      ...tree,
      source_available: false,
      source: null,
      nodes: [],
      message: "WFO source is not installed",
    })
    .mockResolvedValue(tree);
  vi.mocked(getIdentityTaxonomy)
    .mockResolvedValueOnce({
      source_available: false,
      source_preparing: false,
      source: null,
      link: null,
      related: [],
      message: "WFO source is not installed",
    })
    .mockResolvedValue({
      source_available: true,
      source_preparing: false,
      source,
      link: null,
      related: [],
    });
  const user = userEvent.setup();
  render(<TaxonomyScreen />);
  await screen.findByText(/Taxonomy source unavailable/);
  expect(
    screen.queryByRole("textbox", { name: "Search WFO names" }),
  ).toBeNull();
  await user.click(screen.getByRole("button", { name: "Retry source" }));
  expect(
    await screen.findByRole("textbox", { name: "Search WFO names" }),
  ).toBeVisible();
  expect(getBotanicalIdentity).toHaveBeenCalledTimes(2);
  expect(getIdentityTaxonomy).toHaveBeenCalledTimes(2);
  expect(confirmLink).not.toHaveBeenCalled();
});

test("canonical taxonomy URL excludes transient expansion state", () => {
  const state = readState(
    "#/taxonomy?scope=living&record=plant&record=seed_lot&record=plant&q=%25_&taxon=wfo-0000000001&expanded=foo",
  );
  expect(taxonomyHash(state)).toBe(
    "#/taxonomy?scope=living&record=seed_lot&record=plant&q=%25_&taxon=wfo-0000000001",
  );
  expect(readState("#/taxonomy?scope=bogus&record=bogus&taxon=bogus")).toEqual({
    scope: "all",
    record: [],
    q: "",
    taxon: "",
  });
});

test("a missing WFO index leaves the local name and lets the user retry candidate search", async () => {
  const user = userEvent.setup();
  vi.mocked(searchCandidates)
    .mockRejectedValueOnce(
      new ApiError(
        503,
        null,
        {
          detail: { code: "taxonomy_unavailable", message: "Missing index" },
        },
        "req-candidate",
      ),
    )
    .mockResolvedValueOnce([
      { taxon: species, classification: [root, genus, species] },
    ]);
  render(
    <IdentityTaxonomyPanel
      identityId={identityId}
      scientificName="Ocimum basilicum"
      updatedAt="2026-10-09T00:00:00Z"
    />,
  );
  expect(await screen.findByText("req-candidate")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Open Data sources" }),
  ).toHaveAttribute("href", "#/data-sources");
  expect(screen.getByRole("textbox", { name: "Search WFO names" })).toHaveValue(
    "Ocimum basilicum",
  );
  await user.click(
    screen.getByRole("button", { name: "Search taxonomy source" }),
  );
  expect(
    await screen.findByRole("button", {
      name: /Ocimum basilicum L. · species · accepted/,
    }),
  ).toBeVisible();
  expect(screen.queryByText("req-candidate")).toBeNull();
});

test("explicit search, candidate inspection and confirmation preserve literal source identity", async () => {
  const user = userEvent.setup();
  vi.mocked(searchCandidates).mockResolvedValue([
    { taxon: species, classification: [root, genus, species] },
  ]);
  render(
    <IdentityTaxonomyPanel
      identityId="identity-1"
      scientificName=""
      updatedAt="2026-10-09T00:00:00Z"
    />,
  );
  await screen.findByText("No taxonomy source is linked.");
  await user.type(
    screen.getByRole("textbox", { name: "Search WFO names" }),
    "Ocimum",
  );
  expect(searchCandidates).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("button", { name: "Search taxonomy source" }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: /Ocimum basilicum L\. · species · accepted/,
    }),
  );
  // PROD-FIX-001: the review sits above the candidate list and takes focus, so Confirm is
  // in view without scrolling the inspector.
  const reviewHeading = screen.getByRole("heading", {
    name: "Review exact source taxon",
  });
  expect(reviewHeading).toHaveFocus();
  const firstCandidate = screen.getByRole("button", {
    name: /Ocimum basilicum L\. · species · accepted/,
  });
  expect(
    reviewHeading.compareDocumentPosition(firstCandidate) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(confirmLink).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole("button", { name: "Confirm taxonomy link" }),
  );
  await waitFor(() => {
    expect(confirmLink).toHaveBeenCalledWith(
      "identity-1",
      {
        source_taxon_id: speciesId,
        checksum: source.checksum,
        expected_version: null,
        identity_updated_at: "2026-10-09T00:00:00Z",
      },
      "csrf",
      auth.capability,
    );
  });
});

test("an unlinked identity opens with its own name already searched, once", async () => {
  const user = userEvent.setup();
  vi.mocked(searchCandidates).mockResolvedValue([
    { taxon: species, classification: [root, genus, species] },
  ]);
  render(
    <IdentityTaxonomyPanel
      identityId={identityId}
      scientificName="Ocimum basilicum"
      updatedAt="2026-10-09T00:00:00Z"
      collapseSearch
    />,
  );
  const candidateButton = await screen.findByRole("button", {
    name: /Ocimum basilicum L\. · species · accepted/,
  });
  const field = screen.getByRole("textbox", { name: "Search WFO names" });
  expect(field).toHaveValue("Ocimum basilicum");
  expect(searchCandidates).toHaveBeenCalledTimes(1);
  // Nothing is chosen for the owner, and opening the panel does not move focus.
  expect(candidateButton).toHaveAttribute("aria-pressed", "false");
  expect(document.body).toHaveFocus();

  await user.clear(field);
  await user.type(field, "Ocimum");
  expect(searchCandidates).toHaveBeenCalledTimes(1);
  await user.click(
    screen.getByRole("button", { name: "Search taxonomy source" }),
  );
  await waitFor(() => {
    expect(searchCandidates).toHaveBeenCalledTimes(2);
  });
  expect(vi.mocked(searchCandidates).mock.calls[1]?.[1]).toBe("Ocimum");
});

test("a link that needs review proposes its current taxon for a one-click confirmation", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityTaxonomy).mockResolvedValue({
    source_available: true,
    source_preparing: false,
    source,
    link: { ...link, stale: true },
    related: [],
  });
  vi.mocked(searchCandidates).mockResolvedValue([
    { taxon: genus, classification: [root, genus] },
    { taxon: species, classification: [root, genus, species] },
  ]);
  render(
    <IdentityTaxonomyPanel
      identityId={identityId}
      scientificName="Ocimum basilicum"
      updatedAt="2026-10-10T00:00:00Z"
    />,
  );
  const confirm = await screen.findByRole("button", {
    name: "Confirm taxonomy link",
  });
  expect(
    screen.getByRole("heading", { name: "Review exact source taxon" }),
  ).not.toHaveFocus();
  expect(
    screen.queryByText(/Confirmation replaces the current taxonomy/i),
  ).not.toBeInTheDocument();
  await user.click(confirm);
  expect(vi.mocked(confirmLink).mock.calls[0]?.[1]).toMatchObject({
    source_taxon_id: speciesId,
    expected_version: "version-1",
    identity_updated_at: "2026-10-10T00:00:00Z",
  });
});

test.each([
  // The search is a prefix match, so a shorter new name still returns the old taxon.
  ["Salvia officinalis", [{ taxon: genus, classification: [root, genus] }]],
  [
    "Ocimum",
    [
      { taxon: genus, classification: [root, genus] },
      { taxon: species, classification: [root, genus, species] },
    ],
  ],
])(
  "an identity renamed to %s lists its linked taxon first without selecting it",
  async (name, results) => {
    vi.mocked(getIdentityTaxonomy).mockResolvedValue({
      source_available: true,
      source_preparing: false,
      source,
      link: { ...link, stale: true },
      related: [],
    });
    vi.mocked(searchCandidates).mockResolvedValue(results);
    render(
      <IdentityTaxonomyPanel
        identityId={identityId}
        scientificName={name}
        updatedAt="2026-10-10T00:00:00Z"
      />,
    );
    const linked = await screen.findByRole("button", {
      name: /Ocimum basilicum L\. · species · accepted/,
    });
    expect(linked).toHaveAttribute("aria-pressed", "false");
    const other = screen.getByRole("button", { name: /Ocimum .*genus/ });
    expect(
      linked.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Confirm taxonomy link" }),
    ).not.toBeInTheDocument();
  },
);

test("signing in again keeps the owner's choice over the proposed taxon", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityTaxonomy).mockResolvedValue({
    source_available: true,
    source_preparing: false,
    source,
    link: { ...link, stale: true },
    related: [],
  });
  vi.mocked(searchCandidates).mockImplementation(() =>
    Promise.resolve([
      { taxon: species, classification: [root, genus, species] },
      { taxon: genus, classification: [root, genus] },
    ]),
  );
  const panel = (value: AuthContextValue) => (
    <AuthContext.Provider value={value}>
      <IdentityTaxonomyPanel
        identityId={identityId}
        scientificName="Ocimum basilicum"
        updatedAt="2026-10-10T00:00:00Z"
      />
    </AuthContext.Provider>
  );
  const view = rtlRender(panel(auth));
  await user.click(
    await screen.findByRole("button", { name: /Ocimum .*genus/ }),
  );
  view.rerender(panel({ ...auth, state: { status: "restoring" } }));
  view.rerender(panel(auth));
  await waitFor(() => {
    expect(searchCandidates).toHaveBeenCalledTimes(2);
  });
  await waitFor(() => {
    expect(
      screen.getByRole("button", { name: /Ocimum .*genus/ }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});

test("a rename found while reviewing starts the review again with the new name", async () => {
  const user = userEvent.setup();
  window.history.replaceState(
    null,
    "",
    `#/taxonomy?panel=unresolved&identity=${unresolvedId}`,
  );
  vi.mocked(searchCandidates).mockResolvedValue([
    { taxon: species, classification: [root, genus, species] },
  ]);
  vi.mocked(confirmLink).mockRejectedValue(new ApiError(409));
  render(<TaxonomyScreen />);
  await user.click(
    await screen.findByRole("button", {
      name: /Ocimum basilicum L\. · species · accepted/,
    }),
  );
  await user.click(
    screen.getByRole("button", { name: "Confirm taxonomy link" }),
  );
  await screen.findByText(/This identity or source link changed/);
  vi.mocked(getBotanicalIdentity).mockResolvedValue({
    ...unresolved,
    id: unresolvedId,
    scientific_name: "Salvia officinalis",
    created_at: "2026-10-09T00:00:00Z",
    updated_at: "2026-10-11T00:00:00Z",
  });
  await user.click(
    screen.getByRole("button", { name: "Refresh identity and review again" }),
  );
  await waitFor(() => {
    expect(vi.mocked(searchCandidates).mock.lastCall?.[1]).toBe(
      "Salvia officinalis",
    );
  });
  expect(screen.getByRole("textbox", { name: "Search WFO names" })).toHaveValue(
    "Salvia officinalis",
  );
  expect(
    screen.queryByRole("button", { name: "Confirm taxonomy link" }),
  ).not.toBeInTheDocument();
});

test("a valid link does not trigger a search", async () => {
  vi.mocked(getIdentityTaxonomy).mockResolvedValue({
    source_available: true,
    source_preparing: false,
    source,
    link,
    related: [],
  });
  render(
    <IdentityTaxonomyPanel
      identityId={identityId}
      scientificName="Ocimum basilicum"
      updatedAt="2026-10-09T00:00:00Z"
    />,
  );
  await screen.findByRole("navigation", { name: "Taxonomy classification" });
  expect(searchCandidates).not.toHaveBeenCalled();
});

test("confirming the default review identity preserves its inspector while the queue updates", async () => {
  window.history.replaceState(null, "", "#/taxonomy?panel=unresolved");
  vi.mocked(getTree)
    .mockResolvedValueOnce(tree)
    .mockResolvedValue({
      ...tree,
      identities: [
        linked,
        {
          ...unresolved,
          classification_ids: linked.classification_ids,
          unresolved_reason: null,
        },
      ],
      unresolved: 0,
    });
  vi.mocked(searchCandidates).mockResolvedValue([
    { taxon: species, classification: [root, genus, species] },
  ]);
  const user = userEvent.setup();
  render(<TaxonomyScreen />);
  const search = await screen.findByRole("textbox", {
    name: "Search WFO names",
  });
  expect(search).toHaveValue("Unknown sage");
  await user.clear(search);
  await user.type(search, "Ocimum");
  await user.click(
    screen.getByRole("button", { name: "Search taxonomy source" }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: /Ocimum basilicum L\. · species · accepted/,
    }),
  );
  await user.click(
    screen.getByRole("button", { name: "Confirm taxonomy link" }),
  );
  expect(
    await screen.findByText(
      "Taxonomy link confirmed. Botanical identity names are unchanged.",
    ),
  ).toBeVisible();
  await screen.findByText("No unresolved identities match these filters.");
  expect(
    screen.getByRole("heading", { name: "Unknown sage", level: 3 }),
  ).toBeVisible();
  expect(readState().identity).toBe(unresolvedId);
  expect(confirmLink).toHaveBeenCalledTimes(1);
});

test("breadcrumb and Related in my collection remain read-only", async () => {
  vi.mocked(getIdentityTaxonomy).mockResolvedValue({
    source_available: true,
    source_preparing: false,
    source,
    link,
    related: [
      {
        identity: { ...linked, id: "peer", display_label: "Holy basil" },
        relation: "Same genus",
      },
    ],
  });
  render(
    <IdentityTaxonomyPanel
      identityId="identity-1"
      scientificName=""
      updatedAt="2026-10-09T00:00:00Z"
      summary
    />,
  );
  const path = await screen.findByRole("navigation", {
    name: "Taxonomy classification",
  });
  expect(within(path).getByRole("link", { name: "Ocimum" })).toHaveAttribute(
    "href",
    `#/taxonomy?taxon=${genusId}`,
  );
  expect(
    screen.getByRole("region", { name: "Related in my collection" }),
  ).toHaveTextContent("Same genus");
  expect(screen.getByRole("link", { name: "Holy basil" })).toHaveAttribute(
    "href",
    "#/identities/peer",
  );
  expect(confirmLink).not.toHaveBeenCalled();
  expect(unlink).not.toHaveBeenCalled();
});

test("reloading an unavailable source discards previously inspected candidates", async () => {
  const user = userEvent.setup();
  vi.mocked(searchCandidates).mockResolvedValue([
    { taxon: species, classification: [root, genus, species] },
  ]);
  render(
    <IdentityTaxonomyPanel
      identityId="identity-1"
      scientificName=""
      updatedAt="2026-10-09T00:00:00Z"
    />,
  );
  await screen.findByText("No taxonomy source is linked.");
  await user.type(
    screen.getByRole("textbox", { name: "Search WFO names" }),
    "Ocimum",
  );
  await user.click(
    screen.getByRole("button", { name: "Search taxonomy source" }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: /Ocimum basilicum L\. · species · accepted/,
    }),
  );
  expect(
    screen.getByRole("button", { name: "Confirm taxonomy link" }),
  ).toBeEnabled();
  vi.mocked(getIdentityTaxonomy).mockResolvedValue({
    source_available: false,
    source_preparing: false,
    source: null,
    link: null,
    message: "Not installed",
    related: [],
  });
  await user.click(screen.getByRole("button", { name: "Reload taxonomy" }));
  await screen.findByText(/Taxonomy source unavailable/);
  expect(
    screen.queryByRole("button", { name: "Confirm taxonomy link" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("Searching local source…")).not.toBeInTheDocument();
  expect(confirmLink).not.toHaveBeenCalled();
});

test("source matching rejects a whitespace-only prefix before searching", async () => {
  const user = userEvent.setup();
  render(
    <IdentityTaxonomyPanel
      identityId={identityId}
      scientificName=""
      updatedAt="2026-10-09T00:00:00Z"
    />,
  );
  await screen.findByText("No taxonomy source is linked.");
  await user.type(
    screen.getByRole("textbox", { name: "Search WFO names" }),
    "  ",
  );
  await user.click(
    screen.getByRole("button", { name: "Search taxonomy source" }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent("at least 2 characters");
  expect(searchCandidates).not.toHaveBeenCalled();
});

test("a 409 refreshes the authoritative identity and requires new candidate review", async () => {
  const user = userEvent.setup();
  const updatedAt = "2026-10-10T00:00:00Z";
  vi.mocked(searchCandidates).mockResolvedValue([
    { taxon: species, classification: [root, genus, species] },
  ]);
  vi.mocked(confirmLink)
    .mockRejectedValueOnce(new ApiError(409))
    .mockResolvedValue(undefined);
  vi.mocked(getBotanicalIdentity).mockResolvedValue({
    ...linked,
    id: identityId,
    display_label: "Updated local basil",
    scientific_name: "Updated local basil",
    created_at: "2026-10-09T00:00:00Z",
    updated_at: updatedAt,
  });
  render(
    <IdentityTaxonomyPanel
      identityId={identityId}
      scientificName=""
      updatedAt="2026-10-09T00:00:00Z"
    />,
  );
  await screen.findByText("No taxonomy source is linked.");
  await user.type(
    screen.getByRole("textbox", { name: "Search WFO names" }),
    "Ocimum",
  );
  await user.click(
    screen.getByRole("button", { name: "Search taxonomy source" }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: /Ocimum basilicum L\. · species · accepted/,
    }),
  );
  await user.click(
    screen.getByRole("button", { name: "Confirm taxonomy link" }),
  );
  await screen.findByText(/This identity or source link changed/);
  expect(
    screen.getByRole("button", { name: "Confirm taxonomy link" }),
  ).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: "Refresh identity and review again" }),
  );
  expect(getBotanicalIdentity).toHaveBeenCalledWith(
    identityId,
    auth.capability,
  );
  await screen.findByText("Updated local basil");
  expect(
    screen.queryByRole("button", { name: "Confirm taxonomy link" }),
  ).not.toBeInTheDocument();
  expect(confirmLink).toHaveBeenCalledTimes(1);
  await user.clear(screen.getByRole("textbox", { name: "Search WFO names" }));
  await user.type(
    screen.getByRole("textbox", { name: "Search WFO names" }),
    "Ocimum",
  );
  await user.click(
    screen.getByRole("button", { name: "Search taxonomy source" }),
  );
  await user.click(
    await screen.findByRole("button", {
      name: /Ocimum basilicum L\. · species · accepted/,
    }),
  );
  expect(confirmLink).toHaveBeenCalledTimes(1);
  await user.click(
    screen.getByRole("button", { name: "Confirm taxonomy link" }),
  );
  await waitFor(() => {
    expect(confirmLink).toHaveBeenLastCalledWith(
      identityId,
      expect.objectContaining({
        identity_updated_at: updatedAt,
        expected_version: null,
      }),
      "csrf",
      auth.capability,
    );
  });
});

test("request failure can retry without treating source absence as an API error", async () => {
  const user = userEvent.setup();
  vi.mocked(getTree)
    .mockRejectedValueOnce(new ApiError(500))
    .mockResolvedValue(tree);
  render(<TaxonomyScreen />);
  await screen.findByRole("alert");
  await user.click(screen.getByRole("button", { name: "Retry taxonomy" }));
  await screen.findByRole("button", { name: "Needs review 1" });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("review selection and return context are canonical and cannot redirect externally", () => {
  const hash = `#/taxonomy?scope=current&record=seed_lot&taxon=${genusId}&panel=unresolved&identity=${unresolvedId}`;
  const state = readState(hash);
  expect(taxonomyHash(state)).toBe(hash);
  const identityHash = taxonomyIdentityHash(unresolvedId, state, true);
  expect(taxonomyReturnHash(identityHash)).toBe(hash);
  expect(
    taxonomyReturnHash(
      "#/identities/example?taxonomy_return=https%3A%2F%2Fevil.example",
    ),
  ).toBeNull();
  expect(
    taxonomyReturnHash(
      "#/identities/example?taxonomy_return=%23%2Ftaxonomy-fake",
    ),
  ).toBeNull();
  expect(
    readState("#/taxonomy?panel=unresolved&identity=invalid").identity,
  ).toBeUndefined();
});

test("inspector jump controls move keyboard focus and the filter drawer restores focus", async () => {
  const user = userEvent.setup();
  render(<TaxonomyScreen />);
  await user.click(
    await screen.findByRole("button", { name: "Needs review 1" }),
  );
  await user.click(screen.getByRole("button", { name: "Inspect selection ↓" }));
  expect(
    screen.getByRole("region", { name: "Selected taxon detail" }),
  ).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "↑ Back to hierarchy" }));
  expect(screen.getByRole("region", { name: "Taxonomic tree" })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "Filters" }));
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: "Filters" })).toHaveFocus();
});

test("Tree Explorer mode preserves filters/selection, restores URL state and keeps missing-source local review", async () => {
  const user = userEvent.setup();
  window.history.replaceState(
    null,
    "",
    `#/taxonomy?scope=current&record=plant&taxon=${speciesId}&view=tree`,
  );
  render(<TaxonomyScreen />);
  expect(
    await screen.findByRole("region", { name: "Interactive taxonomy diagram" }),
  ).toBeVisible();
  expect(getTree).toHaveBeenLastCalledWith(
    expect.objectContaining({
      scope: "current",
      record: ["plant"],
    }),
    auth.capability,
    expect.any(AbortSignal),
  );
  await user.click(screen.getByRole("button", { name: "List" }));
  expect(
    await screen.findByRole("list", { name: "Taxonomic classification" }),
  ).toBeVisible();
  expect(readState()).toMatchObject({
    scope: "current",
    record: ["plant"],
    taxon: speciesId,
  });
  expect(window.location.hash).not.toContain("view=tree");
  vi.mocked(getTree).mockResolvedValue({
    ...tree,
    source_available: false,
    source: null,
    nodes: [],
    message: "WFO source is not installed",
  });
  vi.mocked(getIdentityTaxonomy).mockResolvedValue({
    source_available: false,
    source_preparing: false,
    source: null,
    link: null,
    related: [],
  });
  await user.click(screen.getByRole("button", { name: "Tree" }));
  cleanup();
  render(<TaxonomyScreen />);
  expect(
    await screen.findByText(/The tree needs the World Flora Online source/),
  ).toBeVisible();
  expect(
    screen.queryByRole("region", { name: "Interactive taxonomy diagram" }),
  ).toBeNull();
  expect(
    screen.getByRole("list", { name: "Unresolved taxonomy" }),
  ).toBeVisible();
});

test("compressed directory header and fullscreen fallback preserve the same graph camera and restore focus", async () => {
  window.history.replaceState(
    null,
    "",
    `#/taxonomy?view=tree&taxon=${speciesId}`,
  );
  const user = userEvent.setup();
  const { unmount } = render(<TaxonomyScreen />);
  const diagram = await screen.findByRole("region", {
    name: "Interactive taxonomy diagram",
  });
  expect(
    screen
      .getByRole("searchbox", { name: "Search collection taxonomy" })
      .closest("header"),
  ).toContainElement(screen.getByRole("button", { name: "List" }));
  await user.click(screen.getByRole("button", { name: "Zoom in" }));
  const world = diagram.querySelector(".tree-world"),
    camera = world?.getAttribute("style");
  const trigger = screen.getByRole("button", { name: "Fullscreen" });
  await user.click(trigger);
  const immersive = screen.getByRole("dialog", {
    name: "Collection taxonomy workspace",
  });
  expect(immersive).toHaveClass("taxonomy-stage--fullscreen");
  expect(screen.getByText(/Browser fullscreen unavailable/)).toBeVisible();
  expect(
    screen.getByRole("region", { name: "Interactive taxonomy diagram" }),
  ).toBe(diagram);
  expect(diagram.querySelector(".tree-world")).toBe(world);
  expect(world?.getAttribute("style")).toBe(camera);
  await user.keyboard("{Escape}");
  expect(
    screen.queryByRole("dialog", { name: "Collection taxonomy workspace" }),
  ).toBeNull();
  expect(trigger).toHaveFocus();
  expect(world?.getAttribute("style")).toBe(camera);
  expect(window.location.hash).toContain(`taxon=${speciesId}`);
  unmount();
  expect(document.body.style.overflow).toBe("");
});

test("native fullscreen external exit, denied request and navigation cleanup leave the workspace usable", async () => {
  let active: Element | null = null;
  const request = vi.fn(() => {
    active = document.querySelector(".taxonomy-screen");
    document.dispatchEvent(new Event("fullscreenchange"));
    return Promise.resolve();
  });
  const exit = vi.fn(() => {
    active = null;
    document.dispatchEvent(new Event("fullscreenchange"));
    return Promise.resolve();
  });
  Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
    configurable: true,
    value: request,
  });
  Object.defineProperty(document, "exitFullscreen", {
    configurable: true,
    value: exit,
  });
  Object.defineProperty(document, "fullscreenElement", {
    configurable: true,
    get: () => active,
  });
  try {
    window.history.replaceState(
      null,
      "",
      `#/taxonomy?view=tree&taxon=${speciesId}`,
    );
    const user = userEvent.setup(),
      { unmount } = render(<TaxonomyScreen />);
    await screen.findByRole("region", { name: "Interactive taxonomy diagram" });
    let finishRequest: (() => void) | undefined;
    request.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishRequest = resolve;
        }),
    );
    await user.click(screen.getByRole("button", { name: "Fullscreen" }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("dialog", { name: "Collection taxonomy workspace" }),
    ).toBeNull();
    await act(async () => {
      active = document.querySelector(".taxonomy-screen");
      document.dispatchEvent(new Event("fullscreenchange"));
      finishRequest?.();
      await Promise.resolve();
    });
    expect(
      await screen.findByRole("dialog", {
        name: "Collection taxonomy workspace",
      }),
    ).toBeVisible();
    act(() => {
      active = null;
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(
      screen.queryByRole("dialog", { name: "Collection taxonomy workspace" }),
    ).toBeNull();
    request.mockRejectedValueOnce(new Error("Denied"));
    await user.click(screen.getByRole("button", { name: "Fullscreen" }));
    expect(
      await screen.findByText(/Browser fullscreen unavailable/),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Exit fullscreen" }));
    await user.click(screen.getByRole("button", { name: "Fullscreen" }));
    exit.mockRejectedValueOnce(new Error("Native exit failed"));
    await user.click(screen.getByRole("button", { name: "Exit fullscreen" }));
    expect(
      await screen.findByText("Use your browser's fullscreen control to exit."),
    ).toBeVisible();
    unmount();
    expect(exit).toHaveBeenCalled();
  } finally {
    delete (HTMLElement.prototype as Partial<HTMLElement>).requestFullscreen;
    delete (document as Partial<Document>).exitFullscreen;
    Reflect.deleteProperty(document, "fullscreenElement");
  }
});

test("logout-failed retains loaded taxonomy tree without issuing new protected reads", async () => {
  window.history.replaceState(null, "", `#/taxonomy?taxon=${speciesId}`);
  const { auth: baseAuth } = await acquireTestAuth();
  const view = rtlRender(
    <AuthContext.Provider value={baseAuth}>
      <TaxonomyScreen />
    </AuthContext.Provider>,
  );
  await screen.findByRole("navigation", { name: "Classification" });
  const callsBeforeLock = vi.mocked(getTree).mock.calls.length;

  view.rerender(
    <AuthContext.Provider
      value={{
        ...baseAuth,
        state: {
          status: "logout-failed",
          session: {
            user_id: identityId,
            login_name: "owner",
            display_name: "Owner",
            owner: true,
            canonical_origin: "http://localhost:15174",
            demo_readonly: false,
          },
          csrfToken: "stale",
          message: "Sign out failed.",
        },
      }}
    >
      <TaxonomyScreen />
    </AuthContext.Provider>,
  );
  await Promise.resolve();
  expect(vi.mocked(getTree).mock.calls.length).toBe(callsBeforeLock);
  expect(
    screen.getByRole("navigation", { name: "Classification" }),
  ).toBeVisible();
});

test("displays preparing message when WFO reference data is being prepared in the background", async () => {
  vi.mocked(getTree).mockResolvedValue({
    ...tree,
    source_available: false,
    source_preparing: true,
    source: null,
    nodes: [],
    message: "Reference data is being prepared in the background.",
  });
  render(<TaxonomyScreen />);
  expect(
    await screen.findByText("Reference data is being prepared…"),
  ).toBeVisible();
  // The structured flag drives the notice; the server sentence is not repeated next to it.
  expect(
    screen.queryByText(/prepared in the background/),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText(
      "Retry checks whether background preparation has finished.",
    ),
  ).toBeVisible();
});

test("closing the details gives the tree the full width until the next selection", async () => {
  window.history.replaceState(
    null,
    "",
    `#/taxonomy?view=tree&taxon=${genusId}`,
  );
  const user = userEvent.setup();
  render(<TaxonomyScreen />);
  await user.click(
    await screen.findByRole("button", { name: "Close details" }),
  );
  expect(
    screen.queryByRole("region", { name: "Selected taxon detail" }),
  ).toBeNull();
  expect(readState().taxon).toBe("");
  expect(screen.getByRole("region", { name: "Taxonomic tree" })).toHaveFocus();
  // Back restores the taxon in the address, and the panel with it.
  act(() => {
    window.history.replaceState(
      null,
      "",
      `#/taxonomy?view=tree&taxon=${genusId}`,
    );
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await user.click(screen.getByRole("button", { name: "Close details" }));
  await user.click(
    screen.getByRole("button", { name: "Ocimum, genus, 1 identity" }),
  );
  expect(
    screen.getByRole("region", { name: "Selected taxon detail" }),
  ).toBeVisible();
});

test.each(["", "&view=tree"])(
  "Expand all, Collapse all and one branch work the same in both views%s",
  async (view) => {
    vi.mocked(getTree).mockResolvedValue({
      ...tree,
      nodes: [
        ...tree.nodes,
        {
          taxon: taxon("wfo-4000000009", "Aloe", "genus", rootId),
          parent_id: rootId,
          counts,
          identity_ids: [identityId],
        },
      ],
    });
    window.history.replaceState(null, "", `#/taxonomy?scope=all${view}`);
    const user = userEvent.setup();
    render(<TaxonomyScreen />);
    const browser = await screen.findByRole("region", {
      name: "Taxonomic tree",
    });
    const names = () =>
      within(browser)
        .getAllByRole("button", { name: /1 identity/ })
        .map(
          (button) =>
            button.getAttribute("aria-label")?.split(",")[0] ??
            button.textContent,
        );
    await user.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(names()).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Expand all" }));
    expect(names()).toHaveLength(4);
    await user.click(
      within(browser).getByRole("button", { name: /^Ocimum,? genus/ }),
    );
    await user.click(
      screen.getByRole("button", { name: "Show only this branch" }),
    );
    expect(names()).toHaveLength(3);
    expect(readState().branch).toBe(genusId);
    await user.click(screen.getByRole("button", { name: "Show all branches" }));
    expect(readState().branch).toBeUndefined();
  },
);

test("the menu holds Recheck all, the catalogue and the source; a working source adds no line", async () => {
  const user = userEvent.setup();
  render(<TaxonomyScreen />);
  expect(
    await screen.findByText(
      "1 identity in 0 families. Names from World Flora Online, 2026-06.",
    ),
  ).toBeVisible();
  expect(screen.queryByText(source.citation)).toBeNull();
  expect(screen.queryByRole("button", { name: "Recheck all" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "More actions" }));
  expect(screen.getByText(source.citation)).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Browse catalogue" }),
  ).toHaveAttribute("href", "#/reference-catalog");
  expect(screen.getByRole("button", { name: "Recheck all" })).toBeVisible();
});

test("on a phone a link or a tap opens the details sheet, and a search does not reopen it", async () => {
  window.matchMedia = vi.fn(
    (query: string) =>
      ({
        matches: query === "(max-width: 48rem)",
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );
  window.history.replaceState(null, "", `#/taxonomy?taxon=${genusId}`);
  const user = userEvent.setup();
  render(<TaxonomyScreen />);
  const close = async () => {
    const sheet = await screen.findByRole("dialog", { name: "Ocimum" });
    expect(
      within(sheet).getByRole("link", { name: /^Local basil/ }),
    ).toBeVisible();
    await user.click(within(sheet).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Ocimum" })).toBeNull();
    expect(readState().taxon).toBe(genusId);
  };
  await close();
  await user.type(
    screen.getByRole("searchbox", { name: "Search collection taxonomy" }),
    "Basil",
  );
  const row = await screen.findByRole("button", { name: /^Ocimum genus/ });
  expect(screen.queryByRole("dialog", { name: "Ocimum" })).toBeNull();
  await user.click(row);
  await close();
});

test("a taxon chosen from the path is shown again after Collapse all", async () => {
  window.history.replaceState(null, "", `#/taxonomy?taxon=${speciesId}`);
  const user = userEvent.setup();
  render(<TaxonomyScreen />);
  const path = await screen.findByRole("navigation", {
    name: "Classification",
  });
  await user.click(screen.getByRole("button", { name: "Collapse all" }));
  expect(screen.queryByRole("button", { name: /^Ocimum genus/ })).toBeNull();
  await user.click(within(path).getByRole("button", { name: "Ocimum" }));
  expect(screen.getByRole("button", { name: /^Ocimum genus/ })).toBeVisible();
});

test("UI-SCROLL-001: taxonomy review list releases max-height cap on narrow and short viewports", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync("src/taxonomy/explorer.css", "utf8");
  const narrowBlock =
    /@media\s*\(max-width:\s*48rem\)\s*\{[\s\S]*?\.taxonomy-review-list\s*\{([^}]*)\}/.exec(
      css,
    )?.[1];
  expect(narrowBlock).toBeDefined();
  expect(narrowBlock).toMatch(/max-height:\s*none/);
  expect(narrowBlock).toMatch(/overflow:\s*visible/);

  const shortBlock =
    /@media\s*\(max-height:\s*30rem\)\s*\{\s*\.taxonomy-stage:not\(\.taxonomy-stage--fullscreen\)\s+\.taxonomy-review-list\s*\{([^}]*)\}/.exec(
      css,
    )?.[1];
  expect(shortBlock).toBeDefined();
  expect(shortBlock).toMatch(/max-height:\s*none/);
  expect(shortBlock).toMatch(/overflow:\s*visible/);

  const refinementCss = readFileSync("src/taxonomy/refinement.css", "utf8");
  expect(refinementCss).toMatch(
    /\.task-dialog\.taxonomy-stage--fullscreen\s*\{[^}]*min-height:\s*0/,
  );
  const shortStageBlock =
    /@media\s*\(max-height:\s*30rem\)\s*\{([\s\S]*?)\n {2}\}/.exec(
      refinementCss,
    )?.[1];
  expect(shortStageBlock).toBeDefined();
  expect(shortStageBlock).toMatch(
    /\.task-dialog\.taxonomy-stage:not\(\.taxonomy-stage--fullscreen\)[\s\S]*?height:\s*auto[\s\S]*?min-height:\s*0/,
  );
  expect(shortStageBlock).toMatch(
    /\.taxonomy-workspace[\s\S]*?flex:\s*none[\s\S]*?height:\s*auto/,
  );
});
