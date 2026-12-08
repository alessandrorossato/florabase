import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { CommonNamesField } from "./CommonNamesField";
import { IdentityName } from "./IdentitySummary";
import {
  commonNamesToPayload,
  preferredCommonName,
  type CommonNameDraft,
} from "./names";
import type { BotanicalIdentityResponse } from "./api";

const baseIdentity: BotanicalIdentityResponse = {
  id: "01960000-0000-7000-8000-000000000001",
  scientific_name: "Brassica oleracea",
  cultivar_group: "Capitata Group",
  cultivar_name: "Cuor di bue",
  trade_name: "Sweet Heart",
  authorship: "L.",
  common_name: "Cabbage",
  common_names: [
    { name: "Cabbage", language: "en", is_preferred: true },
    { name: "Cavolo cappuccio", language: "it", is_preferred: true },
    { name: "Fallback bean", language: null, is_preferred: true },
  ],
  created_at: "2026-12-08T00:00:00Z",
  updated_at: "2026-12-08T00:00:00Z",
  display_label: "Brassica oleracea Capitata Group ‘Cuor di bue’",
  synonyms: [],
  needs_enrichment_review: false,
};

describe("NAMES-001 frontend helpers and form", () => {
  it("selects locale-appropriate common name with display-cache fallback (R1)", () => {
    expect(preferredCommonName(baseIdentity, "it-IT")).toBe("Cavolo cappuccio");
    expect(preferredCommonName(baseIdentity, "en-GB")).toBe("Cabbage");
    expect(preferredCommonName(baseIdentity, "fr")).toBe("Fallback bean");
    expect(
      preferredCommonName(
        { common_name: "Legacy bean", common_names: [] },
        "en",
      ),
    ).toBe("Legacy bean");
    expect(
      preferredCommonName({ common_name: null, common_names: [] }, "en"),
    ).toBeNull();
  });

  it("renders ICNCP scientific name, cultivar group, and quoted cultivar", () => {
    const { container } = render(<IdentityName identity={baseIdentity} />);
    expect(container.textContent).toBe(
      "Brassica oleracea Capitata Group ‘Cuor di bue’",
    );
    const italic = container.querySelector("i.identity-scientific-name");
    expect(italic?.textContent).toBe("Brassica oleracea");
  });

  it("edits repeatable common names and enforces one preferred per language", async () => {
    const user = userEvent.setup();
    let latest: CommonNameDraft[] = [];

    function Harness() {
      const [rows, setRows] = useState<CommonNameDraft[]>([]);
      latest = rows;
      return (
        <CommonNamesField idPrefix="test-cn" value={rows} onChange={setRows} />
      );
    }

    render(<Harness />);
    await user.type(screen.getByLabelText("Common name"), "Bean");
    await user.selectOptions(
      screen.getByLabelText("Common name 1 language"),
      "en",
    );

    await user.click(screen.getByRole("button", { name: "Add common name" }));
    await user.type(screen.getByLabelText("Common name 2"), "Common bean");
    await user.selectOptions(
      screen.getByLabelText("Common name 2 language"),
      "en",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Mark common name 2 as preferred",
      }),
    );

    const payload = commonNamesToPayload(latest);
    expect(payload).toEqual([
      { name: "Bean", language: "en", is_preferred: false },
      { name: "Common bean", language: "en", is_preferred: true },
    ]);

    await user.click(
      screen.getByRole("button", { name: "Remove common name 1" }),
    );
    expect(commonNamesToPayload(latest)).toEqual([
      { name: "Common bean", language: "en", is_preferred: true },
    ]);
  });
});
