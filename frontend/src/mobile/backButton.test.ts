import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { registerControlLayer } from "../components/controlLayers";
import {
  EXIT_WINDOW_MS,
  handleBack,
  installBackButton,
  ROOT_HASH,
} from "./backButton";

const exitApp = vi.fn();
const press = (canGoBack: boolean, lastRootBack = -Infinity, now = 10_000) =>
  handleBack({ canGoBack, lastRootBack, now, exitApp });

beforeEach(() => {
  window.history.replaceState(null, "", "#/plants");
});
afterEach(() => {
  document.body.innerHTML = "";
  exitApp.mockReset();
  vi.restoreAllMocks();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
});

test("Back closes an open menu or popover before anything else", () => {
  const element = document.createElement("div");
  document.body.append(element);
  const dismiss = vi.fn();
  const unregister = registerControlLayer({ element, priority: 2, dismiss });
  const back = vi.spyOn(window.history, "back");
  expect(press(true)).toBe("dismissed");
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(back).not.toHaveBeenCalled();
  unregister();
});

test("Back cancels the topmost open sheet or dialog through its own cancel path", () => {
  const lower = document.createElement("dialog");
  const upper = document.createElement("dialog");
  lower.setAttribute("open", "");
  upper.setAttribute("open", "");
  document.body.append(lower, upper);
  const cancelled = vi.fn();
  const lowerCancelled = vi.fn();
  upper.addEventListener("cancel", cancelled);
  lower.addEventListener("cancel", lowerCancelled);
  expect(press(true)).toBe("dismissed");
  expect(cancelled).toHaveBeenCalledTimes(1);
  expect(lowerCancelled).not.toHaveBeenCalled();
});

test("Back closes a non-modal overlay that listens for Escape", () => {
  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape") event.preventDefault();
  };
  document.addEventListener("keydown", escape);
  expect(press(true)).toBe("dismissed");
  document.removeEventListener("keydown", escape);
});

test("with nothing open, Back goes back in history, or to Today after a deep link", () => {
  const back = vi
    .spyOn(window.history, "back")
    .mockImplementation(() => undefined);
  expect(press(true)).toBe("back");
  expect(back).toHaveBeenCalledTimes(1);
  expect(press(false)).toBe("home");
  expect(window.location.hash).toBe(ROOT_HASH);
});

test("on Today the first Back asks to confirm and a second one within the window exits", () => {
  window.history.replaceState(null, "", ROOT_HASH);
  expect(press(true, -Infinity, 10_000)).toBe("exit-hint");
  expect(exitApp).not.toHaveBeenCalled();
  expect(press(true, 10_000, 10_000 + EXIT_WINDOW_MS + 1)).toBe("exit-hint");
  expect(press(true, 10_000, 10_000 + EXIT_WINDOW_MS - 1)).toBe("exit");
  expect(exitApp).toHaveBeenCalledTimes(1);
});

test("the Android listener shows the hint, then exits on a quick second press", async () => {
  let listener: ((event: { canGoBack: boolean }) => void) | undefined;
  const remove = vi.fn(() => Promise.resolve());
  const exit = vi.fn(() => Promise.resolve());
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    Plugins: {
      App: {
        addListener: (
          _name: string,
          callback: (event: { canGoBack: boolean }) => void,
        ) => {
          listener = callback;
          return Promise.resolve({ remove });
        },
        exitApp: exit,
      },
    },
  };
  window.history.replaceState(null, "", ROOT_HASH);
  const onHint = vi.fn();
  const uninstall = installBackButton(onHint);
  listener?.({ canGoBack: false });
  expect(onHint).toHaveBeenCalledTimes(1);
  listener?.({ canGoBack: false });
  expect(exit).toHaveBeenCalledTimes(1);
  await Promise.resolve();
  uninstall();
  await vi.waitFor(() => {
    expect(remove).toHaveBeenCalled();
  });
});

test("the web and PWA keep the browser's own Back", () => {
  expect(installBackButton(vi.fn())).toBeTypeOf("function");
});

test("Back on a fullscreen map leaves fullscreen and does not also navigate", async () => {
  const { renderHook, act } = await import("@testing-library/react");
  const { useFullscreen } = await import("../components/useFullscreen");
  const frame = document.createElement("div");
  document.body.append(frame);
  const { result } = renderHook(() => useFullscreen());
  act(() => {
    result.current.setFrame(frame);
    result.current.toggle();
  });
  expect(result.current.active).toBe(true);
  const back = vi
    .spyOn(window.history, "back")
    .mockImplementation(() => undefined);
  let outcome: string | undefined;
  act(() => {
    outcome = press(true);
  });
  expect(outcome).toBe("dismissed");
  expect(result.current.active).toBe(false);
  expect(back).not.toHaveBeenCalled();
});
