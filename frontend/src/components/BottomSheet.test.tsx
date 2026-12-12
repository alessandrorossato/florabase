import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

import { BottomSheet, SWIPE_CLOSE_DISTANCE } from "./BottomSheet";

afterEach(cleanup);

function renderSheet(onClose = vi.fn()) {
  render(
    <BottomSheet
      title="Filter & sort"
      onClose={onClose}
      footer={<button type="button">Done</button>}
    >
      <p>Body</p>
    </BottomSheet>,
  );
  return onClose;
}

test("a sheet is a labelled dialog with an h2 title, a body and a sticky footer", () => {
  renderSheet();
  const sheet = screen.getByRole("dialog", { name: "Filter & sort" });
  expect(sheet).toHaveClass("task-dialog", "bottom-sheet");
  expect(
    screen.getByRole("heading", { level: 2, name: "Filter & sort" }),
  ).toBeInTheDocument();
  expect(sheet.querySelector(".bottom-sheet__body")).toHaveTextContent("Body");
  expect(sheet.querySelector(".bottom-sheet__footer")).toContainElement(
    screen.getByRole("button", { name: "Done" }),
  );
});

test("Close and Escape are the accessible alternatives to swiping down", async () => {
  const user = userEvent.setup();
  const onClose = renderSheet();
  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(onClose).toHaveBeenCalledTimes(1);
  await user.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledTimes(2);
});

test("a long downward drag on the handle closes; a short one springs back", () => {
  const onClose = renderSheet();
  const handle = screen.getByTestId("bottom-sheet-handle");
  const sheet = screen.getByRole("dialog");
  fireEvent.pointerDown(handle, { button: 0, clientY: 100, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientY: 140, pointerId: 1 });
  expect(sheet.style.transform).toBe("translateY(40px)");
  fireEvent.pointerUp(handle, { clientY: 140, pointerId: 1 });
  expect(sheet.style.transform).toBe("");
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.pointerDown(handle, { button: 0, clientY: 100, pointerId: 1 });
  fireEvent.pointerUp(handle, {
    clientY: 100 + SWIPE_CLOSE_DISTANCE,
    pointerId: 1,
  });
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("dragging upward never moves the sheet above its resting place", () => {
  renderSheet();
  const handle = screen.getByTestId("bottom-sheet-handle");
  fireEvent.pointerDown(handle, { button: 0, clientY: 200, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientY: 120, pointerId: 1 });
  expect(screen.getByRole("dialog").style.transform).toBe("translateY(0px)");
});
