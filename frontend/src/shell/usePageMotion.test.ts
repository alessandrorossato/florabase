import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pageMotion, usePageMotion } from "./usePageMotion";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("MOBILE-NATIVE-001 page motion", () => {
  it("moves into records, back out of them, and fades between sections", () => {
    expect(pageMotion("#/plants", "#/plants/1", [])).toBe("forward");
    expect(pageMotion("#/plants/1", "#/plants", ["#/plants"])).toBe("back");
    expect(pageMotion("#/plants/1", "#/plants", [])).toBe("back");
    expect(pageMotion("#/plants/1", "#/seeds/2", [])).toBe("forward");
    expect(pageMotion("#/seeds/2", "#/plants/1", ["#/plants/1"])).toBe("back");
    expect(pageMotion("#/dashboard", "#/schedule", [])).toBe("fade");
  });

  it.each([
    { phone: true, reduced: false, calls: 1 },
    { phone: false, reduced: false, calls: 0 },
    { phone: true, reduced: true, calls: 0 },
  ])(
    "animates $calls time(s) with phone=$phone reduced=$reduced",
    ({ phone, reduced, calls }) => {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query.includes("reduced-motion") ? reduced : phone,
      }));
      const animate = vi.fn(() => ({ cancel: vi.fn() }));
      const element = Object.assign(document.createElement("main"), {
        animate,
      });
      const content = { current: element };
      const { rerender } = renderHook(
        ({ hash }) => {
          usePageMotion(content, hash);
        },
        { initialProps: { hash: "#/plants" } },
      );
      expect(animate).not.toHaveBeenCalled();
      rerender({ hash: "#/plants?q=aloe" });
      expect(animate).not.toHaveBeenCalled();
      rerender({ hash: "#/plants/1" });
      expect(animate).toHaveBeenCalledTimes(calls);
    },
  );
});
