import { fireEvent, screen, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

/** Answer the house unsaved-changes ConfirmDialog that replaced native confirm(). */
export async function answerDiscard(
  user: ReturnType<typeof userEvent.setup>,
  choice: "keep" | "discard",
  name: string | RegExp = /^Discard unsaved/,
) {
  const dialog = await screen.findByRole("dialog", { name });
  await user.click(
    within(dialog).getByRole("button", {
      name: choice === "keep" ? "Continue editing" : "Discard changes",
    }),
  );
}

/** A click on the backdrop: jsdom gives every dialog an empty box at the origin. */
export function clickOutside(dialog: HTMLElement) {
  fireEvent.click(dialog, { clientX: -10, clientY: -10 });
}
