import type { Section } from "./navigation";

/** Pages whose reads this device keeps (OFFLINE-READ-001, cache/readCache.ts). */
const readable: ReadonlySet<Section> = new Set<Section>([
  "dashboard",
  "collection",
  "activity",
  "explore",
  "seeds",
  "sowings",
  "cuttings",
  "plants",
  "harvests",
  "locations",
  "identities",
  "events",
  "schedule",
  "routines",
  "suppliers",
  "orders",
  "acquisitions",
]);

/** Whether a page opens without the server; the workspace pages mark the ones that do not. */
export function opensOffline(section: Section): boolean {
  return readable.has(section);
}

/**
 * Creating and editing need the server, so only the reading view of a page opens offline. The new
 * sowing form is the one exception, where its sowing can wait on this device (OFFLINE-ACTIONS-002).
 */
export function isOfflineReadablePage(
  page: {
    section: Section;
    action?: string;
    tab?: string;
    cuttingRoute?: string;
  },
  canQueueSowings = false,
): boolean {
  if (page.section === "sowings" && page.action === "create")
    return canQueueSowings;
  return (
    readable.has(page.section) &&
    !page.action &&
    page.tab !== "edit" &&
    page.cuttingRoute !== "new"
  );
}
