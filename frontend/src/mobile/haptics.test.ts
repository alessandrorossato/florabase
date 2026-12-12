import { afterEach, expect, test, vi } from "vitest";

import { lightHaptic } from "./haptics";

const impact = vi.fn(() => Promise.resolve());
afterEach(() => {
  impact.mockClear();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
});

function native() {
  (globalThis as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    Plugins: { Haptics: { impact } },
  };
}

test("a light tap in the Android app", () => {
  native();
  lightHaptic();
  expect(impact).toHaveBeenCalledWith({ style: "LIGHT" });
});

test("no vibration with reduced motion or on the web", () => {
  lightHaptic();
  expect(impact).not.toHaveBeenCalled();
  native();
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query: string) =>
      ({
        matches: query.includes("reduce"),
        media: query,
      }) as MediaQueryList,
  );
  lightHaptic();
  expect(impact).not.toHaveBeenCalled();
});
