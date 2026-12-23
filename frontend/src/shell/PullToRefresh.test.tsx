import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PullToRefresh } from "./PullToRefresh";

const onRefresh = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  onRefresh.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function show(content = <p>Records</p>) {
  render(
    <>
      <main id="main-content">{content}</main>
      <PullToRefresh onRefresh={onRefresh} />
    </>,
  );
}
const at = (clientX: number, clientY: number) => ({
  touches: [{ clientX, clientY }],
});
function pull(element: Element, down: number, across = 0) {
  fireEvent.touchStart(element, at(0, 0));
  fireEvent.touchMove(element, at(across, down / 2));
  fireEvent.touchMove(element, at(across, down));
  fireEvent.touchEnd(element, { touches: [] });
}

describe("MOBILE-NATIVE-001 pull to refresh", () => {
  it("refreshes after a long enough pull and says it is working", () => {
    show();
    pull(screen.getByText("Records"), 60);
    expect(onRefresh).not.toHaveBeenCalled();
    pull(screen.getByText("Records"), 160);
    expect(onRefresh).toHaveBeenCalledOnce();
    expect(screen.getByRole("status")).toHaveTextContent("Refreshing");
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("ignores sideways movement and a page that is not at its top", () => {
    show();
    pull(screen.getByText("Records"), 160, 200);
    vi.spyOn(window, "scrollY", "get").mockReturnValue(50);
    fireEvent.scroll(window);
    pull(screen.getByText("Records"), 160);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("never throws away a form that is being filled in", () => {
    show(
      <form>
        <p>Records</p>
      </form>,
    );
    pull(screen.getByText("Records"), 160);
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
