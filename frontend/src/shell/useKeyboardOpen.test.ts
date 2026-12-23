import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { useKeyboardOpen } from "./useKeyboardOpen";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

test("the keyboard is open while a text field has focus and the page is much lower", () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, scale: 1 });
  vi.stubGlobal("visualViewport", viewport);
  document.body.innerHTML = "<input type='text' /><input type='checkbox' />";
  const [text, checkbox] = document.querySelectorAll("input");
  const { result } = renderHook(() => useKeyboardOpen());
  const resize = (height: number, scale = 1) => {
    act(() => {
      Object.assign(viewport, { height, scale });
      viewport.dispatchEvent(new Event("resize"));
    });
  };
  act(() => {
    text.focus();
  });
  expect(result.current).toBe(false);
  resize(450);
  expect(result.current).toBe(true);
  // Android's Back closes the keyboard and leaves the focus where it was.
  resize(800);
  expect(result.current).toBe(false);
  // Browser bars, pinch zoom, and a low page without a text field are not a keyboard.
  resize(740);
  expect(result.current).toBe(false);
  resize(400, 2);
  expect(result.current).toBe(false);
  act(() => {
    checkbox.focus();
  });
  resize(450);
  expect(result.current).toBe(false);
});
