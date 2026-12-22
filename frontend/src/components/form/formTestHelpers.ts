import { expect } from "vitest";
import { screen, waitFor } from "@testing-library/react";

/** The shared contract of every migrated form after an invalid submit. */
export async function expectInvalidField(
  control: HTMLElement,
  message: string | RegExp,
  { focused = true }: { focused?: boolean } = {},
): Promise<void> {
  await waitFor(() => {
    expect(control).toHaveAttribute("aria-invalid", "true");
  });
  // Exactly one element shows the message: getByText throws on a second one.
  const shown = screen.getByText(message);
  const errorId = shown.closest(".field-error")?.id;
  expect(errorId).toBeTruthy();
  expect(control.getAttribute("aria-describedby")?.split(" ")).toContain(
    errorId,
  );
  if (focused)
    await waitFor(() => {
      expect(control).toHaveFocus();
    });
}
