import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { defineCatalog, getT } from "./core";
import source from "./locales/test/fixture.json";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("getT", () => {
  const t = getT(defineCatalog("fixture", source));

  it("returns literal messages without formatting", () => {
    expect(t("actions.cancel")).toBe("Cancel");
  });

  it("formats ICU plurals", () => {
    expect(t("items.count", { count: 1 })).toBe("1 item");
    expect(t("items.count", { count: 3 })).toBe("3 items");
  });

  it("formats rich text with React elements", () => {
    render(
      <p>
        {t.rich("items.rich", {
          name: "Rosa",
          link: (chunks) => <a href="#/x">{chunks}</a>,
        })}
      </p>,
    );
    expect(screen.getByRole("link", { name: "Rosa" })).toHaveAttribute(
      "href",
      "#/x",
    );
    expect(screen.getByText(/Open/)).toHaveTextContent("Open Rosa");
  });

  it("fails the tests on a missing message, but shows its key in the app", () => {
    // What a stale catalog looks like: the code knows a key that its messages do not have.
    const stale = getT(
      defineCatalog("fixture", {} as Pick<typeof source, "actions.cancel">),
    );
    expect(() => stale("actions.cancel")).toThrow(/MISSING_TRANSLATION/);

    const reported = vi.spyOn(console, "error").mockReturnValue(undefined);
    vi.stubEnv("MODE", "development");
    render(<button type="button">{stale("actions.cancel")}</button>);
    expect(
      screen.getByRole("button", { name: "fixture.actions.cancel" }),
    ).toBeInTheDocument();
    expect(reported).toHaveBeenCalledTimes(1);
  });
});
