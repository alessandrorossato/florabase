import { WFO_UNAVAILABLE_CODES } from "./wfoAvailability";
import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type TaxonDetail = components["schemas"]["TaxonDetailResponse"];
export type TaxonArticle = components["schemas"]["TaxonArticleResponse"];
export type TaxonGroupSummary =
  components["schemas"]["TaxonGroupSummaryResponse"];
export type TaxonIdentitySummary =
  components["schemas"]["TaxonIdentitySummaryResponse"];
export type TaxonPathItem = components["schemas"]["TaxonPathItemResponse"];
export type TaxonSummary = components["schemas"]["TaxonSummaryResponse"];

export const TAXONOMY_LEVELS_HASH = "#/taxonomy/levels";

export function taxonHash(wfoId: string): string {
  return `#/taxonomy/${encodeURIComponent(wfoId)}`;
}

const taxonPath = (wfoId: string) =>
  `/api/v1/taxa/${encodeURIComponent(wfoId)}`;

export function getTaxon(
  wfoId: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<TaxonDetail> {
  return requestJson(taxonPath(wfoId), {
    capability,
    signal,
    handledServerErrorCodes: WFO_UNAVAILABLE_CODES,
  });
}

export function putTaxonArticle(
  wfoId: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<TaxonDetail> {
  return requestJson(`${taxonPath(wfoId)}/article`, {
    capability,
    method: "PUT",
    headers: {
      "X-CSRF-Token": csrfToken,
    },
  });
}

/** Every saved full article for this taxon, the primary one in front. */
export function taxonArticlesOf(detail: TaxonDetail): TaxonArticle[] {
  return detail.article ? [detail.article, ...detail.other_articles] : [];
}
