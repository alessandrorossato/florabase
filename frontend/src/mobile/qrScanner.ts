/**
 * MOBILE-005 native QR label scanner (Android app only). Loaded lazily from a native-only
 * branch, so the web/PWA bundle never evaluates it. The plugin returns the raw QR text; every
 * value goes through `labelRoute()` unchanged, so a code can only ever open an in-app record
 * route and never navigates elsewhere or starts an action.
 */
import { labelRoute } from "../shell/labelRoute";
import { getCapacitorGlobal } from "./runtime";
import { getT } from "../i18n";
import { mobileCatalog } from "../i18n/catalogs/mobile";
const t = getT(mobileCatalog);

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
  throw new Error(t("qrScanner.theLabelScannerIsNot"));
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

export type LaunchAction = "scan" | "field_capture";

/**
 * Subscribes to fixed launcher-shortcut actions ("scan" or "field_capture").
 * Anything else is ignored.
 */
export function subscribeLaunchAction(
  onAction: (action: LaunchAction) => void,
): () => void {
  let active = true;
  const consume = () => {
    invoke<{ action?: unknown }>("consumeLaunchAction")
      .then((result) => {
        if (!active) return;
        if (result.action === "scan" || result.action === "field_capture") {
          onAction(result.action);
        }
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

/**
 * Calls `onScan` when the "Scan label" launcher shortcut opened (or re-opened) the app.
 */
export function subscribeLaunchScan(onScan: () => void): () => void {
  return subscribeLaunchAction((action) => {
    if (action === "scan") onScan();
  });
}

/** Operator-facing text for a non-route outcome; the unrecognised wording matches the web scanner. */
export function scanMessage(outcome: ScanOutcome): string {
  switch (outcome.kind) {
    case "unrecognised":
      return t("qrScanner.thatCodeIsNotA");
    case "denied":
      return outcome.permanent
        ? t("qrScanner.cameraAccessIsOffFor")
        : t("qrScanner.florabaseNeedsTheCameraTo");
    case "no-camera":
      return t("qrScanner.thisDeviceHasNoCamera");
    case "unavailable":
      return t("qrScanner.theCameraCouldNotBe");
    default:
      return "";
  }
}
