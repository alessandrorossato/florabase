import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../auth/api";
import { AuthContext, type AuthContextValue } from "../auth/context";
import { acquireTestAuth } from "../test/auth";
import { LotPage } from "../ui-pages/Cuttings/CuttingDetails";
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
