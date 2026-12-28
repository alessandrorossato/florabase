import { describe, expect, it } from "vitest";

import enCatalog from "../i18n/locales/en/enrichmentSources.json";
import {
  KNOWN_REASON_CODES,
  normalizeReasonCode,
  reasonAction,
  reasonExplanation,
  reasonText,
} from "./reasons";

describe("enrichment reason mapping completeness", () => {
  it("translates every known reason_code into non-empty copy", () => {
    const missing: string[] = [];
    for (const code of KNOWN_REASON_CODES) {
      const key = `reason.${code}` as keyof typeof enCatalog;
      const raw = enCatalog[key];
      if (typeof raw !== "string" || !raw.trim()) {
        missing.push(code);
      }
      expect(reasonText(code)).toBeTruthy();
    }
    expect(missing).toEqual([]);
  });

  it("normalizes dynamic wcvp_status_* codes to wcvp_status_ineligible", () => {
    expect(normalizeReasonCode("wcvp_status_artificial_hybrid")).toBe(
      "wcvp_status_ineligible",
    );
    expect(reasonText("wcvp_status_artificial_hybrid")).toBe(
      enCatalog["reason.wcvp_status_ineligible"],
    );
  });

  it("combines translated reason_code with distinct free-text detail", () => {
    const withDetail = reasonExplanation(
      "homonym_ambiguity",
      "2 homonyms match this name in WFO 2026.",
    );
    expect(withDetail.headline).toBe(enCatalog["reason.homonym_ambiguity"]);
    expect(withDetail.detail).toBe("2 homonyms match this name in WFO 2026.");

    const noDetail = reasonExplanation("taxonomy_link_missing", null);
    expect(noDetail.headline).toBe(enCatalog["reason.taxonomy_link_missing"]);
    expect(noDetail.detail).toBeNull();
  });

  it("assigns one deterministic next action per reason category", () => {
    expect(
      reasonAction({
        sourceKey: "wcvp",
        status: "not_found",
        reasonCode: "taxonomy_link_missing",
      })?.kind,
    ).toBe("open_wfo_review");

    // The WFO link is fine here: its review would have nothing to offer.
    for (const reasonCode of [
      "wcvp_homonym_ambiguity",
      "wcvp_synonym_ineligible",
      "wcvp_no_match",
      "wcvp_status_unplaced",
      "cross_source_accepted_name_conflict",
      "native_range_review",
      // Stored by the catalogue before it used the WCVP codes.
      "homonym_ambiguity",
      "authorship_mismatch",
      "inline_cultivar_syntax",
      null,
    ])
      expect(
        reasonAction({ sourceKey: "wcvp", status: "needs_review", reasonCode })
          ?.kind,
      ).toBe("open_wcvp_review");
    expect(
      reasonAction({
        sourceKey: "wcvp",
        status: "not_found",
        reasonCode: "no_match_found",
      })?.kind,
    ).toBe("open_wcvp_review");
    expect(
      reasonAction({
        sourceKey: "wfo",
        status: "needs_review",
        reasonCode: "homonym_ambiguity",
      })?.kind,
    ).toBe("open_wfo_review");
    expect(reasonExplanation("homonym_ambiguity", null, "wcvp").headline).toBe(
      enCatalog["reason.wcvp_homonym_ambiguity"],
    );

    expect(
      reasonAction({
        sourceKey: "wfo",
        status: "not_found",
        reasonCode: "no_match_found",
      })?.kind,
    ).toBe("edit_name");

    expect(
      reasonAction({
        sourceKey: "wfo",
        status: "unavailable",
        reasonCode: "dataset_missing",
      })?.kind,
    ).toBe("open_data_sources");

    expect(
      reasonAction({
        sourceKey: "gbif",
        status: "unavailable",
        reasonCode: "rate_limited",
      })?.kind,
    ).toBe("retry");

    expect(
      reasonAction({
        sourceKey: "gbif",
        status: "unavailable",
        reasonCode: "online_disabled",
      })?.kind,
    ).toBe("open_data_sources");

    expect(
      reasonAction({
        sourceKey: "wfo",
        status: "linked",
        reasonCode: null,
      }),
    ).toBeNull();

    // ENRICHMENT-013: unplaced WFO without an existing link has no action; existing linked WFO that
    // became unplaced keeps Review WFO link.
    expect(
      reasonAction({
        sourceKey: "wfo",
        status: "not_found",
        reasonCode: "wfo_status_unplaced",
      }),
    ).toBeNull();
    expect(
      reasonAction({
        sourceKey: "wfo",
        status: "needs_review",
        reasonCode: "wfo_status_unplaced",
      })?.kind,
    ).toBe("open_wfo_review");

    // Dynamic WFO unplaced explanations based on Kew state.
    expect(
      reasonExplanation("wfo_status_unplaced", null, "wfo", {
        status: "not_found",
        wcvpLinked: true,
      }),
    ).toEqual({
      headline: enCatalog["reason.wfo_status_unplaced_kew"],
      detail: null,
    });
    expect(
      reasonExplanation("wfo_status_unplaced", null, "wfo", {
        status: "not_found",
        wcvpLinked: false,
      }),
    ).toEqual({
      headline: enCatalog["reason.wfo_status_unplaced"],
      detail: null,
    });
    expect(
      reasonExplanation(
        "wfo_status_unplaced",
        "Linked taxon is now unplaced in WFO 2026-06.",
        "wfo",
        { status: "needs_review" },
      ),
    ).toEqual({
      headline: enCatalog["reason.wfo_status_unplaced_linked"],
      detail: "Linked taxon is now unplaced in WFO 2026-06.",
    });
  });
});
