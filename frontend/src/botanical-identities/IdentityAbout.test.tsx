import {
  act,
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
  getIdentitySources,
  retryIdentitySource,
  type IdentitySource,
  type IdentitySources,
} from "../enrichment-sources/api";
import { getMedia, type MediaDetail } from "../media/api";
import { acquireTestAuth } from "../test/auth";
import { answerDiscard, clickOutside } from "../test/discard";
import {
  getIdentityAbout,
  putIdentityArticle,
  putIdentityNotes,
  type IdentityAbout as About,
  type SpeciesArticle,
} from "./aboutApi";
import {
  getBotanicalIdentityCover,
  type BotanicalIdentityResponse,
} from "./api";
import { IdentityAbout } from "./IdentityAbout";

vi.mock("./aboutApi", async (original) => ({
  ...(await original<typeof import("./aboutApi")>()),
  getIdentityAbout: vi.fn(),
  putIdentityArticle: vi.fn(),
  putIdentityNotes: vi.fn(),
}));
vi.mock("./api", () => ({ getBotanicalIdentityCover: vi.fn() }));
vi.mock("../media/api", () => ({ getMedia: vi.fn() }));
vi.mock("../enrichment-sources/api", () => ({
  getIdentitySources: vi.fn(),
  retryIdentitySource: vi.fn(),
}));
vi.mock("../photos/useProtectedImage", () => ({
  useProtectedImage: ({ rawUrl }: { rawUrl?: string | null }) => [
    vi.fn(),
    { src: rawUrl ?? null, loading: false, failed: false },
  ],
}));

const identity = {
  id: "identity",
  display_label: "Arbutus unedo",
  merged_into_id: null,
} as BotanicalIdentityResponse;

const article: SpeciesArticle = {
  language: "it",
  title: "Arbutus unedo",
  chosen: false,
  source_url: "https://it.wikipedia.org/wiki/Arbutus_unedo",
  licence_label: "CC BY-SA 4.0",
  licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
  revision_at: "2026-11-02T10:00:00Z",
  retrieved_at: "2026-12-24T10:00:00Z",
  introduction: "Il corbezzolo è un arbusto.\n<b>Non</b> è una fragola.",
  groups: [
    {
      key: "history",
      health_caution: false,
      sections: [{ heading: null, depth: 1, text: "Noto agli antichi." }],
    },
    {
      key: "uses",
      health_caution: true,
      sections: [{ heading: "Cucina", depth: 1, text: "Marmellate." }],
    },
    {
      key: "more",
      health_caution: false,
      sections: [
        { heading: "Simbolo", depth: 1, text: "Simbolo d'Italia." },
        { heading: "Madrid", depth: 2, text: "L'orso e il corbezzolo." },
      ],
    },
  ],
};

const about = (changes: Partial<About> = {}): About => ({
  article,
  other_articles: [],
  languages: ["it", "en"],
  available_languages: [],
  lineage: [],
  species_level: false,
  notes: null,
  ...changes,
});

function sources(
  changes: Record<string, Partial<IdentitySource>> = {},
  pending = false,
): IdentitySources {
  const source = (key: string) => ({
    key,
    availability: "ready",
    status: "linked",
    reason_code: null,
    ...changes[key],
  });
  return {
    online_pending: pending,
    sources: [source("wikidata"), source("wikipedia")],
  } as unknown as IdentitySources;
}

let auth: AuthContextValue;

function show(record = identity) {
  return render(
    <AuthContext.Provider value={auth}>
      <IdentityAbout identity={record} csrfToken="csrf" />
    </AuthContext.Provider>,
  );
}

beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf" })).auth;
  vi.mocked(getBotanicalIdentityCover).mockResolvedValue(null);
  vi.mocked(getIdentitySources).mockResolvedValue(sources());
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

test("ENRICHMENT-009 shows the article by topic, in its language, as plain text", async () => {
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  show();

  const page = await screen.findByRole("article", {
    name: "About Arbutus unedo",
  });
  // Markup in the source is text, never elements.
  const markup = within(page).getByText("<b>Non</b> è una fragola.");
  expect(markup.closest("[lang]")).toHaveAttribute("lang", "it");
  expect(
    within(page)
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent),
  ).toEqual(["History and name", "Uses", "More from the article"]);
  expect(within(page).getAllByText(/Not medical or food advice/)).toHaveLength(
    1,
  );
  // Sections Florabase does not recognise stay closed under their own heading.
  const more = within(page).getByText("Simbolo").closest("details");
  expect(more).not.toHaveAttribute("open");
  expect(more).toHaveTextContent("L'orso e il corbezzolo.");
  expect(screen.queryByText(/not about this cultivar/)).not.toBeInTheDocument();
});

test("ENRICHMENT-009 credits the article, its authors, licence and version", async () => {
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  show();

  const box = await screen.findByRole("region", { name: "Source" });
  expect(
    within(box).getByRole("link", { name: "Arbutus unedo" }),
  ).toHaveAttribute("href", article.source_url);
  expect(
    within(box).getByRole("link", { name: "its authors" }),
  ).toHaveAttribute("href", `${article.source_url}?action=history`);
  expect(
    within(box).getByRole("link", { name: "CC BY-SA 4.0" }),
  ).toHaveAttribute("href", article.licence_url);
  expect(box).toHaveTextContent("Shortened and rearranged by Florabase.");
  expect(box).toHaveTextContent(/Version of .*2026, saved on this server on/);
});

test("ENRICHMENT-009 jumps to a section from the list and from the phone menu", async () => {
  const user = userEvent.setup();
  const scrolled: string[] = [];
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(
    function (this: HTMLElement) {
      scrolled.push(this.id);
    },
  );
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  show();

  const list = await screen.findByRole("navigation", { name: "On this page" });
  await user.click(within(list).getByRole("button", { name: "Uses" }));
  expect(screen.getByRole("heading", { name: "Uses" })).toHaveFocus();

  const menu = screen.getByRole("combobox", { name: "On this page" });
  const go = screen.getByRole("button", { name: "Go" });
  await user.selectOptions(menu, "History and name");
  // Choosing alone moves nothing, so the arrow keys can walk through the menu.
  expect(scrolled).toEqual(["about-uses"]);
  await user.click(go);
  expect(
    screen.getByRole("heading", { name: "History and name" }),
  ).toHaveFocus();
  // The same section again, after reading on.
  await user.click(go);
  expect(scrolled).toEqual(["about-uses", "about-history", "about-history"]);
});

test("ENRICHMENT-009 opens a long section on request", async () => {
  const user = userEvent.setup();
  const text = ["a".repeat(1000), "b".repeat(500), "The last paragraph."].join(
    "\n",
  );
  vi.mocked(getIdentityAbout).mockResolvedValue(
    about({
      article: {
        ...article,
        groups: [
          {
            key: "description",
            health_caution: false,
            sections: [{ heading: null, depth: 1, text }],
          },
        ],
      },
    }),
  );
  show();

  const button = await screen.findByRole("button", {
    name: "Show the whole section: Description",
  });
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("The last paragraph.")).not.toBeInTheDocument();
  await user.click(button);
  expect(screen.getByText("The last paragraph.")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Show less: Description" }),
  ).toHaveAttribute("aria-expanded", "true");
});

test("ENRICHMENT-009 shows the cover with its credit", async () => {
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  vi.mocked(getBotanicalIdentityCover).mockResolvedValue({
    content_url: "/api/v1/attachments/one/content",
    media_asset_id: "asset",
  } as Awaited<ReturnType<typeof getBotanicalIdentityCover>>);
  vi.mocked(getMedia).mockResolvedValue({
    attribution: "A Botanist",
    licence_label: "CC BY 4.0",
    licence_url: "https://creativecommons.org/licenses/by/4.0/",
    source_url: "https://commons.wikimedia.org/wiki/File:One.jpg",
  } as MediaDetail);
  show();

  const figure = await screen.findByRole("figure");
  expect(
    within(figure).getByRole("img", { name: "Arbutus unedo" }),
  ).toHaveAttribute("src", "/api/v1/attachments/one/content");
  expect(figure).toHaveTextContent(
    "Photo: A Botanist, CC BY 4.0. Original image",
  );
});

test("ENRICHMENT-009 says when an article is about the species or is only an introduction", async () => {
  vi.mocked(getIdentityAbout).mockResolvedValue(
    about({ species_level: true, article: { ...article, groups: [] } }),
  );
  show();

  expect(
    await screen.findByText(
      "This article is about the species, not about this cultivar.",
    ),
  ).toBeVisible();
  expect(
    screen.getByText(
      "Wikipedia has only a short introduction to this species in Italian.",
    ),
  ).toBeVisible();
  expect(
    screen.queryByRole("navigation", { name: "On this page" }),
  ).not.toBeInTheDocument();
});

test("ENRICHMENT-009 explains a missing article and still takes notes", async () => {
  vi.mocked(getIdentityAbout).mockResolvedValue(about({ article: null }));
  vi.mocked(getIdentitySources).mockResolvedValue(
    sources({ wikipedia: { status: "not_found", reason_code: "no_sitelink" } }),
  );
  show();

  expect(
    await screen.findByText(
      "No Wikipedia article exists in your configured enrichment languages.",
    ),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Write a note" })).toBeVisible();
  expect(retryIdentitySource).not.toHaveBeenCalled();
});

test("ENRICHMENT-009 sends the owner to Data sources while online sources are off", async () => {
  vi.mocked(getIdentityAbout).mockResolvedValue(about({ article: null }));
  vi.mocked(getIdentitySources).mockResolvedValue(
    sources({
      wikipedia: { availability: "online_disabled", status: null },
    }),
  );
  show();

  expect(
    await screen.findByRole("link", { name: "Open Data sources" }),
  ).toHaveAttribute("href", "#/data-sources");
  expect(
    screen.queryByRole("button", { name: "Get the article" }),
  ).not.toBeInTheDocument();
});

test("ENRICHMENT-009 checks for a newer version only when asked", async () => {
  const user = userEvent.setup();
  const newer = {
    ...article,
    revision_at: "2026-12-20T10:00:00Z",
    introduction: "Testo nuovo.",
  };
  vi.mocked(getIdentityAbout)
    .mockResolvedValueOnce(about())
    .mockResolvedValue(about({ article: newer }));
  vi.mocked(retryIdentitySource).mockResolvedValue(sources({}, true));
  show();

  const button = await screen.findByRole("button", {
    name: "Check for a newer version",
  });
  expect(getIdentitySources).not.toHaveBeenCalled();
  await user.click(button);
  expect(await screen.findByText("Testo nuovo.")).toBeVisible();
  expect(screen.getByText("A newer version was saved.")).toBeVisible();
  expect(retryIdentitySource).toHaveBeenCalledWith(
    "identity",
    "wikipedia",
    "csrf",
    expect.anything(),
  );
});

test("ENRICHMENT-009 keeps the saved article when a check fails", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  vi.mocked(retryIdentitySource).mockResolvedValue(sources({}, true));
  vi.mocked(getIdentitySources)
    .mockResolvedValueOnce(sources())
    .mockResolvedValue(
      sources({ wikipedia: { status: "failed", reason_code: "rate_limited" } }),
    );
  show();

  await user.click(
    await screen.findByRole("button", { name: "Check for a newer version" }),
  );
  expect(
    await screen.findByText(/The saved version stays as it is/),
  ).toHaveTextContent("asked Florabase to slow down");
  expect(screen.getByText("Noto agli antichi.")).toBeVisible();
});

test("ENRICHMENT-009 asks Wikidata first when the species has no item yet", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityAbout).mockResolvedValue(about({ article: null }));
  vi.mocked(getIdentitySources).mockResolvedValue(
    sources({
      wikidata: { status: "failed", reason_code: "request_timeout" },
      wikipedia: { status: "failed", reason_code: "wikidata_item_missing" },
    }),
  );
  vi.mocked(retryIdentitySource).mockRejectedValue(new ApiError(409, "off"));
  show();

  await user.click(
    await screen.findByRole("button", { name: "Get the article" }),
  );
  expect(
    await screen.findByText(/Wikipedia is turned off for this identity/),
  ).toBeVisible();
  expect(vi.mocked(retryIdentitySource).mock.calls[0]?.[1]).toBe("wikidata");
});

test("ENRICHMENT-009 says so when Wikipedia takes too long", async () => {
  vi.useFakeTimers();
  vi.mocked(getIdentityAbout).mockResolvedValue(about({ article: null }));
  vi.mocked(getIdentitySources).mockResolvedValue(sources({}, true));
  show();

  const wait = async () => {
    for (let step = 0; step < 50; step += 1)
      await act(() => vi.advanceTimersByTimeAsync(1_500));
  };
  await wait();
  expect(screen.getByText(/Wikipedia is taking its time/)).toBeVisible();
  const calls = vi.mocked(getIdentitySources).mock.calls.length;
  await wait();
  expect(getIdentitySources).toHaveBeenCalledTimes(calls);
});

test("ENRICHMENT-009 saves notes, and keeps the text when saving fails", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  vi.mocked(putIdentityNotes)
    .mockRejectedValueOnce(new ApiError(500, "no"))
    .mockResolvedValue(
      about({
        notes: { text: "From the coast.", updated_at: "2026-12-24T10:00:00Z" },
      }),
    );
  show();

  await user.click(await screen.findByRole("button", { name: "Write a note" }));
  const dialog = screen.getByRole("dialog", { name: "My notes" });
  const field = within(dialog).getByRole("textbox", { name: "Notes" });
  await user.type(field, "From the coast.");
  await user.click(within(dialog).getByRole("button", { name: "Save notes" }));
  expect(await within(dialog).findByRole("alert")).toBeVisible();
  expect(field).toHaveValue("From the coast.");

  await user.click(within(dialog).getByRole("button", { name: "Save notes" }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
  expect(screen.getByText("From the coast.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Edit notes" })).toBeVisible();
});

test("ENRICHMENT-009 keeps the typed note when another device saved first", async () => {
  const user = userEvent.setup();
  const older = { text: "Old.", updated_at: "2026-12-01T10:00:00Z" };
  vi.mocked(getIdentityAbout)
    .mockResolvedValueOnce(about({ notes: older }))
    .mockResolvedValue(
      about({
        notes: { text: "From my phone.", updated_at: "2026-12-24T10:00:00Z" },
      }),
    );
  vi.mocked(putIdentityNotes).mockRejectedValue(new ApiError(409, "changed"));
  show();

  await user.click(await screen.findByRole("button", { name: "Edit notes" }));
  const field = screen.getByRole("textbox", { name: "Notes" });
  await user.type(field, " Mine.");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await user.click(screen.getByRole("button", { name: "Save notes" }));
    expect(
      await screen.findByText(/changed somewhere else after you opened them/),
    ).toBeVisible();
    // A second press must not overwrite the other version either.
    expect(vi.mocked(putIdentityNotes).mock.lastCall?.[2]).toBe(
      older.updated_at,
    );
  }
  expect(field).toHaveValue("Old. Mine.");
  expect(await screen.findByText("From my phone.")).toBeInTheDocument();
});

test("ENRICHMENT-009 says a version was saved even when the description failed", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityAbout)
    .mockResolvedValueOnce(about())
    .mockResolvedValue(
      about({ article: { ...article, revision_at: "2026-12-20T10:00:00Z" } }),
    );
  vi.mocked(retryIdentitySource).mockResolvedValue(sources({}, true));
  vi.mocked(getIdentitySources)
    .mockResolvedValueOnce(sources())
    .mockResolvedValue(
      sources({
        wikipedia: { status: "unavailable", reason_code: "request_timeout" },
      }),
    );
  show();

  await user.click(
    await screen.findByRole("button", { name: "Check for a newer version" }),
  );
  expect(await screen.findByText("A newer version was saved.")).toBeVisible();
});

test("ENRICHMENT-009 asks before discarding a changed note", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  show();

  const open = await screen.findByRole("button", { name: "Write a note" });
  await user.click(open);
  clickOutside(screen.getByRole("dialog", { name: "My notes" }));
  expect(screen.queryByRole("dialog")).toBeNull();

  await user.click(open);
  await user.type(screen.getByRole("textbox", { name: "Notes" }), "Draft");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "keep");
  expect(screen.getByRole("textbox", { name: "Notes" })).toHaveValue("Draft");
  clickOutside(screen.getByRole("dialog", { name: "My notes" }));
  await answerDiscard(user, "discard");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(putIdentityNotes).not.toHaveBeenCalled();
});

test("ENRICHMENT-009 is read-only for a merged identity", async () => {
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  show({ ...identity, merged_into_id: "other" });

  expect(await screen.findByText("Noto agli antichi.")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: /note|newer version/i }),
  ).not.toBeInTheDocument();
});

test("ENRICHMENT-009 offers a retry when the page cannot load", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityAbout)
    .mockRejectedValueOnce(new ApiError(500, "no"))
    .mockResolvedValue(about());
  show();

  await user.click(
    await screen.findByRole("button", { name: /try again|retry/i }),
  );
  expect(await screen.findByText("Noto agli antichi.")).toBeVisible();
});

const english: SpeciesArticle = {
  ...article,
  language: "en",
  title: "Strawberry tree",
  source_url: "https://en.wikipedia.org/wiki/Strawberry_tree",
  introduction: "The strawberry tree is a shrub.",
};

test("ENRICHMENT-009 switches to a saved language without asking anybody", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityAbout).mockResolvedValue(
    about({ other_articles: [english] }),
  );
  show();
  const group = await screen.findByRole("group", { name: "Article language" });
  const italianButton = within(group).getByRole("button", { name: "Italian" });
  const englishButton = within(group).getByRole("button", { name: "English" });
  expect(italianButton).toHaveAttribute("aria-pressed", "true");
  expect(englishButton).toHaveAttribute("aria-pressed", "false");

  await user.click(englishButton);
  expect(screen.getByText("The strawberry tree is a shrub.")).toBeVisible();
  expect(englishButton).toHaveAttribute("aria-pressed", "true");
  expect(italianButton).toHaveAttribute("aria-pressed", "false");
  // The pressed button stays in place, so focus remains on it.
  expect(englishButton).toHaveFocus();
  expect(
    screen.getByText("Now showing Strawberry tree, in English."),
  ).toHaveAttribute("role", "status");
  expect(screen.getByRole("link", { name: "Strawberry tree" })).toBeVisible();
  await user.click(italianButton);
  expect(screen.getByText("Il corbezzolo è un arbusto.")).toBeVisible();
  expect(italianButton).toHaveAttribute("aria-pressed", "true");
  expect(putIdentityArticle).not.toHaveBeenCalled();
});

test("ENRICHMENT-009 fetches another language once and keeps newer notes", async () => {
  const user = userEvent.setup();
  const notes = { text: "Mine", updated_at: "2026-12-24T11:00:00Z" };
  vi.mocked(getIdentityAbout).mockResolvedValue(
    about({ available_languages: ["en"], notes }),
  );
  vi.mocked(putIdentityArticle)
    .mockRejectedValueOnce(
      new ApiError(503, null, { detail: { code: "rate_limited" } }),
    )
    .mockResolvedValueOnce(about({ other_articles: [english] }));
  show();
  const group = await screen.findByRole("group", { name: "Article language" });
  const button = within(group).getByRole("button", { name: "English" });
  await user.click(button);
  expect(
    await screen.findByText(
      "Wikipedia asked Florabase to slow down. Try again in a few minutes.",
    ),
  ).toBeVisible();
  expect(screen.getByText("Il corbezzolo è un arbusto.")).toBeVisible();
  await user.click(button);
  expect(
    await screen.findByText("The strawberry tree is a shrub."),
  ).toBeVisible();
  expect(vi.mocked(putIdentityArticle).mock.calls[1]?.slice(0, 3)).toEqual([
    "identity",
    "en",
    null,
  ]);
  expect(screen.getByText("Mine")).toBeVisible();
});

test("ENRICHMENT-009 reads a picked article and goes back to the automatic one", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  const picked = { ...english, chosen: true };
  vi.mocked(putIdentityArticle)
    .mockRejectedValueOnce(
      new ApiError(409, null, { detail: { code: "article_not_found" } }),
    )
    .mockResolvedValueOnce(
      about({ article: picked, other_articles: [article] }),
    )
    .mockResolvedValueOnce(about());
  show();
  await user.click(
    await screen.findByRole("button", { name: "Use a different article" }),
  );
  const dialog = screen.getByRole("dialog");
  const save = within(dialog).getByRole("button", { name: "Use this article" });
  await user.click(save);
  expect(
    within(dialog).getAllByText("Write a title or paste an address.").length,
  ).toBeGreaterThan(0);
  expect(putIdentityArticle).not.toHaveBeenCalled();

  const address = "https://en.wikipedia.org/wiki/Strawberry_tree";
  await user.type(
    within(dialog).getByRole("textbox", { name: /Wikipedia article/ }),
    address,
  );
  await user.click(save);
  expect(
    (
      await within(dialog).findAllByText(
        "Wikipedia has no article with this title in this language.",
      )
    ).length,
  ).toBeGreaterThan(0);
  await user.click(save);
  // The address was in another language: the page opens the article it names.
  expect(
    await screen.findByText("The strawberry tree is a shrub."),
  ).toBeVisible();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(vi.mocked(putIdentityArticle).mock.calls[1]?.slice(0, 3)).toEqual([
    "identity",
    "it",
    address,
  ]);

  expect(
    screen.getByText("You picked this article. Updates keep to it."),
  ).toBeVisible();
  await user.click(
    screen.getByRole("button", { name: "Use the automatic article" }),
  );
  expect(await screen.findByText("Il corbezzolo è un arbusto.")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Use a different article" }),
  ).toHaveFocus();
});

test("ENRICHMENT-009 asks before discarding a typed article", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  show();

  const open = await screen.findByRole("button", {
    name: "Use a different article",
  });
  await user.click(open);
  clickOutside(screen.getByRole("dialog"));
  expect(screen.queryByRole("dialog")).toBeNull();

  await user.click(open);
  const field = within(screen.getByRole("dialog")).getByRole("textbox");
  await user.type(field, "Acer");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await answerDiscard(user, "keep");
  expect(field).toHaveValue("Acer");
  clickOutside(screen.getByRole("dialog"));
  await answerDiscard(user, "discard");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("ENRICHMENT-009 explains order, family and genus in the language being read", async () => {
  const summary = (language: string, title: string, text: string) => ({
    language,
    title,
    text,
    source_url: `https://${language}.wikipedia.org/wiki/${title}`,
    licence_label: article.licence_label,
    licence_url: article.licence_url,
  });
  vi.mocked(getIdentityAbout).mockResolvedValue(
    about({
      other_articles: [english],
      lineage: [
        {
          wfo_id: "wfo-9000000100",
          rank: "order",
          scientific_name: "Ericales",
          asked: true,
          summaries: [],
        },
        {
          wfo_id: "wfo-7000000215",
          rank: "family",
          scientific_name: "Ericaceae",
          asked: true,
          summaries: [
            summary("it", "Ericaceae", "Le Ericacee sono una famiglia."),
            summary("en", "Ericaceae", "The heath family."),
          ],
        },
        {
          wfo_id: "wfo-4000002821",
          rank: "genus",
          scientific_name: "Arbutus",
          asked: false,
          summaries: [summary("en", "Arbutus", "A genus of <i>trees</i>.")],
        },
      ],
    }),
  );
  const user = userEvent.setup();
  show();
  const section = await screen.findByRole("region", {
    name: "Where it belongs",
  });
  expect(
    within(section).getByText("Le Ericacee sono una famiglia."),
  ).toHaveAttribute("lang", "it");
  // Only English has the genus; its markup stays text.
  expect(within(section).getByText("A genus of <i>trees</i>.")).toHaveAttribute(
    "lang",
    "en",
  );
  expect(
    within(section).getByText(
      "Wikipedia has no article about it in your languages.",
    ),
  ).toBeVisible();
  await user.click(
    within(screen.getByRole("group", { name: "Article language" })).getByRole(
      "button",
      { name: "English" },
    ),
  );
  expect(within(section).getByText("The heath family.")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Where it belongs" }),
  ).toBeInTheDocument();
  expect(
    within(section).getByRole("link", { name: "Ericales" }),
  ).toHaveAttribute("href", "#/taxonomy/wfo-9000000100");
  expect(
    within(section).getByRole("link", { name: "Ericaceae" }),
  ).toHaveAttribute("href", "#/taxonomy/wfo-7000000215");
  expect(
    within(section).getByRole("link", { name: "Arbutus" }),
  ).toHaveAttribute("href", "#/taxonomy/wfo-4000002821");
});

test("TAXONOMY-007 renders beta.19 cached lineage without wfo_id as plain text", async () => {
  vi.mocked(getIdentityAbout).mockResolvedValue(
    about({
      lineage: [
        {
          rank: "family",
          scientific_name: "Ericaceae",
          asked: true,
          summaries: [],
        } as unknown as About["lineage"][number],
      ],
    }),
  );
  show();
  const section = await screen.findByRole("region", {
    name: "Where it belongs",
  });
  expect(within(section).getByText("Ericaceae")).toBeInTheDocument();
  expect(
    within(section).queryByRole("link", { name: "Ericaceae" }),
  ).not.toBeInTheDocument();
});

test("ENRICHMENT-009 keeps a note saved while an article is on its way", async () => {
  const user = userEvent.setup();
  vi.mocked(getIdentityAbout).mockResolvedValue(
    about({ available_languages: ["en"] }),
  );
  let arrive: (value: About) => void = () => undefined;
  vi.mocked(putIdentityArticle).mockReturnValue(
    new Promise((resolve) => {
      arrive = resolve;
    }),
  );
  vi.mocked(putIdentityNotes).mockResolvedValue(
    about({
      available_languages: ["en"],
      notes: { text: "Written meanwhile", updated_at: "2026-12-24T12:00:00Z" },
    }),
  );
  show();
  const group = await screen.findByRole("group", { name: "Article language" });
  await user.click(within(group).getByRole("button", { name: "English" }));
  // A natively disabled button would drop the keyboard focus in a real browser.
  const fetching = within(group).getByRole("button", {
    name: "Getting the article…",
  });
  expect(fetching).toHaveAttribute("aria-disabled", "true");
  expect(fetching).toBeEnabled();
  expect(fetching).toHaveFocus();
  await user.click(within(group).getByRole("button", { name: "Italian" }));
  expect(putIdentityArticle).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Write a note" }));
  await user.type(screen.getByRole("textbox"), "Written meanwhile");
  await user.click(screen.getByRole("button", { name: /^Save/ }));
  expect(await screen.findByText("Written meanwhile")).toBeVisible();
  await act(async () => {
    arrive(about({ other_articles: [english] }));
    await Promise.resolve();
  });
  expect(screen.getByText("The strawberry tree is a shrub.")).toBeVisible();
  expect(screen.getByText("Written meanwhile")).toBeVisible();
});

test("ENRICHMENT-009 opens a picked article that was already saved, and leaves the empty page", async () => {
  const user = userEvent.setup();
  const pick = async () => {
    await user.click(
      await screen.findByRole("button", { name: "Use a different article" }),
    );
    const dialog = screen.getByRole("dialog");
    await user.type(
      within(dialog).getByRole("textbox", { name: /Wikipedia article/ }),
      "Strawberry tree",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Use this article" }),
    );
    expect(
      await screen.findByText("The strawberry tree is a shrub."),
    ).toBeVisible();
  };
  const picked = { ...english, chosen: true };
  vi.mocked(getIdentityAbout).mockResolvedValue(
    about({ other_articles: [english] }),
  );
  vi.mocked(putIdentityArticle).mockResolvedValue(
    about({ article: picked, other_articles: [article] }),
  );
  show();
  await pick();
  cleanup();

  vi.mocked(getIdentitySources).mockResolvedValue({
    online_pending: false,
    sources: [],
  } as unknown as IdentitySources);
  vi.mocked(getIdentityAbout).mockResolvedValue(about({ article: null }));
  vi.mocked(putIdentityArticle).mockResolvedValue(about({ article: picked }));
  show();
  await pick();
  expect(document.activeElement).toHaveTextContent(
    "The strawberry tree is a shrub.",
  );
});

test("ENRICHMENT-010 hides the language switch when only one language is present", async () => {
  vi.mocked(getIdentityAbout).mockResolvedValue(about());
  show();
  await screen.findByText("Noto agli antichi.");
  expect(
    screen.queryByRole("group", { name: "Article language" }),
  ).not.toBeInTheDocument();
});

test("ENRICHMENT-010 read-only visitor sees only saved languages and switches without a request", async () => {
  const user = userEvent.setup();
  auth = (
    await acquireTestAuth({
      csrfToken: "csrf",
      session: { demo_readonly: true, owner: false },
    })
  ).auth;

  // With only 1 saved language and 1 available (unsaved), the switch is hidden for a read-only person.
  vi.mocked(getIdentityAbout).mockResolvedValueOnce(
    about({ available_languages: ["en"] }),
  );
  show();
  await screen.findByText("Noto agli antichi.");
  expect(
    screen.queryByRole("group", { name: "Article language" }),
  ).not.toBeInTheDocument();
  cleanup();

  // With 2 saved languages and 1 available, only the 2 saved ones appear and switch without any request.
  vi.mocked(getIdentityAbout).mockResolvedValueOnce(
    about({
      languages: ["it", "en", "de"],
      other_articles: [english],
      available_languages: ["de"],
    }),
  );
  show();
  const group = await screen.findByRole("group", { name: "Article language" });
  expect(
    within(group)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["Italian", "English"]);
  await user.click(within(group).getByRole("button", { name: "English" }));
  expect(screen.getByText("The strawberry tree is a shrub.")).toBeVisible();
  expect(putIdentityArticle).not.toHaveBeenCalled();
});

test("ENRICHMENT-010 orders switch buttons by setting then other, and sets dir=auto on article text", async () => {
  const arabic: SpeciesArticle = {
    ...article,
    language: "ar",
    title: "قطلب أونيدو",
    chosen: true,
    source_url: "https://ar.wikipedia.org/wiki/%D9%82%D8%B7%D9%84%D8%A8",
    introduction: "القطلب شجيرة.",
  };
  vi.mocked(getIdentityAbout).mockResolvedValue(
    about({
      article: arabic,
      other_articles: [english],
      languages: ["en", "de"],
      available_languages: ["de"],
      lineage: [
        {
          wfo_id: "wfo-7000000215",
          rank: "family",
          scientific_name: "Ericaceae",
          asked: true,
          summaries: [
            {
              language: "ar",
              title: "خلنجية",
              text: "الخلنجية فصيلة نباتية.",
              source_url: "https://ar.wikipedia.org/wiki/Ericaceae",
              licence_label: "CC BY-SA 4.0",
              licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
            },
          ],
        },
      ],
    }),
  );
  show();
  const group = await screen.findByRole("group", { name: "Article language" });
  expect(
    within(group)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["English", "German", "Arabic"]);
  expect(within(group).getByRole("button", { name: "Arabic" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(screen.getByText("القطلب شجيرة.").closest("[lang]")).toHaveAttribute(
    "dir",
    "auto",
  );
  expect(
    screen.getByText("Noto agli antichi.").closest("[lang]"),
  ).toHaveAttribute("dir", "auto");
  expect(screen.getByText("الخلنجية فصيلة نباتية.")).toHaveAttribute(
    "dir",
    "auto",
  );
});
