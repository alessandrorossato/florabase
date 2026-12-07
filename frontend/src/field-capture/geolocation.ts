/**
 * F-Droid-compatible device geolocation via standard navigator.geolocation.
 * Works identically in PWA browsers and the Capacitor Android WebView (https://localhost).
 * Never uses @capacitor/geolocation or Google Play Services.
 */

export const LOW_ACCURACY_THRESHOLD_M = 100;

export interface GeoFix {
  latitude: string;
  longitude: string;
  accuracyM: number | null;
}

export type GeolocationOutcome =
  | { status: "ready"; fix: GeoFix }
  | { status: "denied" }
  | { status: "timeout" }
  | { status: "unavailable" }
  | { status: "insecure" };

export function requestCurrentPosition(
  options: PositionOptions = {
    enableHighAccuracy: true,
    timeout: 15_000,
    maximumAge: 0,
  },
): Promise<GeolocationOutcome> {
  if (typeof window !== "undefined" && !window.isSecureContext) {
    return Promise.resolve({ status: "insecure" });
  }
  const geo =
    typeof navigator !== "undefined"
      ? (navigator as { geolocation?: Geolocation }).geolocation
      : undefined;
  if (!geo || typeof geo.getCurrentPosition !== "function") {
    return Promise.resolve({ status: "unavailable" });
  }

  return new Promise((resolve) => {
    geo.getCurrentPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          resolve({ status: "unavailable" });
          return;
        }
        const accuracyM =
          typeof accuracy === "number" &&
          Number.isFinite(accuracy) &&
          accuracy >= 0
            ? Math.round(accuracy * 1000) / 1000
            : null;
        resolve({
          status: "ready",
          fix: {
            latitude: latitude.toFixed(6),
            longitude: longitude.toFixed(6),
            accuracyM,
          },
        });
      },
      (error) => {
        if (error.code === 1) {
          resolve({ status: "denied" });
        } else if (error.code === 3) {
          resolve({ status: "timeout" });
        } else {
          resolve({ status: "unavailable" });
        }
      },
      options,
    );
  });
}
