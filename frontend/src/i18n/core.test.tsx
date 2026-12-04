import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { defineCatalog, getT } from "./core";
import source from "./locales/test/fixture.json";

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
});
