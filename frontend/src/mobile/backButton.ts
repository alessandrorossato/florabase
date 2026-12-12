/**
 * MOBILE-UX-001 Android Back stack. Back closes the innermost open layer (menu, then sheet or
 * dialog), otherwise goes back in history, otherwise returns to Today; on Today a second Back
 * within two seconds leaves the app. The web and PWA keep the browser's own Back.
 */
import { dismissTopLayer } from "../components/controlLayers";
import {
  getCapacitorGlobal,
  type CapacitorPluginListenerHandle,
} from "./runtime";

export const ROOT_HASH = "#/dashboard";
export const EXIT_WINDOW_MS = 2000;

export type BackOutcome = "dismissed" | "back" | "home" | "exit-hint" | "exit";

function isRoot(hash: string) {
  return hash === "" || hash === "#" || hash === "#/" || hash === ROOT_HASH;
}

/** One Back press; `lastRootBack` is the time of the previous press on Today. */
export function handleBack({
  canGoBack,
  lastRootBack,
  now,
  exitApp,
}: {
  canGoBack: boolean;
  lastRootBack: number;
  now: number;
  exitApp: () => void;
}): BackOutcome {
  if (dismissTopLayer()) return "dismissed";
  if (!isRoot(window.location.hash)) {
    if (canGoBack) {
      window.history.back();
      return "back";
    }
    // A deep link (QR, notification) opened the app on a record: Back goes to Today.
    window.location.hash = ROOT_HASH;
    return "home";
  }
  if (now - lastRootBack < EXIT_WINDOW_MS) {
    exitApp();
    return "exit";
  }
  return "exit-hint";
}

/** Installs the Back listener (Android app only); returns the uninstaller. */
export function installBackButton(onExitHint: () => void): () => void {
  const app = getCapacitorGlobal()?.Plugins?.App;
  if (!app) return () => undefined;
  let lastRootBack = Number.NEGATIVE_INFINITY;
  let removed = false;
  let handle: CapacitorPluginListenerHandle | undefined;
  const listener = ({ canGoBack }: { canGoBack: boolean }) => {
    const now = Date.now();
    const outcome = handleBack({
      canGoBack,
      lastRootBack,
      now,
      exitApp: () => void app.exitApp?.().catch(() => undefined),
    });
    if (outcome === "exit-hint") {
      lastRootBack = now;
      onExitHint();
    } else lastRootBack = Number.NEGATIVE_INFINITY;
  };
  try {
    void Promise.resolve(app.addListener("backButton", listener))
      .then((resolved) => {
        if (removed) void resolved.remove();
        else handle = resolved;
      })
      .catch(() => undefined);
  } catch {
    return () => undefined;
  }
  return () => {
    removed = true;
    void handle?.remove().catch(() => undefined);
  };
}
