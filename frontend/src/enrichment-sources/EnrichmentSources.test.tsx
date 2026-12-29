import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import type {
  IdentitySource,
  IdentitySources,
  OnlineEnrichmentSettings,
  SourceSetting,
} from "./api";
import { AutomaticSourcesPanel } from "./AutomaticSourcesPanel";
import { IdentitySourcesPanel } from "./IdentitySourcesPanel";
import { OnlineEnrichmentPromptLayer } from "./OnlineEnrichmentPromptLayer";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function urlOf(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
}

const setting = (overrides: Partial<SourceSetting> = {}): SourceSetting => ({
  key: "wfo",
  kind: "local",
  fills: ["taxonomy"],
  enabled: true,
  availability: "ready",
  ...overrides,
});

const state = (overrides: Partial<IdentitySource> = {}): IdentitySource => ({
  ...setting(),
  excluded: false,
  pending: false,
  status: null,
  reason_code: null,
  reason: null,
  checked_at: null,
  photo_suggestion: null,
  media_asset_id: null,
  range_accepted: false,
  ...overrides,
});

async function renderWithAuth(
  ui: React.ReactElement,
  sessionOverrides: Partial<{
    owner: boolean;
    demo_readonly: boolean;
    online_enrichment_prompt_needed: boolean;
  }> = {},
) {
  const acquired = await acquireTestAuth({
    session: {
      display_name: "Owner",
      canonical_origin: "https://flora.example",
      owner: true,
      demo_readonly: false,
      online_enrichment_prompt_needed: false,
      ...sessionOverrides,
    },
    csrfToken: "csrf-test-token",
  });
  render(
    <AuthContext.Provider value={{ ...acquired.auth, sessionExpired: vi.fn() }}>
      {ui}
    </AuthContext.Provider>,
  );
}

describe("IdentitySourcesPanel", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows each source's state and reason, refreshes and excludes a source", async () => {
    const user = userEvent.setup();
    const initial: IdentitySources = {
      identity_id: "id-1",
      species_level: true,
      online_pending: false,
      sources: [
        state({
          status: "needs_review",
          reason: "2 homonyms match this name in WFO.",
          checked_at: "2026-12-12T10:00:00Z",
        }),
        state({
          key: "wcvp",
          fills: ["native_range", "profile"],
          status: "unavailable",
          availability: "dataset_missing",
        }),
      ],
    };
    const refreshed: IdentitySources = {
      ...initial,
      sources: [state({ status: "linked" }), initial.sources[1]],
    };
    const excluded: IdentitySources = {
      ...refreshed,
      sources: [
        state({ status: "linked", excluded: true }),
        initial.sources[1],
      ],
    };
    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = urlOf(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/refresh"))
        return Promise.resolve(jsonResponse(refreshed));
      if (init?.method === "PUT") {
        expect(
          JSON.parse(typeof init.body === "string" ? init.body : ""),
        ).toEqual({ excluded: true });
        return Promise.resolve(jsonResponse(excluded));
      }
      return Promise.resolve(jsonResponse(initial));
    });
    const onChanged = vi.fn();
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={onChanged}
      />,
    );

    expect(await screen.findByText("To review")).toBeInTheDocument();
    expect(
      screen.getByText(/2 homonyms match this name in WFO\./),
    ).toBeInTheDocument();
    expect(screen.getByText("Dataset not loaded")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This is a cultivar: source information is species-level.",
      ),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Refresh all sources" }),
    );
    expect(await screen.findByText("Linked")).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);

    await user.click(
      screen.getByText("Advanced: links, manual search, exclusions"),
    );
    await user.click(
      await screen.findByLabelText(
        "Exclude World Flora Online (WFO) for this botanical identity",
      ),
    );
    expect(
      await screen.findByText("Excluded for this botanical identity"),
    ).toBeInTheDocument();
    expect(calls).toContain(
      "PUT /api/v1/botanical-identities/id-1/enrichment-sources/wfo",
    );
  });

  it("shows Checking… for pending online sources, and supports Commons photo accept and dismiss", async () => {
    const user = userEvent.setup();
    const suggestion = {
      file_title: "File:Acer palmatum.jpg",
      image_url:
        "https://upload.wikimedia.org/wikipedia/commons/a/a1/Acer_palmatum.jpg",
      file_page_url:
        "https://commons.wikimedia.org/wiki/File:Acer_palmatum.jpg",
      thumbnail_url:
        "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Acer_palmatum.jpg/320px-Acer_palmatum.jpg",
      author: "Jane Botanist",
      licence_label: "CC BY-SA 4.0",
      licence_url: "https://creativecommons.org/licenses/by-sa/4.0/",
      attribution: "Jane Botanist · CC BY-SA 4.0 · Wikimedia Commons",
    };
    const initial: IdentitySources = {
      identity_id: "id-1",
      species_level: false,
      online_pending: false,
      sources: [
        state({
          key: "gbif",
          kind: "online",
          fills: ["occurrence"],
          availability: "ready",
          pending: true,
          status: null,
        }),
        state({
          key: "commons",
          kind: "online",
          fills: ["photo"],
          availability: "ready",
          status: "needs_review",
          reason_code: "photo_suggestion",
          reason:
            "A photo suggestion from Wikimedia Commons is ready to review.",
          photo_suggestion: suggestion,
        }),
      ],
    };
    const afterAccept: IdentitySources = {
      ...initial,
      sources: [
        initial.sources[0],
        state({
          key: "commons",
          kind: "online",
          fills: ["photo"],
          availability: "ready",
          status: "linked",
          reason_code: "photo_added",
          media_asset_id: "asset-42",
        }),
      ],
    };
    const calls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = urlOf(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/commons/accept")) {
        return Promise.resolve(jsonResponse(afterAccept));
      }
      if (url.endsWith("/media-assets/asset-42/save-local-copy")) {
        return Promise.resolve(jsonResponse({ id: "asset-42" }));
      }
      return Promise.resolve(jsonResponse(initial));
    });
    const onChanged = vi.fn();
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={onChanged}
      />,
    );

    expect(await screen.findByText("Checking…")).toBeInTheDocument();
    expect(screen.getByText("Author: Jane Botanist")).toBeInTheDocument();
    expect(screen.getByText("Licence: CC BY-SA 4.0")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Add as photo" }));
    expect(
      await screen.findByText("Photo added as cover image."),
    ).toBeInTheDocument();
    expect(calls).toContain(
      "POST /api/v1/botanical-identities/id-1/enrichment-sources/commons/accept",
    );
    expect(calls).toContain(
      "POST /api/v1/media-assets/asset-42/save-local-copy",
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("dismisses a Commons photo suggestion", async () => {
    const user = userEvent.setup();
    const initial: IdentitySources = {
      identity_id: "id-1",
      species_level: false,
      online_pending: false,
      sources: [
        state({
          key: "commons",
          kind: "online",
          fills: ["photo"],
          availability: "ready",
          status: "needs_review",
          reason_code: "photo_suggestion",
          photo_suggestion: {
            file_title: "File:Sample.jpg",
            image_url: "https://upload.wikimedia.org/sample.jpg",
            file_page_url: "https://commons.wikimedia.org/wiki/File:Sample.jpg",
            thumbnail_url: null,
            author: "Jane",
            licence_label: "CC0",
            licence_url: null,
            attribution: "Jane · CC0 · Wikimedia Commons",
          },
        }),
      ],
    };
    const afterDismiss: IdentitySources = {
      ...initial,
      sources: [
        state({
          key: "commons",
          kind: "online",
          fills: ["photo"],
          availability: "ready",
          status: null,
          reason_code: "photo_dismissed",
          photo_suggestion: null,
        }),
      ],
    };
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.endsWith("/commons/dismiss")) {
        return Promise.resolve(jsonResponse(afterDismiss));
      }
      return Promise.resolve(jsonResponse(initial));
    });
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(await screen.findByText("Dismissed")).toBeInTheDocument();
    expect(screen.queryByText("Checking…")).not.toBeInTheDocument();
  });

  it("shows Not run yet instead of Checking… for a never-run identity when online sources are on", async () => {
    const neverRun: IdentitySources = {
      identity_id: "id-1",
      species_level: false,
      online_pending: false,
      sources: [
        state({
          key: "gbif",
          kind: "online",
          fills: ["occurrence"],
          availability: "ready",
          pending: false,
          status: null,
        }),
      ],
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(neverRun));
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={vi.fn()}
      />,
    );
    expect(await screen.findByText("Not run yet")).toBeInTheDocument();
    expect(screen.queryByText("Checking…")).not.toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("shows the 409 conflict message when a cover photo already exists", async () => {
    const user = userEvent.setup();
    const initial: IdentitySources = {
      identity_id: "id-1",
      species_level: false,
      online_pending: false,
      sources: [
        state({
          key: "commons",
          kind: "online",
          fills: ["photo"],
          availability: "ready",
          status: "needs_review",
          reason_code: "photo_suggestion",
          photo_suggestion: {
            file_title: "File:Sample.jpg",
            image_url: "https://upload.wikimedia.org/sample.jpg",
            file_page_url: "https://commons.wikimedia.org/wiki/File:Sample.jpg",
            thumbnail_url: null,
            author: "Jane",
            licence_label: "CC0",
            licence_url: null,
            attribution: "Jane · CC0 · Wikimedia Commons",
          },
        }),
      ],
    };
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = urlOf(input);
      if (url.endsWith("/commons/accept")) {
        return Promise.resolve(
          jsonResponse(
            {
              detail: {
                code: "photo_suggestion_conflict",
                message: "This botanical identity already has a cover photo.",
              },
            },
            409,
          ),
        );
      }
      return Promise.resolve(jsonResponse(initial));
    });
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={vi.fn()}
      />,
    );

    await user.click(
      await screen.findByRole("button", { name: "Add as photo" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This botanical identity already has a cover photo.",
    );
  });

  it("lists only open points first and says what each source added", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          identity_id: "id-1",
          species_level: false,
          online_pending: false,
          sources: [
            state({ status: "linked" }),
            state({
              key: "wcvp",
              fills: ["native_range", "profile"],
              status: "linked",
              reason_code: "native_range_unplaced",
              reason: "Guianas",
            }),
          ],
        } satisfies IdentitySources),
      ),
    );
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={vi.fn()}
        contributions={{ ranges: { total: 2, fromWcvp: 2 }, description: null }}
        facts={<p>Known facts</p>}
        advanced={<p>Technical panels</p>}
      />,
    );
    const attention = await screen.findByRole("region", {
      name: "Needs attention (1)",
    });
    expect(attention).toHaveTextContent(
      "Some native areas cover several countries.",
    );
    expect(attention).toHaveTextContent("Guianas");
    expect(
      within(attention).getByRole("link", { name: "Review native range" }),
    ).toHaveAttribute("href", "#/identities/id-1?tab=native-range");
    expect(within(attention).queryByText(/World Flora/)).toBeNull();
    const sources = screen.getByRole("region", { name: "Sources" });
    expect(sources).toHaveTextContent(
      "Gives the accepted name and the classification.",
    );
    expect(sources).toHaveTextContent("Waiting for you under");
    expect(
      attention.compareDocumentPosition(screen.getByText("Known facts")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByText("Technical panels")).not.toBeInTheDocument();
  });

  it("offers a refresh when WCVP is linked but the native range is empty", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          identity_id: "id-1",
          species_level: false,
          online_pending: false,
          sources: [state({ key: "wcvp", status: "linked" })],
        } satisfies IdentitySources),
      ),
    );
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={vi.fn()}
        contributions={{ ranges: { total: 0, fromWcvp: 0 }, description: null }}
      />,
    );
    const attention = await screen.findByRole("region", {
      name: "Needs attention (1)",
    });
    expect(attention).toHaveTextContent("The native range is still empty.");
    expect(
      within(attention).getByRole("button", { name: "Refresh now" }),
    ).toBeEnabled();
  });

  it("reports a failed load", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(jsonResponse({}, 500)),
    );
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={vi.fn()}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Florabase could not load the sources.",
    );
  });

  it("clears the failed load once the sources can be read again", async () => {
    let fail = true;
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        fail
          ? jsonResponse({}, 500)
          : jsonResponse({
              identity_id: "id-1",
              species_level: false,
              online_pending: false,
              sources: [state({ status: "linked" })],
            } satisfies IdentitySources),
      ),
    );
    const { auth } = await acquireTestAuth({
      session: {
        user_id: "owner-1",
        display_name: "Owner",
        canonical_origin: "http://localhost:15174",
      },
      csrfToken: "csrf-test-token",
    });
    const panel = (refreshKey: string) => (
      <AuthContext.Provider value={auth}>
        <IdentitySourcesPanel
          identityId="id-1"
          csrfToken="csrf-test-token"
          onChanged={vi.fn()}
          refreshKey={refreshKey}
        />
      </AuthContext.Provider>
    );
    const { rerender } = render(panel("1"));
    await screen.findByRole("alert");
    fail = false;
    rerender(panel("2"));
    await screen.findByRole("region", { name: "Needs attention (0)" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("opens the range editor in place, and accepts an empty range left on purpose", async () => {
    let source = state({
      key: "wcvp",
      status: "linked",
      reason_code: "native_range_unplaced",
      reason: "Ukraine",
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          identity_id: "id-1",
          species_level: false,
          online_pending: false,
          sources: [source],
        } satisfies IdentitySources),
      ),
    );
    const onReviewRange = vi.fn();
    const panel = () => (
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={vi.fn()}
        onReviewRange={onReviewRange}
        contributions={{ ranges: { total: 0, fromWcvp: 0 }, description: null }}
      />
    );
    await renderWithAuth(panel());
    await userEvent
      .setup()
      .click(
        await screen.findByRole("button", { name: "Review native range" }),
      );
    expect(onReviewRange).toHaveBeenCalledOnce();
    cleanup();
    source = state({ key: "wcvp", status: "linked", range_accepted: true });
    await renderWithAuth(panel());
    expect(
      await screen.findByRole("region", { name: "Needs attention (0)" }),
    ).toBeVisible();
  });

  it("opens the Kew name choice when WCVP has several names", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          identity_id: "id-1",
          species_level: false,
          online_pending: false,
          sources: [
            state({
              key: "wcvp",
              status: "needs_review",
              reason_code: "wcvp_homonym_ambiguity",
            }),
          ],
        } satisfies IdentitySources),
      ),
    );
    const onReviewWcvp = vi.fn();
    const onOpenWfoReview = vi.fn();
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={vi.fn()}
        onOpenWfoReview={onOpenWfoReview}
        onReviewWcvp={onReviewWcvp}
      />,
    );
    await userEvent
      .setup()
      .click(
        await screen.findByRole("button", { name: "Choose the Kew name" }),
      );
    expect(onReviewWcvp).toHaveBeenCalledOnce();
    expect(onOpenWfoReview).not.toHaveBeenCalled();
  });

  it("opens the GBIF review in place", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          identity_id: "id-1",
          species_level: false,
          online_pending: false,
          sources: [
            state({ key: "gbif", kind: "online", status: "needs_review" }),
          ],
        } satisfies IdentitySources),
      ),
    );
    const onOpenGbifReview = vi.fn();
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-1"
        csrfToken="csrf-test-token"
        onChanged={vi.fn()}
        onOpenGbifReview={onOpenGbifReview}
      />,
    );
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: /GBIF/ }));
    expect(onOpenGbifReview).toHaveBeenCalledOnce();
  });
});

describe("AutomaticSourcesPanel", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("switches a source off, toggles online enrichment, and saves languages", async () => {
    const user = userEvent.setup();
    let onlineSettings: OnlineEnrichmentSettings = {
      enabled: false,
      prompted_at: null,
      languages: ["en"],
    };
    let sources: SourceSetting[] = [
      setting(),
      setting({
        key: "wcvp",
        fills: ["native_range", "profile"],
        availability: "dataset_missing",
      }),
      setting({
        key: "gbif",
        kind: "online",
        fills: ["occurrence"],
        availability: "online_disabled",
      }),
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = urlOf(input);
      if (url.endsWith("/api/v1/enrichment-sources/online")) {
        if (init?.method === "PUT") {
          const body = JSON.parse(
            typeof init.body === "string" ? init.body : "{}",
          ) as { enabled?: boolean; languages?: string[] };
          onlineSettings = {
            enabled: body.enabled ?? onlineSettings.enabled,
            prompted_at: "2026-12-13T08:00:00Z",
            languages: body.languages ?? onlineSettings.languages,
          };
          if (onlineSettings.enabled) {
            sources = sources.map((s) =>
              s.kind === "online" ? { ...s, availability: "ready" } : s,
            );
          }
          return Promise.resolve(jsonResponse(onlineSettings));
        }
        return Promise.resolve(jsonResponse(onlineSettings));
      }
      if (
        init?.method === "PUT" &&
        url.includes("/api/v1/enrichment-sources/wcvp")
      ) {
        expect(
          JSON.parse(typeof init.body === "string" ? init.body : ""),
        ).toEqual({ enabled: false });
        sources = sources.map((s) =>
          s.key === "wcvp" ? { ...s, enabled: false } : s,
        );
        return Promise.resolve(jsonResponse(sources));
      }
      return Promise.resolve(jsonResponse(sources));
    });
    await renderWithAuth(<AutomaticSourcesPanel readOnly={false} />);

    const wcvp = await screen.findByLabelText("Run Kew WCVP automatically");
    expect(wcvp).toBeChecked();
    expect(
      screen.getByText(
        /Dataset not loaded\. Load the dataset in Reference data first\./,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Online sources are off\./)).toBeInTheDocument();
    await user.click(wcvp);
    await waitFor(() => {
      expect(
        screen.getByLabelText("Run Kew WCVP automatically"),
      ).not.toBeChecked();
    });

    const onlineToggle = screen.getByLabelText(
      "Enable online enrichment sources",
    );
    expect(onlineToggle).not.toBeChecked();
    await user.click(onlineToggle);
    await waitFor(() => {
      expect(
        screen.getByLabelText("Enable online enrichment sources"),
      ).toBeChecked();
    });

    const addSelect = screen.getByLabelText("Add a language");
    await user.selectOptions(addSelect, "it");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.selectOptions(addSelect, "de");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: "Save languages" }));
    expect(
      await screen.findByText("Online enrichment languages saved."),
    ).toBeInTheDocument();
    expect(onlineSettings.languages).toEqual(["en", "it", "de"]);
  });

  it("manages the language list: add, move to first, remove, limit, unknown code, and failed save", async () => {
    const user = userEvent.setup();
    let savedLanguages = ["en", "zzz"];
    let failNextSave = false;
    const savedBodies: string[][] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = urlOf(input);
      if (url.endsWith("/api/v1/enrichment-sources/online")) {
        if (init?.method === "PUT") {
          if (failNextSave) {
            failNextSave = false;
            return Promise.resolve(jsonResponse({ detail: "fail" }, 500));
          }
          const body = JSON.parse(
            typeof init.body === "string" ? init.body : "{}",
          ) as { languages?: string[] };
          if (body.languages) {
            savedLanguages = body.languages;
            savedBodies.push(body.languages);
          }
          return Promise.resolve(
            jsonResponse({
              enabled: true,
              prompted_at: "2026-12-13T08:00:00Z",
              languages: savedLanguages,
            }),
          );
        }
        return Promise.resolve(
          jsonResponse({
            enabled: true,
            prompted_at: "2026-12-13T08:00:00Z",
            languages: savedLanguages,
          }),
        );
      }
      return Promise.resolve(jsonResponse([setting()]));
    });

    await renderWithAuth(<AutomaticSourcesPanel readOnly={false} />);

    // Unknown code appears and survives save; first item is marked "Opens first".
    const list = await screen.findByRole("list");
    expect(within(list).getByText("English")).toBeInTheDocument();
    expect(within(list).getByText("Opens first")).toBeInTheDocument();
    expect(within(list).getByText("zzz")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Move English to first" }),
    ).not.toBeInTheDocument();

    // Add Italian and move it to first: focus moves sensibly and change is announced.
    const addSelect = screen.getByLabelText("Add a language");
    await user.selectOptions(addSelect, "it");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("Italian added.")).toHaveAttribute(
      "role",
      "status",
    );

    await user.click(
      screen.getByRole("button", { name: "Move Italian to first" }),
    );
    expect(screen.getByText("Italian now opens first.")).toHaveAttribute(
      "role",
      "status",
    );
    expect(
      screen.getByRole("button", { name: "Remove Italian" }),
    ).toHaveFocus();

    // Draft is not saved until Save is clicked.
    expect(savedBodies).toEqual([]);

    // Failed save reports error and keeps draft intact.
    failNextSave = true;
    await user.click(screen.getByRole("button", { name: "Save languages" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Florabase could not save this switch. Try again.",
    );
    expect(within(list).getByText("zzz")).toBeInTheDocument();

    // Successful save preserves unknown code "zzz" in draft order.
    await user.click(screen.getByRole("button", { name: "Save languages" }));
    expect(
      await screen.findByText("Online enrichment languages saved."),
    ).toBeInTheDocument();
    expect(savedBodies).toEqual([["it", "en", "zzz"]]);

    // Remove down to one language: Remove becomes disabled and focus moves to Add select.
    await user.click(screen.getByRole("button", { name: "Remove zzz" }));
    expect(screen.getByText("zzz removed.")).toHaveAttribute("role", "status");
    await user.click(screen.getByRole("button", { name: "Remove English" }));
    expect(
      screen.getByRole("button", { name: "Remove Italian" }),
    ).toBeDisabled();
    expect(addSelect).toHaveFocus();

    // Limit at 10 languages disables Add and explains why.
    const toAdd = ["en", "de", "fr", "es", "pt", "nl", "pl", "sv", "ja"];
    for (const code of toAdd) {
      await user.selectOptions(addSelect, code);
      await user.click(screen.getByRole("button", { name: "Add" }));
    }
    expect(addSelect).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    expect(
      screen.getByText(
        "You can choose up to 10 languages. Remove one to add another.",
      ),
    ).toBeVisible();
  });

  it("keeps switches read-only in the demo", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      if (urlOf(input).endsWith("/online")) {
        return Promise.resolve(
          jsonResponse({
            enabled: false,
            prompted_at: null,
            languages: ["en"],
          }),
        );
      }
      return Promise.resolve(jsonResponse([setting()]));
    });
    await renderWithAuth(<AutomaticSourcesPanel readOnly />);
    expect(
      await screen.findByLabelText(
        "Run World Flora Online (WFO) automatically",
      ),
    ).toBeDisabled();
    expect(
      screen.getByLabelText("Enable online enrichment sources"),
    ).toBeDisabled();
  });
});

describe("OnlineEnrichmentPromptLayer", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows once to the owner and posts Turn on or Not now", async () => {
    const user = userEvent.setup();
    const answers: { enabled: boolean }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      expect(urlOf(input)).toContain(
        "/api/v1/enrichment-sources/online/prompt",
      );
      const parsed = JSON.parse(
        typeof init?.body === "string" ? init.body : "{}",
      ) as { enabled: boolean };
      answers.push(parsed);
      return Promise.resolve(
        jsonResponse({
          enabled: parsed.enabled,
          prompted_at: "2026-12-13T08:00:00Z",
          languages: ["en"],
        }),
      );
    });

    await renderWithAuth(<OnlineEnrichmentPromptLayer />, {
      owner: true,
      demo_readonly: false,
      online_enrichment_prompt_needed: true,
    });

    expect(
      await screen.findByRole("heading", {
        name: "Turn on online enrichment?",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/GBIF, Wikidata, Wikipedia, and Wikimedia Commons/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Only scientific names, public taxon identifiers/),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: "Turn on online enrichment?" }),
      ).not.toBeInTheDocument();
    });
    expect(answers).toEqual([{ enabled: true }]);
  });

  it("stores Not now when declined", async () => {
    const user = userEvent.setup();
    const answers: { enabled: boolean }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      const parsed = JSON.parse(
        typeof init?.body === "string" ? init.body : "{}",
      ) as { enabled: boolean };
      answers.push(parsed);
      return Promise.resolve(
        jsonResponse({
          enabled: false,
          prompted_at: "2026-12-13T08:00:00Z",
          languages: ["en"],
        }),
      );
    });

    await renderWithAuth(<OnlineEnrichmentPromptLayer />, {
      owner: true,
      demo_readonly: false,
      online_enrichment_prompt_needed: true,
    });

    await user.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: "Turn on online enrichment?" }),
      ).not.toBeInTheDocument();
    });
    expect(answers).toEqual([{ enabled: false }]);
  });

  it("never shows to non-owner members or read-only visitors", async () => {
    await renderWithAuth(<OnlineEnrichmentPromptLayer />, {
      owner: false,
      demo_readonly: false,
      online_enrichment_prompt_needed: true,
    });
    expect(
      screen.queryByRole("heading", { name: "Turn on online enrichment?" }),
    ).not.toBeInTheDocument();

    cleanup();

    await renderWithAuth(<OnlineEnrichmentPromptLayer />, {
      owner: true,
      demo_readonly: true,
      online_enrichment_prompt_needed: true,
    });
    expect(
      screen.queryByRole("heading", { name: "Turn on online enrichment?" }),
    ).not.toBeInTheDocument();
  });
});

describe("ENRICHMENT-008 diagnostics, translated reasons, and in-place actions", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders translated reason_code copy, single-source retry, and owner-only diagnostics with suggested split", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const editedSuggestions: unknown[] = [];

    const initialPayload = {
      identity_id: "id-okra",
      species_level: false,
      online_pending: false,
      sources: [
        {
          key: "wfo",
          kind: "local",
          fills: ["taxonomy"],
          enabled: true,
          availability: "ready",
          excluded: false,
          pending: false,
          status: "unavailable",
          reason_code: "preparing",
          reason: null,
          checked_at: "2026-12-20T09:00:00Z",
          photo_suggestion: null,
          media_asset_id: null,
        },
        {
          key: "wcvp",
          kind: "local",
          fills: ["native_range", "profile"],
          enabled: true,
          availability: "ready",
          excluded: false,
          pending: false,
          status: "not_found",
          reason_code: "taxonomy_link_missing",
          reason: null,
          checked_at: "2026-12-20T09:00:00Z",
          photo_suggestion: null,
          media_asset_id: null,
        },
      ],
    };

    const diagnosticsPayload = {
      identity_id: "id-okra",
      scientific_name: "Abelmoschus esculentus L. 'Okra Burgundy'",
      authorship: null,
      cultivar_name: null,
      name_diagnosis: {
        raw_scientific_name: "Abelmoschus esculentus L. 'Okra Burgundy'",
        normalized_scientific_name: "Abelmoschus esculentus L. 'Okra Burgundy'",
        canonical_stem: "Abelmoschus esculentus",
        extracted_authorship: "L.",
        extracted_cultivar: "Okra Burgundy",
        cultivar_stripped: true,
        issues: ["inline_cultivar", "inline_authorship"],
        suggestion: {
          scientific_name: "Abelmoschus esculentus",
          authorship: "L.",
          cultivar_name: "Okra Burgundy",
        },
      },
      sources: [
        {
          key: "wfo",
          kind: "local",
          enabled: true,
          excluded: false,
          availability: "ready",
          status: "unavailable",
          reason_code: "preparing",
          reason: null,
          checked_at: "2026-12-20T09:00:00Z",
          matcher_input: "Abelmoschus esculentus",
          top_candidates: [
            {
              external_id: "wfo-0001",
              scientific_name: "Abelmoschus esculentus",
              authorship: "L.",
              taxonomic_status: "accepted",
              match_basis: "inline_cultivar_stripped",
              similarity_score: null,
            },
          ],
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = urlOf(input);
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push(`${method} ${url}`);
      if (url.endsWith("/enrichment-sources/diagnostics")) {
        return Promise.resolve(jsonResponse(diagnosticsPayload));
      }
      if (url.endsWith("/enrichment-sources/wfo/retry")) {
        return Promise.resolve(
          jsonResponse({
            ...initialPayload,
            sources: initialPayload.sources.map((s) =>
              s.key === "wfo"
                ? { ...s, status: "linked", reason_code: null }
                : s,
            ),
          }),
        );
      }
      return Promise.resolve(jsonResponse(initialPayload));
    });

    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-okra"
        csrfToken="csrf-1"
        onChanged={vi.fn()}
        onOpenWfoReview={vi.fn()}
        onEditName={(suggestion) => {
          editedSuggestions.push(suggestion);
        }}
      />,
      { owner: true, demo_readonly: false },
    );

    // Translated reason_code copy is shown even when free-text reason is null
    expect(
      await screen.findByText(
        "The local reference dataset is still being prepared.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "World Flora Online is not linked yet. Review the WFO link first, or choose the Kew name by hand.",
      ),
    ).toBeInTheDocument();

    // Retry now calls the single-source retry endpoint
    await user.click(screen.getByRole("button", { name: "Retry now" }));
    await waitFor(() => {
      expect(calls).toContain(
        "POST /api/v1/botanical-identities/id-okra/enrichment-sources/wfo/retry",
      );
    });

    // Owner-only "Why not linked?" diagnostics loads on toggle and offers Edit name suggestion
    await user.click(screen.getByText("Why not linked?"));
    expect(await screen.findByText("Name diagnosis")).toBeInTheDocument();
    expect(
      screen.getByText("Scientific name: Abelmoschus esculentus"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit name" }));
    expect(editedSuggestions).toEqual([
      {
        scientific_name: "Abelmoschus esculentus",
        authorship: "L.",
        cultivar_name: "Okra Burgundy",
      },
    ]);
  });

  it("hides Why not linked diagnostics for non-owner readers", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        identity_id: "id-okra",
        species_level: false,
        online_pending: false,
        sources: [],
      }),
    );

    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-okra"
        csrfToken=""
        onChanged={vi.fn()}
      />,
      { owner: false, demo_readonly: false },
    );

    await screen.findByRole("heading", { name: "Sources" });
    expect(screen.queryByText("Why not linked?")).not.toBeInTheDocument();
  });

  it("does not describe disabled Kew as the fallback for an unplaced WFO name", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        identity_id: "id-disabled-kew",
        species_level: false,
        online_pending: false,
        sources: [
          {
            key: "wfo",
            kind: "local",
            fills: ["taxonomy"],
            enabled: true,
            availability: "ready",
            excluded: false,
            pending: false,
            status: "not_found",
            reason_code: "wfo_status_unplaced",
            reason: null,
            checked_at: null,
          },
          {
            key: "wcvp",
            kind: "local",
            fills: ["native_range", "profile"],
            enabled: false,
            availability: "ready",
            excluded: false,
            pending: false,
            status: "linked",
            reason_code: null,
            reason: null,
            checked_at: null,
          },
        ],
      }),
    );
    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-disabled-kew"
        csrfToken="csrf-1"
        onChanged={vi.fn()}
        onOpenWfoReview={vi.fn()}
      />,
      { owner: true, demo_readonly: false },
    );
    expect(
      await screen.findByText(
        "World Flora Online has not decided yet if this name is accepted, so there is nothing to link.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Florabase uses Kew's data instead/)).toBeNull();
    expect(screen.queryByText(/Kew is linked. World Flora Online/)).toBeNull();
  });

  it.each(["active", "disabled", "excluded"])(
    "describes a linked Kew name without assuming an automatic match (WFO %s)",
    async (mode) => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        jsonResponse({
          identity_id: "id-persicaria",
          species_level: false,
          online_pending: false,
          sources: [
            {
              key: "wfo",
              kind: "local",
              fills: ["taxonomy"],
              enabled: mode !== "disabled",
              availability: "ready",
              excluded: mode === "excluded",
              pending: false,
              status: "not_found",
              reason_code: "wfo_status_unplaced",
              reason:
                "World Flora Online has not decided yet if this name is accepted. Florabase uses Kew's data instead.",
              checked_at: "2026-12-28T09:00:00Z",
            },
            {
              key: "wcvp",
              kind: "local",
              fills: ["native_range", "profile"],
              enabled: true,
              availability: "ready",
              excluded: false,
              pending: false,
              status: "linked",
              reason_code: null,
              reason: null,
              checked_at: "2026-12-28T09:00:00Z",
            },
          ],
        }),
      );

      await renderWithAuth(
        <IdentitySourcesPanel
          identityId="id-persicaria"
          csrfToken="csrf-1"
          onChanged={vi.fn()}
          onOpenWfoReview={vi.fn()}
          contributions={{
            ranges: { total: 2, fromWcvp: 2 },
            description: null,
          }}
        />,
        { owner: true, demo_readonly: false },
      );

      expect(
        await screen.findByText("Filled the native range: 2 areas."),
      ).toBeInTheDocument();
      expect(screen.queryByText(/Found directly at Kew/)).toBeNull();
      if (mode !== "active") {
        expect(
          screen.queryByText(/Kew is linked. World Flora Online/),
        ).toBeNull();
        return;
      }
      expect(
        await screen.findByText("Needs attention (0)"),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "World Flora Online has not decided yet if this name is accepted. Florabase uses Kew's data instead.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Filled the native range: 2 areas."),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Kew is linked. World Flora Online has not yet placed this name.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Review WFO link" }),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps an existing WFO link that became unplaced in Needs attention with Review WFO link", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        identity_id: "id-linked-unplaced",
        species_level: false,
        online_pending: false,
        sources: [
          {
            key: "wfo",
            kind: "local",
            fills: ["taxonomy"],
            enabled: true,
            availability: "ready",
            excluded: false,
            pending: false,
            status: "needs_review",
            reason_code: "wfo_status_unplaced",
            reason: "Linked taxon is now unplaced in WFO 2026-06.",
            checked_at: "2026-12-28T09:00:00Z",
          },
        ],
      }),
    );

    await renderWithAuth(
      <IdentitySourcesPanel
        identityId="id-linked-unplaced"
        csrfToken="csrf-1"
        onChanged={vi.fn()}
        onOpenWfoReview={vi.fn()}
      />,
      { owner: true, demo_readonly: false },
    );

    expect(await screen.findByText("Needs attention (1)")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Review WFO link" }),
    ).toBeInTheDocument();
  });
});
