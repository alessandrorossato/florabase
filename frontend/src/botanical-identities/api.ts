import type { FormErrorSpec } from "../components/form/formErrors";
import type { components } from "../api/schema";
import {
  ApiError,
  requestJson,
  type ProtectedRequestCapability,
} from "../auth/api";
import { getT } from "../i18n";
import { botanicalIdentitiesCatalog } from "../i18n/catalogs/botanicalIdentities";
const t = getT(botanicalIdentitiesCatalog);

export type BotanicalIdentityCreate =
  components["schemas"]["BotanicalIdentityCreate"];
export type BotanicalIdentityCommonNameWrite =
  components["schemas"]["BotanicalIdentityCommonNameWrite"];
export type BotanicalIdentityCommonNameResponse =
  components["schemas"]["BotanicalIdentityCommonNameResponse"];
export type UnlabelledCommonNamesPreview =
  components["schemas"]["UnlabelledCommonNamesPreview"];
export type AssignUnlabelledLanguageResponse =
  components["schemas"]["AssignUnlabelledLanguageResponse"];
export type BotanicalIdentityResponse =
  components["schemas"]["BotanicalIdentityResponse"];
export type BotanicalIdentityUpdate =
  components["schemas"]["BotanicalIdentityUpdate"];
export type ExternalTaxonLinkResponse =
  components["schemas"]["ExternalTaxonLinkResponse"];
export type ExternalCoverWrite = components["schemas"]["ExternalCoverWrite"];
export type LocalCoverResponse = components["schemas"]["LocalCoverResponse"];
export type ExternalCoverResponse =
  components["schemas"]["ExternalCoverResponse"];
export type BotanicalIdentityCover = LocalCoverResponse | ExternalCoverResponse;
export type TaxonSearchResponse = components["schemas"]["TaxonSearchResponse"];
export type IdentityReconciliationResponse =
  components["schemas"]["IdentityReconciliationResponse"];
export type AcceptedNameSuggestionResponse =
  components["schemas"]["AcceptedNameSuggestionResponse"];
export type CollidingIdentitySummary =
  components["schemas"]["CollidingIdentitySummary"];
export type AcceptedNameCorrectionWrite =
  components["schemas"]["AcceptedNameCorrectionWrite"];
export type DuplicateIdentityMergeWrite =
  components["schemas"]["DuplicateIdentityMergeWrite"];
export type OperatorSynonymCreate =
  components["schemas"]["OperatorSynonymCreate"];
export type OperatorSynonymUpdate =
  components["schemas"]["OperatorSynonymUpdate"];
export type IdentityHistoricalNameResponse =
  components["schemas"]["IdentityHistoricalNameResponse"];
export type KewSynonymMatchResponse =
  components["schemas"]["KewSynonymMatchResponse"];
export type BotanicalIdentityUsageResponse =
  components["schemas"]["BotanicalIdentityUsageResponse"];
export type IdentityUsageGroup = components["schemas"]["IdentityUsageGroup"];
export type IdentityUsageItem = components["schemas"]["IdentityUsageItem"];
export type IdentityUsageKind = IdentityUsageGroup["kind"];
export type IdentityUsageCategory = IdentityUsageGroup["category"];
export type IdentityUsageDisposition = IdentityUsageGroup["disposition"];
export interface IdentityUsageBlocker {
  kind: IdentityUsageKind;
  category: IdentityUsageCategory;
  count: number;
}
export type IdentityMergeCandidate =
  components["schemas"]["IdentityMergeCandidate"];
type HTTPValidationError = components["schemas"]["HTTPValidationError"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function conflictExistingId(error: ApiError): string | null {
  if (!isRecord(error.body) || !isRecord(error.body.detail)) return null;
  const existingId = error.body.detail.existing_id;
  return typeof existingId === "string" ? existingId : null;
}

function fieldLabel(location: (string | number)[]): string | null {
  const field = location.at(-1);
  if (field === "scientific_name") return t("api.scientificName");
  if (field === "cultivar_name") return t("api.cultivar");
  if (field === "common_name") return t("api.commonName");
  if (field === "common_names") return t("commonNames.label");
  if (field === "authorship") return t("api.authorship");
  if (field === "trade_name") return t("names.tradeName");
  if (field === "cultivar_group") return t("names.cultivarGroup");
  if (field === "source_citation") return t("api.sourceCitation");
  return null;
}

export const identityErrorSpec: FormErrorSpec = {
  codes: { botanical_identity_conflict: "scientific_name" },
  fallback: t("api.checkTheBotanicalIdentityDetails"),
};

export function validationMessages(error: ApiError): string[] {
  if (!isRecord(error.body) || !Array.isArray(error.body.detail)) {
    return [t("api.checkTheBotanicalIdentityDetails")];
  }
  const detail = error.body as HTTPValidationError;
  const messages = (detail.detail ?? []).map((item) => {
    const label = fieldLabel(item.loc);
    if (item.type === "extra_forbidden") {
      return t("api.theFormIncludedAField");
    }
    if (item.msg.toLowerCase().includes("not be blank")) {
      return t("api.cannotBeBlank", { value: label ?? t("api.thisField") });
    }
    if (item.msg.toLowerCase().includes("control character")) {
      return t("api.containsAnUnsupportedCharacter", {
        value: label ?? t("api.thisField"),
      });
    }
    if (item.type === "string_too_long") {
      return t("api.isTooLong", { value: label ?? t("api.thisField") });
    }
    return label
      ? t("api.checkAndTryAgain", { lowerCase: label.toLowerCase() })
      : t("api.checkTheBotanicalIdentityDetails");
  });
  return messages.length > 0
    ? Array.from(new Set(messages))
    : [t("api.checkTheBotanicalIdentityDetails")];
}

export function createBotanicalIdentity(
  payload: BotanicalIdentityCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<BotanicalIdentityResponse> {
  return requestJson("/api/v1/botanical-identities", {
    capability,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(payload),
  });
}

export function listBotanicalIdentities(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<BotanicalIdentityResponse[]> {
  return requestJson("/api/v1/botanical-identities", { capability, signal });
}

export function searchKewSynonymMatches(
  q: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<KewSynonymMatchResponse[]> {
  return requestJson(
    `/api/v1/botanical-identities/kew-synonym-matches?q=${encodeURIComponent(q)}`,
    { capability, signal },
  );
}

export function getBotanicalIdentity(
  botanicalIdentityId: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<BotanicalIdentityResponse> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(botanicalIdentityId)}`,
    { capability, signal },
  );
}

export function updateBotanicalIdentity(
  id: string,
  payload: BotanicalIdentityUpdate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<BotanicalIdentityResponse> {
  return requestJson<BotanicalIdentityResponse>(
    `/api/v1/botanical-identities/${id}`,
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

export function getBotanicalIdentityUsage(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<BotanicalIdentityUsageResponse> {
  return requestJson<BotanicalIdentityUsageResponse>(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/usage`,
    { capability, signal },
  );
}

export function deleteBotanicalIdentity(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
  options?: { removeCover?: boolean },
): Promise<undefined> {
  const query = options?.removeCover ? "?remove_cover=true" : "";
  return requestJson<undefined>(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}${query}`,
    {
      capability,
      method: "DELETE",
      headers: { "X-CSRF-Token": csrfToken },
    },
  );
}

export function extractIdentityDeleteBlockers(
  error: unknown,
): IdentityUsageBlocker[] {
  if (!(error instanceof ApiError) || !isRecord(error.body)) return [];
  const detail = error.body.detail;
  if (!isRecord(detail) || !Array.isArray(detail.blockers)) return [];
  const blockers: IdentityUsageBlocker[] = [];
  for (const item of detail.blockers) {
    if (
      isRecord(item) &&
      typeof item.kind === "string" &&
      typeof item.category === "string" &&
      typeof item.count === "number"
    ) {
      blockers.push({
        kind: item.kind as IdentityUsageKind,
        category: item.category as IdentityUsageCategory,
        count: item.count,
      });
    }
  }
  return blockers;
}

export function getBotanicalIdentityCover(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<BotanicalIdentityCover | null> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/cover-image`,
    { capability, signal },
  );
}

export function setLocalBotanicalIdentityCover(
  id: string,
  file: File,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<LocalCoverResponse> {
  const body = new FormData();
  body.set("file", file);
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/cover-image/local`,
    {
      capability,
      method: "POST",
      headers: { "X-CSRF-Token": csrfToken },
      body,
    },
  );
}

export function setExternalBotanicalIdentityCover(
  id: string,
  // Left out for older servers, which refuse a field they do not know.
  payload: Omit<ExternalCoverWrite, "save_local_copy"> &
    Partial<Pick<ExternalCoverWrite, "save_local_copy">>,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<ExternalCoverResponse> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/cover-image/external`,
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

export function deleteBotanicalIdentityCover(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<undefined> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/cover-image`,
    { capability, method: "DELETE", headers: { "X-CSRF-Token": csrfToken } },
  );
}

export function getExternalTaxonLink(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<ExternalTaxonLinkResponse | null> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/external-taxon-link`,
    { capability, signal },
  );
}

export function searchExternalTaxa(
  id: string,
  query: string,
  capability: ProtectedRequestCapability,
): Promise<TaxonSearchResponse> {
  const params = new URLSearchParams({ query });
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/external-taxa/search?${params.toString()}`,
    { capability },
  );
}

export function confirmExternalTaxonLink(
  id: string,
  externalId: string,
  scientificName: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<ExternalTaxonLinkResponse> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/external-taxon-link`,
    {
      capability,
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({
        external_id: externalId,
        scientific_name: scientificName,
      }),
    },
  );
}

export function refreshExternalTaxonLink(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<ExternalTaxonLinkResponse> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/external-taxon-link/refresh`,
    { capability, method: "POST", headers: { "X-CSRF-Token": csrfToken } },
  );
}

export function unlinkExternalTaxon(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<undefined> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/external-taxon-link`,
    { capability, method: "DELETE", headers: { "X-CSRF-Token": csrfToken } },
  );
}

export function getBotanicalIdentityReconciliation(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<IdentityReconciliationResponse> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/reconciliation`,
    { capability, signal },
  );
}

export function correctBotanicalIdentityAcceptedName(
  id: string,
  payload: AcceptedNameCorrectionWrite,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentityReconciliationResponse> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/reconciliation/correct-name`,
    {
      capability,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
}

export function mergeDuplicateBotanicalIdentity(
  id: string,
  payload: DuplicateIdentityMergeWrite,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentityReconciliationResponse> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/reconciliation/merge-duplicate`,
    {
      capability,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
}

export function listBotanicalIdentitySynonyms(
  id: string,
  statusKind: IdentityHistoricalNameResponse["status_kind"] | undefined,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<IdentityHistoricalNameResponse[]> {
  const query = statusKind
    ? `?status_kind=${encodeURIComponent(statusKind)}`
    : "";
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/synonyms${query}`,
    { capability, signal },
  );
}

export function createBotanicalIdentitySynonym(
  id: string,
  payload: OperatorSynonymCreate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentityHistoricalNameResponse> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/synonyms`,
    {
      capability,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
}

export function updateBotanicalIdentitySynonym(
  id: string,
  nameId: string,
  payload: OperatorSynonymUpdate,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentityHistoricalNameResponse> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/synonyms/${encodeURIComponent(nameId)}`,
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

export function deleteBotanicalIdentitySynonym(
  id: string,
  nameId: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<undefined> {
  return requestJson(
    `/api/v1/botanical-identities/${encodeURIComponent(id)}/synonyms/${encodeURIComponent(nameId)}`,
    {
      capability,
      method: "DELETE",
      headers: { "X-CSRF-Token": csrfToken },
    },
  );
}

export function previewUnlabelledCommonNames(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<UnlabelledCommonNamesPreview> {
  return requestJson("/api/v1/botanical-identities/common-names/unlabelled", {
    capability,
    signal,
  });
}

export function assignUnlabelledCommonNamesLanguage(
  language: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<AssignUnlabelledLanguageResponse> {
  return requestJson(
    "/api/v1/botanical-identities/common-names/unlabelled/assign-language",
    {
      capability,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ language }),
    },
  );
}
