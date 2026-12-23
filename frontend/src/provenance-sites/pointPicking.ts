/** Rules of the point picker that need no map. */
export interface PickedPoint {
  latitude: string;
  longitude: string;
  accuracyM: number | null;
}

/** The bundled 1:50m map draws coasts and borders only to within a few kilometres. */
export const OFFLINE_ACCURACY_M = 5000;
/** A tap or a drop is good to about this many pixels. */
const TAP_PIXELS = 10;

/** An honest radius for a point placed by hand: the tap at this zoom, and the map itself. */
export function pickAccuracy(
  latitude: number,
  zoom: number,
  online: boolean,
): number {
  const metresPerPixel =
    (156543.03392 * Math.cos((latitude * Math.PI) / 180)) / 2 ** zoom;
  const tap = Math.max(5, metresPerPixel * TAP_PIXELS);
  // Two significant digits: the radius is an estimate, not a measurement.
  const rounded = Number(tap.toPrecision(2));
  return online ? rounded : Math.max(OFFLINE_ACCURACY_M, rounded);
}

const DETAILED_MAP_KEY = "florabase.map.detailed.v1";

/** Detailed tiles tell the provider which area is viewed: off until chosen, then kept. */
export function readDetailedMap(): boolean {
  try {
    return window.localStorage.getItem(DETAILED_MAP_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveDetailedMap(value: boolean): void {
  try {
    window.localStorage.setItem(DETAILED_MAP_KEY, String(value));
  } catch {
    // Without storage the choice lasts for this form only.
  }
}
