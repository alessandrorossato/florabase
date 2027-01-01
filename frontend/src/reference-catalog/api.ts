import { WFO_UNAVAILABLE_CODES } from "../taxonomy/wfoAvailability";
import type { components, operations } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type CatalogTaxonRow = components["schemas"]["CatalogTaxonRow"];
export type CatalogPageResponse = components["schemas"]["CatalogPageResponse"];
export type BulkCatalogAddRequest =
  components["schemas"]["BulkCatalogAddRequest"];
export type BulkCatalogAddResponse =
  components["schemas"]["BulkCatalogAddResponse"];
export type BulkCatalogAddEntry = components["schemas"]["BulkCatalogAddEntry"];
export type TaxonomyLinkWrite = components["schemas"]["TaxonomyLinkWrite"];

export type CatalogRankFilter = Exclude<
  NonNullable<
    operations["searchReferenceCatalogWfo"]["parameters"]["query"]
  >["rank"],
  null | undefined
>;

export interface CatalogSearchParams {
  q: string;
  rank?: CatalogRankFilter;
  includeSynonyms: boolean;
  cursor?: string | null;
  limit?: number;
}

export interface CatalogGenusTaxaParams {
  genusId: string;
  rank?: CatalogRankFilter;
  includeSynonyms: boolean;
  cursor?: string | null;
  limit?: number;
}

export function searchReferenceCatalogWfo(
  params: CatalogSearchParams,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<CatalogPageResponse> {
  const query = new URLSearchParams({
    q: params.q.trim(),
    include_synonyms: String(params.includeSynonyms),
    limit: String(params.limit ?? 50),
  });
  if (params.rank) query.set("rank", params.rank);
  if (params.cursor) query.set("cursor", params.cursor);
  return requestJson(`/api/v1/reference-catalog/wfo/search?${query}`, {
    capability,
    signal,
    handledServerErrorCodes: WFO_UNAVAILABLE_CODES,
  });
}

export function listReferenceCatalogWfoFamilies(
  cursor: string | null | undefined,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
  limit = 50,
): Promise<CatalogPageResponse> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (cursor) query.set("cursor", cursor);
  return requestJson(`/api/v1/reference-catalog/wfo/families?${query}`, {
    capability,
    signal,
    handledServerErrorCodes: WFO_UNAVAILABLE_CODES,
  });
}

export function listReferenceCatalogWfoFamilyGenera(
  familyId: string,
  cursor: string | null | undefined,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
  limit = 50,
): Promise<CatalogPageResponse> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (cursor) query.set("cursor", cursor);
  return requestJson(
    `/api/v1/reference-catalog/wfo/families/${encodeURIComponent(familyId)}/genera?${query}`,
    {
      capability,
      signal,
      handledServerErrorCodes: WFO_UNAVAILABLE_CODES,
    },
  );
}

export function listReferenceCatalogWfoGenusTaxa(
  params: CatalogGenusTaxaParams,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<CatalogPageResponse> {
  const query = new URLSearchParams({
    include_synonyms: String(params.includeSynonyms),
    limit: String(params.limit ?? 50),
  });
  if (params.rank) query.set("rank", params.rank);
  if (params.cursor) query.set("cursor", params.cursor);
  return requestJson(
    `/api/v1/reference-catalog/wfo/genera/${encodeURIComponent(params.genusId)}/taxa?${query}`,
    {
      capability,
      signal,
      handledServerErrorCodes: WFO_UNAVAILABLE_CODES,
    },
  );
}

export function addBotanicalIdentitiesFromCatalog(
  payload: BulkCatalogAddRequest,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<BulkCatalogAddResponse> {
  return requestJson("/api/v1/botanical-identities/from-catalog", {
    capability,
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    body: JSON.stringify(payload),
  });
}

export function linkExistingIdentityToWfo(
  identityId: string,
  payload: TaxonomyLinkWrite,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<unknown> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(identityId)}/taxonomy/link`,
    {
      capability,
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
}
