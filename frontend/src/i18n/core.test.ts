import { describe, expect, it } from "vitest";

import { defineCatalog, getT } from "./core";
import source from "./locales/en/common.json";

describe("getT", () => {
  const t = getT(defineCatalog("common", source));

  it("returns literal messages without formatting", () => {
    expect(t("actions.cancel")).toBe("Cancel");
  });

  it("formats ICU plurals", () => {
    expect(t("test.count", { count: 1 })).toBe("1 item");
    expect(t("test.count", { count: 3 })).toBe("3 items");
  });
});
