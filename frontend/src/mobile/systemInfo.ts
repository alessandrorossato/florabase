/**
 * Fetches and validates the unauthenticated server compatibility contract
 * (`GET /api/v1/system/info`) before allowing mobile device sign-in.
 */

import { REQUIRED_CAPABILITY } from "./capabilities";
import {
  probeFlorabaseHealth,
  type HealthProbeErrorKind,
  type HttpGetFn,
} from "./healthProbe";
import { isVersionAtLeast, parseSemver } from "./semver";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";
const t = getT(mobileCatalog);

export const SUPPORTED_API_VERSION = 1;
export { REQUIRED_CAPABILITY };

export interface ServerRuntimeConfig {
  mapOnlineEnabled: boolean;
  mapSatelliteEnabled?: boolean;
  mapTileUrl?: string;
  mapAttribution?: string;
}

export interface SystemInfo {
  serverVersion: string;
  apiVersion: number;
  minClientVersion: string;
  capabilities: readonly string[];
  runtimeConfig: ServerRuntimeConfig;
}

export type ServerCompatibilityErrorKind =
  HealthProbeErrorKind | "incompatible-server" | "incompatible-client";

export interface OnboardingError {
  category: "invalid-url" | ServerCompatibilityErrorKind;
  heading: string;
  message: string;
}

export function onboardingErrorHeading(
  category: OnboardingError["category"],
): string {
  switch (category) {
    case "invalid-url":
      return t("systemInfo.invalidServerUrl");
    case "tls":
      return t("systemInfo.certificateNotTrusted");
    case "cleartext":
      return t("systemInfo.httpsRequired");
    case "unreachable":
      return t("systemInfo.serverUnreachable");
    case "http-error":
      return t("systemInfo.serverError");
    case "non-florabase":
      return t("systemInfo.notAFlorabaseServer");
    case "incompatible-server":
      return t("systemInfo.serverUpdateRequired");
    case "incompatible-client":
      return t("systemInfo.appUpdateRequired");
  }
}

export type ServerCompatibilityResult =
  | {
      ok: true;
      serverUrl: string;
      info: SystemInfo;
    }
  | {
      ok: false;
      kind: ServerCompatibilityErrorKind;
      message: string;
    };

function parseJsonOrValue(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

async function fetchSystemInfoJson(
  url: string,
  httpGet?: HttpGetFn,
): Promise<{ status: number; data: unknown }> {
  if (httpGet !== undefined) {
    return await httpGet(url);
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => {
    controller.abort();
  }, 10_000);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
    });
    const text = await response.text();
    return { status: response.status, data: parseJsonOrValue(text) };
  } finally {
    window.clearTimeout(timer);
  }
}

export function getAppVersion(): string {
  return typeof __FLORABASE_APP_VERSION__ === "string"
    ? __FLORABASE_APP_VERSION__
    : "0.0.0";
}

export async function checkServerCompatibility(
  normalizedServerUrl: string,
  {
    httpGet,
    allowDebugHttp = false,
    appVersion = getAppVersion(),
  }: {
    httpGet?: HttpGetFn;
    allowDebugHttp?: boolean;
    appVersion?: string;
  } = {},
): Promise<ServerCompatibilityResult> {
  const health = await probeFlorabaseHealth(normalizedServerUrl, {
    httpGet,
    allowDebugHttp,
  });
  if (!health.ok) {
    return health;
  }

  let response: { status: number; data: unknown };
  try {
    response = await fetchSystemInfoJson(
      `${normalizedServerUrl}/api/v1/system/info`,
      httpGet,
    );
  } catch {
    return {
      ok: false,
      kind: "unreachable",
      message: t("systemInfo.serverRespondedToApiV1"),
    };
  }

  if (response.status === 404) {
    return {
      ok: false,
      kind: "incompatible-server",
      message: t("systemInfo.thisFlorabaseServerDoesNot"),
    };
  }

  if (response.status < 200 || response.status >= 300) {
    return {
      ok: false,
      kind: "http-error",
      message: t("systemInfo.serverRespondedWithHttpAt", {
        status: String(response.status),
      }),
    };
  }

  const body = parseJsonOrValue(response.data);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return {
      ok: false,
      kind: "incompatible-server",
      message: t("systemInfo.serverReturnedAnUnexpectedResponse"),
    };
  }

  const record = body as Record<string, unknown>;
  const serverVersion =
    typeof record.server_version === "string" &&
    record.server_version.trim() !== ""
      ? record.server_version.trim()
      : null;
  const apiVersion =
    typeof record.api_version === "number" &&
    Number.isInteger(record.api_version)
      ? record.api_version
      : null;
  const minClientVersion =
    typeof record.min_client_version === "string" &&
    record.min_client_version.trim() !== ""
      ? record.min_client_version.trim()
      : null;
  const capabilities = Array.isArray(record.capabilities)
    ? record.capabilities.filter(
        (item): item is string => typeof item === "string",
      )
    : null;

  if (
    serverVersion === null ||
    apiVersion === null ||
    minClientVersion === null ||
    capabilities === null ||
    parseSemver(minClientVersion) === null
  ) {
    return {
      ok: false,
      kind: "incompatible-server",
      message: t("systemInfo.serverReturnedAnIncompleteCompatibility"),
    };
  }

  if (apiVersion !== SUPPORTED_API_VERSION) {
    return {
      ok: false,
      kind: "incompatible-server",
      message: t("systemInfo.thisServerUsesApiVersion", {
        apiVersion: String(apiVersion),
        SUPPORTED_API_VERSION: String(SUPPORTED_API_VERSION),
      }),
    };
  }

  if (!capabilities.includes(REQUIRED_CAPABILITY)) {
    return {
      ok: false,
      kind: "incompatible-server",
      message: t("systemInfo.thisFlorabaseServerDoesNotAdvertise"),
    };
  }

  if (!isVersionAtLeast(appVersion, minClientVersion)) {
    return {
      ok: false,
      kind: "incompatible-client",
      message: t("systemInfo.thisFlorabaseAppIsOlder", {
        appVersion,
        minClientVersion,
      }),
    };
  }

  const rawRuntimeConfig =
    typeof record.runtime_config === "object" &&
    record.runtime_config !== null &&
    !Array.isArray(record.runtime_config)
      ? (record.runtime_config as Record<string, unknown>)
      : null;

  const runtimeConfig: ServerRuntimeConfig = {
    mapOnlineEnabled: rawRuntimeConfig?.map_online_enabled === true,
    mapSatelliteEnabled: rawRuntimeConfig?.map_satellite_enabled !== false,
    mapTileUrl:
      typeof rawRuntimeConfig?.map_tile_url === "string" &&
      rawRuntimeConfig.map_tile_url.trim() !== ""
        ? rawRuntimeConfig.map_tile_url.trim()
        : undefined,
    mapAttribution:
      typeof rawRuntimeConfig?.map_attribution === "string" &&
      rawRuntimeConfig.map_attribution.trim() !== ""
        ? rawRuntimeConfig.map_attribution.trim()
        : undefined,
  };

  return {
    ok: true,
    serverUrl: normalizedServerUrl,
    info: {
      serverVersion,
      apiVersion,
      minClientVersion,
      capabilities,
      runtimeConfig,
    },
  };
}
