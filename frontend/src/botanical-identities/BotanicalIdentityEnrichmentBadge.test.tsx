import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { BotanicalIdentityScreen } from "./BotanicalIdentityScreen";

let auth: AuthContextValue;

function json(value: unknown) {
  return new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  });
}

function makeIdentity(id: string, name: string, needsReview: boolean) {
  return {
    id,
    scientific_name: name,
    cultivar_name: null,
    common_name: null,
    display_label: name,
    synonyms: [],
    needs_enrichment_review: needsReview,
    collection_counts: {
      seed_lots: 0,
      sowings: 0,
      plants: 0,
      plant_groups: 0,
    },
    created_at: "2026-10-01T00:00:00Z",
    updated_at: "2026-10-01T00:00:00Z",
  };
}

beforeEach(async () => {
  auth = (
    await acquireTestAuth({
      session: {
        user_id: "01900000-0000-7000-8000-000000000001",
        display_name: "Owner",
        canonical_origin: "http://localhost:15174",
      },
      csrfToken: "csrf",
    })
  ).auth;
  window.history.replaceState(null, "", "#/identities");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = "";
});

test("shows Needs review badge only when WCVP v16 is installed and ready (Ruling 1)", async () => {
  const items = [
    makeIdentity(
      "01900000-0000-7000-8000-000000000801",
      "Quercus reviewable",
      true,
    ),
    makeIdentity(
      "01900000-0000-7000-8000-000000000802",
      "Quercus complete",
      false,
    ),
  ];

  // Case 1: WCVP v16 available -> badge shown on flagged identity only, Browse catalogue link present
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.includes("/api/v1/saved-views")) return Promise.resolve(json([]));
    if (url.includes("/api/v1/system/references")) {
      return Promise.resolve(
        json({
          mode: "auto",
          wfo: { state: "ready", available: true, status: "Ready" },
          wcvp_v16: { state: "ready", available: true, status: "Ready" },
        }),
      );
    }
    return Promise.resolve(json(items));
  });

  const { unmount } = render(
    <AuthContext.Provider value={auth}>
      <BotanicalIdentityScreen />
    </AuthContext.Provider>,
  );

  expect(await screen.findByText("Needs review")).toBeInTheDocument();
  expect(screen.getAllByText("Needs review")).toHaveLength(1);
  expect(
    screen.getByRole("link", { name: "Browse catalogue" }),
  ).toHaveAttribute("href", "#/reference-catalog");
  unmount();

  // Case 2: WCVP v16 unavailable/preparing -> badge hidden even though needs_enrichment_review=true
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (url.includes("/api/v1/saved-views")) return Promise.resolve(json([]));
    if (url.includes("/api/v1/system/references")) {
      return Promise.resolve(
        json({
          mode: "auto",
          wfo: { state: "ready", available: true, status: "Ready" },
          wcvp_v16: {
            state: "preparing",
            available: false,
            status: "Preparing…",
          },
        }),
      );
    }
    return Promise.resolve(json(items));
  });

  render(
    <AuthContext.Provider value={auth}>
      <BotanicalIdentityScreen />
    </AuthContext.Provider>,
  );

  expect(await screen.findByText("Quercus reviewable")).toBeInTheDocument();
  expect(screen.queryByText("Needs review")).not.toBeInTheDocument();
});
