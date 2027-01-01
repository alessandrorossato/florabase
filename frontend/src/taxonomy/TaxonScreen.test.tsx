import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import {
  applyServerCapabilities,
  resetServerCapabilities,
} from "../mobile/capabilities";
import { isNativeShell } from "../mobile/runtime";
import { acquireTestAuth } from "../test/auth";
import {
  getTaxon,
  putTaxonArticle,
  type TaxonArticle,
  type TaxonDetail,
} from "./taxaApi";
import { IdentityLineage } from "../botanical-identities/IdentityLineage";
import { TaxonDetails } from "./TaxonDetails";
import { TaxonScreen } from "./TaxonScreen";

vi.mock("../mobile/runtime", () => ({
  isNativeShell: vi.fn(() => false),
}));
vi.mock("./taxaApi", async (original) => ({
  ...(await original<typeof import("./taxaApi")>()),
  getTaxon: vi.fn(),
  putTaxonArticle: vi.fn(),
}));

const englishArticle: TaxonArticle = {
  language: "en",
  title: "Solanaceae",
  source_url: "https://en.wikipedia.org/wiki/Solanaceae",
  licence_label: "CC BY-SA 4.0",
  licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
  revision_at: "2026-11-01T10:00:00Z",
  retrieved_at: "2026-12-24T10:00:00Z",
  introduction: "Solanaceae, commonly known as the nightshades, is a family.",
  groups: [
    {
      key: "description",
      health_caution: false,
      sections: [{ heading: null, depth: 1, text: "Five-petaled flowers." }],
    },
    {
      key: "uses",
      health_caution: true,
      sections: [{ heading: "Food", depth: 1, text: "Tomatoes and peppers." }],
    },
  ],
};

const italianArticle: TaxonArticle = {
  ...englishArticle,
  language: "it",
  title: "Solanaceae",
  source_url: "https://it.wikipedia.org/wiki/Solanaceae",
  introduction: "Le Solanacee sono una famiglia di piante.",
};

function makeDetail(overrides: Partial<TaxonDetail> = {}): TaxonDetail {
  return {
    wfo_id: "wfo-7000000561",
    rank: "family",
    scientific_name: "Solanaceae",
    authorship: "Juss.",
    in_collection_tree: true,
    path: [
      {
        wfo_id: "wfo-9000000001",
        rank: "order",
        scientific_name: "Solanales",
      },
      {
        wfo_id: "wfo-7000000561",
        rank: "family",
        scientific_name: "Solanaceae",
      },
    ],
    article: englishArticle,
    other_articles: [italianArticle],
    summaries: [],
    languages: ["en", "it"],
    asked_languages: ["en", "it"],
    wikipedia_status: "ready",
    identity_count: 13,
    identities: [],
    children: [
      {
        wfo_id: "wfo-4000006608",
        rank: "genus",
        scientific_name: "Capsicum",
        identity_count: 1,
        identities: [
          {
            id: "01960000-0000-7000-8000-000000000001",
            display_label: "Capsicum annuum",
            scientific_name: "Capsicum annuum",
            common_name: "Pepper",
            cultivar_name: null,
          },
        ],
      },
      {
        wfo_id: "wfo-4000035789",
        rank: "genus",
        scientific_name: "Solanum",
        identity_count: 12,
        identities: [
          {
            id: "01960000-0000-7000-8000-000000000002",
            display_label: "Solanum lycopersicum 'San Marzano'",
            scientific_name: "Solanum lycopersicum",
            common_name: "Tomato",
            cultivar_name: "San Marzano",
          },
          {
            id: "01960000-0000-7000-8000-000000000003",
            display_label: "Solanum melongena",
            scientific_name: "Solanum melongena",
            common_name: "Aubergine",
            cultivar_name: null,
          },
          {
            id: "01960000-0000-7000-8000-000000000004",
            display_label: "Solanum tuberosum",
            scientific_name: "Solanum tuberosum",
            common_name: "Potato",
            cultivar_name: null,
          },
          {
            id: "01960000-0000-7000-8000-000000000005",
            display_label: "Solanum nigrum",
            scientific_name: "Solanum nigrum",
            common_name: null,
            cultivar_name: null,
          },
          {
            id: "01960000-0000-7000-8000-000000000006",
            display_label: "Solanum betaceum",
            scientific_name: "Solanum betaceum",
            common_name: "Tamarillo",
            cultivar_name: null,
          },
        ],
      },
    ],
    siblings: [
      {
        wfo_id: "wfo-7000000148",
        rank: "family",
        scientific_name: "Convolvulaceae",
        identity_count: 1,
        identities: [
          {
            id: "01960000-0000-7000-8000-000000000009",
            display_label: "Ipomoea batatas",
            scientific_name: "Ipomoea batatas",
            common_name: "Sweet potato",
            cultivar_name: null,
          },
        ],
      },
    ],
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
    ...overrides,
  };
}

let baseAuth: AuthContextValue;

function renderWithAuth(wfoId: string, demoReadOnly = false) {
  const value: AuthContextValue = {
    ...baseAuth,
    state:
      baseAuth.state.status === "authenticated"
        ? {
            ...baseAuth.state,
            session: { ...baseAuth.state.session, demo_readonly: demoReadOnly },
          }
        : baseAuth.state,
  };
  return render(
    <AuthContext.Provider value={value}>
      <TaxonScreen wfoId={wfoId} />
    </AuthContext.Provider>,
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  baseAuth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
});

afterEach(() => {
  cleanup();
  resetServerCapabilities();
  vi.mocked(isNativeShell).mockReturnValue(false);
  vi.restoreAllMocks();
});

test("renders family page with path, article, language switch, children with overflow count, siblings and WFO source", async () => {
  vi.mocked(getTaxon).mockResolvedValue(makeDetail());
  const user = userEvent.setup();
  renderWithAuth("wfo-7000000561");

  expect(
    await screen.findByRole("heading", { level: 1, name: "Solanaceae" }),
  ).toBeInTheDocument();

  const treeLink = screen.getByRole("link", { name: "Show in my tree" });
  expect(treeLink).toHaveAttribute("href", "#/taxonomy?taxon=wfo-7000000561");

  const pathNav = screen.getByRole("navigation", {
    name: "Classification path",
  });
  expect(
    within(pathNav).getByRole("link", { name: /Solanales/ }),
  ).toHaveAttribute("href", "#/taxonomy/wfo-9000000001");
  expect(within(pathNav).getByText("2 in your collection")).toBeInTheDocument();

  expect(
    screen.getByText(/Solanaceae, commonly known as the nightshades/),
  ).toBeInTheDocument();
  expect(
    screen.getByText(
      /Your pepper and your tomato are in different genera, but in the same family\./,
    ),
  ).toBeInTheDocument();

  // Children show "and 7 more" when identity_count (12) > identities.length (5).
  expect(screen.getByText(/and 7 more/)).toBeInTheDocument();
  expect(screen.getByText("Other families in Solanales")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Convolvulaceae/ })).toHaveAttribute(
    "href",
    "#/taxonomy/wfo-7000000148",
  );
  expect(
    screen.getByText(/Classification from World Flora Online \(2025\.12\)/),
  ).toBeInTheDocument();

  // Switch article language to Italian.
  await user.click(screen.getByRole("button", { name: "Italian" }));
  expect(
    screen.getByText(/Le Solanacee sono una famiglia di piante/),
  ).toBeInTheDocument();
});

test("order page omits siblings box and hides Show in my tree when not in collection tree", async () => {
  vi.mocked(getTaxon).mockResolvedValue(
    makeDetail({
      wfo_id: "wfo-9000000001",
      rank: "order",
      scientific_name: "Solanales",
      in_collection_tree: false,
      path: [
        {
          wfo_id: "wfo-9000000001",
          rank: "order",
          scientific_name: "Solanales",
        },
      ],
      siblings: [],
    }),
  );
  renderWithAuth("wfo-9000000001");

  expect(
    await screen.findByRole("heading", { level: 1, name: "Solanales" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Show in my tree" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/Other /)).not.toBeInTheDocument();
  expect(screen.getByText("What is an order?")).toBeInTheDocument();
});

test("genus page italicizes title and lists botanical identities", async () => {
  vi.mocked(getTaxon).mockResolvedValue(
    makeDetail({
      wfo_id: "wfo-4000035789",
      rank: "genus",
      scientific_name: "Solanum",
      children: [],
      siblings: [],
      identities: [
        {
          id: "01960000-0000-7000-8000-000000000002",
          display_label: "Solanum lycopersicum",
          scientific_name: "Solanum lycopersicum",
          common_name: "Tomato",
          cultivar_name: null,
        },
      ],
    }),
  );
  renderWithAuth("wfo-4000035789");

  const heading = await screen.findByRole("heading", {
    level: 1,
    name: "Solanum",
  });
  expect(heading.querySelector("em")).toHaveTextContent("Solanum");
  expect(
    screen.getByRole("link", { name: /Solanum lycopersicum/ }),
  ).toHaveAttribute(
    "href",
    "#/identities/01960000-0000-7000-8000-000000000002",
  );
});

test("not-asked state offers Get the article from Wikipedia and updates page on success", async () => {
  const emptyDetail = makeDetail({
    article: null,
    other_articles: [],
    asked_languages: [],
  });
  vi.mocked(getTaxon).mockResolvedValue(emptyDetail);
  vi.mocked(putTaxonArticle).mockResolvedValue(makeDetail());
  const user = userEvent.setup();
  renderWithAuth("wfo-7000000561");

  const button = await screen.findByRole("button", {
    name: "Get the article from Wikipedia",
  });
  await user.click(button);

  await waitFor(() => {
    expect(putTaxonArticle).toHaveBeenCalledTimes(1);
  });
  expect(
    await screen.findByText(/Solanaceae, commonly known as the nightshades/),
  ).toBeInTheDocument();
});

test("shows offline message when clicking Get the article without a connection", async () => {
  vi.mocked(getTaxon).mockResolvedValue(
    makeDetail({ article: null, other_articles: [], asked_languages: [] }),
  );
  vi.mocked(putTaxonArticle).mockRejectedValue(
    new TypeError("Failed to fetch"),
  );
  const user = userEvent.setup();
  renderWithAuth("wfo-7000000561");

  await user.click(
    await screen.findByRole("button", {
      name: "Get the article from Wikipedia",
    }),
  );
  expect(
    await screen.findByText(
      "Getting the article needs a connection to the server.",
    ),
  ).toBeInTheDocument();
});

test("shows no-article state when all configured languages were asked, and hides button in demo", async () => {
  vi.mocked(getTaxon).mockResolvedValue(
    makeDetail({
      article: null,
      other_articles: [],
      asked_languages: ["en", "it"],
    }),
  );
  renderWithAuth("wfo-7000000561");

  expect(
    await screen.findByText(
      "Wikipedia has no article about this group in your languages.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Get the article from Wikipedia" }),
  ).not.toBeInTheDocument();
});

test("shows summary fallback when no full article is saved yet", async () => {
  vi.mocked(getTaxon).mockResolvedValue(
    makeDetail({
      article: null,
      other_articles: [],
      asked_languages: [],
      summaries: [
        {
          language: "en",
          title: "Solanaceae",
          text: "Short saved summary about Solanaceae.",
          source_url: "https://en.wikipedia.org/wiki/Solanaceae",
          licence_label: "CC BY-SA 4.0",
          licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
        },
      ],
    }),
  );
  renderWithAuth("wfo-7000000561", true);

  expect(
    await screen.findByText("Short saved summary about Solanaceae."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Get the article from Wikipedia" }),
  ).not.toBeInTheDocument();
});

test("shows source disabled and online disabled states", async () => {
  vi.mocked(getTaxon).mockResolvedValueOnce(
    makeDetail({
      article: null,
      other_articles: [],
      asked_languages: [],
      wikipedia_status: "online_disabled",
    }),
  );
  renderWithAuth("wfo-7000000561");
  expect(
    await screen.findByText("Online sources are turned off."),
  ).toBeInTheDocument();

  cleanup();
  vi.mocked(getTaxon).mockResolvedValueOnce(
    makeDetail({
      article: null,
      other_articles: [],
      asked_languages: [],
      wikipedia_status: "source_disabled",
    }),
  );
  renderWithAuth("wfo-7000000561");
  expect(
    await screen.findByText("Wikipedia or Wikidata is turned off."),
  ).toBeInTheDocument();
});

test("shows 404 not-found, WFO unavailable, and WFO preparing states", async () => {
  vi.mocked(getTaxon).mockRejectedValueOnce(
    new ApiError(404, null, {
      detail: { code: "taxon_not_found", message: "Not found" },
    }),
  );
  renderWithAuth("wfo-9999999999");
  expect(
    await screen.findByText("No plant of yours is in this group."),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Back to Taxonomy" }),
  ).toHaveAttribute("href", "#/taxonomy");

  cleanup();
  vi.mocked(getTaxon).mockRejectedValueOnce(
    new ApiError(
      503,
      null,
      {
        detail: { code: "taxonomy_unavailable", message: "Unavailable" },
      },
      "req-unavailable",
    ),
  );
  renderWithAuth("wfo-7000000561");
  expect(
    await screen.findByText("World Flora Online is not installed."),
  ).toBeInTheDocument();
  expect(screen.getByText("req-unavailable")).toBeVisible();
  expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Open Data sources" }),
  ).toHaveAttribute("href", "#/data-sources");

  cleanup();
  vi.mocked(getTaxon).mockRejectedValueOnce(
    new ApiError(
      503,
      null,
      {
        detail: { code: "taxonomy_preparing", message: "Preparing" },
      },
      "req-preparing",
    ),
  );
  renderWithAuth("wfo-7000000561");
  expect(
    await screen.findByText("World Flora Online is being prepared."),
  ).toBeInTheDocument();
  expect(screen.getByText("req-preparing")).toBeVisible();
  expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Open Data sources" }),
  ).toHaveAttribute("href", "#/data-sources");
});

test("keyboard focus follows Retry to the same failure, another one and the taxon", async () => {
  const user = userEvent.setup();
  const fail = (code: string, status = 503) =>
    new ApiError(status, null, { detail: { code, message: code } });
  vi.mocked(getTaxon)
    .mockRejectedValueOnce(fail("taxonomy_unavailable"))
    .mockRejectedValueOnce(fail("taxonomy_unavailable"))
    .mockRejectedValueOnce(fail("taxonomy_preparing"))
    .mockRejectedValueOnce(fail("boom", 500))
    .mockResolvedValueOnce(makeDetail());
  renderWithAuth("wfo-7000000561");
  const retry = async () => {
    (await screen.findByRole("button", { name: "Retry" })).focus();
    await user.keyboard("{Enter}");
  };
  const unavailable = "World Flora Online is not installed.";
  expect(await screen.findByText(unavailable)).not.toHaveFocus();
  for (const message of [
    unavailable,
    "World Flora Online is being prepared.",
  ]) {
    await retry();
    await waitFor(() => {
      expect(screen.getByText(message)).toHaveFocus();
    });
  }
  await retry();
  await screen.findByRole("alert");
  expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  await retry();
  expect(
    await screen.findByRole("heading", {
      level: 1,
      name: "Solanaceae",
    }),
  ).toHaveFocus();
});

test("native shell without taxon-pages capability does not call /api/v1/taxa and explains server needs an update", async () => {
  vi.mocked(isNativeShell).mockReturnValue(true);
  applyServerCapabilities({
    serverVersion: "0.1.0-beta.19",
    capabilities: ["device-auth"],
  });
  renderWithAuth("wfo-7000000561");

  expect(
    await screen.findByText("Your server needs an update."),
  ).toBeInTheDocument();
  expect(getTaxon).not.toHaveBeenCalled();
  expect(
    screen.getByRole("link", { name: "Back to Taxonomy" }),
  ).toHaveAttribute("href", "#/taxonomy");
});

test("native shell with taxon-pages capability opens the taxon page normally", async () => {
  vi.mocked(isNativeShell).mockReturnValue(true);
  applyServerCapabilities({
    serverVersion: "0.1.0-beta.20",
    capabilities: ["device-auth", "taxon-pages"],
  });
  vi.mocked(getTaxon).mockResolvedValue(makeDetail());
  renderWithAuth("wfo-7000000561");

  expect(
    await screen.findByRole("heading", { level: 1, name: "Solanaceae" }),
  ).toBeInTheDocument();
  expect(getTaxon).toHaveBeenCalledTimes(1);
});

test("native shell without taxon-pages shows Taxonomy and About group names as plain text; with it shows links", () => {
  const familyNode = {
    taxon: {
      source_taxon_id: "wfo-7000000561",
      scientific_name: "Solanaceae",
      authorship: "Juss.",
      rank: "family",
      parent_source_taxon_id: null,
      accepted_source_taxon_id: null,
      taxonomic_status: "accepted" as const,
    },
    parent_id: null,
    counts: { represented: 1, living: 1, current: 1, historical: 0 },
    identity_ids: [],
  };
  const lineage = [
    {
      wfo_id: "wfo-7000000561",
      rank: "family" as const,
      scientific_name: "Solanaceae",
      asked: true,
      summaries: [],
    },
  ];
  const emptyState = { scope: "all" as const, record: [], q: "", taxon: "" };

  // Native without taxon-pages: no links in Taxonomy details or About lineage.
  vi.mocked(isNativeShell).mockReturnValue(true);
  applyServerCapabilities({
    serverVersion: "0.1.0-beta.19",
    capabilities: ["device-auth"],
  });
  render(
    <>
      <TaxonDetails
        selected={familyNode}
        identities={[]}
        path={[familyNode]}
        sourcePath={[familyNode]}
        source={null}
        state={emptyState}
        select={vi.fn()}
        focusBranch={vi.fn()}
      />
      <IdentityLineage lineage={lineage} language="en" />
    </>,
  );
  expect(
    screen.queryByRole("link", { name: "Read about Solanaceae" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("link", { name: "Solanaceae" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("Solanaceae")).toBeInTheDocument();

  // Native with taxon-pages: both links appear.
  cleanup();
  applyServerCapabilities({
    serverVersion: "0.1.0-beta.20",
    capabilities: ["device-auth", "taxon-pages"],
  });
  render(
    <>
      <TaxonDetails
        selected={familyNode}
        identities={[]}
        path={[familyNode]}
        sourcePath={[familyNode]}
        source={null}
        state={emptyState}
        select={vi.fn()}
        focusBranch={vi.fn()}
      />
      <IdentityLineage lineage={lineage} language="en" />
    </>,
  );
  expect(
    screen.getByRole("link", { name: "Read about Solanaceae" }),
  ).toHaveAttribute("href", "#/taxonomy/wfo-7000000561");
  expect(screen.getByRole("link", { name: "Solanaceae" })).toHaveAttribute(
    "href",
    "#/taxonomy/wfo-7000000561",
  );
});
