import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { BotanicalNativeRangeResponse } from "./api";
import { NativeRangeSummary } from "./NativeRangeSummary";

afterEach(cleanup);

function range(
  name: string,
  extra: Partial<BotanicalNativeRangeResponse> = {},
): BotanicalNativeRangeResponse {
  return {
    botanical_profile_id: "profile",
    geographic_place_id: name,
    geographic_place_name: name,
    geographic_place_path: name,
    created_at: "2026-12-23T00:00:00Z",
    ...extra,
  };
}

test("names the source areas of a partial country and leaves whole ones plain", () => {
  const { container } = render(
    <NativeRangeSummary
      ranges={[
        range("Bolivia", { coverage: "whole", source_areas: ["Bolivia"] }),
        range("Brazil", {
          coverage: "part",
          source_areas: ["Brazil South", "Brazil Southeast"],
        }),
        range("Italy", { coverage: "part", source_areas: ["Italy"] }),
        range("Kenya"),
      ]}
    />,
  );
  expect(container).toHaveTextContent(
    "Bolivia, Brazil (part: Brazil South, Brazil Southeast), Italy (part), Kenya",
  );
});

test("shortens a long range and counts the rest", () => {
  const { container } = render(
    <NativeRangeSummary
      ranges={Array.from({ length: 40 }, (_, i) => range(`Place ${String(i)}`))}
    />,
  );
  expect(container).toHaveTextContent("Place 11 and 28 more");
  expect(container).not.toHaveTextContent("Place 12");
});
