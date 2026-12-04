import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, isDemoReadOnlyError } from "../auth/api";
import { locationDeleteBlockers } from "../locations/api";
import { ConfirmDialog } from "./ConfirmDialog";
import { extractApiConflictDetail } from "./deleteRefusal";

afterEach(() => {
  cleanup();
});

describe("ConfirmDialog and deletion refusal helpers", () => {
  it("places Cancel (secondary) left and confirm (danger) right, and ignores backdrop clicks", () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(
      <ConfirmDialog
        title="Delete record"
        description="This cannot be undone."
        confirmLabel="Delete permanently"
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    );

    const dialog = screen.getByRole("dialog", { name: "Delete record" });
    const buttons = screen.getAllByRole("button");
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveTextContent("Cancel");
    expect(buttons[0]).toHaveClass("button--secondary");
    expect(buttons[1]).toHaveTextContent("Delete permanently");
    expect(buttons[1]).toHaveClass("button--danger");

    // Backdrop click must not close a destructive confirmation.
    fireEvent.click(dialog, { clientX: -10, clientY: -10 });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(buttons[1]);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(buttons[0]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders refusal alert with blocker links and closes when a blocker link is followed", () => {
    const onClose = vi.fn();

    render(
      <ConfirmDialog
        title="Delete location"
        description="Delete Bench 1?"
        confirmLabel="Delete location"
        error="This Location is retained by collection or Event history and cannot be deleted."
        blockers={[
          { label: "2 plants and plant groups", href: "#/plants" },
          { label: "1 journal event", href: "#/history" },
        ]}
        onConfirm={vi.fn()}
        onClose={onClose}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "This Location is retained by collection or Event history and cannot be deleted.",
    );
    const link = screen.getByRole("link", {
      name: "2 plants and plant groups",
    });
    expect(link).toHaveAttribute("href", "#/plants");
    fireEvent.click(link);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("locks buttons and Escape while pending", () => {
    const onClose = vi.fn();
    render(
      <ConfirmDialog
        title="Delete order"
        description="Remove order?"
        confirmLabel="Confirm delete"
        pendingLabel="Deleting…"
        pending
        onConfirm={vi.fn()}
        onClose={onClose}
      />,
    );

    const cancel = screen.getByRole("button", { name: "Cancel" });
    const confirm = screen.getByRole("button", { name: "Deleting…" });
    expect(cancel).toBeDisabled();
    expect(confirm).toBeDisabled();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("extracts 409 conflict details and location blocker links", () => {
    const conflict = new ApiError(409, null, {
      detail: {
        code: "location_in_use",
        message: "Location in use",
        blockers: [
          { category: "plants", count: 2 },
          { category: "scheduled_activities", count: 1 },
        ],
      },
    });
    const extracted = extractApiConflictDetail(conflict);
    expect(extracted?.code).toBe("location_in_use");
    expect(extracted?.message).toBe("Location in use");
    expect(locationDeleteBlockers(conflict)).toEqual([
      { label: "2 plants and plant groups", href: "#/plants" },
      { label: "1 scheduled activity", href: "#/schedule" },
    ]);
  });

  it("identifies 403 demo_read_only errors without matching ordinary 403s", () => {
    const demoErr = new ApiError(403, null, {
      detail: {
        code: "demo_read_only",
        message: "Demo mode is read-only.",
      },
    });
    const ordinary403 = new ApiError(403, null, {
      detail: { code: "forbidden", message: "Forbidden" },
    });
    expect(isDemoReadOnlyError(demoErr)).toBe(true);
    expect(isDemoReadOnlyError(ordinary403)).toBe(false);
    expect(isDemoReadOnlyError(new Error("boom"))).toBe(false);
  });
});
