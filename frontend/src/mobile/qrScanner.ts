/**
 * MOBILE-005 native QR label scanner (Android app only). Loaded lazily from a native-only
 * branch, so the web/PWA bundle never evaluates it. The plugin returns the raw QR text; every
 * value goes through `labelRoute()` unchanged, so a code can only ever open an in-app record
 * route and never navigates elsewhere or starts an action.
 */
import { labelRoute } from "../shell/labelRoute";
import { getCapacitorGlobal } from "./runtime";

export type ScanOutcome =
  | { kind: "route"; route: string }
  | { kind: "unrecognised" }
  | { kind: "cancelled" }
  | { kind: "denied"; permanent: boolean }
  | { kind: "no-camera" }
  | { kind: "unavailable" };

type Method = "scan" | "openAppSettings" | "consumeLaunchAction";

async function invoke<T>(method: Method): Promise<T> {
  const capacitor = getCapacitorGlobal();
  const plugin = capacitor?.Plugins?.QrScanner;
  if (plugin) {
    if (method === "scan") return (await plugin.scan()) as T;
    if (method === "openAppSettings") {
      await plugin.openAppSettings();
      return undefined as T;
    }
    return (await plugin.consumeLaunchAction()) as T;
  }
  if (typeof capacitor?.nativePromise === "function") {
    return capacitor.nativePromise<T>("QrScanner", method);
  }
  throw new Error("The label scanner is not available in this app build.");
}

/** Maps a raw scanned value to an outcome; only labelRoute() decides what is a label. */
export function routeFromScan(value: unknown): ScanOutcome {
  if (typeof value !== "string") return { kind: "unrecognised" };
  const route = labelRoute(value);
  return route ? { kind: "route", route } : { kind: "unrecognised" };
}

function rejectionCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

export async function scanLabel(): Promise<ScanOutcome> {
  let result: { value?: unknown; cancelled?: boolean };
  try {
    result = await invoke<{ value?: unknown; cancelled?: boolean }>("scan");
  } catch (error) {
    const code = rejectionCode(error);
    if (code === "PERMISSION_DENIED") {
      const data = (error as { data?: { permanent?: unknown } }).data;
      return { kind: "denied", permanent: data?.permanent === true };
    }
    if (code === "NO_CAMERA") return { kind: "no-camera" };
    return { kind: "unavailable" };
  }
  if (result.cancelled === true || result.value === undefined)
    return { kind: "cancelled" };
  return routeFromScan(result.value);
}

export async function openAppSettings(): Promise<void> {
  await invoke<undefined>("openAppSettings");
}

/**
 * Calls `onScan` when the "Scan label" launcher shortcut opened (or re-opened) the app. The
 * shortcut carries only this fixed action; anything else is ignored.
 */
export function subscribeLaunchScan(onScan: () => void): () => void {
  let active = true;
  const consume = () => {
    invoke<{ action?: unknown }>("consumeLaunchAction")
      .then((result) => {
        if (active && result.action === "scan") onScan();
      })
      .catch(() => undefined);
  };
  consume();
  const capacitor = getCapacitorGlobal();
  const plugin = capacitor?.Plugins?.QrScanner;
  let handle:
    | { remove: () => Promise<void> }
    | Promise<{ remove: () => Promise<void> }>
    | undefined;
  try {
    handle =
      typeof plugin?.addListener === "function"
        ? plugin.addListener("launchAction", consume)
        : capacitor?.addListener?.("QrScanner", "launchAction", consume);
  } catch {
    handle = undefined;
  }
  return () => {
    active = false;
    void Promise.resolve(handle)
      .then((resolved) => resolved?.remove())
      .catch(() => undefined);
  };
}

/** Operator-facing text for a non-route outcome; the unrecognised wording matches the web scanner. */
export function scanMessage(outcome: ScanOutcome): string {
  switch (outcome.kind) {
    case "unrecognised":
      return "That code is not a Florabase label. Try another label.";
    case "denied":
      return outcome.permanent
        ? "Camera access is off for Florabase. Turn it on in Android settings, then scan again."
        : "Florabase needs the camera to read labels. Tap Scan label to ask again.";
    case "no-camera":
      return "This device has no camera. Type or paste the label link instead.";
    case "unavailable":
      return "The camera could not be opened. Close other camera apps and try again.";
    default:
      return "";
  }
}
