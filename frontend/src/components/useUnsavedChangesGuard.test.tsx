import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { answerDiscard, clickOutside } from "../test/discard";
import { browserBack } from "../test/history";
import { useEditRoute } from "./useEditRoute";
import { TaskDialog } from "./TaskDialog";
import {
  useFormDismissal,
  useUnsavedChangesGuard,
} from "./useUnsavedChangesGuard";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "#/");
});

function GuardHarness({ onProceed }: { onProceed: () => void }) {
  const [dirty, setDirty] = useState(false);
  const guard = useUnsavedChangesGuard();
  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setDirty(true);
        }}
      >
        Mark dirty
      </button>
      <button
        type="button"
        onClick={() => {
          guard.confirm(dirty, onProceed);
        }}
      >
        Leave
      </button>
      {guard.dialog}
    </div>
  );
}

test("proceeds immediately when clean without opening ConfirmDialog", async () => {
  const onProceed = vi.fn();
  const user = userEvent.setup();
  render(<GuardHarness onProceed={onProceed} />);
  await user.click(screen.getByRole("button", { name: "Leave" }));
  expect(onProceed).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("opens a danger ConfirmDialog when dirty, cancelling keeps state and confirming proceeds", async () => {
  const onProceed = vi.fn();
  const user = userEvent.setup();
  render(<GuardHarness onProceed={onProceed} />);
  await user.click(screen.getByRole("button", { name: "Mark dirty" }));
  await user.click(screen.getByRole("button", { name: "Leave" }));

  const dialog = screen.getByRole("dialog", {
    name: "Discard unsaved changes?",
  });
  expect(dialog).toBeVisible();
  expect(onProceed).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Continue editing" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(onProceed).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Leave" }));
  const discardButton = screen.getByRole("button", { name: "Discard changes" });
  expect(discardButton).toHaveClass("button--danger");
  await user.click(discardButton);

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(onProceed).toHaveBeenCalledOnce();
});

function EditRouteHarness() {
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const guard = useUnsavedChangesGuard();
  const editRoute = useEditRoute({
    isDirty: () => dirty,
    requestDiscard: (proceed) => {
      guard.confirm(true, proceed);
    },
    onDismiss: () => {
      setEditing(false);
      setDirty(false);
    },
    routeIsEdit: editing,
    detailHash: "#/records/1",
  });

  return (
    <div>
      <h1>Record detail</h1>
      <button
        type="button"
        onClick={() => {
          setEditing(true);
          editRoute.open("#/records/1/edit");
        }}
      >
        Edit
      </button>
      {editing && (
        <div role="dialog" aria-label="Edit record">
          <button
            type="button"
            onClick={() => {
              setDirty(true);
            }}
          >
            Make edit
          </button>
          <button
            type="button"
            onClick={() => {
              editRoute.close();
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {guard.dialog}
    </div>
  );
}

test("useEditRoute intercepts browser Back when dirty and opens ConfirmDialog", async () => {
  window.history.replaceState(null, "", "#/records/1");
  const user = userEvent.setup();
  render(<EditRouteHarness />);

  await user.click(screen.getByRole("button", { name: "Edit" }));
  expect(window.location.hash).toBe("#/records/1/edit");
  expect(screen.getByRole("dialog", { name: "Edit record" })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Make edit" }));
  await browserBack();

  expect(
    await screen.findByRole("dialog", { name: "Discard unsaved changes?" }),
  ).toBeVisible();
  expect(window.location.hash).toBe("#/records/1/edit");

  await user.click(screen.getByRole("button", { name: "Continue editing" }));
  expect(screen.getByRole("dialog", { name: "Edit record" })).toBeVisible();
  expect(window.location.hash).toBe("#/records/1/edit");

  await browserBack();
  await user.click(
    await screen.findByRole("button", { name: "Discard changes" }),
  );
  expect(
    screen.queryByRole("dialog", { name: "Edit record" }),
  ).not.toBeInTheDocument();
  expect(window.location.hash).toBe("#/records/1");
});

function FormHarness({
  open = true,
  busy = false,
  onClose,
}: {
  open?: boolean;
  busy?: boolean;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const { dismiss, discardDialog } = useFormDismissal({
    open,
    busy,
    isDirty: () => name !== "",
    onClose,
  });
  return (
    <>
      {open && (
        <TaskDialog title="Form" dismissOnBackdrop onClose={dismiss}>
          <input
            aria-label="Name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </TaskDialog>
      )}
      {discardDialog}
    </>
  );
}

test("a form dialog closes clean, asks when changed and stays while it saves", async () => {
  const onClose = vi.fn();
  const user = userEvent.setup();
  const view = render(<FormHarness onClose={onClose} />);
  const form = screen.getByRole("dialog", { name: "Form" });
  clickOutside(form);
  expect(onClose).toHaveBeenCalledOnce();
  await user.type(screen.getByLabelText("Name"), "Basil");
  view.rerender(<FormHarness busy onClose={onClose} />);
  clickOutside(form);
  expect(screen.getAllByRole("dialog")).toEqual([form]);
  view.rerender(<FormHarness onClose={onClose} />);
  await user.keyboard("{Escape}");
  await answerDiscard(user, "discard");
  expect(onClose).toHaveBeenCalledTimes(2);
});

test("the question goes away with a form that something else closed", async () => {
  const onClose = vi.fn();
  const user = userEvent.setup();
  const view = render(<FormHarness onClose={onClose} />);
  await user.type(screen.getByLabelText("Name"), "Basil");
  clickOutside(screen.getByRole("dialog"));
  expect(screen.getAllByRole("dialog")).toHaveLength(2);
  view.rerender(<FormHarness open={false} onClose={onClose} />);
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<FormHarness onClose={onClose} />);
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(onClose).not.toHaveBeenCalled();
});

test("a text selection dragged out of a field does not close the form", () => {
  const onClose = vi.fn();
  render(<FormHarness onClose={onClose} />);
  const form = screen.getByRole("dialog");
  fireEvent.pointerDown(screen.getByLabelText("Name"));
  clickOutside(form);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.pointerDown(form, { clientX: -10, clientY: -10 });
  clickOutside(form);
  expect(onClose).toHaveBeenCalledOnce();
});
