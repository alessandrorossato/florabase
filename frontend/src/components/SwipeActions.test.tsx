import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SwipeActions } from "./SwipeActions";

let phone = true;
beforeEach(() => {
  phone = true;
  onOpen.mockClear();
  onMove.mockClear();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduced-motion") ? false : phone,
  }));
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(160);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const onOpen = vi.fn();
const onMove = vi.fn();
function List() {
  return (
    <ul>
      {["Aloe", "Agave"].map((name) => (
        <li key={name} data-testid={name}>
          <button type="button" onClick={onOpen}>
            Open {name}
          </button>
          <SwipeActions
            label={name}
            actions={[{ label: "Move", icon: "pin", onSelect: onMove }]}
          />
        </li>
      ))}
    </ul>
  );
}
const at = (clientX: number, clientY = 0) => ({
  touches: [{ clientX, clientY }],
});
function swipe(element: HTMLElement, ...points: [number, number?][]) {
  const [first, ...rest] = points;
  fireEvent.touchStart(element, at(...first));
  for (const point of rest) fireEvent.touchMove(element, at(...point));
  fireEvent.touchEnd(element, { touches: [] });
}
const panel = (name: string) =>
  screen.queryByRole("group", { name: `Quick actions for ${name}` });

describe("MOBILE-NATIVE-001 swipe actions", () => {
  it("draws nothing until a swipe, then runs the action and closes", () => {
    render(<List />);
    expect(screen.queryByRole("button", { name: "Move" })).toBeNull();
    const row = screen.getByTestId("Aloe");
    swipe(row, [300], [280], [180]);
    expect(row.style.transform).toBe("translateX(-160px)");
    expect(row.parentElement?.style.getPropertyValue("overflow-x")).toBe(
      "clip",
    );
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(onMove).toHaveBeenCalledOnce();
    expect(panel("Aloe")).toBeNull();
    expect(row.style.transform).toBe("");
  });

  it("leaves scrolling, short swipes and wide screens alone", () => {
    render(<List />);
    const row = screen.getByTestId("Aloe");
    swipe(row, [300, 0], [290, 60], [150, 80]);
    expect(panel("Aloe")).toBeNull();
    swipe(row, [300], [280], [260]);
    expect(panel("Aloe")).toBeNull();
    phone = false;
    swipe(row, [300], [280], [150]);
    expect(panel("Aloe")).toBeNull();
  });

  it("does not open the record with the click that ends a swipe", () => {
    vi.useFakeTimers();
    render(<List />);
    const row = screen.getByTestId("Aloe");
    const link = screen.getByRole("button", { name: "Open Aloe" });
    swipe(row, [300], [280], [180]);
    fireEvent.click(link);
    expect(onOpen).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(60);
    });
    fireEvent.click(link);
    expect(onOpen).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("keeps one row open and closes it on Escape or a touch elsewhere", () => {
    render(<List />);
    swipe(screen.getByTestId("Aloe"), [300], [280], [180]);
    swipe(screen.getByTestId("Agave"), [300], [280], [180]);
    expect(panel("Aloe")).toBeNull();
    expect(panel("Agave")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(panel("Agave")).toBeNull();
    swipe(screen.getByTestId("Aloe"), [300], [280], [180]);
    fireEvent.pointerDown(document.body);
    expect(panel("Aloe")).toBeNull();
  });
});
