import type { ComponentProps } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError, AuthRequestLockedError } from "../auth/api";
import {
  AuthContext,
  type AuthContextValue,
  type AuthState,
} from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { IdentityMaps } from "./IdentityMaps";
import { listBotanicalNativeRanges } from "../botanical-profiles/api";
import { getExternalTaxonLink, type BotanicalIdentityResponse } from "./api";
import { getCollectionProvenanceMap } from "../provenance-map/api";
import {
  getOccurrenceDensityGrid,
  refreshOccurrenceDensityGrid,
} from "../occurrence-map/api";

let authenticatedState: AuthState;
let baseAuth: AuthContextValue;
const sessionExpired = vi.fn();

function buildAuth(state: AuthState = authenticatedState): AuthContextValue {
  return { ...baseAuth, state, sessionExpired };
}

function mapsElement(
  props: ComponentProps<typeof IdentityMaps>,
  state: AuthState = authenticatedState,
) {
  return (
    <AuthContext.Provider value={buildAuth(state)}>
      <IdentityMaps {...props} />
    </AuthContext.Provider>
  );
}

vi.mock("../botanical-profiles/api", () => ({
  listBotanicalNativeRanges: vi.fn(),
}));
vi.mock("../provenance-map/api", () => ({
  getCollectionProvenanceMap: vi.fn(() => Promise.resolve({ sites: [] })),
}));
vi.mock("../occurrence-map/api", () => ({
  getOccurrenceDensityGrid: vi.fn(),
  refreshOccurrenceDensityGrid: vi.fn(),
}));
vi.mock("./api", () => ({ getExternalTaxonLink: vi.fn() }));
vi.mock("./IdentityNativeRange", () => ({
  IdentityNativeRange: () => <p>Native view mounted</p>,
}));
vi.mock("./IdentityOrigins", () => ({
  IdentityOrigins: () => <p>Origin view mounted</p>,
}));
vi.mock("./ExternalBotanicalDataPanel", () => ({
  ExternalBotanicalDataPanel: () => <p>Occurrence view mounted</p>,
}));

const identity = {
  id: "identity",
  scientific_name: "Salvia officinalis",
} as BotanicalIdentityResponse;

beforeEach(async () => {
  const acquired = await acquireTestAuth({ csrfToken: "csrf" });
  baseAuth = acquired.auth;
  authenticatedState = acquired.auth.state;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("UI-POLISH-008 R4 Maps renders local map immediately on mount with zero remote GBIF calls", async () => {
  vi.mocked(listBotanicalNativeRanges).mockResolvedValue([]);
  vi.mocked(getExternalTaxonLink).mockResolvedValue(null);
  const edit = vi.fn();
  const linkGbif = vi.fn();
  const user = userEvent.setup();

  render(
    mapsElement({
      identity,
      csrfToken: "csrf",
      onEditRange: edit,
      onLinkGbif: linkGbif,
    }),
  );

  // Local origins map renders immediately without clicking an Inspect button.
  expect(await screen.findByText("Origin view mounted")).toBeVisible();
  expect(
    await screen.findByText("0 mapped sites · 0 direct item links"),
  ).toBeVisible();
  expect(refreshOccurrenceDensityGrid).not.toHaveBeenCalled();
  expect(getOccurrenceDensityGrid).not.toHaveBeenCalled();

  expect(
    screen.getByRole("link", { name: "Open in Explore → Geography" }),
  ).toHaveAttribute("href", "#/geography");
  expect(
    screen.getByRole("link", {
      name: "Open collection origins · all identities",
    }),
  ).toHaveAttribute("href", "#/map");

  // Inline missing-data actions call handlers directly.
  await user.click(screen.getByRole("button", { name: "Add range" }));
  expect(edit).toHaveBeenCalledOnce();
  await user.click(screen.getByRole("button", { name: "Link GBIF" }));
  expect(linkGbif).toHaveBeenCalledOnce();

  // Switching toggles swaps the full-width map stage.
  await user.click(screen.getByRole("button", { name: "Native range" }));
  expect(await screen.findByText("Native view mounted")).toBeVisible();
  expect(screen.getByText("0 structured entries recorded")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Open native ranges for this identity" }),
  ).toHaveAttribute("href", "#/native-ranges?mode=species&identity=identity");

  await user.click(screen.getByRole("button", { name: "GBIF occurrences" }));
  expect(await screen.findByText("Occurrence view mounted")).toBeVisible();
  expect(
    screen.getByText(
      "No confirmed GBIF reference · A confirmed reference is required",
    ),
  ).toBeVisible();
  expect(
    screen.getByRole("link", {
      name: "Open occurrence evidence for this identity",
    }),
  ).toHaveAttribute("href", "#/species-distribution?identity=identity");
  expect(refreshOccurrenceDensityGrid).not.toHaveBeenCalled();
});

test("unknown availability remains an error and can be retried without falsely reporting absence", async () => {
  vi.mocked(listBotanicalNativeRanges).mockRejectedValue(new Error("offline"));
  vi.mocked(getExternalTaxonLink).mockResolvedValue(null);
  const user = userEvent.setup();
  render(
    mapsElement({
      identity,
      csrfToken: "csrf",
      initialLayer: "native-range",
      onEditRange: vi.fn(),
    }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
  expect(screen.queryByText("0 structured entries recorded")).toBeNull();
  vi.mocked(listBotanicalNativeRanges).mockResolvedValue([]);
  await user.click(
    screen.getByRole("button", { name: "Retry geographic summary" }),
  );
  expect(
    await screen.findByText("0 structured entries recorded"),
  ).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("summary uses only saved occurrence evidence and exact direct provenance membership", async () => {
  vi.mocked(listBotanicalNativeRanges).mockResolvedValue([]);
  vi.mocked(getExternalTaxonLink).mockResolvedValue({
    provider_display_name: "GBIF",
    scientific_name: "Salvia officinalis",
    stale: false,
  } as never);
  vi.mocked(getOccurrenceDensityGrid).mockResolvedValue({
    stale: true,
    summary: { eligible_mapped_records: 123 },
  } as never);
  vi.mocked(getCollectionProvenanceMap).mockResolvedValue({
    sites: [
      {
        id: "site",
        records: [
          { botanical_identity: { id: "identity" }, record_type: "plant" },
          { botanical_identity: { id: "unrelated" }, record_type: "seed_lot" },
        ],
      },
    ],
  } as never);
  const user = userEvent.setup();
  render(mapsElement({ identity, csrfToken: "csrf", onEditRange: vi.fn() }));
  expect(
    await screen.findByText("1 mapped site · 1 direct item link"),
  ).toBeVisible();
  expect(getOccurrenceDensityGrid).toHaveBeenCalledWith(
    "identity",
    baseAuth.capability,
    expect.any(AbortSignal),
    { includeCells: false },
  );
  expect(refreshOccurrenceDensityGrid).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "GBIF occurrences" }));
  expect(
    screen.getByText(
      /123 eligible mapped observations · saved grid, potentially outdated/,
    ),
  ).toBeVisible();
});

test("session recovery suspends summary loads, preserves valid availability without false unavailability, and refreshes on restore", async () => {
  vi.mocked(listBotanicalNativeRanges).mockResolvedValue([]);
  vi.mocked(getExternalTaxonLink).mockResolvedValue({
    provider_display_name: "GBIF",
    scientific_name: "Salvia officinalis",
    stale: false,
  } as never);
  vi.mocked(getOccurrenceDensityGrid).mockResolvedValue({
    stale: false,
    summary: { eligible_mapped_records: 42 },
  } as never);
  vi.mocked(getCollectionProvenanceMap).mockResolvedValue({
    sites: [],
    coordinate_less_sites: 0,
    total_provenance_sites: 0,
  });

  const view = render(
    mapsElement({
      identity,
      csrfToken: "csrf",
      initialLayer: "native-range",
      onEditRange: vi.fn(),
    }),
  );

  expect(
    await screen.findByText("0 structured entries recorded"),
  ).toBeVisible();

  const callsBeforeLock = vi.mocked(listBotanicalNativeRanges).mock.calls
    .length;

  const lockedState: AuthState = {
    status: "unauthenticated",
    retainedIdentity: {
      user_id: "owner",
      login_name: "owner",
      display_name: "Owner",
    },
    message: "Your session expired.",
  };
  view.rerender(
    mapsElement(
      {
        identity,
        csrfToken: "",
        initialLayer: "native-range",
        onEditRange: vi.fn(),
      },
      lockedState,
    ),
  );
  await Promise.resolve();
  expect(vi.mocked(listBotanicalNativeRanges).mock.calls.length).toBe(
    callsBeforeLock,
  );
  expect(screen.getByText("0 structured entries recorded")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();

  vi.mocked(listBotanicalNativeRanges).mockRejectedValueOnce(
    new AuthRequestLockedError(),
  );
  view.rerender(
    mapsElement({
      identity,
      csrfToken: "csrf-2",
      initialLayer: "native-range",
      onEditRange: vi.fn(),
    }),
  );
  await waitFor(() => {
    expect(vi.mocked(listBotanicalNativeRanges).mock.calls.length).toBe(
      callsBeforeLock + 1,
    );
  });
  expect(screen.getByText("0 structured entries recorded")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();

  vi.mocked(listBotanicalNativeRanges)
    .mockRejectedValueOnce(new ApiError(401))
    .mockResolvedValueOnce([{ id: "r1" }] as never);
  view.rerender(
    mapsElement(
      {
        identity,
        csrfToken: "",
        initialLayer: "native-range",
        onEditRange: vi.fn(),
      },
      lockedState,
    ),
  );
  view.rerender(
    mapsElement({
      identity,
      csrfToken: "csrf-3",
      initialLayer: "native-range",
      onEditRange: vi.fn(),
    }),
  );
  await waitFor(() => {
    expect(sessionExpired).toHaveBeenCalledTimes(1);
  });
  expect(screen.getByText("0 structured entries recorded")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();

  view.rerender(
    mapsElement(
      {
        identity,
        csrfToken: "",
        initialLayer: "native-range",
        onEditRange: vi.fn(),
      },
      lockedState,
    ),
  );
  view.rerender(
    mapsElement({
      identity,
      csrfToken: "csrf-4",
      initialLayer: "native-range",
      onEditRange: vi.fn(),
    }),
  );
  expect(await screen.findByText("1 structured entry recorded")).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a GBIF link of a former name asks for a review and loads no map", async () => {
  vi.mocked(listBotanicalNativeRanges).mockResolvedValue([]);
  vi.mocked(getExternalTaxonLink).mockResolvedValue({
    provider_display_name: "GBIF",
    scientific_name: "Acer palmatum",
    stale: false,
    needs_review: true,
  } as never);
  vi.mocked(getCollectionProvenanceMap).mockResolvedValue({
    sites: [],
  } as never);
  render(
    mapsElement({
      identity,
      csrfToken: "csrf",
      initialLayer: "occurrences",
      onEditRange: vi.fn(),
    }),
  );
  expect(
    await screen.findByText(/GBIF: Acer palmatum · link needs review/),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Link GBIF" })).toBeVisible();
  expect(getOccurrenceDensityGrid).not.toHaveBeenCalled();
});
