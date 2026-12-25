import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  clearWhatsNewBlockers,
  isWhatsNewDeferred,
} from "../../whats-new/deferral";
import { GuidedTour } from "./GuidedTour";
import { chooseCardPlacement } from "./highlight";
import type { TourNavigate, TourStep } from "./types";

const SAMPLE_STEPS: readonly TourStep[] = [
  {
    id: "one",
    href: "#/dashboard",
    workspaceLabel: "Today",
    title: "First step",
    body: "First body.",
    hint: "First hint.",
  },
  {
    id: "two",
    href: "#/collection",
    workspaceLabel: "Collection",
    title: "Second step",
    body: "Second body.",
    target: "record-button",
  },
  {
    id: "three",
    href: "#/dashboard",
    workspaceLabel: "Today",
    title: "Final step",
    body: "Final body.",
    actions: [
      {
        kind: "navigate",
        label: "Open species",
        href: "#/record?flow=add-species",
        variant: "primary",
      },
      {
        kind: "close",
        label: "Done",
        variant: "secondary",
      },
    ],
  },
];

function allowNavigate(): {
  fn: ReturnType<typeof vi.fn<TourNavigate>>;
} {
  const fn = vi.fn<TourNavigate>((_href, onProceed) => {
    onProceed?.();
  });
  return { fn };
}

function mockRect(
  element: HTMLElement,
  rect: { top: number; left: number; width: number; height: number },
): void {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    x: rect.left,
    y: rect.top,
    toJSON: () => ({}),
  });
}

describe("GuidedTour", () => {
  afterEach(() => {
    cleanup();
    clearWhatsNewBlockers();
    vi.restoreAllMocks();
  });

  it("navigates steps with Next, Back, dots, focuses the step title, and supports final actions", () => {
    const { fn: onNavigate } = allowNavigate();
    const onClose = vi.fn();
    const onComplete = vi.fn();

    render(
      <GuidedTour
        steps={SAMPLE_STEPS}
        onNavigate={onNavigate}
        onClose={onClose}
        onComplete={onComplete}
      />,
    );

    expect(
      screen.getByRole("region", { name: "Interactive guided tour" }),
    ).toBeInTheDocument();
    expect(isWhatsNewDeferred()).toBe(true);

    const heading1 = screen.getByRole("heading", { name: "First step" });
    expect(heading1).toHaveFocus();
    expect(onNavigate).toHaveBeenCalledWith(
      "#/dashboard",
      expect.any(Function),
    );

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    const heading2 = screen.getByRole("heading", { name: "Second step" });
    expect(heading2).toHaveFocus();
    expect(onNavigate).toHaveBeenLastCalledWith(
      "#/collection",
      expect.any(Function),
    );

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("heading", { name: "First step" })).toHaveFocus();

    fireEvent.click(
      screen.getByRole("button", { name: "Go to step 3: Final step" }),
    );
    expect(screen.getByRole("heading", { name: "Final step" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Open species" }));
    expect(onNavigate).toHaveBeenLastCalledWith(
      "#/record?flow=add-species",
      expect.any(Function),
    );
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes on Skip and claims the Escape key event", () => {
    const { fn: onNavigate } = allowNavigate();
    const onClose = vi.fn();

    render(
      <GuidedTour
        steps={SAMPLE_STEPS}
        onNavigate={onNavigate}
        onClose={onClose}
      />,
    );

    const escapeEvent = new KeyboardEvent("keydown", {
      key: "Escape",
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(escapeEvent);
    });
    expect(escapeEvent.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Skip tour" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("leaves Escape to a dialog open over the tour", () => {
    const { fn: onNavigate } = allowNavigate();
    const onClose = vi.fn();
    render(
      <GuidedTour
        steps={SAMPLE_STEPS}
        onNavigate={onNavigate}
        onClose={onClose}
      />,
    );
    const dialog = document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    // The dialog closes on its own Escape before the tour hears the event.
    dialog.addEventListener("keydown", () => {
      dialog.remove();
    });
    document.body.append(dialog);

    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays usable while the page under it is inert, and replaces Skip on the last step", () => {
    const { fn: onNavigate } = allowNavigate();
    render(
      <main inert>
        <GuidedTour
          steps={SAMPLE_STEPS}
          onNavigate={onNavigate}
          onClose={vi.fn()}
        />
      </main>,
    );
    const card = screen.getByRole("region", {
      name: "Interactive guided tour",
    });
    expect(card.closest("[inert]")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Skip tour" }),
    ).not.toBeInTheDocument();
  });

  it("chooses the visible target among several elements with the same data-tour-target", () => {
    const { fn: onNavigate } = allowNavigate();

    render(
      <div>
        <button
          type="button"
          data-tour-target="record-button"
          style={{ display: "none" }}
        >
          Hidden Record
        </button>
        <button type="button" data-tour-target="record-button">
          Visible Record
        </button>
        <GuidedTour
          steps={[SAMPLE_STEPS[1]]}
          onNavigate={onNavigate}
          onClose={vi.fn()}
        />
      </div>,
    );

    const hiddenBtn = screen.getByText("Hidden Record");
    const visibleBtn = screen.getByText("Visible Record");
    mockRect(hiddenBtn, { top: 0, left: 0, width: 0, height: 0 });
    mockRect(visibleBtn, { top: 120, left: 40, width: 100, height: 44 });

    act(() => {
      window.dispatchEvent(new Event("resize"));
    });

    return waitFor(() => {
      const ring = screen.getByTestId("tour-highlight");
      expect(ring).toHaveAttribute("aria-hidden", "true");
      expect(ring).toHaveStyle({
        top: "116px",
        left: "36px",
        width: "108px",
        height: "52px",
      });
    });
  });

  it("renders without a ring and without errors when the target element is missing", () => {
    const { fn: onNavigate } = allowNavigate();

    render(
      <GuidedTour
        steps={[SAMPLE_STEPS[1]]}
        onNavigate={onNavigate}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Second step" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("tour-highlight")).not.toBeInTheDocument();
  });

  it("keeps the current step when unsaved-form navigation is refused", () => {
    let allowMove = true;
    const onNavigate = vi.fn<TourNavigate>((_href, onProceed) => {
      if (allowMove) onProceed?.();
    });

    render(
      <GuidedTour
        steps={SAMPLE_STEPS}
        onNavigate={onNavigate}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "First step" }),
    ).toBeInTheDocument();

    allowMove = false;
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(
      screen.getByRole("heading", { name: "First step" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Second step" }),
    ).not.toBeInTheDocument();

    allowMove = true;
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(
      screen.getByRole("heading", { name: "Second step" }),
    ).toBeInTheDocument();
  });

  it("avoids covering highlighted targets at desktop and 360 px widths", () => {
    // Desktop: target in bottom-right forces card to top-right.
    expect(
      chooseCardPlacement(
        { top: 700, left: 1100, width: 200, height: 60 },
        { width: 416, height: 240 },
        1440,
        900,
      ),
    ).toBe("top-right");

    // Desktop: target in left rail leaves default bottom-right untouched.
    expect(
      chooseCardPlacement(
        { top: 100, left: 12, width: 64, height: 44 },
        { width: 416, height: 240 },
        1440,
        900,
      ),
    ).toBe("bottom-right");

    // 360 px phone: target in bottom bar keeps card above it at bottom.
    expect(
      chooseCardPlacement(
        { top: 744, left: 140, width: 80, height: 48 },
        { width: 336, height: 220 },
        360,
        800,
      ),
    ).toBe("bottom");

    // 360 px phone: target in lower-middle moves card to top.
    expect(
      chooseCardPlacement(
        { top: 560, left: 24, width: 300, height: 80 },
        { width: 336, height: 220 },
        360,
        800,
      ),
    ).toBe("top");
  });
});
