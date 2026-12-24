import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { DataSourcesScreen } from "../settings/DataSourcesScreen";
import type { applyTaxonomyRecheck, previewTaxonomyRecheck } from "./api";
import { TaxonomyRecheckDialog } from "./TaxonomyRecheckDialog";

const previewMock = vi.fn<typeof previewTaxonomyRecheck>();
const applyMock = vi.fn<typeof applyTaxonomyRecheck>();

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    previewTaxonomyRecheck: (
      ...args: Parameters<typeof previewTaxonomyRecheck>
    ) => previewMock(...args),
    applyTaxonomyRecheck: (...args: Parameters<typeof applyTaxonomyRecheck>) =>
      applyMock(...args),
  };
});

vi.mock("../settings/api", () => ({
  getSystemReferences: vi.fn().mockResolvedValue({
    mode: "auto",
    wfo: { state: "ready", available: true, status: "Ready" },
    wcvp_v16: { state: "ready", available: true, status: "Ready" },
  }),
}));

function makeAuth(demoReadOnly = false): AuthContextValue {
  return {
    state: {
      status: "authenticated",
      csrfToken: "csrf-token-1",
      session: {
        user: {
          id: "019a0000-0000-7000-8000-000000000001",
          login_name: "owner",
          display_name: "Owner",
          role: "owner",
        },
        csrf_token: "csrf-token-1",
        demo_readonly: demoReadOnly,
        must_change_password: false,
      },
    },
    capability: {
      isAuthorized: () => true,
      headers: () => ({}),
    } as unknown as AuthContextValue["capability"],
    sessionExpired: vi.fn(),
    refresh: vi.fn(),
    signOut: vi.fn(),
    setAuthenticated: vi.fn(),
  } as unknown as AuthContextValue;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TaxonomyRecheckDialog", () => {
  test("renders preview counts, expandable review list with deep link, applies selected outcomes, and offers WCVP follow-up recheck", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onApplied = vi.fn();

    previewMock.mockResolvedValue({
      scope: "represented",
      source_available: true,
      source_preparing: false,
      source_message: null,
      wfo_version: "2026-06",
      wfo_checksum: "a".repeat(64),
      wcvp_available: true,
      wcvp_preparing: false,
      wcvp_version: "16",
      wcvp_checksum: "b".repeat(64),
      counts: {
        total: 6,
        ok: 1,
        refresh: 1,
        link: 1,
        wcvp: 0,
        review: 1,
        excluded: 2,
      },
      actions: [
        {
          identity_id: "019a0000-0000-7000-8000-000000000010",
          outcome: "refresh",
          target_wfo_id: "wfo-0000001001",
          target_wcvp_id: null,
          identity_updated_at: "2026-12-01T10:00:00Z",
          expected_wfo_version: "019a0000-0000-7000-8000-000000000099",
        },
        {
          identity_id: "019a0000-0000-7000-8000-000000000011",
          outcome: "link",
          target_wfo_id: "wfo-0000001002",
          target_wcvp_id: null,
          identity_updated_at: "2026-12-01T10:00:00Z",
          expected_wfo_version: null,
        },
      ],
      review_items: [
        {
          identity_id: "019a0000-0000-7000-8000-000000000012",
          display_label: "Quercus ambiguous",
          scientific_name: "Quercus ambiguous",
          cultivar_name: null,
          common_name: null,
          reason_code: "homonym_ambiguity",
          reason_sentence:
            "2 homonyms match this name in WFO 2026-06; select the intended taxon.",
          candidates: [
            {
              provider: "wfo",
              external_id: "wfo-0000001003",
              scientific_name: "Quercus ambiguous",
              authorship: "L.",
              rank: "species",
              taxonomic_status: "accepted",
              accepted_scientific_name: null,
            },
          ],
        },
      ],
      confirmation_token: "1700000000." + "a".repeat(64) + "." + "b".repeat(64),
    });

    applyMock.mockResolvedValue({
      applied: 1,
      skipped_changed: 0,
      failed: 0,
      wcvp_follow_up_count: 1,
      results: [
        {
          identity_id: "019a0000-0000-7000-8000-000000000011",
          outcome: "link",
          status: "applied",
          message: null,
          native_range_applied: 0,
        },
      ],
    });

    render(
      <AuthContext.Provider value={makeAuth(false)}>
        <TaxonomyRecheckDialog
          scope="represented"
          onClose={onClose}
          onApplied={onApplied}
        />
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByText("Scope: represented collection identities"),
    ).toBeVisible();
    expect(screen.getByText(/Checked 6 identities/)).toBeVisible();
    // An excluded record is not counted as resolved, it has its own row.
    expect(
      screen.getByText("Excluded from WFO").parentElement,
    ).toHaveTextContent("Excluded from WFO2");

    // Expand review list and verify deep link (?tab=taxonomy per R5)
    await user.click(screen.getByText("1 identity needs manual review"));
    expect(
      screen.getByText(
        "2 homonyms match this name in WFO 2026-06; select the intended taxon.",
      ),
    ).toBeVisible();
    const link = screen.getByRole("link", { name: "Review in Taxonomy" });
    expect(link).toHaveAttribute(
      "href",
      "#/identities/019a0000-0000-7000-8000-000000000012?tab=taxonomy",
    );

    // Uncheck "refresh" so only "link" (1 change) is applied
    await user.click(screen.getByLabelText("Refresh outdated WFO links (1)"));
    const applyBtn = screen.getByRole("button", { name: "Apply 1 change" });
    await user.click(applyBtn);

    await waitFor(() => {
      expect(applyMock).toHaveBeenCalledTimes(1);
    });
    expect(applyMock.mock.calls[0]?.[0].outcomes).toEqual(["link", "wcvp"]);
    expect(onApplied).toHaveBeenCalledTimes(1);

    // Q3: WCVP follow-up notice + Recheck again button
    expect(await screen.findByText("1 change applied")).toBeVisible();
    expect(
      screen.getByText("1 identity can now be linked to WCVP."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Recheck again" }));
    await waitFor(() => {
      expect(previewMock).toHaveBeenCalledTimes(2);
    });
  });

  test("renders unavailable state cleanly with no rows", async () => {
    previewMock.mockResolvedValue({
      scope: "all",
      source_available: false,
      source_preparing: true,
      source_message: "Preparing",
      wcvp_available: false,
      wcvp_preparing: false,
      counts: {
        total: 0,
        ok: 0,
        refresh: 0,
        link: 0,
        wcvp: 0,
        review: 0,
        excluded: 0,
      },
      actions: [],
      review_items: [],
      confirmation_token: null,
    });

    render(
      <AuthContext.Provider value={makeAuth(false)}>
        <TaxonomyRecheckDialog scope="all" onClose={vi.fn()} />
      </AuthContext.Provider>,
    );

    expect(
      await screen.findByText(
        "The WFO reference index is still being prepared. Try again once preparation finishes.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: /Apply/ }),
    ).not.toBeInTheDocument();
  });

  test("DataSourcesScreen shows Recheck all for owner and hides it in demo read-only", async () => {
    const user = userEvent.setup();
    previewMock.mockResolvedValue({
      scope: "all",
      source_available: true,
      source_preparing: false,
      wcvp_available: true,
      wcvp_preparing: false,
      counts: {
        total: 0,
        ok: 0,
        refresh: 0,
        link: 0,
        wcvp: 0,
        review: 0,
        excluded: 0,
      },
      actions: [],
      review_items: [],
      confirmation_token: "1.a.b",
    });

    const { rerender } = render(
      <AuthContext.Provider value={makeAuth(false)}>
        <DataSourcesScreen />
      </AuthContext.Provider>,
    );

    const btn = await screen.findByRole("button", { name: "Recheck all" });
    await user.click(btn);
    expect(
      await screen.findByText("Scope: all active botanical identities"),
    ).toBeVisible();

    rerender(
      <AuthContext.Provider value={makeAuth(true)}>
        <DataSourcesScreen />
      </AuthContext.Provider>,
    );
    expect(
      screen.queryByRole("button", { name: "Recheck all" }),
    ).not.toBeInTheDocument();
  });

  test("chunked apply reuses original confirmation token and full actions without re-running preview", async () => {
    const user = userEvent.setup();
    const actions = Array.from({ length: 260 }, (_, idx) => ({
      identity_id: `019a0000-0000-7000-8000-${String(idx + 1).padStart(12, "0")}`,
      outcome: "link" as const,
      target_wfo_id: "wfo-0000001001",
      target_wcvp_id: null,
      identity_updated_at: "2026-12-05T12:00:00Z",
      expected_wfo_version: null,
    }));

    previewMock.mockResolvedValue({
      scope: "all",
      source_available: true,
      source_preparing: false,
      wfo_version: "2026-06",
      wcvp_available: true,
      wcvp_preparing: false,
      counts: {
        total: 260,
        ok: 0,
        refresh: 0,
        link: 260,
        wcvp: 0,
        review: 0,
        excluded: 0,
      },
      actions,
      review_items: [],
      confirmation_token: "1.orig-token.sig",
    });

    applyMock
      .mockResolvedValueOnce({
        applied: 250,
        skipped_changed: 0,
        failed: 0,
        wcvp_follow_up_count: 0,
        results: [],
      })
      .mockResolvedValueOnce({
        applied: 10,
        skipped_changed: 0,
        failed: 0,
        wcvp_follow_up_count: 0,
        results: [],
      });

    render(
      <AuthContext.Provider value={makeAuth(false)}>
        <TaxonomyRecheckDialog scope="all" onClose={vi.fn()} />
      </AuthContext.Provider>,
    );

    const applyBtn = await screen.findByRole("button", {
      name: "Apply 260 changes",
    });
    await user.click(applyBtn);

    expect(await screen.findByText("260 changes applied")).toBeVisible();
    // F1: zero preview calls during apply (only the initial preview)
    expect(previewMock).toHaveBeenCalledTimes(1);
    expect(applyMock).toHaveBeenCalledTimes(2);

    const call1 = applyMock.mock.calls[0]?.[0];
    const call2 = applyMock.mock.calls[1]?.[0];
    expect(call1).toBeDefined();
    expect(call2).toBeDefined();
    expect(call1.confirmation_token).toBe("1.orig-token.sig");
    expect(call2.confirmation_token).toBe("1.orig-token.sig");
    expect(call1.actions).toHaveLength(260);
    expect(call2.actions).toHaveLength(260);
    expect(call1.identity_ids).toHaveLength(250);
    expect(call2.identity_ids).toHaveLength(10);
  });

  test("chunked apply stops on 409 conflict, reports partial totals, and offers preview retry", async () => {
    const user = userEvent.setup();
    const onApplied = vi.fn();
    const actions = Array.from({ length: 260 }, (_, idx) => ({
      identity_id: `019a0000-0000-7000-8000-${String(idx + 1).padStart(12, "0")}`,
      outcome: "link" as const,
      target_wfo_id: "wfo-0000001001",
      target_wcvp_id: null,
      identity_updated_at: "2026-12-05T12:00:00Z",
      expected_wfo_version: null,
    }));

    previewMock.mockResolvedValue({
      scope: "all",
      source_available: true,
      source_preparing: false,
      wfo_version: "2026-06",
      wcvp_available: true,
      wcvp_preparing: false,
      counts: {
        total: 260,
        ok: 0,
        refresh: 0,
        link: 260,
        wcvp: 0,
        review: 0,
        excluded: 0,
      },
      actions,
      review_items: [],
      confirmation_token: "1.orig-token.sig",
    });

    applyMock
      .mockResolvedValueOnce({
        applied: 250,
        skipped_changed: 0,
        failed: 0,
        wcvp_follow_up_count: 0,
        results: [],
      })
      .mockRejectedValueOnce(new ApiError(409));

    render(
      <AuthContext.Provider value={makeAuth(false)}>
        <TaxonomyRecheckDialog
          scope="all"
          onClose={vi.fn()}
          onApplied={onApplied}
        />
      </AuthContext.Provider>,
    );

    await user.click(
      await screen.findByRole("button", { name: "Apply 260 changes" }),
    );

    expect(await screen.findByText("250 changes applied")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /preview expired or the reference snapshot changed/i,
    );
    expect(onApplied).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Recheck again" }));
    await waitFor(() => {
      expect(previewMock).toHaveBeenCalledTimes(2);
    });
  });

  test("does not re-run preview when parent re-renders with a new identityIds array reference", async () => {
    const identityId = "019a0000-0000-7000-8000-000000000011";
    const authValue = makeAuth(false);
    previewMock.mockResolvedValue({
      scope: "all",
      source_available: true,
      source_preparing: false,
      wfo_version: "2026-06",
      wcvp_available: true,
      wcvp_preparing: false,
      counts: {
        total: 1,
        ok: 1,
        refresh: 0,
        link: 0,
        wcvp: 0,
        review: 0,
        excluded: 0,
      },
      actions: [],
      review_items: [],
      confirmation_token: "1.a.b",
    });

    const onClose = vi.fn();
    const { rerender } = render(
      <AuthContext.Provider value={authValue}>
        <TaxonomyRecheckDialog
          scope="all"
          identityIds={[identityId]}
          onClose={onClose}
        />
      </AuthContext.Provider>,
    );

    expect(await screen.findByText(/Checked 1 identity/)).toBeVisible();
    expect(previewMock).toHaveBeenCalledTimes(1);

    // Re-render with a fresh array instance containing the same ID
    rerender(
      <AuthContext.Provider value={authValue}>
        <TaxonomyRecheckDialog
          scope="all"
          identityIds={[identityId]}
          onClose={onClose}
        />
      </AuthContext.Provider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Checked 1 identity/)).toBeVisible();
    });
    expect(previewMock).toHaveBeenCalledTimes(1);
  });
});
