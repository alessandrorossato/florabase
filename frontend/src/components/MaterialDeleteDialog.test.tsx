import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { LotPage } from "../ui-pages/Cuttings/CuttingDetails";
import { DeletedNotice } from "./DeletedNotice";
import { MaterialDeleteDialog } from "./MaterialDeleteDialog";

let auth: AuthContextValue;
beforeEach(async () => {
  auth = (await acquireTestAuth({ csrfToken: "csrf-test" })).auth;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MaterialDeleteDialog", () => {
  it("confirms and invokes onDeleted on 204 success", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn().mockResolvedValue(undefined);
    const onDeleted = vi.fn();
    render(
      <AuthContext.Provider value={auth}>
        <DeletedNotice address="" />
        <MaterialDeleteDialog
          recordLabel="PL-001 (Passiflora edulis)"
          recordHref="#/plants/01900000-0000-7000-8000-000000000001"
          onDelete={onDelete}
          onDeleted={onDeleted}
          onClose={vi.fn()}
        />
      </AuthContext.Provider>,
    );
    expect(
      screen.getByRole("dialog", {
        name: "Delete PL-001 (Passiflora edulis)?",
      }),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Delete permanently" }),
    );
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(
      screen.getByText("PL-001 (Passiflora edulis) deleted."),
    ).toBeVisible();
  });

  it("renders deep links only for navigable blocker kinds and text only for receipts/identifications", async () => {
    const user = userEvent.setup();
    const conflict = new ApiError(409, "Conflict", {
      detail: {
        code: "record_has_dependents",
        message: "Has dependents",
        reverse_instead: false,
        blockers: [
          { kind: "sowings", count: 2 },
          { kind: "photos", count: 1 },
          { kind: "crosses", count: 1 },
          { kind: "operation_receipts", count: 1 },
          { kind: "identifications", count: 2 },
        ],
      },
    });
    render(
      <AuthContext.Provider value={auth}>
        <MaterialDeleteDialog
          recordLabel="SL-001 (Passiflora edulis)"
          recordHref="#/seed-lots/01900000-0000-7000-8000-000000000002"
          onDelete={vi.fn().mockRejectedValue(conflict)}
          onDeleted={vi.fn()}
          onClose={vi.fn()}
        />
      </AuthContext.Provider>,
    );
    await user.click(
      screen.getByRole("button", { name: "Delete permanently" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /dependent history or links/i,
    );
    expect(screen.getByRole("link", { name: "2 sowings" })).toHaveAttribute(
      "href",
      "#/sowings",
    );
    expect(screen.getByRole("link", { name: "1 photo" })).toHaveAttribute(
      "href",
      "#/seed-lots/01900000-0000-7000-8000-000000000002",
    );
    expect(screen.getByRole("link", { name: "1 cross" })).toHaveAttribute(
      "href",
      "#/seed-lots/01900000-0000-7000-8000-000000000002",
    );
    // Receipts and identifications are text-only (no links per R8).
    expect(screen.getByText("1 lineage operation")).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "1 lineage operation" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("2 identifications")).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "2 identifications" }),
    ).not.toBeInTheDocument();
  });

  it("points to Reverse / Undo when reverse_instead is true", async () => {
    const user = userEvent.setup();
    const conflict = new ApiError(409, "Conflict", {
      detail: {
        code: "record_has_dependents",
        message: "Reverse instead",
        reverse_instead: true,
        blockers: [{ kind: "operation_receipts", count: 1 }],
      },
    });
    render(
      <AuthContext.Provider value={auth}>
        <MaterialDeleteDialog
          recordLabel="SW-001 (Passiflora edulis)"
          recordHref="#/sowings/01900000-0000-7000-8000-000000000003"
          onDelete={vi.fn().mockRejectedValue(conflict)}
          onDeleted={vi.fn()}
          onClose={vi.fn()}
        />
      </AuthContext.Provider>,
    );
    await user.click(
      screen.getByRole("button", { name: "Delete permanently" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Reverse \/ Undo/i,
    );
  });

  it("shows normal not-found state when opening a stale QR/deep link to a deleted material record", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          detail: {
            code: "vegetative_lot_not_found",
            message: "Vegetative lot not found",
          },
        }),
        { status: 404, headers: { "Content-Type": "application/json" } },
      ),
    );
    render(
      <AuthContext.Provider value={auth}>
        <LotPage id="01900000-0000-7000-8000-000000000099" token="csrf-test" />
      </AuthContext.Provider>,
    );
    expect(await screen.findByText(/not found/i)).toBeVisible();
  });
});

const ROOT_ID = "01900000-0000-7000-8000-0000000000a1";
const API = `/api/v1/seed-lots/${ROOT_ID}`;

function cascadePreview(overrides: Record<string, unknown> = {}) {
  return {
    root: {
      kind: "seed_lot",
      id: ROOT_ID,
      label: "SL-042",
      href: `#/seeds/${ROOT_ID}`,
      children: [
        {
          kind: "sowing",
          id: "01900000-0000-7000-8000-0000000000a2",
          label: "SOW-12",
          href: "#/sowings/01900000-0000-7000-8000-0000000000a2",
          children: [],
        },
      ],
    },
    detached: [
      {
        kind: "cross",
        id: "01900000-0000-7000-8000-0000000000a3",
        label: "Crosses · 000000a3",
        href: null,
        reason: "pollen_parent_cleared",
      },
    ],
    kept_acquisitions: [
      {
        id: "01900000-0000-7000-8000-0000000000a4",
        label: "ACQ-05",
        href: "#/acquisitions/01900000-0000-7000-8000-0000000000a4",
        remaining_linked: 0,
      },
    ],
    totals: {
      primary_records_deleted: 2,
      rows_deleted: 5,
      detached: 1,
      media_files_deleted: 1,
      media_links_unlinked: 1,
      by_kind: { seed_lots: 1, sowings: 1, identifications: 1, events: 2 },
    },
    reverse_instead: true,
    parent_side_effects_warning: true,
    exceeds_cap: false,
    cap_limit: 100,
    preview_token: "v1:abc",
    ...overrides,
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderCascade(onDeleted = vi.fn(), onDelete = vi.fn()) {
  render(
    <AuthContext.Provider value={auth}>
      <MaterialDeleteDialog
        recordLabel="SL-042"
        apiPath={API}
        onDelete={onDelete}
        onDeleted={onDeleted}
        onClose={vi.fn()}
      />
    </AuthContext.Provider>,
  );
}

describe("MaterialDeleteDialog cascade preview", () => {
  it("shows the impact and deletes only after the label is typed", async () => {
    const user = userEvent.setup();
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      calls.push({ url, init });
      return Promise.resolve(
        url.endsWith("/delete-preview")
          ? json(cascadePreview())
          : json({
              deleted_count: 5,
              detached_count: 1,
              media_files_deleted: 1,
            }),
      );
    });
    const onDeleted = vi.fn();
    renderCascade(onDeleted);
    expect(await screen.findByRole("link", { name: "SOW-12" })).toBeVisible();
    expect(screen.getByText(/Reverse \/ Undo restores/)).toBeVisible();
    expect(screen.getByText(/is not given back/)).toBeVisible();
    expect(
      screen.getByText("Crosses · 000000a3: pollen parent becomes unknown"),
    ).toBeVisible();
    expect(
      screen.getByText("Acquisition ACQ-05 stays, with no linked items"),
    ).toBeVisible();
    expect(screen.getByText("1 photo used elsewhere is kept")).toBeVisible();
    const confirm = screen.getByRole("button", { name: "Delete permanently" });
    expect(confirm).toBeDisabled();
    const input = screen.getByLabelText("Type SL-042 to confirm");
    expect(input).toHaveAttribute("autocapitalize", "off");
    await user.type(input, "SL");
    expect(confirm).toBeDisabled();
    await user.clear(input);
    // Punctuation and case do not matter: "sl042" confirms "SL-042".
    await user.type(input, " sl042 ");
    expect(confirm).toBeEnabled();
    await user.click(confirm);
    expect(onDeleted).toHaveBeenCalledTimes(1);
    const deletion = calls.find((call) => call.init?.method === "DELETE");
    expect(deletion?.url).toContain(`${API}?cascade=true`);
    expect(
      new Headers(deletion?.init?.headers).get("X-Delete-Preview-Token"),
    ).toBe("v1:abc");
  });

  it("asks for a label without letters or digits exactly as it is", async () => {
    const user = userEvent.setup();
    const preview = cascadePreview();
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        json({ ...preview, root: { ...preview.root, label: "***" } }),
      ),
    );
    renderCascade();
    const input = await screen.findByLabelText("Type *** to confirm");
    // The dialog opens in an effect after its content is drawn.
    const confirm = await screen.findByRole("button", {
      name: "Delete permanently",
    });
    expect(confirm).toBeDisabled();
    for (const other of [" ", "**", "---", "a"]) {
      await user.type(input, other);
      expect(confirm).toBeDisabled();
      await user.clear(input);
    }
    await user.type(input, " *** ");
    expect(confirm).toBeEnabled();
  });

  it("offers a refreshed preview after a stale token", async () => {
    const user = userEvent.setup();
    let previews = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith("/delete-preview")) {
        previews += 1;
        return Promise.resolve(json(cascadePreview()));
      }
      return Promise.resolve(
        json({ detail: { code: "delete_preview_stale", message: "x" } }, 409),
      );
    });
    renderCascade();
    await user.type(
      await screen.findByLabelText("Type SL-042 to confirm"),
      "SL-042",
    );
    await user.click(
      screen.getByRole("button", { name: "Delete permanently" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /changed since this preview/,
    );
    await user.click(screen.getByRole("button", { name: "Refresh preview" }));
    expect(await screen.findByLabelText("Type SL-042 to confirm")).toHaveValue(
      "",
    );
    expect(previews).toBe(2);
  });

  it("blocks over the cap and falls back to the one-step delete without dependents", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json(
        cascadePreview({
          exceeds_cap: true,
          totals: {
            ...cascadePreview().totals,
            primary_records_deleted: 140,
          },
        }),
      ),
    );
    renderCascade();
    // The preview mounts a new dialog, whose text exists a moment before it opens.
    const capMessage = await screen.findByText(
      /This would delete 140 items; at most 100/,
    );
    await waitFor(() => {
      expect(capMessage).toBeVisible();
    });
    expect(
      screen.getByRole("button", { name: "Delete permanently" }),
    ).toBeDisabled();
    expect(screen.queryByLabelText("Type SL-042 to confirm")).toBeNull();
    cleanup();

    const user = userEvent.setup();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json(
        cascadePreview({
          detached: [],
          totals: {
            ...cascadePreview().totals,
            detached: 0,
            by_kind: { seed_lots: 1, identifications: 1 },
          },
        }),
      ),
    );
    const onDelete = vi.fn().mockResolvedValue(undefined);
    renderCascade(vi.fn(), onDelete);
    const oneStepMessage = await screen.findByText(
      /Deletion only succeeds when nothing depends/,
    );
    await waitFor(() => {
      expect(oneStepMessage).toBeVisible();
    });
    await user.click(
      screen.getByRole("button", { name: "Delete permanently" }),
    );
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
