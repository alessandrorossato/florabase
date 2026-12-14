import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "vitest";

import { dismissTopLayer } from "./controlLayers";
import { Popover } from "./Popover";

afterEach(() => {
  cleanup();
});

describe("Popover", () => {
  test("opens on trigger click and closes on outside tap, Escape, phone Back, and route change with focus return", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <Popover label="Options">
          {({ close }) => (
            <div>
              <button
                type="button"
                onClick={() => {
                  close(true);
                }}
              >
                Apply choice
              </button>
              <p>Popover body</p>
            </div>
          )}
        </Popover>
        <button type="button">Outside target</button>
      </div>,
    );

    const trigger = screen.getByRole("button", { name: "Options" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Popover body")).not.toBeInTheDocument();

    // Open
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Popover body")).toBeVisible();

    // Outside mouse tap closes and restores focus to trigger
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Outside target" }),
      { pointerType: "mouse" },
    );
    expect(screen.queryByText("Popover body")).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveFocus();

    // Open again -> outside touch tap closes without throwing
    await user.click(trigger);
    expect(screen.getByText("Popover body")).toBeVisible();
    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Outside target" }),
      { pointerType: "touch" },
    );
    expect(screen.queryByText("Popover body")).not.toBeInTheDocument();

    // Open again -> Escape closes and restores focus to trigger
    await user.click(trigger);
    const apply = screen.getByRole("button", { name: "Apply choice" });
    apply.focus();
    expect(apply).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByText("Popover body")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    // Open again -> Android Back (dismissTopLayer) closes and restores focus
    await user.click(trigger);
    expect(screen.getByText("Popover body")).toBeVisible();
    let handled = false;
    act(() => {
      handled = dismissTopLayer();
    });
    expect(handled).toBe(true);
    expect(screen.queryByText("Popover body")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    // Open again -> render-prop close(true) closes and restores focus
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "Apply choice" }));
    expect(screen.queryByText("Popover body")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    // Open again -> route change closes
    await user.click(trigger);
    expect(screen.getByText("Popover body")).toBeVisible();
    act(() => {
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(screen.queryByText("Popover body")).not.toBeInTheDocument();
  });

  test("closeOnAction closes when an inner button is clicked and returns focus", async () => {
    const user = userEvent.setup();
    render(
      <Popover label="Quick actions" closeOnAction>
        <button type="button">Do thing</button>
      </Popover>,
    );

    const trigger = screen.getByRole("button", { name: "Quick actions" });
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "Do thing" }));
    expect(
      screen.queryByRole("button", { name: "Do thing" }),
    ).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
