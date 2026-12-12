import { getCapacitorGlobal, isNativeShell } from "./runtime";

/**
 * MOBILE-UX-001: one light tap of feedback (Android app only). Off when the device asks for
 * reduced motion; the web and PWA never vibrate.
 */
export function lightHaptic(): void {
  if (!isNativeShell()) return;
  if (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  void getCapacitorGlobal()
    ?.Plugins?.Haptics?.impact({ style: "LIGHT" })
    .catch(() => undefined);
}
