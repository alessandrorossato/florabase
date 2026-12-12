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
import type { IdentitySource, IdentitySources, SourceSetting } from "./api";
import { AutomaticSourcesPanel } from "./AutomaticSourcesPanel";
import { IdentitySourcesPanel } from "./IdentitySourcesPanel";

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
  status: null,
  reason_code: null,
  reason: null,
  checked_at: null,
  ...overrides,
});

async function renderWithAuth(ui: React.ReactElement) {
  const acquired = await acquireTestAuth({
    session: {
      display_name: "Owner",
      canonical_origin: "https://flora.example",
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

    const wfo = screen.getByText("World Flora Online (WFO)").closest("li");
    expect(wfo).not.toBeNull();
    await user.click(within(wfo as HTMLElement).getByText("Advanced options"));
    await user.click(
      within(wfo as HTMLElement).getByLabelText(
        "Exclude this source for this record",
      ),
    );
    expect(
      await screen.findByText("Excluded for this record"),
    ).toBeInTheDocument();
    expect(calls).toContain(
      "PUT /api/v1/botanical-identities/id-1/enrichment-sources/wfo",
    );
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
});

describe("AutomaticSourcesPanel", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("switches a source off and explains a missing dataset", async () => {
    const user = userEvent.setup();
    const sources = [
      setting(),
      setting({
        key: "wcvp",
        fills: ["native_range", "profile"],
        availability: "dataset_missing",
      }),
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      if (init?.method === "PUT") {
        expect(urlOf(input)).toContain("/api/v1/enrichment-sources/wcvp");
        expect(
          JSON.parse(typeof init.body === "string" ? init.body : ""),
        ).toEqual({ enabled: false });
        return Promise.resolve(
          jsonResponse([sources[0], { ...sources[1], enabled: false }]),
        );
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
    await user.click(wcvp);
    await waitFor(() => {
      expect(
        screen.getByLabelText("Run Kew WCVP automatically"),
      ).not.toBeChecked();
    });
  });

  it("keeps switches read-only in the demo", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(jsonResponse([setting()])),
    );
    await renderWithAuth(<AutomaticSourcesPanel readOnly />);
    expect(
      await screen.findByLabelText(
        "Run World Flora Online (WFO) automatically",
      ),
    ).toBeDisabled();
  });
});
