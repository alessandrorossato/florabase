/**
 * MOBILE-UX-001: keeps the Android status bar (and the PWA's `theme-color`) in step with the
 * phone header colour of the active palette and light/dark appearance.
 */
import { getCapacitorGlobal, isNativeShell } from "./runtime";

function channels(color: string): [number, number, number] | null {
  const match = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(color);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** `#rrggbb` and whether light icons are needed, for a computed `rgb()` colour. */
export function barColour(
  color: string,
): { hex: string; darkBackground: boolean } | null {
  const rgb = channels(color);
  if (!rgb) return null;
  const hex = `#${rgb.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
  // Relative luminance (sRGB approximation is enough to pick icon polarity).
  const [r, g, b] = rgb.map((value) => value / 255);
  return { hex, darkBackground: 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5 };
}

/** Applies the header colour of `header` to the system bars; a no-op when it has none. */
export function syncSystemBars(header: Element | null): void {
  if (!header) return;
  const colour = barColour(getComputedStyle(header).backgroundColor);
  if (!colour) return;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", colour.hex);
  if (!isNativeShell()) return;
  const plugins = getCapacitorGlobal()?.Plugins;
  // Android 15 and later ignore the status bar colour set below.
  void plugins?.BarColour?.set({
    color: colour.hex,
    lightIcons: colour.darkBackground,
  }).catch(() => undefined);
  const statusBar = plugins?.StatusBar;
  if (!statusBar) return;
  // "DARK" is the Capacitor style for light icons on a dark bar.
  void statusBar
    .setStyle({ style: colour.darkBackground ? "DARK" : "LIGHT" })
    .catch(() => undefined);
  void statusBar
    .setBackgroundColor({ color: colour.hex })
    .catch(() => undefined);
}
