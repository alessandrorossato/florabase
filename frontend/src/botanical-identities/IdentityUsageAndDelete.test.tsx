import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ApiError } from "../auth/api";
import { acquireTestAuth } from "../test/auth";
import * as identityApi from "./api";
import { BotanicalIdentityDeleteDialog } from "./BotanicalIdentityDeleteDialog";
import { IdentityUsageSection } from "./IdentityUsageSection";

const identityId = "01900000-0000-7000-8000-000000000101";
const survivorId = "01900000-0000-7000-8000-000000000202";

const baseIdentity: identityApi.BotanicalIdentityResponse = {
  id: identityId,
  scientific_name: "Abelmoschus esculentus L. 'Okra Burgundy'",
  cultivar_name: null,
  common_name: "Okra",
  common_names: [],
  authorship: null,
  trade_name: null,
  cultivar_group: null,
  display_label: "Abelmoschus esculentus L. 'Okra Burgundy'",
  merged_into_id: null,
  merged_at: null,
  compact_cover_kind: null,
  compact_external_cover_url: null,
  collection_counts: null,
  synonyms: [],
  needs_enrichment_review: false,
  created_at: "2026-10-01T00:00:00Z",
  updated_at: "2026-10-01T00:00:00Z",
};

let capability: Awaited<
  ReturnType<typeof acquireTestAuth>
>["auth"]["capability"];

beforeEach(async () => {
  capability = (
    await acquireTestAuth({
      session: {
        user_id: "owner-1",
        display_name: "Owner",
        canonical_origin: "http://localhost:15174",
      },
      csrfToken: "csrf-token",
    })
  ).auth.capability;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test("IdentityUsageSection collapses when unused and expands with links when used", async () => {
  const spy = vi
    .spyOn(identityApi, "getBotanicalIdentityUsage")
    .mockResolvedValueOnce({
      identity_id: identityId,
      can_delete: true,
      can_delete_if_cover_removed: false,
      can_merge: true,
      merged_into: null,
      groups: [],
      merge_candidates: [],
    });

  const { container, unmount } = render(
    <IdentityUsageSection
      identityId={identityId}
      capability={capability}
      onSessionExpired={vi.fn()}
    />,
  );

  await waitFor(() => {
    expect(
      screen.getAllByText(
        "Not used by any collection items, cover image, or history.",
      ).length,
    ).toBeGreaterThan(0);
  });
  const unusedDetails = container.querySelector("details");
  expect(unusedDetails).not.toBeNull();
  expect(unusedDetails?.open).toBe(false);
  unmount();

  spy.mockResolvedValueOnce({
    identity_id: identityId,
    can_delete: false,
    can_delete_if_cover_removed: false,
    can_merge: true,
    merged_into: null,
    groups: [
      {
        kind: "seed_lots",
        category: "collection",
        disposition: "blocks",
        count: 52,
        truncated: true,
        items: [
          {
            kind: "seed_lots",
            id: "01900000-0000-7000-8000-000000000301",
            display_label: "SL-001",
            link_path: "#/seeds/01900000-0000-7000-8000-000000000301",
          },
        ],
      },
    ],
    merge_candidates: [],
  });

  const usedRender = render(
    <IdentityUsageSection
      identityId={identityId}
      capability={capability}
      onSessionExpired={vi.fn()}
    />,
  );

  const link = await screen.findByRole("link", { name: "SL-001" });
  expect(link).toHaveAttribute(
    "href",
    "#/seeds/01900000-0000-7000-8000-000000000301",
  );
  expect(screen.getByText("+ 51 more")).toBeInTheDocument();
  expect(usedRender.container.querySelector("details")?.open).toBe(true);
});

test("BotanicalIdentityDeleteDialog allows direct delete with enrichment auto-purge notice", async () => {
  vi.spyOn(identityApi, "getBotanicalIdentityUsage").mockResolvedValue({
    identity_id: identityId,
    can_delete: true,
    can_delete_if_cover_removed: false,
    can_merge: true,
    merged_into: null,
    groups: [
      {
        kind: "enrichment_evidence",
        category: "enrichment",
        disposition: "auto_purge",
        count: 3,
        truncated: false,
        items: [],
      },
    ],
    merge_candidates: [],
  });
  const deleteSpy = vi
    .spyOn(identityApi, "deleteBotanicalIdentity")
    .mockResolvedValue(undefined);
  const onDeleted = vi.fn();
  const user = userEvent.setup();

  render(
    <BotanicalIdentityDeleteDialog
      identity={baseIdentity}
      csrfToken="csrf-token"
      capability={capability}
      onSessionExpired={vi.fn()}
      onDeleted={onDeleted}
      onMerged={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  expect(
    await screen.findByText("Will be removed automatically"),
  ).toBeInTheDocument();
  const deleteBtn = screen.getByRole("button", {
    name: "Delete botanical identity",
  });
  expect(deleteBtn).toBeEnabled();
  await user.click(deleteBtn);

  await waitFor(() => {
    expect(deleteSpy).toHaveBeenCalledWith(
      identityId,
      "csrf-token",
      capability,
      { removeCover: false },
    );
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });
});

test("BotanicalIdentityDeleteDialog supports opt-in cover removal and delete", async () => {
  vi.spyOn(identityApi, "getBotanicalIdentityUsage").mockResolvedValue({
    identity_id: identityId,
    can_delete: false,
    can_delete_if_cover_removed: true,
    can_merge: true,
    merged_into: null,
    groups: [
      {
        kind: "cover_image",
        category: "media",
        disposition: "remove_on_confirm",
        count: 1,
        truncated: false,
        items: [
          {
            kind: "cover_image",
            id: "01900000-0000-7000-8000-000000000401",
            display_label: baseIdentity.display_label,
            link_path: `#/identities/${identityId}?tab=photos`,
          },
        ],
      },
    ],
    merge_candidates: [],
  });
  const deleteSpy = vi
    .spyOn(identityApi, "deleteBotanicalIdentity")
    .mockResolvedValue(undefined);
  const user = userEvent.setup();

  render(
    <BotanicalIdentityDeleteDialog
      identity={baseIdentity}
      csrfToken="csrf-token"
      capability={capability}
      onSessionExpired={vi.fn()}
      onDeleted={vi.fn()}
      onMerged={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  const deleteBtn = await screen.findByRole("button", {
    name: "Delete botanical identity",
  });
  expect(deleteBtn).toBeDisabled();

  // The usage list arrives after the dialog's buttons; wait for its checkbox.
  await user.click(
    await screen.findByLabelText(
      "Remove cover image link and delete this identity",
    ),
  );
  const confirmWithCoverBtn = screen.getByRole("button", {
    name: "Remove cover image and delete",
  });
  expect(confirmWithCoverBtn).toBeEnabled();
  await user.click(confirmWithCoverBtn);

  await waitFor(() => {
    expect(deleteSpy).toHaveBeenCalledWith(
      identityId,
      "csrf-token",
      capability,
      { removeCover: true },
    );
  });
});

test("BotanicalIdentityDeleteDialog offers merge shortcut with preselected top candidate", async () => {
  vi.spyOn(identityApi, "getBotanicalIdentityUsage").mockResolvedValue({
    identity_id: identityId,
    can_delete: false,
    can_delete_if_cover_removed: false,
    can_merge: true,
    merged_into: null,
    groups: [
      {
        kind: "plants",
        category: "collection",
        disposition: "blocks",
        count: 1,
        truncated: false,
        items: [
          {
            kind: "plants",
            id: "01900000-0000-7000-8000-000000000501",
            display_label: "Bed A plant",
            link_path: "#/plants/01900000-0000-7000-8000-000000000501",
          },
        ],
      },
    ],
    merge_candidates: [
      {
        id: survivorId,
        scientific_name: "Abelmoschus esculentus",
        cultivar_name: "Okra Burgundy",
        common_name: "Okra",
        display_label: "Abelmoschus esculentus \u2018Okra Burgundy\u2019",
        updated_at: "2026-10-02T00:00:00Z",
        match_rank: "exact_name_and_cultivar",
      },
    ],
  });
  const mergeSpy = vi
    .spyOn(identityApi, "mergeDuplicateBotanicalIdentity")
    .mockResolvedValue({} as identityApi.IdentityReconciliationResponse);
  const onMerged = vi.fn();
  const user = userEvent.setup();

  render(
    <BotanicalIdentityDeleteDialog
      identity={baseIdentity}
      csrfToken="csrf-token"
      capability={capability}
      onSessionExpired={vi.fn()}
      onDeleted={vi.fn()}
      onMerged={onMerged}
      onClose={vi.fn()}
    />,
  );

  expect(
    await screen.findByRole("link", { name: "Bed A plant" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Delete botanical identity" }),
  ).toBeDisabled();

  await user.click(
    screen.getByRole("button", { name: "Merge into another identity" }),
  );
  const select = screen.getByLabelText("Survivor botanical identity");
  expect((select as HTMLSelectElement).value).toBe(survivorId);

  await user.click(
    screen.getByRole("button", { name: "Merge into selected identity" }),
  );

  await waitFor(() => {
    expect(mergeSpy).toHaveBeenCalledWith(
      identityId,
      {
        survivor_identity_id: survivorId,
        duplicate_updated_at: baseIdentity.updated_at,
        survivor_updated_at: "2026-10-02T00:00:00Z",
        profile_resolution: "fail_on_conflict",
      },
      "csrf-token",
      capability,
    );
    expect(onMerged).toHaveBeenCalledWith(survivorId);
  });
});

test("BotanicalIdentityDeleteDialog blocks history tombstones and renders 409 fallback blockers", async () => {
  vi.spyOn(identityApi, "getBotanicalIdentityUsage").mockResolvedValueOnce({
    identity_id: identityId,
    can_delete: false,
    can_delete_if_cover_removed: false,
    can_merge: false,
    merged_into: {
      kind: "merged_into",
      id: survivorId,
      display_label: "Abelmoschus esculentus",
      link_path: `#/identities/${survivorId}`,
    },
    groups: [
      {
        kind: "merged_into",
        category: "history",
        disposition: "blocks",
        count: 1,
        truncated: false,
        items: [
          {
            kind: "merged_into",
            id: survivorId,
            display_label: "Abelmoschus esculentus",
            link_path: `#/identities/${survivorId}`,
          },
        ],
      },
    ],
    merge_candidates: [],
  });

  const { unmount } = render(
    <BotanicalIdentityDeleteDialog
      identity={{ ...baseIdentity, merged_into_id: survivorId }}
      csrfToken="csrf-token"
      capability={capability}
      onSessionExpired={vi.fn()}
      onDeleted={vi.fn()}
      onMerged={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  expect(
    await screen.findByText(
      "Merge and reconciliation history is kept for audit integrity, so this identity cannot be permanently deleted.",
    ),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Merge into another identity" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Delete botanical identity" }),
  ).toBeDisabled();
  unmount();

  vi.spyOn(identityApi, "getBotanicalIdentityUsage").mockResolvedValue({
    identity_id: identityId,
    can_delete: true,
    can_delete_if_cover_removed: false,
    can_merge: true,
    merged_into: null,
    groups: [],
    merge_candidates: [],
  });
  vi.spyOn(identityApi, "deleteBotanicalIdentity").mockRejectedValue(
    new ApiError(409, "Conflict", {
      detail: {
        code: "botanical_identity_referenced",
        message: "Referenced",
        blockers: [
          { kind: "external_parents", category: "collection", count: 2 },
        ],
      },
    }),
  );
  const user = userEvent.setup();

  render(
    <BotanicalIdentityDeleteDialog
      identity={baseIdentity}
      csrfToken="csrf-token"
      capability={capability}
      onSessionExpired={vi.fn()}
      onDeleted={vi.fn()}
      onMerged={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  const deleteBtn = await screen.findByRole("button", {
    name: "Delete botanical identity",
  });
  await user.click(deleteBtn);

  expect(await screen.findByText("External parents (2)")).toBeInTheDocument();
});
