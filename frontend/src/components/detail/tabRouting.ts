/**
 * Resolve a raw `?tab=` query parameter to a canonical tab id using an alias map.
 * Unknown/missing values fall back to `defaultTab`.
 */
export function resolveTabAlias<T extends string>(
  raw: string | undefined | null,
  validTabs: readonly T[],
  aliases: Readonly<Record<string, T>>,
  defaultTab: T,
): T {
  if (!raw) return defaultTab;
  const normalized = raw.trim().toLowerCase();
  if ((validTabs as readonly string[]).includes(normalized)) {
    return normalized as T;
  }
  const aliased = aliases[normalized];
  if (aliased && (validTabs as readonly string[]).includes(aliased)) {
    return aliased;
  }
  return defaultTab;
}

/**
 * Replace `?tab=` in the current hash URL using history.replaceState (R6).
 * Keeps other query parameters intact and never pushes a new history entry.
 */
export function replaceTabInHash(tabId: string, defaultTab = "overview"): void {
  const hash = window.location.hash || "#/";
  const [pathname, query = ""] = hash.split("?", 2);
  const params = new URLSearchParams(query);
  if (tabId === defaultTab) {
    params.delete("tab");
  } else {
    params.set("tab", tabId);
  }
  const qs = params.toString();
  const nextHash = qs ? `${pathname}?${qs}` : pathname;
  if (window.location.hash !== nextHash) {
    window.history.replaceState(window.history.state, "", nextHash);
  }
}
