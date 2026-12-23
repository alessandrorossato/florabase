import { afterEach, expect, test, vi } from "vitest";

import { barColour, syncSystemBars } from "./systemBars";

afterEach(() => {
  document.head.querySelector('meta[name="theme-color"]')?.remove();
  document.body.innerHTML = "";
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
});

test("a computed colour becomes a hex value and an icon polarity", () => {
  expect(barColour("rgb(18, 25, 21)")).toEqual({
    hex: "#121915",
    darkBackground: true,
  });
  expect(barColour("rgba(242, 241, 236, 1)")).toEqual({
    hex: "#f2f1ec",
    darkBackground: false,
  });
  expect(barColour("transparent")).toBeNull();
});

function header(color: string) {
  const element = document.createElement("div");
  element.style.backgroundColor = color;
  document.body.append(element);
  const meta = document.createElement("meta");
  meta.name = "theme-color";
  meta.content = "#153a2c";
  document.head.append(meta);
  return { element, meta };
}

test("the PWA theme-color follows the header colour", () => {
  const { element, meta } = header("rgb(18, 25, 21)");
  syncSystemBars(element);
  expect(meta.content).toBe("#121915");
});

test("in the Android app the status bar takes the header colour and light icons", () => {
  const set = vi.fn(() => Promise.resolve());
  const setStyle = vi.fn(() => Promise.resolve());
  const setBackgroundColor = vi.fn(() => Promise.resolve());
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      StatusBar: { setStyle, setBackgroundColor },
      BarColour: { set },
    },
  };
  const { element } = header("rgb(18, 25, 21)");
  syncSystemBars(element);
  expect(set).toHaveBeenCalledWith({ color: "#121915", lightIcons: true });
  expect(setStyle).toHaveBeenCalledWith({ style: "DARK" });
  expect(setBackgroundColor).toHaveBeenCalledWith({ color: "#121915" });
});
