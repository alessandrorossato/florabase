import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useDismissable } from "./useDismissable";

afterEach(() => {
  cleanup();
});

function DismissableHarness({
  dismissOnRouteChange = true,
}: {
  dismissOnRouteChange?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useDismissable({
    open,
    containerRef: panelRef,
    triggerRef,
    onClose: () => {
      setOpen(false);
    },
    dismissOnRouteChange,
  });

  return (
    <div>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        Toggle menu
      </button>
      {open && (
        <div ref={panelRef} role="menu">
          <button type="button">Menu item</button>
        </div>
      )}
      <div data-testid="outside">Outside surface</div>
    </div>
  );
}

describe("useDismissable", () => {
  it("closes on outside mouse pointerdown and restores focus to trigger", () => {
    render(<DismissableHarness />);
    const trigger = screen.getByRole("button", { name: "Toggle menu" });
    fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeVisible();

    // Clicking inside does not dismiss
    fireEvent.pointerDown(screen.getByRole("button", { name: "Menu item" }), {
      pointerType: "mouse",
    });
    expect(screen.getByRole("menu")).toBeVisible();

    // Outside mouse pointerdown dismisses and returns focus
    fireEvent.pointerDown(screen.getByTestId("outside"), {
      pointerType: "mouse",
    });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("closes on outside touch pointerdown without restoring focus to trigger", () => {
    render(<DismissableHarness />);
    const trigger = screen.getByRole("button", { name: "Toggle menu" });
    fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeVisible();
    const item = screen.getByRole("button", { name: "Menu item" });
    item.focus();
    expect(item).toHaveFocus();

    fireEvent.pointerDown(screen.getByTestId("outside"), {
      pointerType: "touch",
    });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).not.toHaveFocus();
  });

  it("closes on Escape via controlLayers and restores focus to trigger", () => {
    render(<DismissableHarness />);
    const trigger = screen.getByRole("button", { name: "Toggle menu" });
    fireEvent.click(trigger);
    const item = screen.getByRole("button", { name: "Menu item" });
    item.focus();
    expect(item).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("closes on hashchange and popstate route changes", () => {
    render(<DismissableHarness />);
    const trigger = screen.getByRole("button", { name: "Toggle menu" });

    fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeVisible();
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeVisible();
    fireEvent(window, new PopStateEvent("popstate"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
