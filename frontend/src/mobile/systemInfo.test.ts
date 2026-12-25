import { expect, test } from "vitest";
import { checkServerCompatibility } from "./systemInfo";

function makeHttpGet(runtimeConfig: Record<string, unknown>) {
  return (url: string) => {
    if (url.endsWith("/api/v1/health")) {
      return Promise.resolve({
        status: 200,
        data: { status: "ok", service: "florabase" },
      });
    }
    return Promise.resolve({
      status: 200,
      data: {
        server_version: "0.1.0-beta.17",
        api_version: 1,
        min_client_version: "0.1.0-beta.8",
        capabilities: ["device-auth", "field-capture", "field-capture-drafts"],
        runtime_config: runtimeConfig,
      },
    });
  };
}

test("treats an older server omitting map_satellite_enabled as satellite enabled", async () => {
  const result = await checkServerCompatibility("https://florabase.example", {
    httpGet: makeHttpGet({
      map_online_enabled: false,
      map_tile_url: null,
      map_attribution: null,
    }),
    appVersion: "0.1.0-beta.17",
  });

  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.info.runtimeConfig.mapSatelliteEnabled).toBe(true);
  }
});

test("carries map_satellite_enabled false and true from system info", async () => {
  const disabled = await checkServerCompatibility("https://florabase.example", {
    httpGet: makeHttpGet({
      map_online_enabled: false,
      map_satellite_enabled: false,
    }),
    appVersion: "0.1.0-beta.17",
  });
  expect(disabled.ok).toBe(true);
  if (disabled.ok) {
    expect(disabled.info.runtimeConfig.mapSatelliteEnabled).toBe(false);
  }

  const enabled = await checkServerCompatibility("https://florabase.example", {
    httpGet: makeHttpGet({
      map_online_enabled: true,
      map_satellite_enabled: true,
    }),
    appVersion: "0.1.0-beta.17",
  });
  expect(enabled.ok).toBe(true);
  if (enabled.ok) {
    expect(enabled.info.runtimeConfig.mapSatelliteEnabled).toBe(true);
  }
});
