import { getT } from "../i18n";
import { provenanceSitesCatalog } from "../i18n/catalogs/provenanceSites";

const t = getT(provenanceSitesCatalog);
export interface DmsCoordinate {
  degrees: string;
  minutes: string;
  seconds: string;
  direction: "N" | "S" | "E" | "W";
}
export type CoordinateAxis = "latitude" | "longitude";
export function decimalToDms(
  value: string,
  axis: CoordinateAxis,
): DmsCoordinate {
  const negative = Number(value) < 0 || value.trim().startsWith("-");
  const direction =
    axis === "latitude" ? (negative ? "S" : "N") : negative ? "W" : "E";
  if (!value.trim())
    return { degrees: "", minutes: "", seconds: "", direction };
  // Rounding at nine fractional seconds is below ordinary decimal-coordinate precision.
  const totalSeconds = Math.round(Math.abs(Number(value)) * 3600 * 1e9) / 1e9;
  const degrees = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds - degrees * 3600) / 60);
  const seconds =
    Math.round((totalSeconds - degrees * 3600 - minutes * 60) * 1e9) / 1e9;
  return {
    degrees: String(degrees),
    minutes: String(minutes),
    seconds: String(seconds),
    direction,
  };
}
export function dmsToDecimal(
  parts: DmsCoordinate,
  axis: CoordinateAxis,
): { value: string; error?: string } {
  const name =
    axis === "latitude"
      ? t("coordinates.latitude")
      : t("coordinates.longitude");
  if (
    ![parts.degrees, parts.minutes, parts.seconds].some((value) => value.trim())
  )
    return { value: "" };
  const degrees = Number(parts.degrees);
  const minutes = Number(parts.minutes || "0");
  const seconds = Number(parts.seconds || "0");
  const max = axis === "latitude" ? 90 : 180;
  if (
    !parts.degrees.trim() ||
    !Number.isInteger(degrees) ||
    degrees < 0 ||
    degrees > max
  )
    return {
      value: "",
      error: t("coordinates.degreesMustBeAWhole", { name, max: String(max) }),
    };
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 59)
    return {
      value: "",
      error: t("coordinates.minutesMustBeAWhole", { name }),
    };
  if (!Number.isFinite(seconds) || seconds < 0 || seconds >= 60)
    return {
      value: "",
      error: t("coordinates.secondsMustBeAtLeast", { name }),
    };
  if (degrees === max && (minutes !== 0 || seconds !== 0))
    return {
      value: "",
      error: t("coordinates.atDegreesRequiresZeroMinutes", {
        name,
        max: String(max),
      }),
    };
  const allowed = axis === "latitude" ? ["N", "S"] : ["E", "W"];
  if (!allowed.includes(parts.direction))
    return {
      value: "",
      error: t("coordinates.chooseAHemisphere", {
        lowerCase: name.toLowerCase(),
      }),
    };
  const sign = parts.direction === "S" || parts.direction === "W" ? -1 : 1;
  // The server keeps 6 decimals (about 0.1 m); more digits would be refused.
  const decimal = sign * (degrees + minutes / 60 + seconds / 3600);
  return { value: String(Number(decimal.toFixed(6))) };
}
