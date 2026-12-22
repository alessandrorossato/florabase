import type { components } from "../api/schema";
import { requestJson, type ProtectedRequestCapability } from "../auth/api";
import { getT } from "../i18n";
import { settingsCatalog } from "../i18n/catalogs/settings";
const t = getT(settingsCatalog);

export type ApplicationSettings =
  components["schemas"]["ApplicationSettingsValue"];
export type SystemReferences =
  components["schemas"]["SystemReferencesResponse"];
export type ReferenceSetupIndexStatus =
  components["schemas"]["ReferenceSetupIndexStatus"];

export function getSystemReferences(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<SystemReferences> {
  return requestJson("/api/v1/system/references", { capability, signal });
}

export function getApplicationSettings(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<ApplicationSettings> {
  return requestJson("/api/v1/application-settings", { capability, signal });
}
export function saveApplicationSettings(
  value: ApplicationSettings,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<ApplicationSettings> {
  return requestJson("/api/v1/application-settings", {
    capability,
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": token },
    body: JSON.stringify(value),
  });
}

/** Changes some of the server's settings and keeps the latest saved value of the others. */
export async function updateApplicationSettings(
  changes: Partial<ApplicationSettings>,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<ApplicationSettings> {
  const latest = await getApplicationSettings(capability);
  return saveApplicationSettings({ ...latest, ...changes }, token, capability);
}

// Both General and the contextual Labels dialog edit the same persisted preference.
export function savePublicQrBaseUrl(
  value: string,
  token: string,
  capability: ProtectedRequestCapability,
): Promise<ApplicationSettings> {
  return updateApplicationSettings(
    { public_qr_base_url: value.trim() || null },
    token,
    capability,
  );
}
export const publicQrValidationMessage = t("api.useAnHttpSScheme");
