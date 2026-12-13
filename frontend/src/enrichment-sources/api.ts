import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";

export type SourceSetting = components["schemas"]["SourceSetting"];
export type IdentitySources = components["schemas"]["IdentitySourcesResponse"];
export type IdentitySource = components["schemas"]["IdentitySourceState"];
export type PhotoSuggestion = components["schemas"]["PhotoSuggestion"];
export type OnlineEnrichmentSettings =
  components["schemas"]["OnlineEnrichmentSettings"];
export type OnlineEnrichmentSettingsWrite =
  components["schemas"]["OnlineEnrichmentSettingsWrite"];

const json = (csrfToken: string) => ({
  "Content-Type": "application/json",
  "X-CSRF-Token": csrfToken,
});
const identityPath = (id: string) =>
  `/api/v1/botanical-identities/${encodeURIComponent(id)}/enrichment-sources`;

export function listEnrichmentSources(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SourceSetting[]> {
  return requestJson("/api/v1/enrichment-sources", { capability, signal });
}

export function setEnrichmentSourceEnabled(
  key: string,
  enabled: boolean,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<SourceSetting[]> {
  return requestJson(`/api/v1/enrichment-sources/${encodeURIComponent(key)}`, {
    capability,
    method: "PUT",
    headers: json(csrfToken),
    body: JSON.stringify({ enabled }),
  });
}

export function getOnlineEnrichmentSettings(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<OnlineEnrichmentSettings> {
  return requestJson("/api/v1/enrichment-sources/online", {
    capability,
    signal,
  });
}

export function updateOnlineEnrichmentSettings(
  payload: OnlineEnrichmentSettingsWrite,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<OnlineEnrichmentSettings> {
  return requestJson("/api/v1/enrichment-sources/online", {
    capability,
    method: "PUT",
    headers: json(csrfToken),
    body: JSON.stringify(payload),
  });
}

export function answerOnlineEnrichmentPrompt(
  enabled: boolean,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<OnlineEnrichmentSettings> {
  return requestJson("/api/v1/enrichment-sources/online/prompt", {
    capability,
    method: "POST",
    headers: json(csrfToken),
    body: JSON.stringify({ enabled }),
  });
}

export function getIdentitySources(
  id: string,
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<IdentitySources> {
  return requestJson(identityPath(id), { capability, signal });
}

export function refreshIdentitySources(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentitySources> {
  return requestJson(`${identityPath(id)}/refresh`, {
    capability,
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

export function setIdentitySourceExcluded(
  id: string,
  key: string,
  excluded: boolean,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentitySources> {
  return requestJson(`${identityPath(id)}/${encodeURIComponent(key)}`, {
    capability,
    method: "PUT",
    headers: json(csrfToken),
    body: JSON.stringify({ excluded }),
  });
}

export function acceptCommonsPhotoSuggestion(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentitySources> {
  return requestJson(`${identityPath(id)}/commons/accept`, {
    capability,
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  });
}

export function dismissCommonsPhotoSuggestion(
  id: string,
  csrfToken: string,
  capability: ProtectedRequestCapability,
): Promise<IdentitySources> {
  return requestJson(`${identityPath(id)}/commons/dismiss`, {
    capability,
    method: "POST",
    headers: { "X-CSRF-Token": csrfToken },
  });
}
