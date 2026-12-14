import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener("hashchange", onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener("hashchange", onChange);
  };
}

/** The live location hash, re-rendering like App does on record navigation. */
export function useHashRoute() {
  return useSyncExternalStore(subscribe, () => window.location.hash);
}

/** Screen props App derives from `#/<segment>/<id>?tab=<tab>`. */
export function recordRouteProps(hash: string, segment: string) {
  const match = new RegExp(`^#/${segment}/([^?/]+)(?:\\?(.*))?$`).exec(hash);
  if (!match) return {};
  const params = new URLSearchParams(match.at(2) ?? "");
  const tab =
    params.get("tab") ?? (params.get("action") === "edit" ? "edit" : null);
  return { initialId: match[1], initialTab: tab ?? undefined };
}
